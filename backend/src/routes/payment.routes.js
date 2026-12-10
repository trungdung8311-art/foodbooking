'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../config/db');
const { requireAuth } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');
const { getClientIp } = require('../middlewares/security');
const { validateRedirectUrl } = require('../security/sanitize');
const {
  createVNPayPaymentUrl,
  validateVNPaySignature,
  getVNPayResponseMessage,
} = require('../services/vnpayService');

const router = express.Router();

const createVnpaySchema = z.object({
  order_id: z.coerce.number().int().positive(),
});

// POST /api/payment/vnpay/create
router.post(
  '/vnpay/create',
  requireAuth,
  validate(createVnpaySchema),
  async (req, res, next) => {
    try {
      const { order_id } = req.body;
      const order = await db.queryOne(
        'SELECT id, order_code, user_id, total_amount, payment_status FROM orders WHERE id = ? LIMIT 1',
        [order_id]
      );

      if (!order) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
      }
      if (order.user_id !== req.user.id && req.user.role !== 'admin') {
        return res.status(403).json({
          success: false,
          code: 'FORBIDDEN_IDOR',
          message: 'Bạn không có quyền thanh toán đơn hàng này.',
        });
      }
      if (order.payment_status === 'paid') {
        return res.status(400).json({ success: false, message: 'Đơn hàng đã được thanh toán.' });
      }

      const ipAddr = getClientIp(req);
      const { txnRef, paymentUrl, params } = createVNPayPaymentUrl({
        orderId: order.id,
        amount: order.total_amount,
        orderInfo: `Thanh toan don hang ${order.order_code}`,
        ipAddr,
      });

      await db.query(
        `INSERT INTO payment_logs (order_id, payment_method, amount, status, transaction_id, request_data)
         VALUES (?, 'vnpay', ?, 'pending', ?, ?)`,
        [order.id, order.total_amount, txnRef, JSON.stringify(params)]
      );

      return res.json({
        success: true,
        paymentUrl,
        txnRef,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// GET /api/payment/vnpay/return (OWASP #7 timingSafeEqual + OWASP #10 Redirect Whitelist)
router.get('/vnpay/return', async (req, res, next) => {
  try {
    const query = req.query || {};

    // OWASP #10: Validate optional post-payment redirect URL against whitelist
    if (query.redirect) {
      const check = validateRedirectUrl(String(query.redirect));
      if (!check.valid) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REDIRECT_URL',
          message: 'URL chuyển hướng sau thanh toán không nằm trong danh sách cho phép.',
        });
      }
    }

    const isValidSig = validateVNPaySignature(query);
    if (!isValidSig) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_SIGNATURE',
        message: 'Chữ ký thanh toán VNPay không hợp lệ.',
      });
    }

    const txnRef = String(query.vnp_TxnRef || '');
    const orderId = parseInt(txnRef.split('_')[0], 10);
    const responseCode = String(query.vnp_ResponseCode || '99');
    const vnpAmount = Math.round(Number(query.vnp_Amount || 0) / 100);
    const vnpTransNo = String(query.vnp_TransactionNo || '');

    const order = await db.queryOne(
      'SELECT id, order_code, total_amount, payment_status FROM orders WHERE id = ? LIMIT 1',
      [orderId]
    );
    if (!order) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy đơn hàng.' });
    }

    if (vnpAmount !== Number(order.total_amount)) {
      return res.status(400).json({
        success: false,
        code: 'AMOUNT_MISMATCH',
        message: 'Số tiền thanh toán không khớp với giá trị đơn hàng.',
      });
    }

    const isSuccess = responseCode === '00';
    const message = getVNPayResponseMessage(responseCode);

    if (isSuccess && order.payment_status !== 'paid') {
      await db.query(
        `UPDATE orders
         SET payment_status = 'paid', payment_transaction_id = ?, payment_date = NOW(),
             status = IF(status = 'pending', 'confirmed', status)
         WHERE id = ?`,
        [vnpTransNo || txnRef, order.id]
      );
    } else if (!isSuccess && order.payment_status === 'pending') {
      await db.query("UPDATE orders SET payment_status = 'failed' WHERE id = ?", [order.id]);
    }

    await db.query(
      `INSERT INTO payment_logs
         (order_id, payment_method, amount, status, transaction_id, response_code, response_data, error_message)
       VALUES (?, 'vnpay', ?, ?, ?, ?, ?, ?)`,
      [
        order.id,
        vnpAmount,
        isSuccess ? 'success' : 'failed',
        vnpTransNo || txnRef,
        responseCode,
        JSON.stringify(query),
        isSuccess ? null : message,
      ]
    );

    if (query.redirect) {
      const safe = validateRedirectUrl(String(query.redirect));
      return res.redirect(302, safe.url);
    }

    // If browser is redirected directly back from VNPay Sandbox UI, redirect cleanly to Web App
    const acceptsHtml =
      typeof req.headers.accept === 'string' &&
      req.headers.accept.includes('text/html') &&
      query.format !== 'json';
    if (acceptsHtml) {
      const statusParam = isSuccess ? 'success' : 'failed';
      return res.redirect(
        302,
        `/?vnpay_status=${statusParam}&order_code=${encodeURIComponent(order.order_code)}&code=${encodeURIComponent(responseCode)}`
      );
    }

    return res.json({
      success: isSuccess,
      order_id: order.id,
      order_code: order.order_code,
      response_code: responseCode,
      message,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
