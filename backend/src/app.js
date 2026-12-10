'use strict';

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');

const config = require('./config/env');
const db = require('./config/db');
const { validateRedirectUrl } = require('./security/sanitize');
const {
  restrictSensitiveUrls,
  helmetMiddleware,
  enforceHttpsRedirect,
  enforceTlsAndNoCache,
  corsMiddleware,
  injectionGuard,
  xssSanitizer,
  csrfProtection,
} = require('./middlewares/security');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');

const createAuthRouter = require('./routes/auth.routes');
const restaurantsRoutes = require('./routes/restaurants.routes');
const userRoutes = require('./routes/user.routes');
const vouchersRoutes = require('./routes/vouchers.routes');
const ordersRoutes = require('./routes/orders.routes');
const paymentRoutes = require('./routes/payment.routes');
const reviewsRoutes = require('./routes/reviews.routes');
const merchantRoutes = require('./routes/merchant.routes');
const adminRoutes = require('./routes/admin.routes');
const uploadRoutes = require('./routes/upload.routes');

function createApp(options = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // OWASP #8: Block unauthorized access to system files (.env, .git, config, etc.)
  app.use(restrictSensitiveUrls);

  // OWASP #9: Enforce HTTPS in Production behind Render / Cloudflare proxy
  app.use(enforceHttpsRedirect);

  // OWASP #6 & #9: Helmet (CSP, nosniff, X-Frame-Options: SAMEORIGIN, hide X-Powered-By, HSTS)
  app.use(helmetMiddleware);
  app.use(enforceTlsAndNoCache);
  app.use(corsMiddleware);

  // Body & Cookie Parsers
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  // OWASP #1: Injection Guard (blocks NoSQL $ne/$gt/$where & SQLi patterns)
  app.use(injectionGuard);

  // OWASP #2: Backend XSS Sanitization before DB storage
  app.use(xssSanitizer);

  // OWASP #5: Double Submit CSRF Token + Origin/Referer validation for POST/PUT/PATCH/DELETE
  app.use(csrfProtection);

  // OWASP #2 (Frontend): Serve DOMPurify locally at /vendor/purify.min.js
  const domPurifyPath = require.resolve('dompurify/dist/purify.min.js');
  app.get('/vendor/purify.min.js', (_req, res) => {
    res.sendFile(domPurifyPath);
  });

  // Static uploads
  app.use(
    '/uploads',
    express.static(config.uploadDir, {
      dotfiles: 'deny',
      index: false,
    })
  );

  // Static Frontend Web App (Cicafood UI at http://localhost:3000/)
  const publicDir = path.resolve(__dirname, '../public');
  app.use(express.static(publicDir, { dotfiles: 'deny' }));

  // Health Check
  app.get('/api/health', async (_req, res) => {
    try {
      const dbOk = await db.ping();
      return res.json({
        success: true,
        service: 'cicafood-nodejs-backend',
        status: 'ok',
        database: dbOk ? 'connected' : 'degraded',
        timestamp: new Date().toISOString(),
      });
    } catch {
      return res.status(503).json({
        success: false,
        service: 'cicafood-nodejs-backend',
        status: 'degraded',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  // OWASP #10: Whitelisted Redirect Endpoint (blocks open redirect to untrusted domains)
  app.get('/api/redirect', (req, res) => {
    const target = String(req.query.url || '');
    const check = validateRedirectUrl(target);
    if (!check.valid) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_REDIRECT_URL',
        message: 'Chặn chuyển hướng tới URL không nằm trong danh sách cho phép.',
      });
    }
    return res.redirect(302, check.url);
  });

  // API Routes
  app.use('/api/auth', createAuthRouter({ loginRateLimitMax: options.loginRateLimitMax }));
  app.use('/api', restaurantsRoutes); // /api/provinces, /api/categories, /api/restaurants/*
  app.use('/api/user', userRoutes);
  app.use('/api/vouchers', vouchersRoutes);
  app.use('/api/orders', ordersRoutes);
  app.use('/api/payment', paymentRoutes);
  app.use('/api/reviews', reviewsRoutes);
  app.use('/api/merchant', merchantRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/upload', uploadRoutes);

  // SPA Fallback: non-API GET routes return index.html so F5 refresh never 404s on Render
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
      return next();
    }
    return res.sendFile(path.join(publicDir, 'index.html'));
  });

  // 404 & Error Handler
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
