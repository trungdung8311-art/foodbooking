'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../config/db');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');

const router = express.Router();

// OWASP #8: Strict Role-Based Access Control on /api/merchant/*
router.use(requireAuth, requireRole('merchant', 'admin'));

// OWASP #4: Resolve restaurant owned by merchant (prevents cross-merchant IDOR)
async function resolveMerchantRestaurant(req, res, next) {
  try {
    let restaurant = await db.queryOne(
      'SELECT * FROM restaurants WHERE owner_id = ? LIMIT 1',
      [req.user.id]
    );
    if (!restaurant && req.user.role === 'admin') {
      const requestedId = parseInt(req.query.restaurant_id || req.body?.restaurant_id || '0', 10);
      restaurant = requestedId
        ? await db.queryOne('SELECT * FROM restaurants WHERE id = ? LIMIT 1', [requestedId])
        : await db.queryOne('SELECT * FROM restaurants ORDER BY id ASC LIMIT 1');
    }
    if (!restaurant) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy nhà hàng được liên kết với tài khoản này.',
      });
    }
    req.restaurant = restaurant;
    return next();
  } catch (err) {
    return next(err);
  }
}

router.use(resolveMerchantRestaurant);

const menuCategorySchema = z.object({
  name: z.string().trim().min(2).max(100),
  sort_order: z.coerce.number().int().min(0).optional().default(0),
});

const menuItemSchema = z.object({
  menu_category_id: z.coerce.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional().default(''),
  price: z.coerce.number().int().min(1000).max(50000000),
  original_price: z.coerce.number().int().min(0).nullable().optional(),
  image: z.string().trim().max(255).nullable().optional(),
  is_available: z.coerce.number().int().min(0).max(1).optional().default(1),
  is_best_seller: z.coerce.number().int().min(0).max(1).optional().default(0),
});

const orderStatusSchema = z.object({
  status: z.enum(['confirmed', 'preparing', 'delivering', 'completed', 'cancelled']),
});

const voucherSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[A-Za-z0-9_-]+$/, 'Mã voucher chỉ gồm chữ, số, gạch ngang/dưới.'),
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(500).optional().default(''),
  type: z.enum(['percent', 'fixed', 'freeship']),
  value: z.coerce.number().int().min(1),
  max_discount: z.coerce.number().int().min(0).nullable().optional(),
  min_order: z.coerce.number().int().min(0).default(0),
  usage_limit: z.coerce.number().int().min(1).default(100),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Định dạng ngày YYYY-MM-DD.'),
});

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(1000).optional().default(''),
  address: z.string().trim().min(5).max(500),
  province: z.string().trim().max(100).optional(),
  phone: z.string().trim().max(20).optional(),
  image: z.string().trim().max(500).nullable().optional(),
  cover_image: z.string().trim().max(500).nullable().optional(),
  min_order: z.coerce.number().int().min(0).optional(),
  delivery_fee: z.coerce.number().int().min(0).optional(),
  delivery_time: z.coerce.number().int().min(5).max(180).optional(),
  open_time: z.string().max(10).optional(),
  close_time: z.string().max(10).optional(),
});

const merchantImagesSchema = z.object({
  image: z.string().trim().max(500).nullable().optional(),
  cover_image: z.string().trim().max(500).nullable().optional(),
});

const menuImageSchema = z.object({
  image: z.string().trim().min(1, 'Vui lòng cung cấp đường dẫn ảnh.').max(500),
});

