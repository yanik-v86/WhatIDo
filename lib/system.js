'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function setupSystemRoutes(app, { pool, cache, storage, PORT, HTTPS_PORT, readTlsInfo, getStackInfo, getSetting, photoAiHealth, logAudit }) {
  app.get('/api/system-info', async (_, res) => {
    try {
      const info = await getStackInfo();
      res.json(info);
    } catch (e) {
      console.error('GET /api/system-info:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/setup/tls-package', async (req, res) => {
    try {
      res.json({ ok: true, message: 'TLS package endpoint' });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupSystemRoutes };
