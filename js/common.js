// =====================================================
// 失落的方舟 副本排團系統 - 共用模組（index.html / pageB.html 共用）
// =====================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, runTransaction, get, set, remove } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyA3ja4Ze-6N6ZWq8jjfCmTxGKt1jPh6l14",
    authDomain: "bossschedule-da67c.firebaseapp.com",
    databaseURL: "https://bossschedule-da67c-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "bossschedule-da67c",
    storageBucket: "bossschedule-da67c.firebasestorage.app",
    messagingSenderId: "708815810822",
    appId: "1:708815810822:web:68ca6c64639b2bdfd1ae87",
    measurementId: "G-7VN2HSCE39"
};

export const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);
export const auth = getAuth(app);

export const MAX_RAIDS_PER_CHAR = 3;
export const MAX_RAID_MEMBERS = 8;
export const DAYS = ["四", "五", "六", "日", "一", "二", "三"];

// ===== 團體分流（純網址參數分流） =====
const VALID_GROUPS = ['team1', 'team2', 'team3', 'team4'];
const GROUP_LABELS = {
    team1: 'team1',
    team2: 'team2',
    team3: 'team3',
    team4: 'team4'
};

function getCurrentGroup() {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = (params.get('group') || '').toLowerCase();
    return VALID_GROUPS.includes(fromUrl) ? fromUrl : 'team1';
}

export const currentGroup = getCurrentGroup();
export const currentGroupLabel = GROUP_LABELS[currentGroup] || currentGroup;

export function groupPath(subPath = '') {
    const clean = subPath.replace(/^\/+/, '');
    return clean ? `groups/${currentGroup}/${clean}` : `groups/${currentGroup}`;
}

// 頁內連結自動帶上 ?group=
export function rewriteGroupLinks() {
    document.querySelectorAll('a[href]').forEach(a => {
        const href = a.getAttribute('href');
        if (!href || href.startsWith('http') || href.startsWith('#') || href.startsWith('javascript:')) return;
        const [pathPart] = href.split('?');
        if (pathPart === 'index.html' || pathPart === 'pageB.html') {
            a.setAttribute('href', `${pathPart}?group=${currentGroup}`);
        }
    });
}

// 頁首：顯示分流標籤、設定標題、連結帶上 ?group=
export function initHeader(pageTitle) {
    document.title = `[${currentGroupLabel}] ${pageTitle}`;
    const chip = document.getElementById('groupChip');
    if (chip) chip.textContent = currentGroupLabel;
    rewriteGroupLinks();
}

// ===== Toast 提示（取代 alert） =====
// type: 'info' | 'success' | 'warning' | 'error'
export function toast(message, type = 'info', duration) {
    let stack = document.getElementById('toastStack');
    if (!stack) {
        stack = document.createElement('div');
        stack.id = 'toastStack';
        stack.className = 'toast-stack';
        stack.setAttribute('role', 'status');
        stack.setAttribute('aria-live', 'polite');
        document.body.appendChild(stack);
    }

    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = String(message ?? '');
    stack.appendChild(el);

    const ms = duration ?? (type === 'error' || type === 'warning' ? 5500 : 3200);
    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        el.classList.add('leaving');
        setTimeout(() => el.remove(), 200);
    };
    el.addEventListener('click', close);
    setTimeout(close, ms);
}

// ===== #2 XSS 防護：所有使用者輸入輸出到 HTML 前都要經過這裡 =====
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
}

