'use strict';

const CHAT_CHANNEL = 'whatido:chat';

function chatVisible(user, tutorId) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return Number(user.id) === Number(tutorId);
}

function writeChatFrame(client, event, data) {
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function publishChat(cache, payload) {
  cache.publish(CHAT_CHANNEL, payload).catch(err => console.error('Chat publish failed:', err.message));
}

const CHAT_EVENTS = new Set(['message', 'message_update', 'message_delete', 'thread_update']);

function subscribeChat(cache, chatThreadTutor) {
  cache.on(CHAT_CHANNEL, async message => {
    let payload = null;
    try { payload = JSON.parse(message); } catch (e) { return; }
    if (!payload || !payload.thread_id) return;
    const event = CHAT_EVENTS.has(payload.type) ? payload.type : 'message';
    const tutorId = payload.tutor_id === null || payload.tutor_id === undefined
      ? await chatThreadTutor(payload.thread_id)
      : payload.tutor_id;
    if (tutorId === null) return;
    // clients are managed by the routes module via global._chatClients
    const clients = global._chatClients || new Set();
    global._chatClients = clients;
    for (const client of [...clients]) {
      if (!chatVisible(client.user, tutorId)) continue;
      try { writeChatFrame(client, event, payload); } catch (e) { clients.delete(client); }
    }
  });
}

async function chatThreadTutor(pool, threadId) {
  try {
    const { rows } = await pool.query('SELECT tutor_id FROM chat_threads WHERE id = $1', [threadId]);
    return rows.length ? rows[0].tutor_id : null;
  } catch (e) {
    return null;
  }
}

function chatLimiter() {
  const rateLimit = require('express-rate-limit');
  return rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    store: null, // set by caller
    message: { error: 'Слишком много сообщений. Подождите минуту.' },
  });
}

async function chatThreadFor(pool, user, threadId) {
  const id = parseInt(threadId, 10);
  if (!Number.isInteger(id) || id < 1) return { error: 400, message: 'Invalid thread' };
  const { rows } = await pool.query(
    `SELECT t.id, t.tutor_id, t.last_message_at, t.last_message_text, t.tutor_unread, t.admin_unread, t.created_at,
            t.deleted_at,
            u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active
       FROM chat_threads t JOIN users u ON u.id = t.tutor_id
      WHERE t.id = $1`,
    [id]
  );
  if (!rows.length) return { error: 404, message: 'Диалог не найден' };
  if (user.role !== 'admin' && rows[0].tutor_id !== user.id) return { error: 403, message: 'Нет доступа к диалогу' };
  return { thread: rows[0] };
}

function chatPreviewText(body, files) {
  const first = (files || [])[0];
  return first ? `Вложение: ${String(first.name || '').slice(0, 280)}` : null;
}

async function refreshChatThreadPreview(pool, threadId) {
  const { rows } = await pool.query(
    `SELECT m.id, m.body, m.created_at, m.deleted_at,
            (SELECT a.name FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_name
       FROM chat_messages m
      WHERE m.thread_id = $1 AND m.deleted_at IS NULL
      ORDER BY m.id DESC LIMIT 1`,
    [threadId]
  );
  const last = rows[0];
  const preview = last ? chatPreviewText(last.body, last.file_name ? [{ name: last.file_name }] : []) : null;
  await pool.query(
    'UPDATE chat_threads SET last_message_at = $2, last_message_text = $3 WHERE id = $1',
    [threadId, last ? last.created_at : null, preview]
  );
  return { last_message_at: last ? last.created_at : null, last_message_text: preview || '' };
}

function chatThreadJson(t, unread) {
  return {
    id: t.id,
    tutor_id: t.tutor_id,
    tutor_username: t.tutor_username,
    tutor_name: t.tutor_name || t.tutor_username,
    tutor_active: t.tutor_active !== false,
    last_message_at: t.last_message_at,
    last_message_text: t.last_message_text || '',
    unread: unread === undefined ? 0 : unread,
    created_at: t.created_at,
    deleted_at: t.deleted_at || null,
  };
}

async function chatUnread(pool, user) {
  if (user.role === 'admin') {
    const { rows } = await pool.query('SELECT COALESCE(SUM(admin_unread), 0)::int AS n FROM chat_threads WHERE deleted_at IS NULL');
    return rows[0] ? rows[0].n : 0;
  }
  const { rows } = await pool.query('SELECT tutor_unread AS n FROM chat_threads WHERE tutor_id = $1', [user.id]);
  return rows.length ? rows[0].n : 0;
}

module.exports = {
  CHAT_CHANNEL,
  chatVisible,
  writeChatFrame,
  publishChat,
  subscribeChat,
  chatThreadTutor,
  chatThreadFor,
  chatPreviewText,
  refreshChatThreadPreview,
  chatThreadJson,
  chatUnread,
  chatLimiter,
};
