'use strict';

function setupBookmarksRoutes(app, { pool, cache, requireAuth, makeRequireAdmin, upload, safeUnlink, logAudit }) {
  const requireAdmin = makeRequireAdmin;

  app.get('/api/bookmarks', requireAuth, async (req, res) => {
    try {
      const isAdmin = req.user.role === 'admin';
      let sql = 'SELECT * FROM bookmarks';
      const params = [];
      if (!isAdmin) sql += ' WHERE is_active = true';
      if (req.query.search) {
        sql += (sql.includes('WHERE') ? ' AND' : ' WHERE') + ` (title ILIKE $1 OR description ILIKE $1 OR url ILIKE $1)`;
        params.push(`%${req.query.search}%`);
      }
      sql += ' ORDER BY sort_order ASC, id ASC';
      const { rows } = await pool.query(sql, params);
      res.json(rows);
    } catch (e) {
      console.error('GET /api/bookmarks:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/bookmarks', requireAdmin, async (req, res) => {
    try {
      const { title, url, description, image_mode, open_new_tab, is_active, sort_order } = req.body;
      const { rows } = await pool.query(
        `INSERT INTO bookmarks (title, url, description, image_mode, open_new_tab, is_active, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [title, url, description || '', image_mode || 'logo', open_new_tab !== false, is_active !== false, sort_order || 0]
      );
      res.json({ id: rows[0].id });
    } catch (e) {
      console.error('POST /api/bookmarks:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/bookmarks/:id', requireAdmin, async (req, res) => {
    try {
      const { title, url, description, image_mode, open_new_tab, is_active, sort_order } = req.body;
      await pool.query(
        `UPDATE bookmarks SET title = $1, url = $2, description = $3, image_mode = $4, open_new_tab = $5, is_active = $6, sort_order = $7, updated_at = now() WHERE id = $8`,
        [title, url, description || '', image_mode || 'logo', open_new_tab !== false, is_active !== false, sort_order || 0, req.params.id]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/bookmarks/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/bookmarks/:id', requireAdmin, async (req, res) => {
    try {
      await pool.query('DELETE FROM bookmarks WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/bookmarks/reorder', requireAdmin, async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids)) return res.status(400).json({ error: 'Нужен массив ids' });
      await pool.query('BEGIN');
      for (let i = 0; i < ids.length; i++) {
        await pool.query('UPDATE bookmarks SET sort_order = $1 WHERE id = $2', [i + 1, ids[i]]);
      }
      await pool.query('COMMIT');
      res.json({ ok: true });
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/bookmarks/:id/photo', requireAdmin, upload.single('photo'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Нет файла' });
      await pool.query('UPDATE bookmarks SET photo_path = $1 WHERE id = $2', [req.file.path, req.params.id]);
      res.json({ ok: true, path: req.file.path });
    } catch (e) {
      console.error('POST /api/bookmarks/:id/photo:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/bookmarks/:id/photo', requireAdmin, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT photo_path FROM bookmarks WHERE id = $1', [req.params.id]);
      if (rows.length && rows[0].photo_path) safeUnlink(rows[0].photo_path);
      await pool.query('UPDATE bookmarks SET photo_path = NULL WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupBookmarksRoutes };
