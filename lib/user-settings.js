'use strict';

function setupUserSettingsRoutes(app, { pool, cache, requireAuth, logAudit }) {
  app.get('/api/user-settings', requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT key, value FROM user_settings WHERE user_id = $1', [req.user.id]);
      const out = {};
      for (const r of rows) out[r.key] = r.value;
      res.json(out);
    } catch (e) {
      console.error('GET /api/user-settings:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/user-settings', requireAuth, async (req, res) => {
    try {
      const updates = req.body;
      if (!updates || typeof updates !== 'object') {
        return res.status(400).json({ error: 'Ожидается объект' });
      }
      await pool.query('BEGIN');
      for (const [key, value] of Object.entries(updates)) {
        if (value === undefined || value === null) {
          await pool.query('DELETE FROM user_settings WHERE user_id = $1 AND key = $2', [req.user.id, key]);
        } else {
          await pool.query(
            `INSERT INTO user_settings (user_id, key, value, updated_at) VALUES ($1, $2, $3, now())
             ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
            [req.user.id, key, String(value)]
          );
        }
      }
      await pool.query('COMMIT');
      res.json({ ok: true });
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      console.error('PUT /api/user-settings:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupUserSettingsRoutes };
