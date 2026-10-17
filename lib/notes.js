'use strict';

function setupNotesRoutes(app, { pool, cache, requireAuth, trashPurgeDays, invalidateNotes }) {
  app.get('/api/notes', requireAuth, async (req, res) => {
    try {
      const showDeleted = req.query.deleted === '1' || req.query.deleted === 'true';
      const { rows } = await pool.query(
        `SELECT * FROM user_notes WHERE user_id = $1 AND deleted_at IS ${showDeleted ? 'NOT NULL' : 'NULL'}
         ORDER BY sort_order ASC, updated_at DESC`,
        [req.user.id]
      );
      res.json(rows);
    } catch (e) {
      console.error('GET /api/notes:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/notes', requireAuth, async (req, res) => {
    try {
      const { title, note, tags, color, sort_order } = req.body;
      const { rows } = await pool.query(
        `INSERT INTO user_notes (user_id, title, note, tags, color, sort_order, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now(), now()) RETURNING *`,
        [req.user.id, title || '', note || '', tags || '', color || '#ffffff', sort_order || 0]
      );
      res.json(rows[0]);
    } catch (e) {
      console.error('POST /api/notes:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/notes/:id', requireAuth, async (req, res) => {
    try {
      const { title, note, tags, color } = req.body;
      const { rowCount } = await pool.query(
        `UPDATE user_notes SET title = $1, note = $2, tags = $3, color = $4, updated_at = now()
         WHERE id = $5 AND user_id = $6 AND deleted_at IS NULL`,
        [title, note, tags, color, req.params.id, req.user.id]
      );
      if (!rowCount) return res.status(400).json({ error: 'Заметка удалена или не найдена' });
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/notes/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/notes/:id', requireAuth, async (req, res) => {
    try {
      const days = await trashPurgeDays();
      const { rowCount } = await pool.query(
        `UPDATE user_notes SET deleted_at = now(), purge_at = now() + ($1 || ' days')::interval
         WHERE id = $2 AND user_id = $3 AND deleted_at IS NULL`,
        [days, req.params.id, req.user.id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Заметка не найдена или уже удалена' });
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/notes/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/notes/:id/restore', requireAuth, async (req, res) => {
    try {
      const { rowCount } = await pool.query(
        `UPDATE user_notes SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL`,
        [req.params.id, req.user.id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Заметка не найдена или не удалена' });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/notes/:id/permanent', requireAuth, async (req, res) => {
    try {
      const { rowCount } = await pool.query(
        'DELETE FROM user_notes WHERE id = $1 AND user_id = $2 AND deleted_at IS NOT NULL',
        [req.params.id, req.user.id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Заметка не найдена' });
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/notes/reorder', requireAuth, async (req, res) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids)) return res.status(400).json({ error: 'Нужен массив ids' });
      await pool.query('BEGIN');
      for (let i = 0; i < ids.length; i++) {
        await pool.query(
          'UPDATE user_notes SET sort_order = $1 WHERE id = $2 AND user_id = $3 AND deleted_at IS NULL',
          [i + 1, ids[i], req.user.id]
        );
      }
      await pool.query('COMMIT');
      res.json({ ok: true });
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupNotesRoutes };
