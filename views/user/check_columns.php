<?php
require_once __DIR__ . '/../../config/database.php';

echo "<h2>Check user_vouchers columns</h2>";
$stmt = $conn->query("DESCRIBE user_vouchers");
$columns = $stmt->fetchAll();

echo "<table border='1'>";
echo "<tr><th>Field</th><th>Type</th><th>Null</th><th>Key</th><th>Default</th></tr>";
foreach ($columns as $col) {
    echo "<tr>";
    echo "<td>{$col['Field']}</td>";
    echo "<td>{$col['Type']}</td>";
    echo "<td>{$col['Null']}</td>";
    echo "<td>{$col['Key']}</td>";
    echo "<td>{$col['Default']}</td>";
    echo "</tr>";
}
echo "</table>";

// Check if used_at exists
$hasUsedAt = false;
foreach ($columns as $col) {
    if ($col['Field'] === 'used_at') {
        $hasUsedAt = true;
        break;
    }
}

if ($hasUsedAt) {
    echo "<p>✅ Column 'used_at' exists</p>";
} else {
    echo "<p>❌ Column 'used_at' NOT found - This is the problem!</p>";
    echo "<p>Run this SQL to fix:</p>";
    echo "<pre>ALTER TABLE user_vouchers ADD COLUMN used_at TIMESTAMP NULL DEFAULT NULL AFTER is_used;</pre>";
}
?>
