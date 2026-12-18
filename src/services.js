import { db, getSettings, DAY, iso, addDays, daysOverdue, notify } from './db.js';
import { sendMail } from './mailer.js';

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// ---------- input validation helpers ----------
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Convert a route/body value to a positive integer id, or throw 400. */
export function toId(value, label = 'รหัสอ้างอิง') {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > Number.MAX_SAFE_INTEGER) throw new AppError(`${label}ไม่ถูกต้อง`);
  return n;
}

/** Trim text, strip NUL bytes, reject non-scalar input and enforce a max length. */
export function text(value, max = 200, label = 'ข้อมูล') {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' && typeof value !== 'number') throw new AppError(`${label}ไม่ถูกต้อง`);
  const s = String(value).replace(/\u0000/g, '').trim();
  if (s.length > max) throw new AppError(`${label}ต้องยาวไม่เกิน ${max} ตัวอักษร`);
  return s;
}

/** Read one query-string value safely (repeated params are ignored). */
export const qs = (v, max = 100) => (typeof v === 'string' ? v.slice(0, max) : '');

export function optionalInt(value, { min, max, label = 'ข้อมูล' } = {}) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || (min !== undefined && n < min) || (max !== undefined && n > max)) throw new AppError(`${label}ไม่ถูกต้อง`);
  return n;
}

export function parseDate(value, label = 'วันที่') {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new AppError(`${label}ไม่ถูกต้อง`);
  return d;
}

const fmtDate = (d) => new Date(d).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' });

export function loanDaysFor(user, s = getSettings()) {
  const type = user.member_type || 'public';
  return Number(s[`loan_days_${type}`] || s.loan_days_public || 7);
}
export function maxBooksFor(user, s = getSettings()) {
  const type = user.member_type || 'public';
  return Number(s[`max_books_${type}`] || s.max_books_public || 2);
}
export function finePerDay(s = getSettings()) {
  return Number(s.fine_per_day || 0);
}

export function refreshOverdue() {
  const now = iso();
  db.prepare(`UPDATE loans SET status = 'overdue' WHERE status = 'borrowed' AND due_at < ?`).run(now);
  db.prepare(`UPDATE loans SET status = 'borrowed' WHERE status = 'overdue' AND due_at >= ?`).run(now);
}

export function promoteNext(bookId) {
  const s = getSettings();
  const next = db.prepare(`SELECT * FROM reservations WHERE book_id = ? AND status = 'waiting' ORDER BY reserved_at ASC, id ASC LIMIT 1`).get(bookId);
  if (!next) {
    db.prepare('UPDATE books SET available_copies = MIN(total_copies, available_copies + 1) WHERE id = ?').run(bookId);
    return null;
  }
  const now = new Date();
  const expires = addDays(now, Number(s.reservation_hold_days || 3));
  db.prepare(`UPDATE reservations SET status = 'ready', ready_at = ?, expires_at = ? WHERE id = ?`).run(iso(now), iso(expires), next.id);
  const book = db.prepare('SELECT title FROM books WHERE id = ?').get(bookId);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(next.user_id);
  const msg = `หนังสือ "${book.title}" ที่คุณจองไว้พร้อมให้รับแล้ว กรุณามารับภายในวันที่ ${fmtDate(expires)}`;
  notify(next.user_id, 'หนังสือที่จองพร้อมให้รับ', msg, 'reservation', '#reservations', `ready-${next.id}`);
  if (user) sendMail(user.email, 'หนังสือที่คุณจองพร้อมให้รับ', msg);
  return next;
}

export function expireReservations() {
  const expired = db.prepare(`SELECT * FROM reservations WHERE status = 'ready' AND expires_at < ?`).all(iso());
  for (const r of expired) {
    db.prepare(`UPDATE reservations SET status = 'expired' WHERE id = ?`).run(r.id);
    const book = db.prepare('SELECT title FROM books WHERE id = ?').get(r.book_id);
    const msg = `การจองหนังสือ "${book?.title || ''}" ของคุณหมดอายุแล้ว เนื่องจากไม่ได้มารับภายในกำหนด`;
    notify(r.user_id, 'การจองหมดอายุ', msg, 'reservation', '#reservations');
    promoteNext(r.book_id);
  }
  return expired.length;
}

export function runScheduledChecks() {
  refreshOverdue();
  expireReservations();
  const s = getSettings();
  const now = new Date();
  const soonMs = Number(s.due_soon_days || 2) * DAY;
  const dueSoon = db.prepare(`SELECT l.*, b.title, u.email, u.name FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id
    WHERE l.status = 'borrowed' AND l.due_at >= ? AND l.due_at <= ?`).all(iso(now), iso(new Date(now.getTime() + soonMs)));
  for (const l of dueSoon) {
    const msg = `หนังสือ "${l.title}" ที่คุณยืมไว้จะครบกำหนดคืนวันที่ ${fmtDate(l.due_at)} กรุณาคืนหรือต่ออายุการยืม`;
    notify(l.user_id, 'ใกล้ครบกำหนดคืน', msg, 'due', '#my-loans', `due-soon-${l.id}-${new Date(l.due_at).toISOString().slice(0, 10)}`);
    sendMail(l.email, 'ใกล้ครบกำหนดคืนหนังสือ', msg);
  }
  const overdue = db.prepare(`SELECT l.*, b.title, u.email, u.name FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id
    WHERE l.status = 'overdue'`).all();
  for (const l of overdue) {
    const days = daysOverdue(l.due_at, now);
    const fine = days * finePerDay(s);
    const msg = `หนังสือ "${l.title}" เกินกำหนดคืน ${days} วัน ค่าปรับปัจจุบัน ${fine} บาท กรุณาคืนหนังสือโดยเร็วที่สุด`;
    notify(l.user_id, 'หนังสือเกินกำหนดคืน', msg, 'overdue', '#my-loans', `overdue-${l.id}-${new Date().toISOString().slice(0, 10)}`);
    sendMail(l.email, 'หนังสือเกินกำหนดคืน', msg);
  }
}

function checkMemberCanBorrow(user, s) {
  if (!user || user.role !== 'member') throw new AppError('ไม่พบบัญชีสมาชิก');
  if (user.status !== 'active') throw new AppError('บัญชีสมาชิกถูกระงับ ไม่สามารถยืมได้');
  if (user.card_expiry && new Date(user.card_expiry) < new Date()) {
    throw new AppError('บัตรสมาชิกหมดอายุ กรุณาต่ออายุบัตรที่เคาน์เตอร์');
  }
}

