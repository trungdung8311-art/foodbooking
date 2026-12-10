'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config/env');

// ============================================================
// OWASP #7: Cryptographic Storage (AES-256-GCM + timingSafeEqual)
// ============================================================
function getAesKeyBuffer() {
  const hex = config.security.aesMasterKey;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  return crypto.createHash('sha256').update(hex, 'utf8').digest();
}

function encryptAES256GCM(plaintext) {
  if (plaintext === null || plaintext === undefined || plaintext === '') return null;
  const iv = crypto.randomBytes(12); // 96-bit IV (NIST SP 800-38D)
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKeyBuffer(), iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plaintext), 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptAES256GCM(payload) {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid AES-256-GCM ciphertext format');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const encrypted = Buffer.from(dataB64, 'base64');

  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Invalid IV or authentication tag length');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKeyBuffer(), iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString('utf8');
}

function maskSensitiveValue(value, visibleTail = 4) {
  if (!value) return null;
  const str = String(value);
  if (str.length <= visibleTail) return '*'.repeat(str.length);
  return '*'.repeat(str.length - visibleTail) + str.slice(-visibleTail);
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

function hmacSha512(value, secret) {
  return crypto.createHmac('sha512', secret).update(String(value), 'utf8').digest('hex');
}

/**
 * Constant-time comparison using crypto.timingSafeEqual (OWASP #7 Anti-Timing Attack)
 */
function timingSafeCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateSecureToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

// Password hashing (bcrypt, 100% compatible with legacy PHP $2y$10$ hashes)
async function hashPassword(password) {
  const salt = await bcrypt.genSalt(config.security.bcryptRounds);
  return bcrypt.hash(password, salt);
}

async function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const normalizedHash = storedHash.startsWith('$2y$')
    ? '$2a$' + storedHash.slice(4)
    : storedHash;
  return bcrypt.compare(password, normalizedHash);
}

module.exports = {
  encryptAES256GCM,
  decryptAES256GCM,
  maskSensitiveValue,
  sha256,
  hmacSha512,
  timingSafeCompare,
  generateSecureToken,
  hashPassword,
  verifyPassword,
};
