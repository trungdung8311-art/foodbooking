'use strict';

const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { z } = require('zod');

const db = require('../config/db');
const config = require('../config/env');
const {
  hashPassword,
  verifyPassword,
  sha256,
  generateSecureToken,
  timingSafeCompare,
} = require('../security/crypto');
const { validateRedirectUrl } = require('../security/sanitize');
const { revokeToken } = require('../security/tokenBlacklist');
const { createLoginRateLimiter, issueCsrfToken } = require('../middlewares/security');
const { requireAuth, extractAccessToken } = require('../middlewares/auth');
const { validate } = require('../middlewares/validate');

function createAuthRouter(options = {}) {
  const router = express.Router();
  const loginLimiter = createLoginRateLimiter(options.loginRateLimitMax);

  const strongPassword = z
    .string()
    .min(8, 'Mật khẩu phải có ít nhất 8 ký tự.')
    .max(128, 'Mật khẩu quá dài.')
    .regex(/[A-Za-z]/, 'Mật khẩu phải chứa ít nhất 1 chữ cái.')
    .regex(/[0-9]/, 'Mật khẩu phải chứa ít nhất 1 chữ số.');

  const registerSchema = z.object({
    full_name: z.string().trim().min(2, 'Họ tên tối thiểu 2 ký tự.').max(100),
    email: z.string().trim().email('Email không hợp lệ.').max(150).toLowerCase(),
    phone: z
      .string()
      .trim()
      .regex(/^(0|\+84)[0-9]{8,10}$/, 'Số điện thoại Việt Nam không hợp lệ.')
      .optional()
      .or(z.literal('')),
    password: strongPassword,
    address: z.string().trim().max(500).optional().default(''),
    province: z.string().trim().max(100).optional().default('TP. Hồ Chí Minh'),
  });

  const loginSchema = z.object({
    account: z.string().trim().min(3, 'Vui lòng nhập email hoặc số điện thoại.').max(150),
    password: z.string().min(1, 'Vui lòng nhập mật khẩu.').max(128),
    redirectUrl: z.string().trim().max(500).optional(),
  });

  const forgotPasswordSchema = z.object({
    email: z.string().trim().email('Email không hợp lệ.').toLowerCase(),
  });

  const resetPasswordSchema = z.object({
    email: z.string().trim().email('Email không hợp lệ.').toLowerCase(),
    token: z.string().trim().min(16, 'Token đặt lại mật khẩu không hợp lệ.'),
    new_password: strongPassword,
  });

  function signAccessToken(user) {
    return jwt.sign(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        name: user.full_name,
        jti: crypto.randomUUID(),
      },
      config.jwt.accessSecret,
      { algorithm: 'HS256', expiresIn: config.jwt.accessExpires }
    );
  }

  function setAuthCookie(res, accessToken) {
    res.cookie('access_token', accessToken, {
      httpOnly: true,
      secure: config.isProd,
      sameSite: 'lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    });
  }

  // OWASP #5: Issue Double Submit CSRF Token
  router.get('/csrf-token', issueCsrfToken);

  // POST /api/auth/register
  router.post('/register', validate(registerSchema), async (req, res, next) => {
    try {
      const { full_name, email, phone, password, address, province } = req.body;

      const existing = await db.queryOne('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
      if (existing) {
        return res.status(409).json({
          success: false,
          code: 'EMAIL_EXISTS',
          message: 'Email này đã được đăng ký.',
        });
      }

      const passwordHash = await hashPassword(password);
      const result = await db.query(
        `INSERT INTO users (full_name, email, phone, password_hash, address, province, role, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 'customer', 1)`,
        [full_name, email, phone || null, passwordHash, address || null, province || 'TP. Hồ Chí Minh']
      );

      const newUser = {
        id: result.insertId,
        full_name,
        email,
        phone: phone || null,
        address: address || null,
        province: province || 'TP. Hồ Chí Minh',
        role: 'customer',
        avatar: 'default_avatar.png',
      };

      const accessToken = signAccessToken(newUser);
      setAuthCookie(res, accessToken);

      return res.status(201).json({
        success: true,
        message: 'Đăng ký tài khoản thành công.',
        user: newUser,
        accessToken,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/auth/login (OWASP #3 Rate Limiting + Short-lived JWT + OWASP #10 Redirect Whitelist)
  router.post('/login', loginLimiter, validate(loginSchema), async (req, res, next) => {
    try {
      const { account, password, redirectUrl } = req.body;

      // OWASP #10: Validate post-login redirectUrl against whitelist
      let safeRedirect = '/';
      if (redirectUrl) {
        const check = validateRedirectUrl(redirectUrl);
        if (!check.valid) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_REDIRECT_URL',
            message: 'URL chuyển hướng sau đăng nhập không nằm trong danh sách cho phép.',
          });
        }
        safeRedirect = check.url;
      }

      const user = await db.queryOne(
        `SELECT id, full_name, email, phone, password_hash, avatar, address, province, role, is_active
         FROM users
         WHERE (email = ? OR phone = ?)
         LIMIT 1`,
        [account.toLowerCase(), account]
      );

      if (!user || !user.is_active) {
        return res.status(401).json({
          success: false,
          code: 'INVALID_CREDENTIALS',
          message: 'Email/SĐT hoặc mật khẩu không đúng.',
        });
      }

      const validPassword = await verifyPassword(password, user.password_hash);
      if (!validPassword) {
        return res.status(401).json({
          success: false,
          code: 'INVALID_CREDENTIALS',
          message: 'Email/SĐT hoặc mật khẩu không đúng.',
        });
      }

      const accessToken = signAccessToken(user);
      setAuthCookie(res, accessToken);

      return res.json({
        success: true,
        message: 'Đăng nhập thành công.',
        user: {
          id: user.id,
          full_name: user.full_name,
          email: user.email,
          phone: user.phone,
          address: user.address,
          province: user.province,
          role: user.role,
          avatar: user.avatar,
        },
        accessToken,
        redirectUrl: safeRedirect,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/auth/logout (OWASP #3: Token Blacklist / Revocation)
  router.post('/logout', async (req, res, next) => {
    try {
      const rawToken = extractAccessToken(req);
      if (rawToken) {
        let exp = null;
        try {
          const decoded = jwt.decode(rawToken);
          exp = decoded?.exp || null;
        } catch {
          exp = null;
        }
        await revokeToken(rawToken, exp);
      }

      res.clearCookie('access_token', { path: '/' });
      return res.json({
        success: true,
        message: 'Đăng xuất thành công và đã thu hồi Access Token.',
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/auth/me
  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const user = await db.queryOne(
        `SELECT id, full_name, email, phone, avatar, address, province, role, created_at
         FROM users WHERE id = ? LIMIT 1`,
        [req.user.id]
      );
      if (!user) {
        return res.status(404).json({ success: false, message: 'Không tìm thấy người dùng.' });
      }
      return res.json({ success: true, user });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/auth/forgot-password
  router.post('/forgot-password', validate(forgotPasswordSchema), async (req, res, next) => {
    try {
      const { email } = req.body;
      const user = await db.queryOne('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);

      let devToken;
      if (user) {
        const rawToken = generateSecureToken(24);
        const hashedToken = sha256(rawToken);
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        await db.query(
          'UPDATE users SET reset_token = ?, reset_token_expires = ? WHERE id = ?',
          [hashedToken, expiresAt, user.id]
        );
        if (!config.isProd) devToken = rawToken;
      }

      return res.json({
        success: true,
        message: 'Nếu email tồn tại, mã đặt lại mật khẩu đã được tạo (hiệu lực 15 phút).',
        ...(devToken ? { dev_reset_token: devToken } : {}),
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/auth/reset-password (uses timingSafeCompare for reset token hash)
  router.post('/reset-password', validate(resetPasswordSchema), async (req, res, next) => {
    try {
      const { email, token, new_password } = req.body;
      const user = await db.queryOne(
        `SELECT id, reset_token FROM users
         WHERE email = ? AND reset_token IS NOT NULL AND reset_token_expires > NOW()
         LIMIT 1`,
        [email]
      );

      if (!user || !timingSafeCompare(sha256(token), String(user.reset_token))) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_RESET_TOKEN',
          message: 'Token đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
        });
      }

      const newHash = await hashPassword(new_password);
      await db.query(
        'UPDATE users SET password_hash = ?, reset_token = NULL, reset_token_expires = NULL WHERE id = ?',
        [newHash, user.id]
      );

      return res.json({
        success: true,
        message: 'Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.',
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = createAuthRouter;
