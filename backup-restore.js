const crypto = require('crypto');
const { normalizeStudentStatus } = require('./lib/students');
const { normalizeUserColor } = require('./lib/users');
const { normalizeVoiceDuration, normalizeVoiceWaveform, normalizeVoiceTranscript } = require('./lib/chat-voice');
const PHOTO_JOB_ACTIONS = new Set(['ai', 'ai_face', 'ai_upscale', 'enhance', 'restore', 'rollback']);
const LESSON_REPORT_TEXT_MAX = 5000;
const LESSON_REPORT_TOPIC_MAX = 300;
const LESSON_REPORT_COMMENT_MAX = 2000;
const BACKUP_FORMAT_VERSION = 2;
const BACKUP_MIN_FORMAT_VERSION = 1;
const USER_SETTING_VALUE_MAX = {
  feedback_prompt: 15000,
  feedback_profile: 100,
  feedback_models: 16000,
  feedback_prompts: 320000,
  farewell_prompt: 15000,
  farewell_profile: 100,
  farewell_prompts: 320000,
  sidebar_marks: 8000,
  quiz_pins: 8000,
  dock_settings: 8000,
};
const USER_SETTING_VALUE_MAX_DEFAULT = 320000;
const SETTINGS_VALUE_MAX = 320000;
const BACKUP_TABLES = [
  'groups', 'students', 'entries', 'project_files', 'branches', 'users', 'user_branches',
  'user_settings', 'user_notes',
  'group_photos', 'entry_photos', 'modules', 'student_photos', 'share_links', 'photo_jobs',
  'lesson_reports', 'lesson_report_versions', 'lesson_report_attachments', 'audit_log', 'notifications',
  'notification_reads', 'banned_ips', 'chat_threads', 'chat_messages', 'chat_attachments',
  'short_messages', 'feedbacks', 'feedback_versions', 'bookmarks', 'software', 'student_face_refs', 'photo_faces',
  'student_work_marks', 'achievement_types', 'student_achievements', 'doc_sections', 'doc_articles', 'doc_images', 'doc_files', 'sidebar_items', 'digests', 'digest_images', 'farewell_messages', 'calendar_events', 'calendar_action_log',
  'quizzes', 'quiz_questions', 'quiz_options', 'quiz_assets', 'quiz_attempts', 'quiz_attempt_answers',
  'quiz_grade_scales', 'quiz_grade_ranges',
  'student_ai_reports',
];
const BACKUP_SEQUENCE_TABLES = [
  'groups', 'students', 'entries', 'project_files', 'branches', 'users', 'user_notes', 'group_photos',
  'entry_photos', 'modules', 'student_photos', 'share_links', 'photo_jobs', 'lesson_reports',
  'lesson_report_versions', 'lesson_report_attachments', 'feedback_versions', 'audit_log', 'notifications', 'chat_threads', 'chat_messages',
  'chat_attachments', 'short_messages', 'feedbacks', 'bookmarks', 'software', 'student_face_refs', 'photo_faces',
  'student_work_marks', 'achievement_types', 'student_achievements', 'doc_sections', 'doc_articles', 'doc_images', 'doc_files', 'sidebar_items', 'digests', 'digest_images', 'farewell_messages', 'calendar_events', 'calendar_action_log',
  'quizzes', 'quiz_questions', 'quiz_options', 'quiz_assets', 'quiz_attempts', 'quiz_attempt_answers',
  'quiz_grade_scales', 'quiz_grade_ranges',
  'student_ai_reports',
];

function isSupportedBackupVersion(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.groups)) return false;
  const v = Number(data.version);
  return Number.isInteger(v) && v >= BACKUP_MIN_FORMAT_VERSION && v <= BACKUP_FORMAT_VERSION;
}

function restoredCounts(ndata) {
  const out = {};
  for (const tbl of BACKUP_TABLES) out[tbl] = Array.isArray(ndata[tbl]) ? ndata[tbl].length : 0;
  out.settings = Object.keys(ndata.settings || {}).length;
  return out;
}

const SAFE_NAME = /^[\w,.()-]+$/;

function isSafeUploadPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/uploads/')) return false;
  const name = p.slice('/uploads/'.length);
  return name !== '' && !name.includes('/') && !name.includes('..') && SAFE_NAME.test(name);
}

function reqInt(v) {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error('Invalid integer');
  return n;
}

function optInt(v, lo = -Infinity, hi = Infinity) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error('Invalid integer');
  return n;
}

function optFloat(v, lo = -Infinity, hi = Infinity) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(hi, Math.max(lo, n));
}

function reqStr(v, max) {
  if (typeof v !== 'string') throw new Error('Invalid string');
  const s = v.trim();
  if (!s || s.length > max) throw new Error('Invalid string length');
  return s;
}

function optStr(v, max) {
  if (v === null || v === undefined || v === '') return null;
  return reqStr(v, max);
}

function optText(v, max) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') throw new Error('Invalid string');
  const s = v.trim();
  if (s.length > max) throw new Error('Invalid string length');
  return s;
}

function optTs(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) throw new Error('Invalid timestamp');
  return v;
}

function reqTs(v) {
  const s = optTs(v);
  if (!s) throw new Error('Invalid timestamp');
  return s;
}

function optJsonText(v, max) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    if (Array.isArray(v)) throw new Error('Invalid json');
    v = JSON.stringify(v);
  }
  const s = String(v);
  if (!s || s.length > max) throw new Error('Invalid json');
  return s;
}

function reqIp(v) {
  const s = reqStr(v, 64);
  if (!/^[0-9a-fA-F:.]+$/.test(s)) throw new Error('Invalid ip');
  return s;
}

function optTime(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !/^\d{2}:\d{2}(:\d{2})?$/.test(v)) throw new Error('Invalid time');
  return v;
}

function optDate(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('Invalid date');
  return v;
}

function reqDate(v) {
  const s = optDate(v);
  if (!s) throw new Error('Invalid date');
  return s;
}

function optBool(v) {
  if (v === null || v === undefined) return null;
  return !!v;
}

function reqToken(v) {
  if (typeof v !== 'string' || !/^[0-9a-f]{16,64}$/.test(v)) throw new Error('Invalid token');
  return v;
}

function reqUploadPath(v, max) {
  if (typeof v !== 'string' || v.length > max) throw new Error('Invalid path');
  if (!isSafeUploadPath(v)) throw new Error('Invalid upload path');
  return v;
}

function optUploadPath(v, max) {
  if (v === null || v === undefined) return null;
  return reqUploadPath(v, max);
}

const ORIGINALS_PATH_RE = /^\/uploads\/\.originals\/[\w.,()-]+$/;

function reqPhotoRefPath(v, max) {
  if (typeof v !== 'string' || v.length > max) throw new Error('Invalid photo path');
  if (isSafeUploadPath(v) || ORIGINALS_PATH_RE.test(v)) return v;
  throw new Error('Invalid photo path');
}

function optPhotoRefPath(v, max) {
  if (v === null || v === undefined) return null;
  return reqPhotoRefPath(v, max);
}

function photoRefKey(p) {
  if (typeof p !== 'string') return null;
  if (isSafeUploadPath(p) || ORIGINALS_PATH_RE.test(p)) return p.slice('/uploads/'.length);
  return null;
}

const AI_STATUSES = new Set(['pending', 'processing', 'done', 'skipped', 'error', 'reverted']);

function optAiText(v, max) {
  if (v === null || v === undefined) return null;
  return reqStr(v, max);
}

function reqAiStatus(v, fallback) {
  if (v === null || v === undefined) return fallback;
  const s = String(v);
  if (s === 'processing') return 'pending';
  return AI_STATUSES.has(s) ? s : fallback;
}

function normalizeAiStatus(v) {
  if (v === null || v === undefined) return 'none';
  const s = String(v);
  if (s === 'none' || s === 'pending') return s;
  if (s === 'processing') return 'pending';
  return ['done', 'skipped', 'error'].includes(s) ? s : 'none';
}

function optCount(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}

function normalizeLessonVersionChanges(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).map(c => {
    const field = typeof c?.field === 'string' ? c.field.trim().slice(0, 40) : '';
    if (!field) return null;
    const out = { field, label: typeof c?.label === 'string' ? c.label.slice(0, 100) : '' };
    if (c.stats && typeof c.stats === 'object' && !Array.isArray(c.stats)) {
      out.stats = {
        chars_before: optCount(c.stats.chars_before),
        chars_after: optCount(c.stats.chars_after),
        added_words: optCount(c.stats.added_words),
        removed_words: optCount(c.stats.removed_words),
      };
    } else {
      out.before = c.before === null || c.before === undefined ? '' : String(c.before).slice(0, 500);
      out.after = c.after === null || c.after === undefined ? '' : String(c.after).slice(0, 500);
    }
    return out;
  }).filter(Boolean);
}

const PROFILE_HREF_RE = /^(https?:\/\/|mailto:|tel:|\/|#)/i;
const PROFILE_EMAIL_RE = /^[\w.+-]+@[\w-]+\.[\w.-]{2,}$/;

function profText(v, max) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') throw new Error('Ожидалась строка');
  const s = v.trim();
  if (!s) return null;
  if (s.length > max) throw new Error('Слишком длинное значение');
  return s;
}

function profIcon(v) {
  const s = String(v || '').trim().toLowerCase();
  return /^[a-z0-9-]{1,32}$/.test(s) ? s : 'link';
}

function profHref(v) {
  const s = String(v || '').trim();
  if (!s || s.length > 500) return null;
  return (PROFILE_HREF_RE.test(s) || PROFILE_EMAIL_RE.test(s)) ? s : null;
}

function profList(v, max, fn) {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw new Error('Ожидался список');
  const out = [];
  for (const item of v.slice(0, max)) {
    const row = fn(item);
    if (row) out.push(row);
  }
  return out;
}

function sanitizeStudentProfile(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Ожидался объект профиля');
  const out = {
    role: profText(raw.role, 200),
    status: profText(raw.status, 60),
    status_note: profText(raw.status_note, 120),
    city: profText(raw.city, 120),
    mentor: profText(raw.mentor, 150),
    joined: profText(raw.joined, 120),
    bio: profText(raw.bio, 2000),
    quote: profText(raw.quote, 300),
    tags: profList(raw.tags, 20, t => profText(t, 40)),
    achievements: profList(raw.achievements, 40, a => profText(a, 200)),
    contacts: profList(raw.contacts, 20, c => {
      if (!c || typeof c !== 'object') return null;
      const label = profText(c.label, 120);
      if (!label) return null;
      return { icon: profIcon(c.icon), label, href: profHref(c.href) };
    }),
    skills: profList(raw.skills, 80, s => {
      if (!s || typeof s !== 'object') return null;
      const name = profText(s.name, 120);
      if (!name) return null;
      const value = (s.value === null || s.value === undefined || s.value === '') ? null : optInt(s.value, 0, 100);
      return { group: profText(s.group, 80) || 'Навыки', name, level: profText(s.level, 40), value };
    }),
    experience: profList(raw.experience, 30, e => {
      if (!e || typeof e !== 'object') return null;
      const title = profText(e.title, 160);
      if (!title) return null;
      return {
        title,
        company: profText(e.company, 160),
        period: profText(e.period, 80),
        date: profText(e.date, 40),
        badge: profText(e.badge, 40),
        description: profText(e.description, 800),
        tags: profList(e.tags, 10, t => profText(t, 40)),
      };
    }),
    education: profList(raw.education, 60, m => {
      if (!m || typeof m !== 'object') return null;
      const module = profText(m.module, 200);
      if (!module) return null;
      const progress = (m.progress === null || m.progress === undefined || m.progress === '') ? null : optInt(m.progress, 0, 100);
      return { module, progress, grade: profText(m.grade, 80), teacher: profText(m.teacher, 150) };
    }),
    stats: profList(raw.stats, 12, s => {
      if (!s || typeof s !== 'object') return null;
      const label = profText(s.label, 80);
      const value = (s.value === null || s.value === undefined) ? null : String(s.value).trim().slice(0, 20);
      if (!label || !value) return null;
      return {
        icon: profIcon(s.icon || 'star'),
        value,
        suffix: profText(s.suffix, 20),
        label,
        hint: profText(s.hint, 120),
        delta: profText(s.delta, 60),
      };
    }),
  };
  const hasData = Object.values(out).some(v => (Array.isArray(v) ? v.length > 0 : v !== null));
  return hasData ? out : null;
}

function normalizeRestoreData(data) {
  const groups = (data.groups || []).map(x => ({
    id: reqInt(x.id),
    name: reqStr(x.name, 100),
    created_at: optTs(x.created_at),
    day_of_week: optInt(x.day_of_week, 0, 6),
    time_start: optTime(x.time_start),
    time_end: optTime(x.time_end),
    branch_id: optInt(x.branch_id, 0, 2147483647),
    tutor_id: optInt(x.tutor_id, 0, 2147483647),
    cover_path: optUploadPath(x.cover_path, 255),
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
    hidden: !!x.hidden,
  }));
  const students = (data.students || []).map(x => ({
    id: reqInt(x.id),
    name: reqStr(x.name, 150),
    created_at: optTs(x.created_at),
    group_id: optInt(x.group_id, 0, 2147483647),
    photo_path: optUploadPath(x.photo_path, 255),
    profile: sanitizeStudentProfile(x.profile),
    status: normalizeStudentStatus(x.status) || 'active',
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
  }));
  const entries = (data.entries || []).map(x => ({
    id: reqInt(x.id),
    student_name: reqStr(x.student_name, 150),
    group_id: reqInt(x.group_id),
    module_id: optInt(x.module_id, 0, 2147483647),
    rating: optInt(x.rating, 1, 10),
    description: reqStr(x.description, 100000),
    description_original: optAiText(x.description_original, 100000) ?? reqStr(x.description, 100000),
    description_ai: optAiText(x.description_ai, 100000),
    ai_status: reqAiStatus(x.ai_status, 'skipped'),
    ai_checked_at: optTs(x.ai_checked_at),
    ai_error: optAiText(x.ai_error, 500),
    photo_path: optUploadPath(x.photo_path, 255),
    photo_original_path: optPhotoRefPath(x.photo_original_path, 255),
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
    created_at: optTs(x.created_at),
  }));
  const project_files = (data.project_files || []).map(x => ({
    id: reqInt(x.id),
    entry_id: optInt(x.entry_id, 0, 2147483647),
    token: reqToken(x.token),
    path: reqUploadPath(x.path, 255),
    name: reqStr(x.name, 255),
    size: optInt(x.size, 0, Number.MAX_SAFE_INTEGER),
    detached_at: optTs(x.detached_at),
    created_at: optTs(x.created_at),
  }));
  const branches = (data.branches || []).map(x => ({
    id: reqInt(x.id),
    name: reqStr(x.name, 200),
    address: optStr(x.address, 1000),
    phone: optStr(x.phone, 50),
    color: normalizeUserColor(x.color),
    created_at: optTs(x.created_at),
  }));
  const users = (data.users || []).map(x => ({
    id: reqInt(x.id),
    username: reqStr(x.username, 100),
    password_hash: reqStr(x.password_hash, 255),
    name: optStr(x.name, 150),
    avatar: optUploadPath(x.avatar, 255),
    color: normalizeUserColor(x.color),
    role: (x.role === 'admin' || x.role === 'tutor') ? x.role : 'tutor',
    is_active: !!x.is_active,
    created_at: optTs(x.created_at),
  }));
  const user_branches = (data.user_branches || []).map(x => ({
    user_id: reqInt(x.user_id),
    branch_id: reqInt(x.branch_id),
  }));
  const modules = (data.modules || []).map(x => ({
    id: reqInt(x.id),
    name: reqStr(x.name, 200),
    description: optText(x.description, 2000),
    lessons_count: optInt(x.lessons_count, 0, 10000) ?? 0,
    is_active: x.is_active !== false,
    has_attachments: x.has_attachments === true,
    photo_path: optUploadPath(x.photo_path, 255),
    created_at: optTs(x.created_at),
  }));
  const entry_photos = (data.entry_photos || []).map(x => ({
    id: reqInt(x.id),
    entry_id: reqInt(x.entry_id),
    photo_path: reqUploadPath(x.photo_path, 255),
    caption: optStr(x.caption, 10000),
    sort_order: optInt(x.sort_order, -2147483648, 2147483647),
    face_scanned_at: optTs(x.face_scanned_at),
    face_img_width: optInt(x.face_img_width, 1, 100000),
    face_img_height: optInt(x.face_img_height, 1, 100000),
    created_at: optTs(x.created_at),
  }));
  const student_photos = (data.student_photos || []).map(x => ({
    id: reqInt(x.id),
    student_id: reqInt(x.student_id),
    photo_path: reqUploadPath(x.photo_path, 255),
    created_at: optTs(x.created_at),
  }));
  const group_photos = (data.group_photos || []).map(x => ({
    id: reqInt(x.id),
    group_id: reqInt(x.group_id),
    photo_path: reqUploadPath(x.photo_path, 255),
    photo_original_path: optPhotoRefPath(x.photo_original_path, 255),
    caption: optStr(x.caption, 10000),
    taken_at: optDate(x.taken_at),
    sort_order: optInt(x.sort_order, -2147483648, 2147483647),
    face_scanned_at: optTs(x.face_scanned_at),
    face_img_width: optInt(x.face_img_width, 1, 100000),
    face_img_height: optInt(x.face_img_height, 1, 100000),
    created_at: optTs(x.created_at),
  }));
  const share_links = (data.share_links || []).map(x => ({
    id: reqInt(x.id),
    token: optStr(x.token, 40),
    name: reqStr(x.name, 200),
    group_id: optInt(x.group_id, 0, 2147483647),
    student_name: optStr(x.student_name, 150),
    date_from: optDate(x.date_from),
    date_to: optDate(x.date_to),
    show_student_names: optBool(x.show_student_names),
    expires_at: optTs(x.expires_at),
    access_password_hash: optStr(x.access_password_hash, 255),
    message: optStr(x.message, 2000),
    link_url: optStr(x.link_url, 500),
    show_student_message: optBool(x.show_student_message),
    show_entry_date: optBool(x.show_entry_date),
    show_group_photos: optBool(x.show_group_photos),
    created_at: optTs(x.created_at),
  }));
  const lesson_reports = (data.lesson_reports || []).map(x => ({
    id: reqInt(x.id),
    group_id: reqInt(x.group_id),
    lesson_date: reqDate(x.lesson_date),
    lesson_time: optTime(x.lesson_time),
    topic: optStr(x.topic, LESSON_REPORT_TOPIC_MAX),
    internal_comment: optStr(x.internal_comment, LESSON_REPORT_COMMENT_MAX),
    text: reqStr(x.text, LESSON_REPORT_TEXT_MAX),
    text_original: optStr(x.text_original, LESSON_REPORT_TEXT_MAX),
    text_ai: optStr(x.text_ai, LESSON_REPORT_TEXT_MAX),
    ai_status: optStr(x.ai_status, 20),
    ai_checked_at: optTs(x.ai_checked_at),
    ai_error: optStr(x.ai_error, 500),
    author_id: optInt(x.author_id, 0, 2147483647),
    branch_id: optInt(x.branch_id, 0, 2147483647),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  }));
  const lesson_report_versions = (data.lesson_report_versions || []).map(x => ({
    id: reqInt(x.id),
    lesson_report_id: reqInt(x.lesson_report_id),
    text: reqStr(x.text, LESSON_REPORT_TEXT_MAX),
    source: optStr(x.source, 20),
    author_id: optInt(x.author_id, 0, 2147483647),
    changes: normalizeLessonVersionChanges(x.changes),
    created_at: optTs(x.created_at),
  }));
  const lesson_report_attachments = (data.lesson_report_attachments || []).map(x => ({
    id: reqInt(x.id),
    lesson_report_id: reqInt(x.lesson_report_id),
    token: reqStr(x.token, 64),
    kind: x.kind === 'link' ? 'link' : 'file',
    path: optUploadPath(x.path),
    url: optStr(x.url, 1000),
    name: reqStr(x.name, 255),
    size: optInt(x.size, 0, 2147483647) || 0,
    author_only: x.author_only === true,
    author_id: optInt(x.author_id, 0, 2147483647),
    created_at: optTs(x.created_at),
  }));
  const settings = {};
  for (const [k, v] of Object.entries(data.settings || {})) {
    const value = String(v);
    if (value.length > SETTINGS_VALUE_MAX) throw new Error('Invalid string length');
    settings[reqStr(k, 100)] = value;
  }
  const audit_log = (data.audit_log || []).map(x => ({
    id: reqInt(x.id),
    user_id: optInt(x.user_id, 0, 2147483647),
    action: reqStr(x.action, 100),
    target: optJsonText(x.target, 200000),
    ip: optStr(x.ip, 45),
    created_at: optTs(x.created_at),
  }));
  const NOTIFICATION_LEVELS = new Set(['info', 'success', 'warning', 'critical']);
  const notifications = (data.notifications || []).map(x => ({
    id: reqInt(x.id),
    type: reqStr(x.type, 50),
    level: (x.level && NOTIFICATION_LEVELS.has(x.level)) ? x.level : 'info',
    title: reqStr(x.title, 200),
    body: optStr(x.body, 2000),
    link: optStr(x.link, 255),
    target: optJsonText(x.target, 20000),
    admin_only: !!x.admin_only,
    branch_id: optInt(x.branch_id, 0, 2147483647),
    user_id: optInt(x.user_id, 0, 2147483647),
    created_at: optTs(x.created_at),
  }));
  const notification_reads = (data.notification_reads || []).map(x => ({
    user_id: reqInt(x.user_id),
    notification_id: reqInt(x.notification_id),
    read_at: optTs(x.read_at),
  }));
  const banned_ips = (data.banned_ips || []).map(x => ({
    ip: reqIp(x.ip),
    reason: reqStr(x.reason, 100),
    banned_until: reqTs(x.banned_until),
    created_at: optTs(x.created_at),
  }));
  const PHOTO_JOB_STATUSES = new Set(['pending', 'processing', 'done', 'error', 'rejected']);
  const photo_jobs = (data.photo_jobs || []).map(x => ({
    id: reqInt(x.id),
    entry_id: optInt(x.entry_id, 1, 2147483647),
    group_photo_id: optInt(x.group_photo_id, 1, 2147483647),
    action: (x.action && PHOTO_JOB_ACTIONS.has(x.action)) ? x.action : 'ai',
    params: optJsonText(x.params, 20000),
    before_path: optPhotoRefPath(x.before_path, 255),
    after_path: optPhotoRefPath(x.after_path, 255),
    status: (x.status && PHOTO_JOB_STATUSES.has(x.status)) ? x.status : 'pending',
    applied: !!x.applied,
    attempts: optInt(x.attempts, 0, 2147483647) ?? 0,
    error: optStr(x.error, 4000),
    created_at: optTs(x.created_at),
    finished_at: optTs(x.finished_at),
  }));
  const chat_threads = (data.chat_threads || []).map(x => ({
    id: reqInt(x.id),
    tutor_id: reqInt(x.tutor_id),
    peer_id: optInt(x.peer_id),
    last_message_at: optTs(x.last_message_at),
    last_message_text: optStr(x.last_message_text, 300),
    tutor_unread: optInt(x.tutor_unread, 0, 2147483647) ?? 0,
    admin_unread: optInt(x.admin_unread, 0, 2147483647) ?? 0,
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
    created_at: optTs(x.created_at),
  }));
  const chat_messages = (data.chat_messages || []).map(x => ({
    id: reqInt(x.id),
    thread_id: reqInt(x.thread_id),
    sender_id: reqInt(x.sender_id),
    body: optText(x.body, 5000),
    edited_at: optTs(x.edited_at),
    deleted_at: optTs(x.deleted_at),
    reply_to_id: optInt(x.reply_to_id, 1, 2147483647),
    created_at: optTs(x.created_at),
  }));
  const chat_attachments = (data.chat_attachments || []).map(x => ({
    id: reqInt(x.id),
    message_id: reqInt(x.message_id),
    token: reqToken(x.token),
    path: reqUploadPath(x.path, 255),
    name: reqStr(x.name, 255),
    size: optInt(x.size, 0, 2147483647) ?? 0,
    kind: x.kind === 'voice' ? 'voice' : 'file',
    duration_ms: normalizeVoiceDuration(x.duration_ms),
    waveform: normalizeVoiceWaveform(x.waveform),
    transcript: normalizeVoiceTranscript(x.transcript),
    created_at: optTs(x.created_at),
  }));
  const short_messages = (data.short_messages || []).map(x => ({
    id: reqInt(x.id),
    resident: reqStr(x.resident, 200),
    lesson_date: reqDate(x.lesson_date),
    topic: optStr(x.topic, 500),
    message: reqStr(x.message, 10000),
    used: !!x.used,
    used_at: optDate(x.used_at),
    author_id: optInt(x.author_id, 0, 2147483647),
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  }));
  const student_work_marks = (data.student_work_marks || []).map(x => ({
    id: reqInt(x.id),
    student_id: reqInt(x.student_id),
    group_id: optInt(x.group_id, 0, 2147483647),
    author_id: optInt(x.author_id, 0, 2147483647),
    short_message_id: reqInt(x.short_message_id),
    delta: [-1, 0, 1].includes(Number(x.delta)) ? Number(x.delta) : null,
    created_at: optTs(x.created_at),
  })).filter(x => x.delta !== null);
  const feedbacks = (data.feedbacks || []).map(r => ({
    id: reqInt(r.id),
    feedback_date: optDate(r.feedback_date),
    group_id: reqInt(r.group_id),
    resident: reqStr(r.resident),
    topic: optStr(r.topic),
    past_review: optStr(r.past_review),
    short_message_ids: Array.isArray(r.short_message_ids) ? r.short_message_ids.map(v => reqInt(v)) : [],
    text: optText(r.text, 100000),
    ai_status: optStr(r.ai_status) || 'none',
    ai_checked_at: optTs(r.ai_checked_at),
    ai_error: optStr(r.ai_error),
    ai_profile: optStr(r.ai_profile),
    ai_prompt: optText(r.ai_prompt, 100000),
    ai_model: optStr(r.ai_model, 200),
    ai_duration_ms: optInt(r.ai_duration_ms, 0, 86400000),
    sent_at: optTs(r.sent_at),
    author_id: optInt(r.author_id),
    branch_id: optInt(r.branch_id),
    deleted_at: optTs(r.deleted_at),
    purge_at: optTs(r.purge_at),
    created_at: optTs(r.created_at),
    updated_at: optTs(r.updated_at),
  }));
  const farewell_messages = (data.farewell_messages || []).map(r => ({
    id: reqInt(r.id),
    resident: reqStr(r.resident, 200),
    topic: optStr(r.topic),
    message_date: optDate(r.message_date),
    source_feedback_ids: Array.isArray(r.source_feedback_ids) ? r.source_feedback_ids.map(v => reqInt(v)) : [],
    template_id: optInt(r.template_id),
    template_text: optText(r.template_text, 100000),
    prompt: optText(r.prompt, 16000),
    ai_profile: optStr(r.ai_profile),
    ai_status: optStr(r.ai_status) || 'pending',
    text: optText(r.text, 100000),
    ai_error: optStr(r.ai_error),
    ai_prompt: optText(r.ai_prompt, 100000),
    ai_model: optStr(r.ai_model, 200),
    ai_duration_ms: optInt(r.ai_duration_ms, 0, 86400000),
    author_id: optInt(r.author_id),
    sent_at: optTs(r.sent_at),
    deleted_at: optTs(r.deleted_at),
    purge_at: optTs(r.purge_at),
    created_at: optTs(r.created_at),
    updated_at: optTs(r.updated_at),
  }));
  const user_settings = (data.user_settings || []).map(x => {
    const key = reqStr(x.key, 100);
    const max = USER_SETTING_VALUE_MAX[key] || USER_SETTING_VALUE_MAX_DEFAULT;
    return {
      user_id: reqInt(x.user_id),
      key,
      value: optText(x.value, max),
      updated_at: optTs(x.updated_at),
    };
  });
  const user_notes = (data.user_notes || []).map(x => ({
    id: reqInt(x.id),
    user_id: reqInt(x.user_id),
    title: optText(x.title, 200) || '',
    note: optText(x.note, 100000) || '',
    tags: optText(x.tags, 50000) || '',
    color: optText(x.color, 7) || '#2563eb',
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    ai_status: normalizeAiStatus(x.ai_status),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
  }));
  const student_ai_reports = (data.student_ai_reports || []).map(x => ({
    id: reqInt(x.id),
    student_id: reqInt(x.student_id),
    student_name: optText(x.student_name, 200) || '',
    summary: optText(x.summary, 4000) || '',
    report: optText(x.report, 200000) || '',
    date_from: optDate(x.date_from),
    date_to: optDate(x.date_to),
    model: optStr(x.model, 100),
    ai_profile: optStr(x.ai_profile, 40),
    ai_prompt: optText(x.ai_prompt, 20000) || null,
    ai_duration_ms: optInt(x.ai_duration_ms, 0, 100000000) ?? null,
    author_id: x.author_id == null ? null : reqInt(x.author_id),
    created_at: optTs(x.created_at),
  }));
  const bookmarks = (data.bookmarks || []).map(x => ({
    id: reqInt(x.id),
    title: optText(x.title, 200) || '',
    url: optText(x.url, 500) || '',
    description: optText(x.description, 500) || '',
    photo_path: optUploadPath(x.photo_path, 300),
    image_mode: x.image_mode === 'cover' ? 'cover' : 'logo',
    open_new_tab: x.open_new_tab !== false,
    is_active: x.is_active !== false,
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  }));
  const software = (data.software || []).map(x => {
    const rawUrl = optText(x.url, 500) || '';
    let url = '';
    if (rawUrl) {
      try {
        const u = new URL(rawUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') url = rawUrl;
      } catch {}
    }
    return {
      id: reqInt(x.id),
      title: optText(x.title, 200) || '',
      url,
      description: optText(x.description, 2000) || '',
      photo_path: optUploadPath(x.photo_path, 300),
      image_mode: x.image_mode === 'logo' ? 'logo' : 'cover',
      file_path: optUploadPath(x.file_path, 300),
      file_name: optText(x.file_name, 255) || null,
      is_active: x.is_active !== false,
      sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
      author_id: x.author_id == null ? null : reqInt(x.author_id),
      created_at: optTs(x.created_at),
      updated_at: optTs(x.updated_at),
    };
  }).filter(x => x.title);
  const achievementTypes = (data.achievement_types || []).map(x => ({
    id: reqInt(x.id),
    name: optText(x.name, 150) || '',
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    is_active: x.is_active !== false,
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.name);
  const studentAchievements = (data.student_achievements || []).map(x => ({
    id: reqInt(x.id),
    student_id: reqInt(x.student_id),
    type_name: optText(x.type_name, 150) || '',
    value: optText(x.value, 200) || '',
    achieved_at: optDate(x.achieved_at),
    note: optText(x.note, 800) || '',
    author_id: x.author_id == null ? null : reqInt(x.author_id),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.student_id);
  const docSections = (data.doc_sections || []).map(x => ({
    id: reqInt(x.id),
    parent_id: x.parent_id == null ? null : reqInt(x.parent_id),
    title: optText(x.title, 200) || '',
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    tutor_edit: x.tutor_edit === true,
    is_public: x.is_public === true,
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.title);
  const docSectionIds = new Set(docSections.map(x => x.id));
  for (const section of docSections) {
    if (section.parent_id != null && (!docSectionIds.has(section.parent_id) || section.parent_id === section.id)) {
      section.parent_id = null;
    }
  }
  const docArticles = (data.doc_articles || []).map(x => ({
    id: reqInt(x.id),
    section_id: reqInt(x.section_id),
    slug: optText(x.slug, 140) || '',
    title: optText(x.title, 200) || '',
    body: optText(x.body, 200000) || '',
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    is_published: x.is_published !== false,
    is_public: x.is_public === true,
    author_id: x.author_id == null ? null : reqInt(x.author_id),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.slug && x.title && x.section_id);
  const usedDocSlugs = new Set();
  for (const article of docArticles) {
    let slug = article.slug;
    let suffix = 1;
    while (usedDocSlugs.has(slug)) {
      suffix += 1;
      slug = `${article.slug.slice(0, 130)}-${suffix}`;
    }
    article.slug = slug;
    usedDocSlugs.add(slug);
  }
  const docImages = (data.doc_images || []).map(x => ({
    id: reqInt(x.id),
    article_id: x.article_id == null ? null : reqInt(x.article_id),
    path: optUploadPath(x.path, 300) || '',
    caption: optText(x.caption, 300) || null,
    uploaded_by: x.uploaded_by == null ? null : reqInt(x.uploaded_by),
    created_at: optTs(x.created_at),
  })).filter(x => x.path);
  const docFiles = (data.doc_files || []).map(x => ({
    id: reqInt(x.id),
    article_id: x.article_id == null ? null : reqInt(x.article_id),
    name: optText(x.name, 300) || '',
    path: optUploadPath(x.path, 300) || '',
    size_bytes: x.size_bytes == null ? null : reqInt(x.size_bytes),
    mime: optText(x.mime, 120) || null,
    uploaded_by: x.uploaded_by == null ? null : reqInt(x.uploaded_by),
    created_at: optTs(x.created_at),
  })).filter(x => x.path);
  const digests = (data.digests || []).map(x => ({
    id: reqInt(x.id),
    title: reqStr(x.title, 200),
    body: reqStr(x.body, 5000),
    author_id: x.author_id == null ? null : reqInt(x.author_id),
    is_pinned: x.is_pinned === true,
    preview_path: optUploadPath(x.preview_path, 255) || null,
    post_at: optTs(x.post_at),
    hide_at: optTs(x.hide_at),
    deleted_at: optTs(x.deleted_at),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  }));
  const digestImages = (data.digest_images || []).map(x => ({
    id: reqInt(x.id),
    digest_id: reqInt(x.digest_id),
    path: optUploadPath(x.path, 300) || '',
    name: optText(x.name, 300) || '',
    size: optInt(x.size, 0, Number.MAX_SAFE_INTEGER) || 0,
    created_at: optTs(x.created_at),
  })).filter(x => x.digest_id && x.path);
  const calendarColors = ['blue', 'green', 'orange', 'red', 'purple', 'pink', 'teal', 'brown'];
  const calendarRepeat = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
  const calendarReminders = [0, 5, 10, 15, 30, 60, 120, 1440];
  const calendarEvents = (data.calendar_events || []).map(x => ({
    id: reqInt(x.id),
    user_id: reqInt(x.user_id),
    is_common: x.is_common === true,
    title: optText(x.title, 200) || '',
    notes: optText(x.notes, 5000) || '',
    location: optText(x.location, 200) || '',
    color: calendarColors.includes(x.color) ? x.color : 'blue',
    starts_at: optTs(x.starts_at),
    ends_at: optTs(x.ends_at),
    all_day: x.all_day === true,
    repeat_rule: calendarRepeat.includes(x.repeat_rule) ? x.repeat_rule : 'none',
    repeat_until: optDate(x.repeat_until),
    reminder_minutes: Array.isArray(x.reminder_minutes)
      ? [...new Set(x.reminder_minutes.map(Number).filter(n => calendarReminders.includes(n)))].sort((a, b) => a - b).slice(0, 5)
      : [],
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
  })).filter(x => x.starts_at && x.ends_at);
  const calendarHistoryActions = ['created', 'updated', 'deleted', 'restored', 'permanent_deleted', 'undone'];
  const calendarSnapshotRestore = value => (Array.isArray(value) ? value : [])
    .filter(e => e && typeof e === 'object' && !Array.isArray(e)).slice(0, 60).map(e => ({
      id: reqInt(e.id),
      user_id: optInt(e.user_id, 1, Number.MAX_SAFE_INTEGER),
      user_name: optText(e.user_name, 200),
      is_common: e.is_common === true,
      title: optText(e.title, 200),
      notes: optText(e.notes, 5000),
      location: optText(e.location, 200),
      color: calendarColors.includes(e.color) ? e.color : 'blue',
      starts_at: optTs(e.starts_at),
      ends_at: optTs(e.ends_at),
      all_day: e.all_day === true,
      repeat_rule: calendarRepeat.includes(e.repeat_rule) ? e.repeat_rule : 'none',
      repeat_until: optDate(e.repeat_until),
      reminder_minutes: Array.isArray(e.reminder_minutes)
        ? [...new Set(e.reminder_minutes.map(Number).filter(n => calendarReminders.includes(n)))].sort((a, b) => a - b).slice(0, 5)
        : [],
      deleted_at: optTs(e.deleted_at),
      purge_at: optTs(e.purge_at),
      created_at: optTs(e.created_at),
      updated_at: optTs(e.updated_at),
    })).filter(x => x.starts_at && x.ends_at);
  const calendarActionLog = (data.calendar_action_log || []).map(x => ({
    id: reqInt(x.id),
    event_ids: Array.isArray(x.event_ids) ? x.event_ids.map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 60) : [],
    user_id: optInt(x.user_id, 1, Number.MAX_SAFE_INTEGER),
    user_name: optText(x.user_name, 200),
    action: calendarHistoryActions.includes(x.action) ? x.action : 'updated',
    title: optText(x.title, 500),
    before_state: calendarSnapshotRestore(x.before_state),
    after_state: calendarSnapshotRestore(x.after_state),
    created_at: optTs(x.created_at),
  })).filter(x => x.id > 0 && x.before_state.length + x.after_state.length > 0);
  const sidebarItems = (data.sidebar_items || []).map(x => ({
    id: reqInt(x.id),
    kind: ['item','divider','group'].includes(x.kind) ? x.kind : 'item',
    page: optText(x.page, 64) || null,
    label: optText(x.label, 64) || '',
    icon: optText(x.icon, 64) || 'circle',
    section: x.section === 'admin' ? 'admin' : 'base',
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    tutor_visible: x.tutor_visible === true,
    enabled: x.enabled !== false,
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.kind !== 'item' || (x.page && x.label));
  const faceRefs = (data.student_face_refs || []).map(x => ({
    id: reqInt(x.id),
    student_id: reqInt(x.student_id),
    photo_path: optUploadPath(x.photo_path, 300) || '',
    embedding: Array.isArray(x.embedding) ? x.embedding : [],
    det_score: optFloat(x.det_score, 0, 1),
    created_at: optTs(x.created_at),
  })).filter(x => x.student_id && x.photo_path);
  const faceRows = (data.photo_faces || []).map(x => ({
    id: reqInt(x.id),
    source_type: x.source_type === 'entry' ? 'entry' : 'group',
    source_id: reqInt(x.source_id),
    photo_path: optUploadPath(x.photo_path, 300) || '',
    bbox: x.bbox && typeof x.bbox === 'object' && !Array.isArray(x.bbox) ? x.bbox : { x: 0, y: 0, w: 0, h: 0 },
    embedding: Array.isArray(x.embedding) ? x.embedding : [],
    det_score: optFloat(x.det_score, 0, 1),
    student_id: x.student_id == null ? null : reqInt(x.student_id),
    confidence: optFloat(x.confidence, 0, 1),
    best_student_id: x.best_student_id == null ? null : reqInt(x.best_student_id),
    best_score: optFloat(x.best_score, 0, 1),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.source_id && x.photo_path);
  const quizKinds = ['test', 'survey', 'quiz'];
  const quizQuestionKinds = ['single', 'multiple', 'select', 'matching', 'line', 'text', 'number', 'date', 'student', 'group', 'branch', 'module'];
  const quizWeight = v => Math.min(100, Math.max(0, Math.round((Number(v) || 0) * 100) / 100));
  const quizAssetKinds = ['image', 'audio', 'video', 'file'];
  const quizInt = (v, lo, hi, def = null) => {
    if (v === null || v === undefined || v === '') return def;
    const n = Number(v);
    if (!Number.isFinite(n)) return def;
    return Math.min(hi, Math.max(lo, Math.trunc(n)));
  };
  const quizScore = v => Math.min(100000, Math.max(0, Math.round((Number(v) || 0) * 100) / 100));
  const quizPublicToken = v => {
    const value = typeof v === 'string' ? v.trim().toLowerCase() : '';
    return /^[a-f0-9]{32}$/.test(value) ? value : crypto.randomBytes(16).toString('hex');
  };
  const gradeScales = (data.quiz_grade_scales || []).map(x => ({
    id: reqInt(x.id),
    name: optText(x.name, 200) || '',
    description: optText(x.description, 2000) || null,
    sort_order: optInt(x.sort_order, -100000, 100000) ?? 0,
    is_shared: x.is_shared === true,
    created_by: x.created_by == null ? null : reqInt(x.created_by),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.id > 0);
  const restoredScaleIds = new Set(gradeScales.map(x => x.id));
  const gradeRanges = (data.quiz_grade_ranges || []).map(x => ({
    id: reqInt(x.id),
    scale_id: reqInt(x.scale_id),
    min_score: quizScore(x.min_score),
    max_score: quizScore(x.max_score),
    label: optText(x.label, 200) || '',
    image_path: optUploadPath(x.image_path, 300) || null,
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.id > 0 && restoredScaleIds.has(x.scale_id) && x.label);
  const quizzes = (data.quizzes || []).map(x => ({
    id: reqInt(x.id),
    title: optText(x.title, 200) || '',
    description: optText(x.description, 20000) || null,
    kind: quizKinds.includes(x.kind) ? x.kind : 'test',
    is_published: x.is_published === true,
    shuffle_questions: x.shuffle_questions === true,
    shuffle_options: x.shuffle_options === true,
    show_results: x.show_results !== false,
    show_answers: x.show_answers !== false,
    grade_scale_id: x.grade_scale_id == null ? null : reqInt(x.grade_scale_id),
    max_attempts: quizInt(x.max_attempts, 1, 1000),
    time_limit_min: quizInt(x.time_limit_min, 0, 1440, 0),
    retry_cooldown_min: quizInt(x.retry_cooldown_min, 0, 10080, 0),
    pass_percent: quizInt(x.pass_percent, 0, 100, 60),
    cover_path: optUploadPath(x.cover_path, 300) || null,
    allow_anonymous: x.allow_anonymous === true,
    stats_public: x.stats_public === true,
    access_code: optText(x.access_code, 64) || null,
    public_token: quizPublicToken(x.public_token),
    author_id: x.author_id == null ? null : reqInt(x.author_id),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
    deleted_at: optTs(x.deleted_at),
    purge_at: optTs(x.purge_at),
  })).filter(x => x.id > 0);
  const quizQuestions = (data.quiz_questions || []).map(x => ({
    id: reqInt(x.id),
    quiz_id: reqInt(x.quiz_id),
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    kind: quizQuestionKinds.includes(x.kind) ? x.kind : 'single',
    text: optText(x.text, 5000) || '',
    description: optText(x.description, 5000) || null,
    weight: quizWeight(x.weight),
    partial_credit: x.partial_credit === true,
    required: x.required !== false,
    min_length: quizInt(x.min_length, 0, 2000, 0),
    options_inline: x.options_inline === true,
    no_shuffle: x.no_shuffle === true,
    text_match: x.text_match === 'contains' ? 'contains' : 'exact',
    accepted_answers: (() => {
      if (!Array.isArray(x.accepted_answers)) return [];
      const seen = new Set();
      const out = [];
      for (const raw of x.accepted_answers) {
        if (typeof raw !== 'string') continue;
        const value = raw.trim().slice(0, 200);
        const key = value.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(value);
        if (out.length >= 50) break;
      }
      return out;
    })(),
    pairs: (() => {
      if (!Array.isArray(x.pairs)) return [];
      const out = [];
      for (const raw of x.pairs.slice(0, 20)) {
        if (!raw || typeof raw !== 'object') continue;
        const text = optText(raw.text, 500) || '';
        if (!text) continue;
        const correct = raw.correct == null ? null : reqInt(raw.correct);
        out.push({ text, correct: Number.isInteger(correct) && correct > 0 ? correct : null });
      }
      return out;
    })(),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.quiz_id);
  const quizOptions = (data.quiz_options || []).map(x => ({
    id: reqInt(x.id),
    question_id: reqInt(x.question_id),
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    text: optText(x.text, 5000) || '',
    description: optText(x.description, 5000) || null,
    is_correct: x.is_correct === true,
    weight: quizWeight(x.weight),
    next_question_id: x.next_question_id === 0 ? 0 : (x.next_question_id == null ? null : reqInt(x.next_question_id)),
    created_at: optTs(x.created_at),
    updated_at: optTs(x.updated_at),
  })).filter(x => x.question_id);
  const quizAssets = (data.quiz_assets || []).map(x => ({
    id: reqInt(x.id),
    quiz_id: x.quiz_id == null ? null : reqInt(x.quiz_id),
    question_id: x.question_id == null ? null : reqInt(x.question_id),
    option_id: x.option_id == null ? null : reqInt(x.option_id),
    kind: quizAssetKinds.includes(x.kind) ? x.kind : 'file',
    path: optUploadPath(x.path, 300) || '',
    original_name: optText(x.original_name, 300) || null,
    mime: optText(x.mime, 160) || null,
    size_bytes: x.size_bytes == null ? null : quizInt(x.size_bytes, 0, Number.MAX_SAFE_INTEGER),
    caption: optText(x.caption, 300) || null,
    sort_order: optInt(x.sort_order, -10000000, 10000000) ?? 0,
    created_by: x.created_by == null ? null : reqInt(x.created_by),
    created_at: optTs(x.created_at),
  })).filter(x => x.path && [x.quiz_id, x.question_id, x.option_id].filter(v => v != null).length <= 1);
  const quizAttempts = (data.quiz_attempts || []).map(x => ({
    id: reqInt(x.id),
    quiz_id: reqInt(x.quiz_id),
    user_id: x.user_id == null ? null : reqInt(x.user_id),
    status: x.status === 'done' ? 'done' : 'in_progress',
    score: quizWeight(x.score),
    max_score: quizWeight(x.max_score),
    percent: Math.min(100, quizWeight(x.percent)),
    passed: x.passed == null ? null : x.passed === true,
    anon_token: null,
    guest_name: optText(x.guest_name, 120) || null,
    started_at: optTs(x.started_at),
    finished_at: optTs(x.finished_at),
  })).filter(x => x.quiz_id);
  const quizAttemptAnswers = (data.quiz_attempt_answers || []).map(x => ({
    id: reqInt(x.id),
    attempt_id: reqInt(x.attempt_id),
    question_id: x.question_id == null ? null : reqInt(x.question_id),
    question_text: optText(x.question_text, 5000) || '',
    option_ids: Array.isArray(x.option_ids) ? x.option_ids.map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 25) : [],
    answer_snapshot: x.answer_snapshot && typeof x.answer_snapshot === 'object' && !Array.isArray(x.answer_snapshot) ? x.answer_snapshot : {},
    text_answer: optText(x.text_answer, 2000) || null,
    answer_id: x.answer_id == null ? null : quizInt(x.answer_id, 1, 1000000000),
    is_correct: x.is_correct == null ? null : x.is_correct === true,
    score: quizWeight(x.score),
    max_score: quizWeight(x.max_score),
  })).filter(x => x.attempt_id);
  return { groups, students, entries, project_files, settings, branches, users, user_branches, user_settings, user_notes, student_ai_reports, entry_photos, student_photos, group_photos, share_links, modules, photo_jobs, lesson_reports, lesson_report_versions, lesson_report_attachments, audit_log, notifications, notification_reads, banned_ips, chat_threads, chat_messages, chat_attachments, short_messages, feedbacks, farewell_messages, bookmarks, software, calendar_events: calendarEvents, calendar_action_log: calendarActionLog, achievement_types: achievementTypes, student_achievements: studentAchievements, student_face_refs: faceRefs, photo_faces: faceRows, student_work_marks, doc_sections: docSections, doc_articles: docArticles, doc_images: docImages, doc_files: docFiles, sidebar_items: sidebarItems, digests, digest_images: digestImages, quiz_grade_scales: gradeScales, quiz_grade_ranges: gradeRanges, quizzes, quiz_questions: quizQuestions, quiz_options: quizOptions, quiz_assets: quizAssets, quiz_attempts: quizAttempts, quiz_attempt_answers: quizAttemptAnswers };
}

module.exports = {
  PHOTO_JOB_ACTIONS,
  LESSON_REPORT_TEXT_MAX,
  LESSON_REPORT_TOPIC_MAX,
  LESSON_REPORT_COMMENT_MAX,
  SAFE_NAME,
  isSafeUploadPath,
  photoRefKey,
  sanitizeStudentProfile,
  reqInt,
  optInt,
  reqStr,
  optStr,
  optText,
  optTs,
  reqTs,
  optDate,
  optUploadPath,
  normalizeRestoreData,
  BACKUP_FORMAT_VERSION,
  BACKUP_MIN_FORMAT_VERSION,
  BACKUP_TABLES,
  BACKUP_SEQUENCE_TABLES,
  restoredCounts,
  isSupportedBackupVersion,
};
