// =====================================================
// 失落的方舟 副本排團系統 - 共用模組（index.html / pageB.html 共用）
// =====================================================
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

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

// 固定排序：D 在前、S 在後，同職業維持原本相對順序
export function sortMembersFixedDS(members = []) {
    const dList = members.filter(m => m.role === 'D');
    const sList = members.filter(m => m.role === 'S');
    const others = members.filter(m => m.role !== 'D' && m.role !== 'S');
    return [...dList, ...sList, ...others];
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

// ===== #4 / #6 以 transaction 從所有副本移除某玩家，回傳被移除的副本清單 =====
export async function removePlayerFromAllRaids(playerName) {
    let removed = [];
    const result = await runTransaction(ref(db, groupPath('raids')), raids => {
        removed = [];
        if (!raids) return raids;
        Object.values(raids).forEach(raid => {
            if (!raid || typeof raid !== 'object') return;
            const members = toArray(raid.members);
            if (members.some(m => m.playerName === playerName)) {
                raid.members = members.filter(m => m.playerName !== playerName);
                removed.push(`[週${raid.day}] ${raid.name}`);
            }
        });
        return raids;
    });
    return result.committed ? removed : [];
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
