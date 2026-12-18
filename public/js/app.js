/* global window, document, localStorage, fetch, FormData, confirm */
const state = {
  token: localStorage.getItem('lib_token'),
  user: null,
  unread: 0,
  cats: [],
  books: [],
  myLoans: [],
  loans: [],
  fines: [],
  members: [],
  notifTimer: null,
};

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n || 0).toLocaleString('th-TH');
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '-');
const toInputDate = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const ROLE_LABEL = { admin: 'ผู้ดูแลระบบ', librarian: 'บรรณารักษ์', member: 'สมาชิก' };
const TYPE_LABEL = { student: 'นักศึกษา', teacher: 'อาจารย์', public: 'บุคคลทั่วไป' };
const COND_LABEL = { good: 'ปกติ', damaged: 'ชำรุด', lost: 'สูญหาย' };
const LOAN_STATUS = {
  borrowed: ['กำลังยืม', 'chip-info'],
  overdue: ['เกินกำหนด', 'chip-danger'],
  returned: ['คืนแล้ว', 'chip-success'],
};
const RES_STATUS = {
  waiting: ['รอคิว', 'chip-warning'],
  ready: ['พร้อมให้รับ', 'chip-success'],
  fulfilled: ['รับหนังสือแล้ว', 'chip-info'],
  cancelled: ['ยกเลิกแล้ว', '' ],
  expired: ['หมดอายุ', 'chip-danger'],
};
const isStaff = () => state.user && (state.user.role === 'admin' || state.user.role === 'librarian');

