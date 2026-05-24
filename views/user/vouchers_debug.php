<?php
// Debug file để tìm lỗi vouchers.php
error_reporting(E_ALL);
ini_set('display_errors', 1);

echo "<h1>Debug Vouchers Page</h1>";

// Test 1: Database connection
echo "<h2>1. Test Database Connection</h2>";
try {
    require_once __DIR__ . '/../../config/database.php';
    echo "✅ Database connected<br>";
    echo "Database name: " . DB_NAME . "<br>";
} catch (Exception $e) {
    echo "❌ Database error: " . $e->getMessage() . "<br>";
    die();
}

// Test 2: Check login
echo "<h2>2. Check Login Status</h2>";
if (isset($_SESSION['user_id'])) {
    echo "✅ User logged in: ID = " . $_SESSION['user_id'] . "<br>";
    $userId = (int)$_SESSION['user_id'];
} else {
    echo "❌ User not logged in<br>";
    echo "<a href='/foodbooking/views/auth/login.php'>Login here</a><br>";
    die();
}

// Test 3: Check tables exist
echo "<h2>3. Check Tables</h2>";
try {
    $tables = ['users', 'vouchers', 'user_vouchers', 'restaurants'];
    foreach ($tables as $table) {
        $stmt = $conn->query("SHOW TABLES LIKE '$table'");
        if ($stmt->rowCount() > 0) {
            echo "✅ Table '$table' exists<br>";
        } else {
            echo "❌ Table '$table' NOT found<br>";
        }
    }
} catch (Exception $e) {
    echo "❌ Error checking tables: " . $e->getMessage() . "<br>";
}

// Test 4: Check vouchers table structure
echo "<h2>4. Check Vouchers Table Structure</h2>";
try {
    $stmt = $conn->query("DESCRIBE vouchers");
    $columns = $stmt->fetchAll(PDO::FETCH_COLUMN);
    echo "Columns: " . implode(', ', $columns) . "<br>";
    
    if (in_array('restaurant_id', $columns)) {
        echo "✅ Column 'restaurant_id' exists<br>";
    } else {
        echo "❌ Column 'restaurant_id' NOT found<br>";
    }
} catch (Exception $e) {
    echo "❌ Error: " . $e->getMessage() . "<br>";
}

// Test 5: Query active vouchers
echo "<h2>5. Test Query Active Vouchers</h2>";
try {
    $sql = "
        SELECT uv.*, v.code, v.name, v.description, v.type, v.value, v.max_discount, v.min_order, v.end_date,
               r.name AS restaurant_name, r.id AS restaurant_id, r.image AS restaurant_image
        FROM user_vouchers uv
        JOIN vouchers v ON uv.voucher_id = v.id
        LEFT JOIN restaurants r ON v.restaurant_id = r.id
        WHERE uv.user_id = ? AND uv.is_used = 0 AND v.end_date >= CURDATE() AND v.is_active = 1
        ORDER BY uv.created_at DESC
    ";
    
    $stmt = $conn->prepare($sql);
    $stmt->execute([$userId]);
    $vouchers = $stmt->fetchAll();
    
    echo "✅ Query executed successfully<br>";
    echo "Found " . count($vouchers) . " active vouchers<br>";
    
    if (count($vouchers) > 0) {
        echo "<pre>";
        print_r($vouchers);
        echo "</pre>";
    }
} catch (Exception $e) {
    echo "❌ Query error: " . $e->getMessage() . "<br>";
    echo "SQL: " . $sql . "<br>";
}

// Test 6: Count all vouchers
echo "<h2>6. Count All Vouchers</h2>";
try {
    $stmt = $conn->query("SELECT COUNT(*) FROM vouchers");
    $count = $stmt->fetchColumn();
    echo "Total vouchers in database: $count<br>";
    
    $stmt = $conn->query("SELECT COUNT(*) FROM user_vouchers WHERE user_id = $userId");
    $count = $stmt->fetchColumn();
    echo "User's vouchers: $count<br>";
} catch (Exception $e) {
    echo "❌ Error: " . $e->getMessage() . "<br>";
}

echo "<hr>";
echo "<h2>✅ All tests completed!</h2>";
echo "<a href='/foodbooking/views/user/vouchers.php'>Try vouchers.php again</a>";
?>
