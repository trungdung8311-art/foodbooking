'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

function parseList(val, fallback) {
  return (val || fallback)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProd = nodeEnv === 'production';
const port = parseInt(process.env.PORT || '3000', 10);
const appUrl = (
  process.env.APP_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  `http://localhost:${port}`
).replace(/\/+$/, '');

const defaultOrigins = [
  'http://localhost',
  'http://localhost:3000',
  'https://localhost:3443',
  'http://127.0.0.1:3000',
  'https://cica.onrender.com',
  'https://cicaicom.online',
  'https://www.cicaicom.online',
  appUrl,
];

const configuredOrigins = parseList(
  process.env.ORIGIN || process.env.CORS_ORIGIN,
  defaultOrigins.join(',')
);

const corsOrigins = [...new Set([...configuredOrigins, appUrl])];

const allowedRedirectOrigins = [
  ...new Set([
    ...parseList(
      process.env.ALLOWED_REDIRECT_ORIGINS,
      'http://localhost:3000,https://localhost:3443,http://127.0.0.1:3000,https://cica.onrender.com,https://cicaicom.online,https://www.cicaicom.online,https://sandbox.vnpayment.vn'
    ),
    ...corsOrigins,
    'https://sandbox.vnpayment.vn',
  ]),
];

const config = {
  nodeEnv,
  isProd,
  port,
  appUrl,
  corsOrigins,
  allowedRedirectOrigins,

  db: {
    url: process.env.DATABASE_URL || '',
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    database: process.env.DB_NAME || 'cicafood',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS ?? '',
    ssl: process.env.DB_SSL === 'true' || process.env.DB_SSL === '1',
    sslRejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true',
  },

  jwt: {
    accessSecret:
      process.env.JWT_ACCESS_SECRET ||
      process.env.JWT_SECRET ||
      'cicafood_jwt_access_secret_2026_min_32_chars!!',
    accessExpires: process.env.JWT_ACCESS_EXPIRES || '15m',
  },

  security: {
    aesMasterKey:
      process.env.AES_MASTER_KEY ||
      process.env.ENCRYPTION_KEY ||
      '9c4e7f2a8b1d603e5f7c2a9d4e8b10367a2f5c8e1b4d9063f2a7c4e8b1d5903a',
    bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS || '10', 10),
    loginRateLimitMax: parseInt(process.env.LOGIN_RATE_LIMIT_MAX || '5', 10),
    loginRateLimitWindowMs: parseInt(
      process.env.LOGIN_RATE_LIMIT_WINDOW_MS || String(15 * 60 * 1000),
      10
    ),
  },

  business: {
    serviceFeePercent: parseInt(process.env.SERVICE_FEE_PERCENT || '2', 10),
  },

  vnpay: {
    tmnCode: process.env.VNPAY_TMN_CODE || '6Z96T36Q',
    hashSecret: process.env.VNPAY_HASH_SECRET || 'WMIS8RI6B2OGOKLQ746LSRZZZQL2QHZW',
    url: process.env.VNPAY_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html',
    returnUrl: process.env.VNPAY_RETURN_URL || `${appUrl}/api/payment/vnpay/return`,
  },

  uploadDir: path.resolve(__dirname, '../../../public/uploads'),
};

module.exports = config;
