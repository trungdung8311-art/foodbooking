<?php
// api/auth/reset_password.php – AJAX: Xác minh email & đổi mật khẩu (Session-based)
require_once __DIR__ . '/../../config/database.php';

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    echo json_encode(['success' => false, 'message' => 'Invalid method']);
    exit;
}

$data = json_decode(file_get_contents('php://input'), true);
$step = $data['step'] ?? '';

// ─────────────────────────────────────────────────────────────
// STEP 1: Xác minh email – lưu vào Session tạm thời
// ─────────────────────────────────────────────────────────────
if ($step === 'verify') {
    $email = strtolower(trim($data['email'] ?? ''));

    if (empty($email) || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        echo json_encode(['success' => false, 'message' => 'Vui lòng nhập email hợp lệ.']);
        exit;
    }

    $stmt = $conn->prepare("SELECT id, full_name FROM users WHERE email = ? AND is_active = 1 LIMIT 1");
    $stmt->execute([$email]);
    $user = $stmt->fetch();

    if (!$user) {
        echo json_encode(['success' => false, 'message' => 'Email này chưa được đăng ký trong hệ thống.']);
        exit;
    }

    // Lưu email vào Session thay vì dùng DB token
    $_SESSION['reset_email']    = $email;
    $_SESSION['reset_verified'] = true;

    echo json_encode([
        'success' => true,
        'message' => 'Xác minh thành công! Chào ' . htmlspecialchars($user['full_name'], ENT_QUOTES, 'UTF-8'),
        'email'   => $email,
        // Trả về token giả để JS không lỗi (token logic đã chuyển sang Session)
        'token'   => '',
    ]);
    exit;
}

// ─────────────────────────────────────────────────────────────
// STEP 2: Đặt lại mật khẩu mới
// ─────────────────────────────────────────────────────────────
if ($step === 'reset') {
    // Kiểm tra Session xác minh
    if (empty($_SESSION['reset_email']) || empty($_SESSION['reset_verified'])) {
        echo json_encode([
            'success' => false,
            'message' => 'Phiên xác minh không tồn tại. Vui lòng xác minh email lại.'
        ]);
        exit;
    }

    $email       = $_SESSION['reset_email'];
    $newPassword = $data['new_password']     ?? '';
    $confirmPass = $data['confirm_password'] ?? '';

    if (empty($newPassword)) {
        echo json_encode(['success' => false, 'message' => 'Vui lòng nhập mật khẩu mới.']);
        exit;
    }

    // Validation: tối thiểu 8 ký tự, có cả chữ và số
    if (strlen($newPassword) < 8) {
        echo json_encode(['success' => false, 'message' => 'Mật khẩu phải có ít nhất 8 ký tự.']);
        exit;
    }
    if (!preg_match('/[a-zA-Z]/', $newPassword) || !preg_match('/[0-9]/', $newPassword)) {
        echo json_encode(['success' => false, 'message' => 'Mật khẩu phải chứa cả chữ cái và chữ số.']);
        exit;
    }
    if ($newPassword !== $confirmPass) {
        echo json_encode(['success' => false, 'message' => 'Mật khẩu xác nhận không khớp.']);
        exit;
    }

    // Lấy user từ DB theo email trong Session
    $stmt = $conn->prepare("SELECT id FROM users WHERE email = ? AND is_active = 1 LIMIT 1");
    $stmt->execute([$email]);
    $user = $stmt->fetch();

    if (!$user) {
        echo json_encode(['success' => false, 'message' => 'Tài khoản không tồn tại hoặc đã bị khoá.']);
        exit;
    }

    // Cập nhật mật khẩu mới bằng PDO
    $hash   = password_hash($newPassword, PASSWORD_DEFAULT);
    $stmtUp = $conn->prepare("UPDATE users SET password_hash = ? WHERE id = ?");
    $stmtUp->execute([$hash, $user['id']]);

    // Huỷ session xác minh sau khi đổi thành công
    unset($_SESSION['reset_email'], $_SESSION['reset_verified']);

    echo json_encode([
        'success' => true,
        'message' => 'Đổi mật khẩu thành công! Vui lòng đăng nhập lại.'
    ]);
    exit;
}

echo json_encode(['success' => false, 'message' => 'Thao tác không hợp lệ.']);
