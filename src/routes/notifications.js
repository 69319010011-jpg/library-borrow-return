import { Router } from 'express';
import { db } from '../db.js';
import { authRequired } from '../auth.js';
import { toId } from '../services.js';

const router = Router();
router.use(authRequired);

router.get('/notifications', (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100').all(req.user.id);
  const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).c;
  res.json({ unread, items: rows });
});

router.post('/notifications/:id/read', (req, res) => {
  const id = toId(req.params.id, 'รหัสการแจ้งเตือน');
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, req.user.id);
  res.json({ ok: true });
});

router.post('/notifications/read-all', (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

export default router;
