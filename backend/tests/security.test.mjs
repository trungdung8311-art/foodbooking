import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';

const require = createRequire(import.meta.url);
const request = require('supertest');
const jwt = require('jsonwebtoken');

const db = require('../src/config/db');
const { createApp } = require('../src/app');
const {
  encryptAES256GCM,
  decryptAES256GCM,
  hashPassword,
  verifyPassword,
  timingSafeCompare,
} = require('../src/security/crypto');
const {
  sanitizeXssString,
  validateRedirectUrl,
} = require('../src/security/sanitize');
const { clearMemoryCache } = require('../src/security/tokenBlacklist');
const { createVNPayPaymentUrl, validateVNPaySignature } = require('../src/services/vnpayService');

// ============================================================
// In-Memory Mock DB Pool for Isolated OWASP Top 10 Testing
// ============================================================
function createMockState() {
  return {
    users: [],
    revokedTokens: new Set(),
    categories: [{ id: 1, name: 'Phở & Bún', slug: 'pho-bun', icon: 'fa-bowl', color: '#ee2624', sort_order: 1 }],
    restaurants: [
      {
        id: 1,
        owner_id: 1,
        category_id: 1,
        name: 'Phở Gánh Hà Nội',
        slug: 'pho-ganh-ha-noi',
        description: 'Phở bò truyền thống',
        address: '12 Võ Văn Tần, Q3, TP.HCM',
        province: 'TP. Hồ Chí Minh',
        rating: 4.9,
        total_reviews: 12,
        min_order: 50000,
        delivery_fee: 15000,
        is_open: 1,
        is_featured: 1,
        has_freeship: 1,
        has_deal: 0,
      },
    ],
    menuItems: [
      { id: 10, restaurant_id: 1, menu_category_id: 1, name: 'Phở Bò Đặc Biệt', price: 75000, is_available: 1 },
    ],
    orders: [
      {
        id: 501,
        order_code: 'CF501TEST',
        user_id: 2, // Owned by customer An (id=2)
        restaurant_id: 1,
        delivery_address: '456 Lê Lợi, Q1, TP.HCM',
        recipient_name: 'Nguyễn Văn An',
        recipient_phone: '0912345678',
        subtotal: 150000,
        delivery_fee: 15000,
        service_fee: 3000,
        discount_amount: 0,
        shipping_discount: 0,
        total_amount: 168000,
        payment_method: 'cod',
        payment_status: 'pending',
        status: 'pending',
      },
    ],
    orderItems: [
      { id: 1, order_id: 501, menu_item_id: 10, item_name: 'Phở Bò Đặc Biệt', item_price: 75000, quantity: 2, subtotal: 150000 },
    ],
    nextId: 100,
  };
}

function createMockPool(state) {
  const execute = async (sql, params = []) => {
    const s = sql.replace(/\s+/g, ' ').trim();

    if (/^SELECT 1 AS ok/i.test(s)) return [[{ ok: 1 }]];

    // Revoked Tokens (OWASP #3)
    if (/INSERT IGNORE INTO revoked_tokens/i.test(s)) {
      state.revokedTokens.add(params[0]);
      return [{ affectedRows: 1 }];
    }
    if (/SELECT id FROM revoked_tokens WHERE token_hash = \?/i.test(s)) {
      return [state.revokedTokens.has(params[0]) ? [{ id: 1 }] : []];
    }

    // Users
    if (/SELECT id FROM users WHERE email = \?/i.test(s)) {
      const u = state.users.find((x) => x.email === params[0]);
      return [u ? [{ id: u.id }] : []];
    }
    if (/INSERT INTO users/i.test(s)) {
      const id = ++state.nextId;
      state.users.push({
        id,
        full_name: params[0],
        email: params[1],
        phone: params[2],
        password_hash: params[3],
        address: params[4],
        province: params[5],
        role: 'customer',
        is_active: 1,
        avatar: 'default_avatar.png',
        id_card_encrypted: null,
        payment_card_encrypted: null,
      });
      return [{ insertId: id }];
    }
    if (/FROM users WHERE \(email = \? OR phone = \?\)/i.test(s)) {
      const u = state.users.find((x) => x.email === params[0] || x.phone === params[1]);
      return [u ? [u] : []];
    }
    if (/UPDATE users SET id_card_encrypted/i.test(s)) {
      const u = state.users.find((x) => x.id === params[2]);
      if (u) {
        if (params[0]) u.id_card_encrypted = params[0];
        if (params[1]) u.payment_card_encrypted = params[1];
      }
      return [{ affectedRows: 1 }];
    }
    if (/UPDATE users SET full_name = \?/i.test(s)) {
      const u = state.users.find((x) => x.id === params[5]);
      if (u) {
        u.full_name = params[0];
        u.phone = params[1];
        u.address = params[2];
        if (params[3]) u.province = params[3];
      }
      return [{ affectedRows: 1 }];
    }
    if (/SELECT COUNT\(\*\) AS total_users FROM users/i.test(s)) {
      return [[{ total_users: state.users.length }]];
    }
    if (/SELECT id, full_name, email, phone, province, role, is_active, created_at FROM users/i.test(s)) {
      return [[...state.users]];
    }
    if (/FROM users WHERE id = \?/i.test(s)) {
      const u = state.users.find((x) => x.id === params[0]);
      return [u ? [u] : []];
    }

    // Restaurants & Categories
    if (/SELECT COUNT\(\*\) AS total_restaurants FROM restaurants/i.test(s)) {
      return [[{ total_restaurants: state.restaurants.length }]];
    }
    if (/SELECT COUNT\(\*\) AS total FROM restaurants/i.test(s)) {
      return [[{ total: state.restaurants.length }]];
    }
    if (/FROM restaurants r LEFT JOIN categories/i.test(s)) {
      return [[...state.restaurants]];
    }
    if (/SELECT \* FROM restaurants WHERE owner_id = \?/i.test(s)) {
      const r = state.restaurants.find((x) => x.owner_id === params[0]);
      return [r ? [r] : []];
    }

    // Orders
    if (/SELECT COUNT\(\*\) AS total_orders/i.test(s)) {
      return [[{ total_orders: state.orders.length, total_revenue: 168000, pending_orders: 1, completed_orders: 0 }]];
    }
    if (/SELECT o\.\*, r\.name AS restaurant_name, r\.owner_id AS restaurant_owner_id FROM orders/i.test(s)) {
      const o = state.orders.find((x) => x.id === params[0]);
      if (!o) return [[]];
      const r = state.restaurants.find((x) => x.id === o.restaurant_id);
      return [[{ ...o, restaurant_name: r?.name, restaurant_owner_id: r?.owner_id }]];
    }
    if (/SELECT \* FROM order_items WHERE order_id = \?/i.test(s)) {
      return [state.orderItems.filter((x) => x.order_id === params[0])];
    }
    if (/SELECT id, user_id, status FROM orders WHERE id = \?/i.test(s)) {
      const o = state.orders.find((x) => x.id === params[0]);
      return [o ? [o] : []];
    }
    if (/UPDATE orders SET status = 'cancelled'/i.test(s)) {
      const o = state.orders.find((x) => x.id === params[0]);
      if (o) o.status = 'cancelled';
      return [{ affectedRows: 1 }];
    }

    return [[]];
  };

  return {
    execute,
    query: execute,
    getConnection: async () => ({
      execute,
      beginTransaction: async () => { },
      commit: async () => { },
      rollback: async () => { },
      release: () => { },
    }),
    end: async () => { },
  };
}

let state;
let app;

async function getCsrfPair(targetApp = app) {
  const res = await request(targetApp).get('/api/auth/csrf-token');
  assert.equal(res.status, 200);
  return {
    csrfToken: res.body.csrfToken,
    csrfCookie: res.headers['set-cookie'][0].split(';')[0],
  };
}

async function loginAs(account, password = 'Password123', targetApp = app) {
  const { csrfToken, csrfCookie } = await getCsrfPair(targetApp);
  const res = await request(targetApp)
    .post('/api/auth/login')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({ account, password });
  return { res, csrfToken, csrfCookie };
}

test.before(async () => {
  clearMemoryCache();
  state = createMockState();
  const pwHash = await hashPassword('Password123');
  state.users.push(
    {
      id: 1,
      full_name: 'Admin Cicafood',
      email: 'admin@cicafood.vn',
      phone: '0901234567',
      password_hash: pwHash,
      address: '123 Nguyễn Huệ',
      province: 'TP. Hồ Chí Minh',
      role: 'admin',
      is_active: 1,
      avatar: 'default_avatar.png',
      id_card_encrypted: null,
      payment_card_encrypted: null,
    },
    {
      id: 2,
      full_name: 'Nguyễn Văn An',
      email: 'an@gmail.com',
      phone: '0912345678',
      password_hash: pwHash,
      address: '456 Lê Lợi',
      province: 'TP. Hồ Chí Minh',
      role: 'customer',
      is_active: 1,
      avatar: 'default_avatar.png',
      id_card_encrypted: null,
      payment_card_encrypted: null,
    },
    {
      id: 3,
      full_name: 'Trần Văn Bình',
      email: 'binh@gmail.com',
      phone: '0922333444',
      password_hash: pwHash,
      address: '789 Hai Bà Trưng',
      province: 'Hà Nội',
      role: 'customer',
      is_active: 1,
      avatar: 'default_avatar.png',
      id_card_encrypted: null,
      payment_card_encrypted: null,
    }
  );

  db.setPool(createMockPool(state));
  app = createApp({ loginRateLimitMax: 50 });
});

// ============================================================
// OWASP #1: INJECTION (NoSQL Operators + SQLi + Parameterized)
// ============================================================
test('[OWASP #1] Blocks NoSQL injection operators ($ne, $gt, $where) in request body', async () => {
  const { csrfToken, csrfCookie } = await getCsrfPair();
  const res = await request(app)
    .post('/api/auth/login')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({ account: { $ne: '' }, password: { $gt: '' } });

  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'NOSQL_INJECTION_BLOCKED');

  const resWhere = await request(app)
    .get('/api/restaurants')
    .query({ q: '{"$where": "sleep(5000)"}' });
  assert.equal(resWhere.status, 400);
  assert.equal(resWhere.body.code, 'NOSQL_INJECTION_BLOCKED');
});

test('[OWASP #1] Blocks SQL Injection payloads in query and body', async () => {
  const resQuery = await request(app)
    .get('/api/restaurants')
    .query({ q: "' OR '1'='1' UNION SELECT * FROM users -- " });
  assert.equal(resQuery.status, 400);
  assert.equal(resQuery.body.code, 'SQL_INJECTION_BLOCKED');

  const { csrfToken, csrfCookie } = await getCsrfPair();
  const resBody = await request(app)
    .post('/api/auth/login')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({ account: "admin@cicafood.vn'; DROP TABLE users; --", password: 'x' });
  assert.equal(resBody.status, 400);
  assert.equal(resBody.body.code, 'SQL_INJECTION_BLOCKED');
});

test('[OWASP #1] Parameterized query and whitelisted ORDER BY handle valid queries safely', async () => {
  const res = await request(app)
    .get('/api/restaurants')
    .query({ q: 'Phở', sort: 'rating; DROP TABLE restaurants' });
  assert.equal(res.status, 400); // Caught by SQLi guard before reaching DB

  const cleanRes = await request(app)
    .get('/api/restaurants')
    .query({ q: 'Phở', sort: 'invalid_sort_falls_back_to_featured' });
  assert.equal(cleanRes.status, 200);
  assert.equal(cleanRes.body.success, true);
});

// ============================================================
// OWASP #2: XSS (Backend HTML/JS Stripping + Frontend DOMPurify)
// ============================================================
test('[OWASP #2] Backend strips HTML tags and javascript: URLs before storing in DB', async () => {
  const { res: loginRes, csrfToken, csrfCookie } = await loginAs('an@gmail.com');
  assert.equal(loginRes.status, 200);
  const token = loginRes.body.accessToken;

  const res = await request(app)
    .put('/api/user/profile')
    .set('Authorization', `Bearer ${token}`)
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({
      full_name: '<script>alert("xss")</script>Nguyễn Văn An',
      address: '<img src=x onerror="alert(1)">javascript:alert(2) 456 Lê Lợi',
      phone: '0912345678',
    });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.full_name, 'Nguyễn Văn An');
  assert.ok(!res.body.data.address.includes('<img'));
  assert.ok(!res.body.data.address.toLowerCase().includes('javascript:'));
});

