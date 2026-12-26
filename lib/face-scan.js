'use strict';

const FACE_ID_TIMEOUT_MS = Math.max(1000, parseInt(process.env.FACE_ID_TIMEOUT_MS || '30000', 10) || 30000);
const FACE_CANDIDATE_MIN = 0.5;
const FACE_JOB_STATUSES = new Set(['pending', 'processing', 'done', 'error']);
const FACE_ACTIONS = [
  'face.scan.retry', 'face.scan.error',
  'student.face_ref.create', 'student.face_ref.delete',
  'photo.faces.rescan', 'faces.rematch', 'faces.queue.retry', 'faces.queue.wake', 'faces.queue.clear',
  'photo_face.assign', 'faces.scan_unscanned',
  'entry.photos.scan_faces', 'group.photos.scan_faces',
];
const FACE_SCAN_WAKE_CHANNEL = 'whatido:wake:face-scan';

function faceIdConfigured() {
  return Boolean(String(process.env.FACE_ID_URL || '').trim());
}

function faceIdUrl() {
  return String(process.env.FACE_ID_URL || '').trim().replace(/\/+$/, '');
}

async function faceIdHealth(timeoutMs = 3000) {
  if (!faceIdConfigured()) return { configured: false, reachable: false, latency_ms: 0, ready: false, error: 'FACE_ID_URL не настроен' };
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`${faceIdUrl()}/health`, { signal: controller.signal });
    const latency_ms = Date.now() - startedAt;
    if (!r.ok) return { configured: true, reachable: false, latency_ms, ready: false, error: `HTTP ${r.status}` };
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    return { ...payload, configured: true, reachable: true, latency_ms, error: null };
  } catch (e) {
    const latency_ms = Date.now() - startedAt;
    const error = e && e.name === 'AbortError' ? 'timeout' : (e && e.message ? e.message : 'unreachable');
    return { configured: true, reachable: false, latency_ms, ready: false, error };
  } finally {
    clearTimeout(timer);
  }
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]) || 0;
    const y = Number(b[i]) || 0;
    dot += x * y; na += x * x; nb += y * y;
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function faceThreshold(v) {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return 0.6;
  return Math.min(0.99, Math.max(0.3, n));
}

function matchFaceToStudent(embedding, refs, threshold) {
  let studentId = null;
  let best = 0;
  let bestId = null;
  let bestName = '';
  for (const ref of refs) {
    const score = cosineSimilarity(embedding, ref.emb);
    if (score > best) {
      best = score;
      bestId = ref.student_id;
      bestName = ref.name || '';
    }
  }
  if (bestId && best >= threshold) studentId = bestId;
  return { student_id: studentId, confidence: best, best_id: bestId, best_name: bestName };
}

function facePhotoTable(sourceType) {
  return sourceType === 'entry' ? 'entry_photos' : 'group_photos';
}

