'use strict';

const mysql = require('mysql2/promise');
const config = require('./env');

let pool = null;

function buildPoolOptions() {
  const base = {
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    namedPlaceholders: false,
    timezone: '+07:00',
  };

  if (config.db.url) {
    const parsed = new URL(config.db.url);
    const useSsl =
      config.db.ssl ||
      parsed.searchParams.get('ssl') === 'true' ||
      parsed.searchParams.get('ssl-mode') === 'REQUIRED';

    return {
      ...base,
      host: parsed.hostname,
      port: parseInt(parsed.port || '3306', 10),
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, ''),
      ...(useSsl ? { ssl: { rejectUnauthorized: config.db.sslRejectUnauthorized } } : {}),
    };
  }

  return {
    ...base,
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    ...(config.db.ssl ? { ssl: { rejectUnauthorized: config.db.sslRejectUnauthorized } } : {}),
  };
}

function getPool() {
  if (!pool) {
    pool = mysql.createPool(buildPoolOptions());
  }
  return pool;
}

function setPool(customPool) {
  pool = customPool;
}

async function query(sql, params = []) {
  const [rows] = await getPool().execute(sql, params);
  return rows;
}

async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

async function withTransaction(callback) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await callback(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function ping() {
  const [rows] = await getPool().query('SELECT 1 AS ok');
  return rows[0] && rows[0].ok === 1;
}

async function closePool() {
  if (pool && typeof pool.end === 'function') {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  getPool,
  setPool,
  query,
  queryOne,
  withTransaction,
  ping,
  closePool,
};
