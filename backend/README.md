# Cicafood — Node.js Backend & OWASP Top 10 Defense Suite

Hệ thống đặt đồ ăn trực tuyến **Cicafood** được chuyển sang kiến trúc **Node.js + Express + MySQL2**, giữ đầy đủ chức năng gốc (Khách hàng, Chủ quán Merchant, Quản trị Admin) và tích hợp trọn vẹn **10 kỹ thuật phòng vệ theo chuẩn OWASP Top 10**.

## 1. Cài đặt & Khởi chạy

```bash
cd d:\xampp\htdocs\foodbooking\backend
npm install

# Cập nhật cột mã hóa & bảng thu hồi token vào database cicafood
npm run migrate:security

# Khởi động server (Web App + API tại http://localhost:3000)
npm start
```

## 2. Chạy Kiểm thử Tự động (OWASP Top 10)

```bash
# Chạy toàn bộ 24 ca kiểm thử độc lập cho 10 lớp OWASP Top 10 (hiển thị thời gian ms)
npm test

# Chạy Live E2E test trực tiếp với MySQL cicafood thật
node tests/live_e2e.js
```

## 3. Danh sách 10 kỹ thuật phòng vệ OWASP Top 10 đã triển khai

| # | Lỗ hổng OWASP | Kỹ thuật phòng vệ triển khai | File chính |
|---|---|---|---|
| **1** | **Injection** | Middleware chặn toán tử NoSQL (`$ne`, `$gt`, `$where`, ...) & mẫu SQLi + 100% Parameterized Queries | `src/middlewares/security.js`, `src/security/sanitize.js`, `src/config/db.js` |
| **2** | **XSS** | DOMPurify ở Frontend (`/vendor/purify.min.js`) + làm sạch HTML tag & `javascript:` URL ở Backend trước khi lưu DB | `public/app.js`, `src/middlewares/security.js`, `src/security/sanitize.js` |
| **3** | **Broken Authentication & Session** | JWT Access Token ngắn hạn (15p), Token Blacklist/Revocation khi logout (`revoked_tokens`), Rate-limiting chống Brute-force trên `/api/auth/login` | `src/routes/auth.routes.js`, `src/middlewares/auth.js`, `src/security/tokenBlacklist.js` |
| **4** | **IDOR** | Ownership Authorization kiểm tra quyền sở hữu trước khi xem/sửa/hủy đơn hàng, hồ sơ cá nhân, tài nguyên nhà hàng | `src/routes/orders.routes.js`, `src/routes/user.routes.js`, `src/routes/merchant.routes.js` |
| **5** | **CSRF** | Double Submit CSRF Token (`csrf_token` cookie + `X-CSRF-Token` header) & kiểm tra `Origin`/`Referer` cho `POST`, `PUT`, `PATCH`, `DELETE` | `src/middlewares/security.js`, `public/app.js` |
| **6** | **Security Misconfiguration** | Helmet ẩn `X-Powered-By`, bật CSP, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN` | `src/middlewares/security.js` |
| **7** | **Cryptographic Storage** | Mã hóa dữ liệu nhạy cảm (số CCCD, thẻ thanh toán) bằng **AES-256-GCM** + so sánh hằng thời gian `crypto.timingSafeEqual` | `src/security/crypto.js`, `src/routes/user.routes.js`, `src/services/vnpayService.js` |
| **8** | **Restrict URL Access** | Chặn truy cập trái phép file hệ thống (`.env`, `.git`, `/config`, `package.json`, `*.sql`) trả `403` + kiểm soát role chặt chẽ trên `/api/admin` & `/api/merchant` | `src/middlewares/security.js`, `src/middlewares/auth.js`, `src/routes/admin.routes.js` |
| **9** | **Transport Layer Security & Cache** | Bật HSTS (`Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`) + `Cache-Control: no-store, no-cache` trên `/api/*` | `src/middlewares/security.js` |
| **10** | **Unvalidated Redirects & Forwards** | Whitelist URL chuyển hướng sau đăng nhập, sau thanh toán VNPay và `/api/redirect`, chặn tuyệt đối domain lạ | `src/security/sanitize.js`, `src/app.js`, `src/routes/auth.routes.js`, `src/routes/payment.routes.js` |
