# BẢN ĐỒ BẢO MẬT 10 MỤC OWASP & HƯỚNG DẪN KIỂM THỬ — CICAFOOD

Tài liệu này ánh xạ chính xác **10/10 phân nhóm lỗ hổng bảo mật ứng dụng web (OWASP)** sang đúng **thư mục, file, tên hàm, số dòng mã nguồn** trong dự án Cicafood, kèm hướng dẫn **test trực tiếp trên web live (`https://cicaicom.online`)** và **test tự động trên mã nguồn (`npm test`)**.

---

## 0. Tổng quan kiến trúc thư mục bảo mật

```text
foodbooking/
├── render.yaml                          # Cấu hình deploy HTTPS & Auto-Deploy trên Render
├── test_live_owasp.ps1                  # Script PowerShell test trực tiếp 10 mục lên web live / localhost
├── BAO_MAT_10_MUC_OWASP.md              # File hướng dẫn này
└── backend/
    ├── src/
    │   ├── app.js                       # Nơi lắp đặt toàn bộ chuỗi middleware bảo mật (dòng 36-67, 106-120)
    │   ├── server.js                    # Khởi chạy HTTP / Native TLS HTTPS
    │   ├── config/
    │   │   ├── env.js                   # Quản lý biến môi trường, JWT/AES secret, CORS/Redirect whitelist
    │   │   └── db.js                    # MySQL2 Pool (100% Parameterized Queries + DB_SSL)
    │   ├── middlewares/
    │   │   ├── security.js              # Middleware lõi cho OWASP #1, #2, #3, #5, #6, #8, #9
    │   │   ├── auth.js                  # JWT Verification, Token Blacklist check (#3) & RBAC (#8)
    │   │   ├── validate.js              # Kiểm tra schema đầu vào bằng Zod
    │   │   └── errorHandler.js          # Xử lý lỗi tập trung, ẩn stack trace ở Production (#6)
    │   ├── security/
    │   │   ├── sanitize.js              # Chặn NoSQL/SQL Injection (#1), lọc XSS (#2), Whitelist Redirect (#10)
    │   │   ├── crypto.js                # Mã hóa AES-256-GCM, timingSafeEqual, HMAC-SHA512, bcrypt (#7)
    │   │   └── tokenBlacklist.js        # Thu hồi JWT ngay khi đăng xuất (Memory + bảng revoked_tokens) (#3)
    │   ├── routes/
    │   │   ├── auth.routes.js           # Login Rate Limit, JWT 15m, Logout Blacklist (#3), Reset timingSafe (#7), Redirect (#10)
    │   │   ├── orders.routes.js         # Chống IDOR đơn hàng — FORBIDDEN_IDOR (#4)
    │   │   ├── user.routes.js           # Chống IDOR hồ sơ (#4), Mã hóa AES-256-GCM CCCD/Thẻ (#7)
    │   │   ├── merchant.routes.js       # Phân quyền Merchant (#8) & kiểm tra sở hữu quán (#4)
    │   │   ├── admin.routes.js          # Phân quyền Admin chặt chẽ /api/admin/* (#8)
    │   │   ├── payment.routes.js        # Chống IDOR thanh toán (#4), Whitelist Redirect VNPay (#10)
    │   │   └── restaurants.routes.js    # Parameterized Query & Whitelist SORT_MAP chống SQLi (#1)
    │   └── services/
    │       └── vnpayService.js          # Ký & đối chiếu chữ ký VNPay HMAC-SHA512 bằng timingSafeCompare (#7)
    ├── public/
    │   ├── index.html                   # Nạp DOMPurify (/vendor/purify.min.js) (#2)
    │   └── app.js                       # Sanitize HTML bằng DOMPurify (#2) & tự gắn X-CSRF-Token (#5)
    └── tests/
        └── security.test.mjs            # Bộ test tự động 24 ca kiểm thử cho đủ 10 mục OWASP
```

### Lệnh chạy nhanh