/* ================= API ================= */
async function api(path, opts = {}) {
  const headers = {};
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  let body = opts.body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch('/api' + path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  if (res.status === 401) {
    forceLogout();
    throw new Error(data.error || 'กรุณาเข้าสู่ระบบอีกครั้ง');
  }
  if (!res.ok) throw new Error(data.error || 'เกิดข้อผิดพลาด กรุณาลองใหม่');
  return data;
}

function toast(msg, type = 'success') {
  const root = $('#toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'success' ? '' : type);
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function run(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    return r;
  } catch (e) {
    toast(e.message || 'เกิดข้อผิดพลาด', 'error');
    return null;
  }
}

/* ================= Modal ================= */
function openModal(title, bodyHtml, footerHtml = '', wide = false) {
  $('#modal-root').innerHTML = `<div class="modal-backdrop" data-backdrop>
    <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog">
      <div class="modal-head"><h3>${esc(title)}</h3><button type="button" class="close-x" onclick="app.closeModal()">×</button></div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-foot">${footerHtml}</div>` : ''}
    </div></div>`;
}
function closeModal() {
  $('#modal-root').innerHTML = '';
}

/* ================= Auth screens ================= */
function renderLogin(mode = 'login', prefill = {}) {
  const isReg = mode === 'register';
  $('#app').innerHTML = `<div class="login-wrap"><div class="login-card">
    <div class="login-hero">
      <div>
        <div class="logo">📚</div>
        <h1>ระบบยืม-คืนหนังสือห้องสมุด</h1>
        <p>ค้นหา ยืม จอง ต่ออายุ และคืนหนังสือได้ในที่เดียว</p>
        <ul>
          <li>ค้นหาหนังสือตามชื่อ ผู้แต่ง ISBN และหมวดหมู่</li>
          <li>ยืม-คืน-ต่ออายุออนไลน์ พร้อมแจ้งเตือนอัตโนมัติ</li>
          <li>จองคิวหนังสือที่ไม่ว่าง และตรวจสอบค่าปรับได้ทันที</li>
          <li>แดชบอร์ดและรายงานสำหรับบรรณารักษ์</li>
        </ul>
      </div>
      <div class="demo-box">
        <strong>บัญชีทดลองใช้งาน</strong>
        ผู้ดูแลระบบ: <code>admin@library.local</code> / <code>admin123</code><br>
        บรรณารักษ์: <code>librarian@library.local</code> / <code>librarian123</code><br>
        สมาชิก: <code>650001</code> หรือ <code>somchai@student.local</code> / <code>member123</code>
      </div>
    </div>
    <div class="login-form">
      <div class="tabs">
        <button type="button" class="${!isReg ? 'active' : ''}" onclick="app.renderLogin('login')">เข้าสู่ระบบ</button>
        <button type="button" class="${isReg ? 'active' : ''}" onclick="app.renderLogin('register')">สมัครสมาชิก</button>
      </div>
      ${isReg ? `
      <h2>สมัครสมาชิกใหม่</h2>
      <p class="sub">กรอกข้อมูลเพื่อขอใช้บริการยืม-คืนหนังสือ</p>
      <form id="register-form">
        <div class="field"><label>ชื่อ-นามสกุล *</label><input name="name" required value="${esc(prefill.name || '')}" placeholder="เช่น สมชาย ใจดี"></div>
        <div class="field-row">
          <div class="field"><label>ประเภทสมาชิก *</label><select name="member_type" id="reg-type">
            <option value="student" ${prefill.member_type === 'teacher' ? '' : 'selected'}>นักศึกษา</option>
            <option value="teacher" ${prefill.member_type === 'teacher' ? 'selected' : ''}>อาจารย์</option>
            <option value="public" ${prefill.member_type === 'public' ? 'selected' : ''}>บุคคลทั่วไป</option></select></div>
          <div class="field" id="reg-sid-wrap"><label>รหัสนักศึกษา *</label><input name="student_id" value="${esc(prefill.student_id || '')}" placeholder="เช่น 650010"></div>
        </div>
        <div class="field"><label>อีเมล *</label><input type="email" name="email" required value="${esc(prefill.email || '')}" placeholder="name@email.com"></div>
        <div class="field-row">
          <div class="field"><label>เบอร์โทร</label><input name="phone" value="${esc(prefill.phone || '')}" placeholder="08xxxxxxxx"></div>
          <div class="field"><label>รหัสผ่าน (8 ตัวขึ้นไป) *</label><input type="password" name="password" required minlength="8" maxlength="128"></div>
        </div>
        <button class="btn" style="width:100%" type="submit">สมัครสมาชิก</button>
      </form>` : `
      <h2>ยินดีต้อนรับกลับ 👋</h2>
      <p class="sub">เข้าสู่ระบบด้วยอีเมลหรือรหัสนักศึกษา</p>
      <form id="login-form">
        <div class="field"><label>อีเมล หรือ รหัสนักศึกษา</label><input name="identifier" required autocomplete="username" value="${esc(prefill.identifier || '')}" placeholder="name@email.com หรือ 650001"></div>
        <div class="field"><label>รหัสผ่าน</label><input type="password" name="password" required autocomplete="current-password" placeholder="••••••••"></div>
        <button class="btn" style="width:100%" type="submit">เข้าสู่ระบบ</button>
      </form>
      <p class="field-hint" style="margin-top:14px">บัญชีทดลอง: admin@library.local / admin123 • สมาชิก: 650001 / member123</p>`}
    </div>
  </div></div>`;

  if (isReg) {
    const typeSel = $('#reg-type');
    const sidWrap = $('#reg-sid-wrap');
    const toggleSid = () => {
      const show = typeSel.value === 'student';
      sidWrap.style.display = show ? '' : 'none';
      sidWrap.querySelector('input').required = show;
    };
    typeSel.addEventListener('change', toggleSid);
    toggleSid();
    $('#register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target).entries());
      const d = await run(() => api('/auth/register', { body: fd }));
      if (d) {
        state.token = d.token;
        state.user = d.user;
        localStorage.setItem('lib_token', d.token);
        toast('สมัครสมาชิกสำเร็จ ยินดีต้อนรับ ' + d.user.name);
        enterApp();
      }
    });
  } else {
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target).entries());
      const d = await run(() => api('/auth/login', { body: fd }));
      if (d) {
        state.token = d.token;
        state.user = d.user;
        localStorage.setItem('lib_token', d.token);
        toast('เข้าสู่ระบบสำเร็จ');
        enterApp();
      }
    });
  }
}

function forceLogout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('lib_token');
  if (state.notifTimer) clearInterval(state.notifTimer);
  state.notifTimer = null;
  closeModal();
  renderLogin('login');
}

/* ================= Shell & routing ================= */
function navItems() {
  if (state.user.role === 'member') {
    return [
      ['dashboard', 'ภาพรวม', '🏠'],
      ['books', 'ค้นหาหนังสือ', '📚'],
      ['my-loans', 'การยืมของฉัน', '📖'],
      ['reservations', 'การจองของฉัน', '🔖'],
      ['my-fines', 'ค่าปรับของฉัน', '💰'],
    ];
  }
  const items = [
    ['dashboard', 'แดชบอร์ด', '📊'],
    ['books', 'จัดการหนังสือ', '📚'],
    ['loans', 'ยืม-คืน', '🔄'],
    ['reservations', 'การจอง', '🔖'],
    ['fines', 'ค่าปรับ', '💰'],
    ['members', 'สมาชิก', '👥'],
    ['reports', 'รายงาน', '📈'],
  ];
  if (state.user.role === 'admin') items.push(['settings', 'ตั้งค่าระบบ', '⚙️']);
  return items;
}

function enterApp() {
  renderShell();
  if (!location.hash || location.hash === '#login') location.hash = '#dashboard';
  else route();
}

function renderShell() {
  const u = state.user;
  $('#app').innerHTML = `<div class="layout">
    <div id="overlay" class="overlay" onclick="app.toggleSidebar(false)"></div>
    <aside class="sidebar" id="sidebar">
      <div class="brand"><span class="logo">📚</span><div><strong>ห้องสมุด</strong><span>ระบบยืม-คืนหนังสือ</span></div></div>
      <nav id="nav"></nav>
      <div class="sidebar-foot">© ${new Date().getFullYear()} ห้องสมุด • ระบบยืม-คืนหนังสือ</div>
    </aside>
    <div class="main">
      <header class="topbar">
        <button class="icon-btn menu-btn" onclick="app.toggleSidebar(true)" aria-label="เมนู">☰</button>
        <h1 id="page-title"></h1>
        <div class="topbar-right">
          <button class="icon-btn" onclick="app.toggleNotif()" aria-label="การแจ้งเตือน">🔔<span id="bell-badge" class="badge hidden">0</span></button>
          <button class="icon-btn no-print" onclick="app.changePassword()" aria-label="เปลี่ยนรหัสผ่าน" title="เปลี่ยนรหัสผ่าน">🔑</button>
          <div class="user-chip">
            <span class="avatar">${esc((u.name || '?').trim().charAt(0))}</span>
            <div><strong>${esc(u.name)}</strong><small>${ROLE_LABEL[u.role] || u.role}${u.role === 'member' && u.member_type ? ' • ' + TYPE_LABEL[u.member_type] : ''}</small></div>
          </div>
          <button class="btn btn-ghost btn-sm no-print" onclick="app.logout()">ออกจากระบบ</button>
        </div>
        <div id="notif-panel" class="notif-panel hidden"></div>
      </header>
      <main id="content" class="content"></main>
    </div>
  </div>`;
  renderNav();
  if (state.notifTimer) clearInterval(state.notifTimer);
  state.notifTimer = setInterval(() => { if (state.user) loadUnread().catch(() => {}); }, 25000);
  loadUnread().catch(() => {});
  route();
}

function renderNav() {
  const page = currentPage();
  $('#nav').innerHTML = navItems().map(([key, label, ico]) =>
    `<button class="nav-item ${key === page ? 'active' : ''}" onclick="app.go('${key}')"><span class="ico">${ico}</span>${label}</button>`).join('');
}

function currentPage() {
  const raw = (location.hash || '#dashboard').replace(/^#/, '').split('?')[0];
  return navItems().some((i) => i[0] === raw) ? raw : 'dashboard';
}

async function route() {
  if (!state.user) return;
  const page = currentPage();
  document.body.classList.remove('modal-open');
  renderNav();
  $('#notif-panel').classList.add('hidden');
  $('#sidebar').classList.remove('open');
  $('#overlay').classList.remove('open');
  const meta = navItems().find((i) => i[0] === page);
  $('#page-title').textContent = meta ? meta[1] : '';
  const content = $('#content');
  content.innerHTML = '<div class="empty"><span class="big">⏳</span>กำลังโหลดข้อมูล...</div>';
  const views = {
    dashboard: viewDashboard,
    books: viewBooks,
    loans: viewLoans,
    'my-loans': viewMyLoans,
    reservations: viewReservations,
    fines: viewFines,
    'my-fines': viewMyFines,
    members: viewMembers,
    reports: viewReports,
    settings: viewSettings,
  };
  try {
    await views[page]();
  } catch (e) {
    content.innerHTML = `<div class="card"><div class="empty"><span class="big">⚠️</span>${esc(e.message || 'โหลดข้อมูลไม่สำเร็จ')}</div></div>`;
  }
}

function toggleSidebar(open) {
  $('#sidebar').classList.toggle('open', open);
  $('#overlay').classList.toggle('open', open);
}

/* ================= Notifications ================= */
async function loadUnread() {
  if (!state.token) return;
  const d = await api('/notifications');
  state.unread = d.unread;
  state.notifications = d.items;
  const badge = $('#bell-badge');
  if (badge) {
    badge.textContent = d.unread > 99 ? '99+' : d.unread;
    badge.classList.toggle('hidden', !d.unread);
  }
  const panel = $('#notif-panel');
  if (panel && !panel.classList.contains('hidden')) renderNotifPanel();
}

const NOTIF_ICON = { loan: '📥', return: '📤', due: '⏰', overdue: '🚨', reservation: '🔖', fine: '💰', stock: '📦', info: 'ℹ️' };

function renderNotifPanel() {
  const items = state.notifications || [];
  $('#notif-panel').innerHTML = `
    <div class="notif-head"><strong>🔔 การแจ้งเตือน</strong>
      ${state.unread ? '<button class="btn btn-ghost btn-sm" onclick="app.readAllNotifs()">อ่านทั้งหมด</button>' : ''}</div>
    ${items.length ? items.map((n) => `
      <div class="notif-item ${n.is_read ? '' : 'unread'}" onclick="app.openNotif(${Number(n.id)})">
        <span class="notif-icon">${NOTIF_ICON[n.type] || 'ℹ️'}</span>
        <div style="flex:1"><div class="t">${esc(n.title)}</div><div class="m">${esc(n.message)}</div><div class="when">${fmtDateTime(n.created_at)}</div></div>
        <span class="dot ${n.is_read ? 'read' : ''}"></span>
      </div>`).join('') : '<div class="empty">ยังไม่มีการแจ้งเตือน</div>'}`;
}

async function toggleNotif() {
  const panel = $('#notif-panel');
  if (!panel.classList.contains('hidden')) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  panel.innerHTML = '<div class="empty">กำลังโหลด...</div>';
  try { await loadUnread(); } catch (e) { panel.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function openNotif(id) {
  const n = (state.notifications || []).find((x) => x.id === id);
  await run(() => api(`/notifications/${Number(id)}/read`, { method: 'POST' }));
  await loadUnread().catch(() => {});
  const link = n?.link || '';
  if (link && link.startsWith('#')) location.hash = link;
  else route();
}

async function readAllNotifs() {
  await run(() => api('/notifications/read-all', { method: 'POST' }));
  await loadUnread().catch(() => {});
}
function closeNotif() { const p = $('#notif-panel'); if (p) p.classList.add('hidden'); }

/* ================= Helpers ================= */
function coverMini(path) {
  return `<span class="cover-mini">${path ? `<img src="${esc(path)}" alt="">` : '📕'}</span>`;
}
function emptyBox(text, sub = '') {
  return `<div class="empty"><span class="big">📭</span>${esc(text)}${sub ? `<div class="small">${esc(sub)}</div>` : ''}</div>`;
}
function statCard(label, value, sub = '', cls = '') {
  return `<div class="stat ${cls}"><span class="label">${esc(label)}</span><span class="value">${value}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;
}
function chartHtml(rows, labelFn) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.borrowed, r.returned)));
  return `<div class="legend"><span><span class="sw" style="background:#14b8a6"></span>ยืม</span><span><span class="sw" style="background:#6366f1"></span>คืน</span></div>
    <div class="chart">${rows.map((r) => `<div class="chart-col">
      <div class="chart-bars">
        <div class="chart-bar borrow" style="height:${(r.borrowed / max) * 100}%" title="ยืม ${r.borrowed} รายการ"></div>
        <div class="chart-bar return" style="height:${(r.returned / max) * 100}%" title="คืน ${r.returned} รายการ"></div>
      </div><span class="chart-label">${esc(labelFn(r))}</span></div>`).join('')}</div>`;
}
function monthLabel(period) {
  const [y, m] = period.split('-').map(Number);
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('th-TH', { month: 'short', year: '2-digit' });
}

