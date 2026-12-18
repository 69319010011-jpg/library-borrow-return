/* ================= Reports ================= */
const reportRange = { from: toInputDate(new Date(Date.now() - 29 * 86400000)), to: toInputDate(new Date()), group: 'day' };

async function viewReports() {
  const q = new URLSearchParams({ from: reportRange.from, to: reportRange.to, group: reportRange.group });
  const [d, rep] = await Promise.all([api('/reports/dashboard'), api('/reports/loans?' + q.toString())]);
  const s = d.stats;
  const totalOutstanding = d.outstanding_members.reduce((sum, m) => sum + m.total, 0);
  $('#content').innerHTML = `
    <div class="toolbar no-print">
      <button class="btn" onclick="app.exportCsv('loans')">📥 ส่งออกการยืม-คืน (CSV)</button>
      <button class="btn btn-ghost" onclick="app.exportCsv('books')">📚 หนังสือ (CSV)</button>
      <button class="btn btn-ghost" onclick="app.exportCsv('members')">👥 สมาชิก (CSV)</button>
      <button class="btn btn-ghost" onclick="app.exportCsv('fines')">💰 ค่าปรับ (CSV)</button>
      <button class="btn btn-outline" onclick="app.printPage()">🖨️ พิมพ์รายงาน</button>
    </div>
    <div class="stats-grid">
      ${statCard('หนังสือทั้งหมด', `${money(s.total_titles)} รายการ`, `${money(s.total_copies)} เล่ม • ว่าง ${money(s.available_copies)} • ถูกยืม ${money(s.borrowed_copies)}`)}
      ${statCard('กำลังถูกยืม', money(s.active_loans), `ยืมวันนี้ ${s.borrowed_today} • คืนวันนี้ ${s.returned_today}`, 'info')}
      ${statCard('เกินกำหนดคืน', money(s.overdue_loans), `ค่าปรับกำลังเกิดขึ้น ${money(s.accruing_fines_amount)} บาท`, s.overdue_loans ? 'danger' : 'success')}
      ${statCard('สมาชิก', money(s.total_members), `ใช้งาน ${money(s.active_members)} คน`)}
      ${statCard('ค่าปรับค้างชำระ', `${money(s.unpaid_fines_amount)} บาท`, `ค้าง ${money(s.unpaid_fines_count)} รายการ • เก็บได้แล้ว ${money(s.paid_fines_total)} บาท`, s.unpaid_fines_amount > 0 ? 'warning' : '')}
      ${statCard('ยอดค้างรวมทุกประเภท', `${money(totalOutstanding)} บาท`, `สมาชิกที่ค้าง ${d.outstanding_members.length} คน`, totalOutstanding > 0 ? 'warning' : '')}
    </div>

    <div class="card">
      <div class="section-head"><h2>📈 รายงานการยืม-คืน</h2>
        <div class="toolbar no-print" style="margin:0">
          <input type="date" class="input" id="rep-from" value="${reportRange.from}">
          <span>ถึง</span>
          <input type="date" class="input" id="rep-to" value="${reportRange.to}">
          <select class="input" id="rep-group">
            <option value="day" ${reportRange.group === 'day' ? 'selected' : ''}>รายวัน</option>
            <option value="month" ${reportRange.group === 'month' ? 'selected' : ''}>รายเดือน</option>
          </select>
          <button class="btn btn-sm" onclick="app.loadReportRange()">แสดงผล</button>
        </div>
      </div>
      ${chartHtml(rep.rows, (r) => (rep.group === 'month' ? monthLabel(r.period) : r.period.slice(5)))}
      <div class="table-wrap" style="margin-top:14px;max-height:280px;overflow-y:auto"><table><thead><tr><th>${rep.group === 'month' ? 'เดือน' : 'วันที่'}</th><th>จำนวนที่ยืม</th><th>จำนวนที่คืน</th></tr></thead><tbody>
        ${rep.rows.filter((r) => r.borrowed || r.returned).reverse().map((r) => `<tr><td>${rep.group === 'month' ? monthLabel(r.period) : fmtDate(r.period + 'T00:00:00')}</td><td>${r.borrowed}</td><td>${r.returned}</td></tr>`).join('') || '<tr><td colspan="3" class="muted" style="text-align:center">ไม่มีข้อมูลในช่วงที่เลือก</td></tr>'}
      </tbody></table></div>
      <div class="pagination-note">ช่วงวันที่: ${fmtDate(rep.from)} – ${fmtDate(rep.to)}</div>
    </div>

    <div class="two-col" style="margin-top:16px">
      <div class="card">
        <div class="card-title">🔥 หนังสือยอดนิยม</div>
        <div class="table-wrap"><table><thead><tr><th>#</th><th>ชื่อเรื่อง</th><th>ผู้แต่ง</th><th>จำนวนยืม</th></tr></thead><tbody>
          ${d.popular_books.map((b, i) => `<tr><td>${i + 1}</td><td>${esc(b.title)}</td><td>${esc(b.author)}</td><td><strong>${b.loan_count}</strong></td></tr>`).join('') || '<tr><td colspan="4" class="muted">ไม่มีข้อมูล</td></tr>'}
        </tbody></table></div>
      </div>
      <div class="card">
        <div class="card-title">📦 หนังสือที่เหลือน้อย (≤ ${s.low_stock_threshold} เล่ม)</div>
        <div class="table-wrap"><table><thead><tr><th>ชื่อเรื่อง</th><th>ผู้แต่ง</th><th>คงเหลือ</th><th>ทั้งหมด</th></tr></thead><tbody>
          ${d.low_stock.map((b) => `<tr><td>${esc(b.title)}</td><td>${esc(b.author)}</td><td><span class="chip chip-danger">${b.available_copies}</span></td><td>${b.total_copies}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">สต็อกทุกรายการเพียงพอ</td></tr>'}
        </tbody></table></div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-title">💰 สมาชิกที่ค้างค่าปรับ</div>
      ${d.outstanding_members.length ? `<div class="table-wrap"><table><thead><tr><th>สมาชิก</th><th>อีเมล</th><th>ค้างชำระ (คืนแล้ว)</th><th>กำลังเกิดขึ้น (เกินกำหนด)</th><th>รวม</th></tr></thead><tbody>
        ${d.outstanding_members.map((m) => `<tr><td>${esc(m.name)}<br><small class="muted">${esc(m.student_id || '-')}</small></td><td>${esc(m.email)}</td><td>${money(m.unpaid)} บาท</td><td>${money(m.accruing)} บาท</td><td><strong>${money(m.total)} บาท</strong></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">ไม่มีสมาชิกที่ค้างค่าปรับ 🎉</div>'}
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-title">🚨 รายการหนังสือเกินกำหนดคืน</div>
      ${d.overdue_loans.length ? `<div class="table-wrap"><table><thead><tr><th>หนังสือ</th><th>สมาชิก</th><th>วันที่ยืม</th><th>กำหนดคืน</th><th>เกินกำหนด</th><th>ค่าปรับประมาณ</th></tr></thead><tbody>
        ${d.overdue_loans.map((l) => `<tr><td>${esc(l.book_title)}</td><td>${esc(l.member_name)}<br><small class="muted">${esc(l.member_student_id || l.member_email)}</small></td><td>${fmtDate(l.borrowed_at)}</td><td>${fmtDate(l.due_at)}</td><td><span class="chip chip-danger">${l.days_overdue} วัน</span></td><td>${money(l.accrued_fine)} บาท</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">ไม่มีหนังสือเกินกำหนด 🎉</div>'}
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-title">📅 สรุปรายเดือน 12 เดือนล่าสุด</div>
      ${chartHtml(d.monthly, (r) => monthLabel(r.period))}
    </div>`;
  state.finePerDay = Number(d.settings.fine_per_day);
}

function loadReportRange() {
  const from = $('#rep-from').value;
  const to = $('#rep-to').value;
  if (from && to && from > to) { toast('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด', 'warning'); return; }
  reportRange.from = from || reportRange.from;
  reportRange.to = to || reportRange.to;
  reportRange.group = $('#rep-group').value;
  route();
}

async function downloadCsv(type, extra = '') {
  const res = await fetch(`/api/reports/export?type=${type}${extra}`, { headers: { Authorization: 'Bearer ' + state.token } });
  if (!res.ok) {
    let msg = 'ส่งออกข้อมูลไม่สำเร็จ';
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const m = /filename="?([^";]+)"?/.exec(cd);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = m ? m[1] : `${type}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportCsv(type) {
  const extra = type === 'loans' && reportRange.from && reportRange.to ? `&from=${encodeURIComponent(reportRange.from)}&to=${encodeURIComponent(reportRange.to)}` : '';
  await run(() => downloadCsv(type, extra), 'ส่งออกไฟล์ CSV เรียบร้อยแล้ว');
}

function printPage() {
  window.print();
}

/* ================= Settings ================= */
async function viewSettings() {
  const s = await api('/settings');
  const num = (key, label, hint = '', step = '1') => `<div class="field"><label>${label}</label><input type="number" name="${key}" min="0" step="${step}" required value="${esc(s[key])}"><div class="field-hint">${hint}</div></div>`;
  $('#content').innerHTML = `
    <form id="settings-form">
      <div class="card">
        <div class="card-title">📚 กติกาการยืมตามประเภทสมาชิก</div>
        <div class="settings-grid">
          ${num('loan_days_student', 'นักศึกษา – ระยะเวลายืม (วัน)')}
          ${num('max_books_student', 'นักศึกษา – ยืมได้สูงสุด (เล่ม)')}
          ${num('loan_days_teacher', 'อาจารย์ – ระยะเวลายืม (วัน)')}
          ${num('max_books_teacher', 'อาจารย์ – ยืมได้สูงสุด (เล่ม)')}
          ${num('loan_days_public', 'บุคคลทั่วไป – ระยะเวลายืม (วัน)')}
          ${num('max_books_public', 'บุคคลทั่วไป – ยืมได้สูงสุด (เล่ม)')}
        </div>
      </div>
      <div class="card">
        <div class="card-title">🔄 การต่ออายุ ค่าปรับ และการแจ้งเตือน</div>
        <div class="settings-grid">
          ${num('max_renewals', 'ต่ออายุได้สูงสุด (ครั้งต่อรายการ)', '0 = ไม่สามารถต่ออายุได้')}
          ${num('fine_per_day', 'ค่าปรับต่อวัน (บาท)', 'คิดตามจำนวนวันที่เลยกำหนดคืน', '0.5')}
          ${num('low_stock_threshold', 'แจ้งเตือนสต็อกเหลือน้อยเมื่อเหลือ (เล่ม)', 'รวมถึงหนังสือที่ถูกยืม/จองจนเหลือไม่ถึงเกณฑ์')}
          ${num('reservation_hold_days', 'กันหนังสือที่จองพร้อมรับ (วัน)', 'หากไม่มารับภายในกำหนด การจองจะหมดอายุและส่งต่อคิวถัดไป')}
          ${num('due_soon_days', 'แจ้งเตือนล่วงหน้าก่อนครบกำหนด (วัน)', 'ระบบตรวจสอบอัตโนมัติทุก 30 นาที')}
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
        <button type="button" class="btn btn-ghost" onclick="app.go('dashboard')">ย้อนกลับ</button>
        <button type="submit" class="btn">💾 บันทึกการตั้งค่า</button>
      </div>
    </form>`;
  $('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target).entries());
    const r = await run(() => api('/settings', { method: 'PUT', body: fd }));
    if (r) toast('บันทึกการตั้งค่าระบบแล้ว');
  });
}

/* ================= App actions ================= */
const app = {
  go(page) {
    if (location.hash === '#' + page) route();
    else location.hash = '#' + page;
  },
  closeModal,
  renderLogin,
  toggleSidebar,
  toggleNotif,
  openNotif,
  readAllNotifs,
  logout: async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
    forceLogout();
    toast('ออกจากระบบแล้ว');
  },
  changePassword,
  bookForm,
  addCategory,
  deleteBook,
  borrow,
  reserve,
  borrowForm,
  returnForm,
  renewLoan,
  returnOwn,
  returnOwnConfirm,
  cancelReservation,
  switchFinesTab,
  payFine,
  waiveFine,
  memberForm,
  toggleSuspend,
  memberHistory,
  loadReportRange,
  exportCsv,
  printPage,
};
window.app = app;

/* ================= Init ================= */
window.addEventListener('hashchange', () => {
  if (state.user) route();
});
document.addEventListener('click', (e) => {
  if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-backdrop')) closeModal();
  if (e.target.closest && !e.target.closest('#notif-panel') && !e.target.closest('.icon-btn')) closeNotif();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeModal(); closeNotif(); }
});

(async function init() {
  if (state.token) {
    try {
      const d = await api('/auth/me');
      state.user = d.user;
    } catch {
      state.token = null;
      localStorage.removeItem('lib_token');
    }
  }
  if (state.user) {
    if (!location.hash || location.hash === '#login') location.hash = '#dashboard';
    renderShell();
  } else {
    renderLogin('login');
  }
})();