```powershell
# 1. Test trực tiếp cả 10 mục lên web live (https://cicaicom.online)
cd d:\xampp\htdocs\foodbooking
.\test_live_owasp.ps1

# 2. Test riêng 1 mục cụ thể trên web live (ví dụ mục 1 hoặc mục 8)
.\test_live_owasp.ps1 -Item 1
.\test_live_owasp.ps1 -Item 8

# 3. Test trực tiếp lên server chạy ở máy local (localhost:3000)
.\test_live_owasp.ps1 -BaseUrl http://localhost:3000

# 4. Chạy bộ test tự động 24 test case trên mã nguồn local
cd d:\xampp\htdocs\foodbooking\backend
npm test
```

---

## 1. OWASP #1 — Injection (SQL Injection & NoSQL Injection)

### Cơ chế phòng vệ
- Middleware toàn cục kiểm tra `req.body`, `req.query`, `req.params` trước khi vào route, chặn lập tức các toán tử NoSQL (`$ne`, `$gt`, `$where`, `$regex`, ...) và mẫu tấn công SQL Injection (`' OR 1=1--`, `UNION SELECT`, `DROP TABLE`, ...) → trả mã `400 Bad Request` (`NOSQL_INJECTION_BLOCKED` / `SQL_INJECTION_BLOCKED`).
- 100% truy vấn MySQL dùng **Parameterized Query (`?`)** qua `mysql2/promise` và **Whitelist `SORT_MAP`** cho mệnh đề `ORDER BY`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Kích hoạt middleware | `backend/src/app.js` (**dòng 56**) | `app.use(injectionGuard)` |
| Middleware chặn | `backend/src/middlewares/security.js` (**dòng 138–160**) | Hàm `injectionGuard` |
| Bộ phát hiện payload | `backend/src/security/sanitize.js` (**dòng 22–60**) | `containsNoSqlInjection`, `containsSqlInjection` |
| Whitelist `ORDER BY` | `backend/src/routes/restaurants.routes.js` (**dòng 15–22, 122**) | `SORT_MAP[sortKey]` + Parameterized Query |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 289–338**) | 3 ca kiểm thử `[OWASP #1]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 1`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #1\]" tests/security.test.mjs`
- **Test thủ công (`curl.exe`):**
  ```powershell
  curl.exe -i -X POST https://cicaicom.online/api/auth/login -H "Content-Type: application/json" -d "{\"account\":{\"$ne\":null},\"password\":\"123456\"}"
  curl.exe -i "https://cicaicom.online/api/restaurants?q=' OR 1=1--"
  ```
  → **Kết quả mong đợi:** HTTP `400 Bad Request` (`NOSQL_INJECTION_BLOCKED` / `SQL_INJECTION_BLOCKED`) từ Backend Express (hoặc HTTP `403` nếu Cloudflare WAF chặn trước ở tầng Edge).

---

## 2. OWASP #2 — Cross-Site Scripting (XSS)

### Cơ chế phòng vệ
- **Backend:** Middleware `xssSanitizer` tự động gỡ bỏ thẻ nguy hiểm (`<script>`, `<iframe>`, `<svg onload=...>`, event handler `on*=`) và lược đồ `javascript:` trước khi dữ liệu đi vào controller/CSDL.
- **Frontend:** Server cung cấp thư viện **DOMPurify** nội bộ tại `/vendor/purify.min.js`; mọi đoạn HTML render ra DOM đều đi qua `DOMPurify.sanitize(...)`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Kích hoạt middleware & DOMPurify | `backend/src/app.js` (**dòng 59, 64–68**) | `app.use(xssSanitizer)` và route `/vendor/purify.min.js` |
| Middleware làm sạch | `backend/src/middlewares/security.js` (**dòng 162–173**) | Hàm `xssSanitizer` |
| Hàm lọc chuỗi XSS | `backend/src/security/sanitize.js` (**dòng 63–88**) | `sanitizeXssString`, `sanitizeXssObject` |
| Tích hợp Frontend | `backend/public/index.html` (**dòng 10**) & `backend/public/app.js` (**dòng 5, 30–48**) | Tải DOMPurify và hàm `setSafeHTML` |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 340–379**) | 3 ca kiểm thử `[OWASP #2]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 2`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #2\]" tests/security.test.mjs`
- **Test thủ công:**
  - `curl.exe -I https://cicaicom.online/vendor/purify.min.js` → HTTP `200 OK`.
  - Đăng nhập trên web → vào **Tài khoản** → đổi tên thành `<script>alert(1)</script>Nguyen An` → lưu xong thẻ `<script>` bị loại sạch, không bật popup.

---

## 3. OWASP #3 — Broken Authentication and Session Management

### Cơ chế phòng vệ
- **JWT thời hạn ngắn:** Access Token ký HS256 với thời hạn mặc định `15m`, lưu kèm cookie `HttpOnly`, `SameSite=Lax`, `Secure` (ở production).
- **Mật khẩu băm `bcrypt`:** Hỗ trợ cả mật khẩu mới và hash `$2y$` tương thích PHP cũ.
- **Token Blacklist (Thu hồi phiên ngay khi đăng xuất):** Khi gọi `POST /api/auth/logout`, SHA-256 của JWT được ghi vào cache RAM + bảng MySQL `revoked_tokens`. Token cũ gửi lại lập tức bị từ chối `401`.
- **Chống Brute-force:** Rate Limiter giới hạn số lần thử đăng nhập sai trên `POST /api/auth/login`, vượt ngưỡng trả `429 Too Many Requests`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Xác thực JWT & kiểm tra Blacklist | `backend/src/middlewares/auth.js` (**dòng 19–87**) | Hàm `requireAuth` |
| Rate Limiting đăng nhập | `backend/src/middlewares/security.js` (**dòng 175–190**) | Hàm `createLoginRateLimiter` |
| Quản lý Token Blacklist | `backend/src/security/tokenBlacklist.js` (**dòng 16–54**) | `revokeToken`, `isTokenRevoked` |
| Route Login & Logout | `backend/src/routes/auth.routes.js` (**dòng 25, 138, 217, 231**) | Áp `loginLimiter`, thu hồi token khi logout |
| Băm mật khẩu bcrypt | `backend/src/security/crypto.js` (**dòng 82–91**) | `hashPassword`, `verifyPassword` |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 381–442**) | 3 ca kiểm thử `[OWASP #3]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 3`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #3\]" tests/security.test.mjs`
- **Test thủ công:**
  - Gửi JWT giả hoặc JWT đã logout vào `GET https://cicaicom.online/api/auth/me` → HTTP `401 Unauthorized`.
  - Gửi đăng nhập sai mật khẩu liên tiếp nhiều lần → HTTP `429 Too Many Requests` kèm header `RateLimit-Remaining`.

---

## 4. OWASP #4 — Insecure Direct Object References (IDOR)

### Cơ chế phòng vệ
- Trước khi trả dữ liệu hoặc cho sửa/hủy bất kỳ tài nguyên nào (đơn hàng, thanh toán, hồ sơ cá nhân, tài nguyên quán), backend luôn đối chiếu quyền sở hữu: `resource.user_id === req.user.id` (hoặc chủ quán tương ứng / `admin`). Nếu cố tình đổi ID sang bản ghi người khác → trả `403 Forbidden` (`FORBIDDEN_IDOR`).

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Chống IDOR đơn hàng | `backend/src/routes/orders.routes.js` (**dòng 38, 280–289, 311–320**) | Kiểm tra chủ sở hữu trước khi xem chi tiết hoặc hủy đơn (`FORBIDDEN_IDOR`) |
| Chống IDOR hồ sơ cá nhân | `backend/src/routes/user.routes.js` (**dòng 55, 102–111**) | Chặn xem `/api/user/profile/:id` của người khác (`FORBIDDEN_IDOR`) |
| Chống IDOR thanh toán | `backend/src/routes/payment.routes.js` (**dòng 25, 37–46**) | Chặn khởi tạo thanh toán cho đơn của người khác (`FORBIDDEN_IDOR`) |
| Kiểm tra sở hữu quán | `backend/src/routes/merchant.routes.js` (**dòng 12–30**) | Chỉ chủ nhà hàng được sửa quán/menu/đơn của quán mình |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 444–490**) | 2 ca kiểm thử `[OWASP #4]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 4`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #4\]" tests/security.test.mjs`
- **Test thủ công:** Đăng nhập tài khoản A, lấy Bearer token rồi gọi `GET https://cicaicom.online/api/user/profile/<id_nguoi_B>` hoặc `GET https://cicaicom.online/api/orders/<order_id_nguoi_B>` → HTTP `403 Forbidden` (`FORBIDDEN_IDOR`).

---

## 5. OWASP #5 — Cross-Site Request Forgery (CSRF)

### Cơ chế phòng vệ
- **Double Submit CSRF Token:** Server cấp token qua `GET /api/auth/csrf-token` (đồng thời gán cookie `csrf_token`). Mọi request thay đổi trạng thái (`POST`, `PUT`, `PATCH`, `DELETE`) bắt buộc phải có header `X-CSRF-Token` khớp chính xác với cookie `csrf_token` (so sánh bằng `timingSafeCompare`).
- **Kiểm tra `Origin` / `Referer`:** Chặn mọi request thay đổi dữ liệu xuất phát từ domain lạ ngoài danh sách whitelist (`ORIGIN`).

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Kích hoạt middleware | `backend/src/app.js` (**dòng 62**) | `app.use(csrfProtection)` |
| Cấp & kiểm tra CSRF | `backend/src/middlewares/security.js` (**dòng 192–250**) | `issueCsrfToken`, `isOriginAllowed`, `csrfProtection` |
| Frontend tự gắn token | `backend/public/app.js` (**dòng 123, 134**) | Tự động chèn header `X-CSRF-Token` cho mọi request |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 492–545**) | 3 ca kiểm thử `[OWASP #5]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 5`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #5\]" tests/security.test.mjs`
- **Test thủ công (`curl.exe`):**
  ```powershell
  curl.exe -i -X PUT https://cicaicom.online/api/user/profile -H "Origin: https://evil-attacker.com" -H "Content-Type: application/json" -d "{\"full_name\":\"Hacker\"}"
  ```
  → **Kết quả mong đợi:** HTTP `403 Forbidden` (`CORS_FORBIDDEN`, `CSRF_ORIGIN_INVALID`, hoặc `CSRF_TOKEN_INVALID`).

---

## 6. OWASP #6 — Security Misconfiguration

