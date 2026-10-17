'use strict';

const https = require('https');
const fs = require('fs');
const path = require('path');

const { Pool } = require('pg');
const { createStorage } = require('./storage');
const { createRedis } = require('./redis');
const { buildApp } = require('./lib/app');

const PORT = process.env.PORT || 3003;
const HTTPS_PORT = process.env.HTTPS_PORT || 3443;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  connectionTimeoutMillis: 10000,
});

const UPLOADS_DIR = path.join(__dirname, 'uploads');
const storage = createStorage({ dir: UPLOADS_DIR });
const cache = createRedis({
  url: process.env.REDIS_URL,
  prefix: process.env.REDIS_PREFIX,
});

const app = buildApp({
  pool,
  cache,
  storage,
  PORT,
  HTTPS_PORT,
});

const httpServer = app.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP  : ${PORT}`);
});

let httpsServer;
const certFile = path.join(__dirname, 'certs', 'cert.pem');
const keyFile = path.join(__dirname, 'certs', 'key.pem');
if (fs.existsSync(certFile) && fs.existsSync(keyFile)) {
  httpsServer = https.createServer(
    { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) },
    app
  );
  httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
    console.log(`HTTPS : ${HTTPS_PORT}`);
  });
} else {
  console.warn(`HTTPS сертификат не найден (${certFile}), HTTPS отключён`);
}

module.exports = { app, pool, cache, storage, httpServer, httpsServer };
