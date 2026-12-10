'use strict';

const config = require('../config/env');
const { hmacSha512, timingSafeCompare } = require('../security/crypto');

function formatVnDate(date = new Date()) {
  // Convert to UTC+7 (Asia/Ho_Chi_Minh)
  const vnTime = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    vnTime.getUTCFullYear() +
    pad(vnTime.getUTCMonth() + 1) +
    pad(vnTime.getUTCDate()) +
    pad(vnTime.getUTCHours()) +
    pad(vnTime.getUTCMinutes()) +
    pad(vnTime.getUTCSeconds())
  );
}

/**
 * Normalize client IP to strict IPv4 required by VNPay v2.1.0 Sandbox.
 */
function normalizeIpv4(ipAddr) {
  if (!ipAddr || typeof ipAddr !== 'string') return '127.0.0.1';
  const cleaned = ipAddr.replace(/^::ffff:/i, '').trim();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(cleaned)) {
    return cleaned;
  }
  return '127.0.0.1';
}

/**
 * PHP urlencode compatible encoding (spaces become '+') required by VNPay v2.1.0 HMAC-SHA512 spec.
 */
function vnpEncode(str) {
  return encodeURIComponent(String(str)).replace(/%20/g, '+');
}

function sortAndBuildQuery(params) {
  const keys = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort();
  return keys.map((k) => `${vnpEncode(k)}=${vnpEncode(params[k])}`).join('&');
}

function createVNPayPaymentUrl({ orderId, amount, orderInfo, ipAddr = '127.0.0.1' }) {
  const now = new Date();
  const expire = new Date(now.getTime() + 15 * 60 * 1000);
  const txnRef = `${orderId}_${Math.floor(now.getTime() / 1000)}`;

  const tmnCode = String(config.vnpay.tmnCode || '6Z96T36Q').trim();
  const hashSecret = String(config.vnpay.hashSecret || 'WMIS8RI6B2OGOKLQ746LSRZZZQL2QHZW').trim();
  const vnpUrl = String(
    config.vnpay.url || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'
  ).trim();

  // VNPay requires ASCII order info without Vietnamese accents or special chars
  const safeOrderInfo = String(orderInfo || `Thanh toan don hang ${orderId}`)
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9\s\-_]/g, '')
    .trim();

  const vnpParams = {
    vnp_Version: '2.1.0',
    vnp_TmnCode: tmnCode,
    vnp_Amount: Math.round(Number(amount)) * 100,
    vnp_Command: 'pay',
    vnp_CreateDate: formatVnDate(now),
    vnp_CurrCode: 'VND',
    vnp_IpAddr: normalizeIpv4(ipAddr),
    vnp_Locale: 'vn',
    vnp_OrderInfo: safeOrderInfo,
    vnp_OrderType: 'other',
    vnp_ReturnUrl: config.vnpay.returnUrl,
    vnp_TxnRef: txnRef,
    vnp_ExpireDate: formatVnDate(expire),
  };

  const signData = sortAndBuildQuery(vnpParams);
  const secureHash = hmacSha512(signData, hashSecret);

  return {
    txnRef,
    paymentUrl: `${vnpUrl}?${signData}&vnp_SecureHash=${secureHash}`,
    params: vnpParams,
  };
}

function validateVNPaySignature(queryParams) {
  const receivedHash = queryParams?.vnp_SecureHash;
  if (!receivedHash || typeof receivedHash !== 'string') {
    return false;
  }

  const hashSecret = String(config.vnpay.hashSecret || 'WMIS8RI6B2OGOKLQ746LSRZZZQL2QHZW').trim();
  const filtered = {};
  for (const [k, v] of Object.entries(queryParams)) {
    if (k.startsWith('vnp_') && k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType') {
      filtered[k] = v;
    }
  }

  const signData = sortAndBuildQuery(filtered);
  const expectedHash = hmacSha512(signData, hashSecret);
  return timingSafeCompare(expectedHash.toLowerCase(), receivedHash.toLowerCase());
}

const VNPAY_MESSAGES = {
  '00': 'Giao dịch thành công',
  '07': 'Trừ tiền thành công. Giao dịch bị nghi ngờ.',
  '09': 'Thẻ/Tài khoản chưa đăng ký InternetBanking.',
  '10': 'Xác thực thông tin thẻ/tài khoản quá 3 lần.',
  '11': 'Đã hết hạn chờ thanh toán.',
  '12': 'Thẻ/Tài khoản bị khóa.',
  '13': 'Sai mật khẩu xác thực giao dịch (OTP).',
  '24': 'Khách hàng hủy giao dịch.',
  '51': 'Tài khoản không đủ số dư.',
  '65': 'Tài khoản vượt quá hạn mức giao dịch trong ngày.',
  '75': 'Ngân hàng thanh toán đang bảo trì.',
  '79': 'Nhập sai mật khẩu thanh toán quá số lần quy định.',
  '99': 'Lỗi không xác định.',
};

function getVNPayResponseMessage(code) {
  return VNPAY_MESSAGES[String(code)] || 'Lỗi không xác định.';
}

module.exports = {
  normalizeIpv4,
  createVNPayPaymentUrl,
  validateVNPaySignature,
  getVNPayResponseMessage,
};