### Cơ chế phòng vệ
- Dùng **Helmet** và `app.disable('x-powered-by')` để ẩn thông tin công nghệ server (`X-Powered-By: Express`).
- Thiết lập đầy đủ các HTTP Security Headers chuẩn:
  - `Content-Security-Policy` (CSP)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: SAMEORIGIN` (chống Clickjacking)
- Xử lý lỗi tập trung (`errorHandler`) ẩn stack trace ở môi trường Production.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Tắt `X-Powered-By` & bật Helmet | `backend/src/app.js` (**dòng 36, 45–46**) | `app.disable('x-powered-by')`, `app.use(helmetMiddleware)` |
| Cấu hình Helmet & CSP | `backend/src/middlewares/security.js` (**dòng 66–91**) | `helmetMiddleware` |
| Ẩn stack trace lỗi | `backend/src/middlewares/errorHandler.js` (**toàn bộ file**) | Trả JSON lỗi an toàn, không lộ đường dẫn hệ thống |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 547–558**) | 1 ca kiểm thử `[OWASP #6]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 6`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #6\]" tests/security.test.mjs`
- **Test thủ công (`curl.exe`):**
  ```powershell
  curl.exe -I https://cicaicom.online/api/health
  ```
  → **Kết quả mong đợi:** Không thấy `X-Powered-By`; có đủ `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`.

---

## 7. OWASP #7 — Insecure Cryptographic Storage

### Cơ chế phòng vệ
- **Mã hóa AES-256-GCM (Authenticated Encryption):** Số CCCD (`id_card_encrypted`) và số thẻ thanh toán (`payment_card_encrypted`) được mã hóa bằng AES-256-GCM với IV ngẫu nhiên 12 bytes và AuthTag 16 bytes (phát hiện ngay nếu bản mã trong DB bị sửa đổi). Giao diện chỉ trả dạng che (`********1234`).
- **Chống Timing Attack:** So sánh token đặt lại mật khẩu, CSRF token và chữ ký thanh toán VNPay HMAC-SHA512 bằng `crypto.timingSafeEqual`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Thư viện mật mã lõi | `backend/src/security/crypto.js` (**dòng 18–80**) | `encryptAES256GCM`, `decryptAES256GCM`, `maskSensitiveValue`, `hmacSha512`, `timingSafeCompare` |
| API lưu/đọc CCCD & thẻ | `backend/src/routes/user.routes.js` (**dòng 70–74, 148–160**) | Mã hóa trước khi lưu DB và giải mã + che khi hiển thị |
| So sánh token reset mật khẩu | `backend/src/routes/auth.routes.js` (**dòng 275–288**) | `timingSafeCompare(sha256(token), user.reset_token)` |
| Xác thực chữ ký VNPay | `backend/src/services/vnpayService.js` (**dòng 4, 108**) | Kiểm tra HMAC-SHA512 bằng `timingSafeCompare` |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 560–619**) | 3 ca kiểm thử `[OWASP #7]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 7`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #7\]" tests/security.test.mjs`
- **Test thủ công:** Đăng nhập web → **Tài khoản → Lưu thông tin nhạy cảm (CCCD / Thẻ)** → kiểm tra trong CSDL bảng `users` thấy lưu dạng mã hóa `v1:iv:tag:ciphertext`, không có số thật.

---

## 8. OWASP #8 — Failure to Restrict URL Access

### Cơ chế phòng vệ
- **Chặn truy cập file/thư mục hệ thống:** Middleware `restrictSensitiveUrls` chạy ngay đầu chuỗi xử lý, chặn tuyệt đối các đường dẫn `/.env`, `/.git`, `/config`, `/package.json`, `/*.sql`, `/*.bak`, `/node_modules` → trả `403 Forbidden` (`ACCESS_DENIED`).
- **Kiểm soát phân quyền RBAC chặt chẽ:** Toàn bộ `/api/admin/*` yêu cầu vai trò `admin`; `/api/merchant/*` yêu cầu `merchant` hoặc `admin` qua middleware `requireRole(...)`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Chặn file hệ thống đầu tiên | `backend/src/app.js` (**dòng 40**) | `app.use(restrictSensitiveUrls)` |
| Danh sách mẫu URL cấm | `backend/src/middlewares/security.js` (**dòng 39–64**) | Hàm `restrictSensitiveUrls` |
| Middleware phân quyền RBAC | `backend/src/middlewares/auth.js` (**dòng 89–108**) | Hàm `requireRole(...allowedRoles)` |
| Bảo vệ tuyến Admin & Merchant | `backend/src/routes/admin.routes.js` (**dòng 10**), `backend/src/routes/merchant.routes.js` (**dòng 12**) | `router.use(requireAuth, requireRole(...))` |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 621–662**) | 2 ca kiểm thử `[OWASP #8]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 8`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #8\]" tests/security.test.mjs`
- **Test thủ công (`curl.exe`):**
  ```powershell
  curl.exe -i https://cicaicom.online/.env
  curl.exe -i https://cicaicom.online/.git/config
  curl.exe -i https://cicaicom.online/package.json
  curl.exe -i https://cicaicom.online/api/admin/dashboard
  ```
  → **Kết quả mong đợi:** Các file hệ thống trả `403 Forbidden`; `/api/admin/dashboard` trả `401` (chưa đăng nhập) hoặc `403` (tài khoản thường).

---

## 9. OWASP #9 — Insufficient Transport Layer Protection