// GET /api/merchant/dashboard
router.get('/dashboard', async (req, res, next) => {
  try {
    const rid = req.restaurant.id;
    const [stats, recentOrders] = await Promise.all([
      db.queryOne(
        `SELECT
           COUNT(*) AS total_orders,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed_orders,
           COALESCE(SUM(CASE WHEN status = 'completed' THEN total_amount ELSE 0 END), 0) AS total_revenue
         FROM orders WHERE restaurant_id = ?`,
        [rid]
      ),
      db.query(
        'SELECT * FROM orders WHERE restaurant_id = ? ORDER BY created_at DESC LIMIT 10',
        [rid]
      ),
    ]);

    return res.json({
      success: true,
      restaurant: req.restaurant,
      stats,
      recent_orders: recentOrders,
    });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/merchant/toggle-open
router.patch('/toggle-open', async (req, res, next) => {
  try {
    const newState = req.restaurant.is_open ? 0 : 1;
    await db.query('UPDATE restaurants SET is_open = ? WHERE id = ?', [
      newState,
      req.restaurant.id,
    ]);
    return res.json({
      success: true,
      is_open: Boolean(newState),
      message: newState ? 'Đã mở cửa nhà hàng.' : 'Đã tạm đóng cửa nhà hàng.',
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/merchant/settings
router.get('/settings', (req, res) => {
  return res.json({ success: true, data: req.restaurant });
});

// PUT /api/merchant/settings
router.put('/settings', validate(settingsSchema), async (req, res, next) => {
  try {
    const b = req.body;
    await db.query(
      `UPDATE restaurants
       SET name = ?, description = ?, address = ?, province = COALESCE(?, province),
           phone = COALESCE(?, phone), image = COALESCE(?, image),
           cover_image = COALESCE(?, cover_image), min_order = COALESCE(?, min_order),
           delivery_fee = COALESCE(?, delivery_fee), delivery_time = COALESCE(?, delivery_time),
           open_time = COALESCE(?, open_time), close_time = COALESCE(?, close_time)
       WHERE id = ?`,
      [
        b.name,
        b.description || '',
        b.address,
        b.province || null,
        b.phone || null,
        b.image || null,
        b.cover_image || null,
        b.min_order ?? null,
        b.delivery_fee ?? null,
        b.delivery_time ?? null,
        b.open_time || null,
        b.close_time || null,
        req.restaurant.id,
      ]
    );
    return res.json({ success: true, message: 'Cập nhật thông tin nhà hàng thành công.' });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/merchant/images (Cập nhật nhanh ảnh đại diện & ảnh bìa nhà hàng)
router.patch('/images', validate(merchantImagesSchema), async (req, res, next) => {
  try {
    const { image, cover_image } = req.body;
    if (!image && !cover_image) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ảnh để cập nhật.' });
    }
    await db.query(
      `UPDATE restaurants
       SET image = COALESCE(?, image), cover_image = COALESCE(?, cover_image)
       WHERE id = ?`,
      [image || null, cover_image || null, req.restaurant.id]
    );
    return res.json({
      success: true,
      message: 'Cập nhật hình ảnh nhà hàng thành công.',
      image: image || req.restaurant.image,
      cover_image: cover_image || req.restaurant.cover_image,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/merchant/menu-categories
router.post('/menu-categories', validate(menuCategorySchema), async (req, res, next) => {
  try {
    const result = await db.query(
      'INSERT INTO menu_categories (restaurant_id, name, sort_order) VALUES (?, ?, ?)',
      [req.restaurant.id, req.body.name, req.body.sort_order]
    );
    return res.status(201).json({
      success: true,
      id: result.insertId,
      message: 'Thêm danh mục món thành công.',
    });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/merchant/menu-categories/:id
router.delete('/menu-categories/:id', async (req, res, next) => {
  try {
    const catId = parseInt(req.params.id, 10);
    const result = await db.query(
      'DELETE FROM menu_categories WHERE id = ? AND restaurant_id = ?',
      [catId, req.restaurant.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy danh mục.' });
    }
    return res.json({ success: true, message: 'Đã xóa danh mục món.' });
  } catch (err) {
    return next(err);
  }
});

// GET /api/merchant/menu
router.get('/menu', async (req, res, next) => {
  try {
    const [categories, items] = await Promise.all([
      db.query(
        'SELECT * FROM menu_categories WHERE restaurant_id = ? ORDER BY sort_order ASC, id ASC',
        [req.restaurant.id]
      ),
      db.query(
        'SELECT * FROM menu_items WHERE restaurant_id = ? ORDER BY sort_order ASC, id DESC',
        [req.restaurant.id]
      ),
    ]);
    return res.json({ success: true, categories, items });
  } catch (err) {
    return next(err);
  }
});

// POST /api/merchant/menu
router.post('/menu', validate(menuItemSchema), async (req, res, next) => {
  try {
    const b = req.body;
    const result = await db.query(
      `INSERT INTO menu_items
         (restaurant_id, menu_category_id, name, description, price, original_price, image, is_available, is_best_seller)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.restaurant.id,
        b.menu_category_id || null,
        b.name,
        b.description || '',
        b.price,
        b.original_price || null,
        b.image || null,
        b.is_available,
        b.is_best_seller,
      ]
    );
    return res.status(201).json({
      success: true,
      id: result.insertId,
      message: 'Thêm món ăn thành công.',
    });
  } catch (err) {
    return next(err);
  }
});

// PUT /api/merchant/menu/:id
router.put('/menu/:id', validate(menuItemSchema), async (req, res, next) => {
  try {
    const itemId = parseInt(req.params.id, 10);
    const b = req.body;
    const result = await db.query(
      `UPDATE menu_items
       SET menu_category_id = ?, name = ?, description = ?, price = ?,
           original_price = ?, image = COALESCE(?, image), is_available = ?, is_best_seller = ?
       WHERE id = ? AND restaurant_id = ?`,
      [
        b.menu_category_id || null,
        b.name,
        b.description || '',
        b.price,
        b.original_price || null,
        b.image || null,
        b.is_available,
        b.is_best_seller,
        itemId,
        req.restaurant.id,
      ]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy món ăn.' });
    }
    return res.json({ success: true, message: 'Cập nhật món ăn thành công.' });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/merchant/menu/:id/image (Cập nhật nhanh ảnh cho món ăn trong thực đơn)
router.patch('/menu/:id/image', validate(menuImageSchema), async (req, res, next) => {
  try {
    const itemId = parseInt(req.params.id, 10);
    const result = await db.query(
      'UPDATE menu_items SET image = ? WHERE id = ? AND restaurant_id = ?',
      [req.body.image, itemId, req.restaurant.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy món ăn.' });
    }
    return res.json({ success: true, message: 'Cập nhật ảnh món ăn thành công.', image: req.body.image });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/merchant/menu/:id
router.delete('/menu/:id', async (req, res, next) => {
  try {
    const itemId = parseInt(req.params.id, 10);
    const result = await db.query(
      'DELETE FROM menu_items WHERE id = ? AND restaurant_id = ?',
      [itemId, req.restaurant.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy món ăn.' });
    }
    return res.json({ success: true, message: 'Đã xóa món ăn.' });
  } catch (err) {
    return next(err);
  }
});

// GET /api/merchant/orders
router.get('/orders', async (req, res, next) => {
  try {
    const status = req.query.status ? String(req.query.status) : null;
    const validStatuses = ['pending', 'confirmed', 'preparing', 'delivering', 'completed', 'cancelled'];
    let sql = 'SELECT * FROM orders WHERE restaurant_id = ?';
    const params = [req.restaurant.id];

    if (status && validStatuses.includes(status)) {
      sql += ' AND status = ?';
      params.push(status);
    }
    sql += ' ORDER BY created_at DESC LIMIT 50';

    const orders = await db.query(sql, params);
    return res.json({ success: true, data: orders });
  } catch (err) {
    return next(err);
  }
});

// PATCH /api/merchant/orders/:id/status
router.patch('/orders/:id/status', validate(orderStatusSchema), async (req, res, next) => {
  try {
    const orderId = parseInt(req.params.id, 10);
    const { status } = req.body;

    const order = await db.queryOne(
      'SELECT id, status FROM orders WHERE id = ? AND restaurant_id = ? LIMIT 1',
      [orderId, req.restaurant.id]
    );
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng của quán.' });
    }

    if (order.status === 'completed' || order.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Không thể thay đổi trạng thái đơn đã hoàn thành hoặc đã hủy.',
      });
    }

    await db.query('UPDATE orders SET status = ? WHERE id = ?', [status, orderId]);
    return res.json({ success: true, message: `Đã cập nhật trạng thái đơn hàng thành "${status}".` });
  } catch (err) {
    return next(err);
  }
});

// GET /api/merchant/vouchers
router.get('/vouchers', async (req, res, next) => {
  try {
    const vouchers = await db.query(
      'SELECT * FROM vouchers WHERE restaurant_id = ? ORDER BY id DESC',
      [req.restaurant.id]
    );
    return res.json({ success: true, data: vouchers });
  } catch (err) {
    return next(err);
  }
});

// POST /api/merchant/vouchers
router.post('/vouchers', validate(voucherSchema), async (req, res, next) => {
  try {
    const b = req.body;
    const code = b.code.toUpperCase();
    const exists = await db.queryOne('SELECT id FROM vouchers WHERE code = ? LIMIT 1', [code]);
    if (exists) {
      return res.status(409).json({ success: false, message: 'Mã voucher đã tồn tại.' });
    }

    const result = await db.query(
      `INSERT INTO vouchers
         (code, name, description, type, value, max_discount, min_order, usage_limit, end_date, is_active, restaurant_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        code,
        b.name,
        b.description || '',
        b.type,
        b.value,
        b.max_discount || null,
        b.min_order,
        b.usage_limit,
        b.end_date,
        req.restaurant.id,
      ]
    );

    return res.status(201).json({
      success: true,
      id: result.insertId,
      message: `Tạo voucher "${code}" thành công.`,
    });
  } catch (err) {
    return next(err);
  }
});

// DELETE /api/merchant/vouchers/:id
router.delete('/vouchers/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const result = await db.query(
      'DELETE FROM vouchers WHERE id = ? AND restaurant_id = ?',
      [id, req.restaurant.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy voucher.' });
    }
    return res.json({ success: true, message: 'Đã xóa voucher.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
