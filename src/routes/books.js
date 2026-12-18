import { Router } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, UPLOAD_DIR, getSettings, notify, DEWEY_MAIN_CODES, deweyClassOf } from '../db.js';
import { authRequired, requireRole, isStaff } from '../auth.js';
import { AppError, toId, text, qs, optionalInt } from '../services.js';

const router = Router();
router.use(authRequired);

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const EXT_KIND = { '.jpg': 'jpg', '.jpeg': 'jpg', '.png': 'png', '.webp': 'webp', '.gif': 'gif' };

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    let ext = path.extname(file.originalname || '').toLowerCase();
    if (!IMAGE_EXT.has(ext)) ext = '.img';
    if (ext === '.jpeg') ext = '.jpg';
    cb(null, `cover-${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 40, fieldSize: 64 * 1024 },
  fileFilter: (req, file, cb) => {
    const extOk = IMAGE_EXT.has(path.extname(file.originalname || '').toLowerCase());
    const mimeOk = /^image\/(jpeg|jpg|png|webp|gif)$/i.test(file.mimetype || '');
    if (!extOk || !mimeOk) return cb(new AppError('รองรับเฉพาะไฟล์รูปภาพ JPG, PNG, WEBP หรือ GIF'));
    cb(null, true);
  },
});

function removeFile(filePath) {
  try {
    if (!filePath) return;
    const full = path.resolve(filePath);
    if (!full.startsWith(path.resolve(UPLOAD_DIR) + path.sep)) return;
    fs.unlinkSync(full);
  } catch { /* file already gone */ }
}

// Check the real magic bytes of an uploaded file instead of trusting its name or MIME header.
function detectImageKind(filePath) {
  const buf = Buffer.alloc(12);
  const fd = fs.openSync(filePath, 'r');
  try { fs.readSync(fd, buf, 0, 12, 0); } finally { fs.closeSync(fd); }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  const head6 = buf.subarray(0, 6).toString('ascii');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return null;
}

function acceptCover(req) {
  if (!req.file) return null;
  const kind = detectImageKind(req.file.path);
  const ext = path.extname(req.file.filename).toLowerCase();
  if (!kind || EXT_KIND[ext] !== kind) {
    removeFile(req.file.path);
    throw new AppError('เนื้อหาไฟล์ไม่ตรงกับชนิดรูปภาพที่รองรับ (JPG, PNG, WEBP, GIF)');
  }
  return `/uploads/${req.file.filename}`;
}

// Remove a just-uploaded file when the handler fails later (e.g. validation error).
const withUploadGuard = (handler) => (req, res, next) => {
  try { handler(req, res, next); }
  catch (e) { if (req.file) removeFile(req.file.path); next(e); }
};

const bookSelect = `
  SELECT b.*, c.name AS category_name, c.ddc_code AS category_ddc,
    (SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.status IN ('borrowed','overdue')) AS borrowed_count,
    (SELECT COUNT(*) FROM reservations r WHERE r.book_id = b.id AND r.status IN ('waiting','ready')) AS reservation_count
  FROM books b LEFT JOIN categories c ON c.id = b.category_id`;

function mapBook(b) {
  const s = getSettings();
  return {
    ...b,
    available_status: b.available_copies > 0 ? 'available' : 'unavailable',
    low_stock: b.available_copies <= Number(s.low_stock_threshold || 2),
  };
}

// ---------- categories (Dewey Decimal main classes) ----------
router.get('/categories', (req, res) => {
  const rows = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM books b WHERE b.category_id = c.id AND b.status = 'active') AS book_count
    FROM categories c ORDER BY c.ddc_code IS NULL, c.ddc_code, c.name`).all();
  res.json(rows);
});

router.post('/categories', requireRole('admin', 'librarian'), (req, res) => {
  const name = text(req.body?.name, 100, 'ชื่อหมวดหมู่');
  const ddc_code = text(req.body?.ddc_code, 3, 'รหัสหมู่ดิวอี้');
  if (!name) throw new AppError('กรุณาระบุชื่อหมวดหมู่');
  if (!DEWEY_MAIN_CODES.includes(ddc_code)) throw new AppError('รหัสหมวดหมู่ต้องเป็นรหัสหมู่ใหญ่ดิวอี้ 10 หมวด เช่น 000, 100, ..., 900');
  if (db.prepare('SELECT id FROM categories WHERE ddc_code = ?').get(ddc_code)) throw new AppError('มีหมวดหมู่ของรหัสดิวอี้นี้อยู่แล้ว');
  if (db.prepare('SELECT id FROM categories WHERE name = ?').get(name)) throw new AppError('มีหมวดหมู่นี้อยู่แล้ว');
  const r = db.prepare('INSERT INTO categories (name, ddc_code) VALUES (?, ?)').run(name, ddc_code);
  res.status(201).json(db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(r.lastInsertRowid)));
});

