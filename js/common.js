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
