'use strict';

const db = require('../config/db');
const { sha256 } = require('./crypto');

// Fast in-memory cache backed by MySQL `revoked_tokens` table (OWASP #3)
const revokedCache = new Map(); // tokenHash -> expiresAtMs

function pruneExpired() {
  const now = Date.now();
  for (const [hash, expMs] of revokedCache.entries()) {
    if (expMs <= now) revokedCache.delete(hash);
  }
}

async function revokeToken(rawToken, expUnixSeconds) {
  if (!rawToken) return;
  const tokenHash = sha256(rawToken);
  const expiresAtMs = expUnixSeconds ? expUnixSeconds * 1000 : Date.now() + 15 * 60 * 1000;
  revokedCache.set(tokenHash, expiresAtMs);
  pruneExpired();

  try {
    await db.query(
      `INSERT IGNORE INTO revoked_tokens (token_hash, expires_at) VALUES (?, ?)`,
      [tokenHash, new Date(expiresAtMs)]
    );
  } catch {
    // In-memory blacklist still protects active process if DB table unavailable
  }
}

async function isTokenRevoked(rawToken) {
  if (!rawToken) return false;
  const tokenHash = sha256(rawToken);
  const cachedExp = revokedCache.get(tokenHash);
  if (cachedExp && cachedExp > Date.now()) {
    return true;
  }

  try {
    const row = await db.queryOne(
      'SELECT id FROM revoked_tokens WHERE token_hash = ? AND expires_at > NOW() LIMIT 1',
      [tokenHash]
    );
    if (row) {
      revokedCache.set(tokenHash, Date.now() + 15 * 60 * 1000);
      return true;
    }
  } catch {
    // Fallback to in-memory cache
  }
  return false;
}

function clearMemoryCache() {
  revokedCache.clear();
}

module.exports = {
  revokeToken,
  isTokenRevoked,
  clearMemoryCache,
};
