'use strict';

function setupChatRoutes(app, {
  pool, cache, requireAuth, makeRequireAdmin, chatLimiter, chatFilesUpload,
  storage, safeUnlink, logAudit,
  chatVisible, writeChatFrame, publishChat, subscribeChat, chatThreadFor,
  chatThreadJson, chatUnread, refreshChatThreadPreview, chatThreadTutor,
}) {
  const clients = global._chatClients || new Set();
  global._chatClients = clients;

  subscribeChat(cache, chatThreadTutor.bind(null, pool));

  app.get('/api/chat/threads', requireAuth, chatLimiter, async (req, res) => {
    try {
      const isAdmin = req.user.role === 'admin';
      const showDeleted = isAdmin && (req.query.deleted === '1' || req.query.deleted === 'true');
      const { rows } = isAdmin
        ? await pool.query(
          `SELECT t.id, t.tutor_id, t.last_message_at, t.last_message_text, t.admin_unread, t.created_at, t.deleted_at,
                  u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active
             FROM chat_threads t JOIN users u ON u.id = t.tutor_id
            WHERE t.deleted_at IS ${showDeleted ? 'NOT NULL' : 'NULL'}
            ORDER BY COALESCE(t.last_message_at, t.created_at) DESC`
        )
        : await pool.query(
          `SELECT t.id, t.tutor_id, t.last_message_at, t.last_message_text, t.tutor_unread, t.created_at, t.deleted_at,
                  u.username AS tutor_username, u.name AS tutor_name, u.is_active AS tutor_active
             FROM chat_threads t JOIN users u ON u.id = t.tutor_id
            WHERE t.tutor_id = $1`,
          [req.user.id]
        );
      const hidden = isAdmin && !showDeleted
        ? (await pool.query('SELECT COUNT(*)::int AS n FROM chat_threads WHERE deleted_at IS NOT NULL')).rows[0].n
        : 0;
      res.json({
        items: rows.map(t => chatThreadJson(t, isAdmin ? t.admin_unread : t.tutor_unread)),
        unread: await chatUnread(pool, req.user),
        hidden,
        hidden_mode: !!showDeleted,
      });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/chat/threads', requireAuth, chatLimiter, async (req, res) => {
    try {
      let tutorId = req.user.id;
      if (req.user.role === 'admin') {
        tutorId = req.body && typeof req.body.user_id === 'number' ? req.body.user_id : req.user.id;
      }
      const { rows } = await pool.query(
        'INSERT INTO chat_threads (tutor_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id',
        [tutorId]
      );
      let threadId;
      if (rows.length) {
        threadId = rows[0].id;
      } else {
        const { rows: ex } = await pool.query('SELECT id FROM chat_threads WHERE tutor_id = $1 LIMIT 1', [tutorId]);
        threadId = ex[0].id;
      }
      res.json({ id: threadId });
    } catch (e) {
      console.error('POST /api/chat/threads:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/chat/threads/:id/messages', requireAuth, chatLimiter, async (req, res) => {
    try {
      const check = await chatThreadFor(pool, req.user, req.params.id);
      if (check.error) return res.status(check.error).json({ error: check.message });
      const { rows } = await pool.query(
        `SELECT m.id, m.body, m.created_at, m.deleted_at, m.edited_at, m.author_role,
                (SELECT json_agg(a ORDER BY a.id) FROM chat_attachments a WHERE a.message_id = m.id) AS files
           FROM chat_messages m
          WHERE m.thread_id = $1
          ORDER BY m.id ASC`,
        [req.params.id]
      );
      res.json({ items: rows.map(m => ({
        id: m.id,
        body: m.deleted_at ? '' : m.body,
        deleted_at: m.deleted_at,
        created_at: m.created_at,
        edited_at: m.edited_at,
        author_role: m.author_role,
        files: m.files || [],
      })) });
    } catch (e) {
      console.error('GET /api/chat/threads/:id/messages:', e);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}

module.exports = { setupChatRoutes };
