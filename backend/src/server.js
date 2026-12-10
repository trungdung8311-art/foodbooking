'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

const config = require('./config/env');
const db = require('./config/db');
const { createApp } = require('./app');

const app = createApp();
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_ENABLED = process.env.HTTPS_ENABLED === 'true';

let primaryServer;
let redirectServer = null;

if (HTTPS_ENABLED) {
  // Direct Native TLS Server (for local HTTPS testing or VPS without reverse proxy)
  const keyPath = path.resolve(
    __dirname,
    '../..',
    process.env.SSL_KEY_PATH || 'certs/key.pem'
  );
  const certPath = path.resolve(
    __dirname,
    '../..',
    process.env.SSL_CERT_PATH || 'certs/cert.pem'
  );

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    console.error(`[HTTPS] Missing TLS certificate files: ${keyPath} / ${certPath}`);
    process.exit(1);
  }

  const httpsPort = parseInt(process.env.HTTPS_PORT || '3443', 10);
  const tlsOptions = {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
    minVersion: 'TLSv1.2',
  };

  primaryServer = https.createServer(tlsOptions, app).listen(httpsPort, HOST, () => {
    console.log('========================================================');
    console.log('  Cicafood Node.js HTTPS Server (TLS 1.2+ / OWASP Top 10)');
    console.log(`  HTTPS URL: https://localhost:${httpsPort}`);
    console.log(`  Health:    https://localhost:${httpsPort}/api/health`);
    console.log('========================================================');
  });

  // Redirect HTTP -> HTTPS automatically
  redirectServer = http
    .createServer((req, res) => {
      const host = (req.headers.host || 'localhost').split(':')[0];
      res.writeHead(301, { Location: `https://${host}:${httpsPort}${req.url}` });
      res.end();
    })
    .listen(config.port, HOST, () => {
      console.log(`  HTTP Redirect: http://localhost:${config.port} -> https://localhost:${httpsPort}`);
    });
} else {
  // Standard Mode (Local dev & Render/Cloudflare where TLS terminates at Edge Proxy)
  primaryServer = app.listen(config.port, HOST, () => {
    console.log('========================================================');
    console.log('  Cicafood Node.js Server (OWASP Top 10 + HTTPS Proxy Ready)');
    console.log(`  Bind:        http://${HOST}:${config.port}`);
    console.log(`  App URL:     ${config.appUrl}`);
    console.log(`  Health:      ${config.appUrl}/api/health`);
    console.log(`  Environment: ${config.nodeEnv}`);
    console.log('========================================================');
  });
}

async function shutdown(signal) {
  console.log(`\n[Server] Received ${signal}. Shutting down gracefully...`);
  if (redirectServer) redirectServer.close();
  primaryServer.close(async () => {
    await db.closePool();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
