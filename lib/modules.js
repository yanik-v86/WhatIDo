'use strict';

function setupModulesRoutes(app, { pool, cache, requireAuth, makeRequireAdmin, upload, safeUnlink, invalidateModules }) {
  const requireAdmin = makeRequireAdmin;

  app.get('/api/modules', async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT * FROM modules WHERE is_active = true ORDER BY sort_order, id');
      res.json(rows);
    } catch (e) {
      console.error('GET /api/modules:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/modules', requireAdmin, async (req, res) => {
    try {
      const { title, description, sort_order } = req.body;
      const { rows } = await pool.query(
        'INSERT INTO modules (title, description, sort_order, created_at) VALUES ($1, $2, $3, now()) RETURNING *',
        [title, description || '', sort_order || 0]
      );
      invalidateModules();
      res.json(rows[0]);
    } catch (e) {
      console.error('POST /api/modules:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/modules/:id', requireAdmin, async (req, res) => {
    try {
      const { title, description, is_active, sort_order } = req.body;
      await pool.query(
        'UPDATE modules SET title = $1, description = $2, is_active = $3, sort_order = $4, updated_at = now() WHERE id = $5',
        [title, description || '', is_active !== false, sort_order || 0, req.params.id]
      );
      invalidateModules();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/modules/:id', requireAdmin, async (req, res) => {
    try {
      await pool.query('DELETE FROM modules WHERE id = $1', [req.params.id]);
      invalidateModules();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/modules/:id/restore', requireAdmin, async (req, res) => {
    try {
      const { rowCount } = await pool.query('UPDATE modules SET deleted_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL', [req.params.id]);
      if (!rowCount) return res.status(400).json({ error: 'Не удален' });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/modules/:id/photo', requireAdmin, upload.single('photo'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Нет файла' });
      await pool.query('UPDATE modules SET photo_path = $1 WHERE id = $2', [req.file.path, req.params.id]);
      res.json({ ok: true, path: req.file.path });
    } catch (e) {
      console.error('POST /api/modules/:id/photo:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/modules/:id/photo', requireAdmin, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT photo_path FROM modules WHERE id = $1', [req.params.id]);
      if (rows.length && rows[0].photo_path) safeUnlink(rows[0].photo_path);
      await pool.query('UPDATE modules SET photo_path = NULL WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupModulesRoutes };
