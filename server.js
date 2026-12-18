import './src/env.js';
import express from 'express';
import path from 'node:path';
import { ROOT, UPLOAD_DIR, initSettings, seed } from './src/db.js';
import { AppError, runScheduledChecks } from './src/services.js';
import { deleteExpiredSessions } from './src/auth.js';
import { securityHeaders, rateLimit } from './src/security.js';
import authRoutes from './src/routes/auth.js';
import bookRoutes from './src/routes/books.js';
import memberRoutes from './src/routes/members.js';
import loanRoutes from './src/routes/loans.js';
import reservationRoutes from './src/routes/reservations.js';
import fineRoutes from './src/routes/fines.js';
import notificationRoutes from './src/routes/notifications.js';
import reportRoutes from './src/routes/reports.js';
import settingsRoutes from './src/routes/settings.js';

const app = express();
const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3000;
const HOST = process.env.HOST || '127.0.0.1';

// Behind a reverse proxy (Nginx/Caddy/cloud), set TRUST_PROXY=1 so rate limits use the real client IP.
const trustProxy = process.env.TRUST_PROXY;
if (trustProxy) {
  app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? true : trustProxy);
}

app.disable('x-powered-by');
app.use(securityHeaders);
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d', dotfiles: 'deny', index: false, fallthrough: false }));
app.use(express.static(path.join(ROOT, 'public'), { dotfiles: 'deny' }));

// Global API rate limit per IP (normal UI use stays far below this).
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 600, message: 'มีการเรียกใช้งานระบบถี่เกินไป กรุณาลองใหม่ภายหลัง' }));

app.use('/api/auth', authRoutes);
app.use('/api', bookRoutes);
app.use('/api', memberRoutes);
app.use('/api', loanRoutes);
app.use('/api', reservationRoutes);
app.use('/api', fineRoutes);
app.use('/api', notificationRoutes);
app.use('/api', reportRoutes);
app.use('/api', settingsRoutes);

app.use('/api', (req, res) => res.status(404).json({ error: 'ไม่พบเส้นทาง API ที่ร้องขอ' }));

app.get('*', (req, res) => {
  res.sendFile(path.join(ROOT, 'public', 'index.html'));
});

// error handler: never leak stack traces or SQL details to the client
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof AppError) return res.status(err.status).json({ error: err.message });
  if (err?.status === 404 || err?.statusCode === 404) return res.status(404).json({ error: 'ไม่พบไฟล์ที่ร้องขอ' });
  if (err?.name === 'MulterError' || err?.code === 'LIMIT_FILE_SIZE') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'ไฟล์รูปภาพต้องมีขนาดไม่เกิน 2 MB' : 'อัปโหลดไฟล์ไม่ถูกต้อง';
    return res.status(400).json({ error: msg });
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'ข้อมูลที่ส่งมามีขนาดใหญ่เกินกำหนด' });
  if (err?.type === 'entity.parse.failed' || err?.type === 'entity.verify.failed' || err?.type === 'charset.unsupported') {
    return res.status(400).json({ error: 'ข้อมูลที่ส่งมาไม่ถูกต้อง' });
  }
  if (err?.code === 'ERR_SQLITE_ERROR') {
    if (/UNIQUE constraint/i.test(err.message || '')) return res.status(400).json({ error: 'ข้อมูลซ้ำกับที่มีในระบบ' });
    if (/constraint/i.test(err.message || '')) return res.status(400).json({ error: 'ข้อมูลไม่ถูกต้องหรืออ้างอิงไม่ถูกต้อง' });
  }
  console.error(err);
  res.status(500).json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' });
});

initSettings();
const seeded = seed();
deleteExpiredSessions();
runScheduledChecks();
// check overdue loans, due-soon reminders and expired reservations every 30 minutes
setInterval(() => {
  try {
    deleteExpiredSessions();
    runScheduledChecks();
  } catch (e) { console.error('scheduled check failed:', e); }
}, 30 * 60 * 1000).unref();

app.listen(PORT, HOST, () => {
  console.log(`Library system is running at http://${HOST}:${PORT}`);
  if (seeded) console.log('Sample data was created (seed).');
});
