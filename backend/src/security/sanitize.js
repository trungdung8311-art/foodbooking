'use strict';

const config = require('../config/env');

// ============================================================
// OWASP #1: Injection Detection (NoSQL Operators + SQL Injection)
// ============================================================
const NOSQL_OPERATORS = new Set([
  '$ne', '$gt', '$gte', '$lt', '$lte', '$where', '$regex',
  '$or', '$and', '$nor', '$not', '$in', '$nin', '$exists',
  '$expr', '$elemMatch', '$function', '$accumulator',
]);

const SQLI_PATTERNS = [
  /(\b(union\s+all\s+select|union\s+select)\b)/i,
  /(['"`]\s*(or|and)\s+['"`]?\w+['"`]?\s*=\s*['"`]?\w+['"`]?)/i,
  /(;\s*(drop|delete|truncate|alter|update|insert)\s+(table|from|into|database)\b)/i,
  /(\b(sleep|benchmark|waitfor\s+delay|pg_sleep)\s*\()/i,
  /(--\s|\/\*[\s\S]*?\*\/)/,
];

function containsNoSqlInjection(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') {
    for (const op of NOSQL_OPERATORS) {
      if (value.includes(`"${op}"`) || value.includes(`'${op}'`) || value.trim() === op) {
        return true;
      }
    }
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(containsNoSqlInjection);
  }
  if (typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith('$') || NOSQL_OPERATORS.has(key.toLowerCase())) {
        return true;
      }
      if (containsNoSqlInjection(val)) return true;
    }
  }
  return false;
}

function containsSqlInjection(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') {
    return SQLI_PATTERNS.some((pattern) => pattern.test(value));
  }
  if (Array.isArray(value)) {
    return value.some(containsSqlInjection);
  }
  if (typeof value === 'object') {
    return Object.values(value).some(containsSqlInjection);
  }
  return false;
}

// ============================================================
// OWASP #2: XSS Sanitization (Strip HTML tags & javascript: URLs)
// ============================================================
function sanitizeXssString(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\b(javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '')
    .replace(/\bon\w+\s*=\s*(['"]?)[\s\S]*?\1/gi, '')
    .trim();
}

function sanitizeXssObject(value, skipKeys = new Set(['password', 'current_password', 'new_password', 'token'])) {
  if (typeof value === 'string') return sanitizeXssString(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeXssObject(v, skipKeys));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = skipKeys.has(k) ? v : sanitizeXssObject(v, skipKeys);
    }
    return out;
  }
  return value;
}

// ============================================================
// OWASP #10: Unvalidated Redirects & Forwards (Whitelist)
// ============================================================
function validateRedirectUrl(rawUrl, allowedOrigins = config.allowedRedirectOrigins) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, reason: 'Empty redirect URL' };
  }
  const trimmed = rawUrl.trim();

  // Block protocol-relative URLs (//evil.com), backslash tricks (/\evil.com), javascript:/data:
  if (
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    /^(javascript|vbscript|data):/i.test(trimmed)
  ) {
    return { valid: false, reason: 'Unsafe protocol or protocol-relative URL' };
  }

  // Allow safe internal relative paths starting with single '/'
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return { valid: true, url: trimmed };
  }

  // Absolute URL must match strict whitelist of allowed origins
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'Only http/https protocols are allowed' };
    }
    const normalizedAllowed = allowedOrigins.map((o) => {
      try {
        return new URL(o).origin;
      } catch {
        return o;
      }
    });
    if (normalizedAllowed.includes(parsed.origin)) {
      return { valid: true, url: parsed.toString() };
    }
    return { valid: false, reason: `Origin "${parsed.origin}" is not in redirect whitelist` };
  } catch {
    return { valid: false, reason: 'Malformed redirect URL' };
  }
}

module.exports = {
  containsNoSqlInjection,
  containsSqlInjection,
  sanitizeXssString,
  sanitizeXssObject,
  validateRedirectUrl,
};
