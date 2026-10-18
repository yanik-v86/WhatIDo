'use strict';

function setupUsersRoutes(app, { pool, cache, requireAuth, requireAdmin, branchScope, logAudit, invalidateUsers, invalidateSessions, invalidateApiKeys }) {

  app.get('/api/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.name, u.role, u.is_active, u.created_at, u.avatar,
                COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM users u
         LEFT JOIN user_branches ub ON ub.user_id = u.id
         GROUP BY u.id
         ORDER BY u.id`
      );
      res.json(rows);
    } catch (e) {
      console.error('GET /api/users:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Неверный id' });
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.name, u.role, u.is_active, u.created_at, u.avatar,
                COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM users u
         LEFT JOIN user_branches ub ON ub.user_id = u.id
         WHERE u.id = $1
         GROUP BY u.id`,
        [id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
      res.json(rows[0]);
    } catch (e) {
      console.error('GET /api/users/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.put('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Неверный id' });
      const { role, is_active, branch_ids } = req.body;
      await pool.query('BEGIN');
      await pool.query('UPDATE users SET role = $1, is_active = $2 WHERE id = $3', [role, is_active, id]);
      await pool.query('DELETE FROM user_branches WHERE user_id = $1', [id]);
      if (Array.isArray(branch_ids)) {
        for (const bid of branch_ids) {
          await pool.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, bid]);
        }
      }
      await pool.query('COMMIT');
      invalidateUsers();
      invalidateSessions();
      invalidateApiKeys();
      res.json({ ok: true });
    } catch (e) {
      await pool.query('ROLLBACK').catch(() => {});
      console.error('PUT /api/users/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'Неверный id' });
      await pool.query('DELETE FROM users WHERE id = $1', [id]);
      invalidateUsers();
      invalidateSessions();
      invalidateApiKeys();
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/users/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/users/tutors', requireAuth, async (req, res) => {
    try {
      const bs = branchScope(req.user);
      let params = [];
      let cond = "u.role = 'tutor' AND u.is_active = true";
      if (!bs.admin) {
        if (!bs.ids.length) return res.json([]);
        params.push(bs.ids);
        cond += ` AND EXISTS (SELECT 1 FROM user_branches ub WHERE ub.user_id = u.id AND ub.branch_id = ANY($${params.length}::int[]))`;
      }
      const { rows } = await pool.query(
        `SELECT u.id, u.username, u.name, u.role, u.is_active, u.created_at, u.avatar,
                COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM users u
         LEFT JOIN user_branches ub ON ub.user_id = u.id
         WHERE ${cond}
         GROUP BY u.id
         ORDER BY u.name`,
        params
      );
      res.json(rows);
    } catch (e) {
      console.error('GET /api/users/tutors:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/users/branches', requireAuth, async (req, res) => {
    try {
      const bs = branchScope(req.user);
      if (!bs.admin) {
        if (!bs.ids.length) return res.json([]);
        const { rows } = await pool.query('SELECT * FROM branches WHERE id = ANY($1::int[]) ORDER BY name', [bs.ids]);
        return res.json(rows);
      }
      const { rows } = await pool.query('SELECT * FROM branches ORDER BY name');
      res.json(rows);
    } catch (e) {
      console.error('GET /api/users/branches:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupUsersRoutes };
