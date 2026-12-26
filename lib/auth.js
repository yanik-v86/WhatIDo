'use strict';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_CACHE_TTL_MS = 30 * 1000;

function branchScope(user) {
  if (user.role === 'admin') return { admin: true, ids: null };
  return { admin: false, ids: user.branch_ids || [] };
}

function branchWhere(user, alias) {
  const s = branchScope(user);
  if (s.admin) return { where: '', params: [] };
  const ids = s.ids;
  if (!ids.length) return { where: ` AND 1 = 0`, params: [] };
  return { where: ` AND ${alias}.branch_id IN (${ids.map((_, i) => '$' + (i + 1)).join(',')})`, params: ids };
}

function assertAccessToGroup(user, groupId, res) {
  const s = branchScope(user);
  if (s.admin) return true;
  return s.ids.includes(Number(groupId));
}

function createAuthService({ pool, cache }) {
  async function loadUserByToken(token) {
    if (!token || typeof token !== 'string') return null;
    const key = 'session:' + token;
    const cached = await cache.get(key);
    if (cached !== undefined) return cached;
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.name, u.color, u.role, u.is_active,
              COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN user_branches ub ON ub.user_id = u.id
       WHERE s.token = $1 AND s.expires_at > now()
       GROUP BY u.id`,
      [token]
    );
    if (!rows.length) return null;
    await cache.set(key, rows[0], SESSION_CACHE_TTL_MS);
    return rows[0];
  }

  async function requireAuth(req, res, next) {
    try {
      const token = req.headers['x-auth-token'];
      const user = await loadUserByToken(token);
      if (!user || !user.is_active) {
        return res.status(401).json({ error: 'Unauthorized' });
      }
      req.user = user;
      req.authToken = token;
      next();
    } catch (e) {
      console.error('requireAuth error:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  }

  function requireAdmin(req, res, next) {
    if (req.user) {
      if (req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
      return next();
    }
    requireAuth(req, res, () => {
      if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Forbidden: требуется роль администратора' });
      next();
    });
  }

  async function optionalAuth(req, res, next) {
    try {
      const token = req.headers['x-auth-token'];
      if (token && typeof token === 'string') {
        const user = await loadUserByToken(token);
        if (user?.is_active) {
          req.user = user;
          req.authToken = token;
        }
      }
    } catch {}
    next();
  }

  async function groupBelongsToBranches(user, groupId) {
    const s = branchScope(user);
    if (s.admin) return true;
    if (!s.ids.length) return false;
    const { rows } = await pool.query(
      'SELECT 1 AS one FROM groups WHERE id = $1 AND branch_id = ANY($2::int[])',
      [groupId, s.ids]
    );
    return !!rows.length;
  }

  async function entryAccessible(user, entryId) {
    const { rows } = await pool.query(
      `SELECT e.group_id FROM entries e JOIN groups g ON g.id = e.group_id WHERE e.id = $1`,
      [entryId]
    );
    if (!rows.length) return { found: false };
    const groupId = rows[0].group_id;
    if (user.role === 'admin') return { found: true, group_id: groupId };
    const allowed = groupId && (await groupBelongsToBranches(user, groupId));
    if (!allowed) {
      console.warn(`[ACCESS DENIED] entryAccessible: user=${user.id} (${user.username}) branch_ids=${JSON.stringify(user.branch_ids)} entry=${entryId} group_id=${groupId}`);
    }
    return { found: true, group_id: groupId, allowed };
  }

  return {
    loadUserByToken,
    requireAuth,
    requireAdmin,
    optionalAuth,
    branchScope,
    branchWhere,
    assertAccessToGroup,
    groupBelongsToBranches,
    entryAccessible,
  };
}

module.exports = {
  createAuthService,
  branchScope,
  branchWhere,
  assertAccessToGroup,
  SESSION_TTL_MS,
  SESSION_CACHE_TTL_MS,
};
