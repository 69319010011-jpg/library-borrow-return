import { Router } from 'express';
import { db, hashPassword, verifyPassword, iso, addDays } from '../db.js';
import { createSession, publicUser, authRequired, revokeUserSessions } from '../auth.js';
import { AppError, text, EMAIL_RE, PASSWORD_MIN, PASSWORD_MAX } from '../services.js';
import { rateLimit } from '../security.js';

const router = Router();

const loginLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 60, message: 'พยายามเข้าสู่ระบบมากเกินไป กรุณาลองใหม่ภายหลัง' });
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 20, message: 'สมัครสมาชิกมากเกินไป กรุณาลองใหม่ภายหลัง' });

// Verify against a dummy hash when the account does not exist, so response time does not reveal
// whether an e-mail / student id is registered.
const DUMMY_HASH = hashPassword('dummy-password-for-timing-check');

// Lock an IP + identifier pair after repeated wrong passwords (in-memory, resets on restart).
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const FAIL_MAX = 8;
const failures = new Map();
const failKey = (req, identifier) => `${req.ip || ''}|${String(identifier).toLowerCase()}`;

function checkLoginLock(key) {
  const rec = failures.get(key);
  if (!rec) return;
  if (rec.reset <= Date.now()) { failures.delete(key); return; }
  if (rec.count >= FAIL_MAX) {
    const mins = Math.max(1, Math.ceil((rec.reset - Date.now()) / 60000));
    throw new AppError(`เข้าสู่ระบบผิดพลาดหลายครั้งเกินไป กรุณาลองใหม่ในอีก ${mins} นาที`, 429);
  }
}

function recordFailure(key) {
  const now = Date.now();
  if (failures.size > 5000) failures.clear();
  const rec = failures.get(key);
  if (!rec || rec.reset <= now) failures.set(key, { count: 1, reset: now + FAIL_WINDOW_MS });
  else rec.count += 1;
}

router.post('/login', loginLimiter, (req, res) => {
  const body = req.body || {};
  const identifier = text(body.identifier, 254, 'อีเมล/รหัสนักศึกษา');
  const password = typeof body.password === 'string' ? body.password : '';
  if (!identifier || !password) return res.status(400).json({ error: 'กรุณากรอกอีเมล/รหัสนักศึกษา และรหัสผ่าน' });
  if (password.length > PASSWORD_MAX) return res.status(400).json({ error: `รหัสผ่านต้องยาวไม่เกิน ${PASSWORD_MAX} ตัวอักษร` });

  const key = failKey(req, identifier);
  checkLoginLock(key);

  const user = db.prepare('SELECT * FROM users WHERE email = ? OR (student_id IS NOT NULL AND student_id = ?)').get(identifier, identifier);
  const ok = verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    recordFailure(key);
    return res.status(401).json({ error: 'อีเมล/รหัสนักศึกษา หรือรหัสผ่านไม่ถูกต้อง' });
  }
  failures.delete(key);
  if (user.status !== 'active' && user.role === 'member') {
    return res.status(403).json({ error: 'บัญชีของคุณถูกระงับ กรุณาติดต่อบรรณารักษ์' });
  }
  const token = createSession(user.id);
  res.json({ token, user: publicUser(user) });
});

router.post('/register', registerLimiter, (req, res) => {
  const body = req.body || {};
  const type = ['student', 'teacher', 'public'].includes(body.member_type) ? body.member_type : 'student';
  const cleanName = text(body.name, 200, 'ชื่อ-นามสกุล');
  const cleanEmail = text(body.email, 254, 'อีเมล').toLowerCase();
  const cleanSid = type === 'student' ? text(body.student_id, 20, 'รหัสนักศึกษา') : null;
  const phone = text(body.phone, 30, 'เบอร์โทร') || null;
  const password = typeof body.password === 'string' ? body.password : '';
  if (!cleanName) return res.status(400).json({ error: 'กรุณากรอกชื่อ-นามสกุล' });
  if (!EMAIL_RE.test(cleanEmail)) return res.status(400).json({ error: 'รูปแบบอีเมลไม่ถูกต้อง' });
  if (type === 'student' && !/^[A-Za-z0-9._-]{3,20}$/.test(cleanSid)) {
    return res.status(400).json({ error: 'รหัสนักศึกษาต้องเป็นตัวอักษรหรือตัวเลข 3-20 ตัว' });
  }
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return res.status(400).json({ error: `รหัสผ่านต้องมี ${PASSWORD_MIN}-${PASSWORD_MAX} ตัวอักษร` });
  }
  if (phone && phone.length > 30) return res.status(400).json({ error: 'เบอร์โทรไม่ถูกต้อง' });
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail)) return res.status(400).json({ error: 'อีเมลนี้ถูกใช้งานแล้ว' });
  if (cleanSid && db.prepare('SELECT id FROM users WHERE student_id = ?').get(cleanSid)) return res.status(400).json({ error: 'รหัสนักศึกษานี้ถูกใช้งานแล้ว' });

  const expiry = iso(addDays(new Date(), 365));
  const r = db.prepare(`INSERT INTO users (role, name, email, student_id, phone, member_type, password_hash, card_expiry, status)
    VALUES ('member', ?, ?, ?, ?, ?, ?, ?, 'active')`)
    .run(cleanName, cleanEmail, cleanSid, phone, type, hashPassword(password), expiry);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
  const token = createSession(user.id);
  res.status(201).json({ token, user: publicUser(user) });
});

router.post('/logout', authRequired, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
  res.json({ ok: true });
});

router.get('/me', authRequired, (req, res) => {
  res.json({ user: publicUser(req.user) });
});

// Change own password: verify the current password, then sign out the other sessions of this user.
router.post('/password', authRequired, (req, res) => {
  const current = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const next = typeof req.body?.new_password === 'string' ? req.body.new_password : '';
  if (!verifyPassword(current, req.user.password_hash)) throw new AppError('รหัสผ่านปัจจุบันไม่ถูกต้อง');
  if (next.length < PASSWORD_MIN || next.length > PASSWORD_MAX) throw new AppError(`รหัสผ่านใหม่ต้องมี ${PASSWORD_MIN}-${PASSWORD_MAX} ตัวอักษร`);
  if (next === current) throw new AppError('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), req.user.id);
  revokeUserSessions(req.user.id, req.token);
  res.json({ ok: true });
});

export default router;
