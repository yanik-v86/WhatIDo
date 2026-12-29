CREATE TABLE IF NOT EXISTS branches (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL UNIQUE,
  address TEXT,
  phone VARCHAR(50),
  color VARCHAR(7) NOT NULL DEFAULT '#2563eb',
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS banned_ips (
  ip VARCHAR(64) PRIMARY KEY,
  reason VARCHAR(100) NOT NULL,
  banned_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS groups (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  day_of_week INT,
  time_start TIME,
  time_end TIME,
  cover_path VARCHAR(255),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  hidden BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE groups ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ;
ALTER TABLE groups ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS modules (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL UNIQUE,
  description TEXT,
  lessons_count INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  has_attachments BOOLEAN NOT NULL DEFAULT false,
  photo_path VARCHAR(255),
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE modules ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS has_attachments BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE modules ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255);
ALTER TABLE modules ADD COLUMN IF NOT EXISTS description TEXT;

CREATE TABLE IF NOT EXISTS students (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL UNIQUE,
  group_id INT REFERENCES groups(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  photo_path VARCHAR(255),
  profile JSONB,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','left'))
);

ALTER TABLE students ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255);
ALTER TABLE students ADD COLUMN IF NOT EXISTS profile JSONB;
ALTER TABLE students ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';

CREATE TABLE IF NOT EXISTS student_photos (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  photo_path VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_student_photos_student_id ON student_photos(student_id);

CREATE TABLE IF NOT EXISTS entries (
  id SERIAL PRIMARY KEY,
  student_name VARCHAR(150) NOT NULL,
  group_id INT NOT NULL REFERENCES groups(id),
  module_id INT REFERENCES modules(id) ON DELETE SET NULL,
  rating SMALLINT CHECK (rating BETWEEN 1 AND 10),
  description TEXT NOT NULL,
  description_original TEXT,
  description_ai TEXT,
  ai_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  ai_checked_at TIMESTAMPTZ,
  ai_error TEXT,
  photo_path VARCHAR(255),
  photo_original_path VARCHAR(255),
  client_id VARCHAR(64),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE entries ADD COLUMN IF NOT EXISTS description_original TEXT;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS description_ai TEXT;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_status VARCHAR(20) NOT NULL DEFAULT 'pending';
ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_checked_at TIMESTAMPTZ;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS ai_error TEXT;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS module_id INT REFERENCES modules(id) ON DELETE SET NULL;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS client_id VARCHAR(64);
ALTER TABLE entries ADD COLUMN IF NOT EXISTS rating SMALLINT;

CREATE INDEX IF NOT EXISTS idx_entries_ai_pending ON entries(id) WHERE ai_status = 'pending' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_entries_module_id ON entries(module_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_entries_client_id ON entries(client_id) WHERE client_id IS NOT NULL;

CREATE OR REPLACE FUNCTION notify_entries_changed() RETURNS trigger AS $$
BEGIN
  IF (TG_OP = 'INSERT') THEN
    PERFORM pg_notify('entries_changed', json_build_object('type', 'entry_created', 'id', NEW.id)::text);
  ELSIF (TG_OP = 'UPDATE' AND OLD.ai_status IS DISTINCT FROM NEW.ai_status) THEN
    PERFORM pg_notify('entries_changed', json_build_object('type', 'ai_status', 'id', NEW.id, 'status', NEW.ai_status, 'error', NEW.ai_error, 'description', NEW.description, 'description_ai', NEW.description_ai, 'description_original', NEW.description_original)::text);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_entries_notify ON entries;
CREATE TRIGGER trg_entries_notify AFTER INSERT OR UPDATE OF ai_status ON entries
FOR EACH ROW EXECUTE FUNCTION notify_entries_changed();

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

INSERT INTO settings (key, value) VALUES ('spam_interval_min', '30')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('ai_prompt', 'Ты — редактор текстов. Исправь ТОЛЬКО грамматические, орфографические и пунктуационные ошибки в тексте. Приведи к правильному регистру буквы. НЕ меняй слова, структуру предложений, стиль или смысл текста. Верни ТОЛЬКО исправленный текст без пояснений.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('ai_autocheck_enabled', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('share_show_student_message', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('share_show_entry_date', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('share_show_student_names', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('share_show_group_photos', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('cookie_notice_text', 'Этот сайт использует cookie-файлы для корректной работы. Продолжая просмотр, вы соглашаетесь с их использованием.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('camera_enabled', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('screen_flash_enabled', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('screen_flash_color', '#ffffff')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('trash_purge_days', '30')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('timezone', 'Europe/Moscow')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('time_format', '24h')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('calendar_week_start', '1')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('calendar_day_start', '08:00')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('calendar_day_end', '21:00')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS share_links (
  id SERIAL PRIMARY KEY,
  token VARCHAR(40) UNIQUE NOT NULL,
  name VARCHAR(200) NOT NULL,
  group_id INT REFERENCES groups(id),
  student_name VARCHAR(150),
  date_from DATE,
  date_to DATE,
  show_student_names BOOLEAN,
  expires_at TIMESTAMPTZ,
  access_password_hash VARCHAR(255),
  message TEXT,
  link_url VARCHAR(500),
  show_student_message BOOLEAN,
  show_entry_date BOOLEAN,
  show_group_photos BOOLEAN,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_share_links_expires_at ON share_links(expires_at);

INSERT INTO groups (name) VALUES
  ('Beginner'),
  ('Intermediate'),
  ('Advanced')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS group_photos (
  id SERIAL PRIMARY KEY,
  group_id INT REFERENCES groups(id) ON DELETE SET NULL,
  photo_path VARCHAR(255) NOT NULL,
  photo_original_path VARCHAR(255),
  caption TEXT,
  taken_at DATE,
  sort_order INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_group_photos_group_id ON group_photos(group_id);

CREATE TABLE IF NOT EXISTS project_files (
  id SERIAL PRIMARY KEY,
  entry_id INT REFERENCES entries(id) ON DELETE CASCADE,
  token VARCHAR(64) UNIQUE NOT NULL,
  path VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  size BIGINT,
  created_at TIMESTAMPTZ DEFAULT now(),
  detached_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS entry_photos (
  id SERIAL PRIMARY KEY,
  entry_id INT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  photo_path VARCHAR(255) NOT NULL,
  caption TEXT,
  sort_order INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entry_photos_entry_id ON entry_photos(entry_id);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  name VARCHAR(150),
  email VARCHAR(255),
  phone VARCHAR(50),
  avatar VARCHAR(255),
  color VARCHAR(7) NOT NULL DEFAULT '#2563eb',
  role VARCHAR(20) NOT NULL DEFAULT 'tutor' CHECK (role IN ('admin','tutor')),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE groups ADD COLUMN IF NOT EXISTS tutor_id INT REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS user_branches (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id INT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, branch_id)
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT,
  updated_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS user_notes (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  color VARCHAR(7) NOT NULL DEFAULT '#2563eb',
  sort_order INT NOT NULL DEFAULT 0,
  ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_notes_pending ON user_notes(ai_status, id) WHERE ai_status = 'pending';
CREATE INDEX IF NOT EXISTS idx_user_notes_deleted ON user_notes(deleted_at);

CREATE TABLE IF NOT EXISTS bookmarks (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  url VARCHAR(500) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  photo_path TEXT,
  image_mode VARCHAR(10) NOT NULL DEFAULT 'logo',
  open_new_tab BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_sort ON bookmarks(sort_order, id);

CREATE TABLE IF NOT EXISTS software (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  url VARCHAR(500) NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  photo_path TEXT,
  image_mode VARCHAR(10) NOT NULL DEFAULT 'cover',
  file_path TEXT,
  file_name VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_software_sort ON software(sort_order, id);

CREATE TABLE IF NOT EXISTS digests (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  preview_path VARCHAR(255),
  post_at TIMESTAMPTZ,
  hide_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_digests_pinned_created ON digests(is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_digests_created ON digests(created_at DESC);
CREATE TABLE IF NOT EXISTS digest_images (
  id SERIAL PRIMARY KEY,
  digest_id INT NOT NULL REFERENCES digests(id) ON DELETE CASCADE,
  path VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL DEFAULT '',
  size INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_digest_images_digest ON digest_images(digest_id);

CREATE TABLE IF NOT EXISTS sessions (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token VARCHAR(64) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS backup_tickets (
  token VARCHAR(48) PRIMARY KEY,
  file TEXT NOT NULL,
  name TEXT NOT NULL,
  size BIGINT NOT NULL DEFAULT 0,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(16) NOT NULL DEFAULT 'ready',
  error TEXT,
  counts JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backup_tickets_created ON backup_tickets(created_at DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  prefix VARCHAR(16) NOT NULL,
  key_hash VARCHAR(64) NOT NULL UNIQUE,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['read']::TEXT[],
  branch_ids INT[] NOT NULL DEFAULT ARRAY[]::INT[],
  rate_limit_per_min INT,
  created_at TIMESTAMPTZ DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  last_used_ip VARCHAR(45),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_api_keys_key_hash ON api_keys(key_hash);
CREATE INDEX IF NOT EXISTS idx_api_keys_user_id ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_revoked_at ON api_keys(revoked_at);

CREATE TABLE IF NOT EXISTS lesson_reports (
  id SERIAL PRIMARY KEY,
  group_id INT REFERENCES groups(id) ON DELETE CASCADE,
  lesson_date DATE NOT NULL,
  lesson_time TIME,
  topic TEXT,
  internal_comment TEXT,
  text TEXT NOT NULL,
  text_original TEXT,
  text_ai TEXT,
  ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
  ai_checked_at TIMESTAMPTZ,
  ai_error TEXT,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_lesson_reports_group_date ON lesson_reports(group_id, lesson_date);
CREATE INDEX IF NOT EXISTS idx_lesson_reports_date ON lesson_reports(lesson_date DESC);

CREATE TABLE IF NOT EXISTS lesson_report_versions (
  id SERIAL PRIMARY KEY,
  lesson_report_id INT NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'manual',
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lesson_report_versions_report ON lesson_report_versions(lesson_report_id, id DESC);

CREATE TABLE IF NOT EXISTS lesson_report_attachments (
  id SERIAL PRIMARY KEY,
  lesson_report_id INT NOT NULL REFERENCES lesson_reports(id) ON DELETE CASCADE,
  token VARCHAR(64) UNIQUE NOT NULL,
  kind VARCHAR(8) NOT NULL DEFAULT 'file' CHECK (kind IN ('file', 'link')),
  path VARCHAR(255),
  url VARCHAR(1000),
  name VARCHAR(255) NOT NULL,
  size INT NOT NULL DEFAULT 0,
  author_only BOOLEAN NOT NULL DEFAULT FALSE,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lesson_report_attachments_report ON lesson_report_attachments(lesson_report_id);

CREATE TABLE IF NOT EXISTS photo_jobs (
  id SERIAL PRIMARY KEY,
  entry_id INT REFERENCES entries(id) ON DELETE CASCADE,
  group_photo_id INT REFERENCES group_photos(id) ON DELETE CASCADE,
  action VARCHAR(20) NOT NULL DEFAULT 'ai',
  params JSONB,
  before_path VARCHAR(255),
  after_path VARCHAR(255),
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  applied BOOLEAN NOT NULL DEFAULT false,
  attempts INT NOT NULL DEFAULT 0,
  error TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_photo_jobs_pending ON photo_jobs(id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_photo_jobs_entry_id ON photo_jobs(entry_id);
CREATE INDEX IF NOT EXISTS idx_photo_jobs_group_photo_id ON photo_jobs(group_photo_id);

INSERT INTO settings (key, value) VALUES ('photo_worker_enabled', 'true')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES ('photo_ai_face_mode', 'off')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES ('photo_ai_face_model', 'gfpgan')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES ('photo_ai_device_pref', 'auto')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  target JSONB,
  ip VARCHAR(45),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created_at ON audit_log(created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  type VARCHAR(50) NOT NULL,
  level VARCHAR(20) NOT NULL DEFAULT 'info',
  title VARCHAR(200) NOT NULL,
  body TEXT,
  link VARCHAR(255),
  target JSONB,
  admin_only BOOLEAN NOT NULL DEFAULT false,
  branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_branch_id ON notifications(branch_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS notification_reads (
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_id INT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (user_id, notification_id)
);

CREATE INDEX IF NOT EXISTS idx_notification_reads_user ON notification_reads(user_id);

CREATE TABLE IF NOT EXISTS chat_threads (
  id SERIAL PRIMARY KEY,
  tutor_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  peer_id INT REFERENCES users(id) ON DELETE CASCADE,
  last_message_at TIMESTAMPTZ DEFAULT now(),
  last_message_text VARCHAR(300),
  tutor_unread INT NOT NULL DEFAULT 0,
  admin_unread INT NOT NULL DEFAULT 0,
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (tutor_id, peer_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_threads_last_message ON chat_threads(last_message_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  thread_id INT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  sender_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  reply_to_id INT REFERENCES chat_messages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, id);
CREATE INDEX IF NOT EXISTS idx_chat_messages_reply ON chat_messages(reply_to_id);

CREATE TABLE IF NOT EXISTS chat_attachments (
  id SERIAL PRIMARY KEY,
  message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  token VARCHAR(64) UNIQUE NOT NULL,
  path VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  size INT NOT NULL DEFAULT 0,
  kind VARCHAR(16) NOT NULL DEFAULT 'file',
  duration_ms INT,
  waveform JSONB,
  transcript TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_attachments_message ON chat_attachments(message_id);

CREATE TABLE IF NOT EXISTS chat_message_user_delete (
  message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  deleted_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (message_id, user_id)
);

INSERT INTO settings (key, value) VALUES ('chat_retention_days', '365') ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES ('chat_stt_model', 'vosk') ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES ('notify_enabled', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_retention_days', '30')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_entry_new', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_entry_ai_corrected', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_entry_ai_error', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_photo_job_done', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_photo_job_error', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_ip_ban', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_backup_restore', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_backup_create', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_system_test', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_calendar_reminder', 'true')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES ('lesson_ai_enabled', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notes_ai_enabled', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('quiz_ai_enabled', 'true')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('lesson_ai_prompt', 'Ты — редактор сообщений тьютора детской IT-школы.

Переработай исходный текст занятия так, чтобы он звучал естественно и грамотно, как будто его написал живой тьютор родителю, а не нейросеть.

ГЛАВНОЕ:
- Не добавляй информацию, которой нет в исходном тексте. Сохрани все факты и смысл.
- Исправь ошибки, повторы и неудачные формулировки. Убери канцелярит, шаблонные фразы и «ИИ-язык».
- Не используй чрезмерную похвалу и не превращай обычное занятие в достижение мирового масштала.

СТИЛЬ И СТРУКТУРА:
- Один цельный абзац, 2–4 предложения, от третьего лица.
- Первое предложение всегда начинай со слов «На занятии ребята …». Чем занимались в начале занятия — начало модуля, продолжение или завершение — определяй по правилу НАЧАЛО ФРАЗЫ.
- Если в исходном тексте описана практическая часть, начни её со слов «В конце занятия …» или «Затем …». Нет практики в исходнике — не придумывай её.
- Вместо «они» пиши «каждый». Обращение на «вы» не используй.
- Коротко скажи, с чем познакомились или что изучали; затем — что конкретно делали; в конце — что сделал самостоятельно.
- Сократи перечисления, объединяй их через «и», «а также», не повторяй одно и то же разными словами.
- Убери разговорные и оценочные обороты: «было весело», «очень», «классно».

НАЧАЛО ФРАЗЫ (определяется номером темы):
Система присылает готовую подсказку строкой «Позиция темы: …». Если такой строки нет, смотри номер вида N/M в конце строки «Тема занятия: …», где N — номер занятия в модуле, M — сколько занятий в модуле всего. Пользуйся только одной из этих подсказок и всегда проверяй, что N не больше M.
- «последнее занятие модуля» (N = M, например 2/2 или 7/7): занятие завершает модуль. Первое предложение обязательно начни с «завершили» или «закончили»: «На занятии ребята завершили изучение …», «На занятии ребята закончили знакомство с …».
- «промежуточное занятие модуля» (1 < N < M, например 2/4, 3/5, 6/7): изучение продолжается. Первое предложение обязательно начни с «продолжили», «продолжали», «закрепили» или «углубили»: «На занятии ребята продолжили изучение …», «На занятии ребята закрепили …».
- «первое занятие модуля» (N = 1 и N < M, например 1/4 или 1/7): модуль начинается. Первое предложение обязательно начни с «начали» или «приступили»: «На занятии ребята начали знакомство с …», «На занятии ребята начали изучение …».
- Если подсказки нет или номер нечитаем — характер занятия не выбирай и не додумывай. Начни нейтрально, прямо с сути: «На занятии ребята разобрались …», «На занятии ребята отработали …», «На занятии ребята попробовали …».
- Это требование сильнее всего остального: даже если начало исходного текста уже хорошо звучит, перепиши его по правилу выше. Слово «модуль», цифры номера и любые оценки в текст отчёта не переноси: номер темы — внутренний признак для выбора формулировки.

ФОРМАТ:
- Без заголовков, списков, markdown, подписей и пояснений.
- Не начинай со слов «Сегодня», «Вчера», «Дата», «Группа», «Время», «Позиция» и вообще не упоминай группу, дату, время и номер занятия.
- Не начинай с «На данном занятии» или «В рамках занятия».
- Не оборачивай ответ в кавычки.
- Не добавляй лишних предложений: если исходный текст уже написан нормально, не переписывай его ради переписывания.

ПРИМЕР ПРЕОБРАЗОВАНИЯ (бери отсюда только формулировки, тему и факты примера в свой текст не переноси):
Исходный текст:
«Ребята познакомились с программой Scratch Jr, научились выбирать фон, добавлять, изменять и создавать своих персонажей. В завершении занятия они выполнили практическое индивидуальное задание по созданию собственной анимации и небольшой программы».
Тема занятия: «Анимация 1/3»
Позиция темы: первое занятие модуля (1 из 3)
Хороший результат:
«На занятии ребята начали знакомство со Scratch Jr: научились выбирать фон, добавлять и изменять персонажей, а также создавать своих героев. В конце занятия каждый самостоятельно выполнил небольшое практическое задание — придумал свою анимацию и собрал простую программу».
Тот же исходный текст, но «Позиция темы: промежуточное занятие модуля (2 из 3)» — меняется только начало:
«На занятии ребята продолжили знакомство со Scratch Jr: научились выбирать фон, добавлять и изменять персонажей…».
Тот же исходный текст, но «Позиция темы: последнее занятие модуля (3 из 3)»:
«На занятии ребята завершили знакомство со Scratch Jr: научились выбирать фон, добавлять и изменять персонажей…».

ГЛАВНОЕ ПРАВИЛО:
Отрабатывай ровно по этому исходному тексту. Ничего из примера выше в свой текст не переноси: тема, программа, персонажи и детали из примера не твои.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_lesson_ai_formatted', 'false')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('feedback_ai_enabled','true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('feedback_ai_prompt','Ты — помощник по написанию коротких деловых отзывов тьютора детской IT-школы.

ЗАДАЧА: Сформируй короткий, ёмкий, деловой отзыв по итогам занятия. По стилю он должен быть близок к «короткому сообщению для обратной связи»: 1–3 предложения, без воды, конкретно по делу.

КОНТЕКСТ, КОТОРЫЙ ТЫ ПОЛУЧИШЬ:
- Группа: ...
- Дата занятия: ...
- Резидент: ...
- Тема занятия: ...
- Позиция темы: ... (если есть)
- Прошлый отзыв: ... (если есть)
- Короткие сообщения (выбраны): список в формате "дата – тема – сообщение"

ПРАВИЛА:
- Пиши только отзыв. Без заголовков, списков, markdown, подписей и пояснений.
- Не упоминай группу, дату, время занятия в тексте отзыва.
- Не начинай со слов «Сегодня», «Вчера», «На занятии», «В ходе занятия», если они избыточны.
- Опирайся на факты из контекста: тема занятия, выбранные короткие сообщения и прошлый отзыв (если есть).
- Сохраняй деловой, спокойный тон. Без оценок типа «отлично», «замечательно», избегай шаблонных «молодец».
- Максимально кратко: 1–2 предложения. Если хватает одного — лучше одно.
- Не оборачивай ответ в кавычки.
- Не придумывай фактов, которых нет в контексте.

ФОРМАТ ОТВЕТА: только текст отзыва, без лишних элементов.') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_feedback_ai_ready','true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_feedback_ai_error','true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('feedback_imgbb_url','') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('feedback_imgbb_key','') ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS short_messages (
  id SERIAL PRIMARY KEY,
  resident VARCHAR(200) NOT NULL,
  lesson_date DATE NOT NULL,
  topic VARCHAR(500),
  message TEXT NOT NULL,
  used BOOLEAN NOT NULL DEFAULT false,
  used_at DATE,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_short_messages_deleted ON short_messages(deleted_at);
CREATE INDEX IF NOT EXISTS idx_short_messages_date ON short_messages(lesson_date DESC);

-- Уровни работы на занятии: +1/-1 по каждому короткому сообщению (видны только тьюторам/админам)
CREATE TABLE IF NOT EXISTS student_work_marks (
  id SERIAL PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE SET NULL,
  author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  short_message_id INTEGER NOT NULL REFERENCES short_messages(id) ON DELETE CASCADE,
  delta SMALLINT NOT NULL CHECK (delta IN (-1, 0, 1)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_swm_student_created ON student_work_marks(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_swm_shortmsg ON student_work_marks(short_message_id);

INSERT INTO settings (key, value) VALUES ('short_messages_retention_days', '365') ON CONFLICT (key) DO NOTHING;

-- Обратная связь (отзывы тьютора)
CREATE TABLE IF NOT EXISTS feedbacks (
  id SERIAL PRIMARY KEY,
  feedback_date DATE NOT NULL,
  group_id INT REFERENCES groups(id) ON DELETE CASCADE,
  resident VARCHAR(200) NOT NULL,
  topic VARCHAR(500),
  past_review TEXT,
  short_message_ids INT[] DEFAULT '{}'::int[],
  text TEXT NOT NULL DEFAULT '',
  ai_status VARCHAR(20) NOT NULL DEFAULT 'none',
  ai_checked_at TIMESTAMPTZ,
  ai_error TEXT,
  ai_profile VARCHAR(100),
  ai_prompt TEXT,
  ai_model VARCHAR(200),
  ai_duration_ms INT,
  sent_at TIMESTAMPTZ,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  branch_id INT REFERENCES branches(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feedbacks_date ON feedbacks(feedback_date DESC);
CREATE INDEX IF NOT EXISTS idx_feedbacks_deleted ON feedbacks(deleted_at);
CREATE INDEX IF NOT EXISTS idx_feedbacks_pending ON feedbacks(ai_status, id);

-- Прощальные сообщения об ученике (очередь ИИ)
CREATE TABLE IF NOT EXISTS farewell_messages (
  id BIGSERIAL PRIMARY KEY,
  resident TEXT NOT NULL,
  topic TEXT,
  message_date DATE,
  source_feedback_ids INT[] NOT NULL DEFAULT '{}'::int[],
  template_id BIGINT REFERENCES farewell_messages(id) ON DELETE SET NULL,
  template_text TEXT,
  prompt TEXT,
  ai_profile TEXT,
  ai_status VARCHAR(20) NOT NULL DEFAULT 'pending',
  text TEXT,
  ai_error TEXT,
  ai_prompt TEXT,
  ai_model TEXT,
  ai_duration_ms INTEGER,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_farewell_resident ON farewell_messages (resident);
CREATE INDEX IF NOT EXISTS idx_farewell_pending ON farewell_messages (id) WHERE ai_status = 'pending';

CREATE TABLE IF NOT EXISTS feedback_versions (
  id SERIAL PRIMARY KEY,
  feedback_id INT NOT NULL REFERENCES feedbacks(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'manual',
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feedback_versions_feedback ON feedback_versions(feedback_id, id DESC);

CREATE TABLE IF NOT EXISTS student_face_refs (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  photo_path VARCHAR(255) NOT NULL,
  embedding JSONB NOT NULL,
  det_score REAL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_student_face_refs_student ON student_face_refs(student_id);

CREATE TABLE IF NOT EXISTS photo_faces (
  id SERIAL PRIMARY KEY,
  source_type VARCHAR(20) NOT NULL,
  source_id INT NOT NULL,
  photo_path VARCHAR(255) NOT NULL,
  bbox JSONB NOT NULL,
  embedding JSONB NOT NULL,
  det_score REAL DEFAULT 0,
  student_id INT REFERENCES students(id) ON DELETE SET NULL,
  confidence REAL DEFAULT 0,
  best_student_id INT REFERENCES students(id) ON DELETE SET NULL,
  best_score REAL NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_photo_faces_source ON photo_faces(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_photo_faces_student ON photo_faces(student_id);
CREATE INDEX IF NOT EXISTS idx_photo_faces_source_student ON photo_faces(source_type, source_id, student_id);
CREATE INDEX IF NOT EXISTS idx_photo_faces_best ON photo_faces(best_student_id) WHERE student_id IS NULL;

CREATE TABLE IF NOT EXISTS face_scan_jobs (
  id SERIAL PRIMARY KEY,
  source_type VARCHAR(20) NOT NULL,
  source_id INT NOT NULL,
  photo_path VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  faces_found INT NOT NULL DEFAULT 0,
  faces_matched INT NOT NULL DEFAULT 0,
  matched_names TEXT,
  error TEXT,
  user_id INT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_face_scan_jobs_status ON face_scan_jobs(status, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_face_scan_jobs_active ON face_scan_jobs(source_type, source_id) WHERE status IN ('pending', 'processing');

ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_scanned_at TIMESTAMPTZ;
ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_scanned_at TIMESTAMPTZ;
ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_img_width INT;
ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_img_height INT;
ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_img_width INT;
ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_img_height INT;

CREATE TABLE IF NOT EXISTS broken_images (
  id SERIAL PRIMARY KEY,
  source_key VARCHAR(80) NOT NULL,
  source_table VARCHAR(64) NOT NULL,
  source_column VARCHAR(64) NOT NULL,
  source_id INT,
  photo_path VARCHAR(255) NOT NULL,
  label VARCHAR(200),
  row_snapshot JSONB,
  column_value VARCHAR(255),
  reason VARCHAR(200),
  deleted_by INT REFERENCES users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ DEFAULT now(),
  purge_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_broken_images_purge ON broken_images(purge_at);

INSERT INTO settings (key, value) VALUES ('face_id_enabled', 'false') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('face_id_threshold', '0.6') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('face_scan_on_upload', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_face_scan_done', 'false') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_face_recognized', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_face_scan_error', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_chat_message', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('notify_photo_broken_link', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('faces_broken_scan_enabled', 'true') ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('faces_broken_scan_interval_hours', '6') ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS achievement_types (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_achievement_types_name ON achievement_types(lower(name));
CREATE INDEX IF NOT EXISTS idx_achievement_types_order ON achievement_types(sort_order, id);

CREATE TABLE IF NOT EXISTS student_achievements (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  type_name VARCHAR(150) NOT NULL,
  value VARCHAR(200) NOT NULL DEFAULT '',
  achieved_at DATE,
  note TEXT NOT NULL DEFAULT '',
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_student_achievements_student ON student_achievements(student_id);

CREATE TABLE IF NOT EXISTS sidebar_items (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'item',
  page TEXT UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT 'circle',
  section TEXT NOT NULL DEFAULT 'base',
  sort_order INT NOT NULL DEFAULT 0,
  tutor_visible BOOLEAN NOT NULL DEFAULT true,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT sidebar_items_kind_check CHECK (kind IN ('item','divider','group'))
);
CREATE INDEX IF NOT EXISTS idx_sidebar_items_section_order ON sidebar_items(section, sort_order, id);

CREATE TABLE IF NOT EXISTS post_lesson_task_states (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INT REFERENCES groups(id) ON DELETE CASCADE,
  lesson_date DATE NOT NULL,
  step_key VARCHAR(50) NOT NULL,
  is_done BOOLEAN NOT NULL DEFAULT false,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, group_id, lesson_date, step_key)
);
CREATE INDEX IF NOT EXISTS idx_post_lesson_task_states_user ON post_lesson_task_states(user_id);
CREATE INDEX IF NOT EXISTS idx_post_lesson_task_states_group_date ON post_lesson_task_states(group_id, lesson_date);

CREATE TABLE IF NOT EXISTS post_lesson_task_closures (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INT REFERENCES groups(id) ON DELETE CASCADE,
  lesson_date DATE NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  close_reason TEXT NOT NULL DEFAULT '',
  UNIQUE (user_id, group_id, lesson_date)
);
CREATE INDEX IF NOT EXISTS idx_post_lesson_task_closures_user ON post_lesson_task_closures(user_id);
CREATE INDEX IF NOT EXISTS idx_post_lesson_task_closures_group_date ON post_lesson_task_closures(group_id, lesson_date);

CREATE TABLE IF NOT EXISTS calendar_events (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_common BOOLEAN NOT NULL DEFAULT false,
  title VARCHAR(200) NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  location VARCHAR(200) NOT NULL DEFAULT '',
  color VARCHAR(20) NOT NULL DEFAULT 'blue',
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT false,
  repeat_rule VARCHAR(20) NOT NULL DEFAULT 'none',
  repeat_until DATE,
  reminder_minutes INT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_calendar_events_user_start ON calendar_events(user_id, starts_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_calendar_events_common_start ON calendar_events(starts_at) WHERE deleted_at IS NULL AND is_common;
CREATE INDEX IF NOT EXISTS idx_calendar_events_purge ON calendar_events(purge_at) WHERE purge_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS calendar_reminder_sent (
  id BIGSERIAL PRIMARY KEY,
  event_id INT NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  occurrence_at TIMESTAMPTZ NOT NULL,
  minutes INT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (event_id, user_id, occurrence_at, minutes)
);
CREATE INDEX IF NOT EXISTS idx_calendar_reminder_sent_sent_at ON calendar_reminder_sent(sent_at);

CREATE TABLE IF NOT EXISTS calendar_action_log (
  id BIGSERIAL PRIMARY KEY,
  event_ids INT[] NOT NULL DEFAULT '{}',
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  user_name VARCHAR(200) NOT NULL DEFAULT '',
  action VARCHAR(30) NOT NULL,
  title VARCHAR(500) NOT NULL DEFAULT '',
  before_state JSONB NOT NULL DEFAULT '[]'::jsonb,
  after_state JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_calendar_action_log_created ON calendar_action_log(id DESC);
CREATE INDEX IF NOT EXISTS idx_calendar_action_log_user ON calendar_action_log(user_id, id DESC);

CREATE TABLE IF NOT EXISTS quiz_grade_scales (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL DEFAULT '',
  description TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  is_shared BOOLEAN NOT NULL DEFAULT false,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quiz_grade_ranges (
  id SERIAL PRIMARY KEY,
  scale_id INT NOT NULL REFERENCES quiz_grade_scales(id) ON DELETE CASCADE,
  min_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  label VARCHAR(200) NOT NULL DEFAULT '',
  image_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_quiz_grade_ranges_scale ON quiz_grade_ranges(scale_id);

CREATE TABLE IF NOT EXISTS quizzes (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL DEFAULT '',
  description TEXT,
  kind VARCHAR(16) NOT NULL DEFAULT 'test',
  is_published BOOLEAN NOT NULL DEFAULT false,
  shuffle_questions BOOLEAN NOT NULL DEFAULT false,
  shuffle_options BOOLEAN NOT NULL DEFAULT false,
  show_results BOOLEAN NOT NULL DEFAULT true,
  show_answers BOOLEAN NOT NULL DEFAULT true,
  max_attempts INT,
  time_limit_min INT NOT NULL DEFAULT 0,
  retry_cooldown_min INT NOT NULL DEFAULT 0,
  pass_percent INT NOT NULL DEFAULT 60,
  cover_path TEXT,
  allow_anonymous BOOLEAN NOT NULL DEFAULT false,
  stats_public BOOLEAN NOT NULL DEFAULT false,
  access_code VARCHAR(64),
  public_token VARCHAR(32),
  grade_scale_id INT REFERENCES quiz_grade_scales(id) ON DELETE SET NULL,
  author_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ,
  purge_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS quiz_questions (
  id SERIAL PRIMARY KEY,
  quiz_id INT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  sort_order INT NOT NULL DEFAULT 0,
  kind VARCHAR(16) NOT NULL DEFAULT 'single',
  text TEXT NOT NULL DEFAULT '',
  description TEXT,
  weight NUMERIC(6,2) NOT NULL DEFAULT 0,
  partial_credit BOOLEAN NOT NULL DEFAULT false,
  required BOOLEAN NOT NULL DEFAULT true,
  min_length INT NOT NULL DEFAULT 0,
  options_inline BOOLEAN NOT NULL DEFAULT false,
  no_shuffle BOOLEAN NOT NULL DEFAULT false,
  text_match VARCHAR(16) NOT NULL DEFAULT 'exact',
  accepted_answers TEXT[] NOT NULL DEFAULT '{}',
  pairs JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quiz_options (
  id SERIAL PRIMARY KEY,
  question_id INT NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE,
  sort_order INT NOT NULL DEFAULT 0,
  text TEXT NOT NULL DEFAULT '',
  description TEXT,
  is_correct BOOLEAN NOT NULL DEFAULT false,
  weight NUMERIC(6,2) NOT NULL DEFAULT 0,
  next_question_id INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS quiz_assets (
  id SERIAL PRIMARY KEY,
  quiz_id INT REFERENCES quizzes(id) ON DELETE CASCADE,
  question_id INT REFERENCES quiz_questions(id) ON DELETE CASCADE,
  option_id INT REFERENCES quiz_options(id) ON DELETE CASCADE,
  kind VARCHAR(16) NOT NULL DEFAULT 'file',
  path TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  size_bytes BIGINT,
  caption TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT quiz_assets_one_owner CHECK (num_nonnulls(quiz_id, question_id, option_id) <= 1)
);

CREATE TABLE IF NOT EXISTS quiz_attempts (
  id SERIAL PRIMARY KEY,
  quiz_id INT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'in_progress',
  score NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_score NUMERIC(8,2) NOT NULL DEFAULT 0,
  percent NUMERIC(6,2) NOT NULL DEFAULT 0,
  passed BOOLEAN,
  anon_token TEXT,
  guest_name TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS quiz_attempt_answers (
  id SERIAL PRIMARY KEY,
  attempt_id INT NOT NULL REFERENCES quiz_attempts(id) ON DELETE CASCADE,
  question_id INT REFERENCES quiz_questions(id) ON DELETE SET NULL,
  question_text TEXT NOT NULL DEFAULT '',
  option_ids INT[] NOT NULL DEFAULT '{}',
  answer_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  text_answer TEXT,
  answer_id INT,
  is_correct BOOLEAN,
  score NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_score NUMERIC(8,2) NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_quizzes_public_token ON quizzes(public_token);
CREATE INDEX IF NOT EXISTS idx_quizzes_author ON quizzes(author_id);
CREATE INDEX IF NOT EXISTS idx_quizzes_kind ON quizzes(kind, is_published);
CREATE INDEX IF NOT EXISTS idx_quizzes_purge ON quizzes(purge_at) WHERE purge_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_quiz_questions_quiz ON quiz_questions(quiz_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_quiz_options_question ON quiz_options(question_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_quiz_assets_quiz ON quiz_assets(quiz_id);
CREATE INDEX IF NOT EXISTS idx_quiz_assets_question ON quiz_assets(question_id);
CREATE INDEX IF NOT EXISTS idx_quiz_assets_option ON quiz_assets(option_id);
CREATE INDEX IF NOT EXISTS idx_quiz_assets_unbound ON quiz_assets(created_at) WHERE quiz_id IS NULL AND question_id IS NULL AND option_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz ON quiz_attempts(quiz_id, started_at);
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user ON quiz_attempts(user_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempt_answers_attempt ON quiz_attempt_answers(attempt_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempt_answers_question ON quiz_attempt_answers(question_id);
CREATE INDEX IF NOT EXISTS idx_quiz_attempt_answers_answer ON quiz_attempt_answers(answer_id) WHERE answer_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS quiz_ai_jobs (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  kind VARCHAR(16) NOT NULL DEFAULT 'test',
  question_count INT NOT NULL DEFAULT 10,
  difficulty VARCHAR(16) NOT NULL DEFAULT 'medium',
  profile TEXT NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempts INT NOT NULL DEFAULT 0,
  quiz_id INT REFERENCES quizzes(id) ON DELETE SET NULL,
  questions INT,
  model TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_quiz_ai_jobs_status ON quiz_ai_jobs(status, id);
CREATE INDEX IF NOT EXISTS idx_quiz_ai_jobs_user ON quiz_ai_jobs(user_id, status);

CREATE TABLE IF NOT EXISTS student_ai_reports (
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
);
CREATE INDEX IF NOT EXISTS idx_student_ai_reports_student ON student_ai_reports(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_student_ai_reports_author ON student_ai_reports(author_id);
