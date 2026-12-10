'use strict';

const db = require('../config/db');

async function addColumnIfMissing(table, column, definition) {
  const existing = await db.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (existing.length === 0) {
    await db.getPool().query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    console.log(`[Migration] Added ${table}.${column}`);
  }
}

async function runSecurityMigrations() {
  console.log('[Migration] Running Cicafood OWASP Top 10 schema migrations...');

  // Ensure users supports merchant role + OWASP #7 encrypted sensitive fields
  await db.getPool().query(`
    ALTER TABLE users
    MODIFY COLUMN role ENUM('customer', 'merchant', 'admin') NOT NULL DEFAULT 'customer'
  `);

  await addColumnIfMissing('users', 'province', "VARCHAR(100) DEFAULT 'TP. Hồ Chí Minh'");
  await addColumnIfMissing('users', 'reset_token', 'VARCHAR(128) DEFAULT NULL');
  await addColumnIfMissing('users', 'reset_token_expires', 'DATETIME DEFAULT NULL');
  await addColumnIfMissing('users', 'id_card_encrypted', 'TEXT DEFAULT NULL');
  await addColumnIfMissing('users', 'payment_card_encrypted', 'TEXT DEFAULT NULL');

  // Ensure reviews, restaurants, vouchers have required columns
  await addColumnIfMissing('reviews', 'is_visible', 'TINYINT(1) NOT NULL DEFAULT 1');
  await addColumnIfMissing('reviews', 'reply', 'TEXT DEFAULT NULL');
  await addColumnIfMissing('restaurants', 'owner_id', 'INT UNSIGNED DEFAULT NULL');
  await addColumnIfMissing('restaurants', 'province', "VARCHAR(100) DEFAULT 'TP. Hồ Chí Minh'");
  await addColumnIfMissing('vouchers', 'restaurant_id', 'INT UNSIGNED DEFAULT NULL');

  // OWASP #3: JWT Token Blacklist / Revocation table
  await db.getPool().query(`
    CREATE TABLE IF NOT EXISTS revoked_tokens (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      token_hash CHAR(64) NOT NULL UNIQUE,
      expires_at DATETIME NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_expires_at (expires_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  console.log('[Migration] OWASP Top 10 migrations completed successfully.');
}

if (require.main === module) {
  runSecurityMigrations()
    .then(async () => {
      await db.closePool();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('[Migration] Failed:', err.message);
      await db.closePool();
      process.exit(1);
    });
}

module.exports = { runSecurityMigrations };
