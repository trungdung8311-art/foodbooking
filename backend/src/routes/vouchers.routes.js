'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../config/db');
const { requireAuth, optionalAuth } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');

const router = express.Router();

const saveVoucherSchema = z.object({
  voucher_id: z.coerce.number().int().positive(),
});

const applyVoucherSchema = z.object({
  code: z.string().trim().min(1, 'Vui lòng nhập mã voucher.').max(50),
  subtotal: z.coerce.number().int().min(0),
  restaurant_id: z.coerce.number().int().positive().optional(),
  type: z.enum(['discount', 'ship']).optional().default('discount'),
});

function calculateVoucherDiscount(voucher, subtotal, deliveryFee = 30000) {
  if (voucher.type === 'percent') {
    let disc = Math.floor((subtotal * voucher.value) / 100);
    if (voucher.max_discount) disc = Math.min(disc, voucher.max_discount);
    return disc;
  }
  if (voucher.type === 'fixed') {
    return Math.min(voucher.value, subtotal);
  }
  if (voucher.type === 'freeship') {
    const cap = voucher.max_discount ?? 30000;
    return Math.min(deliveryFee, cap);
  }
  return 0;
}

// GET /api/vouchers
router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const restaurantId = req.query.restaurant_id ? parseInt(req.query.restaurant_id, 10) : null;
    const userId = req.user ? req.user.id : 0;

    let sql = `
      SELECT v.*,
             (SELECT COUNT(*) FROM user_vouchers uv WHERE uv.voucher_id = v.id AND uv.user_id = ?) AS is_saved
      FROM vouchers v
      WHERE v.is_active = 1
        AND (v.end_date IS NULL OR v.end_date >= CURDATE())
    `;
    const params = [userId];

    if (restaurantId && Number.isInteger(restaurantId)) {
      sql += ' AND (v.restaurant_id IS NULL OR v.restaurant_id = ?)';
      params.push(restaurantId);
    }

    sql += ' ORDER BY v.restaurant_id DESC, v.id DESC';
    const vouchers = await db.query(sql, params);
    return res.json({ success: true, data: vouchers });
  } catch (err) {
    return next(err);
  }
});

// POST /api/vouchers/save
router.post('/save', requireAuth, validate(saveVoucherSchema), async (req, res, next) => {
  try {
    const { voucher_id } = req.body;

    const already = await db.queryOne(
      'SELECT id FROM user_vouchers WHERE user_id = ? AND voucher_id = ? LIMIT 1',
      [req.user.id, voucher_id]
    );
    if (already) {
      return res.status(409).json({ success: false, message: 'Bạn đã lưu voucher này rồi.' });
    }

    const voucher = await db.queryOne(
      `SELECT id, usage_limit, used_count FROM vouchers
       WHERE id = ? AND is_active = 1 AND (end_date IS NULL OR end_date >= CURDATE()) LIMIT 1`,
      [voucher_id]
    );
    if (!voucher) {
      return res.status(404).json({
        success: false,
        message: 'Voucher không tồn tại hoặc đã hết hạn.',
      });
    }

    if (voucher.usage_limit > 0 && voucher.used_count >= voucher.usage_limit) {
      return res.status(400).json({ success: false, message: 'Voucher đã hết lượt sử dụng.' });
    }

    await db.query('INSERT INTO user_vouchers (user_id, voucher_id) VALUES (?, ?)', [
      req.user.id,
      voucher_id,
    ]);

    return res.status(201).json({ success: true, message: 'Đã lưu voucher vào ví!' });
  } catch (err) {
    return next(err);
  }
});

// POST /api/vouchers/apply
router.post('/apply', validate(applyVoucherSchema), async (req, res, next) => {
  try {
    const code = req.body.code.toUpperCase();
    const { subtotal, restaurant_id } = req.body;
    let applyType = req.body.type;

    const voucher = await db.queryOne(
      `SELECT * FROM vouchers
       WHERE code = ? AND is_active = 1
         AND (end_date IS NULL OR end_date >= CURDATE())
         AND (restaurant_id IS NULL OR restaurant_id = ?)
       LIMIT 1`,
      [code, restaurant_id || 0]
    );

    if (!voucher) {
      return res.status(404).json({
        success: false,
        message: 'Mã voucher không hợp lệ hoặc không áp dụng cho quán này.',
      });
    }

    if (voucher.usage_limit > 0 && voucher.used_count >= voucher.usage_limit) {
      return res.status(400).json({ success: false, message: 'Voucher đã hết lượt sử dụng.' });
    }

    if (subtotal < voucher.min_order) {
      return res.status(400).json({
        success: false,
        message: `Đơn hàng tối thiểu ${voucher.min_order.toLocaleString('vi-VN')}đ để dùng mã này.`,
      });
    }

    if (applyType === 'ship' && voucher.type !== 'freeship') {
      return res.status(400).json({
        success: false,
        message: 'Mã này không phải voucher freeship.',
      });
    }
    if (applyType === 'discount' && voucher.type === 'freeship') {
      applyType = 'ship';
    }

    const discountAmount = calculateVoucherDiscount(voucher, subtotal);

    return res.json({
      success: true,
      message: `Áp dụng mã "${code}" thành công!`,
      voucher,
      discount_amount: discountAmount,
      type: voucher.type,
      apply_type: applyType,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
module.exports.calculateVoucherDiscount = calculateVoucherDiscount;