// ===== #1 Firebase key 編碼 =====
// Firebase key 不可含 . # $ [ ] / 與控制字元；% 也一起編碼，避免和編碼結果混淆。
// 不含這些字元的名稱編碼後不變，所以舊資料的 key 仍然相容。
export function encodeKey(str) {
    return String(str).replace(/[.#$\[\]\/%\x00-\x1F\x7F]/g,
        c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
}

// Firebase 陣列可能回傳為陣列、物件（稀疏陣列）或 undefined（空陣列），統一轉成陣列
export function toArray(value) {
    if (Array.isArray(value)) return value.filter(Boolean);
    if (value && typeof value === 'object') return Object.values(value).filter(Boolean);
    return [];
}

// 抽取副本主名稱（例如「困終第一團」/「困終第二團」/「困終 1團」皆歸納為「困終」）
export function getRaidKey(name = '') {
    const cleaned = String(name || '')
        .trim()
        .replace(/\s+/g, '')
        .replace(/(第?[一二三四五六七八九十百\d]+[團組隊車]|第?[一二三四五六七八九十百\d]+$|[A-Za-z]+團$)/g, '');
    return cleaned || String(name || '').trim();
}

// 固定站位：每隊 3D + 1S（1隊 = 座位 1~4，2隊 = 座位 5~8）
export const PARTY_SIZE = 4;
export const FIXED_SEAT_TEMPLATE = ['D', 'D', 'D', 'S', 'D', 'D', 'D', 'S'];

// 依固定站位分配 8 個座位，回傳 [{ member } | { need: 'D' | 'S' | '' }]
// 同職業維持原本相對順序；D 超過 6 或 S 超過 2 時，多出來的人依序補進剩下的空位
export function assignFixedSeats(members = []) {
    const seats = FIXED_SEAT_TEMPLATE.map(role => ({ need: role }));
    const overflow = [];

    members.forEach(m => {
        const slot = seats.find(s => !s.member && s.need === m.role);
        if (slot) slot.member = m;
        else overflow.push(m);
    });
    overflow.forEach(m => {
        const slot = seats.find(s => !s.member);
        if (slot) slot.member = m;
        else seats.push({ member: m });
    });

    return seats.map(s => (s.member ? { member: s.member } : { need: s.need }));
}

// 固定排序：成員依座位順序排列（不含空位）
export function sortMembersFixedDS(members = []) {
    return assignFixedSeats(members).filter(s => s.member).map(s => s.member);
}

// raids 快照（物件）→ 陣列，補上 id 並把 members 正規化成陣列
export function normalizeRaids(data) {
    return Object.entries(data || {})
        .filter(([, r]) => r && typeof r === 'object')
        .map(([id, r]) => ({ ...r, id: r.id || id, members: toArray(r.members) }));
}

// ===== #5 單一資料來源：角色已排的副本「只」從 raids 推算，不再存在玩家資料裡 =====
function usageKey(playerName, charId) {
    return `${playerName}\u0000${charId}`;
}

// 回傳 Map：玩家+角色 → [{ raidId, key, name, day, time }]
export function buildCharUsage(raids) {
    const list = Array.isArray(raids) ? raids : normalizeRaids(raids);
    const usage = new Map();
    list.forEach(r => {
        if (!r) return;
        const key = getRaidKey(r.name);
        toArray(r.members).forEach(m => {
            const k = usageKey(m.playerName, m.charId);
            if (!usage.has(k)) usage.set(k, []);
            usage.get(k).push({ raidId: r.id, key, name: r.name, day: r.day, time: r.time });
        });
    });
    return usage;
}

export function getCharUsage(usage, playerName, charId) {
    return usage.get(usageKey(playerName, charId)) || [];
}

// ===== 從所有副本移除某玩家，回傳被移除的副本清單 =====
// 逐張副本卡各自做 transaction：Security Rules 只允許一般團員「修改既有副本卡」，不允許整個 raids 節點一起寫
export async function removePlayerFromAllRaids(playerName) {
    const snap = await get(ref(db, groupPath('raids')));
    const raids = normalizeRaids(snap.val()).filter(r => r.members.some(m => m.playerName === playerName));
    const removed = [];

    for (const r of raids) {
        let changed = false;
        const result = await runTransaction(ref(db, groupPath(`raids/${r.id}`)), raid => {
            changed = false;
            if (!raid) return;   // 卡片已不存在 → 放棄
            const members = toArray(raid.members);
            if (!members.some(m => m.playerName === playerName)) return;   // 已經不在團內 → 放棄
            raid.members = members.filter(m => m.playerName !== playerName);
            changed = true;
            return raid;
        });
        if (result.committed && changed) removed.push(`[週${r.day}] ${r.name}`);
    }
    return removed;
}

// 清空所有副本卡的成員（保留卡片本身）
export async function clearAllRaidMembers() {
    await runTransaction(ref(db, groupPath('raids')), raids => {
        if (!raids) return raids;
        Object.values(raids).forEach(raid => {
            if (raid && typeof raid === 'object') raid.members = [];
        });
        return raids;
    });
}

// =====================================================
// 權限：只有「刪除」需要團長密碼
// 背景自動匿名登入（使用者看不到）；團長密碼存在 secrets/{group}/leaderCode（一般人讀不到），
// 由 Security Rules 比對。驗證成功後這個瀏覽器記錄在 groups/{group}/leaders 底下，之後刪除不用再輸入。
// =====================================================
export const access = { uid: null, isLeader: false };

function getAnonymousUser() {
    return new Promise((resolve, reject) => {
        const unsub = onAuthStateChanged(auth, user => {
            if (user) {
                unsub();
                resolve(user);
            } else {
                signInAnonymously(auth).catch(err => {
                    unsub();
                    reject(err);
                });
            }
        });
    });
}

async function refreshAccess() {
    const snap = await get(ref(db, groupPath(`leaders/${access.uid}`)));
    access.isLeader = snap.exists();
}

// 團長密碼輸入框（可取消）
function showLeaderDialog(actionText) {
    return new Promise(resolve => {
        const overlay = document.createElement('div');
        overlay.className = 'gate-overlay gate-dialog';
        overlay.innerHTML = `
            <form class="gate-box" autocomplete="off">
                <img class="gate-emblem" src="favicon.png" alt="">
                <div class="gate-title">需要團長密碼</div>
                <div class="gate-sub">${escapeHtml(actionText || '刪除資料')}需要團長權限。<br>驗證一次後，這個瀏覽器會記住。</div>
                <input type="password" class="gate-input" placeholder="團長密碼" required>
                <div class="gate-error" aria-live="polite"></div>
                <div class="gate-actions">
                    <button type="button" class="btn btn-secondary gate-cancel">取消</button>
                    <button type="submit" class="btn btn-primary">確認</button>
                </div>
            </form>
        `;
        document.body.appendChild(overlay);

        const form = overlay.querySelector('form');
        const input = overlay.querySelector('.gate-input');
        const errorEl = overlay.querySelector('.gate-error');
        const submitBtn = overlay.querySelector('button[type="submit"]');
        input.focus();
        input.addEventListener('input', () => { errorEl.textContent = ''; });

        const close = result => {
            overlay.remove();
            document.removeEventListener('keydown', onKey);
            resolve(result);
        };
        const onKey = e => { if (e.key === 'Escape') close(false); };
        document.addEventListener('keydown', onKey);
        overlay.querySelector('.gate-cancel').addEventListener('click', () => close(false));

        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            submitBtn.disabled = true;
            try {
                // 密碼錯誤時 Rules 會拒絕寫入（PERMISSION_DENIED）
                let writeError = null;
                await set(ref(db, groupPath(`leaders/${access.uid}`)), input.value.trim()).catch(err => { writeError = err; });
                await refreshAccess();
                if (access.isLeader) {
                    close(true);
                } else {
                    console.warn('[團長驗證] 寫入失敗', { uid: access.uid, path: groupPath(`leaders/${access.uid}`), error: writeError });
                    const isDenied = !writeError || /permission/i.test(`${writeError.code} ${writeError.message}`);
                    errorEl.textContent = isDenied
                        ? '密碼不正確，請再試一次。'
                        : `驗證失敗：${writeError.code || writeError.message}`;
                    input.select();
                }
            } catch (err) {
                console.error('[團長驗證] 讀取身分失敗', err);
                errorEl.textContent = `無法確認團長身分：${err.code || err.message}`;
            } finally {
                submitBtn.disabled = false;
            }
        });
    });
}

