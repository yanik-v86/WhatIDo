'use strict';

const bcrypt = require('bcrypt');
const { normalizeUserColor, randomUserColor, safeUser } = require('./users');

function registerUserRoutes(deps) {
  const {
    app,
    pool,
    upload,
    requireAuth,
    requireAdmin,
    reqStr,
    optStr,
    branchScope,
    logAudit,
    invalidateSessions,
    invalidateApiKeys,
    convertPhoto,
    removeUpload,
  } = deps;
  const avatarUpload = upload.single('photo');

  app.get('/api/users', requireAuth, requireAdmin, async (_, res) => {
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.name, u.color, u.role, u.is_active, u.created_at,
              COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
       FROM users u
       LEFT JOIN user_branches ub ON ub.user_id = u.id
       WHERE u.role = 'tutor'
       GROUP BY u.id
       ORDER BY u.id`
    );
    res.json(rows.map(r => ({ ...r, branch_ids: r.branch_ids || [] })));
  });

  app.get('/api/users/tutors', requireAuth, async (_, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, username FROM users WHERE role = 'tutor' AND is_active = true ORDER BY COALESCE(NULLIF(name, ''), username)`
    );
    res.json(rows);
  });

  app.get('/api/users/search', requireAuth, async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const params = [];
    let where = 'is_active IS NOT FALSE';
    if (q) {
      params.push('%' + q + '%');
      where += ` AND (name ILIKE $${params.length} OR username ILIKE $${params.length})`;
    }
    params.push(req.user.id);
    where += ` AND id <> $${params.length}`;
    const { rows } = await pool.query(
      `SELECT id, name, username, role FROM users WHERE ${where} ORDER BY COALESCE(NULLIF(name, ''), username) LIMIT 20`,
      params
    );
    res.json(rows);
  });

  app.get('/api/users/branches', requireAuth, async (req, res) => {
    const s = branchScope(req.user);
    const params = [];
    let where = '';
    if (!s.admin) {
      if (!s.ids.length) return res.json([]);
      where = `WHERE id = ANY($1::int[])`;
      params.push(s.ids);
    }
    const { rows } = await pool.query(`SELECT * FROM branches ${where} ORDER BY id`, params);
    res.json(rows);
  });

  app.post('/api/users', requireAuth, requireAdmin, async (req, res) => {
    const username = reqStr(req.body?.username, 100).toLowerCase();
    const password = String(req.body?.password || '');
    const name = optStr(req.body?.name, 150);
    const role = req.body?.role === 'admin' ? 'admin' : 'tutor';
    const isActive = req.body?.is_active !== false;
    const color = normalizeUserColor(req.body?.color, randomUserColor());
    let branchIds = Array.isArray(req.body?.branch_ids) ?
      [...new Set(req.body.branch_ids.map(Number).filter(Boolean))] : [];
    if (role === 'admin') branchIds = [];
    if (password.length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
    const hash = await bcrypt.hash(password, 10);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        'INSERT INTO users (username, password_hash, name, role, is_active, color) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
        [username, hash, name, role, isActive, color]
      );
      const user = rows[0];
      for (const b of branchIds) {
        await client.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)', [user.id, b]);
      }
      await client.query('COMMIT');
      await logAudit(req, 'user.create', { id: user.id, username: user.username, role, color });
      res.status(201).json(safeUser({ ...user, branch_ids: branchIds }));
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      if (e.code === '23505') return res.status(409).json({ error: 'Логин уже занят' });
      throw e;
    } finally {
      client.release();
    }
  });

  app.put('/api/users/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = req.params.id;
    const current = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    if (!current.rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
    const target = current.rows[0];
    if (target.id === req.user.id && req.body?.is_active === false) {
      return res.status(400).json({ error: 'Нельзя деактивировать самого себя' });
    }
    if (target.id === req.user.id && req.body?.role && req.body.role !== 'admin') {
      return res.status(400).json({ error: 'Нельзя снять роль администратора с самого себя' });
    }
    const name = req.body?.name !== undefined ? optStr(req.body.name, 150) : target.name;
    const newRole = req.body?.role ? (req.body.role === 'admin' ? 'admin' : 'tutor') : target.role;
    const isActive = req.body?.is_active !== undefined ? req.body.is_active !== false : target.is_active;
    const color = req.body?.color !== undefined ? normalizeUserColor(req.body.color, target.color) : normalizeUserColor(target.color);
    let branchIds = null;
    if (Array.isArray(req.body?.branch_ids)) {
      branchIds = [...new Set(req.body.branch_ids.map(Number).filter(Boolean))];
    }
    let hash = null;
    if (req.body?.password) {
      if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
      hash = await bcrypt.hash(String(req.body.password), 10);
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (hash) {
        await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, id]);
      }
      await client.query(
        'UPDATE users SET name = $1, role = $2, is_active = $3, color = $4 WHERE id = $5',
        [name, newRole, isActive, color, id]
      );
      if (branchIds !== null) {
        await client.query('DELETE FROM user_branches WHERE user_id = $1', [id]);
        if (newRole === 'tutor') {
          for (const b of branchIds) {
            await client.query('INSERT INTO user_branches (user_id, branch_id) VALUES ($1, $2)', [id, b]);
          }
        }
      }
      if (!isActive) {
        await client.query('DELETE FROM sessions WHERE user_id = $1', [id]);
      }
      await client.query('COMMIT');
      invalidateSessions();
      invalidateApiKeys();
      await logAudit(req, 'user.update', { id, role: newRole, is_active: isActive, color });
      const fresh = await pool.query(
        `SELECT u.id, u.username, u.name, u.color, u.role, u.is_active, u.created_at,
                COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id WHERE u.id = $1 GROUP BY u.id`,
        [id]
      );
      res.json(safeUser({ ...fresh.rows[0], branch_ids: fresh.rows[0].branch_ids || [] }));
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      if (e.code === '23505') return res.status(409).json({ error: 'Логин уже занят' });
      throw e;
    } finally {
      client.release();
    }
  });

  app.get('/api/users/:id', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
    const isOwn = req.user.id === id;
    if (!isOwn && req.user.role !== 'admin') return res.status(403).json({ error: 'Для просмотра чужого профиля нужны права администратора' });
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.color, u.role, u.is_active, u.created_at,
              COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
       FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id WHERE u.id = $1 GROUP BY u.id`,
      [id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
    res.json(safeUser({ ...rows[0], branch_ids: rows[0].branch_ids || [] }));
  });

  app.get('/api/users/:id/stats', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
    if (req.user.id !== id && req.user.role !== 'admin') return res.status(403).json({ error: 'Для просмотра чужой статистики нужны права администратора' });
    const [entries, shorts, feedbacks, lessons, groupsList] = await Promise.all([
      pool.query(
        `SELECT count(*)::int AS n FROM entries e JOIN groups g ON g.id = e.group_id
         WHERE g.tutor_id = $1 AND e.deleted_at IS NULL`,
        [id]
      ),
      pool.query('SELECT count(*)::int AS n FROM short_messages WHERE author_id = $1 AND deleted_at IS NULL', [id]),
      pool.query('SELECT count(*)::int AS n FROM feedbacks WHERE author_id = $1 AND deleted_at IS NULL', [id]),
      pool.query('SELECT count(*)::int AS n FROM lesson_reports WHERE author_id = $1', [id]),
      pool.query(
        `SELECT g.id, g.name, g.day_of_week, g.time_start, g.time_end, g.hidden, g.deleted_at,
                b.name AS branch_name
         FROM groups g
         LEFT JOIN branches b ON b.id = g.branch_id
         WHERE g.tutor_id = $1 AND g.deleted_at IS NULL
         ORDER BY g.id`,
        [id]
      ),
    ]);
    res.json({
      entries: entries.rows[0].n,
      shorts: shorts.rows[0].n,
      feedbacks: feedbacks.rows[0].n,
      lessons: lessons.rows[0].n,
      groups: groupsList.rows.length,
      group_list: groupsList.rows,
    });
  });

  app.put('/api/users/:id/profile', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
    if (req.user.id !== id) return res.status(403).json({ error: 'Можно редактировать только свой профиль' });

    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
    const target = rows[0];

    const name = req.body?.name !== undefined ? optStr(req.body.name, 150) : target.name;
    const email = req.body?.email !== undefined ? (req.body.email === '' ? null : optStr(req.body.email, 255)) : target.email;
    const phone = req.body?.phone !== undefined ? (req.body.phone === '' ? null : optStr(req.body.phone, 50)) : target.phone;
    let hash = null;
    if (req.body?.password) {
      if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Пароль должен быть не короче 6 символов' });
      const oldPassword = String(req.body?.old_password || '');
      if (!oldPassword) return res.status(400).json({ error: 'Введите текущий пароль' });
      const oldOk = await bcrypt.compare(oldPassword, target.password_hash);
      if (!oldOk) return res.status(400).json({ error: 'Неверный текущий пароль' });
      hash = await bcrypt.hash(String(req.body.password), 10);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (hash) await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, id]);
      await client.query('UPDATE users SET name = $1, email = $2, phone = $3 WHERE id = $4', [name, email, phone, id]);
      await client.query('COMMIT');
      await logAudit(req, 'user.profile.update', { id });
      const fresh = await pool.query(
        `SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.color, u.role, u.is_active, u.created_at,
                COALESCE(array_agg(ub.branch_id) FILTER (WHERE ub.branch_id IS NOT NULL), '{}') AS branch_ids
         FROM users u LEFT JOIN user_branches ub ON ub.user_id = u.id WHERE u.id = $1 GROUP BY u.id`,
        [id]
      );
      res.json(safeUser({ ...fresh.rows[0], branch_ids: fresh.rows[0].branch_ids || [] }));
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  });

  app.post('/api/users/:id/avatar', requireAuth, avatarUpload, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Некорректный ID' });
    if (req.user.id !== id) return res.status(403).json({ error: 'Можно загружать аватар только для своего профиля' });
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      await convertPhoto(req.file);
      const photoPath = '/uploads/' + req.file.filename;
      const { rows } = await pool.query(
        'UPDATE users SET avatar = $1 WHERE id = $2 RETURNING id, avatar',
        [photoPath, id]
      );
      if (!rows.length) {
        removeUpload(req.file);
        return res.status(404).json({ error: 'Пользователь не найден' });
      }
      await logAudit(req, 'user.avatar.update', { id, avatar: photoPath });
      invalidateSessions();
      res.json({ id, avatar: photoPath });
    } catch (e) {
      removeUpload(req.file);
      console.error('POST /api/users/:id/avatar:', e);
      res.status(500).json({ error: 'Не удалось загрузить аватар' });
    }
  });
}

module.exports = { registerUserRoutes };
