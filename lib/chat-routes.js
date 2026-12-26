'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { asyncRoute } = require('./async-route');
const { CHAT_BODY_MAX, CHAT_ATTACH_MAX } = require('./chat');
const {
  VOICE_MAX_BYTES,
  isVoiceExt,
  voiceMime,
  parseVoiceFlag,
  normalizeVoiceDuration,
  normalizeVoiceWaveform,
  normalizeVoiceTranscript,
} = require('./chat-voice');
const {
  chatUploadFilter,
  fixFilename,
  MAX_FILE_UPLOAD_BYTES,
  MAX_TOTAL_UPLOAD_BYTES,
  FILE_TOO_LARGE_ERROR,
  TOTAL_TOO_LARGE_ERROR,
} = require('./upload-config');

function registerChatRoutes(deps) {
  const {
    app,
    pool,
    storage,
    chat,
    requireAuth,
    requireAdmin,
    chatLimiter,
    fileLimiter,
    loadUserByToken,
    logAudit,
    trashPurgeDays,
    pushNotification,
    convertPhoto,
    removeUpload,
    safeUnlink,
    sendImageThumb,
    sendPlayableFile,
    isImageName,
    isPlayableVideoName,
    textDiff,
    UPLOADS_DIR,
  } = deps;
  const { chatClients, chatVisible, writeChatFrame, publishChat, publishChatToUser } = chat;

async function chatThreadFor(user, threadId) {
  const id = parseInt(threadId, 10);
  if (!Number.isInteger(id) || id < 1) return { error: 400, message: 'Invalid thread' };
  const { rows } = await pool.query(
    `SELECT t.id, t.tutor_id, t.peer_id, t.last_message_at, t.last_message_text, t.tutor_unread, t.admin_unread, t.created_at,
            t.deleted_at,
            u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active,
            p.username AS peer_username, p.name AS peer_name, p.is_active AS peer_active
       FROM chat_threads t JOIN users u ON u.id = t.tutor_id
       LEFT JOIN users p ON p.id = t.peer_id
      WHERE t.id = $1`,
    [id]
  );
  if (!rows.length) return { error: 404, message: 'Диалог не найден' };
  if (user.role !== 'admin' && rows[0].tutor_id !== user.id && rows[0].peer_id !== user.id) return { error: 403, message: 'Нет доступа к диалогу' };
  return { thread: rows[0] };
}

async function chatMessageFor(user, threadId, messageId) {
  const acc = await chatThreadFor(user, threadId);
  if (acc.error) return acc;
  const mid = parseInt(messageId, 10);
  if (!Number.isInteger(mid) || mid < 1) return { error: 400, message: 'Invalid message' };
  const { rows } = await pool.query(
    `SELECT id, thread_id, sender_id, body, edited_at, deleted_at, reply_to_id, created_at,
            (SELECT rm.body FROM chat_messages rm WHERE rm.id = chat_messages.reply_to_id) AS reply_body,
            (SELECT rm.deleted_at FROM chat_messages rm WHERE rm.id = chat_messages.reply_to_id) AS reply_deleted_at,
            (SELECT a.name FROM chat_attachments a
              WHERE a.message_id = chat_messages.reply_to_id ORDER BY a.id LIMIT 1) AS reply_file_name,
            (SELECT a.token FROM chat_attachments a
              WHERE a.message_id = chat_messages.reply_to_id ORDER BY a.id LIMIT 1) AS reply_file_token,
            (SELECT a.kind FROM chat_attachments a
              WHERE a.message_id = chat_messages.reply_to_id ORDER BY a.id LIMIT 1) AS reply_file_kind,
            (SELECT ru.name FROM chat_messages rm JOIN users ru ON ru.id = rm.sender_id
              WHERE rm.id = chat_messages.reply_to_id) AS reply_name,
            (SELECT ru.username FROM chat_messages rm JOIN users ru ON ru.id = rm.sender_id
              WHERE rm.id = chat_messages.reply_to_id) AS reply_username
       FROM chat_messages WHERE id = $1 AND thread_id = $2`,
    [mid, acc.thread.id]
  );
  if (!rows.length) return { error: 404, message: 'Сообщение не найдено' };
  return { thread: acc.thread, message: rows[0] };
}

function chatPreviewText(body, files) {
  const text = String(body || '').trim();
  if (text) return text.slice(0, 300);
  const first = (files || [])[0];
  if (!first) return null;
  if (first.kind === 'voice') return 'Голосовое сообщение';
  return `Вложение: ${String(first.name || '').slice(0, 280)}`;
}

async function refreshChatThreadPreview(threadId) {
  const { rows } = await pool.query(
    `SELECT m.id, m.body, m.created_at, m.deleted_at,
            (SELECT a.name FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_name,
            (SELECT a.kind FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_kind
       FROM chat_messages m
      WHERE m.thread_id = $1 AND m.deleted_at IS NULL
      ORDER BY m.id DESC LIMIT 1`,
    [threadId]
  );
  const last = rows[0];
  const preview = last ? chatPreviewText(last.body, last.file_name ? [{ name: last.file_name, kind: last.file_kind }] : []) : null;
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
    peer_id: t.peer_id || null,
    tutor_username: t.tutor_username,
    tutor_name: t.tutor_name || t.tutor_username,
    tutor_active: t.tutor_active !== false,
    peer_username: t.peer_username || null,
    peer_name: (t.peer_name || t.peer_username) || null,
    peer_active: t.peer_active !== false,
    last_message_at: t.last_message_at,
    last_message_text: t.last_message_text || '',
    unread: unread === undefined ? 0 : unread,
    created_at: t.created_at,
    deleted_at: t.deleted_at || null,
  };
}

async function chatUnread(user) {
  if (user.role === 'admin') {
    const { rows } = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN tutor_id = $1 THEN tutor_unread ELSE admin_unread END), 0)::int AS n
         FROM chat_threads WHERE deleted_at IS NULL AND (tutor_id = $1 OR peer_id = $1 OR peer_id IS NULL)`,
      [user.id]
    );
    return rows[0] ? rows[0].n : 0;
  }
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(CASE WHEN tutor_id = $1 THEN tutor_unread ELSE admin_unread END), 0)::int AS n
       FROM chat_threads WHERE deleted_at IS NULL AND (tutor_id = $1 OR peer_id = $1)`,
    [user.id]
  );
  return rows[0] ? rows[0].n : 0;
}

app.get('/api/chat/threads', requireAuth, chatLimiter, async (req, res) => {
  try {
    const isAdmin = req.user.role === 'admin';
    const showDeleted = isAdmin && (req.query.deleted === '1' || req.query.deleted === 'true');
    const peerJoin = `LEFT JOIN users p ON p.id = t.peer_id`;
    const { rows } = isAdmin
      ? await pool.query(
        `SELECT t.id, t.tutor_id, t.peer_id, t.last_message_at, t.last_message_text, t.admin_unread, t.tutor_unread, t.created_at, t.deleted_at,
                u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active,
                p.username AS peer_username, p.name AS peer_name, p.is_active AS peer_active
           FROM chat_threads t JOIN users u ON u.id = t.tutor_id
           ${peerJoin}
          WHERE t.deleted_at IS ${showDeleted ? 'NOT NULL' : 'NULL'}
          ORDER BY COALESCE(t.last_message_at, t.created_at) DESC`
      )
      : await pool.query(
        `SELECT t.id, t.tutor_id, t.peer_id, t.last_message_at, t.last_message_text, t.tutor_unread, t.admin_unread, t.created_at, t.deleted_at,
                u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active,
                p.username AS peer_username, p.name AS peer_name, p.is_active AS peer_active
           FROM chat_threads t JOIN users u ON u.id = t.tutor_id
           ${peerJoin}
          WHERE (t.tutor_id = $1 OR t.peer_id = $1) AND t.deleted_at IS NULL`,
        [req.user.id]
      );
    const hidden = isAdmin && !showDeleted
      ? (await pool.query('SELECT COUNT(*)::int AS n FROM chat_threads WHERE deleted_at IS NOT NULL')).rows[0].n
      : 0;
    res.json({
      items: rows.map(t => {
        const unread = isAdmin
          ? t.admin_unread
          : (Number(req.user.id) === Number(t.tutor_id) ? t.tutor_unread : t.admin_unread);
        return chatThreadJson(t, unread);
      }),
      unread: await chatUnread(req.user),
      hidden,
      hidden_mode: !!showDeleted,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/chat/threads', requireAuth, chatLimiter, async (req, res) => {
  try {
    let recipientId = null;
    const wanted = req.body?.user_id;
    if (wanted !== undefined && wanted !== null && wanted !== '') {
      const w = parseInt(wanted, 10);
      if (!Number.isInteger(w) || w < 1) return res.status(400).json({ error: 'Некорректный пользователь' });
      const { rows } = await pool.query('SELECT id FROM users WHERE id = $1 AND is_active IS NOT FALSE', [w]);
      if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
      recipientId = w;
    } else {
      // default recipient: an admin (for tutors creating "chat with admins")
      const { rows } = await pool.query("SELECT id FROM users WHERE role = 'admin' AND is_active IS NOT FALSE ORDER BY id LIMIT 1");
      if (!rows.length) return res.status(404).json({ error: 'Нет доступного собеседника' });
      recipientId = rows[0].id;
      if (recipientId === req.user.id) {
        // self is the only admin; allow self-thread? reject instead
        const { rows: r2 } = await pool.query("SELECT id FROM users WHERE id <> $1 AND is_active IS NOT FALSE ORDER BY id LIMIT 1", [req.user.id]);
        if (!r2.length) return res.status(400).json({ error: 'Нет доступного собеседника' });
        recipientId = r2[0].id;
      }
    }
    const a = Math.min(req.user.id, recipientId);
    const b = Math.max(req.user.id, recipientId);
    // tutor_id = a (participant A), peer_id = b (participant B)
    const { rows: ins } = await pool.query(
      `INSERT INTO chat_threads (tutor_id, peer_id) VALUES ($1, $2)
       ON CONFLICT (tutor_id, peer_id) DO UPDATE SET tutor_id = EXCLUDED.tutor_id
       RETURNING id`,
      [a, b]
    );
    const acc = await chatThreadFor(req.user, ins[0].id);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    res.json({ thread: chatThreadJson(acc.thread, 0) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/chat/threads/:id/messages', requireAuth, chatLimiter, async (req, res) => {
  try {
    const acc = await chatThreadFor(req.user, req.params.id);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 200);
    const before = parseInt(req.query.before, 10);
    const params = [acc.thread.id];
    let extra = '';
    if (Number.isInteger(before) && before > 0) {
      params.push(before);
      extra = ` AND m.id < $${params.length}`;
    }
    params.push(req.user.id);
    const { rows } = await pool.query(
      `SELECT m.id, m.sender_id, m.body, m.edited_at, m.deleted_at, m.created_at, u.username, u.name, u.role,
              m.reply_to_id, rm.body AS reply_body, rm.deleted_at AS reply_deleted_at,
              ru.name AS reply_name, ru.username AS reply_username,
              (SELECT a.name FROM chat_attachments a WHERE a.message_id = rm.id ORDER BY a.id LIMIT 1) AS reply_file_name,
              (SELECT a.token FROM chat_attachments a WHERE a.message_id = rm.id ORDER BY a.id LIMIT 1) AS reply_file_token,
              (SELECT a.kind FROM chat_attachments a WHERE a.message_id = rm.id ORDER BY a.id LIMIT 1) AS reply_file_kind
         FROM chat_messages m
         JOIN users u ON u.id = m.sender_id
         LEFT JOIN chat_messages rm ON rm.id = m.reply_to_id
         LEFT JOIN users ru ON ru.id = rm.sender_id
        WHERE m.thread_id = $1${extra}
          AND NOT EXISTS (
            SELECT 1 FROM chat_message_user_delete d
            WHERE d.message_id = m.id AND d.user_id = $${params.length}
          )
        ORDER BY m.id DESC
        LIMIT $${params.length + 1}`,
      [...params, limit]
    );
    const ids = rows.filter(m => !m.deleted_at).map(m => m.id);
    const byMessage = new Map();
    if (ids.length) {
      const fr = await pool.query(
        `SELECT a.id, a.message_id, a.token, a.name, a.size, a.kind, a.duration_ms, a.waveform, a.transcript
           FROM chat_attachments a
          WHERE a.message_id = ANY($1::int[])
          ORDER BY a.id`,
        [ids]
      );
      for (const f of fr.rows) {
        if (!byMessage.has(f.message_id)) byMessage.set(f.message_id, []);
        byMessage.get(f.message_id).push({
          id: f.id,
          token: f.token,
          name: f.name,
          size: f.size,
          kind: f.kind || 'file',
          duration_ms: f.duration_ms || null,
          waveform: f.waveform || null,
          transcript: f.transcript || '',
        });
      }
    }
    const items = rows.reverse().map(m => ({
      id: m.id,
      sender_id: m.sender_id,
      mine: m.sender_id === req.user.id,
      sender_name: m.name || m.username,
      sender_role: m.role,
      body: m.deleted_at ? '' : m.body,
      edited_at: m.edited_at,
      deleted_at: m.deleted_at,
      created_at: m.created_at,
      reply_to_id: m.reply_to_id,
      reply_body: m.reply_deleted_at ? '' : m.reply_body || '',
      reply_deleted_at: m.reply_deleted_at,
      reply_sender_name: m.reply_deleted_at ? '' : (m.reply_name || m.reply_username || 'Тьютор'),
      reply_file_name: m.reply_deleted_at ? null : (m.reply_file_name || null),
      reply_file_token: m.reply_deleted_at ? null : (m.reply_file_token || null),
      reply_file_kind: m.reply_deleted_at ? null : (m.reply_file_kind || 'file'),
      files: m.deleted_at ? [] : (byMessage.get(m.id) || []),
    }));
    const unreadCol = (Number(req.user.id) === Number(acc.thread.tutor_id) && req.user.role !== 'admin') ? acc.thread.tutor_unread : acc.thread.admin_unread;
    res.json({ items, thread: chatThreadJson(acc.thread, unreadCol) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/chat/threads/:id', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const days = await trashPurgeDays();
  const r = await pool.query(
    `UPDATE chat_threads SET deleted_at = now(), purge_at = now() + ($1 || ' days')::interval
      WHERE id = $2 AND deleted_at IS NULL`,
    [String(days), acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Диалог уже скрыт' });
  publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: '1' });
  await logAudit(req, 'chat.thread.hide', { id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, purge_days: days });
  res.json({ ok: true, thread: chatThreadJson({ ...acc.thread, deleted_at: 'now' }, acc.thread.admin_unread) });
});

app.put('/api/chat/threads/:id/restore', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const r = await pool.query(
    'UPDATE chat_threads SET deleted_at = NULL, purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL',
    [acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Диалог не скрыт' });
  publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: null });
  await logAudit(req, 'chat.thread.restore', { id: acc.thread.id, tutor_id: acc.thread.tutor_id });
  res.json({ ok: true, thread: chatThreadJson({ ...acc.thread, deleted_at: null }, acc.thread.admin_unread) });
});

app.put('/api/chat/threads/:id/unschedule', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const r = await pool.query(
    'UPDATE chat_threads SET purge_at = NULL WHERE id = $1 AND deleted_at IS NOT NULL AND purge_at IS NOT NULL',
    [acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Удаление не запланировано' });
  await logAudit(req, 'chat.thread.unschedule', { id: acc.thread.id });
  res.json({ ok: true });
});

app.delete('/api/chat/threads/:id/permanent', requireAuth, requireAdmin, chatLimiter, async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const r = await pool.query(
    `UPDATE chat_threads SET purge_at = now() + ($1 || ' days')::interval
      WHERE id = $2 AND deleted_at IS NOT NULL AND purge_at > now()`,
    [String(await trashPurgeDays()), acc.thread.id]
  );
  if (!r.rowCount) return res.status(400).json({ error: 'Диалог не скрыт или уже запланирован к удалению' });
  publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: '1' });
  await logAudit(req, 'chat.thread.schedule', { id: acc.thread.id, tutor_id: acc.thread.tutor_id });
  res.json({ ok: true });
});



const chatFilesUpload = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => {
      fs.mkdirSync('uploads', { recursive: true });
      cb(null, 'uploads');
    },
    filename: (_, file, cb) => {
      const ext = path.extname(fixFilename(file.originalname)) || '.bin';
      cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_FILE_UPLOAD_BYTES },
  fileFilter: chatUploadFilter,
}).array('files', CHAT_ATTACH_MAX);

app.post('/api/chat/threads/:id/messages', requireAuth, chatLimiter, (req, res, next) => {
  chatFilesUpload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: FILE_TOO_LARGE_ERROR });
    if (err.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ error: `Не больше ${CHAT_ATTACH_MAX} файлов` });
    if (err.message === 'Not allowed extension') return res.status(400).json({ error: 'Недопустимый тип файла' });
    return res.status(400).json({ error: 'Недопустимый файл' });
  });
}, asyncRoute(async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  const files = req.files || [];
  if (acc.error) {
    files.forEach(removeUpload);
    return res.status(acc.error).json({ error: acc.message });
  }
  const body = String(req.body?.body || '').trim().slice(0, CHAT_BODY_MAX);
  const voiceOn = parseVoiceFlag(req.body?.voice);
  if (voiceOn && !files.length) {
    return res.status(400).json({ error: 'Голосовое сообщение не получено' });
  }
  let voiceMeta = null;
  if (voiceOn) {
    const vf = files[0];
    if (!isVoiceExt(vf.originalname)) {
      files.forEach(removeUpload);
      return res.status(400).json({ error: 'Недопустимый формат голосового сообщения' });
    }
    if ((vf.size || 0) > VOICE_MAX_BYTES) {
      files.forEach(removeUpload);
      return res.status(400).json({ error: 'Голосовое сообщение больше 6 МБ' });
    }
    voiceMeta = {
      durationMs: normalizeVoiceDuration(req.body?.voice_duration_ms),
      waveform: normalizeVoiceWaveform(req.body?.voice_waveform),
      transcript: normalizeVoiceTranscript(req.body?.voice_transcript),
    };
  }
  if (!body && !files.length) {
    files.forEach(removeUpload);
    return res.status(400).json({ error: 'Пустое сообщение' });
  }
  let replyToId = null;
  const rawReply = req.body?.reply_to_id;
  if (rawReply !== undefined && rawReply !== null && rawReply !== '') {
    replyToId = parseInt(rawReply, 10);
    if (!Number.isInteger(replyToId) || replyToId < 1) {
      files.forEach(removeUpload);
      return res.status(400).json({ error: 'Некорректное сообщение для ответа' });
    }
    const rr = await pool.query(
      'SELECT id FROM chat_messages WHERE id = $1 AND thread_id = $2 AND deleted_at IS NULL',
      [replyToId, acc.thread.id]
    );
    if (!rr.rows.length) {
      files.forEach(removeUpload);
      return res.status(404).json({ error: 'Сообщение для ответа не найдено' });
    }
  }
  const totalBytes = files.reduce((s, f) => s + (f.size || 0), 0);
  if (totalBytes > MAX_TOTAL_UPLOAD_BYTES) {
    files.forEach(removeUpload);
    return res.status(400).json({ error: TOTAL_TOO_LARGE_ERROR });
  }

  const client = await pool.connect();
  let created;
  const byTutor = req.user.role !== 'admin';
  const senderIsA = Number(req.user.id) === Number(acc.thread.tutor_id);
  const senderIsB = Number(req.user.id) === Number(acc.thread.peer_id);
  const selfThread = senderIsA && senderIsB;
  const incA = (!selfThread && senderIsB) ? 1 : 0;
  const incB = (!selfThread && senderIsA) ? 1 : 0;
  try {
    await client.query('BEGIN');
    const mr = await client.query(
      `INSERT INTO chat_messages (thread_id, sender_id, body, reply_to_id)
       VALUES ($1, $2, $3, $4) RETURNING id, sender_id, body, reply_to_id, created_at`,
      [acc.thread.id, req.user.id, body, replyToId]
    );
    created = mr.rows[0];
    const attached = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      await convertPhoto(f);
      const kind = voiceMeta && i === 0 ? 'voice' : 'file';
      const displayName = kind === 'voice' ? `Голосовое сообщение${path.extname(f.filename)}` : f.originalname;
      await client.query(
        `INSERT INTO chat_attachments (message_id, token, path, name, size, kind, duration_ms, waveform, transcript)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          created.id,
          crypto.randomBytes(16).toString('hex'),
          `/uploads/${f.filename}`,
          displayName,
          f.size || 0,
          kind,
          kind === 'voice' ? voiceMeta.durationMs : null,
          kind === 'voice' && voiceMeta.waveform ? JSON.stringify(voiceMeta.waveform) : null,
          kind === 'voice' ? voiceMeta.transcript : null,
        ]
      );
      attached.push({ name: displayName, kind });
    }
    await client.query(
      `UPDATE chat_threads
          SET last_message_at = now(),
              last_message_text = $2,
              tutor_unread = tutor_unread + $3,
              admin_unread = admin_unread + $4,
              deleted_at = CASE WHEN $5::boolean THEN NULL ELSE deleted_at END,
              purge_at = CASE WHEN $5::boolean THEN NULL ELSE purge_at END
        WHERE id = $1`,
      [acc.thread.id, chatPreviewText(body, attached), incA, incB, byTutor]
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    files.forEach(removeUpload);
    return res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
  if (voiceMeta && files.length && storage.isRemote()) {
    const vpath = path.resolve(files[0].path);
    if (vpath.startsWith(UPLOADS_DIR + path.sep)) {
      try {
        await storage.persist(files[0].filename, vpath);
      } catch (err) {
        console.error('Voice persist failed:', files[0].filename, err.message);
      }
    }
  }
  if (byTutor && acc.thread.deleted_at) publishChat({ type: 'thread_update', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, deleted_at: null });

  const { rows: frows } = await pool.query(
    `SELECT id, token, name, size, kind, duration_ms, waveform, transcript
       FROM chat_attachments WHERE message_id = $1 ORDER BY id`,
    [created.id]
  );
  let replyBody = '';
  let replySenderName = '';
  let replyFileName = null;
  let replyFileToken = null;
  let replyFileKind = null;
  if (replyToId) {
    const { rows: rrows } = await pool.query(
      `SELECT m.body, m.deleted_at, u.name, u.username,
              (SELECT a.name FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_name,
              (SELECT a.token FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_token,
              (SELECT a.kind FROM chat_attachments a WHERE a.message_id = m.id ORDER BY a.id LIMIT 1) AS file_kind
         FROM chat_messages m JOIN users u ON u.id = m.sender_id
        WHERE m.id = $1`,
      [replyToId]
    );
    if (rrows.length && !rrows[0].deleted_at) {
      replyBody = rrows[0].body || '';
      replySenderName = rrows[0].name || rrows[0].username || 'Тьютор';
      replyFileName = rrows[0].file_name || null;
      replyFileToken = rrows[0].file_token || null;
      replyFileKind = rrows[0].file_kind || null;
    }
  }
  const message = {
    id: created.id,
    sender_id: created.sender_id,
    mine: true,
    sender_name: req.user.name || req.user.username,
    sender_role: req.user.role,
    body: created.body,
    edited_at: null,
    deleted_at: null,
    created_at: created.created_at,
    reply_to_id: created.reply_to_id,
    reply_body: replyBody,
    reply_deleted_at: null,
    reply_sender_name: replySenderName,
    reply_file_name: replyFileName,
    reply_file_token: replyFileToken,
    reply_file_kind: replyFileKind,
    files: frows.map(f => ({
      id: f.id,
      token: f.token,
      name: f.name,
      size: f.size,
      kind: f.kind || 'file',
      duration_ms: f.duration_ms || null,
      waveform: f.waveform || null,
      transcript: f.transcript || '',
    })),
  };
  publishChat({ type: 'message', thread_id: acc.thread.id, tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id, message });
  if (byTutor) {
    await pushNotification({
      type: 'chat.message',
      title: 'Новое сообщение в чате',
      body: `${req.user.name || req.user.username}: ${body}`,
      link: 'chat.html',
      target: { thread_id: acc.thread.id },
      adminOnly: true,
    });
  }
  await logAudit(req, 'chat.message.create', { thread_id: acc.thread.id, message_id: created.id, files: frows.length });
  res.json({ message });
}));

app.put('/api/chat/threads/:id/messages/:messageId', requireAuth, chatLimiter, async (req, res) => {
  try {
    const acc = await chatMessageFor(req.user, req.params.id, req.params.messageId);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    const message = acc.message;
    if (message.deleted_at) return res.status(400).json({ error: 'Сообщение удалено' });
    if (Number(message.sender_id) !== Number(req.user.id)) return res.status(403).json({ error: 'Можно редактировать только свои сообщения' });
    const { rows: arows } = await pool.query(
      `SELECT id, kind, duration_ms, waveform, transcript
         FROM chat_attachments WHERE message_id = $1 ORDER BY id`,
      [message.id]
    );
    const voiceAtt = arows.find(a => a.kind === 'voice') || null;
    let body = message.body;
    if (req.body?.body !== undefined) {
      body = String(req.body.body ?? '').trim().slice(0, CHAT_BODY_MAX);
    }
    if (!body && !voiceAtt) return res.status(400).json({ error: 'Пустое или слишком длинное сообщение' });
    const hasTranscript = req.body?.transcript !== undefined;
    const transcript = hasTranscript ? normalizeVoiceTranscript(req.body.transcript) : null;
    if (hasTranscript && !voiceAtt) return res.status(400).json({ error: 'Расшифровка есть только у голосового сообщения' });
    const bodyChanged = body !== message.body;
    const transcriptChanged = hasTranscript && transcript !== String(voiceAtt.transcript || '');
    if (!bodyChanged && !transcriptChanged) return res.json({ message: null, unchanged: true });

    await pool.query(
      `UPDATE chat_messages SET body = $1, edited_at = now()
        WHERE id = $2 AND deleted_at IS NULL`,
      [body, message.id]
    );
    if (transcriptChanged) {
      await pool.query('UPDATE chat_attachments SET transcript = $1 WHERE id = $2', [transcript, voiceAtt.id]);
    }
    const { rows } = await pool.query(
      `SELECT id, sender_id, body, edited_at, deleted_at, created_at, reply_to_id
         FROM chat_messages WHERE id = $1 AND deleted_at IS NULL`,
      [message.id]
    );
    if (!rows.length) return res.status(400).json({ error: 'Сообщение удалено' });
    const updated = rows[0];
    const { rows: frows } = await pool.query(
      `SELECT id, token, name, size, kind, duration_ms, waveform, transcript
         FROM chat_attachments WHERE message_id = $1 ORDER BY id`,
      [message.id]
    );
    const preview = await refreshChatThreadPreview(acc.thread.id);
    const payload = {
      id: updated.id,
      sender_id: updated.sender_id,
      mine: updated.sender_id === req.user.id,
      sender_name: req.user.name || req.user.username,
      sender_role: req.user.role,
      body: updated.body,
      edited_at: updated.edited_at,
      deleted_at: updated.deleted_at,
      created_at: updated.created_at,
      reply_to_id: updated.reply_to_id,
      reply_body: message.reply_body || '',
      reply_deleted_at: message.reply_deleted_at || null,
      reply_sender_name: message.reply_sender_name || '',
      reply_file_name: message.reply_file_name || null,
      reply_file_token: message.reply_file_token || null,
      reply_file_kind: message.reply_file_kind || null,
      files: frows.map(f => ({
        id: f.id,
        token: f.token,
        name: f.name,
        size: f.size,
        kind: f.kind || 'file',
        duration_ms: f.duration_ms || null,
        waveform: f.waveform || null,
        transcript: f.transcript || '',
      })),
    };
    publishChat({
      type: 'message_update',
      thread_id: acc.thread.id,
      tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id,
      message: payload,
      preview,
    });
    const d = bodyChanged ? textDiff(message.body, body) : null;
    const changes = [];
    if (d && d.changed) changes.push({ field: 'body', label: 'Текст сообщения', stats: d.stats, diff: d.segments, truncated: d.truncated });
    if (transcriptChanged) changes.push({ field: 'transcript', label: 'Расшифровка голосового' });
    await logAudit(req, 'chat.message.update', {
      thread_id: acc.thread.id,
      message_id: message.id,
      changed: true,
      fields: changes.map(c => c.field),
      changes,
    });
    res.json({ message: payload });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/chat/threads/:id/messages/:messageId', requireAuth, chatLimiter, async (req, res) => {
  try {
    const acc = await chatMessageFor(req.user, req.params.id, req.params.messageId);
    if (acc.error) return res.status(acc.error).json({ error: acc.message });
    const message = acc.message;
    const forMe = String(req.query.for_me || '').toLowerCase() === '1';
    if (forMe) {
      const already = await pool.query(
        'SELECT 1 FROM chat_message_user_delete WHERE message_id = $1 AND user_id = $2',
        [message.id, req.user.id]
      );
      if (already.rows.length) return res.status(404).json({ error: 'Сообщение уже скрыто' });
      await pool.query(
        'INSERT INTO chat_message_user_delete (message_id, user_id, deleted_at) VALUES ($1, $2, now()) ON CONFLICT DO NOTHING',
        [message.id, req.user.id]
      );
      const preview = await refreshChatThreadPreview(acc.thread.id);
      publishChatToUser(req.user, {
        type: 'message_delete',
        for_me: true,
        thread_id: acc.thread.id,
        tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id,
        message: { id: message.id, sender_id: message.sender_id },
        preview,
      });
      await logAudit(req, 'chat.message.delete.for_me', {
        thread_id: acc.thread.id,
        message_id: message.id,
      });
      return res.json({ ok: true, id: message.id, for_me: true });
    }
    if (message.deleted_at) return res.status(404).json({ error: 'Сообщение уже удалено' });
    const isAuthor = Number(message.sender_id) === Number(req.user.id);
    if (!isAuthor && req.user.role !== 'admin') return res.status(403).json({ error: 'Можно удалять только свои сообщения' });

    const { rows: arows } = await pool.query(
      'SELECT path FROM chat_attachments WHERE message_id = $1',
      [message.id]
    );
    await pool.query('DELETE FROM chat_attachments WHERE message_id = $1', [message.id]);
    const { rows } = await pool.query(
      `UPDATE chat_messages
          SET body = '', deleted_at = now()
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id, sender_id, deleted_at, created_at`,
      [message.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Сообщение уже удалено' });
    const unreadCol = Number(rows[0].sender_id) === Number(acc.thread.tutor_id) ? 'admin_unread' : 'tutor_unread';
    await pool.query(`UPDATE chat_threads SET ${unreadCol} = GREATEST(${unreadCol} - 1, 0) WHERE id = $1`, [acc.thread.id]);
    const preview = await refreshChatThreadPreview(acc.thread.id);
    arows.forEach(r => safeUnlink(r.path));
    publishChat({
      type: 'message_delete',
      thread_id: acc.thread.id,
      tutor_id: acc.thread.tutor_id, peer_id: acc.thread.peer_id,
      message: {
        id: rows[0].id,
        sender_id: rows[0].sender_id,
        body: '',
        edited_at: null,
        deleted_at: rows[0].deleted_at,
        created_at: rows[0].created_at,
        files: [],
      },
      preview,
    });
    await logAudit(req, 'chat.message.delete', {
      thread_id: acc.thread.id,
      message_id: message.id,
      by_admin: req.user.role === 'admin',
      files: arows.length,
    });
    res.json({ ok: true, id: message.id });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/chat/threads/:id/read', requireAuth, chatLimiter, asyncRoute(async (req, res) => {
  const acc = await chatThreadFor(req.user, req.params.id);
  if (acc.error) return res.status(acc.error).json({ error: acc.message });
  const col = Number(req.user.id) === Number(acc.thread.tutor_id) ? 'tutor_unread' : 'admin_unread';
  await pool.query(`UPDATE chat_threads SET ${col} = 0 WHERE id = $1`, [acc.thread.id]);
  res.json({ ok: true, unread: await chatUnread(req.user) });
}));

app.get('/api/chat/unread', requireAuth, chatLimiter, asyncRoute(async (req, res) => {
  res.json({ unread: await chatUnread(req.user) });
}));

app.get('/api/chat/peers/:id', requireAuth, chatLimiter, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Некорректный ID' });
  if (req.user.role !== 'admin' && Number(req.user.id) !== id) {
    const { rows } = await pool.query(
      `SELECT 1 FROM chat_threads
        WHERE (tutor_id = $1 AND peer_id = $2) OR (tutor_id = $2 AND peer_id = $1)
        LIMIT 1`,
      [req.user.id, id]
    );
    if (!rows.length) return res.status(403).json({ error: 'Нет доступа к профилю' });
  }
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.color, u.role, u.is_active, u.created_at,
            COALESCE(array_agg(DISTINCT b.name) FILTER (WHERE b.name IS NOT NULL), '{}') AS branches
       FROM users u
       LEFT JOIN user_branches ub ON ub.user_id = u.id
       LEFT JOIN branches b ON b.id = ub.branch_id
      WHERE u.id = $1
      GROUP BY u.id`,
    [id]
  );
  if (!rows.length) return res.status(404).json({ error: 'Пользователь не найден' });
  const u = rows[0];
  res.json({
    id: u.id,
    username: u.username,
    name: u.name || u.username,
    email: u.email || '',
    phone: u.phone || '',
    avatar: u.avatar || '',
    color: u.color || '',
    role: u.role,
    is_active: u.is_active !== false,
    created_at: u.created_at,
    branches: u.branches || [],
  });
}));

app.get('/api/chat/stream', async (req, res) => {
  let user = null;
  try {
    user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
  } catch (e) {
    return res.status(500).end();
  }
  if (!user || !user.is_active) return res.status(401).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(':ok\n\n');
  const client = { res, user };
  chatClients.add(client);
  chatUnread(user)
    .then(unread => writeChatFrame(client, 'ready', { unread }))
    .catch(err => console.error('Chat unread failed:', err.message));
  const ping = setInterval(() => {
    try { res.write(':ping\n\n'); } catch (e) { clearInterval(ping); chatClients.delete(client); }
  }, 25000);
  req.on('close', () => { clearInterval(ping); chatClients.delete(client); });
});

app.get('/api/chat/files/:token', fileLimiter, async (req, res) => {
  let user = null;
  try {
    user = await loadUserByToken(req.headers['x-auth-token'] || req.query.token);
  } catch (e) {
    return res.status(500).json({ error: 'Internal server error' });
  }
  if (!user || !user.is_active) return res.status(401).json({ error: 'Требуется вход' });
  const { rows } = await pool.query(
    `SELECT a.token, a.path, a.name, a.kind, t.tutor_id, t.peer_id
       FROM chat_attachments a
       JOIN chat_messages m ON m.id = a.message_id
       JOIN chat_threads t ON t.id = m.thread_id
      WHERE a.token = $1`,
    [req.params.token]
  );
  if (!rows.length) return res.status(404).json({ error: 'Файл не найден' });
  const r = rows[0];
  if (!chatVisible(user, r.tutor_id, r.peer_id)) return res.status(403).json({ error: 'Нет доступа к файлу' });
  const key = storage.keyFromPath(r.path);
  if (!key) return res.status(404).json({ error: 'Файл не найден' });
  if (isImageName(r.name)) {
    if (req.query.thumb) return sendImageThumb(res, key);
    const okImg = await storage.streamTo(res, key, { cacheControl: 'private, max-age=3600' });
    if (!okImg && !res.headersSent) return res.status(404).json({ error: 'Файл не найден' });
    return;
  }
  if (r.kind === 'voice' || isVoiceExt(r.name)) {
    const played = await sendPlayableFile(req, res, key, r.name, voiceMime(r.name));
    if (!played && !res.headersSent) return res.status(404).json({ error: 'Файл не найден' });
    return;
  }
  if (isPlayableVideoName(r.name) && req.query.play) {
    const played = await sendPlayableFile(req, res, key, r.name);
    if (!played && !res.headersSent) return res.status(404).json({ error: 'Файл не найден' });
    return;
  }
  if (!(await storage.streamTo(res, key, { download: true, name: r.name })) && !res.headersSent) {
    return res.status(404).json({ error: 'Файл не найден' });
  }
});

}

module.exports = { registerChatRoutes };
