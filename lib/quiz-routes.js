'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const rateLimit = require('express-rate-limit');

const {
  QUIZ_MEDIA_EXT,
  mediaKind: quizMediaKind,
  quizError,
  listQuizzes,
  createQuiz,
  rotatePublicToken,
  getQuiz,
  saveQuiz,
  softDeleteQuiz,
  restoreQuiz,
  deleteQuizPermanent,
  setCover: setQuizCover,
  addAsset: addQuizAsset,
  updateAsset: updateQuizAsset,
  deleteAsset: deleteQuizAsset,
  startAttempt: startQuizAttempt,
  restartAttempt: restartQuizAttempt,
  submitAttempt: submitQuizAttempt,
  getPublicQuiz,
  startPublicAttempt,
  submitPublicAttempt,
  lookupSystemOptions,
  lookupPublicQuizOptions,
  listAttempts: listQuizAttempts,
  getAttempt: getQuizAttempt,
  quizStats,
  cleanupQuizAssets,
} = require('./quizzes');
const { listGradeScales, createGradeScale, updateGradeScale, deleteGradeScale, listGradeImages } = require('./quiz-grades');
const { generateQuizDraft, normalizeQuizAiRequest } = require('./quiz-ai');
const { createQuizAiJob, findActiveQuizAiJob, getQuizAiJob, listQuizAiJobs } = require('./quiz-ai-jobs');

function registerQuizRoutes(deps) {
  const {
    app,
    pool,
    cache,
    storage,
    upload,
    apiLimiter,
    fileLimiter,
    aiLimiter,
    requireAuth,
    getSetting,
    logAudit,
    trashPurgeDays,
    appTimezone,
    branchScope,
    convertPhoto,
    removeUpload,
    unlinkMedia,
    sendPlayableFile,
    mimeFor,
    loadUserByToken,
    FILE_TOO_LARGE_ERROR,
    MAX_FILE_UPLOAD_BYTES,
    eventsChannel,
    wakeQuizAiWorker,
    resolveUserAiProfile,
    aiComplete,
    reqInt,
    optInt,
  } = deps;

// --- Тесты и опросы ---
function broadcastQuizzesChanged() {
  cache.publish(eventsChannel, { type: 'quizzes_changed' })
    .catch(err => console.error('Publish failed:', err.message));
}

function broadcastQuizAiStatus(job) {
  cache.publish(eventsChannel, { type: 'quiz_ai_status', job })
    .catch(err => console.error('Publish failed:', err.message));
}

const quizLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Math.max(1, parseInt(process.env.FILE_LIMIT_MAX || '1200', 10) || 1200),
  standardHeaders: true,
  legacyHeaders: false,
  store: cache.rateLimitStore('quiz-lookup', 15 * 60 * 1000),
  message: { error: 'Слишком много запросов. Попробуйте позже.' },
});

const QUIZ_MEDIA_ALLOWED = new Set(QUIZ_MEDIA_EXT.map(e => '.' + e));
const quizMediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!QUIZ_MEDIA_ALLOWED.has(ext)) return cb(new Error('Not allowed extension'));
    cb(null, true);
  },
});

app.get('/api/quizzes/files/:name', fileLimiter, async (req, res) => {
  let user = null;
  try {
    user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
  } catch (e) {
    return res.status(500).json({ error: 'Internal server error' });
  }
  if (!user || !user.is_active) return res.status(401).json({ error: 'Требуется вход' });
  const name = req.params.name;
  if (!/^[\w,.()-]+$/.test(name)) return res.status(400).end();
  const key = storage.keyFromPath(`/uploads/${name}`);
  try {
    const size = await storage.sizeOf(key);
    if (!size) return res.status(404).end();
    const kind = quizMediaKind(name);
    if (req.query.play === '1' && (kind === 'audio' || kind === 'video')) {
      const ok = await sendPlayableFile(req, res, key, name);
      if (!ok && !res.headersSent) return res.status(404).end();
      return;
    }
    const ok = await storage.streamTo(res, key, {
      cacheControl: 'private, max-age=3600',
      download: kind !== 'image',
      name,
      contentType: mimeFor(name),
    });
    if (!ok && !res.headersSent) return res.status(404).end();
  } catch (e) {
    console.error('Quiz file stream failed:', key, e.message);
    if (!res.headersSent) res.status(404).end();
  }
});

app.get('/api/grade-scales', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listGradeScales(pool, req.user) });
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить критерии оценки', 'grade scales list');
  }
});

app.get('/api/grade-scales/images', requireAuth, async (req, res) => {
  try {
    res.json({ items: await listGradeImages(pool) });
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить картинки', 'grade scale images');
  }
});

app.post('/api/grade-scales/upload', requireAuth, (req, res) => {
  upload.single('photo')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения' });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      await convertPhoto(req.file);
      res.json({ path: `/uploads/${req.file.filename}` });
    } catch (e) {
      removeUpload(req.file);
      quizError(res, e, 'Не удалось загрузить картинку', 'grade scale image upload');
    }
  });
});

app.post('/api/grade-scales', requireAuth, async (req, res) => {
  try {
    const result = await createGradeScale(pool, req.user, req.body || {});
    await logAudit(req, 'grade_scale.create', { id: result.item.id, name: result.item.name, ranges: result.item.ranges.length });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось создать критерий оценки', 'grade scale create');
  }
});

app.put('/api/grade-scales/:id', requireAuth, async (req, res) => {
  try {
    const result = await updateGradeScale(pool, reqInt(req.params.id), req.user, req.body || {});
    unlinkMedia(result.removed);
    await logAudit(req, 'grade_scale.update', { id: result.item.id, name: result.item.name, ranges: result.item.ranges.length });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось сохранить критерий оценки', 'grade scale update');
  }
});

app.delete('/api/grade-scales/:id', requireAuth, async (req, res) => {
  try {
    const id = reqInt(req.params.id);
    const result = await deleteGradeScale(pool, id, req.user);
    unlinkMedia(result.removed);
    await logAudit(req, 'grade_scale.delete', { id });
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить критерий оценки', 'grade scale delete');
  }
});

app.get('/api/quizzes', requireAuth, async (req, res) => {
  try {
    const items = await listQuizzes(pool, req.user, {
      kind: req.query.kind,
      search: req.query.search,
      mine: req.query.mine,
      deleted: req.query.deleted,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ ...items, ai_enabled: String(await getSetting('quiz_ai_enabled', 'true')) !== 'false' });
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить тесты', 'quizzes list');
  }
});

app.post('/api/quizzes', requireAuth, async (req, res) => {
  try {
    const result = await createQuiz(pool, req.user, req.body || {});
    await logAudit(req, 'quiz.create', { id: result.quiz.id, kind: result.quiz.kind, title: result.quiz.title });
    broadcastQuizzesChanged();
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось создать тест', 'quiz create');
  }
});

app.post('/api/quizzes/ai-generate', requireAuth, aiLimiter, async (req, res) => {
  try {
    if (String(await getSetting('quiz_ai_enabled', 'true')) === 'false') {
      return res.status(403).json({ error: 'ИИ-генерация тестов отключена в настройках' });
    }
    const request = normalizeQuizAiRequest(req.body || {});
    if (request.profile && request.profile !== 'native') {
      const profile = await resolveUserAiProfile(request.profile, req.user.id);
      if (!profile) return res.status(400).json({ error: 'Профиль ИИ не найден' });
    }
    const active = await findActiveQuizAiJob(pool, req.user.id);
    if (active) return res.status(409).json({ error: 'Генерация уже идёт', job: active });
    const job = await createQuizAiJob(pool, req.user, request);
    await logAudit(req, 'quiz.ai.enqueue', {
      id: job.id,
      kind: job.kind,
      count: job.count,
      prompt: String(request.prompt).slice(0, 500),
    });
    wakeQuizAiWorker();
    res.status(202).json({ job });
  } catch (e) {
    if (!e || !e.status || e.status >= 500) console.error('quiz ai enqueue:', e && e.message ? e.message : e);
    quizError(res, e, 'Не удалось запустить генерацию', 'quiz ai enqueue');
  }
});

app.get('/api/quizzes/ai-jobs/active', requireAuth, async (req, res) => {
  try {
    res.json({ job: await findActiveQuizAiJob(pool, req.user.id) });
  } catch (e) {
    quizError(res, e, 'Не удалось получить статус генерации', 'quiz ai active');
  }
});