export function borrowBook(userId, bookId, actorId) {
  refreshOverdue();
  expireReservations();
  const s = getSettings();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  checkMemberCanBorrow(user, s);
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!book) throw new AppError('ไม่พบหนังสือ', 404);

  const activeCount = db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE user_id = ? AND status IN ('borrowed','overdue')`).get(userId).c;
  const maxBooks = maxBooksFor(user, s);
  if (activeCount >= maxBooks) throw new AppError(`สมาชิกยืมหนังสือได้สูงสุด ${maxBooks} เล่ม กรุณาคืนเล่มเดิมก่อน`);

  const sameBook = db.prepare(`SELECT id FROM loans WHERE user_id = ? AND book_id = ? AND status IN ('borrowed','overdue')`).get(userId, bookId);
  if (sameBook) throw new AppError('คุณยืมหนังสือเล่มนี้อยู่แล้ว');

  const readyRes = db.prepare(`SELECT * FROM reservations WHERE book_id = ? AND user_id = ? AND status = 'ready'`).get(bookId, userId);
  if (book.available_copies <= 0 && !readyRes) throw new AppError('หนังสือเล่มนี้ไม่ว่าง กรุณาจองหนังสือ');

  const now = new Date();
  const due = addDays(now, loanDaysFor(user, s));
  const r = db.prepare(`INSERT INTO loans (book_id, user_id, borrowed_at, due_at, status, processed_by) VALUES (?, ?, ?, ?, 'borrowed', ?)`)
    .run(bookId, userId, iso(now), iso(due), actorId || null);
  const loanId = Number(r.lastInsertRowid);

  if (readyRes) {
    db.prepare(`UPDATE reservations SET status = 'fulfilled' WHERE id = ?`).run(readyRes.id);
  } else {
    db.prepare('UPDATE books SET available_copies = available_copies - 1 WHERE id = ?').run(bookId);
  }

  const updated = db.prepare('SELECT available_copies FROM books WHERE id = ?').get(bookId);
  const lowStock = Number(s.low_stock_threshold || 2);
  if (updated.available_copies <= lowStock) {
    const staff = db.prepare(`SELECT id FROM users WHERE role IN ('admin','librarian') AND status = 'active'`).all();
    for (const st of staff) {
      notify(st.id, 'สต็อกหนังสือเหลือน้อย', `หนังสือ "${book.title}" เหลือ ${updated.available_copies} เล่มจากทั้งหมด ${book.total_copies} เล่ม`, 'stock', '#books',
        `lowstock-${bookId}-${updated.available_copies}`);
    }
  }

  const msg = `คุณยืมหนังสือ "${book.title}" เรียบร้อยแล้ว กรุณาคืนภายในวันที่ ${fmtDate(due)}`;
  notify(userId, 'ยืมหนังสือสำเร็จ', msg, 'loan', '#my-loans');
  sendMail(user.email, 'ยืนยันการยืมหนังสือ', msg);
  return { id: loanId, due_at: iso(due), book_title: book.title };
}

export function returnBook(loanId, condition, actorId) {
  refreshOverdue();
  const s = getSettings();
  const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
  if (!loan) throw new AppError('ไม่พบรายการยืม', 404);
  if (loan.status === 'returned') throw new AppError('รายการนี้คืนหนังสือแล้ว');
  const cond = condition === undefined || condition === null || condition === '' ? 'good' : String(condition);
  if (!['good', 'damaged', 'lost'].includes(cond)) throw new AppError('สภาพหนังสือที่ส่งมาไม่ถูกต้อง');
  const now = new Date();
  const days = daysOverdue(loan.due_at, now);
  const fine = days * finePerDay(s);
  db.prepare(`UPDATE loans SET returned_at = ?, status = 'returned', return_condition = ?, fine_amount = ?, processed_by = ? WHERE id = ?`)
    .run(iso(now), cond, fine, actorId || null, loanId);

  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(loan.book_id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(loan.user_id);
  if (cond === 'lost') {
    db.prepare('UPDATE books SET total_copies = MAX(0, total_copies - 1), available_copies = MIN(available_copies, MAX(0, total_copies - 1)) WHERE id = ?').run(loan.book_id);
  } else {
    const waiting = db.prepare(`SELECT id FROM reservations WHERE book_id = ? AND status = 'waiting' LIMIT 1`).get(loan.book_id);
    if (waiting) promoteNext(loan.book_id);
    else db.prepare('UPDATE books SET available_copies = MIN(total_copies, available_copies + 1) WHERE id = ?').run(loan.book_id);
  }

  const condLabel = { good: 'ปกติ', damaged: 'ชำรุด', lost: 'สูญหาย' }[cond];
  let msg = `คุณคืนหนังสือ "${book.title}" (สภาพ: ${condLabel}) เรียบร้อยแล้ว`;
  if (fine > 0) msg += ` ค่าปรับเกินกำหนด ${days} วัน เป็นเงิน ${fine} บาท กรุณาชำระที่เคาน์เตอร์หรือติดต่อบรรณารักษ์`;
  if (cond === 'lost') msg += ' ระบบได้ตัดจำนวนเล่มในสต็อกออก 1 เล่ม';
  notify(loan.user_id, 'คืนหนังสือสำเร็จ', msg, 'return', '#my-loans');
  sendMail(user.email, 'ยืนยันการคืนหนังสือ', msg);
  if (cond === 'lost' && book.available_copies <= Number(s.low_stock_threshold || 2)) {
    const staff = db.prepare(`SELECT id FROM users WHERE role IN ('admin','librarian') AND status = 'active'`).all();
    for (const st of staff) {
      notify(st.id, 'สต็อกหนังสือเหลือน้อย', `หนังสือ "${book.title}" มีรายการสูญหาย เหลือ ${Math.max(0, book.available_copies)} เล่ม`, 'stock', '#books',
        `lowstock-lost-${loan.book_id}-${Date.now()}`);
    }
  }
  return { fine, days_overdue: days, condition: cond };
}

export function renewLoan(loanId, actor) {
  refreshOverdue();
  const s = getSettings();
  const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
  if (!loan) throw new AppError('ไม่พบรายการยืม', 404);
  if (actor.role === 'member' && loan.user_id !== actor.id) throw new AppError('คุณไม่มีสิทธิ์ต่ออายุรายการนี้', 403);
  if (loan.status === 'returned') throw new AppError('รายการนี้คืนหนังสือแล้ว');
  if (loan.status === 'overdue' || new Date(loan.due_at) < new Date()) throw new AppError('หนังสือเกินกำหนดคืนแล้ว ไม่สามารถต่ออายุได้');
  const maxRenew = Number(s.max_renewals || 0);
  if (loan.renewed_count >= maxRenew) throw new AppError(`ต่ออายุได้สูงสุด ${maxRenew} ครั้งต่อรายการ`);
  const queue = db.prepare(`SELECT id FROM reservations WHERE book_id = ? AND status IN ('waiting','ready') LIMIT 1`).get(loan.book_id);
  if (queue) throw new AppError('มีสมาชิกอื่นจองหนังสือเล่มนี้อยู่ ไม่สามารถต่ออายุได้');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(loan.user_id);
  const newDue = addDays(loan.due_at, loanDaysFor(user, s));
  db.prepare(`UPDATE loans SET due_at = ?, renewed_count = renewed_count + 1 WHERE id = ?`).run(iso(newDue), loanId);
  const book = db.prepare('SELECT title FROM books WHERE id = ?').get(loan.book_id);
  const msg = `ต่ออายุการยืมหนังสือ "${book.title}" เรียบร้อยแล้ว กำหนดคืนใหม่ ${fmtDate(newDue)}`;
  notify(loan.user_id, 'ต่ออายุการยืมสำเร็จ', msg, 'loan', '#my-loans');
  sendMail(user.email, 'ยืนยันการต่ออายุการยืม', msg);
  return { due_at: iso(newDue), renewed_count: loan.renewed_count + 1 };
}

export function reserveBook(userId, bookId) {
  expireReservations();
  const s = getSettings();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  checkMemberCanBorrow(user, s);
  const book = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId);
  if (!book) throw new AppError('ไม่พบหนังสือ', 404);
  if (book.available_copies > 0) throw new AppError('หนังสือเล่มนี้มีเล่มว่างอยู่ สามารถยืมได้ทันที');
  const existing = db.prepare(`SELECT id FROM reservations WHERE book_id = ? AND user_id = ? AND status IN ('waiting','ready')`).get(bookId, userId);
  if (existing) throw new AppError('คุณมีการจองหนังสือเล่มนี้อยู่แล้ว');
  const activeLoan = db.prepare(`SELECT id FROM loans WHERE book_id = ? AND user_id = ? AND status IN ('borrowed','overdue')`).get(bookId, userId);
  if (activeLoan) throw new AppError('คุณยืมหนังสือเล่มนี้อยู่แล้ว');
  const r = db.prepare(`INSERT INTO reservations (book_id, user_id, reserved_at, status) VALUES (?, ?, ?, 'waiting')`).run(bookId, userId, iso());
  const pos = db.prepare(`SELECT COUNT(*) AS c FROM reservations WHERE book_id = ? AND status = 'waiting' AND id <= ?`).get(bookId, Number(r.lastInsertRowid)).c;
  const msg = `คุณจองหนังสือ "${book.title}" เรียบร้อยแล้ว ลำดับคิวที่ ${pos} ระบบจะแจ้งเตือนเมื่อหนังสือพร้อมให้รับ`;
  notify(userId, 'จองหนังสือสำเร็จ', msg, 'reservation', '#reservations');
  sendMail(user.email, 'ยืนยันการจองหนังสือ', msg);
  return { id: Number(r.lastInsertRowid), queue_position: pos };
}

export function cancelReservation(resId, actor) {
  const res = db.prepare('SELECT * FROM reservations WHERE id = ?').get(resId);
  if (!res) throw new AppError('ไม่พบรายการจอง', 404);
  if (actor.role === 'member' && res.user_id !== actor.id) throw new AppError('คุณไม่มีสิทธิ์ยกเลิกรายการนี้', 403);
  if (!['waiting', 'ready'].includes(res.status)) throw new AppError('รายการจองนี้สิ้นสุดแล้ว');
  const wasReady = res.status === 'ready';
  db.prepare(`UPDATE reservations SET status = 'cancelled' WHERE id = ?`).run(resId);
  const book = db.prepare('SELECT title FROM books WHERE id = ?').get(res.book_id);
  if (wasReady) promoteNext(res.book_id);
  const msg = `ยกเลิกการจองหนังสือ "${book.title}" เรียบร้อยแล้ว`;
  notify(res.user_id, 'ยกเลิกการจองแล้ว', msg, 'reservation', '#reservations');
  return { ok: true };
}

export function payFine(loanId, method, actor) {
  const m = ['cash', 'transfer'].includes(method) ? method : 'cash';
  const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
  if (!loan) throw new AppError('ไม่พบรายการค่าปรับ', 404);
  if (!loan.returned_at) throw new AppError('ยังไม่ได้คืนหนังสือ ไม่สามารถชำระค่าปรับได้');
  if (loan.fine_amount <= 0) throw new AppError('รายการนี้ไม่มีค่าปรับ');
  if (loan.fine_paid) throw new AppError('รายการนี้ชำระค่าปรับแล้ว');
  if (loan.fine_waived) throw new AppError('รายการนี้ได้รับการยกเว้นค่าปรับแล้ว');
  db.prepare('INSERT INTO payments (loan_id, user_id, amount, method, paid_at, recorded_by) VALUES (?, ?, ?, ?, ?, ?)')
    .run(loanId, loan.user_id, loan.fine_amount, m, iso(), actor.id);
  db.prepare('UPDATE loans SET fine_paid = 1 WHERE id = ?').run(loanId);
  const book = db.prepare('SELECT title FROM books WHERE id = ?').get(loan.book_id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(loan.user_id);
  const msg = `ชำระค่าปรับหนังสือ "${book.title}" จำนวน ${loan.fine_amount} บาท (${m === 'cash' ? 'เงินสด' : 'โอนเงิน'}) เรียบร้อยแล้ว`;
  notify(loan.user_id, 'ชำระค่าปรับสำเร็จ', msg, 'fine', '#my-fines');
  sendMail(user.email, 'ยืนยันการชำระค่าปรับ', msg);
  return { amount: loan.fine_amount, method: m };
}

export function waiveFine(loanId, reason, actor) {
  const cleanReason = text(reason, 500, 'เหตุผลการยกเว้นค่าปรับ');
  if (!cleanReason) throw new AppError('กรุณาระบุเหตุผลการยกเว้นค่าปรับ');
  const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
  if (!loan) throw new AppError('ไม่พบรายการค่าปรับ', 404);
  if (!loan.returned_at) throw new AppError('ยังไม่ได้คืนหนังสือ ไม่สามารถยกเว้นค่าปรับได้');
  if (loan.fine_amount <= 0) throw new AppError('รายการนี้ไม่มีค่าปรับ');
  if (loan.fine_paid) throw new AppError('รายการนี้ชำระค่าปรับแล้ว');
  if (loan.fine_waived) throw new AppError('รายการนี้ได้รับการยกเว้นค่าปรับแล้ว');
  db.prepare('UPDATE loans SET fine_waived = 1, waive_reason = ? WHERE id = ?').run(cleanReason, loanId);
  const book = db.prepare('SELECT title FROM books WHERE id = ?').get(loan.book_id);
  const msg = `ค่าปรับหนังสือ "${book.title}" จำนวน ${loan.fine_amount} บาท ได้รับการยกเว้นโดยผู้ดูแลระบบ (${cleanReason})`;
  notify(loan.user_id, 'ยกเว้นค่าปรับ', msg, 'fine', '#my-fines');
  return { ok: true, waived_by: actor.id };
}
