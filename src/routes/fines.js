import { Router } from 'express';
import { db, getSettings, daysOverdue } from '../db.js';
import { authRequired, requireRole } from '../auth.js';
import { AppError, payFine, waiveFine, refreshOverdue, finePerDay, toId, qs } from '../services.js';

const router = Router();
router.use(authRequired);

const fineSelect = `SELECT l.id, l.book_id, l.user_id, l.borrowed_at, l.due_at, l.returned_at, l.fine_amount, l.fine_paid, l.fine_waived, l.waive_reason, l.return_condition,
  b.title AS book_title, b.author AS book_author,
  u.name AS member_name, u.email AS member_email, u.student_id AS member_student_id, u.member_type
  FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id
  WHERE l.status = 'returned' AND l.fine_amount > 0`;

function attachPayments(rows) {
  return rows.map((r) => ({
    ...r,
    fine_status: r.fine_paid ? 'paid' : r.fine_waived ? 'waived' : 'unpaid',
    payments: db.prepare(`SELECT p.*, u.name AS recorded_by_name FROM payments p LEFT JOIN users u ON u.id = p.recorded_by WHERE p.loan_id = ? ORDER BY p.paid_at DESC`).all(r.id),
  }));
}

// staff: fines list
router.get('/fines', requireRole('admin', 'librarian'), (req, res) => {
  const status = qs(req.query.status, 20);
  const search = qs(req.query.search, 100).trim();
  const where = [];
  const params = [];
  if (status === 'unpaid') where.push('l.fine_paid = 0 AND l.fine_waived = 0');
  else if (status === 'paid') where.push('l.fine_paid = 1');
  else if (status === 'waived') where.push('l.fine_waived = 1');
  if (search) {
    where.push('(b.title LIKE ? OR u.name LIKE ? OR u.email LIKE ? OR u.student_id LIKE ?)');
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  const rows = db.prepare(`${fineSelect} ${where.length ? 'AND ' + where.join(' AND ') : ''} ORDER BY l.returned_at DESC`).all(...params);
  res.json(attachPayments(rows));
});

// member: own fines
router.get('/my/fines', (req, res) => {
  const rows = db.prepare(`${fineSelect} AND l.user_id = ? ORDER BY l.returned_at DESC`).all(req.user.id);
  res.json(attachPayments(rows));
});

router.post('/fines/:id/pay', requireRole('admin', 'librarian'), (req, res) => {
  const method = ['cash', 'transfer'].includes(req.body?.method) ? req.body.method : 'cash';
  res.json(payFine(toId(req.params.id, 'รายการค่าปรับ'), method, req.user));
});

router.post('/fines/:id/waive', requireRole('admin'), (req, res) => {
  res.json(waiveFine(toId(req.params.id, 'รายการค่าปรับ'), req.body?.reason, req.user));
});

// staff helper: currently accruing fines (active overdue loans)
router.get('/fines/accruing', requireRole('admin', 'librarian'), (req, res) => {
  refreshOverdue();
  const s = getSettings();
  const rows = db.prepare(`SELECT l.id, l.due_at, l.user_id, b.title AS book_title, u.name AS member_name, u.email AS member_email, u.student_id AS member_student_id
    FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id WHERE l.status = 'overdue' ORDER BY l.due_at ASC`).all();
  res.json(rows.map((r) => {
    const days = daysOverdue(r.due_at);
    return { ...r, days_overdue: days, accrued_fine: days * finePerDay(s) };
  }));
});

export default router;