### Cơ chế phòng vệ
- **Hạ tầng HTTPS/TLS toàn trình:** Tên miền `https://cicaicom.online` chạy qua **Cloudflare SSL/TLS Full (strict)** kết hợp chứng chỉ TLS trên **Render** và hỗ trợ **DB_SSL** tới Railway MySQL.
- **Ép chuyển hướng HTTPS (`301`):** Middleware `enforceHttpsRedirect` phát hiện kết nối HTTP qua header `X-Forwarded-Proto` và tự động chuyển hướng `301` sang `https://`.
- **HSTS & Tắt Cache dữ liệu nhạy cảm:** Gửi header `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload` và `Cache-Control: no-store, no-cache, must-revalidate, private` cho mọi route `/api/*`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Kích hoạt HTTPS Redirect & No-Cache | `backend/src/app.js` (**dòng 43, 47**) | `app.use(enforceHttpsRedirect)`, `app.use(enforceTlsAndNoCache)` |
| Logic ép HTTPS, HSTS, No-Cache | `backend/src/middlewares/security.js` (**dòng 93–136**) | `enforceHttpsRedirect`, `enforceTlsAndNoCache` |
| Hỗ trợ Native TLS & DB SSL | `backend/src/server.js`, `backend/src/config/db.js`, `render.yaml` | Chạy TLS, bật `DB_SSL="true"` |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 664–707**) | 2 ca kiểm thử `[OWASP #9]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 9`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #9\]" tests/security.test.mjs`
- **Test thủ công (`curl.exe`):**
  ```powershell
  curl.exe -I http://cicaicom.online
  curl.exe -I https://cicaicom.online/api/health
  ```
  → **Kết quả mong đợi:** `http://` trả `301` chuyển sang `https://cicaicom.online/`; `https://.../api/health` có `Strict-Transport-Security` và `Cache-Control: no-store, no-cache...`.

---

## 10. OWASP #10 — Unvalidated Redirects and Forwards

### Cơ chế phòng vệ
- Mọi tham số chuyển hướng (`url`, `redirectUrl`, `redirect`) tại `/api/redirect`, đăng nhập (`POST /api/auth/login`) và thanh toán VNPay (`/api/payment/vnpay/*`) đều phải đi qua hàm `validateRedirectUrl(...)`.
- Chỉ cho phép đường dẫn nội bộ hợp lệ (`/orders`, `/profile`, ...) hoặc các domain nằm trong danh sách trắng `ALLOWED_REDIRECT_ORIGINS`; chặn tuyệt đối domain lạ, protocol-relative (`//evil.com`) và `javascript:`.

### Vị trí trong mã nguồn
| Thành phần | File & Dòng | Chức năng |
|---|---|---|
| Hàm kiểm duyệt Whitelist | `backend/src/security/sanitize.js` (**dòng 91–119**) | Hàm `validateRedirectUrl` |
| Danh sách domain cho phép | `backend/src/config/env.js` & `render.yaml` (**dòng 18–19**) | `ALLOWED_REDIRECT_ORIGINS` |
| Endpoint `/api/redirect` | `backend/src/app.js` (**dòng 106–120**) | Chặn redirect ra ngoài, trả `400 INVALID_REDIRECT_URL` |
| Redirect sau Login & VNPay | `backend/src/routes/auth.routes.js` (**dòng 142–154**), `backend/src/routes/payment.routes.js` (**dòng 81, 153**) | Kiểm duyệt URL trước khi chuyển hướng |
| Bộ test tự động | `backend/tests/security.test.mjs` (**dòng 709–755**) | 2 ca kiểm thử `[OWASP #10]` |

### Cách test
- **Test live bằng script:** `.\test_live_owasp.ps1 -Item 10`
- **Test tự động:** `cd backend; node --test --test-name-pattern="\[OWASP #10\]" tests/security.test.mjs`
- **Test thủ công (`curl.exe`):**
  ```powershell
  curl.exe -i "https://cicaicom.online/api/redirect?url=https://evil-phishing.com"
  curl.exe -i "https://cicaicom.online/api/redirect?url=//evil-phishing.com"
  ```
  → **Kết quả mong đợi:** HTTP `400 Bad Request` (`INVALID_REDIRECT_URL`), không bao giờ chuyển hướng (`Location`) sang domain lạ.
