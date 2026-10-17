'use strict';

function setupSettingsRoutes(app, { pool, cache, requireAuth, makeRequireAdmin, getSetting, invalidateSettings, logAudit }) {
  const requireAdmin = makeRequireAdmin;

  app.get('/api/settings', requireAdmin, async (_, res) => {
    try {
      const { rows } = await pool.query('SELECT key, value FROM settings ORDER BY key');
      res.json(rows);
    } catch (e) {
      console.error('GET /api/settings:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/public-settings', async (_, res) => {
    try {
      const keys = ['timezone', 'time_format', 'notify_enabled', 'upload_file_limit_mb', 'upload_total_limit_mb', 'feedback_ai_prompt'];
      const out = {};
      for (const k of keys) {
        out[k] = await getSetting(k, '');
      }
      res.json(out);
    } catch (e) {
      console.error('GET /api/public-settings:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/settings', requireAdmin, async (req, res) => {
    try {
      const { key, value } = req.body;
      if (!key || typeof value !== 'string') {
        return res.status(400).json({ error: 'Нужен ключ и строковое значение' });
      }
      await pool.query(
        `INSERT INTO settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [key, value]
      );
      invalidateSettings();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/settings:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupSettingsRoutes };
