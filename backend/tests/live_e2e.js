'use strict';

/**
 * Live End-to-End Test against the REAL XAMPP MySQL `cicafood` database.
 * Tests OWASP Top 10 protections & Cicafood core flows with real DB queries.
 */
const assert = require('node:assert/strict');
const db = require('../src/config/db');
const { runSecurityMigrations } = require('../src/database/migrateSecurity');
const { createApp } = require('../src/app');

async function main() {
  console.log('=== [LIVE E2E] 1. Running OWASP Top 10 migrations on real MySQL cicafood DB ===');
  await runSecurityMigrations();

  const app = createApp({ loginRateLimitMax: 50 });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  console.log(`=== [LIVE E2E] 2. Server listening on ${baseUrl} ===`);

  const createdOrderIds = [];
  let createdTestUserEmail = null;

  try {
    // Helper: get Double Submit CSRF Token (OWASP #5)
    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf-token`);
    const csrfCookie = csrfRes.headers.get('set-cookie').split(';')[0];
    const { csrfToken } = await csrfRes.json();

    const postHeaders = (token = null) => ({
      'Content-Type': 'application/json',
      Cookie: csrfCookie,
      'X-CSRF-Token': csrfToken,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    });

    // 1. Web UI + DOMPurify + Health + Headers (OWASP #2, #6, #9)
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    assert.equal(homeRes.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(homeRes.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(homeRes.headers.get('strict-transport-security'));

    const healthRes = await fetch(`${baseUrl}/api/health`);
    const health = await healthRes.json();
    assert.equal(health.database, 'connected');
    assert.match(healthRes.headers.get('cache-control'), /no-store/);
    console.log('  [PASS] Web UI, Health, Helmet Headers (OWASP #6), HSTS & No-Cache (OWASP #9)');

    // 2. Provinces (63), Categories, Restaurants, Detail
    const provs = await fetch(`${baseUrl}/api/provinces`).then((r) => r.json());
    assert.equal(provs.data.length, 63);
    const rests = await fetch(`${baseUrl}/api/restaurants`).then((r) => r.json());
    assert.ok(rests.data.length > 0);
    const firstRestId = rests.data[0].id;
    const detail = await fetch(`${baseUrl}/api/restaurants/${firstRestId}`).then((r) => r.json());
    assert.equal(detail.success, true);
    console.log(`  [PASS] 63 Provinces, Restaurants (${rests.data.length}), Detail (#${firstRestId})`);

    // 3. Register + OWASP #7 AES-256-GCM Sensitive Info + Logout Token Revocation (OWASP #3)
    createdTestUserEmail = `e2e_${Date.now()}@cicafood.test`;
    const reg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: postHeaders(),
      body: JSON.stringify({
        full_name: 'E2E OWASP Tester',
        email: createdTestUserEmail,
        phone: '0909888777',
        password: 'Password123',
        address: '123 Test Street',
      }),
    }).then((r) => r.json());
    assert.equal(reg.success, true);
    const userToken = reg.accessToken;

    const sensRes = await fetch(`${baseUrl}/api/user/sensitive-info`, {
      method: 'PUT',
      headers: postHeaders(userToken),
      body: JSON.stringify({ id_card: '079203098765', payment_card: '9704198526191432' }),
    }).then((r) => r.json());
    assert.equal(sensRes.success, true);
    assert.equal(sensRes.data.id_card_masked, '********8765');

    // Create & Cancel Order
    const item = detail.data.menu_items[0];
    if (item) {
      const ord = await fetch(`${baseUrl}/api/orders`, {
        method: 'POST',
        headers: postHeaders(userToken),
        body: JSON.stringify({
          restaurant_id: firstRestId,
          items: [{ menu_item_id: item.id, quantity: 1 }],
          recipient_name: 'E2E OWASP Tester',
          recipient_phone: '0909888777',
          delivery_address: '123 Test Street, Q1, TP.HCM',
          payment_method: 'cod',
        }),
      }).then((r) => r.json());
      assert.equal(ord.success, true);
      createdOrderIds.push(ord.data.id);

      const cancel = await fetch(`${baseUrl}/api/orders/${ord.data.id}/cancel`, {
        method: 'POST',
        headers: postHeaders(userToken),
      }).then((r) => r.json());
      assert.equal(cancel.success, true);
      console.log(`  [PASS] Register, AES-256-GCM Sensitive Info, Create & Cancel Order (#${ord.data.id})`);
    }

    // Logout & verify Token Blacklist in real DB
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: postHeaders(userToken),
    });
    const afterLogout = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(afterLogout.status, 401);
    console.log('  [PASS] Logout Token Blacklist Revocation in real MySQL');

    // 4. Legacy PHP Admin login + /api/admin/dashboard (OWASP #8) + .env block
    const envBlock = await fetch(`${baseUrl}/.env`);
    assert.equal(envBlock.status, 403);

    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: postHeaders(),
      body: JSON.stringify({ account: 'admin@cicafood.vn', password: 'Password123' }),
    }).then((r) => r.json());
    assert.equal(adminLogin.success, true);

    const adminDash = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { Authorization: `Bearer ${adminLogin.accessToken}` },
    }).then((r) => r.json());
    assert.equal(adminDash.success, true);
    console.log('  [PASS] /.env 403 Block, PHP Admin Login & /api/admin/dashboard');

    console.log('=== [LIVE E2E] ALL CHECKS PASSED 100%! ===');
  } finally {
    for (const oid of createdOrderIds) {
      await db.query('DELETE FROM orders WHERE id = ?', [oid]).catch(() => {});
    }
    if (createdTestUserEmail) {
      await db.query('DELETE FROM users WHERE email = ?', [createdTestUserEmail]).catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
    await db.closePool();
  }
}

main().catch((err) => {
  console.error('=== [LIVE E2E] FAILED ===', err);
  process.exit(1);
});
