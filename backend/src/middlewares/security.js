'use strict';

const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const config = require('../config/env');
const {
  containsNoSqlInjection,
  containsSqlInjection,
  sanitizeXssObject,
} = require('../security/sanitize');
const { generateSecureToken, timingSafeCompare } = require('../security/crypto');

function getClientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || '127.0.0.1';
}

// ============================================================
// OWASP #8: Restrict URL Access (Block .env, .git, config, etc.)
// ============================================================
const SENSITIVE_URL_PATTERNS = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)\.htaccess$/i,
  /(^|\/)\.htpasswd$/i,
  /^\/config(\/|$)/i,
  /^\/src(\/|$)/i,
  /^\/database(\/|$)/i,
  /^\/node_modules(\/|$)/i,
  /(^|\/)package(-lock)?\.json$/i,
  /\.(sql|bak|old|log|ini|conf|php)$/i,
  /\.\.[/\\]/,
];

function restrictSensitiveUrls(req, res, next) {
  let decodedPath = req.path || req.originalUrl || '';
  try {
    decodedPath = decodeURIComponent(decodedPath);
  } catch {
    return res.status(400).json({
      success: false,
      code: 'MALFORMED_URL',
      message: 'Đường dẫn không hợp lệ.',
    });
  }

  // Allow API paths unless they contain traversal or dotfile segments
  const isBlocked = SENSITIVE_URL_PATTERNS.some((re) => re.test(decodedPath));
  if (isBlocked) {
    return res.status(403).json({
      success: false,
      code: 'ACCESS_DENIED',
      message: 'Truy cập vào tệp hoặc thư mục hệ thống bị từ chối.',
    });
  }
  return next();
}

// ============================================================
// OWASP #6 (Security Misconfiguration) & OWASP #9 (HSTS)
// ============================================================
const helmetMiddleware = helmet({
  hidePoweredBy: true,
  noSniff: true,
  frameguard: { action: 'sameorigin' }, // X-Frame-Options: SAMEORIGIN
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true,
  },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.tailwindcss.com', 'https://cdnjs.cloudflare.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://images.unsplash.com', 'https:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'self'"],
      objectSrc: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
});

// ============================================================
// OWASP #9: Force HTTPS redirect in Production (Render / Cloudflare)
// ============================================================
function enforceHttpsRedirect(req, res, next) {
  const forceHttps = config.isProd || process.env.FORCE_HTTPS === 'true';
  if (!forceHttps) return next();

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === 'http') {
    const host = req.headers.host;
    if (host) {
      return res.redirect(301, `https://${host}${req.originalUrl}`);
    }
  }
  return next();
}

// ============================================================
// OWASP #9: Ensure HSTS header & disable sensitive API caching
// ============================================================
function enforceTlsAndNoCache(req, res, next) {
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
}

const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin || config.corsOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error('Origin not allowed by CORS policy'));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
});

// ============================================================
// OWASP #1: Injection Sanitization Guard (NoSQL & SQLi)
// ============================================================
function injectionGuard(req, res, next) {
  const targets = [req.body, req.query, req.params];
  for (const target of targets) {
    if (containsNoSqlInjection(target)) {
      return res.status(400).json({
        success: false,
        code: 'NOSQL_INJECTION_BLOCKED',
        message: 'Phát hiện toán tử NoSQL Injection không hợp lệ trong dữ liệu đầu vào.',
      });
    }
    if (containsSqlInjection(target)) {
      return res.status(400).json({
        success: false,
        code: 'SQL_INJECTION_BLOCKED',
        message: 'Phát hiện mẫu SQL Injection không hợp lệ trong dữ liệu đầu vào.',
      });
    }
  }
  return next();
}

// ============================================================
// OWASP #2: XSS Sanitization Middleware (Backend before DB)
// ============================================================
function xssSanitizer(req, _res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeXssObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeXssObject(req.query);
  }
  next();
}

// ============================================================
// OWASP #3: Brute-Force Rate Limiting on Login Route
// ============================================================
function createLoginRateLimiter(maxOverride) {
  return rateLimit({
    windowMs: config.security.loginRateLimitWindowMs,
    max: maxOverride ?? config.security.loginRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      code: 'LOGIN_RATE_LIMITED',
      message: 'Quá nhiều lần thử đăng nhập. Vui lòng thử lại sau 15 phút.',
    },
  });
}

// ============================================================
// OWASP #5: CSRF Double Submit Cookie + Origin/Referer Check
// ============================================================
function issueCsrfToken(_req, res) {
  const token = generateSecureToken(32);
  res.cookie('csrf_token', token, {
    httpOnly: false, // Readable by frontend JS to send via X-CSRF-Token header
    secure: config.isProd,
    sameSite: 'strict',
    maxAge: 2 * 60 * 60 * 1000,
    path: '/',
  });
  return res.json({ success: true, csrfToken: token });
}

function isOriginAllowed(rawHeader, req) {
  try {
    const parsed = new URL(rawHeader);
    const hostOrigin = `${req.protocol}://${req.get('host')}`;
    if (parsed.origin === hostOrigin) return true;
    return config.corsOrigins.some((allowed) => {
      try {
        return new URL(allowed).origin === parsed.origin;
      } catch {
        return allowed === parsed.origin;
      }
    });
  } catch {
    return false;
  }
}

function csrfProtection(req, res, next) {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(req.method)) return next();

  // 1. Validate Origin / Referer headers when provided
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  if (origin && !isOriginAllowed(origin, req)) {
    return res.status(403).json({
      success: false,
      code: 'CSRF_ORIGIN_INVALID',
      message: 'Origin không hợp lệ (chặn CSRF).',
    });
  }
  if (!origin && referer && !isOriginAllowed(referer, req)) {
    return res.status(403).json({
      success: false,
      code: 'CSRF_REFERER_INVALID',
      message: 'Referer không hợp lệ (chặn CSRF).',
    });
  }

  // 2. Double Submit CSRF Token check (Cookie csrf_token === Header X-CSRF-Token via timingSafeEqual)
  const cookieToken = req.cookies?.csrf_token;
  const headerToken = req.headers['x-csrf-token'];
  if (
    !cookieToken ||
    !headerToken ||
    !timingSafeCompare(String(cookieToken), String(headerToken))
  ) {
    return res.status(403).json({
      success: false,
      code: 'CSRF_TOKEN_INVALID',
      message: 'CSRF token không hợp lệ hoặc bị thiếu (Double Submit CSRF).',
    });
  }

  return next();
}

module.exports = {
  getClientIp,
  restrictSensitiveUrls,
  helmetMiddleware,
  enforceHttpsRedirect,
  enforceTlsAndNoCache,
  corsMiddleware,
  injectionGuard,
  xssSanitizer,
  createLoginRateLimiter,
  issueCsrfToken,
  csrfProtection,
};