test('[OWASP #2] Frontend serves DOMPurify and index.html integrates DOMPurify', async () => {
  const purifyRes = await request(app).get('/vendor/purify.min.js');
  assert.equal(purifyRes.status, 200);
  assert.match(purifyRes.text, /DOMPurify/i);

  const htmlRes = await request(app).get('/');
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.text, /\/vendor\/purify\.min\.js/);
});

test('[OWASP #2] sanitizeXssString removes script, svg onload, iframe, and javascript: schemes', () => {
  assert.equal(sanitizeXssString('<script>steal()</script>Xin chào'), 'Xin chào');
  assert.equal(sanitizeXssString('<svg onload="alert(1)">Text</svg>'), 'Text');
  assert.equal(sanitizeXssString('javascript:alert(1)'), 'alert(1)');
});

// ============================================================
// OWASP #3: BROKEN AUTHENTICATION & SESSION
// ============================================================
test('[OWASP #3] Short-lived JWT Access Token (<=15m) & legacy PHP $2y$ bcrypt compatibility', async () => {
  const phpHash = '$2y$10$OmCVxtpfQHc2ja1yo5ZMzek.7xzl9OzHieKSUUEsPGOHymdTyHH5a';
  assert.equal(await verifyPassword('Password123', phpHash), true);

  const { res } = await loginAs('an@gmail.com');
  assert.equal(res.status, 200);
  const decoded = jwt.decode(res.body.accessToken);
  assert.ok(decoded.jti, 'JWT must include unique jti');
  assert.ok(decoded.exp - decoded.iat <= 900, 'Access Token TTL must be <= 15 minutes');
});

test('[OWASP #3] Token Blacklist revokes JWT immediately on logout', async () => {
  const { res: loginRes, csrfToken, csrfCookie } = await loginAs('an@gmail.com');
  const token = loginRes.body.accessToken;

  // Token works before logout
  const before = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(before.status, 200);

  // Logout revokes token
  const out = await request(app)
    .post('/api/auth/logout')
    .set('Authorization', `Bearer ${token}`)
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken);
  assert.equal(out.status, 200);

  // Reusing revoked token must be rejected with 401 TOKEN_REVOKED
  const after = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(after.status, 401);
  assert.equal(after.body.code, 'TOKEN_REVOKED');
});

test('[OWASP #3] Login Rate Limiting blocks Brute-force attempts with HTTP 429', async () => {
  const strictApp = createApp({ loginRateLimitMax: 3 });
  const { csrfToken, csrfCookie } = await getCsrfPair(strictApp);

  for (let i = 0; i < 3; i++) {
    const r = await request(strictApp)
      .post('/api/auth/login')
      .set('Cookie', [csrfCookie])
      .set('X-CSRF-Token', csrfToken)
      .send({ account: 'an@gmail.com', password: 'WrongPassword9' });
    assert.equal(r.status, 401);
  }

  // 4th request must be rate-limited (429)
  const blocked = await request(strictApp)
    .post('/api/auth/login')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({ account: 'an@gmail.com', password: 'Password123' });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'LOGIN_RATE_LIMITED');
});

// ============================================================
// OWASP #4: INSECURE DIRECT OBJECT REFERENCES (IDOR)
// ============================================================
test('[OWASP #4] Blocks IDOR on Orders (other user cannot view or cancel order #501)', async () => {
  const { res: binhLogin, csrfToken, csrfCookie } = await loginAs('binh@gmail.com');
  const binhToken = binhLogin.body.accessToken;

  const viewRes = await request(app)
    .get('/api/orders/501')
    .set('Authorization', `Bearer ${binhToken}`);
  assert.equal(viewRes.status, 403);
  assert.equal(viewRes.body.code, 'FORBIDDEN_IDOR');

  const cancelRes = await request(app)
    .post('/api/orders/501/cancel')
    .set('Authorization', `Bearer ${binhToken}`)
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken);
  assert.equal(cancelRes.status, 403);
  assert.equal(cancelRes.body.code, 'FORBIDDEN_IDOR');

  // Actual owner (An, id=2) CAN view order #501
  const { res: anLogin } = await loginAs('an@gmail.com');
  const ownerRes = await request(app)
    .get('/api/orders/501')
    .set('Authorization', `Bearer ${anLogin.body.accessToken}`);
  assert.equal(ownerRes.status, 200);
});