// 頁首：已驗證為團長時顯示「團長」標籤與登出
function renderAccessBar() {
    document.getElementById('accessBar')?.remove();
    if (!access.isLeader) return;
    const headerInner = document.querySelector('.site-header-inner');
    if (!headerInner) return;

    const bar = document.createElement('div');
    bar.id = 'accessBar';
    bar.className = 'access-bar';
    bar.innerHTML = `
        <span class="role-chip leader">團長</span>
        <button type="button" class="btn btn-ghost btn-sm" id="btnLeaderLogout">登出</button>
    `;
    headerInner.insertBefore(bar, headerInner.querySelector('.nav-tabs'));

    document.getElementById('btnLeaderLogout').addEventListener('click', async () => {
        if (!confirm('確定要登出團長身分嗎？之後刪除資料需要重新輸入團長密碼。')) return;
        await remove(ref(db, groupPath(`leaders/${access.uid}`))).catch(() => {});
        access.isLeader = false;
        renderAccessBar();
        toast('已登出團長身分');
    });
}

// 刪除前呼叫：已是團長直接通過，否則跳出團長密碼框。回傳 true 才能繼續刪除
export async function requireLeader(actionText) {
    if (access.isLeader) return true;
    if (!access.uid) {
        toast('匿名登入沒有成功，無法驗證團長。請確認 Firebase「Authentication → 匿名」已啟用，再重新整理頁面。', 'error', 8000);
        return false;
    }
    const ok = await showLeaderDialog(actionText);
    if (ok) {
        renderAccessBar();
        toast('團長驗證成功，這個瀏覽器之後刪除不用再輸入', 'success');
    }
    return ok;
}

// 頁面載入時呼叫：背景匿名登入（讀取資料前必須完成），並檢查這個瀏覽器是否已是團長
export async function ensureAccess() {
    try {
        const user = await getAnonymousUser();
        access.uid = user.uid;
        await refreshAccess();
    } catch (err) {
        console.error(err);
        toast(err?.code === 'auth/operation-not-allowed' || err?.code === 'auth/admin-restricted-operation'
            ? 'Firebase 尚未啟用「匿名登入」，刪除功能暫時無法驗證團長。'
            : '無法連線到驗證服務，請重新整理頁面。', 'error');
    }
    renderAccessBar();
    return access;
}
