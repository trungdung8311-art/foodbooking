'use strict';

const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');

const db = require('../config/db');
const config = require('../config/env');
const { requireAuth } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');
const { calculateVoucherDiscount } = require('./vouchers.routes');

const router = express.Router();

const createOrderSchema = z.object({
  restaurant_id: z.coerce.number().int().positive(),
  items: z
    .array(
      z.object({
        menu_item_id: z.coerce.number().int().positive(),
        quantity: z.coerce.number().int().min(1).max(50),
      })
    )
    .min(1, 'Giỏ hàng không được trống.')
    .max(50),
  recipient_name: z.string().trim().min(2).max(100),
  recipient_phone: z
    .string()
    .trim()
    .regex(/^(0|\+84)[0-9]{8,10}$/, 'Số điện thoại người nhận không hợp lệ.'),
  delivery_address: z.string().trim().min(5, 'Vui lòng nhập địa chỉ giao hàng chi tiết.').max(500),
  note: z.string().trim().max(500).optional().default(''),
  payment_method: z.enum(['cod', 'vnpay']).default('cod'),
  voucher_code: z.string().trim().max(50).optional().nullable(),
  voucher_ship_code: z.string().trim().max(50).optional().nullable(),
});

router.use(requireAuth);

function generateOrderCode() {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `CF${Date.now().toString().slice(-6)}${rand}`;
}

