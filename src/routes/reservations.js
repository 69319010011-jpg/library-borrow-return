import { Router } from 'express';
import { db } from '../db.js';
import { authRequired, isStaff } from '../auth.js';
import { AppError, reserveBook, cancelReservation, expireReservations, toId, qs } from '../services.js';

const router = Router();
router.use(authRequired);

const resSelect = `SELECT r.*, b.title AS book_title, b.author AS book_author, b.cover_path, b.available_copies,
  u.name AS member_name, u.email AS member_email, u.student_id AS member_student_id
  FROM reservations r JOIN books b ON b.id = r.book_id JOIN users u ON u.id = r.user_id`;

function queuePosition(r) {
  if (r.status !== 'waiting') return null;
  return db.prepare(`SELECT COUNT(*) AS c FROM reservations WHERE book_id = ? AND status = 'waiting' AND (reserved_at < ? OR (reserved_at = ? AND id <= ?))`)
    .get(r.book_id, r.reserved_at, r.reserved_at, r.id).c;
}

router.get('/reservations', (req, res) => {
  expireReservations();
  const status = qs(req.query.status, 20);
  const search = qs(req.query.search, 100).trim();
  const where = [];
  const params = [];
  if (!isStaff(req.user)) {
    where.push('r.user_id = ?');
    params.push(req.user.id);
  }
  if (['waiting', 'ready', 'fulfilled', 'cancelled', 'expired', 'active'].includes(status)) {
    if (status === 'active') where.push("r.status IN ('waiting','ready')");
    else {
      where.push('r.status = ?');
      params.push(status);
    }
  }
  if (isStaff(req.user) && search) {
    where.push('(b.title LIKE ? OR u.name LIKE ? OR u.email LIKE ? OR u.student_id LIKE ?)');
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  const rows = db.prepare(`${resSelect} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY CASE r.status WHEN 'ready' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, r.reserved_at ASC`).all(...params);
  res.json(rows.map((r) => ({ ...r, queue_position: queuePosition(r) })));
});

router.post('/reservations', (req, res) => {
  if (!req.body?.book_id) throw new AppError('กรุณาเลือกหนังสือ');
  res.status(201).json(reserveBook(req.user.id, toId(req.body.book_id, 'หนังสือ')));
});

router.post('/reservations/:id/cancel', (req, res) => {
  res.json(cancelReservation(toId(req.params.id, 'รายการจอง'), req.user));
});

export default router;
