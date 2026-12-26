'use strict';

const SHORTS_PAGE_SIZE = 50;

function shortDateParam(v) {
  const s = v ? String(v).trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return s;
}

function shortDeltaParam(v) {
  const n = parseInt(v, 10);
  if (Number.isNaN(n) || n < -1 || n > 1) return null;
  return n;
}

async function shortMessageDelta(pool, shortMessageId) {
  const { rows } = await pool.query(
    'SELECT COALESCE(MAX(delta), 0)::int AS d FROM student_work_marks WHERE short_message_id = $1',
    [shortMessageId]
  );
  return rows[0]?.d || 0;
}

async function syncShortMessageMark(pool, shortMessageId, resident, delta, authorId) {
  await pool.query('DELETE FROM student_work_marks WHERE short_message_id = $1', [shortMessageId]);
  if ((delta !== 1 && delta !== -1) || !authorId) return;
  const { rows } = await pool.query(
    'SELECT id, group_id FROM students WHERE TRIM(name) = $1 LIMIT 1',
    [String(resident || '').trim()]
  );
  if (!rows.length) return;
  await pool.query(
    `INSERT INTO student_work_marks (student_id, group_id, author_id, short_message_id, delta)
     VALUES ($1, $2, $3, $4, $5)`,
    [rows[0].id, rows[0].group_id || null, authorId, shortMessageId, delta]
  );
}

async function parseShortMessagesFromLines(text) {
  const lines = String(text || '').split('\n');
  const messages = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^(.+?)\s*[-—]\s*(.+)$/);
    if (match) {
      const resident = match[1].trim();
      let rest = match[2].trim();
      let delta = 0;
      const m2 = rest.match(/\s*([-+]?[01])\s*$/);
      if (m2 && (m2[1] === '+1' || m2[1] === '-1')) {
        delta = m2[1] === '+1' ? 1 : -1;
        rest = rest.slice(0, m2.index).replace(/[\s-—]+$/, '').trim();
      }
      if (rest) {
        messages.push({ resident, message: rest, delta });
      } else {
        messages.push({ resident, message: trimmed, delta: 0 });
      }
    } else {
      messages.push({ resident: '', message: trimmed, delta: 0 });
    }
  }
  return messages;
}

