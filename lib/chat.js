'use strict';

const CHAT_RETENTION_DEFAULT_DAYS = 365;
const CHAT_BODY_MAX = 5000;
const CHAT_ATTACH_MAX = 10;
const CHAT_CHANNEL = 'whatido:chat';
const CHAT_EVENTS = new Set(['message', 'message_update', 'message_delete', 'thread_update']);

function chatVisible(user, a, b) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const id = Number(user.id);
  return id === Number(a) || (b != null && id === Number(b));
}

function writeChatFrame(client, event, data) {
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function createChatBus({ pool, cache }) {
  const chatClients = new Set();

  function publishChat(payload) {
    cache.publish(CHAT_CHANNEL, payload).catch(err => console.error('Chat publish failed:', err.message));
  }

  function publishChatToUser(user, payload) {
    const target = Number(user && user.id);
    for (const client of [...chatClients]) {
      if (client.user && Number(client.user.id) === target) {
        try {
          writeChatFrame(client, payload.type || 'message', payload);
        } catch (e) { chatClients.delete(client); }
      }
    }
  }

  async function chatThreadParticipants(threadId) {
    try {
      const { rows } = await pool.query('SELECT tutor_id, peer_id FROM chat_threads WHERE id = $1', [threadId]);
      return rows.length ? { tutor_id: rows[0].tutor_id, peer_id: rows[0].peer_id } : null;
    } catch (e) {
      return null;
    }
  }

  cache.on(CHAT_CHANNEL, async message => {
    let payload = null;
    try { payload = JSON.parse(message); } catch (e) { return; }
    if (!payload || !payload.thread_id) return;
    const event = CHAT_EVENTS.has(payload.type) ? payload.type : 'message';
    let tutorId = payload.tutor_id;
    let peerId = payload.peer_id;
    if (tutorId === undefined || peerId === undefined) {
      const t = await chatThreadParticipants(payload.thread_id);
      tutorId = t ? t.tutor_id : null;
      peerId = t ? t.peer_id : null;
    }
    if (tutorId === null && peerId === null) return;
    for (const client of [...chatClients]) {
      if (!chatVisible(client.user, tutorId, peerId)) continue;
      try { writeChatFrame(client, event, payload); } catch (e) { chatClients.delete(client); }
    }
  });

  return {
    CHAT_CHANNEL,
    CHAT_EVENTS,
    chatClients,
    chatVisible,
    writeChatFrame,
    publishChat,
    publishChatToUser,
    chatThreadParticipants,
  };
}

async function ensureChatTables(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_threads (
    id SERIAL PRIMARY KEY,
    tutor_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    peer_id INT REFERENCES users(id) ON DELETE CASCADE,
    last_message_at TIMESTAMPTZ DEFAULT now(),
    last_message_text VARCHAR(300),
    tutor_unread INT NOT NULL DEFAULT 0,
    admin_unread INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE (tutor_id, peer_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_threads_last_message ON chat_threads(last_message_at DESC)`);
  await pool.query('ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS purge_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_threads DROP CONSTRAINT IF EXISTS chat_threads_tutor_id_key');
  await pool.query('ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS peer_id INT REFERENCES users(id) ON DELETE CASCADE');
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_threads_pair ON chat_threads (tutor_id, peer_id)');
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_messages (
    id SERIAL PRIMARY KEY,
    thread_id INT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    sender_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL DEFAULT '',
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    reply_to_id INT REFERENCES chat_messages(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS reply_to_id INT REFERENCES chat_messages(id) ON DELETE SET NULL');
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_messages_thread ON chat_messages(thread_id, id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_messages_reply ON chat_messages(reply_to_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_attachments (
    id SERIAL PRIMARY KEY,
    message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    token VARCHAR(64) UNIQUE NOT NULL,
    path VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    size INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_attachments_message ON chat_attachments(message_id)`);
  await pool.query(`ALTER TABLE chat_attachments ADD COLUMN IF NOT EXISTS kind VARCHAR(16) NOT NULL DEFAULT 'file'`);
  await pool.query(`ALTER TABLE chat_attachments ADD COLUMN IF NOT EXISTS duration_ms INT`);
  await pool.query(`ALTER TABLE chat_attachments ADD COLUMN IF NOT EXISTS waveform JSONB`);
  await pool.query(`ALTER TABLE chat_attachments ADD COLUMN IF NOT EXISTS transcript TEXT`);
  await pool.query(`CREATE TABLE IF NOT EXISTS chat_message_user_delete (
    message_id INT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    deleted_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (message_id, user_id)
  )`);
  await pool.query(
    `INSERT INTO settings (key, value) VALUES ('chat_retention_days', $1) ON CONFLICT (key) DO NOTHING`,
    [String(CHAT_RETENTION_DEFAULT_DAYS)]
  );
}

async function purgeOldChat(pool, { getSetting, safeUnlink }) {
  const raw = parseInt(await getSetting('chat_retention_days', String(CHAT_RETENTION_DEFAULT_DAYS)), 10);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 3650) : CHAT_RETENTION_DEFAULT_DAYS;
  const { rows } = await pool.query(
    `SELECT a.path FROM chat_attachments a
       JOIN chat_messages m ON m.id = a.message_id
      WHERE m.created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  const msgs = await pool.query(
    `DELETE FROM chat_messages WHERE created_at < now() - ($1 || ' days')::interval`,
    [String(days)]
  );
  await pool.query(
    `DELETE FROM chat_threads t WHERE NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.thread_id = t.id)`
  );
  rows.forEach(r => safeUnlink(r.path));
  if (msgs.rowCount) console.log(`Chat pruned: ${msgs.rowCount} messages, ${rows.length} files (older than ${days} days)`);
}

async function hardDeleteChatThread(pool, threadId, safeUnlink) {
  const { rows } = await pool.query(
    `SELECT a.path FROM chat_attachments a
       JOIN chat_messages m ON m.id = a.message_id
      WHERE m.thread_id = $1`,
    [threadId]
  );
  const r = await pool.query('DELETE FROM chat_threads WHERE id = $1', [threadId]);
  rows.forEach(x => safeUnlink(x.path));
  return r.rowCount > 0;
}

async function purgeChatThreads(pool, { safeUnlink, publishChat }) {
  const { rows } = await pool.query('SELECT id FROM chat_threads WHERE purge_at IS NOT NULL AND purge_at <= now()');
  let count = 0;
  for (const c of rows) {
    if (await hardDeleteChatThread(pool, c.id, safeUnlink)) {
      count++;
      publishChat({ type: 'thread_update', thread_id: c.id, tutor_id: null, deleted: true });
    }
  }
  return count;
}

module.exports = {
  CHAT_RETENTION_DEFAULT_DAYS,
  CHAT_BODY_MAX,
  CHAT_ATTACH_MAX,
  CHAT_CHANNEL,
  CHAT_EVENTS,
  chatVisible,
  writeChatFrame,
  createChatBus,
  ensureChatTables,
  purgeOldChat,
  hardDeleteChatThread,
  purgeChatThreads,
};
