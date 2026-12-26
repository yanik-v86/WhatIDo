'use strict';

const EVENTS_CHANNEL = 'whatido:events';
const AI_WAKE_CHANNEL = 'whatido:wake:ai';
const PHOTO_WAKE_CHANNEL = 'whatido:wake:photo';
const LESSON_AI_WAKE_CHANNEL = 'whatido:wake:lesson-ai';
const FEEDBACK_WAKE_CHANNEL = 'whatido:wake:feedback';
const NOTE_AI_WAKE_CHANNEL = 'whatido:wake:note-ai';
const FAREWELL_WAKE_CHANNEL = 'whatido:wake:farewell';
const FACE_SCAN_WAKE_CHANNEL = 'whatido:wake:face-scan';
const QUIZ_AI_WAKE_CHANNEL = 'whatido:wake:quiz-ai';

function createEventsService({ cache }) {
  const sseClients = new Set();

  function writeFrame(event, data, onlyUserId) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    const uid = onlyUserId == null ? null : Number(onlyUserId);
    for (const client of sseClients) {
      if (uid != null && Number(client._sseUserId) !== uid) continue;
      try { client.write(frame); } catch (e) { sseClients.delete(client); }
    }
  }

  function dispatchEvent(payload) {
    if (payload && payload.type === 'lesson_report_status') {
      writeFrame('lesson_report_status', {
        id: payload.id,
        ai_status: payload.status,
        status: payload.status,
        ai_error: payload.error || null,
        text: payload.text === undefined ? null : payload.text,
        text_ai: payload.text_ai === undefined ? null : payload.text_ai,
        ts: Date.now()
      });
      return;
    }
    if (payload && payload.type === 'feedback_status') {
      writeFrame('feedback_status', payload);
      return;
    }
    if (payload && payload.type === 'farewell_status') {
      writeFrame('farewell_status', payload);
      return;
    }
    if (payload && payload.type === 'face_scan_status') {
      writeFrame('face_scan_status', {
        source_type: payload.source_type,
        source_id: payload.source_id,
        status: payload.status,
        faces: payload.faces || 0,
        matched: payload.matched || 0,
        names: payload.names || '',
        error: payload.error || null,
        ts: Date.now(),
      });
      return;
    }
    if (payload && payload.type === 'quiz_ai_status') {
      writeFrame('quiz_ai_status', {
        job: payload.job,
        ts: Date.now(),
      }, payload.job && payload.job.user_id);
      return;
    }
    if (payload && (payload.type === 'entries_changed' || payload.type === 'lessons_changed' || payload.type === 'shorts_changed' || payload.type === 'notes_changed' || payload.type === 'quizzes_changed')) {
      writeFrame(payload.type, { ts: Date.now() });
      return;
    }
    if (payload && payload.type === 'ai_status') {
      writeFrame('ai_status', {
        id: payload.id,
        ai_status: payload.status,
        ai_error: payload.error || null,
        description: payload.description === undefined ? null : payload.description,
        description_ai: payload.description_ai === undefined ? null : payload.description_ai,
        description_original: payload.description_original === undefined ? null : payload.description_original,
        ts: Date.now()
      });
      return;
    }
    writeFrame('entries_changed', { ts: Date.now() });
  }

  function broadcastEntryChanged() {
    cache.publish(EVENTS_CHANNEL, { type: 'entries_changed' })
      .catch(err => console.error('Publish failed:', err.message));
  }

  function broadcastLessonChanged() {
    cache.publish(EVENTS_CHANNEL, { type: 'lessons_changed' })
      .catch(err => console.error('Publish failed:', err.message));
  }

  function broadcastFeedbackChanged() {
    cache.publish(EVENTS_CHANNEL, { type: 'feedbacks_changed', ts: Date.now() })
      .catch(err => console.error('Publish failed:', err.message));
  }

  function broadcastNotesChanged() {
    cache.publish(EVENTS_CHANNEL, { type: 'notes_changed' })
      .catch(err => console.error('Publish failed:', err.message));
  }

  function broadcastShortsChanged() {
    cache.publish(EVENTS_CHANNEL, { type: 'shorts_changed' })
      .catch(err => console.error('Publish failed:', err.message));
  }

  function broadcastAiStatus(payload) {
    cache.publish(EVENTS_CHANNEL, { type: 'ai_status', ...payload })
      .catch(err => console.error('Publish failed:', err.message));
  }

  function createWorkerBus(channel) {
    return {
      publish() {
        cache.publish(channel, { t: Date.now() }).catch(err => console.error('Publish failed:', err.message));
      },
      subscribe(fn) {
        return cache.on(channel, fn);
      },
    };
  }

  function subscribe() {
    return cache.on(EVENTS_CHANNEL, message => {
      let payload = null;
      try { payload = JSON.parse(message); } catch (e) { return; }
      if (payload && payload.type) dispatchEvent(payload);
    });
  }

  return {
    sseClients,
    writeFrame,
    dispatchEvent,
    broadcastEntryChanged,
    broadcastLessonChanged,
    broadcastFeedbackChanged,
    broadcastNotesChanged,
    broadcastShortsChanged,
    broadcastAiStatus,
    createWorkerBus,
    subscribe,
  };
}

function registerEventsRoutes({ app, loadUserByToken, events }) {
  app.get('/api/events', async (req, res) => {
    let user = null;
    try {
      const token = req.headers['x-auth-token'] || req.query.token;
      user = await loadUserByToken(token);
      if (!user || !user.is_active) return res.status(401).end();
    } catch (e) {
      return res.status(500).end();
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(':ok\n\n');
    res._sseUserId = user.id;
    events.sseClients.add(res);
    const ping = setInterval(() => {
      try { res.write(':ping\n\n'); } catch (e) { clearInterval(ping); events.sseClients.delete(res); }
    }, 25000);
    req.on('close', () => { clearInterval(ping); events.sseClients.delete(res); });
  });
}

module.exports = {
  EVENTS_CHANNEL,
  AI_WAKE_CHANNEL,
  PHOTO_WAKE_CHANNEL,
  LESSON_AI_WAKE_CHANNEL,
  FEEDBACK_WAKE_CHANNEL,
  NOTE_AI_WAKE_CHANNEL,
  FAREWELL_WAKE_CHANNEL,
  FACE_SCAN_WAKE_CHANNEL,
  QUIZ_AI_WAKE_CHANNEL,
  createEventsService,
  registerEventsRoutes,
};