function registerShortsRoutes({
  app,
  pool,
  requireAuth,
  requireAdmin,
  branchScope,
  appTodayIso,
  logAudit,
  invalidateShorts,
  invalidateStats,
}) {
  app.get('/api/shorts/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
      const { rows } = await pool.query(
        `SELECT sm.*, u.name AS author_name, u.username AS author_username,
                COALESCE((SELECT MAX(swm.delta) FROM student_work_marks swm WHERE swm.short_message_id = sm.id), 0) AS delta
         FROM short_messages sm
         LEFT JOIN users u ON u.id = sm.author_id WHERE sm.id = $1`,
        [id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Not found' });
      res.json(rows[0]);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/shorts', requireAuth, async (req, res) => {
    try {
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || SHORTS_PAGE_SIZE, 1), 200);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const showDeleted = req.query.deleted === '1' || req.query.deleted === 'true';
      const search = req.query.search ? String(req.query.search).trim() : '';
      const usedFilter = req.query.used;
      const params = [];
      let where = showDeleted ? 'WHERE sm.deleted_at IS NOT NULL' : 'WHERE sm.deleted_at IS NULL';
      if (usedFilter === '0' || usedFilter === 'false') where += ' AND sm.used = false';
      else if (usedFilter === '1' || usedFilter === 'true') where += ' AND sm.used = true';
      if (search) {
        params.push(`%${search}%`);
        where += ` AND (sm.resident ILIKE $${params.length} OR sm.topic ILIKE $${params.length} OR sm.message ILIKE $${params.length})`;
      }
      const scope = branchScope(req.user);
      const dateFrom = shortDateParam(req.query.date_from);
      if (dateFrom) {
        params.push(dateFrom);
        where += ` AND sm.lesson_date >= $${params.length}::date`;
      }
      const dateTo = shortDateParam(req.query.date_to);
      if (dateTo) {
        params.push(dateTo);
        where += ` AND sm.lesson_date <= $${params.length}::date`;
      }
      const deltaFilter = shortDeltaParam(req.query.delta);
      if (deltaFilter !== null) {
        params.push(deltaFilter);
        where += ` AND COALESCE((SELECT MAX(swm.delta) FROM student_work_marks swm WHERE swm.short_message_id = sm.id), 0) = $${params.length}`;
      }
      const groupId = Math.max(parseInt(req.query.group_id, 10) || 0, 0);
      if (groupId) {
        params.push(groupId);
        const groupParam = params.length;
        if (!scope.admin && !scope.ids.length) {
          where += ' AND FALSE';
        } else if (!scope.admin) {
          params.push(scope.ids);
          const branchParam = params.length;
          where += ` AND EXISTS (SELECT 1 FROM students s2 LEFT JOIN groups g2 ON g2.id = s2.group_id
                        WHERE TRIM(s2.name) = TRIM(sm.resident) AND s2.deleted_at IS NULL
                          AND s2.group_id = $${groupParam} AND g2.branch_id = ANY($${branchParam}::int[]))`;
        } else {
          where += ` AND EXISTS (SELECT 1 FROM students s2 WHERE TRIM(s2.name) = TRIM(sm.resident)
                        AND s2.deleted_at IS NULL AND s2.group_id = $${groupParam})`;
        }
      }
      const countParams = params.slice();
      const limitParam = params.length + 1;
      const offsetParam = params.length + 2;
      params.push(limit, offset);
      const orderAsc = req.query.order === 'asc';
      let studentIdSql;
      if (scope.admin) {
        studentIdSql = `(SELECT s.id FROM students s WHERE TRIM(s.name) = TRIM(sm.resident) AND s.deleted_at IS NULL LIMIT 1)`;
      } else if (scope.ids.length) {
        params.push(scope.ids);
        const branchParam = params.length;
        studentIdSql = `(SELECT s.id FROM students s LEFT JOIN groups g ON g.id = s.group_id
                         WHERE TRIM(s.name) = TRIM(sm.resident) AND s.deleted_at IS NULL
                           AND (s.group_id IS NULL OR g.branch_id = ANY($${branchParam}::int[])) LIMIT 1)`;
      } else {
        studentIdSql = `(SELECT s.id FROM students s WHERE TRIM(s.name) = TRIM(sm.resident) AND s.deleted_at IS NULL AND s.group_id IS NULL LIMIT 1)`;
      }
      const { rows } = await pool.query(
        `SELECT sm.id, sm.resident, sm.lesson_date, sm.topic, sm.message, sm.used, sm.used_at, sm.author_id,
                u.name AS author_name, u.username AS author_username, sm.deleted_at, sm.created_at,
                COALESCE((SELECT MAX(swm.delta) FROM student_work_marks swm WHERE swm.short_message_id = sm.id), 0) AS delta,
                ${studentIdSql} AS student_id
         FROM short_messages sm LEFT JOIN users u ON u.id = sm.author_id
         ${where} ORDER BY sm.lesson_date ${orderAsc ? 'ASC' : 'DESC'}, sm.id ${orderAsc ? 'ASC' : 'DESC'} LIMIT $${limitParam} OFFSET $${offsetParam}`,
        params
      );
      const { rows: cnt } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM short_messages sm ${where}`,
        countParams
      );
      res.json({ items: rows, total: cnt[0]?.n || 0 });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/shorts', requireAuth, async (req, res) => {
    try {
      const lessonDate = req.body?.lesson_date ? String(req.body.lesson_date).trim() : null;
      const topic = req.body?.topic ? String(req.body.topic).trim() : null;
      const linesText = req.body?.lines ? String(req.body.lines) : '';
      if (!lessonDate || !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) {
        return res.status(400).json({ error: 'lesson_date обязателен в формате YYYY-MM-DD' });
      }
      const messages = await parseShortMessagesFromLines(linesText);
      if (!messages.length) return res.status(400).json({ error: 'Нет сообщений для добавления' });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const created = [];
        const authorId = req.user.id || null;
        for (const m of messages) {
          const residentRaw = m.resident || req.body?.resident || '';
          const resident = String(residentRaw).trim() || 'Не указан';
          const { rows } = await client.query(
            `INSERT INTO short_messages (resident, lesson_date, topic, message, author_id)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [resident, lessonDate, topic, m.message, authorId]
          );
          const sm = rows[0];
          created.push(sm);
          if (m.delta === -1 || m.delta === 1) {
            try {
              const st = await client.query(
                `SELECT id, group_id FROM students WHERE TRIM(name) = $1 LIMIT 1`,
                [resident]
              );
              if (st.rows.length) {
                const sid = st.rows[0].id;
                const gid = st.rows[0].group_id || null;
                await client.query(
                  `INSERT INTO student_work_marks (student_id, group_id, author_id, short_message_id, delta)
                   VALUES ($1, $2, $3, $4, $5)`,
                  [sid, gid, authorId, sm.id, m.delta]
                );
              }
            } catch (e2) {
              console.warn('student_work_marks insert skipped:', e2.message);
            }
          }
        }
        await client.query('COMMIT');
        await logAudit(req, 'shorts.create', { count: created.length, lesson_date: lessonDate, topic });
        invalidateShorts();
        invalidateStats();
        res.status(201).json({ items: created });
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/shorts/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
      const current = await pool.query('SELECT * FROM short_messages WHERE id = $1', [id]);
      if (!current.rows.length) return res.status(404).json({ error: 'Not found' });
      const target = current.rows[0];
      const resident = req.body?.resident !== undefined ? String(req.body.resident).trim() : target.resident;
      const lessonDate = req.body?.lesson_date !== undefined ? String(req.body.lesson_date).trim() : target.lesson_date;
      const topic = req.body?.topic !== undefined ? String(req.body.topic).trim() : target.topic;
      const message = req.body?.message !== undefined ? String(req.body.message).trim() : target.message;
      let used = req.body?.used !== undefined ? Boolean(req.body.used) : Boolean(target.used);
      let usedAt = req.body?.used_at !== undefined
        ? (req.body.used_at ? String(req.body.used_at).slice(0, 10) : null)
        : (target.used_at ? String(target.used_at).slice(0, 10) : null);
      if (usedAt && !/^\d{4}-\d{2}-\d{2}$/.test(usedAt)) {
        return res.status(400).json({ error: 'used_at должен быть в формате YYYY-MM-DD' });
      }
      if (used && !usedAt) usedAt = await appTodayIso();
      if (usedAt) used = true;
      if (!used) usedAt = null;
      if (lessonDate && !/^\d{4}-\d{2}-\d{2}$/.test(lessonDate)) {
        return res.status(400).json({ error: 'lesson_date должен быть в формате YYYY-MM-DD' });
      }
      if (!resident) return res.status(400).json({ error: 'Резидент обязателен' });
      if (!message) return res.status(400).json({ error: 'Сообщение обязательно' });
      let delta;
      if (req.body?.delta !== undefined && req.body.delta !== null && req.body.delta !== '') {
        const d = parseInt(req.body.delta, 10);
        if (![-1, 0, 1].includes(d)) return res.status(400).json({ error: 'delta должен быть -1, 0 или 1' });
        delta = d;
      }
      const { rows } = await pool.query(
        `UPDATE short_messages SET resident = $1, lesson_date = $2, topic = $3, message = $4, used = $5, used_at = $6, updated_at = now() WHERE id = $7 RETURNING *`,
        [resident, lessonDate, topic, message, used, usedAt, id]
      );
      if (delta !== undefined) await syncShortMessageMark(pool, id, resident, delta, req.user.id);
      await logAudit(req, 'shorts.update', { id, resident, lesson_date: lessonDate, topic, used, used_at: usedAt, ...(delta !== undefined ? { delta } : {}) });
      invalidateShorts();
      if (delta !== undefined) invalidateStats();
      res.json({ ...rows[0], delta: delta !== undefined ? delta : await shortMessageDelta(pool, id) });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete('/api/shorts/:id', requireAuth, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
      const { rowCount } = await pool.query(
        `UPDATE short_messages SET deleted_at = now(), purge_at = now() + (COALESCE((SELECT value FROM settings WHERE key='short_messages_retention_days'), '365') || ' days')::interval WHERE id = $1 AND deleted_at IS NULL`,
        [id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Not found or already deleted' });
      await logAudit(req, 'shorts.delete', { id });
      invalidateShorts();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/shorts/:id/restore', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
      const { rowCount } = await pool.query(
        'UPDATE short_messages SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
        [id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Not found or not deleted' });
      await logAudit(req, 'shorts.restore', { id });
      invalidateShorts();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.delete('/api/shorts/:id/permanent', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
      const { rowCount } = await pool.query(
        'DELETE FROM short_messages WHERE id = $1 AND deleted_at IS NOT NULL',
        [id]
      );
      if (!rowCount) return res.status(404).json({ error: 'Not found or not deleted' });
      await logAudit(req, 'shorts.permanent-delete', { id });
      invalidateShorts();
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });
}

module.exports = {
  registerShortsRoutes,
  SHORTS_PAGE_SIZE,
  shortDateParam,
  shortDeltaParam,
  shortMessageDelta,
  syncShortMessageMark,
  parseShortMessagesFromLines,
};
