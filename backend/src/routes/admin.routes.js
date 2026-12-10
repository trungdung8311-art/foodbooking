'use strict';

const express = require('express');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middlewares/auth');

const router = express.Router();

// OWASP #8: Strict Role-Based Access Control on /api/admin/*
router.use(requireAuth, requireRole('admin'));

// GET /api/admin/dashboard
router.get('/dashboard', async (_req, res, next) => {
  try {
    const [userStats, restStats, orderStats] = await Promise.all([
      db.queryOne('SELECT COUNT(*) AS total_users FROM users'),
      db.queryOne('SELECT COUNT(*) AS total_restaurants FROM restaurants'),
      db.queryOne(
        `SELECT COUNT(*) AS total_orders,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN total_amount ELSE 0 END), 0) AS total_revenue
         FROM orders`
      ),
    ]);

    return res.json({
      success: true,
      stats: {
        total_users: Number(userStats?.total_users || 0),
        total_restaurants: Number(restStats?.total_restaurants || 0),
        total_orders: Number(orderStats?.total_orders || 0),
        total_revenue: Number(orderStats?.total_revenue || 0),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/users
router.get('/users', async (_req, res, next) => {
  try {
    const users = await db.query(
      `SELECT id, full_name, email, phone, province, role, is_active, created_at
       FROM users ORDER BY id DESC LIMIT 100`
    );
    return res.json({ success: true, data: users });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/admin/users/:id/toggle-active
router.patch('/users/:id/toggle-active', async (req, res, next) => {
  try {
    const targetId = parseInt(req.params.id, 10);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ success: false, message: 'ID người dùng không hợp lệ.' });
    }
    if (targetId === req.user.id) {
      return res.status(400).json({ success: false, message: 'Không thể tự khóa tài khoản của chính mình.' });
    }

    const user = await db.queryOne('SELECT id, is_active FROM users WHERE id = ? LIMIT 1', [targetId]);
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }

    const nextActive = user.is_active ? 0 : 1;
    await db.query('UPDATE users SET is_active = ? WHERE id = ?', [nextActive, targetId]);

    return res.json({
      success: true,
      is_active: Boolean(nextActive),
      message: nextActive ? 'Đã mở khóa tài khoản.' : 'Đã khóa tài khoản.',
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