test('[OWASP #4] Blocks IDOR on User Profile (/api/user/profile/:id)', async () => {
  const { res: binhLogin } = await loginAs('binh@gmail.com');
  const binhToken = binhLogin.body.accessToken;

  // Binh (id=3) tries to read An's profile (id=2) -> 403
  const forbidden = await request(app)
    .get('/api/user/profile/2')
    .set('Authorization', `Bearer ${binhToken}`);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.code, 'FORBIDDEN_IDOR');

  // Binh reads own profile (id=3) -> 200
  const own = await request(app)
    .get('/api/user/profile/3')
    .set('Authorization', `Bearer ${binhToken}`);
  assert.equal(own.status, 200);
  assert.equal(own.body.data.id, 3);
});

// ============================================================
// OWASP #5: CROSS-SITE REQUEST FORGERY (CSRF)
// ============================================================
test('[OWASP #5] Blocks POST/PUT/DELETE without matching Double Submit CSRF Token', async () => {
  const { res: loginRes } = await loginAs('an@gmail.com');
  const token = loginRes.body.accessToken;

  const missingCsrf = await request(app)
    .put('/api/user/profile')
    .set('Authorization', `Bearer ${token}`)
    .send({ full_name: 'Hacker Change' });
  assert.equal(missingCsrf.status, 403);
  assert.equal(missingCsrf.body.code, 'CSRF_TOKEN_INVALID');

  const mismatchedCsrf = await request(app)
    .put('/api/user/profile')
    .set('Authorization', `Bearer ${token}`)
    .set('Cookie', ['csrf_token=aaa'])
    .set('X-CSRF-Token', 'bbb')
    .send({ full_name: 'Hacker Change' });
  assert.equal(mismatchedCsrf.status, 403);
  assert.equal(mismatchedCsrf.body.code, 'CSRF_TOKEN_INVALID');
});

test('[OWASP #5] Blocks state-changing requests with untrusted Origin or Referer', async () => {
  const { csrfToken, csrfCookie } = await getCsrfPair();

  const badOrigin = await request(app)
    .post('/api/auth/logout')
    .set('Origin', 'https://evil-attacker.com')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken);
  assert.equal(badOrigin.status, 403);

  const badReferer = await request(app)
    .post('/api/auth/logout')
    .set('Referer', 'https://phishing.site/attack.html')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken);
  assert.equal(badReferer.status, 403);
  assert.equal(badReferer.body.code, 'CSRF_REFERER_INVALID');
});

test('[OWASP #5] Allows POST/PUT when Double Submit CSRF Token and Origin are valid', async () => {
  const { res: loginRes, csrfToken, csrfCookie } = await loginAs('an@gmail.com');
  const res = await request(app)
    .put('/api/user/profile')
    .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
    .set('Origin', 'http://localhost:3000')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({ full_name: 'Nguyễn Văn An', phone: '0912345678', address: '456 Lê Lợi' });
  assert.equal(res.status, 200);
});

// ============================================================
// OWASP #6: SECURITY MISCONFIGURATION
// ============================================================
test('[OWASP #6] Helmet hides X-Powered-By and sets CSP, nosniff, X-Frame-Options: SAMEORIGIN', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.headers['x-powered-by'], undefined);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  assert.ok(res.headers['content-security-policy']);
  assert.match(res.headers['content-security-policy'], /default-src 'self'/);
});

// ============================================================
// OWASP #7: CRYPTOGRAPHIC STORAGE (AES-256-GCM + timingSafeEqual)
// ============================================================
test('[OWASP #7] AES-256-GCM encrypts/decrypts sensitive PII and detects ciphertext tampering', () => {
  const cccd = '079203012345';
  const enc1 = encryptAES256GCM(cccd);
  const enc2 = encryptAES256GCM(cccd);

  assert.notEqual(enc1, enc2, 'Random 96-bit IV must produce unique ciphertexts');
  assert.equal(decryptAES256GCM(enc1), cccd);
  assert.equal(decryptAES256GCM(enc2), cccd);

  // Tamper 1 byte -> AuthTag must reject decryption
  const parts = enc1.split(':');
  const tamperedBuf = Buffer.from(parts[3], 'base64');
  tamperedBuf[0] ^= 0xff;
  parts[3] = tamperedBuf.toString('base64');
  assert.throws(() => decryptAES256GCM(parts.join(':')));
});

test('[OWASP #7] PUT /api/user/sensitive-info stores CCCD & payment card encrypted in DB', async () => {
  const { res: loginRes, csrfToken, csrfCookie } = await loginAs('an@gmail.com');
  const rawCccd = '079203098765';
  const rawCard = '9704198526191432';

  const res = await request(app)
    .put('/api/user/sensitive-info')
    .set('Authorization', `Bearer ${loginRes.body.accessToken}`)
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({ id_card: rawCccd, payment_card: rawCard });

  assert.equal(res.status, 200);
  assert.equal(res.body.data.algorithm, 'AES-256-GCM');
  assert.equal(res.body.data.id_card_masked, '********8765');
  assert.equal(res.body.data.payment_card_masked, '************1432');

  // Verify DB never stores plaintext CCCD or payment card
  const dbUser = state.users.find((u) => u.id === 2);
  assert.ok(dbUser.id_card_encrypted.startsWith('v1:'));
  assert.notEqual(dbUser.id_card_encrypted, rawCccd);
  assert.equal(decryptAES256GCM(dbUser.id_card_encrypted), rawCccd);
  assert.equal(decryptAES256GCM(dbUser.payment_card_encrypted), rawCard);
});

test('[OWASP #7] timingSafeCompare & VNPay HMAC-SHA512 prevent Timing & Forgery attacks', () => {
  assert.equal(timingSafeCompare('secret_hash_123', 'secret_hash_123'), true);
  assert.equal(timingSafeCompare('secret_hash_123', 'secret_hash_124'), false);
  assert.equal(timingSafeCompare('short', 'much_longer_string'), false);

  const { paymentUrl } = createVNPayPaymentUrl({
    orderId: 501,
    amount: 168000,
    orderInfo: 'Thanh toan CF501TEST',
    ipAddr: '127.0.0.1',
  });
  const params = Object.fromEntries(new URL(paymentUrl).searchParams.entries());
  assert.equal(validateVNPaySignature(params), true);
  assert.equal(validateVNPaySignature({ ...params, vnp_Amount: '100' }), false);
});

// ============================================================
// OWASP #8: RESTRICT URL ACCESS (System Files + /api/admin RBAC)
// ============================================================
test('[OWASP #8] Blocks direct access to system files (.env, .git, config, package.json, .sql)', async () => {
  const sensitivePaths = [
    '/.env',
    '/.git/config',
    '/config/env.js',
    '/package.json',
    '/database/schema.sql',
    '/.htaccess',
  ];
  for (const p of sensitivePaths) {
    const res = await request(app).get(p);
    assert.equal(res.status, 403, `Expected 403 for ${p}, got ${res.status}`);
    assert.equal(res.body.code, 'ACCESS_DENIED');
  }
});

test('[OWASP #8] Enforces strict RBAC on /api/admin/* and /api/merchant/*', async () => {
  const { res: custLogin } = await loginAs('an@gmail.com');
  const custToken = custLogin.body.accessToken;

  const custAdmin = await request(app)
    .get('/api/admin/dashboard')
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(custAdmin.status, 403);
  assert.equal(custAdmin.body.code, 'FORBIDDEN');

  const custMerchant = await request(app)
    .get('/api/merchant/dashboard')
    .set('Authorization', `Bearer ${custToken}`);
  assert.equal(custMerchant.status, 403);

  // Admin succeeds on /api/admin/dashboard
  const { res: adminLogin } = await loginAs('admin@cicafood.vn');
  const adminOk = await request(app)
    .get('/api/admin/dashboard')
    .set('Authorization', `Bearer ${adminLogin.body.accessToken}`);
  assert.equal(adminOk.status, 200);
  assert.equal(adminOk.body.success, true);
});

// ============================================================
// OWASP #9: TRANSPORT LAYER SECURITY (HSTS) & SENSITIVE CACHE
// ============================================================
test('[OWASP #9] Sets Strict-Transport-Security (HSTS) header and enforces HTTPS redirect for cicaicom.online', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.ok(res.headers['strict-transport-security']);
  assert.match(res.headers['strict-transport-security'], /max-age=31536000/);
  assert.match(res.headers['strict-transport-security'], /includeSubDomains/);

  // Simulate HTTP request behind Render/Cloudflare reverse proxy for cicaicom.online
  process.env.FORCE_HTTPS = 'true';
  try {
    const httpReq = await request(app)
      .get('/orders')
      .set('Host', 'cicaicom.online')
      .set('X-Forwarded-Proto', 'http');
    assert.equal(httpReq.status, 301);
    assert.equal(httpReq.headers.location, 'https://cicaicom.online/orders');

    // SPA Fallback works cleanly over HTTPS
    const httpsReq = await request(app)
      .get('/orders')
      .set('Host', 'cicaicom.online')
      .set('X-Forwarded-Proto', 'https');
    assert.equal(httpsReq.status, 200);
    assert.match(httpsReq.headers['content-type'], /text\/html/);
  } finally {
    delete process.env.FORCE_HTTPS;
  }
});

test('[OWASP #9] Disables sensitive caching via Cache-Control: no-store, no-cache on /api/*', async () => {
  const { res: loginRes } = await loginAs('an@gmail.com');
  const res = await request(app)
    .get('/api/user/profile')
    .set('Authorization', `Bearer ${loginRes.body.accessToken}`);

  assert.equal(res.status, 200);
  assert.match(res.headers['cache-control'], /no-store/);
  assert.match(res.headers['cache-control'], /no-cache/);
  assert.equal(res.headers['pragma'], 'no-cache');
  assert.equal(res.headers['expires'], '0');
});

// ============================================================
// OWASP #10: UNVALIDATED REDIRECTS & FORWARDS (Whitelist)
// ============================================================
test('[OWASP #10] Blocks Open Redirects to external domains on /api/redirect, login, and payment', async () => {
  const evilUrls = [
    'https://evil-phishing.com/steal',
    '//evil-phishing.com',
    'javascript:alert(1)',
    'http://attacker.tld/login',
  ];

  for (const url of evilUrls) {
    assert.equal(validateRedirectUrl(url).valid, false);
    const res = await request(app).get('/api/redirect').query({ url });
    assert.equal(res.status, 400, `Should block redirect to ${url}`);
  }

  // Post-login redirect to external domain must be rejected
  const { csrfToken, csrfCookie } = await getCsrfPair();
  const badLoginRedirect = await request(app)
    .post('/api/auth/login')
    .set('Cookie', [csrfCookie])
    .set('X-CSRF-Token', csrfToken)
    .send({
      account: 'an@gmail.com',
      password: 'Password123',
      redirectUrl: 'https://evil-phishing.com',
    });
  assert.equal(badLoginRedirect.status, 400);
  assert.equal(badLoginRedirect.body.code, 'INVALID_REDIRECT_URL');

  // Post-payment redirect to external domain must be rejected
  const badPayRedirect = await request(app)
    .get('/api/payment/vnpay/return')
    .query({ redirect: 'https://evil-phishing.com' });
  assert.equal(badPayRedirect.status, 400);
  assert.equal(badPayRedirect.body.code, 'INVALID_REDIRECT_URL');
});

test('[OWASP #10] Allows whitelisted internal & trusted redirects', async () => {
  const internalRes = await request(app).get('/api/redirect').query({ url: '/orders' });
  assert.equal(internalRes.status, 302);
  assert.equal(internalRes.headers.location, '/orders');

  const trustedRes = await request(app)
    .get('/api/redirect')
    .query({ url: 'https://cicaicom.online/profile' });
  assert.equal(trustedRes.status, 302);
  assert.equal(trustedRes.headers.location, 'https://cicaicom.online/profile');
});
