'use strict';

function setupShortsRoutes(app, { pool, cache, requireAuth, invalidateShorts, invalidateStats, tzWall, bindTz, appTodayIso, logAudit }) {
  const SHORTS_PAGE_SIZE = 50;

  app.get('/api/shorts/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      const { rows } = await pool.query('SELECT * FROM short_messages WHERE id = $1', [id]);
      if (!rows.length) return res.status(404).json({ error: 'Не найдено' });
      res.json(rows[0]);
    } catch (e) {
      console.error('GET /api/shorts/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/shorts', requireAuth, async (req, res) => {
    try {
      const { branchScope } = require('./auth');
      const scope = branchScope(req.user);
      let where = '';
      let params = [];
      if (!scope.admin && scope.ids.length) {
        where = 'WHERE branch_id = ANY($1::int[])';
        params = [scope.ids];
      } else if (!scope.admin) {
        where = 'WHERE 1 = 0';
      }
      const { rows } = await pool.query(
        `SELECT * FROM short_messages ${where} ORDER BY created_at DESC LIMIT $${params.length + 1}`,
        [...params, SHORTS_PAGE_SIZE]
      );
      res.json({ items: rows, total: rows.length });
    } catch (e) {
      console.error('GET /api/shorts:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/shorts', requireAuth, async (req, res) => {
    try {
      const { resident, lesson_date, topic, message, delta } = req.body;
      const { rows } = await pool.query(
        `INSERT INTO short_messages (resident, lesson_date, topic, message, author_id, created_at)
         VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
        [resident, lesson_date, topic, message, req.user.id]
      );
      res.json({ id: rows[0].id });
    } catch (e) {
      console.error('POST /api/shorts:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/shorts/:id', requireAuth, async (req, res) => {
    try {
      const { body, used, delta } = req.body;
      await pool.query('UPDATE short_messages SET body = $1 WHERE id = $2', [body, req.params.id]);
      if (used) await pool.query('UPDATE short_messages SET used = true, used_at = now() WHERE id = $2', [req.params.id]);
      invalidateShorts();
      res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/shorts/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/shorts/:id', requireAuth, async (req, res) => {
    try {
      await pool.query('DELETE FROM short_messages WHERE id = $1', [req.params.id]);
      invalidateShorts();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/shorts/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/shorts/:id/restore', requireAuth, async (req, res) => {
    try {
      await pool.query('UPDATE short_messages SET deleted_at = NULL WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/shorts/:id/permanent', requireAuth, async (req, res) => {
    try {
      await pool.query('DELETE FROM short_messages WHERE id = $1', [req.params.id]);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupShortsRoutes };
