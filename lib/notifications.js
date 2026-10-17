'use strict';

const NOTIFY_CHANNEL = 'whatido:notifications';
const NOTIFY_RETENTION_DEFAULT_DAYS = 30;

const NOTIFY_TYPES = {
  'entry.new': { label: 'Новая запись в журнале', hint: 'Ответ ученика отправлен через форму или запись добавлена вручную', icon: 'book-open', level: 'info', enabled: true, admin: false },
  'entry.ai.corrected': { label: 'ИИ исправил текст', hint: 'Автопроверка изменила текст записи', icon: 'sparkles', level: 'info', enabled: false, admin: false },
  'entry.ai.error': { label: 'Ошибка автопроверки текста', hint: 'ИИ не смог обработать запись после всех попыток', icon: 'bot', level: 'warning', enabled: true, admin: false },
  'photo.job.done': { label: 'Фото обработано', hint: 'Нейросеть или сервер улучшили фото в записи', icon: 'image', level: 'info', enabled: true, admin: false },
  'photo.job.error': { label: 'Ошибка обработки фото', hint: 'Очередь улучшения фото исчерпала попытки', icon: 'image-off', level: 'warning', enabled: true, admin: false },
  'ip.ban': { label: 'IP отправлен в бан', hint: 'Автоблокировка за спам или подбор пароля либо блокировка вручную', icon: 'shield-off', level: 'warning', enabled: true, admin: true },
  'backup.restore': { label: 'Восстановление из бэкапа', hint: 'Данные системы заменены содержимым архива', icon: 'database', level: 'critical', enabled: true, admin: true },
  'backup.create': { label: 'Создан архив бэкапа', hint: 'Архив данных скачан из админ-панели', icon: 'download', level: 'info', enabled: false, admin: true },
  'system.test': { label: 'Тестовое уведомление', hint: 'Проверка доставки уведомлений из настроек', icon: 'send', level: 'info', enabled: true, admin: true, hidden: true },
  'lesson.report': { label: 'Отчёт о занятии', hint: 'Тьютор сохранил отчёт о том, что прошли на занятии', icon: 'notebook-pen', level: 'info', enabled: true, admin: false },
  'lesson.ai.formatted': { label: 'Отчёт оформлен по шаблону', hint: 'ИИ привёл текст отчёта о занятии к деловому виду', icon: 'file-check', level: 'info', enabled: false, admin: false },
  'feedback.ai.ready': { label: 'Отзыв сгенерирован', hint: 'ИИ сформировал отзыв по результатам занятия', icon: 'message-square-heart', level: 'info', enabled: true, admin: false },
  'face.scan.done': { label: 'Найдены лица на фото', hint: 'Фоновая проверка нашла лица на загруженном фото. Сколько именно — в тексте уведомления', icon: 'scan-face', level: 'info', enabled: false, admin: false },
  'face.recognized': { label: 'Ученики распознаны на фото', hint: 'Фоновая проверка сопоставила лица с эталонами и назвала учеников', icon: 'user-round-check', level: 'info', enabled: true, admin: false },
  'face.scan.error': { label: 'Ошибка проверки лиц', hint: 'Сервис face-id недоступен или очередь проверки исчерпала попытки', icon: 'scan-search', level: 'warning', enabled: true, admin: false },
};

function notifySettingKey(type) {
  return 'notify_' + String(type).replace(/\./g, '_');
}

function notifyCatalog() {
  return Object.entries(NOTIFY_TYPES)
    .filter(([, spec]) => !spec.hidden)
    .map(([type, spec]) => ({
      type,
      key: notifySettingKey(type),
      label: spec.label,
      hint: spec.hint,
      icon: spec.icon,
      level: spec.level || 'info',
      admin_only: !!spec.admin,
      default_enabled: spec.enabled !== false,
    }));
}

async function notifyTypeEnabled(getSetting, type) {
  const spec = NOTIFY_TYPES[type];
  if (!spec) return false;
  if (String(await getSetting('notify_enabled', 'true')) === 'false') return false;
  const def = spec.enabled !== false ? 'true' : 'false';
  return String(await getSetting(notifySettingKey(type), def)) !== 'false';
}

const notifyClients = new Set();

