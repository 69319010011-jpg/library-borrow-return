import { Router } from 'express';
import { db, getSettings, daysOverdue } from '../db.js';
import { authRequired, requireRole, isStaff } from '../auth.js';
import { AppError, borrowBook, returnBook, renewLoan, refreshOverdue, finePerDay, maxBooksFor, loanDaysFor, toId, text, qs } from '../services.js';

const router = Router();
router.use(authRequired);

const loanSelect = `SELECT l.*, b.title AS book_title, b.author AS book_author, b.cover_path, b.isbn,
  u.name AS member_name, u.email AS member_email, u.student_id AS member_student_id, u.member_type,
  p.name AS processed_by_name
  FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id LEFT JOIN users p ON p.id = l.processed_by`;

function enrich(loan, s, now = new Date()) {
  const overdueDays = loan.status === 'returned' ? Math.max(0, daysOverdue(loan.due_at, loan.returned_at)) : daysOverdue(loan.due_at, now);
  const active = loan.status !== 'returned';
  return {
    ...loan,
    days_overdue: active ? overdueDays : 0,
    accrued_fine: active ? overdueDays * finePerDay(s) : 0,
    fine_status: loan.status === 'returned' && loan.fine_amount > 0 ? (loan.fine_paid ? 'paid' : loan.fine_waived ? 'waived' : 'unpaid') : null,
  };
}

// staff list all loans
router.get('/loans', requireRole('admin', 'librarian'), (req, res) => {
  refreshOverdue();
  const s = getSettings();
  const status = qs(req.query.status, 20);
  const search = qs(req.query.search, 100).trim();
  const where = [];
  const params = [];
  if (['borrowed', 'overdue', 'returned', 'active'].includes(status)) {
    if (status === 'active') where.push("l.status IN ('borrowed','overdue')");
    else {
      where.push('l.status = ?');
      params.push(status);
    }
  }
  if (search) {
    where.push('(b.title LIKE ? OR u.name LIKE ? OR u.email LIKE ? OR u.student_id LIKE ?)');
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  const rows = db.prepare(`${loanSelect} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.borrowed_at DESC`).all(...params);
  res.json(rows.map((l) => enrich(l, s)));
});

// member own loans
router.get('/my/loans', (req, res) => {
  refreshOverdue();
  const s = getSettings();
  const rows = db.prepare(`${loanSelect} WHERE l.user_id = ? ORDER BY l.borrowed_at DESC`).all(req.user.id);
  res.json(rows.map((l) => enrich(l, s)));
});

// member summary
router.get('/my/summary', (req, res) => {
  refreshOverdue();
  const s = getSettings();
  const active = db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE user_id = ? AND status IN ('borrowed','overdue')`).get(req.user.id).c;
  const overdue = db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE user_id = ? AND status = 'overdue'`).get(req.user.id).c;
  const unpaid = db.prepare(`SELECT COALESCE(SUM(fine_amount),0) AS s FROM loans WHERE user_id = ? AND status = 'returned' AND fine_amount > 0 AND fine_paid = 0 AND fine_waived = 0`).get(req.user.id).s;
  const reservations = db.prepare(`SELECT COUNT(*) AS c FROM reservations WHERE user_id = ? AND status IN ('waiting','ready')`).get(req.user.id).c;
  const totalLoans = db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE user_id = ?`).get(req.user.id).c;
  const unread = db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0`).get(req.user.id).c;
  res.json({
    active_loans: active,
    overdue_loans: overdue,
    unpaid_fines: unpaid,
    active_reservations: reservations,
    total_loans: totalLoans,
    unread_notifications: unread,
    limits: { max_books: maxBooksFor(req.user, s), loan_days: loanDaysFor(req.user, s), fine_per_day: finePerDay(s) },
    member_type: req.user.member_type,
    card_expiry: req.user.card_expiry,
  });
});

// borrow: member self or staff on behalf of member
router.post('/loans', (req, res) => {
  const body = req.body || {};
  const bookId = toId(body.book_id, 'หนังสือ');
  let targetId = req.user.id;
  if (isStaff(req.user)) {
    if (body.user_id !== undefined && body.user_id !== null && body.user_id !== '') targetId = toId(body.user_id, 'สมาชิก');
    else if (body.identifier !== undefined && body.identifier !== null && body.identifier !== '') {
      const ident = text(body.identifier, 254, 'ข้อมูลสมาชิก');
      const u = db.prepare(`SELECT id FROM users WHERE role = 'member' AND (email = ? OR student_id = ? OR phone = ?)`).get(ident, ident, ident);
      if (!u) throw new AppError('ไม่พบสมาชิกจากข้อมูลที่ระบุ', 404);
      targetId = u.id;
    } else throw new AppError('กรุณาเลือกสมาชิกที่ต้องการบันทึกการยืม');
  }
  res.status(201).json(borrowBook(targetId, bookId, req.user.id));
});

// return
router.post('/loans/:id/return', (req, res) => {
  const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(toId(req.params.id, 'รายการยืม'));
  if (!loan) throw new AppError('ไม่พบรายการยืม', 404);
  let condition = req.body?.condition === undefined ? 'good' : req.body.condition;
  if (req.user.role === 'member') {
    if (loan.user_id !== req.user.id) throw new AppError('คุณไม่มีสิทธิ์คืนรายการนี้', 403);
    condition = 'good';
  }
  res.json(returnBook(loan.id, condition, req.user.id));
});

// renew
router.post('/loans/:id/renew', (req, res) => {
  res.json(renewLoan(toId(req.params.id, 'รายการยืม'), req.user));
});

export default router;