function safeId(v) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function createFaceScanService({
  pool,
  storage,
  sharp,
  cache,
  eventsChannel,
  getSetting,
  pushNotification,
  wakeWorker,
}) {
  const wake = () => {
    if (typeof wakeWorker === 'function') wakeWorker();
  };

  async function ensureFaceTables() {
    await pool.query(`CREATE TABLE IF NOT EXISTS student_face_refs (
      id SERIAL PRIMARY KEY,
      student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      photo_path VARCHAR(255) NOT NULL,
      embedding JSONB NOT NULL,
      det_score REAL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT now()
    )`);
    await pool.query('CREATE INDEX IF NOT EXISTS idx_student_face_refs_student ON student_face_refs(student_id)');
    await pool.query(`CREATE TABLE IF NOT EXISTS photo_faces (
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
    )`);
    await pool.query('ALTER TABLE photo_faces ADD COLUMN IF NOT EXISTS best_student_id INT REFERENCES students(id) ON DELETE SET NULL');
    await pool.query('ALTER TABLE photo_faces ADD COLUMN IF NOT EXISTS best_score REAL NOT NULL DEFAULT 0');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_source ON photo_faces(source_type, source_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_student ON photo_faces(student_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_source_student ON photo_faces(source_type, source_id, student_id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_photo_faces_best ON photo_faces(best_student_id) WHERE student_id IS NULL');
    await pool.query('ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_scanned_at TIMESTAMPTZ');
    await pool.query('ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_scanned_at TIMESTAMPTZ');
    await pool.query('ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_img_width INT');
    await pool.query('ALTER TABLE group_photos ADD COLUMN IF NOT EXISTS face_img_height INT');
    await pool.query('ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_img_width INT');
    await pool.query('ALTER TABLE entry_photos ADD COLUMN IF NOT EXISTS face_img_height INT');
    await pool.query(`CREATE TABLE IF NOT EXISTS face_scan_jobs (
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
    )`);
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS source_type VARCHAR(20) NOT NULL DEFAULT \'\'');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS source_id INT NOT NULL DEFAULT 0');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255) NOT NULL DEFAULT \'\'');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT \'pending\'');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS attempts INT NOT NULL DEFAULT 0');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS faces_found INT NOT NULL DEFAULT 0');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS faces_matched INT NOT NULL DEFAULT 0');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS matched_names TEXT');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS error TEXT');
    await pool.query('ALTER TABLE face_scan_jobs ADD COLUMN IF NOT EXISTS user_id INT');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_face_scan_jobs_status ON face_scan_jobs(status, id)');
    await pool.query('DROP INDEX IF EXISTS idx_face_scan_jobs_active');
    await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS idx_face_scan_jobs_active ON face_scan_jobs(source_type, source_id) WHERE status IN (\'pending\', \'processing\')');
  }

  async function faceIdDetect(key, refs) {
    if (!faceIdConfigured()) return null;
    const buf = await storage.getBuffer(key);
    if (!buf) return null;
    const form = new FormData();
    const name = String(key).split('/').pop() || 'photo.jpg';
    form.append('file', new Blob([buf]), name);
    const endpoint = refs && refs.length ? '/compare' : '/detect';
    if (refs && refs.length) form.append('refs', JSON.stringify(refs));
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), FACE_ID_TIMEOUT_MS);
    try {
      const r = await fetch(faceIdUrl() + endpoint, { method: 'POST', body: form, signal: ctrl.signal });
      if (!r.ok) throw new Error(`face-id ${endpoint}: HTTP ${r.status}`);
      const data = await r.json();
      return {
        faces: Array.isArray(data.faces) ? data.faces : [],
        width: Number(data.width) || 0,
        height: Number(data.height) || 0,
      };
    } finally {
      clearTimeout(t);
    }
  }

  async function loadFaceRefs() {
    try {
      const { rows } = await pool.query(
        `SELECT r.id, r.student_id, r.embedding, s.name AS student_name
           FROM student_face_refs r
           LEFT JOIN students s ON s.id = r.student_id
           WHERE s.deleted_at IS NULL`
      );
      return rows.filter(r => r.embedding && r.embedding.length)
        .map(r => ({ student_id: r.student_id, name: r.student_name || 'Ученик', emb: r.embedding }));
    } catch (e) {
      console.error('Face refs load failed:', e.message);
      return [];
    }
  }

  async function photoFaceGroupId(sourceType, sourceId) {
    if (sourceType === 'entry') {
      const { rows } = await pool.query('SELECT e.group_id FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE ep.id = $1', [sourceId]);
      return rows.length ? rows[0].group_id : null;
    }
    const { rows } = await pool.query('SELECT group_id FROM group_photos WHERE id = $1', [sourceId]);
    return rows.length ? rows[0].group_id : null;
  }

  async function rematchFaces(opts = {}) {
    const threshold = faceThreshold(await getSetting('face_id_threshold', '0.6'));
    const refs = await loadFaceRefs();
    const batch = Math.min(2000, Math.max(100, safeId(opts.limit) || 1000));
    const client = await pool.connect();
    let scanned = 0;
    let matched = 0;
    try {
      await client.query('BEGIN');
      let lastId = 0;
      for (;;) {
        const { rows } = await client.query(
          'SELECT id, embedding FROM photo_faces WHERE student_id IS NULL AND id > $1 ORDER BY id LIMIT $2',
          [lastId, batch]
        );
        if (!rows.length) break;
        lastId = rows[rows.length - 1].id;
        scanned += rows.length;
        for (const r of rows) {
          const m = matchFaceToStudent(r.embedding, refs, threshold);
          if (!m.student_id) {
            await client.query(
              'UPDATE photo_faces SET best_student_id = $1, best_score = $2, updated_at = now() WHERE id = $3',
              [m.best_id || null, Number(m.confidence) || 0, r.id]
            );
            continue;
          }
          await client.query(
            'UPDATE photo_faces SET student_id = $1, confidence = $2, best_student_id = NULL, best_score = 0, updated_at = now() WHERE id = $3',
            [m.student_id, m.confidence, r.id]
          );
          matched++;
        }
        if (rows.length < batch) break;
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Face rematch failed:', e.message);
      return { scanned, matched, threshold, error: e.message };
    } finally {
      client.release();
    }
    return { scanned, matched, threshold };
  }

  async function scanFacesForPhoto(sourceType, sourceId, photoPath, opts = {}) {
    if (!faceIdConfigured()) throw new Error('Face-ID сервис не настроен (FACE_ID_URL)');
    const key = storage.keyFromPath(photoPath);
    if (!key) throw new Error('Некорректный путь к фото');
    let detected;
    try {
      detected = await faceIdDetect(key, null);
    } catch (e) {
      throw new Error(`face-id /detect: ${e.message}`);
    }
    if (!detected) throw new Error('face-id не вернул результат');
    const faces = detected.faces;
    const imgW = Number(detected.width) || 0;
    const imgH = Number(detected.height) || 0;
    const threshold = faceThreshold(await getSetting('face_id_threshold', '0.6'));
    const refs = opts.noMatch ? [] : await loadFaceRefs();
    const client = await pool.connect();
    const names = new Set();
    let matched = 0;
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM photo_faces WHERE source_type = $1 AND source_id = $2', [sourceType, sourceId]);
      for (const f of faces) {
        if (!Array.isArray(f.embedding) || !f.embedding.length) continue;
        const m = matchFaceToStudent(f.embedding, refs, threshold);
        const b = Array.isArray(f.bbox) ? f.bbox : [];
        if (m.student_id) {
          matched++;
          const ref = refs.find(r => r.student_id === m.student_id);
          if (ref && ref.name) names.add(ref.name);
        }
        await client.query(
          `INSERT INTO photo_faces (source_type, source_id, photo_path, bbox, embedding, det_score, student_id, confidence, best_student_id, best_score)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [sourceType, sourceId, photoPath, JSON.stringify({ x: b[0] || 0, y: b[1] || 0, w: b[2] || 0, h: b[3] || 0 }),
            JSON.stringify(f.embedding), Number(f.det_score) || 0, m.student_id, m.confidence,
            m.student_id ? null : (m.best_id || null), m.student_id ? 0 : (Number(m.confidence) || 0)]
        );
      }
      await client.query(
        sourceType === 'entry'
          ? 'UPDATE entry_photos SET face_scanned_at = now(), face_img_width = $2, face_img_height = $3 WHERE id = $1'
          : 'UPDATE group_photos SET face_scanned_at = now(), face_img_width = $2, face_img_height = $3 WHERE id = $1',
        [sourceId, imgW || null, imgH || null]
      );
      await client.query('COMMIT');
      return { faces: faces.length, matched, names: [...names].join(', ') };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.error(`Face scan failed (${sourceType} ${sourceId}):`, e.message);
      throw e;
    } finally {
      client.release();
    }
  }

  async function runFaceScanJob(job) {
    return scanFacesForPhoto(job.sourceType, job.sourceId, job.photoPath);
  }

  async function enqueueFaceScan(sourceType, sourceId, photoPath, userId) {
    const type = sourceType === 'entry' ? 'entry' : 'group';
    const id = safeId(sourceId);
    const path = String(photoPath || '');
    if (!id || !path) return 0;
    try {
      const { rows } = await pool.query(
        `INSERT INTO face_scan_jobs (source_type, source_id, photo_path, user_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (source_type, source_id) WHERE status IN ('pending', 'processing')
         DO UPDATE SET photo_path = EXCLUDED.photo_path, updated_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [type, id, path, userId ? safeId(userId) : null]
      );
      if (!rows.length || !rows[0].inserted) return 0;
      wake();
      return 1;
    } catch (e) {
      console.error('Face scan enqueue failed:', e.message);
      return 0;
    }
  }

  async function enqueueFaceScans(rows, sourceType, userId) {
    let queued = 0;
    for (const p of rows) queued += await enqueueFaceScan(sourceType, p.id, p.photo_path, userId);
    return queued;
  }

  function enqueueFaceScanBackground(sourceType, sourceId, photoPath, userId) {
    setImmediate(async () => {
      try {
        if (!faceIdConfigured()) return;
        if ((await getSetting('face_id_enabled', 'false')) !== 'true') return;
        if ((await getSetting('face_scan_on_upload', 'true')) === 'false') return;
        await enqueueFaceScan(sourceType, sourceId, photoPath, userId);
      } catch (e) {
        console.error('Face scan enqueue failed:', e.message);
      }
    });
  }

  async function notifyFaceScan(sourceType, sourceId, { type, title, body, link, target, level }) {
    const kind = sourceType === 'entry' ? 'entry' : 'group';
    const id = safeId(sourceId);
    if (!id) return null;
    const { rows } = kind === 'entry'
      ? await pool.query(
          `SELECT e.id AS entry_id, e.student_name, e.group_id, g.name AS group_name, g.branch_id
             FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id
             LEFT JOIN groups g ON g.id = e.group_id WHERE ep.id = $1`,
          [id]
        )
      : await pool.query(
          `SELECT gp.group_id, g.name AS group_name, g.branch_id
             FROM group_photos gp LEFT JOIN groups g ON g.id = gp.group_id WHERE gp.id = $1`,
          [id]
        );
    if (!rows.length) return null;
    const ctx = rows[0];
    const fill = s => String(s === null || s === undefined ? '' : s)
      .replace(/\{student\}/g, ctx.student_name || '')
      .replace(/\{group\}/g, ctx.group_name || '—');
    return pushNotification({
      type,
      level,
      title: fill(title),
      body: fill(body),
      link: link || (kind === 'entry' ? 'journal.html' : 'groups.html'),
      target: Object.assign({
        face_source_type: kind,
        face_source_id: id,
        entry_id: ctx.entry_id || null,
        group_id: ctx.group_id || null,
        group_name: ctx.group_name || null,
      }, target || {}),
      branchId: ctx.branch_id || null,
    });
  }

  async function onFaceScanDone({ row, status, faces, matched, names, error }) {
    try {
      cache.publish(eventsChannel, {
        type: 'face_scan_status',
        source_type: row.source_type,
        source_id: row.source_id,
        status,
        faces,
        matched,
        names,
        error: error || null,
      }).catch(err => console.error('Publish failed:', err.message));

      if (status === 'error') {
        await notifyFaceScan(row.source_type, row.source_id, {
          type: 'face.scan.error',
          title: 'Не удалось проверить лица: {group}',
          body: `${row.source_type === 'entry' ? '{student}' : 'Фото группы'} · ${String(error || '').slice(0, 200)}`,
          target: { error: String(error || '').slice(0, 300) },
        });
        return;
      }
      if (!faces) return;
      const where = row.source_type === 'entry' ? '{student} · группа {group}' : 'фото группы {group}';
      if (names) {
        await notifyFaceScan(row.source_type, row.source_id, {
          type: 'face.recognized',
          title: `Распознаны: ${names}`,
          body: `${where} · найдено лиц: ${faces}, привязано: ${matched}`,
        });
      }
      await notifyFaceScan(row.source_type, row.source_id, {
        type: 'face.scan.done',
        title: `Найдено лиц на фото: ${faces}`,
        body: `${where}${matched ? ` · распознано: ${matched}` : ''}${names ? ` (${names})` : ''}`,
      });
    } catch (e) {
      console.error('Face scan onDone error:', e.message);
    }
  }

  function rematchFacesBackground() {
    setImmediate(async () => {
      try {
        if ((await getSetting('face_id_enabled', 'false')) !== 'true') return;
        const out = await rematchFaces();
        if (out && !out.error && out.matched) {
          await pushNotification({
            type: 'face.recognized',
            title: `Пересчёт лиц: привязано ${out.matched}`,
            body: `Просмотрено лиц без привязки: ${out.scanned}, порог ${out.threshold}`,
            link: 'settings.html',
            target: { scanned: out.scanned, matched: out.matched, threshold: out.threshold },
          });
        }
      } catch (e) {
        console.error('Face background rematch failed:', e.message);
      }
    });
  }

  async function imagePixelSize(photoPath) {
    if (!sharp) return { w: 0, h: 0 };
    const key = photoPath ? storage.keyFromPath(photoPath) : null;
    if (!key) return { w: 0, h: 0 };
    try {
      const local = await storage.localize(key);
      if (!local) return { w: 0, h: 0 };
      const meta = await sharp(local).metadata();
      return { w: Number(meta.width) || 0, h: Number(meta.height) || 0 };
    } catch (e) {
      console.error('imagePixelSize failed:', e.message);
      return { w: 0, h: 0 };
    }
  }

  async function rescalePhotoFaces(client, sourceType, sourceId, newPath, newW, newH) {
    const table = facePhotoTable(sourceType);
    const q = (sql, params) => (client || pool).query(sql, params);
    const { rows: cur } = await q(
      `SELECT face_img_width, face_img_height FROM ${table} WHERE id = $1`,
      [sourceId]
    );
    const oldW = Number(cur[0] && cur[0].face_img_width) || 0;
    const oldH = Number(cur[0] && cur[0].face_img_height) || 0;
    if (!newW || !newH) return 'skip';
    if (!oldW || !oldH) {
      await q('DELETE FROM photo_faces WHERE source_type = $1 AND source_id = $2', [sourceType, sourceId]);
      await q(
        `UPDATE ${table} SET face_scanned_at = NULL, face_img_width = $2, face_img_height = $3 WHERE id = $1`,
        [sourceId, newW, newH]
      );
      return 'rescan';
    }
    if (oldW === newW && oldH === newH) {
      await q(
        `UPDATE ${table} SET face_img_width = $2, face_img_height = $3 WHERE id = $1`,
        [sourceId, newW, newH]
      );
      await q(
        'UPDATE photo_faces SET photo_path = $1, updated_at = now() WHERE source_type = $2 AND source_id = $3',
        [newPath, sourceType, sourceId]
      );
      return 'same';
    }
    const kx = newW / oldW;
    const ky = newH / oldH;
    const { rows: faces } = await q(
      'SELECT id, bbox FROM photo_faces WHERE source_type = $1 AND source_id = $2',
      [sourceType, sourceId]
    );
    for (const f of faces) {
      const b = f.bbox || {};
      const box = {
        x: Math.round((Number(b.x) || 0) * kx),
        y: Math.round((Number(b.y) || 0) * ky),
        w: Math.max(1, Math.round((Number(b.w) || 0) * kx)),
        h: Math.max(1, Math.round((Number(b.h) || 0) * ky)),
      };
      await q('UPDATE photo_faces SET bbox = $1, photo_path = $2, updated_at = now() WHERE id = $3', [JSON.stringify(box), newPath, f.id]);
    }
    await q(
      `UPDATE ${table} SET face_img_width = $2, face_img_height = $3 WHERE id = $1`,
      [sourceId, newW, newH]
    );
    return 'scaled';
  }

  return {
    ensureFaceTables,
    faceIdDetect,
    loadFaceRefs,
    photoFaceGroupId,
    rematchFaces,
    scanFacesForPhoto,
    runFaceScanJob,
    enqueueFaceScan,
    enqueueFaceScans,
    enqueueFaceScanBackground,
    notifyFaceScan,
    onFaceScanDone,
    rematchFacesBackground,
    imagePixelSize,
    rescalePhotoFaces,
  };
}

module.exports = {
  FACE_CANDIDATE_MIN,
  FACE_ID_TIMEOUT_MS,
  FACE_JOB_STATUSES,
  FACE_ACTIONS,
  FACE_SCAN_WAKE_CHANNEL,
  faceIdConfigured,
  faceIdUrl,
  faceIdHealth,
  cosineSimilarity,
  faceThreshold,
  matchFaceToStudent,
  facePhotoTable,
  safeId,
  createFaceScanService,
};
