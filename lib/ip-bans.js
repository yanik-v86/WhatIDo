const BAN_TTL_MS = 24 * 60 * 60 * 1000;
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const banKey = ip => 'ban:' + ip;
const failKey = (kind, ip) => 'fail:' + kind + ':' + ip;

function ipOf(req) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

const BAN_REASON_LABELS = {
  honeypot: 'Антиспам-поле',
  'login-bruteforce': 'Подбор пароля входа',
  'share-password-bruteforce': 'Подбор пароля ссылки',
  'apikey-bruteforce': 'Подбор API-ключа',
  manual: 'Вручную',
};

function createIpBanService({ pool, cache, logAudit, pushNotification }) {
  let seededBans = new Set();

  async function banIpAddr(ip, reason, ms, actorReq) {
    const until = new Date(Date.now() + ms);
    await cache.set(banKey(ip), { reason, banned_until: until.toISOString() }, ms);
    await pool.query(
      'INSERT INTO banned_ips (ip, reason, banned_until) VALUES ($1, $2, $3) ON CONFLICT (ip) DO UPDATE SET reason = $2, banned_until = $3',
      [ip, reason, until.toISOString()]
    );
    await logAudit(actorReq, 'ip.ban', { ip, reason });
    const hours = Math.max(1, Math.round(ms / 3600000));
    await pushNotification({
      type: 'ip.ban',
      title: `IP отправлен в бан: ${ip}`,
      body: `${BAN_REASON_LABELS[reason] || reason} · блокировка на ${hours} ч.`,
      link: 'bans.html',
      target: { ip, reason },
      adminOnly: true,
    });
    console.log(`IP banned: ${ip} (${reason})`);
  }

  async function banIP(req, reason, ms) {
    await banIpAddr(ipOf(req), reason, ms, req);
  }

  async function unbanIpAddr(ip) {
    await cache.del(banKey(ip));
    await cache.dropMatch('fail:*:' + ip);
  }

  async function ipGuard(req, res, next) {
    try {
      const entry = await cache.get(banKey(ipOf(req)));
      if (entry && new Date(entry.banned_until) > new Date()) {
        return res.status(403).json({ error: 'Доступ заблокирован' });
      }
    } catch (e) {
      console.error('IP guard failed:', e.message);
    }
    next();
  }

  function recordFailure(req, kind, limit, ms) {
    const ip = ipOf(req);
    return cache.incr(failKey(kind, ip), FAIL_WINDOW_MS)
      .then(count => {
        if (count >= limit) {
          return cache.del(failKey(kind, ip))
            .then(() => banIP(req, kind, ms))
            .catch(err => console.error('Ban error:', err));
        }
        return null;
      })
      .catch(err => {
        console.error('recordFailure failed:', err.message);
      });
  }

  async function loadBans() {
    const { rows } = await pool.query('SELECT ip, reason, banned_until FROM banned_ips WHERE banned_until > now()');
    const active = new Set();
    for (const r of rows) {
      active.add(r.ip);
      const ttl = new Date(r.banned_until).getTime() - Date.now();
      if (ttl > 0) await cache.set(banKey(r.ip), { reason: r.reason, banned_until: r.banned_until }, ttl);
    }
    for (const ip of seededBans) {
      if (!active.has(ip)) await cache.del(banKey(ip));
    }
    seededBans = active;
  }

  async function ensureBannedIpsTable() {
    await pool.query(`CREATE TABLE IF NOT EXISTS banned_ips (
      ip VARCHAR(64) PRIMARY KEY,
      reason VARCHAR(100) NOT NULL,
      banned_until TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT now()
    )`);
  }

  return {
    banIP,
    banIpAddr,
    unbanIpAddr,
    ipGuard,
    recordFailure,
    loadBans,
    ensureBannedIpsTable,
  };
}

module.exports = {
  BAN_TTL_MS,
  FAIL_WINDOW_MS,
  BAN_REASON_LABELS,
  banKey,
  failKey,
  ipOf,
  createIpBanService,
};