// POST /api/orders
router.post('/', validate(createOrderSchema), async (req, res, next) => {
  try {
    const {
      restaurant_id,
      items,
      recipient_name,
      recipient_phone,
      delivery_address,
      note,
      payment_method,
      voucher_code,
      voucher_ship_code,
    } = req.body;

    const orderResult = await db.withTransaction(async (conn) => {
      const [restRows] = await conn.execute(
        'SELECT id, name, is_open, delivery_fee, min_order FROM restaurants WHERE id = ? LIMIT 1',
        [restaurant_id]
      );
      const restaurant = restRows[0];
      if (!restaurant) {
        const err = new Error('Nhà hàng không tồn tại.');
        err.statusCode = 404;
        throw err;
      }
      if (!restaurant.is_open) {
        const err = new Error('Nhà hàng hiện đang đóng cửa.');
        err.statusCode = 400;
        throw err;
      }

      const itemIds = [...new Set(items.map((i) => i.menu_item_id))];
      const placeholders = itemIds.map(() => '?').join(',');
      const [dbItems] = await conn.execute(
        `SELECT id, name, price, is_available
         FROM menu_items
         WHERE restaurant_id = ? AND id IN (${placeholders})`,
        [restaurant_id, ...itemIds]
      );

      const itemMap = new Map(dbItems.map((row) => [row.id, row]));
      let subtotal = 0;
      const verifiedItems = [];

      for (const reqItem of items) {
        const dbItem = itemMap.get(reqItem.menu_item_id);
        if (!dbItem || !dbItem.is_available) {
          const err = new Error(`Món ăn #${reqItem.menu_item_id} không khả dụng.`);
          err.statusCode = 400;
          throw err;
        }
        const lineSubtotal = Number(dbItem.price) * reqItem.quantity;
        subtotal += lineSubtotal;
        verifiedItems.push({
          menu_item_id: dbItem.id,
          item_name: dbItem.name,
          item_price: Number(dbItem.price),
          quantity: reqItem.quantity,
          subtotal: lineSubtotal,
        });
      }

      if (subtotal < Number(restaurant.min_order || 0)) {
        const err = new Error(
          `Đơn hàng tối thiểu của quán là ${Number(restaurant.min_order).toLocaleString('vi-VN')}đ.`
        );
        err.statusCode = 400;
        throw err;
      }

      const deliveryFee = Number(restaurant.delivery_fee || 0);
      const serviceFee = Math.round((subtotal * config.business.serviceFeePercent) / 100);
      let discountAmount = 0;
      let shippingDiscount = 0;
      let appliedDiscountCode = null;
      let appliedShipCode = null;

      if (voucher_code) {
        const code = voucher_code.toUpperCase();
        const [vRows] = await conn.execute(
          `SELECT * FROM vouchers
           WHERE code = ? AND is_active = 1
             AND (end_date IS NULL OR end_date >= CURDATE())
             AND (restaurant_id IS NULL OR restaurant_id = ?)
             AND type IN ('percent', 'fixed')
           FOR UPDATE`,
          [code, restaurant_id]
        );
        const v = vRows[0];
        if (v && subtotal >= v.min_order && (v.usage_limit <= 0 || v.used_count < v.usage_limit)) {
          discountAmount = calculateVoucherDiscount(v, subtotal, deliveryFee);
          appliedDiscountCode = v.code;
          await conn.execute('UPDATE vouchers SET used_count = used_count + 1 WHERE id = ?', [v.id]);
          await conn.execute(
            'UPDATE user_vouchers SET is_used = 1, used_at = NOW() WHERE user_id = ? AND voucher_id = ?',
            [req.user.id, v.id]
          );
        }
      }

      if (voucher_ship_code) {
        const code = voucher_ship_code.toUpperCase();
        const [vRows] = await conn.execute(
          `SELECT * FROM vouchers
           WHERE code = ? AND is_active = 1
             AND (end_date IS NULL OR end_date >= CURDATE())
             AND (restaurant_id IS NULL OR restaurant_id = ?)
             AND type = 'freeship'
           FOR UPDATE`,
          [code, restaurant_id]
        );
        const v = vRows[0];
        if (v && subtotal >= v.min_order && (v.usage_limit <= 0 || v.used_count < v.usage_limit)) {
          shippingDiscount = calculateVoucherDiscount(v, subtotal, deliveryFee);
          appliedShipCode = v.code;
          await conn.execute('UPDATE vouchers SET used_count = used_count + 1 WHERE id = ?', [v.id]);
          await conn.execute(
            'UPDATE user_vouchers SET is_used = 1, used_at = NOW() WHERE user_id = ? AND voucher_id = ?',
            [req.user.id, v.id]
          );
        }
      }

      const totalAmount = Math.max(
        0,
        subtotal + deliveryFee + serviceFee - discountAmount - shippingDiscount
      );
      const orderCode = generateOrderCode();

      const [orderInsert] = await conn.execute(
        `INSERT INTO orders (
           order_code, user_id, restaurant_id, delivery_address, recipient_name, recipient_phone,
           note, subtotal, delivery_fee, service_fee, discount_amount, shipping_discount,
           total_amount, voucher_code, voucher_ship_code, payment_method, payment_status, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending')`,
        [
          orderCode,
          req.user.id,
          restaurant_id,
          delivery_address,
          recipient_name,
          recipient_phone,
          note || '',
          subtotal,
          deliveryFee,
          serviceFee,
          discountAmount,
          shippingDiscount,
          totalAmount,
          appliedDiscountCode,
          appliedShipCode,
          payment_method,
        ]
      );

      const orderId = orderInsert.insertId;

      for (const item of verifiedItems) {
        await conn.execute(
          `INSERT INTO order_items (order_id, menu_item_id, item_name, item_price, quantity, subtotal)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [orderId, item.menu_item_id, item.item_name, item.item_price, item.quantity, item.subtotal]
        );
      }

      return {
        id: orderId,
        order_code: orderCode,
        subtotal,
        delivery_fee: deliveryFee,
        service_fee: serviceFee,
        discount_amount: discountAmount,
        shipping_discount: shippingDiscount,
        total_amount: totalAmount,
        payment_method,
        status: 'pending',
        items: verifiedItems,
      };
    });

    return res.status(201).json({
      success: true,
      message: 'Đặt hàng thành công!',
      data: orderResult,
    });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return next(err);
  }
});

// GET /api/orders
router.get('/', async (req, res, next) => {
  try {
    const orders = await db.query(
      `SELECT o.*, r.name AS restaurant_name, r.image AS restaurant_image
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC
       LIMIT 50`,
      [req.user.id]
    );
    return res.json({ success: true, data: orders });
  } catch (err) {
    return next(err);
  }
});

// OWASP #4 (IDOR): Ownership Authorization Check on GET /api/orders/:id
router.get('/:id', async (req, res, next) => {
  try {
    const orderId = parseInt(req.params.id, 10);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ success: false, message: 'ID đơn hàng không hợp lệ.' });
    }

    const order = await db.queryOne(
      `SELECT o.*, r.name AS restaurant_name, r.owner_id AS restaurant_owner_id
       FROM orders o
       JOIN restaurants r ON r.id = o.restaurant_id
       WHERE o.id = ? LIMIT 1`,
      [orderId]
    );

    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    const isOwner = order.user_id === req.user.id;
    const isRestaurantOwner = order.restaurant_owner_id === req.user.id;
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isRestaurantOwner && !isAdmin) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_IDOR',
        message: 'Bạn không có quyền xem đơn hàng của người khác.',
      });
    }

    const items = await db.query('SELECT * FROM order_items WHERE order_id = ?', [orderId]);
    return res.json({ success: true, data: { ...order, items } });
  } catch (err) {
    return next(err);
  }
});

// OWASP #4 (IDOR): Ownership Authorization Check on POST /api/orders/:id/cancel
router.post('/:id/cancel', async (req, res, next) => {
  try {
    const orderId = parseInt(req.params.id, 10);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ success: false, message: 'ID đơn hàng không hợp lệ.' });
    }

    const order = await db.queryOne(
      'SELECT id, user_id, status FROM orders WHERE id = ? LIMIT 1',
      [orderId]
    );

    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }
    if (order.user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_IDOR',
        message: 'Bạn không có quyền hủy đơn hàng của người khác.',
      });
    }
    if (order.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'Chỉ có thể hủy đơn hàng đang chờ xác nhận.',
      });
    }

    await db.query("UPDATE orders SET status = 'cancelled' WHERE id = ?", [orderId]);
    return res.json({ success: true, message: 'Đã hủy đơn hàng thành công.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
