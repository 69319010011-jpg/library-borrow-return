import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(__dirname, '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(ROOT, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'library.db'));
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL DEFAULT 'member',
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  student_id TEXT UNIQUE,
  phone TEXT,
  member_type TEXT,
  password_hash TEXT NOT NULL,
  card_expiry TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT
);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  ddc_code TEXT
);
CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  publisher TEXT,
  year INTEGER,
  isbn TEXT,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  ddc_number TEXT,
  total_copies INTEGER NOT NULL DEFAULT 1,
  available_copies INTEGER NOT NULL DEFAULT 1,
  cover_path TEXT,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  borrowed_at TEXT NOT NULL,
  due_at TEXT NOT NULL,
  returned_at TEXT,
  renewed_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'borrowed',
  return_condition TEXT,
  fine_amount REAL NOT NULL DEFAULT 0,
  fine_paid INTEGER NOT NULL DEFAULT 0,
  fine_waived INTEGER NOT NULL DEFAULT 0,
  waive_reason TEXT,
  processed_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  loan_id INTEGER NOT NULL REFERENCES loans(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL,
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  recorded_by INTEGER REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL REFERENCES books(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  reserved_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'waiting',
  ready_at TEXT,
  expires_at TEXT
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  link TEXT,
  dedupe_key TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
`);

// Security upgrade for existing databases: sessions now expire (old rows without expires_at become invalid).
ensureColumn('sessions', 'expires_at', 'TEXT');
db.exec('CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);');

/** 10 main classes of the Dewey Decimal Classification (DDC) */
export const DEWEY_CLASSES = [
  { code: '000', name: 'ความรู้ทั่วไป คอมพิวเตอร์และสารสนเทศ' },
  { code: '100', name: 'ปรัชญาและจิตวิทยา' },
  { code: '200', name: 'ศาสนา' },
  { code: '300', name: 'สังคมศาสตร์' },
  { code: '400', name: 'ภาษา' },
  { code: '500', name: 'วิทยาศาสตร์' },
  { code: '600', name: 'เทคโนโลยี' },
  { code: '700', name: 'ศิลปะและนันทนาการ' },
  { code: '800', name: 'วรรณกรรม' },
  { code: '900', name: 'ประวัติศาสตร์และภูมิศาสตร์' },
];
export const DEWEY_MAIN_CODES = DEWEY_CLASSES.map((d) => d.code);
export const deweyName = (code) => DEWEY_CLASSES.find((d) => d.code === code)?.name || '';
export const deweyClassOf = (ddcNumber) => `${String(ddcNumber).charAt(0)}00`;

// DDC number for each sample book title (used by seed and by legacy-data migration)
const BOOK_DDC = {
  'แฮร์รี่ พอตเตอร์กับศิลาอาถรรพ์': '823.92',
  'เจ้าชายน้อย': '843.912',
  'ประวัติศาสตร์ไทยร่วมสมัย': '959.3',
  'ประวัติศาสตร์โลกฉบับกระชับ': '909',
  'ฟิสิกส์ amusing': '530',
  'ประวัติย่อของกาลเวลา': '523.1',
  'Clean Code': '005.1',
  'JavaScript: The Good Parts': '005.133',
  'Introduction to Algorithms': '005.1',
  'English Grammar in Use': '428.24',
  'Japanese for Beginners': '495.68',
  'โดราเอมอน เล่ม 1': '741.5952',
  'วันพีซ เล่ม 1': '741.5952',
};

export const DEFAULT_SETTINGS = {
  loan_days_student: '14',
  loan_days_teacher: '30',
  loan_days_public: '7',
  max_books_student: '3',
  max_books_teacher: '5',
  max_books_public: '2',
  max_renewals: '2',
  fine_per_day: '5',
  low_stock_threshold: '2',
  reservation_hold_days: '3',
  due_soon_days: '2',
};

export function getSettings() {
  const out = {};
  const rows = db.prepare('SELECT key, value FROM settings').all();
  for (const r of rows) out[r.key] = r.value;
  return { ...DEFAULT_SETTINGS, ...out };
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash || typeof password !== 'string') return false;
  const expected = Buffer.from(hash, 'hex');
  if (expected.length !== 64) return false;
  const check = crypto.scryptSync(password, salt, 64);
  return check.length === expected.length && crypto.timingSafeEqual(check, expected);
}

// ---------- shared helpers ----------
export const DAY = 24 * 60 * 60 * 1000;
export const iso = (d = new Date()) => new Date(d).toISOString();
export const addDays = (date, days) => new Date(new Date(date).getTime() + days * DAY);
export function startOfDay(d) {
  const x = new Date(d);
  return new Date(x.getFullYear(), x.getMonth(), x.getDate());
}
export function daysOverdue(dueAt, now = new Date()) {
  const diff = Math.floor((startOfDay(now) - startOfDay(dueAt)) / DAY);
  return Math.max(0, diff);
}
export function notify(userId, title, message, type = 'info', link = null, dedupeKey = null) {
  try {
    db.prepare('INSERT INTO notifications (user_id, title, message, type, link, dedupe_key) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, title, message, type, link, dedupeKey);
  } catch (e) {
    // duplicate dedupe_key -> ignore
  }
}

export function initSettings() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(k);
    if (!row) setSetting(k, v);
  }
}

export function seed() {
  initSettings();
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (count > 0) return false;

  const catId = {};
  for (const c of DEWEY_CLASSES) {
    const r = db.prepare('INSERT INTO categories (name, ddc_code) VALUES (?, ?)').run(c.name, c.code);
    catId[c.code] = Number(r.lastInsertRowid);
  }

  const addUser = (role, name, email, student_id, phone, member_type, password, card_expiry = null, status = 'active') => {
    const r = db.prepare(`INSERT INTO users (role, name, email, student_id, phone, member_type, password_hash, card_expiry, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(role, name, email, student_id, phone, member_type, hashPassword(password), card_expiry, status);
    return Number(r.lastInsertRowid);
  };
  const expiry = iso(addDays(new Date(), 365));
  const adminId = addUser('admin', 'ผู้ดูแลระบบ', 'admin@library.local', null, '020000001', null, 'admin123');
  const libId = addUser('librarian', 'ปราณี บรรณารักษ์', 'librarian@library.local', null, '020000002', null, 'librarian123');
  const m1 = addUser('member', 'สมชาย ใจดี', 'somchai@student.local', '650001', '0811111111', 'student', 'member123', expiry);
  const m2 = addUser('member', 'สมหญิง รักเรียน', 'somying@student.local', '650002', '0822222222', 'student', 'member123', expiry);
  const m3 = addUser('member', 'ดร.วิชัย ค้นคว้า', 'wichai@teacher.local', null, '0833333333', 'teacher', 'member123', expiry);
  const m4 = addUser('member', 'มานะ ทั่วไป', 'mana@gmail.com', null, '0844444444', 'public', 'member123', iso(addDays(new Date(), 120)));
  const m5 = addUser('member', 'สมปอง หมดอายุ', 'sompong@student.local', '650005', '0855555555', 'student', 'member123', iso(addDays(new Date(), -10)));
  const m6 = addUser('member', 'สมศรี ถูกระงับ', 'somsri@student.local', '650006', '0866666666', 'student', 'member123', expiry, 'suspended');

  const books = [
    ['แฮร์รี่ พอตเตอร์กับศิลาอาถรรพ์', 'เจ.เค. โรว์ลิง', 'นานมีบุ๊คส์', 2001, '9789748452288', '823.92', 4, 'หนังสือแฟนตาซีสุดคลาสสิกของเด็กชายผู้รอดชีวิต'],
    ['เจ้าชายน้อย', 'อองตวน เดอ แซงเตก-ซูเปรี', 'อมรินทร์', 2015, '9786161806452', '843.912', 2, 'เรื่องเล่าเชิงปรัชญาจากดาวดวงน้อย'],
    ['ประวัติศาสตร์ไทยร่วมสมัย', 'ชาญวิทย์ เกษตรศิริ', 'มูลนิธิโครงการตำราฯ', 2019, '9786167762126', '959.3', 1, ''],
    ['ประวัติศาสตร์โลกฉบับกระชับ', 'เอิร์นสท์ กอมบริช', 'โอเพ่นเวิลด์ส', 2017, '9786168335435', '909', 3, ''],
    ['ฟิสิกส์ amusing', 'หลิว ฮุย', 'สารคดี', 2018, '9786164082365', '530', 2, 'ฟิสิกส์ที่สนุกและเข้าใจง่าย'],
    ['ประวัติย่อของกาลเวลา', 'สตีเฟน ฮอว์กิง', 'นานมีบุ๊คส์', 2016, '9786160401160', '523.1', 1, ''],
    ['Clean Code', 'Robert C. Martin', 'Prentice Hall', 2008, '9780132350884', '005.1', 3, 'หลักการเขียนโค้ดให้สะอาดอ่านง่าย'],
    ['JavaScript: The Good Parts', 'Douglas Crockford', "O'Reilly", 2008, '9780596517748', '005.133', 2, ''],
    ['Introduction to Algorithms', 'Thomas H. Cormen', 'MIT Press', 2022, '9780262046305', '005.1', 2, ''],
    ['English Grammar in Use', 'Raymond Murphy', 'Cambridge', 2019, '9781108457651', '428.24', 4, ''],
    ['Japanese for Beginners', 'AJALT', 'Kodansha', 2020, '9781568366024', '495.68', 1, ''],
    ['โดราเอมอน เล่ม 1', 'ฟูจิโกะ เอฟ. ฟูจิโอ', 'เนชั่น เอ็ดดูเทนเมนท์', 2014, '9786164875127', '741.5952', 3, ''],
    ['วันพีซ เล่ม 1', 'เออิจิโร่ โอดะ', 'สยามอินเตอร์คอมิกส์', 2016, '9789749462319', '741.5952', 0, ''],
  ];

  const bk = {};
  for (const b of books) {
    const r = db.prepare(`INSERT INTO books (title, author, publisher, year, isbn, category_id, ddc_number, total_copies, available_copies, description)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(b[0], b[1], b[2], b[3], b[4], catId[deweyClassOf(b[5])], b[5], b[6], b[6], b[7] || '');
    bk[b[0]] = { id: Number(r.lastInsertRowid), total: b[6] };
  }

  const now = new Date();
  const insertLoan = (book, user, borrowedDaysAgo, loanDays, opts = {}) => {
    const borrowed = addDays(now, -borrowedDaysAgo);
    const due = addDays(borrowed, loanDays);
    const r = db.prepare(`INSERT INTO loans (book_id, user_id, borrowed_at, due_at, returned_at, renewed_count, status, return_condition, fine_amount, fine_paid, fine_waived, processed_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      bk[book].id, user, iso(borrowed), iso(due), opts.returned_at || null, opts.renewed_count || 0,
      opts.status || 'borrowed', opts.return_condition || null, opts.fine_amount || 0, opts.fine_paid || 0, opts.fine_waived || 0, libId
    );
    const id = Number(r.lastInsertRowid);
    if (!opts.returned_at && !opts.noStock) {
      db.prepare('UPDATE books SET available_copies = available_copies - 1 WHERE id = ?').run(bk[book].id);
    }
    return id;
  };

  // active, not overdue
  insertLoan('แฮร์รี่ พอตเตอร์กับศิลาอาถรรพ์', m1, 3, 14);
  // active, overdue (borrowed 20 days ago, due 14 days -> 6 days overdue)
  insertLoan('ประวัติศาสตร์ไทยร่วมสมัย', m1, 20, 14);
  // active, overdue for m2
  insertLoan('ฟิสิกส์ amusing', m2, 18, 14);
  // returned with unpaid fine (due 10 days ago, returned today, fine 5/day => 50)
  insertLoan('เจ้าชายน้อย', m2, 24, 14, {
    returned_at: iso(now), status: 'returned', return_condition: 'good',
    fine_amount: 10 * 5, fine_paid: 0, noStock: true,
  });
  // returned, fine paid
  const paidLoan = insertLoan('Clean Code', m3, 40, 30, {
    returned_at: iso(addDays(now, -5)), status: 'returned', return_condition: 'good',
    fine_amount: 5 * 5, fine_paid: 1, noStock: true,
  });
  db.prepare(`INSERT INTO payments (loan_id, user_id, amount, method, paid_at, recorded_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(paidLoan, m3, 25, 'cash', iso(addDays(now, -5)), libId);
  // returned damaged, waived fine
  insertLoan('English Grammar in Use', m4, 30, 7, {
    returned_at: iso(addDays(now, -20)), status: 'returned', return_condition: 'damaged',
    fine_amount: 20, fine_paid: 0, fine_waived: 1, noStock: true,
  });
  db.prepare(`UPDATE loans SET waive_reason = ? WHERE user_id = ? AND fine_waived = 1`).run('หนังสือชำรุดเล็กน้อย ยกเว้นค่าปรับ', m4);
  // returned lost copy (decrement stock)
  insertLoan('วันพีซ เล่ม 1', m2, 60, 14, {
    returned_at: iso(addDays(now, -45)), status: 'returned', return_condition: 'lost', fine_amount: 0, noStock: true,
  });

  // Reservation: วันพีซ เล่ม 1 has 0 available -> m1 waiting, m4 waiting; and เจ้าชายน้อย has 1 waiting
  db.prepare(`INSERT INTO reservations (book_id, user_id, reserved_at, status) VALUES (?, ?, ?, 'waiting')`).run(bk['วันพีซ เล่ม 1'].id, m4, iso(addDays(now, -2)));
  db.prepare(`INSERT INTO reservations (book_id, user_id, reserved_at, status) VALUES (?, ?, ?, 'waiting')`).run(bk['วันพีซ เล่ม 1'].id, m1, iso(addDays(now, -1)));

  notify(libId, 'แจ้งเตือนระบบ', 'มีข้อมูลตัวอย่างในระบบแล้ว ลองตรวจสอบหนังสือที่ยอดชำรุดหรือค้างค่าปรับได้ที่เมนูรายงาน');
  return true;
}

// ---------- Dewey Decimal (DDC) schema upgrade & legacy data migration ----------
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function migrateDewey() {
  ensureColumn('categories', 'ddc_code', 'TEXT');
  ensureColumn('books', 'ddc_number', 'TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_ddc ON categories(ddc_code) WHERE ddc_code IS NOT NULL');
  if (!db.prepare('SELECT COUNT(*) AS c FROM categories').get().c) return;

  // old free-text categories -> main DDC class
  const legacy = {
    'นวนิยาย': '800', 'วิทยาศาสตร์': '500', 'ประวัติศาสตร์': '900',
    'การพัฒนาโปรแกรม': '000', 'ภาษาต่างประเทศ': '400', 'การ์ตูน/เยาวชน': '700',
  };
  for (const c of db.prepare('SELECT id, name, ddc_code FROM categories').all()) {
    if (c.ddc_code) continue;
    const code = legacy[c.name];
    if (!code) continue;
    if (db.prepare('SELECT id FROM categories WHERE ddc_code = ?').get(code)) continue;
    db.prepare('UPDATE categories SET name = ?, ddc_code = ? WHERE id = ?').run(deweyName(code), code, c.id);
  }
  // make sure all 10 main classes exist
  for (const d of DEWEY_CLASSES) {
    if (!db.prepare('SELECT id FROM categories WHERE ddc_code = ?').get(d.code)) {
      db.prepare('INSERT INTO categories (name, ddc_code) VALUES (?, ?)').run(d.name, d.code);
    }
  }
  // give every book a DDC number and put it in the matching class
  const catByCode = Object.fromEntries(
    db.prepare('SELECT id, ddc_code FROM categories WHERE ddc_code IS NOT NULL').all().map((c) => [c.ddc_code, c.id])
  );
  const rows = db.prepare(`SELECT b.id, b.title, b.ddc_number, c.ddc_code FROM books b
    LEFT JOIN categories c ON c.id = b.category_id WHERE b.ddc_number IS NULL`).all();
  for (const b of rows) {
    const ddc = BOOK_DDC[b.title] || b.ddc_code || '000';
    db.prepare('UPDATE books SET ddc_number = ?, category_id = COALESCE(?, category_id) WHERE id = ?')
      .run(ddc, catByCode[deweyClassOf(ddc)] ?? null, b.id);
  }
}

migrateDewey();
