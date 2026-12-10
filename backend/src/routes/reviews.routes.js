'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../config/db');
const { requireAuth } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');
const { sanitizeXssString } = require('../security/sanitize');

const router = express.Router();

const createReviewSchema = z.object({
  restaurant_id: z.coerce.number().int().positive(),
  order_id: z.coerce.number().int().positive().optional().nullable(),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional().default(''),
});

// POST /api/reviews
router.post('/', requireAuth, validate(createReviewSchema), async (req, res, next) => {
  try {
    const { restaurant_id, rating, comment } = req.body;
    let orderId = req.body.order_id || null;
    const userId = req.user.id;
    const cleanComment = sanitizeXssString(comment || '');

    if (orderId) {
      const validOrder = await db.queryOne(
        `SELECT id FROM orders
         WHERE id = ? AND user_id = ? AND restaurant_id = ? AND status = 'completed' LIMIT 1`,
        [orderId, userId, restaurant_id]
      );
      if (!validOrder) {
        return res.status(400).json({
          success: false,
          message: 'Đơn hàng không hợp lệ hoặc chưa hoàn thành.',
        });
      }
      const already = await db.queryOne('SELECT id FROM reviews WHERE order_id = ? LIMIT 1', [
        orderId,
      ]);
      if (already) {
        return res.status(409).json({
          success: false,
          message: 'Bạn đã đánh giá đơn hàng này rồi.',
        });
      }
    } else {
      const unreviewed = await db.queryOne(
        `SELECT o.id FROM orders o
         LEFT JOIN reviews r ON r.order_id = o.id
         WHERE o.user_id = ? AND o.restaurant_id = ? AND o.status = 'completed' AND r.id IS NULL
         LIMIT 1`,
        [userId, restaurant_id]
      );
      if (!unreviewed) {
        return res.status(400).json({
          success: false,
          message: 'Bạn cần có đơn hàng đã hoàn thành (chưa đánh giá) tại quán này.',
        });
      }
      orderId = unreviewed.id;
    }

    await db.query(
      `INSERT INTO reviews (user_id, restaurant_id, order_id, rating, comment, is_visible)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [userId, restaurant_id, orderId, rating, cleanComment]
    );

    const avgData = await db.queryOne(
      `SELECT AVG(rating) AS avg_rating, COUNT(*) AS total
       FROM reviews WHERE restaurant_id = ? AND COALESCE(is_visible, 1) = 1`,
      [restaurant_id]
    );

    const newRating = Math.round(Number(avgData?.avg_rating || rating) * 10) / 10;
    const totalReviews = Number(avgData?.total || 1);

    await db.query('UPDATE restaurants SET rating = ?, total_reviews = ? WHERE id = ?', [
      newRating,
      totalReviews,
      restaurant_id,
    ]);

    return res.status(201).json({
      success: true,
      message: 'Cảm ơn bạn đã đánh giá!',
      new_rating: newRating,
      total_reviews: totalReviews,
      review: {
        user_name: req.user.full_name,
        rating,
        comment: cleanComment,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