/* ================= Dashboard ================= */
async function viewDashboard() {
  if (state.user.role === 'member') return memberDashboard();
  return staffDashboard();
}

async function memberDashboard() {
  const [sum, loans] = await Promise.all([api('/my/summary'), api('/my/loans')]);
  state.myLoans = loans;
  const active = loans.filter((l) => l.status !== 'returned');
  const expDays = sum.card_expiry ? Math.ceil((new Date(sum.card_expiry) - new Date()) / 86400000) : null;
  const cardNotice = expDays !== null && expDays < 0
    ? '<div class="notice danger">⚠️ บัตรสมาชิกของคุณหมดอายุแล้ว กรุณาติดต่อบรรณารักษ์เพื่อต่ออายุบัตรก่อนยืมหนังสือ</div>'
    : expDays !== null && expDays <= 30
      ? `<div class="notice warn">⏳ บัตรสมาชิกของคุณจะหมดอายุในอีก ${expDays} วัน (${fmtDate(sum.card_expiry)})</div>` : '';

  $('#content').innerHTML = `
    ${cardNotice}
    <div class="stats-grid">
      ${statCard('หนังสือที่กำลังยืม', `${sum.active_loans}/${sum.limits.max_books}`, `ยืมได้ครั้งละ ${sum.limits.loan_days} วัน`)}
      ${statCard('เกินกำหนดคืน', sum.overdue_loans, sum.overdue_loans ? 'กรุณาคืนโดยเร็วที่สุด' : 'ไม่มีรายการเกินกำหนด', sum.overdue_loans ? 'danger' : 'success')}
      ${statCard('ค่าปรับค้างชำระ', `${money(sum.unpaid_fines)} บาท`, `ค่าปรับวันละ ${sum.limits.fine_per_day} บาท`, sum.unpaid_fines > 0 ? 'warning' : '')}
      ${statCard('การจองหนังสือ', sum.active_reservations, 'รายการที่รอคิว/พร้อมรับ', 'info')}
    </div>
    <div class="card">
      <div class="section-head"><h2>📖 หนังสือที่กำลังยืม</h2>
        <button class="btn btn-outline btn-sm" onclick="app.go('books')">📚 ไปค้นหาหนังสือ</button></div>
      ${active.length ? active.map(memberLoanItem).join('') : emptyBox('ยังไม่มีหนังสือที่กำลังยืม', 'ค้นหาหนังสือที่ต้องการแล้วกด "ยืมหนังสือ" ได้เลย')}
    </div>
    <div class="card">
      <div class="card-title">ℹ️ ข้อมูลบัตรสมาชิก</div>
      <div class="small">ประเภทสมาชิก: <strong>${TYPE_LABEL[sum.member_type] || '-'}</strong> • วันหมดอายุบัตร: <strong>${sum.card_expiry ? fmtDate(sum.card_expiry) : '-'}</strong> • ประวัติการยืมทั้งหมด: <strong>${sum.total_loans}</strong> ครั้ง</div>
    </div>`;
}

