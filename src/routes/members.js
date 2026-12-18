import { Router } from 'express';
import { db, hashPassword, iso, addDays } from '../db.js';
import { authRequired, requireRole, revokeUserSessions } from '../auth.js';
import { AppError, refreshOverdue, toId, text, qs, parseDate, EMAIL_RE, PASSWORD_MIN, PASSWORD_MAX } from '../services.js';

const router = Router();
router.use('/members', authRequired, requireRole('admin', 'librarian'));

const memberSelect = `SELECT id, name, email, student_id, phone, member_type, card_expiry, status, created_at FROM users`;

function cleanMemberInput(body, old = null) {
  const typeRaw = body.member_type !== undefined ? body.member_type : old?.member_type;
  const type = ['student', 'teacher', 'public'].includes(typeRaw) ? typeRaw : (old ? old.member_type : 'public');
  const name = body.name !== undefined ? text(body.name, 200, 'ชื่อ-นามสกุล') : old.name;
  const email = (body.email !== undefined ? text(body.email, 254, 'อีเมล') : old.email).toLowerCase();
  const sidRaw = body.student_id !== undefined ? text(body.student_id, 20, 'รหัสนักศึกษา') : (old?.student_id || '');
  const phone = body.phone !== undefined ? text(body.phone, 30, 'เบอร์โทร') : (old?.phone || '');
  if (!name) throw new AppError('กรุณากรอกชื่อ-นามสกุล');
  if (!EMAIL_RE.test(email)) throw new AppError('รูปแบบอีเมลไม่ถูกต้อง');
  if (type === 'student' && !/^[A-Za-z0-9._-]{3,20}$/.test(sidRaw)) throw new AppError('รหัสนักศึกษาต้องเป็นตัวอักษรหรือตัวเลข 3-20 ตัว');
  return { type, name, email, studentId: type === 'student' ? sidRaw : null, phone: phone || null };
}

function checkPasswordValue(pw) {
  if (typeof pw !== 'string' || pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX) {
    throw new AppError(`รหัสผ่านต้องมี ${PASSWORD_MIN}-${PASSWORD_MAX} ตัวอักษร`);
  }
}

router.get('/members', (req, res) => {
  refreshOverdue();
  const search = qs(req.query.search, 100).trim();
  const status = qs(req.query.status, 20);
  const where = ["role = 'member'"];
  const params = [];
  if (search) {
    where.push('(name LIKE ? OR email LIKE ? OR student_id LIKE ? OR phone LIKE ?)');
    const q = `%${search}%`;
    params.push(q, q, q, q);
  }
  if (status === 'active' || status === 'suspended') {
    where.push('status = ?');
    params.push(status);
  }
  const rows = db.prepare(`${memberSelect} WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC`).all(...params).map((m) => ({
    ...m,
    active_loans: db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE user_id = ? AND status IN ('borrowed','overdue')`).get(m.id).c,
    overdue_loans: db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE user_id = ? AND status = 'overdue'`).get(m.id).c,
    unpaid_fines: db.prepare(`SELECT COALESCE(SUM(fine_amount),0) AS s FROM loans WHERE user_id = ? AND status = 'returned' AND fine_amount > 0 AND fine_paid = 0 AND fine_waived = 0`).get(m.id).s,
    active_reservations: db.prepare(`SELECT COUNT(*) AS c FROM reservations WHERE user_id = ? AND status IN ('waiting','ready')`).get(m.id).c,
  }));
  res.json(rows);
});

router.post('/members', (req, res) => {
  const body = req.body || {};
  const m = cleanMemberInput(body);
  const pw = body.password === undefined || body.password === '' ? 'member123' : body.password;
  checkPasswordValue(pw);
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(m.email)) throw new AppError('อีเมลนี้ถูกใช้งานแล้ว');
  if (m.studentId && db.prepare('SELECT id FROM users WHERE student_id = ?').get(m.studentId)) throw new AppError('รหัสนักศึกษานี้ถูกใช้งานแล้ว');
  const expiry = body.card_expiry ? parseDate(body.card_expiry, 'วันหมดอายุบัตร').toISOString() : iso(addDays(new Date(), 365));
  const r = db.prepare(`INSERT INTO users (role, name, email, student_id, phone, member_type, password_hash, card_expiry, status)
    VALUES ('member', ?, ?, ?, ?, ?, ?, ?, 'active')`)
    .run(m.name, m.email, m.studentId, m.phone, m.type, hashPassword(pw), expiry);
  res.status(201).json(db.prepare(`${memberSelect} WHERE id = ?`).get(Number(r.lastInsertRowid)));
});

router.put('/members/:id', (req, res) => {
  const id = toId(req.params.id, 'รหัสสมาชิก');
  const old = db.prepare(`SELECT * FROM users WHERE id = ? AND role = 'member'`).get(id);
  if (!old) throw new AppError('ไม่พบสมาชิก', 404);
  const body = req.body || {};
  const m = cleanMemberInput(body, old);
  if (db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(m.email, id)) throw new AppError('อีเมลนี้ถูกใช้งานแล้ว');
  if (m.studentId && db.prepare('SELECT id FROM users WHERE student_id = ? AND id != ?').get(m.studentId, id)) throw new AppError('รหัสนักศึกษานี้ถูกใช้งานแล้ว');
  const st = body.status === 'suspended' ? 'suspended' : body.status === 'active' ? 'active' : old.status;
  const expiry = body.card_expiry ? parseDate(body.card_expiry, 'วันหมดอายุบัตร').toISOString() : old.card_expiry;
  let hash = old.password_hash;
  let passwordChanged = false;
  if (body.password !== undefined && body.password !== '') {
    checkPasswordValue(body.password);
    hash = hashPassword(body.password);
    passwordChanged = true;
  }
  db.prepare(`UPDATE users SET name = ?, email = ?, student_id = ?, phone = ?, member_type = ?, status = ?, card_expiry = ?, password_hash = ? WHERE id = ?`)
    .run(m.name, m.email, m.studentId, m.phone, m.type, st, expiry, hash, id);
  // A suspended member or a reset password must not keep old login sessions.
  if (st === 'suspended' || passwordChanged) revokeUserSessions(id);
  res.json(db.prepare(`${memberSelect} WHERE id = ?`).get(id));
});

router.get('/members/:id/history', (req, res) => {
  refreshOverdue();
  const id = toId(req.params.id, 'รหัสสมาชิก');
  const member = db.prepare(`${memberSelect} WHERE id = ? AND role = 'member'`).get(id);
  if (!member) throw new AppError('ไม่พบสมาชิก', 404);
  const loans = db.prepare(`SELECT l.*, b.title, b.author, b.cover_path FROM loans l JOIN books b ON b.id = l.book_id WHERE l.user_id = ? ORDER BY l.borrowed_at DESC`).all(id);
  const reservations = db.prepare(`SELECT r.*, b.title FROM reservations r JOIN books b ON b.id = r.book_id WHERE r.user_id = ? ORDER BY r.reserved_at DESC`).all(id);
  const payments = db.prepare(`SELECT p.*, b.title FROM payments p JOIN loans l ON l.id = p.loan_id JOIN books b ON b.id = l.book_id WHERE p.user_id = ? ORDER BY p.paid_at DESC`).all(id);
  res.json({ member, loans, reservations, payments });
});

export default router;
