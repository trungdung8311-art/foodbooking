'use strict';

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../config/env');
const db = require('../config/db');
const { runSecurityMigrations } = require('./migrateSecurity');

async function initCloudDb() {
  console.log('[CloudDB] Checking database tables...');
  const tables = await db.query(
    `SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`
  );

  if (tables.length === 0) {
    console.log('[CloudDB] Importing base schema from database/schema.sql...');
    const schemaPath = path.resolve(__dirname, '../../../database/schema.sql');
    let sql = fs.readFileSync(schemaPath, 'utf8');
    sql = sql
      .replace(/^\s*CREATE\s+DATABASE\b[^;]*;/gim, '')
      .replace(/^\s*USE\s+`?cicafood`?\s*;/gim, '');

    let connOpts;
    if (config.db.url) {
      const parsed = new URL(config.db.url);
      connOpts = {
        host: parsed.hostname,
        port: parseInt(parsed.port || '3306', 10),
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        database: parsed.pathname.replace(/^\//, ''),
        multipleStatements: true,
        charset: 'utf8mb4',
        ...(config.db.ssl ? { ssl: { rejectUnauthorized: config.db.sslRejectUnauthorized } } : {}),
      };
    } else {
      connOpts = {
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.database,
        multipleStatements: true,
        charset: 'utf8mb4',
        ...(config.db.ssl ? { ssl: { rejectUnauthorized: config.db.sslRejectUnauthorized } } : {}),
      };
    }

    const conn = await mysql.createConnection(connOpts);
    try {
      await conn.query(sql);
      console.log('[CloudDB] Base schema imported successfully.');
    } finally {
      await conn.end();
    }
  } else {
    console.log('[CloudDB] Base tables already exist, skipping schema import.');
  }

  await runSecurityMigrations();
  console.log('[CloudDB] Database is ready for Production!');
}

initCloudDb()
  .then(async () => {
    await db.closePool();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('[CloudDB] Initialization failed:', err.message);
    await db.closePool();
    process.exit(1);
  });
