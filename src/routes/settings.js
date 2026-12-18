import { Router } from 'express';
import { db, getSettings, setSetting, DEFAULT_SETTINGS } from '../db.js';
import { authRequired, requireRole } from '../auth.js';
import { AppError } from '../services.js';

const router = Router();
router.use('/settings', authRequired, requireRole('admin'));

router.get('/settings', (req, res) => {
  res.json(getSettings());
});

router.put('/settings', (req, res) => {
  const body = req.body || {};
  const rules = {
    loan_days_student: [1, 365], loan_days_teacher: [1, 365], loan_days_public: [1, 365],
    max_books_student: [1, 50], max_books_teacher: [1, 50], max_books_public: [1, 50],
    max_renewals: [0, 20], fine_per_day: [0, 10000], low_stock_threshold: [0, 1000],
    reservation_hold_days: [1, 60], due_soon_days: [1, 60],
  };
  const updates = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (body[key] === undefined) continue;
    const [min, max] = rules[key];
    if (typeof body[key] !== 'number' && (typeof body[key] !== 'string' || !/^-?\d+(\.\d+)?$/.test(body[key].trim()))) {
      throw new AppError(`ค่าของ ${key} ต้องเป็นตัวเลขระหว่าง ${min} ถึง ${max}`);
    }
    const val = Number(body[key]);
    if (!Number.isFinite(val) || val < min || val > max || (key !== 'fine_per_day' && !Number.isInteger(val))) {
      throw new AppError(`ค่าของ ${key} ต้องเป็นตัวเลขระหว่าง ${min} ถึง ${max}`);
    }
    updates[key] = val;
  }
  for (const [k, v] of Object.entries(updates)) setSetting(k, v);
  res.json(getSettings());
});

export default router;
