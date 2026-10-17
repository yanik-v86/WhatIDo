'use strict';

function setupDashboardRoutes(app, { pool, cache, requireAuth, getSetting, invalidateStats }) {
  app.get('/api/dashboard', requireAuth, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT COUNT(*)::int AS total FROM students');
      res.json({ students_total: rows[0].total });
    } catch (e) {
      console.error('GET /api/dashboard:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/stats', requireAuth, async (req, res) => {
    try {
      const stats = {};
      for (const t of ['students', 'groups', 'entries', 'feedbacks']) {
        const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM ${t}`);
        stats[t] = rows[0].c;
      }
      res.json(stats);
    } catch (e) {
      console.error('GET /api/stats:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupDashboardRoutes };
