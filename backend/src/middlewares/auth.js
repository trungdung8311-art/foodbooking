'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { isTokenRevoked } = require('../security/tokenBlacklist');

function extractAccessToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies.access_token) {
    return req.cookies.access_token;
  }
  return null;
}

// OWASP #3: Verify short-lived JWT & check Token Blacklist (Revocation)
async function requireAuth(req, res, next) {
  const token = extractAccessToken(req);
  if (!token) {
    return res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Vui lòng đăng nhập để thực hiện thao tác này.',
    });
  }

  try {
    if (await isTokenRevoked(token)) {
      return res.status(401).json({
        success: false,
        code: 'TOKEN_REVOKED',
        message: 'Phiên đăng nhập đã bị thu hồi (đã đăng xuất). Vui lòng đăng nhập lại.',
      });
    }

    const payload = jwt.verify(token, config.jwt.accessSecret, {
      algorithms: ['HS256'],
    });
    req.token = token;
    req.tokenPayload = payload;
    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role,
      full_name: payload.name,
    };
    return next();
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
    return res.status(401).json({
      success: false,
      code,
      message:
        code === 'TOKEN_EXPIRED'
          ? 'Access Token đã hết hạn. Vui lòng đăng nhập lại.'
          : 'Access Token không hợp lệ.',
    });
  }
}

async function optionalAuth(req, _res, next) {
  const token = extractAccessToken(req);
  if (token) {
    try {
      if (!(await isTokenRevoked(token))) {
        const payload = jwt.verify(token, config.jwt.accessSecret, {
          algorithms: ['HS256'],
        });
        req.token = token;
        req.user = {
          id: payload.sub,
          email: payload.email,
          role: payload.role,
          full_name: payload.name,
        };
      }
    } catch {
      req.user = null;
    }
  } else {
    req.user = null;
  }
  return next();
}

// OWASP #8: Strict Role-Based Access Control (/api/admin, /api/merchant)
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        code: 'UNAUTHORIZED',
        message: 'Vui lòng đăng nhập.',
      });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN',
        message: 'Bạn không có quyền truy cập chức năng này.',
      });
    }
    return next();
  };
}

module.exports = {
  extractAccessToken,
  requireAuth,
  optionalAuth,
  requireRole,
};