function writeNotifyFrame(client, event, data) {
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function publishNotification(cache, row) {
  cache.publish(NOTIFY_CHANNEL, row).catch(err => console.error('Notify publish failed:', err.message));
}

function subscribeNotifications(cache, onMessage) {
  cache.on(NOTIFY_CHANNEL, message => {
    let payload = null;
    try { payload = JSON.parse(message); } catch (e) { return; }
    if (!payload || !payload.id) return;
    onMessage(payload);
  });
}

function notificationVisible(user, n) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (n.admin_only) return false;
  if (n.branch_id === null || n.branch_id === undefined) return true;
  return (user.branch_ids || []).map(Number).includes(Number(n.branch_id));
}

async function pushNotification({ pool, cache, getSetting, type, title, body, link, target, branchId, level, adminOnly }) {
  const spec = NOTIFY_TYPES[type];
  if (!spec) return null;
  if (!(await notifyTypeEnabled(getSetting, type))) return null;
  try {
    const { rows } = await pool.query(
      `INSERT INTO notifications (type, level, title, body, link, target, admin_only, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, type, level, title, body, link, target, admin_only, branch_id, created_at`,
      [
        type,
        level || spec.level || 'info',
        String(title || spec.label).slice(0, 200),
        body ? String(body).slice(0, 2000) : null,
        link || null,
        target && Object.keys(target).length ? JSON.stringify(target) : null,
        adminOnly === undefined ? !!spec.admin : !!adminOnly,
        branchId || null,
      ]
    );
    const row = rows[0];
    publishNotification(cache, row);
    return row;
  } catch (e) {
    console.error('Notification failed:', type, e.message);
    return null;
  }
}

async function notifyEntryCreated({ pool, getSetting, cache }, entryId) {
  const id = parseInt(entryId, 10);
  if (!Number.isInteger(id) || id < 1) return null;
  const { rows } = await pool.query(
    `SELECT e.id, e.student_name, e.group_id, g.name AS group_name, g.branch_id
     FROM entries e LEFT JOIN groups g ON g.id = e.group_id WHERE e.id = $1`,
    [id]
  );
  if (!rows.length) return null;
  const ctx = rows[0];
  const fill = s => String(s === null || s === undefined ? '' : s)
    .replace(/\{student\}/g, ctx.student_name || '—')
    .replace(/\{group\}/g, ctx.group_name || '—');
  return pushNotification({
    pool, cache, getSetting,
    type: 'entry.new',
    level: 'info',
    title: fill('Новая запись: {student}'),
    body: fill('Группа {group}'),
    link: 'journal.html',
    target: Object.assign({ entry_id: ctx.id, student_name: ctx.student_name, group_name: ctx.group_name }, {}),
    branchId: ctx.branch_id,
    adminOnly: false,
  });
}

async function purgeOldNotifications({ pool, getSetting }) {
  const raw = parseInt(await getSetting('notify_retention_days', String(NOTIFY_RETENTION_DEFAULT_DAYS)), 10);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 365) : NOTIFY_RETENTION_DEFAULT_DAYS;
  const { rowCount } = await pool.query(
    `DELETE FROM notifications WHERE created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  if (rowCount) console.log(`Notifications pruned: ${rowCount} (older than ${days} days)`);
}

async function ensureNotificationsTable({ pool, getSetting }) {
  await pool.query(`CREATE TABLE IF NOT EXISTS notifications (
    id SERIAL PRIMARY KEY,
    type VARCHAR(50) NOT NULL,
    level VARCHAR(20) NOT NULL DEFAULT 'info',
    title VARCHAR(200) NOT NULL,
    body TEXT,
    link VARCHAR(255),
    target JSONB,
    admin_only BOOLEAN NOT NULL DEFAULT false,
    branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notifications_branch_id ON notifications(branch_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS notification_reads (
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    notification_id INT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (user_id, notification_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id)`);
  await pool.query(`INSERT INTO settings (key, value) VALUES ('notify_enabled', 'true') ON CONFLICT (key) DO NOTHING`);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('notify_retention_days', $1) ON CONFLICT (key) DO NOTHING`,
    [String(NOTIFY_RETENTION_DEFAULT_DAYS)]
  );
  for (const [type, spec] of Object.entries(NOTIFY_TYPES)) {
    await pool.query(
      `INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      [notifySettingKey(type), spec.enabled !== false ? 'true' : 'false']
    );
  }
}

module.exports = {
  NOTIFY_CHANNEL,
  NOTIFY_TYPES,
  notifySettingKey,
  notifyCatalog,
  notifyTypeEnabled,
  writeNotifyFrame,
  publishNotification,
  subscribeNotifications,
  notificationVisible,
  pushNotification,
  notifyEntryCreated,
  purgeOldNotifications,
  ensureNotificationsTable,
};