function memberLoanItem(l) {
  const overdue = l.status === 'overdue';
  const daysLeft = Math.ceil((new Date(l.due_at) - new Date()) / 86400000);
  return `<div class="member-loan-card">
    <div class="book-cell">${coverMini(l.cover_path)}<div><strong>${esc(l.book_title)}</strong><small>${esc(l.book_author)}</small></div></div>
    <div>
      ${overdue
        ? `<span class="chip chip-danger">เกินกำหนด ${l.days_overdue} วัน • ค่าปรับ ${money(l.accrued_fine)} บาท</span>`
        : `<span class="chip chip-info">กำหนดคืน ${fmtDate(l.due_at)} (อีก ${Math.max(daysLeft, 0)} วัน)</span>`}
      <div class="small muted">ต่ออายุแล้ว ${l.renewed_count} ครั้ง</div>
    </div>
    <div class="actions">
      <button class="btn btn-ghost btn-sm" onclick="app.renewLoan(${l.id})">🔄 ต่ออายุ</button>
      <button class="btn btn-sm" onclick="app.returnOwn(${l.id})">📤 คืนหนังสือ</button>
    </div>
  </div>`;
}

async function staffDashboard() {
  const d = await api('/reports/dashboard');
  const s = d.stats;
  $('#content').innerHTML = `
    <div class="stats-grid">
      ${statCard('หนังสือในระบบ', `${money(s.total_titles)} รายการ`, `ทั้งหมด ${money(s.total_copies)} เล่ม • ว่าง ${money(s.available_copies)} เล่ม`)}
      ${statCard('กำลังถูกยืม', money(s.active_loans), `ยืมวันนี้ ${s.borrowed_today} • คืนวันนี้ ${s.returned_today}`, 'info')}
      ${statCard('เกินกำหนดคืน', money(s.overdue_loans), `ค่าปรับที่กำลังเกิดขึ้น ${money(s.accruing_fines_amount)} บาท`, s.overdue_loans ? 'danger' : 'success')}
      ${statCard('ค่าปรับค้างชำระ', `${money(s.unpaid_fines_amount)} บาท`, `ค้างชำระ ${s.unpaid_fines_count} รายการ • ชำระแล้วรวม ${money(s.paid_fines_total)} บาท`, s.unpaid_fines_amount > 0 ? 'warning' : '')}
      ${statCard('สมาชิก', `${money(s.active_members)}/${money(s.total_members)}`, 'ใช้งาน / ทั้งหมด')}
      ${statCard('การจอง', `${s.waiting_reservations + s.ready_reservations}`, `รอคิว ${s.waiting_reservations} • พร้อมรับ ${s.ready_reservations}`, 'warning')}
    </div>
    <div class="two-col">
      <div class="card">
        <div class="card-title">📦 สต็อกเหลือน้อย (≤ ${s.low_stock_threshold} เล่ม)</div>
        ${d.low_stock.length ? `<div class="table-wrap"><table><thead><tr><th>ชื่อเรื่อง</th><th>คงเหลือ</th><th>ทั้งหมด</th></tr></thead><tbody>
          ${d.low_stock.map((b) => `<tr><td>${esc(b.title)}</td><td><span class="chip chip-danger">${b.available_copies}</span></td><td>${b.total_copies}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">สต็อกทุกรายการเพียงพอ</div>'}
      </div>
      <div class="card">
        <div class="card-title">🔥 หนังสือยอดนิยม</div>
        ${d.popular_books.length ? d.popular_books.map((b, i) => `
          <div class="member-loan-card">
            <div class="book-cell">${coverMini(b.cover_path)}<div><strong>${i + 1}. ${esc(b.title)}</strong><small>${esc(b.author)}</small></div></div>
            <span class="chip chip-primary">ยืม ${b.loan_count} ครั้ง</span>
          </div>`).join('') : '<div class="empty">ยังไม่มีข้อมูลการยืม</div>'}
      </div>
    </div>
    <div class="two-col" style="margin-top:16px">
      <div class="card">
        <div class="card-title">🚨 หนังสือเกินกำหนดคืน</div>
        ${d.overdue_loans.length ? `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>สมาชิก</th><th>เกินกำหนด</th><th>ค่าปรับ</th></tr></thead><tbody>
          ${d.overdue_loans.map((l) => `<tr><td>${esc(l.book_title)}</td><td>${esc(l.member_name)}<br><small class="muted">${esc(l.member_student_id || l.member_email)}</small></td><td><span class="chip chip-danger">${l.days_overdue} วัน</span></td><td>${money(l.accrued_fine)} บาท</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">ไม่มีหนังสือเกินกำหนด 🎉</div>'}
      </div>
      <div class="card">
        <div class="card-title">💰 สมาชิกที่ค้างค่าปรับ</div>
        ${d.outstanding_members.length ? `<div class="table-wrap"><table><thead><tr><th>สมาชิก</th><th>ค้างชำระ</th><th>กำลังเกิดขึ้น</th><th>รวม</th></tr></thead><tbody>
          ${d.outstanding_members.map((m) => `<tr><td>${esc(m.name)}<br><small class="muted">${esc(m.student_id || m.email)}</small></td><td>${money(m.unpaid)}</td><td>${money(m.accruing)}</td><td><strong>${money(m.total)}</strong></td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">ไม่มีสมาชิกค้างค่าปรับ 🎉</div>'}
      </div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="section-head"><div class="card-title" style="margin:0">📈 การยืม-คืน 14 วันล่าสุด</div>
        <button class="btn btn-ghost btn-sm" onclick="app.go('reports')">ดูรายงานทั้งหมด →</button></div>
      ${chartHtml(d.daily, (r) => r.period.slice(5))}
    </div>`;
}

/* ================= Change password ================= */
function changePassword() {
  openModal('เปลี่ยนรหัสผ่าน', `
    <form id="pw-form">
      <div class="field"><label>รหัสผ่านปัจจุบัน *</label><input type="password" name="current_password" required autocomplete="current-password"></div>
      <div class="field"><label>รหัสผ่านใหม่ (8 ตัวขึ้นไป) *</label><input type="password" name="new_password" required minlength="8" maxlength="128" autocomplete="new-password"></div>
      <div class="field"><label>ยืนยันรหัสผ่านใหม่ *</label><input type="password" name="confirm_password" required minlength="8" maxlength="128" autocomplete="new-password"></div>
      <div class="field-hint">หลังเปลี่ยนรหัสผ่าน อุปกรณ์อื่นที่เข้าสู่ระบบไว้จะถูกออกจากระบบ</div>
    </form>`, `<button class="btn btn-ghost" type="button" onclick="app.closeModal()">ยกเลิก</button>
      <button class="btn" type="submit" form="pw-form">💾 บันทึกรหัสผ่านใหม่</button>`);
  $('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    if (fd.new_password !== fd.confirm_password) { toast('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน', 'warning'); return; }
    const r = await run(() => api('/auth/password', { body: { current_password: fd.current_password, new_password: fd.new_password } }));
    if (r) {
      closeModal();
      toast('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว');
    }
  });
}
