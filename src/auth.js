import crypto from 'node:crypto';
import { db } from './db.js';

// Sessions expire after 7 days (override with SESSION_DAYS). Only a SHA-256 hash of the
// token is stored, so a leaked database does not expose usable login tokens.
const SESSION_TTL_MS = Math.max(1, Number(process.env.SESSION_DAYS) || 7) * 24 * 60 * 60 * 1000;
const TOKEN_RE = /^[a-f0-9]{64}$/;

export const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), userId, expiresAt);
  return token;
}

export function deleteExpiredSessions() {
  try {
    return db.prepare('DELETE FROM sessions WHERE expires_at IS NULL OR expires_at <= ?').run(new Date().toISOString()).changes;
  } catch {
    return 0;
  }
}

/** Revoke every session of a user (used when the account is suspended or its password is reset). */
export function revokeUserSessions(userId, exceptTokenHash = null) {
  if (exceptTokenHash) db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(userId, exceptTokenHash);
  else db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    role: u.role,
    name: u.name,
    email: u.email,
    student_id: u.student_id,
    phone: u.phone,
    member_type: u.member_type,
    card_expiry: u.card_expiry,
    status: u.status,
    created_at: u.created_at,
  };
}

export function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!TOKEN_RE.test(token)) return res.status(401).json({ error: 'กรุณาเข้าสู่ระบบ' });
  const tokenHash = hashToken(token);
  const user = db.prepare(
    `SELECT u.* FROM users u JOIN sessions s ON s.user_id = u.id
     WHERE s.token = ? AND s.expires_at IS NOT NULL AND s.expires_at > ?`
  ).get(tokenHash, new Date().toISOString());
  if (!user) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenHash);
    return res.status(401).json({ error: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
  }
  if (user.status !== 'active' && user.role === 'member') {
    return res.status(403).json({ error: 'บัญชีของคุณถูกระงับ กรุณาติดต่อบรรณารักษ์' });
  }
  req.user = user;
  req.token = tokenHash;
  next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'คุณไม่มีสิทธิ์เข้าถึงข้อมูลนี้' });
    }
    next();
  };
}

export function isStaff(user) {
  return user.role === 'admin' || user.role === 'librarian';
}

export const MEMBER_TYPE_LABEL = { student: 'นักศึกษา', teacher: 'อาจารย์', public: 'บุคคลทั่วไป' };
