'use strict';

const config = require('../config/env');

class AppError extends Error {
  constructor(statusCode, message, code = 'APP_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = true;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: 'NOT_FOUND',
    message: `Endpoint không tồn tại: ${req.method} ${req.originalUrl}`,
  });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, _req, res, _next) {
  if (err && err.message === 'Origin not allowed by CORS policy') {
    return res.status(403).json({
      success: false,
      code: 'CORS_FORBIDDEN',
      message: 'Origin không được phép truy cập API.',
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_JSON',
      message: 'JSON payload không hợp lệ.',
    });
  }

  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({
      success: false,
      code: 'FILE_TOO_LARGE',
      message: 'Kích thước file vượt quá giới hạn 5MB.',
    });
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      message: err.message,
    });
  }

  // Never leak raw SQL or internal stack traces in API responses
  if (config.nodeEnv !== 'test') {
    console.error('[ServerError]', err);
  }
  return res.status(500).json({
    success: false,
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Lỗi hệ thống nội bộ. Vui lòng thử lại sau.',
  });
}

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
