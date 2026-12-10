'use strict';

const express = require('express');
const db = require('../config/db');
const { PROVINCES } = require('../config/provinces');
const { requireAuth, optionalAuth } = require('../middlewares/auth');

const router = express.Router();

// GET /api/provinces (63 tỉnh thành Việt Nam giống PHP gốc)
router.get('/provinces', (_req, res) => {
  return res.json({ success: true, data: PROVINCES });
});

// Whitelist sort options to prevent SQL Injection via ORDER BY
const SORT_MAP = {
  featured: 'r.is_featured DESC, r.rating DESC',
  rating: 'r.rating DESC, r.total_reviews DESC',
  distance: 'r.distance ASC',
  delivery_time: 'r.delivery_time ASC',
  newest: 'r.created_at DESC',
};

// GET /api/categories
router.get('/categories', async (_req, res, next) => {
  try {
    const categories = await db.query(
      'SELECT id, name, slug, icon, color, sort_order FROM categories ORDER BY sort_order ASC, id ASC'
    );
    return res.json({ success: true, data: categories });
  } catch (err) {
    return next(err);
  }
});

// GET /api/restaurants/autocomplete?q=...
router.get('/restaurants/autocomplete', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (q.length < 1) {
      return res.json({ success: true, restaurants: [], menuItems: [] });
    }
    const like = `%${q}%`;
    const [restaurants, menuItems] = await Promise.all([
      db.query(
        `SELECT id, name, slug, address, province, image, rating
         FROM restaurants
         WHERE name LIKE ? OR address LIKE ?
         ORDER BY rating DESC LIMIT 6`,
        [like, like]
      ),
      db.query(
        `SELECT m.id, m.restaurant_id, m.name, m.price, m.image, r.name AS restaurant_name
         FROM menu_items m
         JOIN restaurants r ON r.id = m.restaurant_id
         WHERE m.is_available = 1 AND m.name LIKE ?
         ORDER BY m.is_best_seller DESC LIMIT 6`,
        [like]
      ),
    ]);
    return res.json({ success: true, restaurants, menuItems });
  } catch (err) {
    return next(err);
  }
});

// GET /api/restaurants
router.get('/restaurants', optionalAuth, async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const category = String(req.query.category || '').trim();
    const province = String(req.query.province || '').trim();
    const freeship = req.query.freeship === '1' || req.query.freeship === 'true';
    const deal = req.query.deal === '1' || req.query.deal === 'true';
    const sortKey = SORT_MAP[req.query.sort] ? req.query.sort : 'featured';
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);
    const offset = (page - 1) * limit;

    const where = ['1 = 1'];
    const params = [];

    if (q) {
      where.push('(r.name LIKE ? OR r.description LIKE ? OR r.address LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    if (category) {
      if (/^\d+$/.test(category)) {
        where.push('r.category_id = ?');
        params.push(parseInt(category, 10));
      } else {
        where.push('c.slug = ?');
        params.push(category);
      }
    }
    if (province) {
      where.push('r.province = ?');
      params.push(province);
    }
    if (freeship) {
      where.push('r.has_freeship = 1');
    }
    if (deal) {
      where.push('r.has_deal = 1');
    }

    const whereSql = where.join(' AND ');
    const countRow = await db.queryOne(
      `SELECT COUNT(*) AS total
       FROM restaurants r
       LEFT JOIN categories c ON r.category_id = c.id
       WHERE ${whereSql}`,
      params
    );

    const rows = await db.query(
      `SELECT r.*, c.name AS category_name, c.slug AS category_slug, c.icon AS category_icon
       FROM restaurants r
       LEFT JOIN categories c ON r.category_id = c.id
       WHERE ${whereSql}
       ORDER BY ${SORT_MAP[sortKey]}
       LIMIT ${limit} OFFSET ${offset}`,
      params
    );

    return res.json({
      success: true,
      data: rows,
      pagination: {
        page,
        limit,
        total: Number(countRow?.total || 0),
        totalPages: Math.ceil(Number(countRow?.total || 0) / limit),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/restaurants/:id
router.get('/restaurants/:id', optionalAuth, async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, message: 'ID nhà hàng không hợp lệ.' });
    }

    const restaurant = await db.queryOne(
      `SELECT r.*, c.name AS category_name, c.icon AS category_icon
       FROM restaurants r
       LEFT JOIN categories c ON r.category_id = c.id
       WHERE r.id = ? LIMIT 1`,
      [id]
    );
    if (!restaurant) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy nhà hàng.' });
    }

    const userId = req.user ? req.user.id : 0;

    const [menuCategories, menuItems, vouchers, reviews, favRow] = await Promise.all([
      db.query(
        'SELECT * FROM menu_categories WHERE restaurant_id = ? ORDER BY sort_order ASC, id ASC',
        [id]
      ),
      db.query(
        'SELECT * FROM menu_items WHERE restaurant_id = ? AND is_available = 1 ORDER BY is_best_seller DESC, sort_order ASC, id ASC',
        [id]
      ),
      db.query(
        `SELECT v.*,
                (SELECT COUNT(*) FROM user_vouchers uv WHERE uv.voucher_id = v.id AND uv.user_id = ?) AS is_saved
         FROM vouchers v
         WHERE (v.restaurant_id = ? OR v.restaurant_id IS NULL)
           AND (v.end_date IS NULL OR v.end_date >= CURDATE())
           AND v.is_active = 1
         ORDER BY v.restaurant_id DESC, v.id DESC`,
        [userId, id]
      ),
      db.query(
        `SELECT rv.id, rv.rating, rv.comment, rv.reply, rv.created_at, u.full_name, u.avatar
         FROM reviews rv
         JOIN users u ON rv.user_id = u.id
         WHERE rv.restaurant_id = ? AND COALESCE(rv.is_visible, 1) = 1
         ORDER BY rv.created_at DESC LIMIT 20`,
        [id]
      ),
      userId
        ? db.queryOne(
            'SELECT id FROM favorites WHERE user_id = ? AND restaurant_id = ? LIMIT 1',
            [userId, id]
          )
        : Promise.resolve(null),
    ]);

    return res.json({
      success: true,
      data: {
        ...restaurant,
        is_favorite: Boolean(favRow),
        menu_categories: menuCategories,
        menu_items: menuItems,
        vouchers,
        reviews,
      },
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/restaurants/:id/favorite
router.post('/restaurants/:id/favorite', requireAuth, async (req, res, next) => {
  try {
    const restaurantId = parseInt(req.params.id, 10);
    if (!Number.isInteger(restaurantId) || restaurantId <= 0) {
      return res.status(400).json({ success: false, message: 'ID nhà hàng không hợp lệ.' });
    }

    const exists = await db.queryOne('SELECT id FROM restaurants WHERE id = ? LIMIT 1', [
      restaurantId,
    ]);
    if (!exists) {
      return res.status(404).json({ success: false, message: 'Nhà hàng không tồn tại.' });
    }

    const existingFav = await db.queryOne(
      'SELECT id FROM favorites WHERE user_id = ? AND restaurant_id = ? LIMIT 1',
      [req.user.id, restaurantId]
    );

    if (existingFav) {
      await db.query('DELETE FROM favorites WHERE id = ?', [existingFav.id]);
      return res.json({ success: true, is_favorite: false, message: 'Đã bỏ yêu thích.' });
    }

    await db.query('INSERT INTO favorites (user_id, restaurant_id) VALUES (?, ?)', [
      req.user.id,
      restaurantId,
    ]);
    return res.json({ success: true, is_favorite: true, message: 'Đã thêm vào yêu thích!' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
