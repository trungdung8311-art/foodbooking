<?php
// api/search/autocomplete.php - API gợi ý tìm kiếm (autocomplete)
require_once __DIR__ . '/../../config/database.php';
header('Content-Type: application/json; charset=utf-8');

$query = trim($_GET['q'] ?? '');

if (strlen($query) < 2) {
    echo json_encode(['success' => false, 'message' => 'Query too short']);
    exit;
}

$searchPattern = "%{$query}%";

// Tìm nhà hàng (tối đa 5 kết quả)
$stmtRestaurants = $conn->prepare("
    SELECT 
        r.id,
        r.name,
        r.image,
        r.rating,
        r.delivery_time,
        r.delivery_fee,
        c.name AS category_name,
        c.icon AS category_icon,
        'restaurant' AS type
    FROM restaurants r
    LEFT JOIN categories c ON r.category_id = c.id
    WHERE r.is_open = 1 
    AND (r.name LIKE ? OR r.description LIKE ?)
    ORDER BY r.rating DESC, r.total_reviews DESC
    LIMIT 5
");
$stmtRestaurants->execute([$searchPattern, $searchPattern]);
$restaurants = $stmtRestaurants->fetchAll(PDO::FETCH_ASSOC);

// Tìm món ăn (tối đa 5 kết quả)
$stmtItems = $conn->prepare("
    SELECT 
        mi.id,
        mi.name,
        mi.image,
        mi.price,
        mi.original_price,
        r.id AS restaurant_id,
        r.name AS restaurant_name,
        r.rating AS restaurant_rating,
        'menu_item' AS type
    FROM menu_items mi
    JOIN restaurants r ON mi.restaurant_id = r.id
    WHERE mi.is_available = 1 
    AND r.is_open = 1
    AND mi.name LIKE ?
    ORDER BY mi.is_best_seller DESC, r.rating DESC
    LIMIT 5
");
$stmtItems->execute([$searchPattern]);
$menuItems = $stmtItems->fetchAll(PDO::FETCH_ASSOC);

// Merge và format kết quả
$results = [
    'restaurants' => $restaurants,
    'menu_items' => $menuItems,
    'total' => count($restaurants) + count($menuItems)
];

echo json_encode([
    'success' => true,
    'query' => $query,
    'results' => $results
]);
