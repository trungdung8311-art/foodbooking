'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../config/db');
const { requireAuth } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');
const {
  verifyPassword,
  hashPassword,
  encryptAES256GCM,
  decryptAES256GCM,
  maskSensitiveValue,
} = require('../security/crypto');

const router = express.Router();

const updateProfileSchema = z.object({
  full_name: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự.').max(100),
  phone: z
    .string()
    .trim()
    .regex(/^(0|\+84)[0-9]{8,10}$/, 'Số điện thoại không hợp lệ.')
    .optional()
    .or(z.literal('')),
  address: z.string().trim().max(500).optional().or(z.literal('')),
  province: z.string().trim().max(100).optional(),
  avatar: z.string().trim().max(255).optional(),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1, 'Vui lòng nhập mật khẩu hiện tại.'),
  new_password: z
    .string()
    .min(8, 'Mật khẩu mới phải có ít nhất 8 ký tự.')
    .regex(/[A-Za-z]/, 'Mật khẩu phải chứa chữ cái.')
    .regex(/[0-9]/, 'Mật khẩu phải chứa chữ số.'),
});

const sensitiveInfoSchema = z.object({
  id_card: z
    .string()
    .trim()
    .regex(/^[0-9]{9,12}$/, 'Số CCCD/CMND phải gồm 9-12 chữ số.')
    .optional()
    .or(z.literal('')),
  payment_card: z
    .string()
    .trim()
    .regex(/^[0-9]{12,19}$/, 'Số thẻ thanh toán phải gồm 12-19 chữ số.')
    .optional()
    .or(z.literal('')),
});

router.use(requireAuth);

// GET /api/user/profile
router.get('/profile', async (req, res, next) => {
  try {
    const user = await db.queryOne(
      `SELECT id, full_name, email, phone, avatar, address, province, role,
              id_card_encrypted, payment_card_encrypted, created_at
       FROM users WHERE id = ? LIMIT 1`,
      [req.user.id]
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }

    const idCardPlain = user.id_card_encrypted ? decryptAES256GCM(user.id_card_encrypted) : null;
    const cardPlain = user.payment_card_encrypted
      ? decryptAES256GCM(user.payment_card_encrypted)
      : null;

    return res.json({
      success: true,
      data: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        avatar: user.avatar,
        address: user.address,
        province: user.province,
        role: user.role,
        created_at: user.created_at,
        id_card_masked: maskSensitiveValue(idCardPlain, 4),
        payment_card_masked: maskSensitiveValue(cardPlain, 4),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// OWASP #4 (IDOR): Direct profile access by ID requires Ownership or Admin role
router.get('/profile/:id', async (req, res, next) => {
  try {
    const targetId = parseInt(req.params.id, 10);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      return res.status(400).json({ success: false, message: 'ID người dùng không hợp lệ.' });
    }
    if (req.user.id !== targetId && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_IDOR',
        message: 'Bạn không có quyền truy cập hồ sơ của người dùng khác.',
      });
    }

    const user = await db.queryOne(
      'SELECT id, full_name, email, phone, avatar, address, province, role, created_at FROM users WHERE id = ? LIMIT 1',
      [targetId]
    );
    if (!user) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
    }
    return res.json({ success: true, data: user });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/user/profile
router.put('/profile', validate(updateProfileSchema), async (req, res, next) => {
  try {
    const { full_name, phone, address, province, avatar } = req.body;
    await db.query(
      `UPDATE users
       SET full_name = ?, phone = ?, address = ?, province = COALESCE(?, province),
           avatar = COALESCE(?, avatar)
       WHERE id = ?`,
      [full_name, phone || null, address || null, province || null, avatar || null, req.user.id]
    );

    const updated = await db.queryOne(
      'SELECT id, full_name, email, phone, avatar, address, province, role FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );

    return res.json({ success: true, message: 'Cập nhật hồ sơ thành công.', data: updated });
  } catch (err) {
    return next(err);
  }
});

// OWASP #7: Encrypt sensitive PII (CCCD / Payment Card) with AES-256-GCM before storing in DB
router.put('/sensitive-info', validate(sensitiveInfoSchema), async (req, res, next) => {
  try {
    const { id_card, payment_card } = req.body;
    const encryptedIdCard = id_card ? encryptAES256GCM(id_card) : null;
    const encryptedPaymentCard = payment_card ? encryptAES256GCM(payment_card) : null;

    await db.query(
      `UPDATE users
       SET id_card_encrypted = COALESCE(?, id_card_encrypted),
           payment_card_encrypted = COALESCE(?, payment_card_encrypted)
       WHERE id = ?`,
      [encryptedIdCard, encryptedPaymentCard, req.user.id]
    );

    return res.json({
      success: true,
      message: 'Đã mã hóa AES-256-GCM và lưu thông tin nhạy cảm an toàn.',
      data: {
        id_card_masked: maskSensitiveValue(id_card, 4),
        payment_card_masked: maskSensitiveValue(payment_card, 4),
        algorithm: 'AES-256-GCM',
      },
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/user/password
router.put('/password', validate(changePasswordSchema), async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body;
    const user = await db.queryOne('SELECT password_hash FROM users WHERE id = ? LIMIT 1', [
      req.user.id,
    ]);

    const valid = await verifyPassword(current_password, user?.password_hash);
    if (!valid) {
      return res.status(400).json({
        success: false,
        message: 'Mật khẩu hiện tại không chính xác.',
      });
    }

    const newHash = await hashPassword(new_password);
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);

    return res.json({ success: true, message: 'Đổi mật khẩu thành công.' });
  } catch (err) {
    return next(err);
  }
});

// GET /api/user/favorites
router.get('/favorites', async (req, res, next) => {
  try {
    const rows = await db.query(
      `SELECT r.*, c.name AS category_name, f.created_at AS favorited_at
       FROM favorites f
       JOIN restaurants r ON r.id = f.restaurant_id
       LEFT JOIN categories c ON r.category_id = c.id
       WHERE f.user_id = ?
       ORDER BY f.created_at DESC`,
      [req.user.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
});

// GET /api/user/vouchers
router.get('/vouchers', async (req, res, next) => {
  try {
    const rows = await db.query(
      `SELECT v.*, uv.is_used, uv.used_at, uv.created_at AS saved_at
       FROM user_vouchers uv
       JOIN vouchers v ON v.id = uv.voucher_id
       WHERE uv.user_id = ?
       ORDER BY uv.is_used ASC, v.end_date ASC`,
      [req.user.id]
    );
    return res.json({ success: true, data: rows });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
