'use strict';

function setupNotificationsRoutes(app, { pool, cache, requireAuth, makeRequireAdmin, notificationLimiter, pushNotification, notifyCatalog, notificationVisible, writeNotifyFrame, purgeOldNotifications, ensureNotificationsTable, getSetting, invalidateNotifications }) {
  const requireAdmin = makeRequireAdmin;

  app.get('/api/notifications', requireAuth, notificationLimiter, async (req, res) => {
    try {
      const user = req.user;
      const { rows } = await pool.query(
        `SELECT n.*, nr.read_at IS NOT NULL AS read
         FROM notifications n
         LEFT JOIN notification_reads nr ON nr.notification_id = n.id AND nr.user_id = $1
         WHERE (n.admin_only = false OR $2)
           AND (n.branch_id IS NULL OR n.branch_id = ANY($3::int[]))
         ORDER BY n.created_at DESC
         LIMIT 100`,
        [user.id, user.role === 'admin', user.branch_ids || []]
      );
      res.json(rows.filter(n => notificationVisible(user, n)));
    } catch (e) {
      console.error('GET /api/notifications:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/notifications/meta', requireAdmin, async (_, res) => {
    res.json(notifyCatalog());
  });

  app.get('/api/notifications/stream', async (req, res) => {
    const token = req.headers['x-auth-token'] || req.query.token;
    let user = null;
    if (token) {
      const { loadUserByToken } = require('./auth');
      user = await loadUserByToken({ pool, cache, token });
    }
    if (!user || !user.is_active) return res.status(401).end();

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(':ok\n\n');

    const client = { res, user };
    const clients = global._notifyClients || new Set();
    global._notifyClients = clients;
    clients.add(client);

    const onMessage = (payload) => {
      if (!notificationVisible(user, payload)) return;
      try { writeNotifyFrame(client, 'notification', payload); } catch (e) { clients.delete(client); }
    };

    cache.on('whatido:notifications', (msg) => {
      let p = null;
      try { p = JSON.parse(msg); } catch (e) { return; }
      onMessage(p);
    });

    req.on('close', () => {
      clients.delete(client);
      cache.off('whatido:notifications', onMessage);
    });
  });

  app.post('/api/notifications/read-all', requireAuth, notificationLimiter, async (req, res) => {
    try {
      await pool.query(
        'INSERT INTO notification_reads (user_id, notification_id, read_at) SELECT $1, id, now() FROM notifications ON CONFLICT DO NOTHING',
        [req.user.id]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error('POST /api/notifications/read-all:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/notifications/:id/read', requireAuth, notificationLimiter, async (req, res) => {
    try {
      await pool.query(
        'INSERT INTO notification_reads (user_id, notification_id, read_at) VALUES ($1, $2, now()) ON CONFLICT DO NOTHING',
        [req.user.id, parseInt(req.params.id, 10)]
      );
      res.json({ ok: true });
    } catch (e) {
      console.error('POST /api/notifications/:id/read:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/notifications/test', requireAdmin, notificationLimiter, async (req, res) => {
    try {
      const { type = 'system.test', title = 'Тест', body = 'Тестовое уведомление' } = req.body;
      const row = await pushNotification({
        pool, cache, getSetting,
        type, title, body,
        adminOnly: true,
      });
      res.json({ ok: true, id: row ? row.id : null });
    } catch (e) {
      console.error('POST /api/notifications/test:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/notifications/:id', requireAdmin, async (req, res) => {
    try {
      await pool.query('DELETE FROM notifications WHERE id = $1', [parseInt(req.params.id, 10)]);
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/notifications/:id:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.delete('/api/notifications', requireAdmin, async (req, res) => {
    try {
      await pool.query('DELETE FROM notifications');
      res.json({ ok: true });
    } catch (e) {
      console.error('DELETE /api/notifications:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupNotificationsRoutes };
