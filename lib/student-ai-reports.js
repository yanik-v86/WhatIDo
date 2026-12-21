'use strict';

const { reqInt, optDate } = require('../backup-restore');
const { collectStudentReportData, buildStudentMarkdownReport, AI_PROMPT } = require('./student-md-report');
const { listForStudent: achListForStudent } = require('./achievements');
const { studentQuizResults } = require('./quizzes');

const AI_REPORT_SUMMARY_MAX = 4000;
const AI_REPORT_TEXT_MAX = 200000;
const AI_REPORT_LIST_LIMIT = 30;
const AI_REPORT_MAX_TOKENS = 4000;
const AI_REPORT_TIMEOUT_MS = 300000;

const AI_REPORT_JSON_INSTRUCTION = `Дополнительно верни ответ строго в формате JSON, без markdown-обёртки и без пояснений вокруг:
{"summary": "<краткое резюме на 2-5 предложений: на что обратить внимание тьютору в работе именно с этим учеником>", "report": "<полный отчёт по разделам 1-6 в Markdown>"}`;

function aiReportSystemPrompt() {
  return `${AI_PROMPT}\n\n${AI_REPORT_JSON_INSTRUCTION}`;
}

function pickString(obj, keys) {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  for (const k of keys) {
    const v = obj[k];
    if (Array.isArray(v) && v.length) return v.map(x => String(x)).join('\n').trim();
  }
  return '';
}

function cleanSummary(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, AI_REPORT_SUMMARY_MAX);
}

function parseAiReportJson(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return { summary: '', report: '' };
  let body = text;
  const fence = body.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) body = fence[1].trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start !== -1 && end > start) {
    let obj = null;
    try { obj = JSON.parse(body.slice(start, end + 1)); } catch { obj = null; }
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const summary = pickString(obj, ['summary', 'резюме', 'attention', 'notes']);
      const report = pickString(obj, ['report', 'отчёт', 'отчет', 'full_report', 'analysis', 'text']);
      if (summary || report) {
        return {
          summary: cleanSummary(summary),
          report: (report || summary).slice(0, AI_REPORT_TEXT_MAX).trim(),
        };
      }
    }
  }
  return { summary: '', report: text.slice(0, AI_REPORT_TEXT_MAX) };
}

async function ensureStudentAiReportsTable(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS student_ai_reports (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    student_name TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    report TEXT NOT NULL DEFAULT '',
    date_from DATE,
    date_to DATE,
    model TEXT,
    ai_profile TEXT,
    ai_prompt TEXT,
    ai_duration_ms INT,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_student_ai_reports_student ON student_ai_reports(student_id, created_at DESC)');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_student_ai_reports_author ON student_ai_reports(author_id)');
}

function registerStudentAiReportRoutes(deps) {
  const {
    app,
    pool,
    requireAuth,
    aiLimiter,
    aiComplete,
    resolveUserAiProfile,
    getActiveProfile,
    nativeModel,
    logAudit,
    studentProfileAccess,
    branchScope,
    appTimezone,
    tzDayStart,
    tzDayEnd,
    bindTz,
  } = deps;

  async function resolveStudent(req, res) {
    let id;
    try {
      id = reqInt(req.params.id);
    } catch {
      res.status(400).json({ error: 'Неверный id ученика' });
      return null;
    }
    const acc = await studentProfileAccess(req.user, id);
    if (!acc.found) {
      res.status(acc.forbidden ? 403 : 404).json({ error: acc.forbidden ? 'Нет доступа к этому ученику' : 'Ученик не найден' });
      return null;
    }
    return id;
  }

  app.get('/api/students/:id/ai-reports', requireAuth, async (req, res) => {
    const id = await resolveStudent(req, res);
    if (!id) return;
    try {
      const { rows } = await pool.query(
        `SELECT r.id, r.student_id, r.summary, r.date_from, r.date_to, r.model, r.ai_profile,
                r.ai_duration_ms, r.created_at, r.author_id, u.name AS author_name
           FROM student_ai_reports r
           LEFT JOIN users u ON u.id = r.author_id
          WHERE r.student_id = $1
          ORDER BY r.created_at DESC, r.id DESC
          LIMIT $2`,
        [id, AI_REPORT_LIST_LIMIT]
      );
      res.json({ items: rows });
    } catch (e) {
      console.error('student ai reports list:', e);
      res.status(500).json({ error: 'Internal error' });
    }
  });

  app.get('/api/students/:id/ai-reports/:reportId', requireAuth, async (req, res) => {
    const id = await resolveStudent(req, res);
    if (!id) return;
    let reportId;
    try {
      reportId = reqInt(req.params.reportId);
    } catch {
      return res.status(400).json({ error: 'Неверный id отчёта' });
    }
    try {
      const { rows } = await pool.query(
        `SELECT r.*, u.name AS author_name
           FROM student_ai_reports r
           LEFT JOIN users u ON u.id = r.author_id
          WHERE r.id = $1 AND r.student_id = $2`,
        [reportId, id]
      );
      if (!rows.length) return res.status(404).json({ error: 'Отчёт не найден' });
      res.json({ item: rows[0] });
    } catch (e) {
      console.error('student ai report get:', e);
      res.status(500).json({ error: 'Internal error' });
    }
  });

  app.post('/api/students/:id/ai-reports', requireAuth, aiLimiter, async (req, res) => {
    const id = await resolveStudent(req, res);
    if (!id) return;
    let dateFrom = null;
    let dateTo = null;
    try {
      if (req.body && req.body.date_from) dateFrom = optDate(req.body.date_from);
      if (req.body && req.body.date_to) dateTo = optDate(req.body.date_to);
    } catch {
      return res.status(400).json({ error: 'Неверный период' });
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return res.status(400).json({ error: 'Дата «С» позже даты «По»' });
    }
    const profileId = req.body && req.body.profile ? String(req.body.profile) : null;
    const profile = await resolveUserAiProfile(profileId, req.user.id);
    if (profileId && profileId !== 'native' && !profile) {
      return res.status(400).json({ error: 'Профиль ИИ не найден' });
    }
    let data;
    let markdown;
    try {
      data = await collectStudentReportData(pool, {
        branchScope,
        appTimezone,
        tzDayStart,
        tzDayEnd,
        bindTz,
        achListForStudent,
        studentQuizResults,
      }, { studentId: id, user: req.user, dateFrom, dateTo });
      markdown = buildStudentMarkdownReport({ ...data, generatedAt: new Date() });
    } catch (e) {
      console.error('student ai report collect:', e);
      return res.status(500).json({ error: 'Не удалось собрать данные отчёта: ' + (e && e.message ? e.message : 'ошибка') });
    }
    try {
      const started = Date.now();
      const answer = await aiComplete(aiReportSystemPrompt(), markdown, AI_REPORT_MAX_TOKENS, profile, AI_REPORT_TIMEOUT_MS);
      const duration = Date.now() - started;
      const parsed = parseAiReportJson(answer);
      if (!parsed.report && !parsed.summary) {
        return res.status(502).json({ error: 'Модель вернула пустой ответ' });
      }
      let model = profile ? profile.model : null;
      if (!profile) {
        const active = getActiveProfile ? await getActiveProfile() : null;
        model = active ? active.model : (nativeModel || null);
      }
      const { rows } = await pool.query(
        `INSERT INTO student_ai_reports
           (student_id, student_name, summary, report, date_from, date_to, model, ai_profile, ai_prompt, ai_duration_ms, author_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id, student_id, summary, date_from, date_to, model, ai_profile, ai_duration_ms, created_at, author_id`,
        [id, data.student.name || '', parsed.summary, parsed.report, dateFrom, dateTo,
          model, profile ? profile.id : 'native', aiReportSystemPrompt(), duration, req.user.id]
      );
      await logAudit(req, 'student.ai-report.create', { id: rows[0].id, student_id: id, model, duration_ms: duration });
      res.json({ item: { ...rows[0], report: parsed.report, author_name: req.user.name || '' } });
    } catch (e) {
      console.error('student ai report create:', e);
      const msg = e && e.message ? e.message : 'ошибка';
      const aborted = e && (e.name === 'AbortError' || /aborted/i.test(msg));
      const detail = aborted
        ? `модель не ответила за ${Math.round(AI_REPORT_TIMEOUT_MS / 1000)} с — повторите позже или выберите другую модель`
        : msg;
      res.status(502).json({ error: 'Сервис ИИ недоступен: ' + detail });
    }
  });

  app.delete('/api/students/:id/ai-reports/:reportId', requireAuth, async (req, res) => {
    const id = await resolveStudent(req, res);
    if (!id) return;
    let reportId;
    try {
      reportId = reqInt(req.params.reportId);
    } catch {
      return res.status(400).json({ error: 'Неверный id отчёта' });
    }
    try {
      const { rows } = await pool.query('SELECT id, author_id FROM student_ai_reports WHERE id = $1 AND student_id = $2', [reportId, id]);
      if (!rows.length) return res.status(404).json({ error: 'Отчёт не найден' });
      if (req.user.role !== 'admin' && rows[0].author_id !== req.user.id) {
        return res.status(403).json({ error: 'Удалять отчёт может только автор или админ' });
      }
      await pool.query('DELETE FROM student_ai_reports WHERE id = $1', [reportId]);
      await logAudit(req, 'student.ai-report.delete', { id: reportId, student_id: id });
      res.json({ ok: true });
    } catch (e) {
      console.error('student ai report delete:', e);
      res.status(500).json({ error: 'Internal error' });
    }
  });
}

module.exports = {
  AI_REPORT_LIST_LIMIT,
  aiReportSystemPrompt,
  ensureStudentAiReportsTable,
  parseAiReportJson,
  registerStudentAiReportRoutes,
};
