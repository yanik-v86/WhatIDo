'use strict';

const multer = require('multer');
const { resolveImgbbEndpoint, friendlyApiError } = require('./feedback-imgbb');
const { saveFeedbackVersion, FEEDBACK_VERSIONS_LIMIT } = require('./feedback-versions');
const { asyncRoute } = require('./async-route');
const { STATS_TTL_MS } = require('./cache-invalidation');
const { shortsMarkUsed, shortsRelease } = require('./shorts');

const FEEDBACK_AI_VERSION_LIMIT = FEEDBACK_VERSIONS_LIMIT;
const FEEDBACK_LIST_TTL_MS = 30 * 1000;
const FEEDBACK_TEXT_MAX = 5000;
const FEEDBACK_TOPIC_MAX = 500;
const FEEDBACK_RESIDENT_MAX = 200;
const FEEDBACK_AI_READONLY_ERROR = 'Отзыв переписан ИИ: изменять его может только автор';

function registerFeedbackRoutes(deps) {
  const {
    app,
    pool,
    requireAuth,
    requireAdmin,
    aiLimiter,
    reqStr,
    optStr,
    cacheWrap,
    scopeKey,
    branchScope,
    appTimezone,
    appTodayIso,
    groupBelongsToBranches,
    logAudit,
    invalidateFeedbacks,
    invalidateStats,
    invalidateShorts,
    wakeFeedbackWorker,
    resolveUserAiProfile,
    aiCorrectText,
    MAX_FILE_UPLOAD_BYTES,
    textDiff,
  } = deps;

async function feedbackById(user, id) {
  const { rows } = await pool.query(
    `SELECT f.*, g.name AS group_name, g.branch_id AS group_branch_id
     FROM feedbacks f
     LEFT JOIN groups g ON g.id = f.group_id
     WHERE f.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const row = rows[0];
  if (user.role !== 'admin') {
    const bid = row.branch_id ?? row.group_branch_id ?? null;
    if (bid != null) {
      const ub = user.branch_ids || [];
      if (!ub.includes(bid)) return { forbidden: true };
    } else {
      return { forbidden: true };
    }
  }
  row.branch_id = row.branch_id ?? row.group_branch_id ?? null;
  return row;
}

function feedbackWritable(fb, user) {
  if (!fb || fb.forbidden) return false;
  if (user.role === 'admin') return true;
  if (fb.ai_status !== 'done') return true;
  if (fb.author_id == null) return true;
  return Number(fb.author_id) === Number(user.id);
}

function feedbackWriteBlocked(res, fb, user) {
  if (feedbackWritable(fb, user)) return false;
  res.status(403).json({ error: FEEDBACK_AI_READONLY_ERROR });
  return true;
}

function feedbackShortIds(fb) {
  return Array.isArray(fb?.short_message_ids) ? fb.short_message_ids : [];
}

function parseFeedbackDate(s) {
  const str = typeof s === 'string' ? s.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  return str;
}

app.get('/api/feedbacks/last', requireAuth, async (req, res) => {
  try {
    const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
    if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
    const key = ['feedbacks:last:', scopeKey(req.user), resident.toLowerCase()].join(':');
    const payload = await cacheWrap(key, FEEDBACK_LIST_TTL_MS, async () => {
      const bs = branchScope(req.user);
      if (bs.ids && !bs.ids.length) return null;
      const params = [`%${resident}%`];
      let cond = 'f.deleted_at IS NULL AND f.sent_at IS NOT NULL AND f.resident ILIKE $1';
      if (bs.ids) { params.push(bs.ids); cond += ` AND f.branch_id = ANY($${params.length}::int[])`; }
      const { rows } = await pool.query(
        `SELECT f.id, f.feedback_date, f.group_id, f.resident, f.topic, f.past_review, f.text, f.ai_status, f.sent_at, f.branch_id, f.deleted_at, g.name AS group_name
         FROM feedbacks f
         LEFT JOIN groups g ON g.id = f.group_id
         WHERE ${cond}
         ORDER BY f.feedback_date DESC NULLS LAST, f.id DESC
         LIMIT 1`,
        params
      );
      return rows[0] || null;
    });
    res.json(payload);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/feedbacks/prev-date', requireAuth, async (req, res) => {
  try {
    const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
    if (!resident) return res.status(400).json({ error: 'Нужен резидент' });
    const before = parseFeedbackDate(req.query.before) || await appTodayIso();
    const exclude = parseInt(req.query.exclude, 10) || 0;
    const bs = branchScope(req.user);
    if (bs.ids && !bs.ids.length) return res.json({ date: null });
    const params = [resident, before, exclude];
    let cond = `f.deleted_at IS NULL AND f.sent_at IS NOT NULL
      AND lower(regexp_replace(trim(f.resident), '\\s+', ' ', 'g')) = lower(regexp_replace(trim($1), '\\s+', ' ', 'g'))
      AND f.feedback_date < $2 AND f.id <> $3`;
    if (bs.ids) { params.push(bs.ids); cond += ` AND f.branch_id = ANY($${params.length}::int[])`; }
    const { rows } = await pool.query(
      `SELECT max(f.feedback_date) AS prev_date FROM feedbacks f WHERE ${cond}`,
      params
    );
    res.json({ date: rows[0] && rows[0].prev_date || null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/feedbacks', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const dateFrom = parseFeedbackDate(req.query.date_from);
    const dateTo = parseFeedbackDate(req.query.date_to);
    const groupId = parseInt(req.query.group_id, 10);
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const deleted = req.query.deleted === '1';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const resident = typeof req.query.resident === 'string' ? req.query.resident.trim() : '';
    const key = ['feedbacks:list:', scopeKey(req.user), dateFrom || '', dateTo || '', groupId || '', status || '', deleted ? '1' : '', search || '', resident || '', limit || '', offset || ''].join(':');
    const payload = await cacheWrap(key, FEEDBACK_LIST_TTL_MS, async () => {
      const params = [];
      const cond = [];
      if (deleted) cond.push('f.deleted_at IS NOT NULL');
      else {
        cond.push('f.deleted_at IS NULL');
        if (status === 'sent') cond.push('f.sent_at IS NOT NULL');
        else cond.push('f.sent_at IS NULL');
      }
      if (dateFrom) { params.push(dateFrom); cond.push(`f.feedback_date >= $${params.length}`); }
      if (dateTo) { params.push(dateTo); cond.push(`f.feedback_date <= $${params.length}`); }
      if (Number.isInteger(groupId) && groupId > 0) { params.push(groupId); cond.push(`f.group_id = $${params.length}`); }
      if (resident) { params.push(`%${resident}%`); cond.push(`f.resident ILIKE $${params.length}`); }
      if (status && status !== 'sent') { params.push(status); cond.push(`f.ai_status = $${params.length}`); }
      if (search) {
        params.push(`%${search}%`);
        cond.push(`(f.resident ILIKE $${params.length} OR f.topic ILIKE $${params.length} OR f.text ILIKE $${params.length})`);
      }
      const bs = branchScope(req.user);
      if (bs.ids) { params.push(bs.ids); cond.push(`f.branch_id = ANY($${params.length}::int[])`); }
      const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
      const countParams = params.slice();
      params.push(limit, offset);
      const count = await pool.query(`SELECT COUNT(*) FROM feedbacks f ${where}`, countParams);
      const items = await pool.query(
        `SELECT f.id, f.feedback_date, f.group_id, f.resident, f.topic, f.past_review, f.short_message_ids, f.text, f.ai_status, f.ai_checked_at, f.ai_error, f.ai_profile, f.ai_prompt, f.ai_model, f.ai_duration_ms, f.sent_at, f.author_id, f.branch_id, f.deleted_at, f.purge_at, f.created_at, f.updated_at, g.name AS group_name, u.name AS author_name, u.username AS author_username, u.avatar AS author_avatar
         FROM feedbacks f
         LEFT JOIN groups g ON g.id = f.group_id
         LEFT JOIN users u ON u.id = f.author_id
         ${where}
         ORDER BY f.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params
      );
      return { items: items.rows, total: parseInt(count.rows[0].count, 10) };
    });
    res.json(payload);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.get('/api/feedbacks/work-marks', requireAuth, async (req, res) => {
  try {
    const payload = await cacheWrap('stats:feedback-work-marks:' + scopeKey(req.user), STATS_TTL_MS, async () => {
      const bs = branchScope(req.user);
      const params = [];
      let scope = ' AND 1 = 0';
      if (bs.admin) scope = '';
      else if (bs.ids.length) { params.push(bs.ids); scope = ' AND (s.group_id IS NULL OR g.branch_id = ANY($1::int[]))'; }
      const { rows } = await pool.query(
        `SELECT s.name, COALESCE(SUM(swm.delta), 0)::int AS total, count(*)::int AS marks
         FROM student_work_marks swm
         JOIN students s ON s.id = swm.student_id
         LEFT JOIN groups g ON g.id = s.group_id
         WHERE s.deleted_at IS NULL${scope}
         GROUP BY s.id, s.name
         ORDER BY s.id`,
        params
      );
      return { items: rows };
    });
    res.json(payload);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/feedbacks/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  res.json(fb);
});

app.post('/api/feedbacks', requireAuth, asyncRoute(async (req, res) => {
  const feedbackDate = parseFeedbackDate(req.body?.feedback_date);
  if (!feedbackDate) return res.status(400).json({ error: 'Некорректная дата' });
  const resident = reqStr(req.body?.resident, FEEDBACK_RESIDENT_MAX);
  const topic = optStr(req.body?.topic, FEEDBACK_TOPIC_MAX);
  const text = optStr(req.body?.text, FEEDBACK_TEXT_MAX);
  const groupId = parseInt(req.body?.group_id, 10);
  if (!Number.isInteger(groupId) || groupId < 1) return res.status(400).json({ error: 'Некорректная группа' });
  const pastReview = optStr(req.body?.past_review, 2000);
  let shortIds = Array.isArray(req.body?.short_message_ids) ? req.body.short_message_ids.map(Number).filter(v => Number.isInteger(v) && v > 0) : [];
  shortIds = [...new Set(shortIds)];
  const aiCheck = !!req.body?.ai_check;
  const aiProfile = optStr(req.body?.ai_profile, 100);
  if (req.user.role !== 'admin') {
    const ok = await groupBelongsToBranches(req.user, groupId);
    if (!ok) return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const g = await pool.query('SELECT branch_id FROM groups WHERE id = $1', [groupId]);
  if (!g.rows.length) return res.status(400).json({ error: 'Группа не найдена' });
  const branchId = g.rows[0].branch_id;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const insert = await client.query(
      `INSERT INTO feedbacks (feedback_date, group_id, resident, topic, past_review, short_message_ids, text, ai_status, ai_profile, author_id, branch_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [feedbackDate, groupId, resident, topic, pastReview, shortIds, text || '', aiCheck ? 'pending' : 'none', aiProfile || null, req.user.id, branchId]
    );
    const fb = insert.rows[0];
    await client.query('COMMIT');
    await saveFeedbackVersion(pool, fb.id, text || '', 'manual', req.user.id);
    await logAudit(req, 'feedback.create', { id: fb.id, group_id: groupId, resident, ai_check: aiCheck, ai_profile: aiProfile || null, ai_status: fb.ai_status, short_count: shortIds.length });
    invalidateFeedbacks();
    invalidateStats();
    if (aiCheck) wakeFeedbackWorker();
    res.status(201).json(fb);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}));

const imgbbUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_UPLOAD_BYTES } });

app.post('/api/feedback/imgbb-upload', requireAuth, imgbbUpload.single('image'), asyncRoute(async (req, res) => {
  const { rows } = await pool.query("SELECT key, value FROM settings WHERE key IN ('feedback_imgbb_url','feedback_imgbb_key')");
  const s = {};
  rows.forEach(r => { s[r.key] = r.value; });
  if (!s.feedback_imgbb_url || !s.feedback_imgbb_key) {
    return res.status(400).json({ error: 'Загрузка картинок не настроена: укажите URL и ключ API в настройках системы' });
  }
  if (!req.file) return res.status(400).json({ error: 'Нет файла для загрузки' });
  let target;
  try {
    target = resolveImgbbEndpoint(s.feedback_imgbb_url);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  const form = new FormData();
  form.append('key', s.feedback_imgbb_key);
  if (target.field === 'source') form.append('action', 'upload');
  form.append(target.field, new Blob([req.file.buffer], { type: req.file.mimetype || 'application/octet-stream' }), req.file.originalname || 'image.jpg');
  try {
    const r = await fetch(target.url, { method: 'POST', body: form });
    if (!r.ok) {
      const t = await r.text().catch(() => '');
      const msg = friendlyApiError(r.status, t);
      return res.status(r.status).json({ error: 'Сервер загрузки вернул ' + r.status + (msg ? ': ' + msg : '') });
    }
    const j = await r.json().catch(() => ({}));
    const img = (j && j.image) ? j.image : (j.data || {});
    if (!img || !img.url) {
      return res.status(502).json({ error: 'Некорректный ответ сервера загрузки', detail: JSON.stringify(j).slice(0, 500) });
    }
    res.json({
      url: img.url,
      deleteUrl: img.delete_url || '',
      size: img.size || 0,
      name: img.name || img.original_filename || req.file.originalname || 'image.jpg'
    });
  } catch (e) {
    console.error('Image upload error:', e);
    return res.status(502).json({ error: 'Ошибка загрузки на сервер картинок: ' + e.message });
  }
}));

app.post('/api/shorts/ai-correct', requireAuth, aiLimiter, async (req, res) => {
  try {
    const text = reqStr(req.body?.text, 5000);
    if (!text) return res.status(400).json({ error: 'Текст не указан' });
    const profileId = req.body?.profile ? String(req.body.profile) : (req.body?.model ? String(req.body.model) : null);
    const profile = await resolveUserAiProfile(profileId, req.user.id);
    if (profileId && profileId !== 'native' && !profile) return res.status(400).json({ error: 'Профиль ИИ не найден' });
    const corrected = await aiCorrectText(text, profile);
    res.json({ suggestion: corrected });
  } catch (e) {
    res.status(502).json({ error: 'Сервис ИИ недоступен: ' + e.message });
  }
});

app.put('/api/feedbacks/:id', requireAuth, asyncRoute(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const feedbackDate = parseFeedbackDate(req.body?.feedback_date);
  if (!feedbackDate) return res.status(400).json({ error: 'Некорректная дата' });
  const resident = reqStr(req.body?.resident, FEEDBACK_RESIDENT_MAX);
  const topic = optStr(req.body?.topic, FEEDBACK_TOPIC_MAX);
  const text = optStr(req.body?.text, FEEDBACK_TEXT_MAX);
  const groupId = parseInt(req.body?.group_id, 10);
  if (!Number.isInteger(groupId) || groupId < 1) return res.status(400).json({ error: 'Некорректная группа' });
  const pastReview = optStr(req.body?.past_review, 2000);
  let shortIds = Array.isArray(req.body?.short_message_ids) ? req.body.short_message_ids.map(Number).filter(v => Number.isInteger(v) && v > 0) : [];
  shortIds = [...new Set(shortIds)];
  if (req.user.role !== 'admin') {
    const ok = await groupBelongsToBranches(req.user, groupId);
    if (!ok) return res.status(403).json({ error: 'Нет доступа к этой группе' });
  }
  const aiCheck = !!req.body?.ai_check;
  const aiProfile = optStr(req.body?.ai_profile, 100);
  const prevShortIds = feedbackShortIds(fb);
  const addedShorts = shortIds.filter(sid => !prevShortIds.includes(sid));
  const removedShorts = prevShortIds.filter(sid => !shortIds.includes(sid));
  const wasSent = !!fb.sent_at;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE feedbacks SET feedback_date=$1, group_id=$2, resident=$3, topic=$4, past_review=$5, short_message_ids=$6, text=$7, ai_profile=$8,
         ai_status = CASE WHEN $9::boolean AND ai_status IN ('none','error','done','skipped') THEN 'pending' ELSE ai_status END,
         ai_error = CASE WHEN $9::boolean AND ai_status IN ('none','error','done','skipped') THEN NULL ELSE ai_error END,
         ai_checked_at = CASE WHEN $9::boolean AND ai_status IN ('none','error','done','skipped') THEN NULL ELSE ai_checked_at END,
         updated_at=now() WHERE id=$10`,
      [feedbackDate, groupId, resident, topic, pastReview, shortIds, text || '', aiProfile || null, aiCheck, id]
    );
    if (wasSent) {
      const tz = await appTimezone();
      shortsTouched = (await shortsMarkUsed(client, addedShorts, tz)) || shortsTouched;
      shortsTouched = (await shortsRelease(client, removedShorts, id)) || shortsTouched;
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await saveFeedbackVersion(pool, id, text || '', 'manual', req.user.id);
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  if (aiCheck) wakeFeedbackWorker();
  await logAudit(req, 'feedback.update', { id, ai_check: aiCheck, ai_profile: aiProfile || null });
  res.json({ ok: true });
}));

app.delete('/api/feedbacks/:id', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const d = await pool.query('SELECT COALESCE((SELECT value::int FROM settings WHERE key=\'trash_purge_days\'),30) AS d');
  const days = d.rows[0]?.d || 30;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    const upd = await client.query('UPDATE feedbacks SET deleted_at=now(), purge_at = now() + ($1 || \' days\')::interval WHERE id=$2 AND deleted_at IS NULL', [days, id]);
    if (!upd.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Уже удалён' });
    }
    if (fb.sent_at) shortsTouched = await shortsRelease(client, feedbackShortIds(fb), id);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await logAudit(req, 'feedback.delete', { id });
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  res.json({ ok: true });
});

app.put('/api/feedbacks/:id/restore', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    const upd = await client.query('UPDATE feedbacks SET deleted_at=NULL, purge_at=NULL WHERE id=$1 AND deleted_at IS NOT NULL', [id]);
    if (!upd.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Не удалён' });
    }
    if (fb.sent_at) shortsTouched = await shortsMarkUsed(client, feedbackShortIds(fb), await appTimezone());
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await logAudit(req, 'feedback.restore', { id });
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  res.json({ ok: true });
});

app.delete('/api/feedbacks/:id/permanent', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const client = await pool.connect();
  let shortsTouched = false;
  try {
    await client.query('BEGIN');
    const del = await client.query('DELETE FROM feedbacks WHERE id=$1 AND deleted_at IS NOT NULL', [id]);
    if (!del.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Не удалён' });
    }
    if (fb.sent_at) shortsTouched = await shortsRelease(client, feedbackShortIds(fb), id);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  await logAudit(req, 'feedback.permanent-delete', { id });
  invalidateFeedbacks();
  invalidateStats();
  if (shortsTouched) invalidateShorts();
  res.json({ ok: true });
});

app.put('/api/feedbacks/:id/sent', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
    const fb = await feedbackById(req.user, id);
    if (!fb) return res.status(404).json({ error: 'Not found' });
    if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
    if (feedbackWriteBlocked(res, fb, req.user)) return;
    const sent = typeof req.body?.sent === 'boolean' ? req.body.sent : null;
    if (sent === null) return res.status(400).json({ error: 'Некорректный статус' });
    const shortIds = feedbackShortIds(fb);
    const client = await pool.connect();
    let shortsTouched = false;
    try {
      await client.query('BEGIN');
      await client.query('UPDATE feedbacks SET sent_at = $1, updated_at = now() WHERE id = $2 AND deleted_at IS NULL', [sent ? new Date() : null, id]);
      if (sent) shortsTouched = await shortsMarkUsed(client, shortIds, await appTimezone());
      else shortsTouched = await shortsRelease(client, shortIds, id);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    await logAudit(req, 'feedback.sent', { id, sent, short_count: shortIds.length });
    invalidateFeedbacks();
    invalidateStats();
    if (shortsTouched) invalidateShorts();
    res.json({ ok: true, sent });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  }
});

app.post('/api/feedbacks/:id/ai/retry', requireAuth, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid id' });
  const fb = await feedbackById(req.user, id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  await pool.query(`UPDATE feedbacks SET ai_status='pending', ai_error=NULL, ai_checked_at=NULL, updated_at=now() WHERE id=$1 AND deleted_at IS NULL`, [id]);
  wakeFeedbackWorker();
  invalidateFeedbacks();
  res.json({ ok: true });
});

app.post('/api/feedbacks/requeue-failed', requireAuth, requireAdmin, async (req, res) => {
  await pool.query(`UPDATE feedbacks SET ai_status='pending', ai_error=NULL, ai_checked_at=NULL, updated_at=now() WHERE ai_status='error' AND deleted_at IS NULL`);
  wakeFeedbackWorker();
  invalidateFeedbacks();
  res.json({ ok: true });
});

app.get('/api/feedbacks/:id/versions', requireAuth, async (req, res) => {
  const fb = await feedbackById(req.user, req.params.id);
  if (!fb) return res.status(404).json({ error: 'Not found' });
  if (fb.forbidden) return res.status(403).json({ error: 'Нет доступа' });
  const { rows } = await pool.query(
    `SELECT v.id, v.feedback_id, v.text, v.source, v.created_at, u.name AS author_name, u.username AS author_username
     FROM feedback_versions v
     LEFT JOIN users u ON u.id = v.author_id
     WHERE v.feedback_id = $1
     ORDER BY v.id DESC LIMIT $2`,
    [fb.id, FEEDBACK_AI_VERSION_LIMIT]
  );
  res.json({ items: rows, current: fb.text, author_id: fb.author_id });
});

app.post('/api/feedbacks/:id/versions/:versionId/restore', requireAuth, async (req, res) => {
  const { fb, error, code } = await feedbackById(req.user, req.params.id);
  if (!fb) return res.status(code || 404).json({ error });
  if (feedbackWriteBlocked(res, fb, req.user)) return;
  const vid = Number(req.params.versionId);
  if (!Number.isInteger(vid) || vid < 1) return res.status(400).json({ error: 'Некорректный идентификатор версии' });
  const { rows: vrows } = await pool.query(
    'SELECT * FROM feedback_versions WHERE id = $1 AND feedback_id = $2',
    [vid, fb.id]
  );
  if (!vrows.length) return res.status(404).json({ error: 'Версия не найдена' });
  const version = vrows[0];
  const { rows } = await pool.query(
    `UPDATE feedbacks SET text = $1, updated_at = now() WHERE id = $2 RETURNING *`,
    [version.text, fb.id]
  );
  const d = textDiff(fb.text || '', version.text);
  await saveFeedbackVersion(pool, fb.id, version.text, 'restore', req.user.id);
  await logAudit(req, 'feedback.version.restore', {
    id: fb.id,
    changed: d.changed,
    fields: d.changed ? ['text'] : [],
    changes: d.changed
      ? [{ field: 'description', label: 'Текст отзыва', stats: d.stats, diff: d.segments, truncated: d.truncated }]
      : []
  });
  invalidateFeedbacks();
  res.json(rows[0]);
});

}

module.exports = { registerFeedbackRoutes };