// ---------- books ----------
router.get('/books', (req, res) => {
  const search = qs(req.query.search, 100).trim();
  const categoryId = optionalInt(qs(req.query.category_id, 20), { min: 1, label: 'หมวดหมู่' });
  const ddc = qs(req.query.ddc, 20).replace(/[^0-9.]/g, '');
  const status = qs(req.query.status, 20);
  const lowStock = qs(req.query.low_stock, 5) === '1';
  const includeInactive = qs(req.query.include_inactive, 5) === '1' && isStaff(req.user);
  const where = [];
  const params = [];
  if (!includeInactive) where.push("b.status = 'active'");
  if (search) {
    where.push('(b.title LIKE ? OR b.author LIKE ? OR b.isbn LIKE ? OR b.publisher LIKE ? OR b.ddc_number LIKE ?)');
    const q = `%${search}%`;
    params.push(q, q, q, q, q);
  }
  if (categoryId) {
    where.push('b.category_id = ?');
    params.push(categoryId);
  }
  if (ddc) {
    where.push('b.ddc_number LIKE ?');
    params.push(`${ddc}%`);
  }
  if (status === 'available') where.push('b.available_copies > 0');
  if (status === 'unavailable') where.push('b.available_copies <= 0');
  const sql = `${bookSelect} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY b.title ASC`;
  let rows = db.prepare(sql).all(...params).map(mapBook);
  if (lowStock) {
    const s = getSettings();
    rows = rows.filter((b) => b.available_copies <= Number(s.low_stock_threshold || 2));
  }
  res.json(rows);
});

router.get('/books/:id', (req, res) => {
  const b = db.prepare(`${bookSelect} WHERE b.id = ?`).get(toId(req.params.id, 'รหัสหนังสือ'));
  if (!b) throw new AppError('ไม่พบหนังสือ', 404);
  res.json(mapBook(b));
});

function parseBookBody(body) {
  const title = text(body.title, 300, 'ชื่อเรื่อง');
  const author = text(body.author, 200, 'ผู้แต่ง');
  const total = Number(body.total_copies);
  if (!title) throw new AppError('กรุณากรอกชื่อเรื่อง');
  if (!author) throw new AppError('กรุณากรอกชื่อผู้แต่ง');
  if (!Number.isInteger(total) || total < 0 || total > 100000) throw new AppError('จำนวนเล่มต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 100000');
  const isbn = text(body.isbn, 32, 'ISBN') || null;
  if (isbn && !/^[0-9Xx\- ]{10,17}$/.test(isbn)) throw new AppError('รูปแบบ ISBN ไม่ถูกต้อง (ตัวเลข 10 หรือ 13 หลัก)');
  return {
    title,
    author,
    publisher: text(body.publisher, 200, 'สำนักพิมพ์') || null,
    year: optionalInt(body.year, { min: 1000, max: 2100, label: 'ปีที่พิมพ์' }),
    isbn,
    category_id: optionalInt(body.category_id, { min: 1, label: 'หมวดหมู่' }),
    ddc_number: text(body.ddc_number, 20, 'เลขดิวอี้') || null,
    total_copies: total,
    description: text(body.description, 2000, 'รายละเอียด') || null,
  };
}

// Validate the DDC number, keep it consistent with the category (main class),
// and fill in whichever of the two is missing.
function resolveDewey(d) {
  const chosen = d.category_id ? db.prepare('SELECT id, name, ddc_code FROM categories WHERE id = ?').get(d.category_id) : null;
  if (d.category_id && !chosen) throw new AppError('ไม่พบหมวดหมู่ที่เลือก');
  if (d.ddc_number) {
    if (!/^\d{3}(\.\d+)?$/.test(d.ddc_number)) throw new AppError('เลขดิวอี้ต้องเป็นตัวเลข 3 หลัก และมีจุดทศนิยมได้ เช่น 005.133');
    const cls = deweyClassOf(d.ddc_number);
    if (!DEWEY_MAIN_CODES.includes(cls)) throw new AppError('เลขดิวอี้ไม่ถูกต้อง');
    if (chosen) {
      if (chosen.ddc_code !== cls) throw new AppError(`เลขดิวอี้ ${d.ddc_number} อยู่ในหมู่ ${cls} แต่หมวดที่เลือกคือ ${chosen.ddc_code || '-'} ${chosen.name}`);
    } else {
      const cat = db.prepare('SELECT id FROM categories WHERE ddc_code = ?').get(cls);
      if (cat) d.category_id = cat.id;
    }
  } else if (chosen?.ddc_code) {
    d.ddc_number = chosen.ddc_code;
  }
  return d;
}

router.post('/books', requireRole('admin', 'librarian'), upload.single('cover'), withUploadGuard((req, res) => {
  const d = resolveDewey(parseBookBody(req.body || {}));
  if (d.isbn && db.prepare('SELECT id FROM books WHERE isbn = ?').get(d.isbn)) throw new AppError('ISBN นี้มีในระบบแล้ว');
  const cover = acceptCover(req);
  const r = db.prepare(`INSERT INTO books (title, author, publisher, year, isbn, category_id, ddc_number, total_copies, available_copies, cover_path, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(d.title, d.author, d.publisher, d.year, d.isbn, d.category_id, d.ddc_number, d.total_copies, d.total_copies, cover, d.description);
  const id = Number(r.lastInsertRowid);
  res.status(201).json(mapBook(db.prepare(`${bookSelect} WHERE b.id = ?`).get(id)));
}));

router.put('/books/:id', requireRole('admin', 'librarian'), upload.single('cover'), withUploadGuard((req, res) => {
  const id = toId(req.params.id, 'รหัสหนังสือ');
  const old = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  if (!old) throw new AppError('ไม่พบหนังสือ', 404);
  const d = resolveDewey(parseBookBody(req.body || {}));
  if (d.isbn) {
    const dup = db.prepare('SELECT id FROM books WHERE isbn = ? AND id != ?').get(d.isbn, id);
    if (dup) throw new AppError('ISBN นี้มีในระบบแล้ว');
  }
  const unavailable = old.total_copies - old.available_copies;
  if (d.total_copies < unavailable) {
    throw new AppError(`ไม่สามารถลดจำนวนเล่มได้ เนื่องจากมีเล่มถูกยืมหรือถูกจองอยู่ ${unavailable} เล่ม`);
  }
  const newAvailable = d.total_copies - unavailable;
  const newCover = acceptCover(req);
  const cover = newCover || old.cover_path;
  db.prepare(`UPDATE books SET title = ?, author = ?, publisher = ?, year = ?, isbn = ?, category_id = ?, ddc_number = ?, total_copies = ?, available_copies = ?, cover_path = ?, description = ? WHERE id = ?`)
    .run(d.title, d.author, d.publisher, d.year, d.isbn, d.category_id, d.ddc_number, d.total_copies, newAvailable, cover, d.description, id);
  if (newCover && old.cover_path) removeFile(path.join(UPLOAD_DIR, path.basename(old.cover_path)));
  const s = getSettings();
  if (newAvailable <= Number(s.low_stock_threshold || 2) && newAvailable < old.available_copies) {
    const staff = db.prepare(`SELECT id FROM users WHERE role IN ('admin','librarian') AND status = 'active'`).all();
    for (const st of staff) notify(st.id, 'สต็อกหนังสือเหลือน้อย', `หนังสือ "${d.title}" เหลือ ${newAvailable} เล่ม`, 'stock', '#books', `lowstock-${id}-${newAvailable}-${Date.now()}`);
  }
  res.json(mapBook(db.prepare(`${bookSelect} WHERE b.id = ?`).get(id)));
}));

router.delete('/books/:id', requireRole('admin', 'librarian'), (req, res) => {
  const id = toId(req.params.id, 'รหัสหนังสือ');
  const book = db.prepare('SELECT id FROM books WHERE id = ?').get(id);
  if (!book) throw new AppError('ไม่พบหนังสือ', 404);
  const active = db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE book_id = ? AND status IN ('borrowed','overdue')`).get(id).c;
  if (active > 0) throw new AppError('ยังมีหนังสือเล่มนี้ถูกยืมอยู่ ไม่สามารถลบได้');
  const reserved = db.prepare(`SELECT COUNT(*) AS c FROM reservations WHERE book_id = ? AND status IN ('waiting','ready')`).get(id).c;
  if (reserved > 0) throw new AppError('ยังมีสมาชิกจองหนังสือเล่มนี้อยู่ ไม่สามารถลบได้');
  db.prepare(`UPDATE books SET status = 'inactive', available_copies = 0 WHERE id = ?`).run(id);
  res.json({ ok: true });
});

export default router;
