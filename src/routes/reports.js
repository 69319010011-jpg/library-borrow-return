import { Router } from 'express';
import { db, getSettings, DAY, iso, daysOverdue } from '../db.js';
import { authRequired, requireRole } from '../auth.js';
import { refreshOverdue, expireReservations, finePerDay, AppError, qs } from '../services.js';

const router = Router();
router.use('/reports', authRequired, requireRole('admin', 'librarian'));

const localDate = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

// Parse a YYYY-MM-DD query value as a real calendar date (rejects 2026-02-31 and junk).
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function parseLocalDate(v, endOfDay = false) {
  if (!DATE_RE.test(v)) throw new AppError('รูปแบบวันที่ไม่ถูกต้อง (YYYY-MM-DD)');
  const d = new Date(`${v}T${endOfDay ? '23:59:59' : '00:00:00'}`);
  if (Number.isNaN(d.getTime()) || localDate(d) !== v) throw new AppError('วันที่ไม่ถูกต้อง');
  return d;
}
const MAX_RANGE_MS = 5 * 366 * DAY;

function series(group, from, to) {
  const borrowed = db.prepare(`SELECT date(borrowed_at, 'localtime') AS d, COUNT(*) AS c FROM loans WHERE borrowed_at >= ? AND borrowed_at <= ? GROUP BY d`).all(from, to);
  const returned = db.prepare(`SELECT date(returned_at, 'localtime') AS d, COUNT(*) AS c FROM loans WHERE returned_at IS NOT NULL AND returned_at >= ? AND returned_at <= ? GROUP BY d`).all(from, to);
  const bMap = Object.fromEntries(borrowed.map((r) => [r.d, r.c]));
  const rMap = Object.fromEntries(returned.map((r) => [r.d, r.c]));

  if (group === 'month') {
    const mMap = (map) => {
      const out = {};
      for (const [d, c] of Object.entries(map)) {
        const m = d.slice(0, 7);
        out[m] = (out[m] || 0) + c;
      }
      return out;
    };
    const bm = mMap(bMap), rm = mMap(rMap);
    const start = new Date(from), end = new Date(to);
    const rows = [];
    let cur = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cur <= end) {
      const m = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}`;
      rows.push({ period: m, borrowed: bm[m] || 0, returned: rm[m] || 0 });
      cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1);
    }
    return rows;
  }
  const rows = [];
  let cur = new Date(from);
  const end = new Date(to);
  while (cur <= end) {
    const d = localDate(cur);
    rows.push({ period: d, borrowed: bMap[d] || 0, returned: rMap[d] || 0 });
    cur = new Date(cur.getTime() + DAY);
  }
  return rows;
}

router.get('/reports/dashboard', (req, res) => {
  refreshOverdue();
  expireReservations();
  const s = getSettings();
  const now = new Date();
  const todayStr = localDate(now);
  const threshold = Number(s.low_stock_threshold || 2);

  const one = (sql, ...p) => db.prepare(sql).get(...p);

  const totalTitles = one(`SELECT COUNT(*) AS c FROM books WHERE status = 'active'`).c;
  const totalCopies = one(`SELECT COALESCE(SUM(total_copies),0) AS c FROM books WHERE status = 'active'`).c;
  const availableCopies = one(`SELECT COALESCE(SUM(available_copies),0) AS c FROM books WHERE status = 'active'`).c;
  const totalMembers = one(`SELECT COUNT(*) AS c FROM users WHERE role = 'member'`).c;
  const activeMembers = one(`SELECT COUNT(*) AS c FROM users WHERE role = 'member' AND status = 'active'`).c;
  const activeLoans = one(`SELECT COUNT(*) AS c FROM loans WHERE status IN ('borrowed','overdue')`).c;
  const overdueLoans = one(`SELECT COUNT(*) AS c FROM loans WHERE status = 'overdue'`).c;
  const waitingReservations = one(`SELECT COUNT(*) AS c FROM reservations WHERE status = 'waiting'`).c;
  const readyReservations = one(`SELECT COUNT(*) AS c FROM reservations WHERE status = 'ready'`).c;
  const unpaid = one(`SELECT COUNT(*) AS c, COALESCE(SUM(fine_amount),0) AS s FROM loans WHERE status = 'returned' AND fine_amount > 0 AND fine_paid = 0 AND fine_waived = 0`);
  const paidTotal = one(`SELECT COALESCE(SUM(amount),0) AS s FROM payments`).s;
  const borrowedToday = one(`SELECT COUNT(*) AS c FROM loans WHERE date(borrowed_at, 'localtime') = ?`, todayStr).c;
  const returnedToday = one(`SELECT COUNT(*) AS c FROM loans WHERE returned_at IS NOT NULL AND date(returned_at, 'localtime') = ?`, todayStr).c;

  const overdueRows = db.prepare(`SELECT l.*, b.title AS book_title, u.name AS member_name, u.email AS member_email, u.student_id AS member_student_id
    FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id WHERE l.status = 'overdue' ORDER BY l.due_at ASC`).all();
  const accruingByUser = {};
  let accruingTotal = 0;
  for (const l of overdueRows) {
    const amount = daysOverdue(l.due_at) * finePerDay(s);
    accruingTotal += amount;
    if (!accruingByUser[l.user_id]) accruingByUser[l.user_id] = { user_id: l.user_id, name: l.member_name, email: l.member_email, student_id: l.member_student_id, unpaid: 0, accruing: 0, overdue_books: 0 };
    accruingByUser[l.user_id].accruing += amount;
    accruingByUser[l.user_id].overdue_books += 1;
  }
  const unpaidByUser = db.prepare(`SELECT u.id AS user_id, u.name, u.email, u.student_id, COALESCE(SUM(l.fine_amount),0) AS unpaid, COUNT(*) AS unpaid_count
    FROM loans l JOIN users u ON u.id = l.user_id WHERE l.status = 'returned' AND l.fine_amount > 0 AND l.fine_paid = 0 AND l.fine_waived = 0 GROUP BY u.id`).all();
  const outstandingMap = { ...accruingByUser };
  for (const r of unpaidByUser) {
    if (!outstandingMap[r.user_id]) outstandingMap[r.user_id] = { user_id: r.user_id, name: r.name, email: r.email, student_id: r.student_id, unpaid: 0, accruing: 0, overdue_books: 0 };
    outstandingMap[r.user_id].unpaid = r.unpaid;
    outstandingMap[r.user_id].unpaid_count = r.unpaid_count;
  }
  const outstandingMembers = Object.values(outstandingMap).map((m) => ({ ...m, total: m.unpaid + m.accruing })).sort((a, b) => b.total - a.total);

  const lowStock = db.prepare(`SELECT id, title, author, total_copies, available_copies FROM books WHERE status = 'active' AND available_copies <= ? ORDER BY available_copies ASC, title ASC`).all(threshold);

  const popularBooks = db.prepare(`SELECT b.id, b.title, b.author, b.cover_path, COUNT(l.id) AS loan_count
    FROM loans l JOIN books b ON b.id = l.book_id GROUP BY b.id ORDER BY loan_count DESC, b.title ASC LIMIT 8`).all();

  const from60 = iso(new Date(now.getTime() - 59 * DAY));
  const monthlyFrom = new Date(now.getFullYear(), now.getMonth() - 11, 1).getTime();
  const daily = series('day', from60, iso(now)).slice(-14);
  const monthly = series('month', iso(new Date(monthlyFrom)), iso(now));

  res.json({
    today: todayStr,
    stats: {
      total_titles: totalTitles,
      total_copies: totalCopies,
      available_copies: availableCopies,
      borrowed_copies: totalCopies - availableCopies,
      total_members: totalMembers,
      active_members: activeMembers,
      active_loans: activeLoans,
      overdue_loans: overdueLoans,
      waiting_reservations: waitingReservations,
      ready_reservations: readyReservations,
      unpaid_fines_count: unpaid.c,
      unpaid_fines_amount: unpaid.s,
      accruing_fines_amount: accruingTotal,
      paid_fines_total: paidTotal,
      borrowed_today: borrowedToday,
      returned_today: returnedToday,
      low_stock_threshold: threshold,
    },
    low_stock: lowStock,
    popular_books: popularBooks,
    outstanding_members: outstandingMembers,
    overdue_loans: overdueRows.map((l) => ({ ...l, days_overdue: daysOverdue(l.due_at), accrued_fine: daysOverdue(l.due_at) * finePerDay(s) })),
    daily,
    monthly,
    settings: s,
  });
});

router.get('/reports/loans', (req, res) => {
  const fromQ = qs(req.query.from, 10);
  const toQ = qs(req.query.to, 10);
  const group = qs(req.query.group, 10) === 'month' ? 'month' : 'day';
  const now = new Date();
  const toDate = toQ ? parseLocalDate(toQ, true) : now;
  const fromDate = fromQ ? parseLocalDate(fromQ, false) : new Date(now.getTime() - 29 * DAY);
  if (fromDate > toDate) throw new AppError('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');
  if (toDate.getTime() - fromDate.getTime() > MAX_RANGE_MS) throw new AppError('ช่วงวันที่ต้องไม่เกิน 5 ปี');
  const fromIso = iso(fromDate), toIso = iso(toDate);
  res.json({ group, from: fromIso, to: toIso, rows: series(group, fromIso, toIso) });
});

// ---------- CSV export ----------
function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  // Prevent CSV formula injection when the file is opened in Excel / Sheets.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(headers, rows) {
  const lines = [headers.map((h) => csvCell(h.label)).join(',')];
  for (const r of rows) lines.push(headers.map((h) => csvCell(typeof h.value === 'function' ? h.value(r) : r[h.value])).join(','));
  return '\uFEFF' + lines.join('\r\n');
}
const fmtD = (d) => (d ? new Date(d).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '');
const condThai = { good: 'ปกติ', damaged: 'ชำรุด', lost: 'สูญหาย' };

router.get('/reports/export', (req, res) => {
  refreshOverdue();
  const type = qs(req.query.type, 20) || 'loans';
  const fromQ = qs(req.query.from, 10);
  const toQ = qs(req.query.to, 10);
  const fromDate = fromQ ? parseLocalDate(fromQ, false) : null;
  const toDate = toQ ? parseLocalDate(toQ, true) : null;
  if (fromDate && toDate) {
    if (fromDate > toDate) throw new AppError('วันที่เริ่มต้นต้องไม่เกินวันที่สิ้นสุด');
    if (toDate.getTime() - fromDate.getTime() > MAX_RANGE_MS) throw new AppError('ช่วงวันที่ต้องไม่เกิน 5 ปี');
  }
  let headers = [], rows = [], filename = 'export.csv';
  if (type === 'loans') {
    filename = 'loans.csv';
    const where = [];
    const params = [];
    if (fromDate) { where.push('l.borrowed_at >= ?'); params.push(iso(fromDate)); }
    if (toDate) { where.push('l.borrowed_at <= ?'); params.push(iso(toDate)); }
    rows = db.prepare(`SELECT l.*, b.title AS book_title, u.name AS member_name, u.email AS member_email, u.student_id AS member_student_id
      FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.borrowed_at DESC`).all(...params);
    headers = [
      { label: 'รหัสรายการ', value: 'id' }, { label: 'ชื่อหนังสือ', value: 'book_title' }, { label: 'สมาชิก', value: 'member_name' },
      { label: 'อีเมล', value: 'member_email' }, { label: 'รหัสนักศึกษา', value: 'member_student_id' },
      { label: 'วันที่ยืม', value: (r) => fmtD(r.borrowed_at) }, { label: 'กำหนดคืน', value: (r) => fmtD(r.due_at) },
      { label: 'วันที่คืน', value: (r) => fmtD(r.returned_at) }, { label: 'สถานะ', value: (r) => ({ borrowed: 'กำลังยืม', overdue: 'เกินกำหนด', returned: 'คืนแล้ว' }[r.status] || r.status) },
      { label: 'สภาพที่คืน', value: (r) => condThai[r.return_condition] || '' }, { label: 'ต่ออายุ (ครั้ง)', value: 'renewed_count' },
      { label: 'ค่าปรับ (บาท)', value: 'fine_amount' },
      { label: 'สถานะค่าปรับ', value: (r) => (r.fine_amount > 0 ? (r.fine_paid ? 'ชำระแล้ว' : r.fine_waived ? 'ยกเว้น' : 'ค้างชำระ') : '-') },
    ];
  } else if (type === 'books') {
    filename = 'books.csv';
    rows = db.prepare(`SELECT b.*, c.name AS category_name, c.ddc_code AS category_ddc FROM books b LEFT JOIN categories c ON c.id = b.category_id WHERE b.status = 'active' ORDER BY b.ddc_number, b.title`).all();
    headers = [
      { label: 'รหัส', value: 'id' }, { label: 'ชื่อเรื่อง', value: 'title' }, { label: 'ผู้แต่ง', value: 'author' }, { label: 'สำนักพิมพ์', value: 'publisher' },
      { label: 'ปีที่พิมพ์', value: 'year' }, { label: 'ISBN', value: 'isbn' }, { label: 'เลขดิวอี้ (DDC)', value: 'ddc_number' },
      { label: 'หมวดหมู่', value: (r) => (r.category_ddc ? `${r.category_ddc} ${r.category_name || ''}`.trim() : r.category_name || '') },
      { label: 'จำนวนทั้งหมด', value: 'total_copies' }, { label: 'คงเหลือ', value: 'available_copies' },
      { label: 'สถานะ', value: (r) => (r.available_copies > 0 ? 'ว่าง' : 'ไม่ว่าง') },
    ];
  } else if (type === 'members') {
    filename = 'members.csv';
    rows = db.prepare(`SELECT * FROM users WHERE role = 'member' ORDER BY id`).all();
    headers = [
      { label: 'รหัส', value: 'id' }, { label: 'ชื่อ-นามสกุล', value: 'name' }, { label: 'อีเมล', value: 'email' }, { label: 'รหัสนักศึกษา', value: 'student_id' },
      { label: 'เบอร์โทร', value: 'phone' }, { label: 'ประเภทสมาชิก', value: (r) => ({ student: 'นักศึกษา', teacher: 'อาจารย์', public: 'บุคคลทั่วไป' }[r.member_type] || '') },
      { label: 'วันหมดอายุบัตร', value: (r) => (r.card_expiry ? new Date(r.card_expiry).toLocaleDateString('th-TH') : '') },
      { label: 'สถานะ', value: (r) => (r.status === 'active' ? 'ใช้งาน' : 'ถูกระงับ') },
    ];
  } else if (type === 'fines') {
    filename = 'fines.csv';
    rows = db.prepare(`SELECT l.*, b.title AS book_title, u.name AS member_name, u.email AS member_email,
        (SELECT method FROM payments p WHERE p.loan_id = l.id ORDER BY p.paid_at DESC LIMIT 1) AS pay_method,
        (SELECT paid_at FROM payments p WHERE p.loan_id = l.id ORDER BY p.paid_at DESC LIMIT 1) AS paid_at
      FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id WHERE l.status = 'returned' AND l.fine_amount > 0 ORDER BY l.returned_at DESC`).all();
    headers = [
      { label: 'รหัสรายการยืม', value: 'id' }, { label: 'ชื่อหนังสือ', value: 'book_title' }, { label: 'สมาชิก', value: 'member_name' }, { label: 'อีเมล', value: 'member_email' },
      { label: 'วันที่คืน', value: (r) => fmtD(r.returned_at) }, { label: 'ค่าปรับ (บาท)', value: 'fine_amount' },
      { label: 'สถานะ', value: (r) => (r.fine_paid ? 'ชำระแล้ว' : r.fine_waived ? 'ยกเว้น' : 'ค้างชำระ') },
      { label: 'วิธีชำระ', value: (r) => ({ cash: 'เงินสด', transfer: 'โอนเงิน' }[r.pay_method] || '') },
      { label: 'วันที่ชำระ', value: (r) => fmtD(r.paid_at) }, { label: 'เหตุผลยกเว้น', value: 'waive_reason' },
    ];
  } else {
    return res.status(400).json({ error: 'ประเภทข้อมูลที่ส่งออกไม่ถูกต้อง' });
  }
  const csv = toCsv(headers, rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
});

export default router;
