# 失落的方舟 副本排團系統（ark-raid-system）

給《失落的方舟》公會 / 固定團使用的副本排團網站。玩家自行登記角色與可出團時間，團長在控制台建立副本小卡、挑選角色入團，系統會自動檢查每週次數、同類副本重複與時間衝突。

🔗 線上版：<https://ark-raid-system.vercel.app/?group=team1>

---

## 功能

### 玩家登記頁（`index.html`）
- 登記玩家名稱 / Discord ID、輸出（D）與輔助（S）角色數量
- 逐一填寫每隻角色的職業與戰力（CP）
- 勾選每週可出團的日期與時段（支援 All Day）
- 備註欄（例如：有無六寶龍）
- 依日期分欄的「可行時間玩家名單」，顯示每人剩餘可用的 D / S 數
- 玩家總覽：每隻角色剩餘場次、已排副本（滑鼠移到角色上可看）
- 修改資料：
  - 只改戰力、時間或備註 → 保留已排的團
  - 角色結構變動（增減角色、改職業）→ 自動退出所有已排的團，並通知團長

### 排團控制台（`pageB.html`）
- 建立副本小卡（日期、副本名稱、開團時間、團長備註）
- 依日期篩出當天有空的玩家，可用 D / S 篩選與搜尋
- 選擇玩家後點角色直接入團，顯示 D / S 人數與平均戰力
- 成員預設 D 在前、S 在後，也可在編輯視窗中手動調整站位（1 隊 / 2 隊）
- 團長通知：玩家修改角色或被刪除而自動退團時會顯示提醒

### 排團規則（自動檢查）
| 規則 | 說明 |
| --- | --- |
| 每團人數上限 | 8 人 |
| 每角色每週上限 | 3 場 |
| 同類副本不可重複 | 同一隻角色一週只能打一次同類副本（例如「困終第一團」、「困終 2團」都視為「困終」） |
| 同玩家同團一隻 | 同一玩家在同一團只能放一隻角色 |
| 時間衝突 | 同一玩家不能在同一天、同一開團時間出現在兩個團 |

---

## 團體分流

用網址參數 `?group=` 區分不同團體，各分流的資料完全獨立：

```
https://ark-raid-system.vercel.app/?group=team1
https://ark-raid-system.vercel.app/pageB.html?group=team2
```

目前可用：`team1`、`team2`、`team3`、`team4`。沒帶參數或參數不正確時預設為 `team1`。
新增分流請修改 `js/common.js` 中的 `VALID_GROUPS` 與 `GROUP_LABELS`。

---

## 專案結構

```
ark-raid-system/
├── index.html      # 玩家登記頁
├── pageB.html      # 排團控制台
├── js/
│   └── common.js   # 共用模組：Firebase 設定、分流、escape、key 編碼、場次計算
├── favicon.png
├── serve.ps1       # 本地測試用伺服器（Windows PowerShell）
└── README.md
```

純前端靜態網站，沒有 build 步驟。使用 Firebase Realtime Database（SDK 10.12.0，透過 CDN 以 ES module 載入）。

---

## 本地測試

頁面使用 ES module（`import`），**不能直接雙擊 html 開啟**（`file://` 會被瀏覽器的 CORS 擋下），必須透過本地 web server。

### Windows（不需安裝任何東西）
```powershell
cd ark-raid-system
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```
開啟 <http://localhost:8000/?group=team4>，按 `Ctrl+C` 停止。

### 其他方式
```bash
python -m http.server 8000     # Python
npx serve -l 8000              # Node.js
```
也可以用 VS Code 的「Live Server」擴充套件。

> ⚠️ 本地測試連的是**正式的 Firebase 資料庫**。請使用沒在用的分流（例如 `?group=team4`）測試，避免動到真實資料。

---

## 部署

推上 GitHub 後由 Vercel 自動部署，不需要額外設定。`js/` 資料夾要一起 commit。

---

## 資料結構（Firebase Realtime Database）

```
groups/
└── {group}/                         # team1 ~ team4
    ├── players/
    │   └── {encodedName}/           # 玩家名稱經 encodeKey() 編碼後當 key
    │       ├── name: "Rnini是給"
    │       ├── totalD: 2
    │       ├── totalS: 1
    │       ├── characters: [ { id, role: "D"|"S", job, cp } ]
    │       ├── schedule: { "四": "20:00-24:00", "六": "All Day" }
    │       └── note: ""
    ├── raids/
    │   └── {raidId}/
    │       ├── id, day, name, time, note
    │       ├── customOrder: false   # true = 團長手動調整過站位
    │       └── members: [ { playerName, charId, role, job, cp } ]
    └── notifications/
        └── {pushId}/
            └── id, playerName, raids[], summary, createdAt, read
```

### 設計重點
- **唯一資料來源**：角色排了哪些副本、剩幾場，一律從 `raids/*/members` 即時推算，不存在玩家資料裡。刪除副本卡就等於釋出場次。
- **Key 編碼**：玩家名稱中的 `. # $ [ ] / %` 會被編碼後才當作 Firebase key，名稱原文存在 `name` 欄位。
- **並發安全**：加入成員、移除成員、編輯副本都使用 `runTransaction`，多位團長同時操作時不會互相覆蓋。
- **XSS 防護**：所有使用者輸入都先經過 `escapeHtml()` 再輸出；按鈕使用 `data-*` 屬性搭配事件委派，不在 inline `onclick` 中帶入使用者資料。

---

## 已知限制 / 待辦

- [ ] **權限控管**：目前沒有登入機制，任何拿到網址的人都能修改或清空資料。需要設定 Firebase Security Rules、App Check，或加入團長身分驗證。
- [ ] 時間衝突只比對開團時間的字串是否相同，無法判斷時段重疊（例如 21:00 與 21:30）
- [ ] 副本種類由副本名稱推算，建議改成預設副本清單（可附戰力門檻）
- [ ] 小卡直接分成 1 隊 / 2 隊顯示，並檢查每隊是否有輔助
- [ ] 一鍵複製排團結果到 Discord / Discord Webhook 通知
- [ ] 每週結算與歷史紀錄

---

## 更新紀錄

### 本次修改（v0.8 之後）
- 新增 `js/common.js`，整合兩頁重複的設定與邏輯
- 修正玩家名稱含 `.` `#` `$` `[` `]` `/` 時無法儲存的問題（舊資料相容）
- 修正 XSS：所有使用者輸入都經過跳脫，名稱含引號時按鈕不再失效
- 刪除玩家 / 清空玩家資料時，同步移除副本卡中的成員，並通知團長
- 角色已排場次改由副本卡推算，不再寫入 `usedRaids`、`used`、`remD`、`remS`
- 加入 / 移除成員與編輯副本改用 transaction，避免多人同時操作互相覆蓋
- 副本改名時檢查是否會讓角色重複打同類副本
- 搜尋框支援注音組字輸入
- 新增 `serve.ps1` 本地測試伺服器

---

© 2026 作者：黃老哥 ｜ LostARK Raid system All Rights Reserved.
