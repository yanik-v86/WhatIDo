'use strict';

function registerBanRoutes(deps) {
  const {
    app,
    pool,
    requireAuth,
    requireAdmin,
    banIpAddr,
    unbanIpAddr,
    logAudit,
  } = deps;

  app.get('/api/bans', requireAuth, requireAdmin, async (_, res) => {
    const { rows } = await pool.query(
      'SELECT ip, reason, banned_until, created_at FROM banned_ips WHERE banned_until > now() ORDER BY banned_until DESC'
    );
    res.json(rows);
  });

  app.post('/api/bans', requireAuth, requireAdmin, async (req, res) => {
    const ip = String(req.body?.ip || '').trim();
    if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) {
      return res.status(400).json({ error: 'Некорректный IP' });
    }
    const reason = (typeof req.body?.reason === 'string' && req.body.reason.trim())
      ? req.body.reason.trim().slice(0, 100)
      : 'manual';
    const hours = Math.min(Math.max(parseInt(req.body?.hours, 10) || 24, 1), 24 * 30);
    const bannedUntil = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
    await banIpAddr(ip, reason, hours * 60 * 60 * 1000, req);
    res.json({ ok: true, ip, reason, banned_until: bannedUntil });
  });

  app.delete('/api/bans/:ip', requireAuth, requireAdmin, async (req, res) => {
    const ip = String(req.params.ip || '').trim();
    if (!ip || ip.length > 64 || !/^[0-9a-fA-F:.]+$/.test(ip)) {
      return res.status(400).json({ error: 'Некорректный IP' });
    }
    await pool.query('DELETE FROM banned_ips WHERE ip = $1', [ip]);
    await unbanIpAddr(ip);
    await logAudit(req, 'ip.unban', { ip });
    res.json({ ok: true });
  });
}

module.exports = { registerBanRoutes };
