#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const { sanitizeXssString } = require('../src/security/sanitize');
const { encryptAES256GCM, decryptAES256GCM, timingSafeCompare } = require('../src/security/crypto');

// Parse CLI args: --url=https://cicaicom.online --item=1
let baseUrl = 'https://cicaicom.online';
let onlyItem = 0;

for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--url=')) baseUrl = arg.slice(6).replace(/\/+$/, '');
  else if (arg.startsWith('--item=')) onlyItem = Number(arg.slice(7)) || 0;
}

const C = {
  reset: '\x1b[0m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  gray: '\x1b[90m',
  white: '\x1b[1m',
};

let passCount = 0;
let failCount = 0;

function banner(title, codeRef) {
  console.log(`\n${C.cyan}======================================================================${C.reset}`);
  console.log(`${C.white} ${title}${C.reset}`);
  console.log(`${C.gray} Code: ${codeRef}${C.reset}`);
  console.log(`${C.cyan}======================================================================${C.reset}`);
}

function record(ok, label, detail) {
  if (ok) {
    passCount++;
    console.log(`  ${C.green}[PASS]${C.reset} ${label}`);
  } else {
    failCount++;
    console.log(`  ${C.red}[FAIL]${C.reset} ${label}`);
  }
  if (detail) {
    console.log(`         ${C.gray}-> ${detail}${C.reset}`);
  }
}

async function req(urlPath, options = {}) {
  const fullUrl = urlPath.startsWith('http://') || urlPath.startsWith('https://')
    ? urlPath
    : `${baseUrl}${urlPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(fullUrl, {
      redirect: 'manual',
      signal: controller.signal,
      ...options,
    });
    const text = await res.text();
    const headers = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-JSON response
    }
    return { status: res.status, headers, text, json, error: null };
  } catch (err) {
    return { status: 0, headers: {}, text: '', json: null, error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

function shouldRun(num) {
  return onlyItem === 0 || onlyItem === num;
}

async function main() {
  console.log(`\n${C.yellow}CICAFOOD — LIVE SECURITY VERIFICATION (10 MUC OWASP)${C.reset}`);
  console.log(`${C.yellow}Target : ${baseUrl}${C.reset}`);
  console.log(`${C.yellow}Filter : ${onlyItem > 0 ? `Chi chay OWASP #${onlyItem}` : 'Chay day du ca 10 muc (OWASP #1 -> #10)'}${C.reset}`);

  const health = await req('/api/health');
  if (health.status === 0) {
    console.log(`\n${C.red}[ERROR] Khong ket noi duoc toi ${baseUrl}: ${health.error}${C.reset}`);
    process.exit(1);
  }
  console.log(`${C.green}Status : Online (GET /api/health -> HTTP ${health.status})${C.reset}`);

  // OWASP #1: Injection
  if (shouldRun(1)) {
    banner(
      'OWASP #1: Injection (SQLi & NoSQLi)',
      'backend/src/middlewares/security.js:138-160 | backend/src/security/sanitize.js:22-60 | backend/src/routes/restaurants.routes.js:15-22,122'
    );

    const nosql = await req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: { $ne: null }, password: 'test' }),
    });
    record(
      nosql.status === 400 && (nosql.json?.code === 'NOSQL_INJECTION_BLOCKED' || nosql.json?.code === 'INJECTION_BLOCKED'),
      'Chan NoSQL Injection ($ne) tai POST /api/auth/login',
      `HTTP ${nosql.status}, code=${nosql.json?.code || 'N/A'} (ky vong: 400 NOSQL_INJECTION_BLOCKED)`
    );

    const sqli = await req("/api/restaurants?q=' OR 1=1--");
    const sqliBlockedByApp = sqli.status === 400 && (sqli.json?.code === 'SQL_INJECTION_BLOCKED' || sqli.json?.code === 'INJECTION_BLOCKED');
    const sqliBlockedByWaf = sqli.status === 403;
    record(
      sqliBlockedByApp || sqliBlockedByWaf,
      "Chan SQL Injection (' OR 1=1--) tai GET /api/restaurants",
      sqliBlockedByWaf
        ? `HTTP 403 (Bi chan ngay tai tang Cloudflare WAF truoc khi vao origin)`
        : `HTTP ${sqli.status}, code=${sqli.json?.code || 'N/A'} (ky vong: 400 SQL_INJECTION_BLOCKED)`
    );
  }

  // OWASP #2: XSS
  if (shouldRun(2)) {
    banner(
      'OWASP #2: Cross-Site Scripting (XSS)',
      'backend/src/middlewares/security.js:162-173 | backend/src/security/sanitize.js:63-88 | backend/public/index.html:10 | backend/public/app.js:30-48'
    );

    const purify = await req('/vendor/purify.min.js', { method: 'HEAD' });
    record(
      purify.status === 200,
      'Frontend phuc vu thu vien DOMPurify (/vendor/purify.min.js)',
      `HTTP ${purify.status} (ky vong: 200)`
    );

    const home = await req('/');
    const hasPurify = home.status === 200 && home.text.includes('/vendor/purify.min.js');
    record(
      hasPurify,
      'Trang chu (index.html) nap DOMPurify truoc khi render',
      `HTTP ${home.status}, co /vendor/purify.min.js = ${hasPurify}`
    );

    const cleaned = sanitizeXssString('<script>alert(1)</script><svg onload=x>An');
    record(
      cleaned === 'An',
      'Backend sanitizeXssString loc sach <script> & <svg onload>',
      `Output sau loc: '${cleaned}' (ky vong: 'An')`
    );
  }

  // OWASP #3: Broken Authentication & Session Management
  if (shouldRun(3)) {
    banner(
      'OWASP #3: Broken Authentication & Session Management',
      'backend/src/middlewares/auth.js:19-87 | backend/src/middlewares/security.js:175-190 | backend/src/security/tokenBlacklist.js:16-54 | backend/src/routes/auth.routes.js:25,138,217'
    );

    const fakeJwt = await req('/api/auth/me', {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    record(
      fakeJwt.status === 401,
      'Tu choi JWT gia / het han / bi thu hoi tai GET /api/auth/me',
      `HTTP ${fakeJwt.status}, code=${fakeJwt.json?.code || 'N/A'} (ky vong: 401)`
    );

    const csrfRes = await req('/api/auth/csrf-token');
    const csrfToken = csrfRes.json?.csrfToken || '';
    const loginProbe = await req('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: `csrf_token=${csrfToken}`,
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({
        account: 'nonexistent_security_probe@example.com',
        password: 'WrongPassword123',
      }),
    });
    const rateHeader = loginProbe.headers['ratelimit-limit'] || loginProbe.headers['x-ratelimit-limit'] || loginProbe.headers['retry-after'] || '';
    record(
      (loginProbe.status === 401 || loginProbe.status === 429) && Boolean(rateHeader),
      'Route POST /api/auth/login kich hoat Rate-Limiting chong Brute-force',
      `HTTP ${loginProbe.status}, RateLimit-Limit=${rateHeader || 'missing'}, Remaining=${loginProbe.headers['ratelimit-remaining'] ?? 'N/A'}`
    );
  }

  // OWASP #4: IDOR
  if (shouldRun(4)) {
    banner(
      'OWASP #4: Insecure Direct Object References (IDOR)',
      'backend/src/routes/orders.routes.js:38,280-289,311-320 | backend/src/routes/user.routes.js:55,102-111 | backend/src/routes/payment.routes.js:37-46'
    );

    const ord = await req('/api/orders/1');
    record(
      ord.status === 401 || ord.status === 403,
      'Chan truy cap truc tiep GET /api/orders/1 khong co quyen so huu',
      `HTTP ${ord.status} (ky vong: 401/403)`
    );

    const prof = await req('/api/user/profile/1');
    record(
      prof.status === 401 || prof.status === 403,
      'Chan truy cap truc tiep GET /api/user/profile/1 khong co quyen so huu',
      `HTTP ${prof.status} (ky vong: 401/403)`
    );

    const unit = spawnSync(
      process.execPath,
      ['--test', '--test-name-pattern=\\[OWASP #4\\]', 'tests/security.test.mjs'],
      { cwd: backendDir, encoding: 'utf8' }
    );
    record(
      unit.status === 0,
      'Kiem chung Ownership Authorization (User A bi chan 403 FORBIDDEN_IDOR khi xem don/ho so User B)',
      `node --test [OWASP #4] exit=${unit.status}`
    );
  }

  // OWASP #5: CSRF
  if (shouldRun(5)) {
    banner(
      'OWASP #5: Cross-Site Request Forgery (CSRF)',
      'backend/src/middlewares/security.js:192-250 | backend/src/app.js:62 | backend/public/app.js:123,134'
    );

    const badOrigin = await req('/api/user/profile', {
      method: 'PUT',
      headers: {
        Origin: 'https://evil-attacker.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ full_name: 'Hacker' }),
    });
    record(
      badOrigin.status === 403,
      'Chan PUT /api/user/profile tu Origin gia mao (evil-attacker.example)',
      `HTTP ${badOrigin.status}, code=${badOrigin.json?.code || 'N/A'} (ky vong: 403)`
    );

    const noCsrf = await req('/api/orders', {
      method: 'POST',
      headers: {
        Origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ restaurant_id: 1 }),
    });
    record(
      noCsrf.status === 403,
      'Chan POST /api/orders thieu Double Submit CSRF Token (X-CSRF-Token)',
      `HTTP ${noCsrf.status}, code=${noCsrf.json?.code || 'N/A'} (ky vong: 403)`
    );
  }

  // OWASP #6: Security Misconfiguration
  if (shouldRun(6)) {
    banner(
      'OWASP #6: Security Misconfiguration',
      'backend/src/middlewares/security.js:66-91 | backend/src/app.js:36,45-46 | backend/src/middlewares/errorHandler.js'
    );

    const hdr = await req('/api/health', { method: 'HEAD' });
    const noPoweredBy = !hdr.headers['x-powered-by'];
    const hasCsp = Boolean(hdr.headers['content-security-policy']);
    const hasNoSniff = hdr.headers['x-content-type-options'] === 'nosniff';
    const hasFrame = (hdr.headers['x-frame-options'] || '').toUpperCase() === 'SAMEORIGIN';

    record(noPoweredBy, 'An header X-Powered-By (khong lo Express)', `X-Powered-By=${hdr.headers['x-powered-by'] || '(da an)'}`);
    record(
      hasCsp && hasNoSniff && hasFrame,
      'Thiet lap du CSP, X-Content-Type-Options: nosniff, X-Frame-Options: SAMEORIGIN',
      `CSP=${hasCsp}, nosniff=${hasNoSniff}, X-Frame-Options=${hdr.headers['x-frame-options'] || 'missing'}`
    );
  }

  // OWASP #7: Insecure Cryptographic Storage
  if (shouldRun(7)) {
    banner(
      'OWASP #7: Insecure Cryptographic Storage',
      'backend/src/security/crypto.js:18-80 | backend/src/routes/user.routes.js:70-74,148-160 | backend/src/services/vnpayService.js:4,108'
    );

    const sens = await req('/api/user/sensitive-info', {
      method: 'PUT',
      headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id_card: '001203045678' }),
    });
    record(
      sens.status === 401 || sens.status === 403,
      'Endpoint luu CCCD/The (/api/user/sensitive-info) duoc bao ve nghiem ngat',
      `HTTP ${sens.status} (ky vong: 401/403)`
    );

    const enc = encryptAES256GCM('001203045678');
    const dec = decryptAES256GCM(enc);
    const eq = timingSafeCompare('abc123', 'abc123') && !timingSafeCompare('abc123', 'abc124');
    record(
      enc.startsWith('v1:') && enc.split(':').length === 4 && dec === '001203045678' && eq,
      'Ma hoa AES-256-GCM (v1:iv:tag:ciphertext) + timingSafeCompare chong Timing Attack',
      `Ciphertext='${enc.slice(0, 32)}...', decrypt OK=${dec === '001203045678'}, timingSafe=${eq}`
    );
  }

  // OWASP #8: Failure to Restrict URL Access
  if (shouldRun(8)) {
    banner(
      'OWASP #8: Failure to Restrict URL Access',
      'backend/src/middlewares/security.js:39-64 | backend/src/middlewares/auth.js:89-108 | backend/src/routes/admin.routes.js:10 | backend/src/routes/merchant.routes.js:12'
    );

    for (const p of ['/.env', '/.git/config', '/package.json']) {
      const r = await req(p);
      record(
        r.status === 403,
        `Chan truy cap file he thong ${p}`,
        `HTTP ${r.status}, code=${r.json?.code || 'N/A'} (ky vong: 403 Forbidden)`
      );
    }

    const admin = await req('/api/admin/dashboard');
    record(
      admin.status === 401 || admin.status === 403,
      'Kiem soat phan quyen nghiem ngat tai /api/admin/dashboard',
      `HTTP ${admin.status} (ky vong: 401/403)`
    );
  }

  // OWASP #9: Insufficient Transport Layer Protection
  if (shouldRun(9)) {
    banner(
      'OWASP #9: Insufficient Transport Layer Protection',
      'backend/src/middlewares/security.js:93-136 | backend/src/app.js:43,47 | render.yaml'
    );

    const tlsHdr = await req('/api/health', { method: 'HEAD' });
    const hsts = tlsHdr.headers['strict-transport-security'] || '';
    const cacheCtrl = tlsHdr.headers['cache-control'] || '';

    record(Boolean(hsts), 'Bat HSTS (Strict-Transport-Security) bao ve ket noi HTTPS', `HSTS=${hsts || 'missing'}`);
    record(
      cacheCtrl.includes('no-store'),
      'Vo hieu hoa cache du lieu nhay cam (Cache-Control: no-store) tren /api/*',
      `Cache-Control=${cacheCtrl || 'missing'}`
    );

    if (baseUrl.startsWith('https://')) {
      const httpUrl = `http://${baseUrl.slice(8)}`;
      const redir = await req(httpUrl, { method: 'HEAD' });
      const loc = redir.headers['location'] || '';
      record(
        (redir.status === 301 || redir.status === 308) && loc.startsWith('https://'),
        `Tu dong chuyen huong HTTP -> HTTPS (${httpUrl})`,
        `HTTP ${redir.status}, Location=${loc || 'missing'}`
      );
    }
  }

  // OWASP #10: Unvalidated Redirects and Forwards
  if (shouldRun(10)) {
    banner(
      'OWASP #10: Unvalidated Redirects and Forwards',
      'backend/src/security/sanitize.js:91-119 | backend/src/app.js:106-120 | backend/src/routes/auth.routes.js:142-154 | backend/src/routes/payment.routes.js:81,153'
    );

    const evil1 = await req('/api/redirect?url=https://evil-phishing.com');
    record(
      evil1.status === 400 && evil1.json?.code === 'INVALID_REDIRECT_URL',
      'Chan Open Redirect sang domain la (https://evil-phishing.com)',
      `HTTP ${evil1.status}, code=${evil1.json?.code || 'N/A'} (ky vong: 400 INVALID_REDIRECT_URL)`
    );

    const evil2 = await req('/api/redirect?url=//evil-phishing.com');
    record(
      evil2.status === 400 && evil2.json?.code === 'INVALID_REDIRECT_URL',
      'Chan Protocol-Relative Open Redirect (//evil-phishing.com)',
      `HTTP ${evil2.status}, code=${evil2.json?.code || 'N/A'} (ky vong: 400 INVALID_REDIRECT_URL)`
    );
  }

  console.log(`\n${C.yellow}======================================================================${C.reset}`);
  const color = failCount === 0 ? C.green : C.red;
  console.log(`${color} TONG KET KIEM THU LIVE (${baseUrl}): PASS = ${passCount} | FAIL = ${failCount}${C.reset}`);
  console.log(`${C.yellow}======================================================================${C.reset}\n`);

  process.exit(failCount > 0 ? 1 : 0);
}

main();