app.get('/api/quizzes/ai-jobs', requireAuth, async (req, res) => {
  try {
    const limit = optInt(req.query.limit, 1, 100) ?? 20;
    const offset = optInt(req.query.offset, 0) ?? 0;
    res.json(await listQuizAiJobs(pool, req.user, { limit, offset }));
  } catch (e) {
    quizError(res, e, 'Не удалось получить историю генерации', 'quiz ai history');
  }
});

app.get('/api/quizzes/ai-jobs/:id', requireAuth, async (req, res) => {
  try {
    const job = await getQuizAiJob(pool, reqInt(req.params.id), req.user);
    if (!job) return res.status(404).json({ error: 'Задание не найдено' });
    res.json({ job });
  } catch (e) {
    quizError(res, e, 'Не удалось получить статус генерации', 'quiz ai job');
  }
});

app.post('/api/quizzes/assets', requireAuth, (req, res) => {
  quizMediaUpload.single('file')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      if (req.file.mimetype && /^image\/(jpeg|jpg|png|heic|heif|jfif)/.test(req.file.mimetype)) {
        await convertPhoto(req.file);
      }
      const asset = await addQuizAsset(pool, req.user, req.file, {
        caption: req.body && req.body.caption,
      });
      res.json({ item: asset });
    } catch (e) {
      removeUpload(req.file);
      quizError(res, e, 'Не удалось загрузить файл', 'quiz asset upload');
    }
  });
});

app.put('/api/quizzes/assets/:id', requireAuth, async (req, res) => {
  try {
    const asset = await updateQuizAsset(pool, reqInt(req.params.id), req.user, req.body || {});
    res.json({ item: asset });
  } catch (e) {
    quizError(res, e, 'Не удалось сохранить файл', 'quiz asset update');
  }
});

app.delete('/api/quizzes/assets/:id', requireAuth, async (req, res) => {
  try {
    const removed = await deleteQuizAsset(pool, reqInt(req.params.id), req.user);
    unlinkMedia([removed.path]);
    await logAudit(req, 'quiz.asset.delete', { path: removed.path });
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить файл', 'quiz asset delete');
  }
});

app.get('/api/quizzes/system-options', requireAuth, quizLookupLimiter, async (req, res) => {
  try {
    const scope = branchScope(req.user);
    const result = await lookupSystemOptions(pool, req.query.field, req.query.q, scope.ids);
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить подсказки', 'quiz system options');
  }
});

app.get('/api/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const data = await getQuiz(pool, reqInt(req.params.id), req.user);
    res.json(data);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить тест', 'quiz get');
  }
});

app.put('/api/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const result = await saveQuiz(pool, reqInt(req.params.id), req.user, req.body || {});
    unlinkMedia(result.removed);
    await logAudit(req, 'quiz.update', {
      id: result.quiz.id,
      kind: result.quiz.kind,
      title: result.quiz.title,
      questions: result.questions.length,
      published: result.quiz.is_published,
    });
    broadcastQuizzesChanged();
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось сохранить тест', 'quiz save');
  }
});

app.post('/api/quizzes/:id/public-token/rotate', requireAuth, async (req, res) => {
  try {
    const result = await rotatePublicToken(pool, reqInt(req.params.id), req.user);
    await logAudit(req, 'quiz.public-token.rotate', { id: result.id });
    broadcastQuizzesChanged();
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось обновить ссылку', 'quiz public token rotate');
  }
});

app.delete('/api/quizzes/:id', requireAuth, async (req, res) => {
  try {
    const result = await softDeleteQuiz(pool, reqInt(req.params.id), req.user, await trashPurgeDays());
    await logAudit(req, 'quiz.delete', { id: result.id, purge_days: result.purge_days });
    broadcastQuizzesChanged();
    res.json({ ok: true, purge_days: result.purge_days });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить тест', 'quiz delete');
  }
});

app.put('/api/quizzes/:id/restore', requireAuth, async (req, res) => {
  try {
    const result = await restoreQuiz(pool, reqInt(req.params.id), req.user);
    await logAudit(req, 'quiz.restore', { id: result.id });
    broadcastQuizzesChanged();
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось восстановить тест', 'quiz restore');
  }
});

app.delete('/api/quizzes/:id/permanent', requireAuth, async (req, res) => {
  try {
    const result = await deleteQuizPermanent(pool, reqInt(req.params.id), req.user);
    unlinkMedia(result.paths);
    await logAudit(req, 'quiz.permanent-delete', { id: reqInt(req.params.id) });
    broadcastQuizzesChanged();
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить тест', 'quiz permanent delete');
  }
});

app.post('/api/quizzes/:id/cover', requireAuth, (req, res) => {
  upload.single('photo')(req, res, async err => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
      if (err.message === 'Only images') return res.status(400).json({ error: 'Допустимы только изображения' });
      return res.status(400).json({ error: 'Недопустимый файл' });
    }
    if (!req.file) return res.status(400).json({ error: 'Файл обязателен' });
    try {
      await convertPhoto(req.file);
      const result = await setQuizCover(pool, reqInt(req.params.id), req.user, `/uploads/${req.file.filename}`);
      unlinkMedia([result.old]);
      await logAudit(req, 'quiz.cover', { id: reqInt(req.params.id), path: result.cover_path });
      broadcastQuizzesChanged();
      res.json({ item: { path: result.cover_path } });
    } catch (e) {
      removeUpload(req.file);
      quizError(res, e, 'Не удалось загрузить обложку', 'quiz cover upload');
    }
  });
});

app.delete('/api/quizzes/:id/cover', requireAuth, async (req, res) => {
  try {
    const result = await setQuizCover(pool, reqInt(req.params.id), req.user, null);
    unlinkMedia([result.old]);
    await logAudit(req, 'quiz.cover.delete', { id: reqInt(req.params.id) });
    broadcastQuizzesChanged();
    res.json({ ok: true });
  } catch (e) {
    quizError(res, e, 'Не удалось удалить обложку', 'quiz cover delete');
  }
});

app.post('/api/quizzes/:id/attempts', requireAuth, async (req, res) => {
  try {
    const result = await startQuizAttempt(pool, reqInt(req.params.id), req.user);
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось начать попытку', 'quiz attempt start');
  }
});

app.post('/api/quizzes/:id/attempts/restart', requireAuth, async (req, res) => {
  try {
    const result = await restartQuizAttempt(pool, reqInt(req.params.id), req.user);
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось начать попытку заново', 'quiz attempt restart');
  }
});

app.get('/api/quizzes/:id/attempts', requireAuth, async (req, res) => {
  try {
    const result = await listQuizAttempts(pool, reqInt(req.params.id), req.user, {
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить попытки', 'quiz attempts list');
  }
});

app.get('/api/quizzes/:id/attempts/:attemptId', requireAuth, async (req, res) => {
  try {
    const result = await getQuizAttempt(
      pool,
      reqInt(req.params.id),
      reqInt(req.params.attemptId),
      req.user
    );
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить попытку', 'quiz attempt get');
  }
});

app.put('/api/quizzes/:id/attempts/:attemptId', requireAuth, async (req, res) => {
  try {
    const result = await submitQuizAttempt(
      pool,
      reqInt(req.params.id),
      reqInt(req.params.attemptId),
      req.user,
      req.body || {}
    );
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось завершить попытку', 'quiz attempt submit');
  }
});

app.get('/api/quizzes/:id/stats', requireAuth, async (req, res) => {
  try {
    const result = await quizStats(pool, reqInt(req.params.id), req.user, {
      date_from: req.query.date_from,
      date_to: req.query.date_to,
      student_id: req.query.student_id,
      group_id: req.query.group_id,
      branch_id: req.query.branch_id,
      module_id: req.query.module_id,
      tz: await appTimezone(),
    });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить статистику', 'quiz stats');
  }
});

app.get('/api/public-quizzes/:token', apiLimiter, async (req, res) => {
  try {
    res.json(await getPublicQuiz(pool, req.params.token));
  } catch (e) {
    quizError(res, e, 'Тест не найден', 'public quiz get');
  }
});

app.post('/api/public-quizzes/:token/attempts', apiLimiter, async (req, res) => {
  try {
    res.json(await startPublicAttempt(pool, req.params.token, {
      name: req.body?.name,
      code: typeof req.body?.code === 'string' ? req.body.code : '',
    }));
  } catch (e) {
    quizError(res, e, 'Не удалось начать прохождение', 'public quiz attempt start');
  }
});

app.put('/api/public-quizzes/:token/attempts/:attemptId', apiLimiter, async (req, res) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const result = await submitPublicAttempt(
      pool,
      req.params.token,
      reqInt(req.params.attemptId),
      token,
      req.body || {}
    );
    res.json({
      attempt: result.attempt,
      result: result.result,
      revealed: result.revealed,
      anonymous: !result.attempt.guest_name,
    });
  } catch (e) {
    quizError(res, e, 'Не удалось отправить ответы', 'public quiz attempt submit');
  }
});

app.get('/api/public-quizzes/:token/options', quizLookupLimiter, async (req, res) => {
  try {
    const result = await lookupPublicQuizOptions(pool, req.params.token, {
      field: req.query.field,
      query: req.query.q,
      code: req.query.code,
    });
    res.json(result);
  } catch (e) {
    quizError(res, e, 'Не удалось загрузить подсказки', 'public quiz options');
  }
});

app.get('/api/public-quizzes/files/:name', fileLimiter, async (req, res) => {
  const name = req.params.name;
  if (!/^[\w,.()-]+$/.test(name)) return res.status(400).end();
  try {
    const { rows } = await pool.query(
      `SELECT 1
         FROM quiz_assets a
         LEFT JOIN quiz_questions qq ON qq.id = a.question_id
         LEFT JOIN quiz_options qo ON qo.id = a.option_id
         LEFT JOIN quiz_questions oq ON oq.id = qo.question_id
         JOIN quizzes q ON q.id = COALESCE(a.quiz_id, qq.quiz_id, oq.quiz_id)
        WHERE a.path = $1
          AND q.allow_anonymous = true
          AND q.is_published = true AND q.deleted_at IS NULL
        LIMIT 1`,
      [`/uploads/${name}`]
    );
    if (!rows.length) return res.status(404).end();
    const key = storage.keyFromPath(`/uploads/${name}`);
    const kind = quizMediaKind(name);
    if (req.query.play === '1' && (kind === 'audio' || kind === 'video')) {
      const ok = await sendPlayableFile(req, res, key, name);
      if (!ok && !res.headersSent) return res.status(404).end();
      return;
    }
    const ok = await storage.streamTo(res, key, {
      cacheControl: 'private, max-age=3600',
      download: kind !== 'image',
      name,
      contentType: mimeFor(name),
    });
    if (!ok && !res.headersSent) return res.status(404).end();
  } catch (e) {
    console.error('Public quiz file failed:', name, e.message);
    if (!res.headersSent) res.status(404).end();
  }
});

setInterval(() => {
  cleanupQuizAssets(pool, 24)
    .then(r => unlinkMedia(r.paths))
    .catch(err => console.error('Quiz assets cleanup:', err.message));
}, 6 * 60 * 60 * 1000).unref();

async function runQuizAiJob(job) {
  if (String(await getSetting('quiz_ai_enabled', 'true')) === 'false') {
    throw new Error('ИИ-генерация тестов отключена в настройках');
  }
  return generateQuizDraft(pool, { id: job.user_id, role: 'tutor' }, {
    prompt: job.prompt,
    kind: job.kind,
    count: job.question_count,
    difficulty: job.difficulty,
    profile: job.profile,
  }, {
    complete: aiComplete,
    resolveProfile: resolveUserAiProfile,
  });
}

async function onQuizAiDone({ row, result, status, error }) {
  try {
    if (status === 'done') {
      if (logAudit) {
        await logAudit(null, 'quiz.ai.generate', {
          id: result.quiz.id,
          job_id: row.id,
          kind: result.quiz.kind,
          title: result.quiz.title,
          questions: result.questions,
          model: result.model,
          prompt: String(row.prompt || '').slice(0, 500),
        });
      }
      broadcastQuizzesChanged();
      broadcastQuizAiStatus({
        id: row.id,
        user_id: row.user_id,
        status: 'done',
        quiz_id: result.quiz.id,
        questions: result.questions,
        model: result.model,
        error: null,
      });
    } else {
      if (logAudit) {
        await logAudit(null, 'quiz.ai.error', {
          id: row.id,
          error: String(error || '').slice(0, 500),
          prompt: String(row.prompt || '').slice(0, 500),
        });
      }
      broadcastQuizAiStatus({
        id: row.id,
        user_id: row.user_id,
        status: 'error',
        quiz_id: null,
        questions: null,
        model: null,
        error: error || null,
      });
    }
  } catch (e) {
    console.error('Quiz AI onDone error:', e.message);
  }
}


  return { runQuizAiJob, onQuizAiDone };
}

module.exports = { registerQuizRoutes };
