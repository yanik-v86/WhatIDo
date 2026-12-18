(function () {
  const SYSTEM_KINDS = ['student', 'group', 'branch', 'module'];
  const FREE_KINDS = ['line', 'text', 'number', 'date', ...SYSTEM_KINDS];
  const PAIR_KINDS = ['matching'];
  const SYSTEM_LABELS = { student: 'ученика', group: 'группы', branch: 'филиала', module: 'темы модуля' };
  const params = new URLSearchParams(location.search);
  const quizId = parseInt(params.get('id'), 10);
  const state = {
    quiz: null,
    questions: [],
    quizAssets: [],
    attempt: null,
    selection: new Map(),
    texts: new Map(),
    pairs: new Map(),
    systemIds: new Map(),
    sugTimers: new Map(),
    timer: null,
    retryTimer: null,
    result: null,
    revealed: false,
    tab: params.get('tab') === 'stats' ? 'stats' : params.get('tab') === 'attempts' ? 'attempts' : 'take',
    statsFilters: { date_from: '', date_to: '', student_id: '', group_id: '', branch_id: '', module_id: '' },
    statsData: null,
    statsOpenQuestions: new Set(),
    statsExport: null,
    statsMatrixCols: null,
    _statsMatrixTouched: false,
    qIndex: 0,
    qHistory: [],
    visited: new Set([0]),
  };

  function at(s) {
    return esc(String(s == null ? '' : s)).replace(/"/g, '&quot;');
  }

  function fileUrl(asset) {
    const name = String(asset.path || '').split('/').pop();
    const play = asset.kind === 'audio' || asset.kind === 'video' ? '&play=1' : '';
    return API + '/api/quizzes/files/' + encodeURIComponent(name) + '?token=' + encodeURIComponent(token || '') + play;
  }

  function assetsHtml(list) {
    if (!Array.isArray(list) || !list.length) return '';
    const cards = list.map(a => {
      let inner;
      if (a.kind === 'image') {
        inner = `<img src="${at(thumbSrc(a.path))}" data-img="${at(API + a.path)}" alt="${at(a.original_name || '')}">`;
      } else if (a.kind === 'audio') {
        inner = `<audio controls preload="none" src="${at(fileUrl(a))}"></audio>`;
      } else if (a.kind === 'video') {
        inner = `<video controls preload="metadata" src="${at(fileUrl(a))}"></video>`;
      } else {
        inner = `<a href="${at(fileUrl(a))}" target="_blank" rel="noopener noreferrer"><i data-lucide="file"></i> ${esc(a.original_name || 'Файл')}</a>`;
      }
      return `<div class="qz-asset">${inner}${a.caption ? `<div class="qz-asset-cap">${esc(a.caption)}</div>` : ''}</div>`;
    });
    return `<div class="qz-assets">${cards.join('')}</div>`;
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function retryKey() {
    return 'whatido_quiz_retry_' + quizId;
  }

  function retryUntil() {
    const min = Number(state.quiz && state.quiz.retry_cooldown_min) || 0;
    if (min <= 0) return 0;
    let raw = null;
    try { raw = localStorage.getItem(retryKey()); } catch (e) { raw = null; }
    const at = parseInt(raw, 10);
    if (!Number.isFinite(at)) return 0;
    const until = at + min * 60000;
    if (Date.now() >= until) {
      try { localStorage.removeItem(retryKey()); } catch (e) { /* ignore */ }
      return 0;
    }
    return until;
  }

  function markRetry() {
    if (!(Number(state.quiz && state.quiz.retry_cooldown_min) > 0)) return;
    try { localStorage.setItem(retryKey(), String(Date.now())); } catch (e) { /* ignore */ }
  }

  function retryLeftText(until) {
    const left = Math.max(0, until - Date.now());
    const min = Math.floor(left / 60000);
    const sec = Math.floor((left % 60000) / 1000);
    return `Повторно пройти можно через ${min} мин ${sec} сек`;
  }

  function stopRetryTimer() {
    if (state.retryTimer) clearInterval(state.retryTimer);
    state.retryTimer = null;
  }

  function startRetryTimer(until) {
    stopRetryTimer();
    const tick = () => {
      const el = document.getElementById('qzRetryTimer');
      if (!el) { stopRetryTimer(); return; }
      if (Date.now() >= until) {
        stopRetryTimer();
        renderTab();
        return;
      }
      el.textContent = retryLeftText(until);
    };
    tick();
    state.retryTimer = setInterval(tick, 1000);
  }

  function kindLabel(kind) {
    if (kind === 'survey') return 'Опрос';
    if (kind === 'quiz') return 'Квиз';
    return 'Тест';
  }

  function renderMd(text) {
    if (typeof WhatIDoMD !== 'undefined' && WhatIDoMD && typeof WhatIDoMD.render === 'function') {
      return WhatIDoMD.render(String(text || ''));
    }
    return esc(text);
  }

  function renderMdInline(text) {
    if (typeof WhatIDoMD !== 'undefined' && WhatIDoMD && typeof WhatIDoMD.inline === 'function') {
      return WhatIDoMD.inline(String(text || ''));
    }
    return esc(text);
  }

  function renderHead() {
    const q = state.quiz;
    const parts = [
      `<div class="qz-head">`,
      q.cover_path
        ? `<img class="qz-head-cover" src="${at(thumbSrc(q.cover_path))}" data-img="${at(API + q.cover_path)}" alt="Обложка">`
        : '',
      `<div class="qz-head-main">`,
      `<div class="qz-title">${esc(q.title || 'Без названия')}</div>`,
      `<div class="qz-sub">`,
      `<span>${kindLabel(q.kind)}</span>`,
      `<span>Вопросов: ${state.questions.length}</span>`,
      q.author_name ? `<span>Автор: ${esc(q.author_name)}</span>` : '',
      q.max_attempts != null ? `<span>Попыток: ${q.max_attempts}</span>` : '',
      q.time_limit_min ? `<span>Время: ${q.time_limit_min} мин</span>` : '',
      q.retry_cooldown_min ? `<span>Повтор: через ${q.retry_cooldown_min} мин</span>` : '',
      q.kind === 'test' ? `<span>Порог: ${q.pass_percent}%</span>` : '',
      `</div>`,
      `<div class="qz-badges">`,
      `<span class="qz-badge${q.is_published ? ' on' : ''}">${q.is_published ? 'Опубликован' : 'Черновик'}</span>`,
      state.quiz.can_edit ? '<span class="qz-badge on">Редактирование доступно</span>' : '',
      `</div>`,
      q.description ? `<div class="qz-desc qz-q">${renderMd(q.description)}</div>` : '',
      `</div>`,
      `</div>`,
    ];
    if (state.quizAssets.length) {
      parts.push(`<div class="qz-panel"><div class="qz-hint" style="margin-bottom:6px">Материалы</div>${assetsHtml(state.quizAssets)}</div>`);
    }
    const head = document.getElementById('qzHead');
    head.innerHTML = parts.filter(Boolean).join('');
    renderIcons();
  }

  function renderTabs() {
    const wrap = document.getElementById('qzTabs');
    wrap.hidden = false;
    document.getElementById('qzStatsTab').hidden = !state.quiz.stats_available;
    wrap.querySelectorAll('.qz-tab').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.tab === state.tab);
    });
  }

  function takeIntroHtml() {
    const q = state.quiz;
    if (!q.can_take && state.quiz.attempts_left === 0) {
      return `<div class="qz-panel"><p class="qz-hint" style="margin:0 0 10px">Попытки закончились.</p>
        ${state.quiz.my_attempts.length ? `<a class="btn-primary ghost" href="#" data-act="open-attempt" data-attempt="${state.quiz.my_attempts[0].id}">Посмотреть последний результат</a>` : ''}</div>`;
    }
    if (!q.is_published) {
      return '<div class="qz-panel"><p class="qz-hint" style="margin:0">Тест не опубликован. Пройти его может только автор после публикации.</p></div>';
    }
    const until = retryUntil();
    if (until) {
      return `<div class="qz-panel">
        <p class="qz-hint" style="margin:0 0 6px">Вы уже прошли ${q.kind === 'survey' ? 'этот опрос' : 'этот тест'} в этом браузере.</p>
        <p class="qz-hint" id="qzRetryTimer" style="margin:0">${retryLeftText(until)}</p>
      </div>`;
    }
    return `<div class="qz-panel">
      <div class="qz-sub" style="margin:0 0 10px">
        ${q.kind === 'test' ? 'После отправки ответов будет показан результат.' : 'Ответы сохранятся без оценки.'}
        ${q.time_limit_min ? ` На прохождение отводится ${q.time_limit_min} мин.` : ''}
      </div>
      <button type="button" class="btn-primary" data-act="start">Начать</button>
    </div>`;
  }

  function isFree(kind) {
    return FREE_KINDS.includes(kind);
  }

  function isPair(kind) {
    return PAIR_KINDS.includes(kind);
  }

  function rowOrderFor(q, doShuffle) {
    const count = (q.pairs || []).length;
    const order = Array.from({ length: count }, (_, i) => i);
    return doShuffle && !q.no_shuffle ? shuffle(order) : order;
  }

  function pairAnswered(q) {
    const pairs = q.pairs || [];
    if (!pairs.length) return false;
    const picked = state.pairs.get(q.id) || new Map();
    for (let i = 0; i < pairs.length; i++) {
      if (picked.get(i) == null) return false;
    }
    return true;
  }

  function pairAnswerHtml(q) {
    const pairs = q.pairs || [];
    const opts = q.options || [];
    const order = Array.isArray(q.row_order) && q.row_order.length === pairs.length
      ? q.row_order
      : pairs.map((_, i) => i);
    const picked = state.pairs.get(q.id) || new Map();
    const rows = order.map(idx => {
      const pair = pairs[idx] || {};
      const selected = picked.get(idx);
      const optionsHtml = opts.map(o => `<option value="${o.id}"${Number(selected) === Number(o.id) ? ' selected' : ''}>${esc(o.text)}</option>`).join('');
      return `<div class="qz-pair-row">
        <div class="qz-pair-label">${esc(pair.text || '')}</div>
        <select class="settings-input qz-pair-select" data-q="${q.id}" data-row-index="${idx}">
          <option value="">—</option>
          ${optionsHtml}
        </select>
      </div>`;
    }).join('');
    return `<div class="qz-pairs">${rows}</div>`;
  }

  function pairRowsHtml(rows) {
    const body = rows.map(row => {
      const mark = row.is_correct === null || row.is_correct === undefined
        ? ''
        : row.is_correct
          ? '<span class="qz-check ok">верно</span>'
          : '<span class="qz-check bad">неверно</span>';
      const correct = row.is_correct === false && row.correct_text
        ? `<div class="qz-hint">Верно: ${esc(row.correct_text)}</div>`
        : '';
      const picked = row.option_id == null
        ? '<span class="qz-hint">Без ответа</span>'
        : esc(row.option_text || '—');
      return `<tr>
        <td>${esc(row.text || '')}</td>
        <td>${picked}${correct}</td>
        <td>${mark}</td>
      </tr>`;
    }).join('');
    return `<table class="qz-table qz-pairs-table"><tbody>${body}</tbody></table>`;
  }

  function isQuizMode() {
    return !!(state.quiz && state.quiz.kind === 'quiz');
  }

  function isSystemKind(kind) {
    return SYSTEM_KINDS.includes(kind);
  }

  function systemAnswerHtml(q) {
    const value = state.texts.get(q.id) || '';
    const picked = state.systemIds.get(q.id) || '';
    const label = SYSTEM_LABELS[q.kind] || 'названия';
    return `<div class="qz-suggest-wrap">
      <input type="text" class="settings-input qz-answer" data-qtext="${q.id}" data-qsys="${q.kind}" placeholder="Начните вводить название ${label}" autocomplete="off" maxlength="200" value="${esc(value)}">
      <input type="hidden" data-qsysid="${q.id}" value="${picked}">
      <div class="qz-suggest" data-sug="${q.id}" hidden></div>
    </div>`;
  }

  function freeAnswerHtml(q) {
    if (isSystemKind(q.kind)) return systemAnswerHtml(q);
    const value = state.texts.get(q.id) || '';
    const hint = q.required !== false && q.min_length > 0
      ? `<div class="qz-hint" style="margin-top:4px">Минимум ${q.min_length} символов</div>`
      : '';
    if (q.kind === 'text') {
      return `<textarea class="settings-input qz-answer" rows="3" data-qtext="${q.id}" placeholder="Ваш ответ" maxlength="2000">${esc(value)}</textarea>${hint}`;
    }
    if (q.kind === 'number') {
      return `<input type="number" step="any" class="settings-input qz-answer" data-qtext="${q.id}" placeholder="Число" value="${esc(value)}">`;
    }
    if (q.kind === 'date') {
      return `<input type="date" class="settings-input qz-answer" data-qtext="${q.id}" value="${esc(value)}">`;
    }
    return `<input type="text" class="settings-input qz-answer" data-qtext="${q.id}" placeholder="Ваш ответ" maxlength="2000" value="${esc(value)}">${hint}`;
  }

  async function systemLookup(qid, kind, term) {
    const box = document.querySelector('[data-sug="' + qid + '"]');
    if (!box) return;
    const text = String(term || '').trim();
    if (!text) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    try {
      const res = await fetch(API + '/api/quizzes/system-options?field=' + encodeURIComponent(kind) + '&q=' + encodeURIComponent(text), { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        box.hidden = true;
        return;
      }
      const items = Array.isArray(data.items) ? data.items : [];
      box.innerHTML = items.length
        ? items.map(it => `<button type="button" class="qz-sug-item" data-sug-q="${qid}" data-sug-id="${it.id}" data-sug-name="${at(it.name)}"><span>${esc(it.name)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</button>`).join('')
        : '<div class="qz-sug-empty">Ничего не найдено</div>';
      box.hidden = false;
    } catch (e) {
      box.hidden = true;
    }
  }

  function questionTakeHtml(q, index) {
    const opts = q.options || [];
    const chosen = state.selection.get(q.id) || new Set();
    let body;
    if (isFree(q.kind)) {
      body = freeAnswerHtml(q);
    } else if (isPair(q.kind)) {
      body = pairAnswerHtml(q);
    } else if (q.kind === 'select') {
      body = `<select class="settings-input qz-answer" data-q="${q.id}">
        <option value="">— выберите —</option>
        ${opts.map(o => `<option value="${o.id}"${chosen.has(Number(o.id)) ? ' selected' : ''}>${esc(o.text)}</option>`).join('')}
      </select>${opts.map(o => o.description ? `<div class="qz-opt-desc" style="margin-top:6px">${esc(o.text)} — ${renderMdInline(o.description)}</div>` : '').join('')}`;
    } else {
      const items = opts.map(o => {
        const checked = chosen.has(Number(o.id)) ? ' checked' : '';
        const input = q.kind === 'multiple'
          ? `<input type="checkbox" data-q="${q.id}" data-opt="${o.id}"${checked}>`
          : `<input type="radio" name="q${q.id}" data-q="${q.id}" data-opt="${o.id}"${checked}>`;
        return `<label class="qz-opt">${input}<span class="qz-opt-text">${esc(o.text)}${o.description ? `<div class="qz-opt-desc">${renderMdInline(o.description)}</div>` : ''}${assetsHtml(o.assets)}</span></label>`;
      }).join('');
      body = `<div class="qz-opts${q.options_inline ? ' inline' : ''}">${items}</div>`;
    }
    return `<section class="qz-q">
      <div class="qz-q-head"><span class="qz-q-num">${index + 1}</span>
        <span class="qz-q-text">${esc(q.text)}</span>
      </div>
      ${q.description ? `<div class="qz-q-desc">${renderMd(q.description)}</div>` : ''}
      ${assetsHtml(q.assets)}
      <div style="margin-top:8px">${body}</div>
    </section>`;
  }

  function currentQuestionIndex() {
    const max = Math.max(0, state.questions.length - 1);
    return Math.min(Math.max(0, Number(state.qIndex) || 0), max);
  }

  function questionAnswered(q) {
    if (!q) return false;
    if (isFree(q.kind)) return !!String(state.texts.get(q.id) || '').trim();
    if (isPair(q.kind)) return pairAnswered(q);
    return !!(state.selection.get(q.id) || new Set()).size;
  }

  function findQuestionIndexById(id) {
    const n = Number(id);
    if (!Number.isInteger(n)) return -1;
    return state.questions.findIndex(q => Number(q.id) === n);
  }

  function nextQuestionIndex(fromIndex) {
    const q = state.questions[fromIndex];
    if (!q) return -1;
    // branching: if single/select and selected option has next_question_id
    if (q.kind === 'single' || q.kind === 'select') {
      const sel = [...(state.selection.get(q.id) || new Set())][0];
      if (sel != null) {
        const opt = (q.options || []).find(o => Number(o.id) === Number(sel));
        if (opt && opt.next_question_id != null) {
          const target = Number(opt.next_question_id);
          if (target === 0) return -2; // finish
          const idx = findQuestionIndexById(target);
          if (idx >= 0) return idx;
        }
      }
    }
    if (q.kind === 'multiple') {
      // no deterministic branch for multiple; use default next
    }
    const next = fromIndex + 1;
    return next < state.questions.length ? next : -2;
  }

  function renderTake() {
    const body = document.getElementById('qzBody');
    if (!state.attempt) {
      body.innerHTML = takeIntroHtml();
      renderIcons();
      const until = retryUntil();
      if (until) startRetryTimer(until);
      else stopRetryTimer();
      return;
    }
    stopRetryTimer();
    const deadline = state.quiz.time_limit_min > 0
      ? new Date(state.attempt.started_at).getTime() + state.quiz.time_limit_min * 60000
      : 0;

    if (isQuizMode()) {
      const idx = currentQuestionIndex();
      const q = state.questions[idx];
      const total = state.questions.length;
      const answeredCount = state.questions.filter(questionAnswered).length;
      const list = q ? questionTakeHtml(q, idx) : '<div class="qz-empty">Вопросов нет</div>';
      const canBack = state.qHistory.length > 0;
      const isEnd = nextQuestionIndex(idx) === -2;
      body.innerHTML = `<div class="qz-actions" style="margin-bottom:12px">
          <span class="qz-timer" id="qzTimer"${deadline ? '' : ' hidden'}>—</span>
          <span class="qz-hint" style="margin:0">Вопрос <b>${Math.min(idx + 1, total)}</b> из ${total} · Отвечено: <b id="qzProgress">${answeredCount}</b></span>
          <span style="flex:1"></span>
          <button type="button" class="btn-link" data-act="restart">Начать заново</button>
        </div>
        <div id="qzQuestions">${list}</div>
        <div class="qz-actions">
          <button type="button" class="btn-secondary" data-act="prev-q"${canBack ? '' : ' disabled'}>Назад</button>
          <span style="flex:1"></span>
          ${isEnd ? '' : '<button type="button" class="btn-secondary" data-act="next-q">Вперёд</button>'}
          <button type="button" class="btn-primary" data-act="finish">Завершить</button>
        </div>`;
      renderIcons();
      startTimer(deadline);
      return;
    }

    const list = state.questions.map(questionTakeHtml).join('');
    body.innerHTML = `<div class="qz-actions" style="margin-bottom:12px">
        <span class="qz-timer" id="qzTimer"${deadline ? '' : ' hidden'}>—</span>
        <span class="qz-hint" style="margin:0">Отвечено: <b id="qzProgress">0</b> из ${state.questions.length}</span>
        <span style="flex:1"></span>
        <button type="button" class="btn-link" data-act="restart">Начать заново</button>
        <button type="button" class="btn-primary" data-act="submit">Отправить ответы</button>
      </div>
      <div id="qzQuestions">${list}</div>
      <div class="qz-actions"><button type="button" class="btn-primary" data-act="submit">Отправить ответы</button></div>`;
    renderIcons();
    updateProgress();
    startTimer(deadline);
  }

  function updateProgress() {
    const el = document.getElementById('qzProgress');
    if (!el) return;
    let done = 0;
    for (const q of state.questions) {
      if (isFree(q.kind)) {
        if (String(state.texts.get(q.id) || '').trim()) done++;
      } else if (isPair(q.kind)) {
        if (pairAnswered(q)) done++;
      } else if ((state.selection.get(q.id) || new Set()).size) {
        done++;
      }
    }
    el.textContent = String(done);
  }

  function startTimer(deadline) {
    stopTimer();
    const el = document.getElementById('qzTimer');
    if (!el || !deadline) return;
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      const min = Math.floor(left / 60000);
      const sec = Math.floor((left % 60000) / 1000);
      el.textContent = `Осталось: ${min}:${String(sec).padStart(2, '0')}`;
      el.classList.toggle('low', left < 60000);
      if (left <= 0) {
        stopTimer();
        submit(true);
      }
    };
    tick();
    state.timer = setInterval(tick, 1000);
  }

  function stopTimer() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
  }

  function gradeBlock(grade) {
    if (!grade) return '';
    const img = grade.image_path
      ? `<img src="${at(thumbSrc(grade.image_path))}" alt="" style="width:52px;height:52px;object-fit:cover;border-radius:10px">`
      : '';
    return `<div style="margin-top:10px;display:flex;align-items:center;gap:10px">
      ${img}
      <div><div style="font-size:.76rem;color:var(--muted);text-transform:uppercase;letter-spacing:.04em">Оценка</div>
        <div style="font-weight:700;font-size:1.05rem">${esc(grade.label || '')}</div></div>
    </div>`;
  }

  function renderResult() {
    const body = document.getElementById('qzBody');
    const attempt = state.attempt;
    if (!attempt) return;
    const pct = Number(attempt.percent || 0);
    const grade = state.result && state.result.grade ? state.result.grade : null;
    const head = `<div class="qz-panel">
      <div class="qz-sub">${kindLabel(state.quiz.kind)} · ${fmtDateTime(attempt.finished_at || attempt.started_at)}</div>
      ${state.quiz.kind === 'test'
        ? `<div class="qz-score">${Number(attempt.score || 0).toFixed(2)} <small>из ${Number(attempt.max_score || 0).toFixed(2)} · ${pct.toFixed(1)}%</small></div>
           <div class="qz-bar ${attempt.passed ? 'ok' : ''}" style="margin-top:10px"><span style="width:${Math.max(0, Math.min(100, pct))}%"></span></div>
           <div class="qz-badges"><span class="qz-badge ${attempt.passed ? 'on' : 'warn'}">${attempt.passed ? 'Сдано' : 'Не сдано'}</span></div>
           ${gradeBlock(grade)}`
        : '<div class="qz-hint" style="margin-top:6px">Ответы сохранены. Опрос не оценивается.</div>'}
    </div>`;
    let details = '';
    if (state.result && Array.isArray(state.result.questions) && state.result.questions.length) {
      details = state.result.questions.map((r, i) => {
        const mark = r.is_correct === null ? '' : r.is_correct
          ? '<span class="qz-check ok">верно</span>'
          : '<span class="qz-check bad">неверно</span>';
        const local = state.questions.find(q => Number(q.id) === Number(r.question_id));
        const hasRows = Array.isArray(r.rows) && r.rows.length;
        const picked = hasRows ? [] : (r.option_ids || [])
          .map(id => (local && local.options || []).find(o => Number(o.id) === Number(id)))
          .filter(Boolean)
          .map(o => o.text);
        const pickedHtml = picked.length ? `<div class="qz-hint">Ответ: ${esc(picked.join(', '))}</div>` : '';
        const rowsHtml = hasRows ? pairRowsHtml(r.rows) : '';
        return `<section class="qz-q">
          <div class="qz-q-head"><span class="qz-q-num">${i + 1}</span><span class="qz-q-text">${esc(r.text || '')}</span>
            <span style="flex:1"></span>${mark}
            ${state.quiz.kind === 'test' && r.max_score ? `<span class="qz-hint">${Number(r.score).toFixed(2)} / ${Number(r.max_score).toFixed(2)}</span>` : ''}
          </div>
          ${pickedHtml}
          ${rowsHtml}
          ${r.text_answer ? `<div class="qz-hint">Ответ: ${esc(r.text_answer)}</div>` : ''}
        </section>`;
      }).join('');
    } else if (state.quiz.kind === 'test') {
      details = '<div class="qz-panel"><p class="qz-hint" style="margin:0">Автор теста скрыл разбор ответов.</p></div>';
    }
    body.innerHTML = head + details;
    renderIcons();
  }

  function renderAttemptDetail() {
    const body = document.getElementById('qzBody');
    const data = state.attemptDetail;
    if (!data) return;
    const a = data.attempt;
    const pct = Number(a.percent || 0);
    const head = `<div class="qz-panel">
      <div class="qz-sub">${esc(a.user_name || '')} · ${fmtDateTime(a.finished_at || a.started_at)}</div>
      ${state.quiz.kind === 'test'
        ? `<div class="qz-score">${Number(a.score).toFixed(2)} <small>из ${Number(a.max_score).toFixed(2)} · ${pct.toFixed(1)}%</small></div>
           <div class="qz-bar ${a.passed ? 'ok' : ''}" style="margin-top:10px"><span style="width:${Math.max(0, Math.min(100, pct))}%"></span></div>
           ${gradeBlock(data.grade)}`
        : '<div class="qz-hint" style="margin-top:6px">Опрос не оценивается.</div>'}
    </div>`;
    const rows = (data.answers || []).map((row, i) => {
      const q = row.question;
      const hasRows = Array.isArray(row.rows) && row.rows.length;
      const selected = new Set((row.option_ids || []).map(Number));
      const opts = !hasRows && q && q.options
        ? q.options.map(o => {
          const okClass = data.revealed ? (o.is_correct ? ' ok' : selected.has(Number(o.id)) ? ' bad' : '') : (selected.has(Number(o.id)) ? ' ok' : '');
          const tag = data.revealed && o.is_correct ? ' ✓' : '';
          return `<div class="qz-opt${okClass}"><span class="qz-opt-text">${esc(o.text)}${tag}</span>${data.revealed && o.weight ? `<span class="qz-opt-weight">балл ${o.weight}</span>` : ''}</div>`;
        }).join('')
        : '';
      const rowsHtml = hasRows ? pairRowsHtml(row.rows) : '';
      return `<section class="qz-q">
        <div class="qz-q-head"><span class="qz-q-num">${i + 1}</span><span class="qz-q-text">${esc(row.question_text || '')}</span>
          <span style="flex:1"></span>
          ${data.revealed && row.is_correct !== null ? `<span class="qz-check ${row.is_correct ? 'ok' : 'bad'}">${row.is_correct ? 'верно' : 'неверно'}</span>` : ''}
          ${data.revealed && state.quiz.kind === 'test' ? `<span class="qz-hint">${Number(row.score).toFixed(2)} / ${Number(row.max_score).toFixed(2)}</span>` : ''}
        </div>
        ${row.text_answer ? `<div class="qz-hint">Ответ: ${esc(row.text_answer)}</div>` : ''}
        ${opts}
        ${rowsHtml}
      </section>`;
    }).join('');
    body.innerHTML = head + (rows || '<div class="qz-panel"><p class="qz-hint" style="margin:0">Ответов нет.</p></div>')
      + '<div class="qz-actions"><button type="button" class="btn-primary ghost" data-act="tab" data-tab="attempts">К списку попыток</button></div>';
    renderIcons();
  }

  async function renderAttempts() {
    const body = document.getElementById('qzBody');
    body.innerHTML = '<div class="qz-panel"><p class="qz-hint" style="margin:0">Загрузка...</p></div>';
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId + '/attempts?limit=200', { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить попытки');
      const items = data.items || [];
      if (!items.length) {
        body.innerHTML = '<div class="qz-empty">Попыток пока нет</div>';
        return;
      }
      const rows = items.map(a => `<tr>
        <td>${esc(a.user_name || '—')}</td>
        <td>${fmtDateTime(a.finished_at || a.started_at)}</td>
        ${state.quiz.kind === 'test' ? `<td>${Number(a.score).toFixed(2)} / ${Number(a.max_score).toFixed(2)}</td>
        <td>${Number(a.percent).toFixed(1)}%</td>
        <td>${a.passed ? '<span class="qz-check ok">сдано</span>' : '<span class="qz-check bad">не сдано</span>'}</td>` : '<td>—</td>'}
        <td><button type="button" class="btn-link" data-act="open-attempt" data-attempt="${a.id}">Открыть</button></td>
      </tr>`).join('');
      body.innerHTML = `<div class="qz-panel"><table class="qz-table">
        <thead><tr><th>Пользователь</th><th>Дата</th>${state.quiz.kind === 'test' ? '<th>Баллы</th><th>Процент</th><th>Итог</th>' : '<th>Оценка</th>'}<th></th></tr></thead>
        <tbody>${rows}</tbody></table>
        <div class="qz-hint" style="margin-top:8px">Всего попыток: ${data.total}</div></div>`;
    } catch (e) {
      body.innerHTML = `<div class="qz-error">${esc(e.message)}</div>`;
    }
  }

  function statsFilterSelect(key, label, items) {
    if (!Array.isArray(items) || !items.length) return '';
    const cur = String(state.statsFilters[key] || '');
    const opts = ['<option value="">Все</option>'].concat(items.map(x => {
      const id = String(x.id);
      return `<option value="${at(id)}"${id === cur ? ' selected' : ''}>${esc(x.name || ('#' + x.id))}</option>`;
    })).join('');
    return `<label class="qz-filter"><span>${label}</span><select data-stat-filter="${key}">${opts}</select></label>`;
  }

  function statsResetFilters() {
    Object.keys(state.statsFilters).forEach(k => { state.statsFilters[k] = ''; });
    loadStats();
  }

  function statsBlock(title, rows, nameLabel) {
    if (!rows.length) return '';
    const isTest = state.quiz.kind === 'test';
    const shown = rows.slice(0, 300);
    const trs = shown.map(r => `<tr>
      <td>${esc(r.name || '—')}</td>
      <td>${r.attempts}</td>
      ${isTest ? `<td>${Number(r.avg_percent || 0).toFixed(1)}%</td><td>${Number(r.passed || 0)}</td>` : ''}
    </tr>`).join('');
    return `<div class="qz-panel">
      <div class="qz-q-head"><span class="qz-q-text">${title}</span><span style="flex:1"></span><span class="qz-hint">${rows.length}</span></div>
      <table class="qz-table"><thead><tr><th>${nameLabel}</th><th>Попыток</th>${isTest ? '<th>Средний %</th><th>Сдали</th>' : ''}</tr></thead>
      <tbody>${trs}</tbody></table>
      ${rows.length > 300 ? `<div class="qz-hint" style="margin-top:8px">Показаны первые 300 из ${rows.length}</div>` : ''}
    </div>`;
  }

  function statsQuestionKind(kind) {
    return kind === 'single' || kind === 'multiple' || kind === 'select' || isPair(kind);
  }

  function statsIdentityQuestionIds(data) {
    const qs = (data && data.questions) || [];
    const ids = [];
    for (const q of qs) {
      if (q.kind === 'line' || q.kind === 'text') ids.push(Number(q.id));
    }
    return ids;
  }

  function statsRespondentLabel(resp, data, identityIds) {
    if (resp && resp.student_name) return resp.student_name;
    if (resp && resp.user_name) return resp.user_name;
    if (resp && resp.guest_name) return resp.guest_name;
    if (resp && resp.group_name) return resp.group_name;
    const answers = (resp && resp.answers) || {};
    for (const qid of identityIds || []) {
      const a = answers[String(qid)] || answers[qid];
      const t = a && String(a.text || '').trim();
      if (t) return t;
    }
    if (resp && resp.anonymous) return `Аноним #${resp.n || resp.attempt_id || ''}`;
    return `Участник #${(resp && (resp.n || resp.attempt_id)) || ''}`;
  }

  function statsAnswerText(q, resp) {
    const a = ((resp && resp.answers) || {})[String(q.id)] || ((resp && resp.answers) || {})[q.id] || {};
    if (statsQuestionKind(q.kind)) {
      const ids = new Set((a.option_ids || []).map(Number));
      const labels = (q.options || []).filter(o => ids.has(Number(o.id))).map(o => o.text || '');
      if (labels.length) return labels.join(', ');
      const t = String(a.text || '').trim();
      return t || '—';
    }
    const t = String(a.text || '').trim();
    return t || '—';
  }

  function statsQuestionResponsesTable(q, data) {
    const responses = (data && data.responses) || [];
    const identityIds = statsIdentityQuestionIds(data);
    const rows = responses.map(resp => {
      const name = statsRespondentLabel(resp, data, identityIds);
      const answer = statsAnswerText(q, resp);
      return `<tr><td>${esc(name)}</td><td>${esc(answer)}</td></tr>`;
    }).join('');
    const empty = '<tr><td colspan="2" class="qz-hint">Нет попыток</td></tr>';
    return `<div class="qz-resp-wrap" data-resp-wrap="${q.id}">
      <div class="qz-hint" style="margin:8px 0 6px">Ответы по участникам (${responses.length})</div>
      <table class="qz-table qz-resp-table">
        <thead><tr><th>Участник</th><th>Ответ</th></tr></thead>
        <tbody>${rows || empty}</tbody>
      </table>
    </div>`;
  }

  function statsMatrixSelected(data) {
    const qs = (data && data.questions) || [];
    const ids = qs.map(q => Number(q.id));
    const valid = new Set(ids);
    let cur = state.statsMatrixCols;
    if (!(cur instanceof Set)) cur = new Set(ids);
    const next = new Set([...cur].filter(id => valid.has(id)));
    if (!next.size && !(cur instanceof Set && cur.size === 0 && state._statsMatrixTouched)) ids.forEach(id => next.add(id));
    state.statsMatrixCols = next;
    return next;
  }

  function statsMatrixTable(data) {
    const questions = (data && data.questions) || [];
    const responses = (data && data.responses) || [];
    if (!questions.length) return '';
    const selected = statsMatrixSelected(data);
    const identityIds = statsIdentityQuestionIds(data);
    const toggles = questions.map((q, i) => {
      const id = Number(q.id);
      const on = selected.has(id);
      return `<label class="qz-mx-item" title="${at(q.text || '')}"><input type="checkbox" data-matrix-col="${id}"${on ? ' checked' : ''}><span>${i + 1}. ${esc(q.text || '')}</span></label>`;
    }).join('');
    const shown = questions.filter(q => selected.has(Number(q.id)));
    const head = `<tr><th>Участник</th>${shown.map((q) => `<th title="${at(q.text || '')}"><span class="qz-mx-th">${esc(q.text || '')}</span></th>`).join('')}</tr>`;
    const rows = responses.map(resp => {
      const name = statsRespondentLabel(resp, data, identityIds);
      const cells = shown.map(q => `<td>${esc(statsAnswerText(q, resp))}</td>`).join('');
      return `<tr><td class="qz-mx-name">${esc(name)}</td>${cells}</tr>`;
    }).join('');
    const empty = `<tr><td colspan="${shown.length + 1}" class="qz-hint">Нет попыток</td></tr>`;
    return `<div class="qz-panel qz-matrix-panel">
      <div class="qz-q-head" style="margin-bottom:8px">
        <span class="qz-q-text">Ответы участников</span>
        <span style="flex:1"></span>
        <button type="button" class="btn-link" data-act="matrix-all">Все столбцы</button>
        <button type="button" class="btn-link" data-act="matrix-none">Снять все</button>
      </div>
      <div class="qz-hint" style="margin-bottom:8px">Отметьте вопросы, которые нужны в таблице. Строки — участники, столбцы — ответы на выбранные вопросы.</div>
      <div class="qz-matrix-cols">${toggles}</div>
      <div class="qz-matrix-wrap">
        <table class="qz-table qz-matrix-table">
          <thead>${head}</thead>
          <tbody>${rows || empty}</tbody>
        </table>
      </div>
    </div>`;
  }

  function statsDefaultExport() {
    const data = state.statsData;
    const qids = ((data && data.questions) || []).map(q => Number(q.id));
    const aids = ((data && data.responses) || []).map(r => Number(r.attempt_id));
    return {
      questionIds: new Set(qids),
      attemptIds: new Set(aids),
      cols: { participant: true, question: true, answer: true },
      format: 'csv',
    };
  }

  function ensureStatsExport(data) {
    const qids = ((data && data.questions) || []).map(q => Number(q.id));
    const aids = ((data && data.responses) || []).map(r => Number(r.attempt_id));
    if (!state.statsExport) state.statsExport = statsDefaultExport();
    const cur = state.statsExport;
    const validQ = new Set(qids);
    const nextQ = new Set([...cur.questionIds].filter(id => validQ.has(id)));
    if (!nextQ.size) qids.forEach(id => nextQ.add(id));
    cur.questionIds = nextQ;
    const validA = new Set(aids);
    const nextA = new Set([...(cur.attemptIds || [])].filter(id => validA.has(id)));
    if (!nextA.size) aids.forEach(id => nextA.add(id));
    cur.attemptIds = nextA;
    if (!cur.format) cur.format = 'csv';
    if (!cur.cols) cur.cols = { participant: true, question: true, answer: true };
    return cur;
  }

  function openStatsExport() {
    const data = state.statsData;
    if (!data) { showToast('Сначала загрузите статистику', true); return; }
    const ex = ensureStatsExport(data);
    const identityIds = statsIdentityQuestionIds(data);
    const qRows = (data.questions || []).map((q, i) => {
      const checked = ex.questionIds.has(Number(q.id)) ? ' checked' : '';
      return `<label class="qz-export-item"><input type="checkbox" data-export-q="${q.id}"${checked}><span>${i + 1}. ${esc(q.text || '')}</span></label>`;
    }).join('');
    const pRows = (data.responses || []).map(resp => {
      const checked = ex.attemptIds.has(Number(resp.attempt_id)) ? ' checked' : '';
      const name = statsRespondentLabel(resp, data, identityIds);
      return `<label class="qz-export-item"><input type="checkbox" data-export-a="${resp.attempt_id}"${checked}><span>${esc(name)}</span></label>`;
    }).join('');
    const modal = document.getElementById('qzExportModal');
    if (!modal) return;
    modal.innerHTML = `<div class="edit-modal qz-export-modal" onclick="event.stopPropagation()">
      <h2 style="margin:0">Экспорт статистики</h2>
      <div class="qz-export-grid">
        <div class="qz-export-col">
          <div class="qz-export-title">Столбцы</div>
          <label class="qz-export-item"><input type="checkbox" data-export-col="participant"${ex.cols.participant ? ' checked' : ''}><span>Участник</span></label>
          <label class="qz-export-item"><input type="checkbox" data-export-col="question"${ex.cols.question ? ' checked' : ''}><span>Вопрос</span></label>
          <label class="qz-export-item"><input type="checkbox" data-export-col="answer"${ex.cols.answer ? ' checked' : ''}><span>Ответ</span></label>
          <div class="qz-export-title" style="margin-top:12px">Формат</div>
          <label class="qz-export-item"><input type="radio" name="qzExportFmt" value="csv"${ex.format !== 'html' ? ' checked' : ''}><span>CSV (Excel)</span></label>
          <label class="qz-export-item"><input type="radio" name="qzExportFmt" value="html"${ex.format === 'html' ? ' checked' : ''}><span>HTML (таблица)</span></label>
          <div class="qz-hint" style="margin-top:12px">Экспортируются данные из текущей статистики${Object.values(state.statsFilters || {}).some(v => v) ? ' (с учётом фильтров)' : ''}.</div>
        </div>
        <div class="qz-export-col">
          <div class="qz-export-title-row"><span class="qz-export-title">Строки: вопросы</span>
            <span><button type="button" class="btn-link" data-act="export-q-all">Все</button> · <button type="button" class="btn-link" data-act="export-q-none">Ни одного</button></span>
          </div>
          <div class="qz-export-qs" style="max-height:24dvh">${qRows || '<div class="qz-hint">Вопросов нет</div>'}</div>
          <div class="qz-export-title-row" style="margin-top:12px"><span class="qz-export-title">Строки: участники</span>
            <span><button type="button" class="btn-link" data-act="export-a-all">Все</button> · <button type="button" class="btn-link" data-act="export-a-none">Ни одного</button></span>
          </div>
          <div class="qz-export-qs" style="max-height:24dvh">${pRows || '<div class="qz-hint">Участников нет</div>'}</div>
        </div>
      </div>
      <div class="qz-actions" style="justify-content:flex-end;margin-top:14px">
        <button type="button" class="btn-primary ghost" data-act="export-cancel">Отмена</button>
        <button type="button" class="btn-primary" data-act="export-run">Скачать</button>
      </div>
    </div>`;
    modal.classList.add('open');
  }

  function closeStatsExport() {
    const modal = document.getElementById('qzExportModal');
    if (modal) modal.classList.remove('open');
  }

  function readStatsExportForm() {
    const modal = document.getElementById('qzExportModal');
    if (!modal) return null;
    const qids = new Set([...modal.querySelectorAll('[data-export-q]')].filter(i => i.checked).map(i => Number(i.dataset.exportQ)));
    const aids = new Set([...modal.querySelectorAll('[data-export-a]')].filter(i => i.checked).map(i => Number(i.dataset.exportA)));
    const cols = {
      participant: !!modal.querySelector('[data-export-col="participant"]')?.checked,
      question: !!modal.querySelector('[data-export-col="question"]')?.checked,
      answer: !!modal.querySelector('[data-export-col="answer"]')?.checked,
    };
    const format = modal.querySelector('input[name="qzExportFmt"]:checked')?.value || 'csv';
    return { questionIds: qids, attemptIds: aids, cols, format };
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  function csvCell(v) {
    return `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  }

  function runStatsExport() {
    const data = state.statsData;
    if (!data) { showToast('Нет данных для экспорта', true); return; }
    const ex = readStatsExportForm();
    if (!ex) return;
    if (!ex.cols.participant && !ex.cols.question && !ex.cols.answer) { showToast('Выберите хотя бы один столбец', true); return; }
    const questions = (data.questions || []).filter(q => ex.questionIds.has(Number(q.id)));
    if (!questions.length) { showToast('Выберите хотя бы один вопрос', true); return; }
    const responses = (data.responses || []).filter(r => ex.attemptIds.has(Number(r.attempt_id)));
    if (!responses.length) { showToast('Выберите хотя бы одного участника', true); return; }
    state.statsExport = ex;
    const identityIds = statsIdentityQuestionIds(data);
    const header = [];
    if (ex.cols.participant) header.push('Участник');
    if (ex.cols.question) header.push('Вопрос');
    if (ex.cols.answer) header.push('Ответ');
    const rows = [];
    for (const resp of responses) {
      const participant = statsRespondentLabel(resp, data, identityIds);
      for (const q of questions) {
        const row = [];
        if (ex.cols.participant) row.push(participant);
        if (ex.cols.question) row.push(q.text || '');
        if (ex.cols.answer) row.push(statsAnswerText(q, resp));
        rows.push(row);
      }
    }
    if (!rows.length) { showToast('Нет данных для экспорта', true); return; }
    const stamp = fmtDateOnlyIso(todayIso()) || todayIso();
    const base = `quiz_${quizId}_stats_${stamp}`;
    if (ex.format === 'html') {
      const thead = `<tr>${header.map(h => `<th>${esc(h)}</th>`).join('')}</tr>`;
      const tbody = rows.map(r => `<tr>${r.map(c => `<td>${esc(String(c))}</td>`).join('')}</tr>`).join('');
      const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="UTF-8"><title>${esc(state.quiz?.title || 'Статистика')}</title>
<style>body{font-family:Arial,sans-serif;padding:20px;color:#111}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:8px 10px;text-align:left;vertical-align:top}th{background:#f3f4f6}</style></head>
<body><h2>${esc(state.quiz?.title || 'Статистика теста')}</h2><table><thead>${thead}</thead><tbody>${tbody}</tbody></table></body></html>`;
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), base + '.html');
    } else {
      const csv = [header, ...rows].map(r => r.map(csvCell).join(';')).join('\n');
      downloadBlob(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }), base + '.csv');
    }
    closeStatsExport();
    showToast('Файл выгружен');
  }

  async function loadStats() {
    const body = document.getElementById('qzBody');
    body.innerHTML = '<div class="qz-panel"><p class="qz-hint" style="margin:0">Загрузка...</p></div>';
    try {
      const f = state.statsFilters;
      const qs = new URLSearchParams();
      ['date_from', 'date_to', 'student_id', 'group_id', 'branch_id', 'module_id'].forEach(k => {
        if (f[k]) qs.set(k, f[k]);
      });
      const res = await fetch(API + '/api/quizzes/' + quizId + '/stats' + (qs.toString() ? '?' + qs.toString() : ''), { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить статистику');
      state.statsData = data;
      renderStats();
    } catch (e) {
      body.innerHTML = `<div class="qz-error">${esc(e.message)}</div>`;
    }
  }

  function renderStats() {
    const data = state.statsData;
    if (!data) { loadStats(); return; }
    const body = document.getElementById('qzBody');
    const f = state.statsFilters;
    const t = data.totals || {};
    const isTest = state.quiz.kind === 'test';
    const totalAttempts = Number(t.attempts || 0);
    const allAttempts = Number(data.all_attempts || 0);
    const filtered = Object.keys(f).some(k => f[k]);
    const stats = [
      `<span>Попыток: <b>${totalAttempts}</b>${filtered ? ` из <b>${allAttempts}</b>` : ''}</span>`,
      `<span>Участников: <b>${Number(t.users || 0)}</b></span>`,
    ];
    if (Number(t.anonymous || 0) > 0) stats.push(`<span>Анонимных: <b>${Number(t.anonymous)}</b></span>`);
    if (isTest) {
      stats.push(`<span>Средний результат: <b>${Number(t.avg_percent || 0).toFixed(1)}%</b></span>`);
      stats.push(`<span>Сдали: <b>${Number(t.passed || 0)}</b> (${Number(t.pass_rate || 0).toFixed(1)}%)</span>`);
    }
    const available = data.available || {};
    const filtersHtml = `<div class="qz-panel">
      <div class="qz-filter-row">
        <label class="qz-filter"><span>С даты</span><input type="date" data-stat-filter="date_from" value="${at(f.date_from)}"></label>
        <label class="qz-filter"><span>По дату</span><input type="date" data-stat-filter="date_to" value="${at(f.date_to)}"></label>
        ${statsFilterSelect('group_id', 'Группа', available.groups)}
        ${statsFilterSelect('student_id', 'Ученик', available.students)}
        ${statsFilterSelect('branch_id', 'Филиал', available.branches)}
        ${statsFilterSelect('module_id', 'Тема модуля', available.modules)}
        ${filtered ? '<button type="button" class="btn-link" data-act="stats-reset">Сбросить</button>' : ''}
        <span style="flex:1"></span>
        <button type="button" class="btn-primary ghost" data-act="stats-export">Экспорт</button>
      </div>
      <div class="qz-hint" style="margin-top:8px">Разрезы строятся по ответам на системные поля «Ученик», «Группа», «Филиал», «Тема модуля» и по дате завершения попытки.</div>
    </div>`;
    const head = `<div class="qz-panel"><div class="qz-sub" style="margin:0">${stats.join('')}</div></div>`;
    const dates = (data.dates || []).map(d => ({ ...d, name: fmtDateOnlyIso(d.date) }));
    const blocks = [
      statsBlock('По дням', dates, 'Дата'),
      statsBlock('По группам', data.groups || [], 'Группа'),
      statsBlock('По ученикам', data.students || [], 'Ученик'),
      statsBlock('По филиалам', data.branches || [], 'Филиал'),
      statsBlock('По темам модулей', data.modules || [], 'Тема'),
    ].join('');
    const questions = (data.questions || []).map((q, i) => {
      const answered = Number(q.answered || 0);
      const denom = answered || totalAttempts;
      const opts = (q.options || []).map(o => {
        const share = denom ? (o.count / denom) * 100 : 0;
        return `<div style="margin-top:8px">
          <div class="qz-stat-row"><span>${esc(o.text)}${o.is_correct ? ' <span class="qz-check ok">✓</span>' : ''}</span><span>${o.count} · ${share.toFixed(0)}%</span></div>
          <div class="qz-bar${o.is_correct ? ' ok' : ''}"><span style="width:${Math.max(0, Math.min(100, share))}%"></span></div>
        </div>`;
      }).join('');
      const texts = (q.texts || []).length
        ? `<div class="qz-hint" style="margin-top:8px">Текстовые ответы (${q.texts.length}): ${q.texts.slice(0, 20).map(x => `«${esc(x)}»`).join(', ')}${q.texts.length > 20 ? ' …' : ''}</div>`
        : '';
      const meta = [`Ответов: ${answered}`];
      if (q.correct != null) meta.push(`Верно: ${q.correct}`);
      const canTable = statsQuestionKind(q.kind);
      const open = state.statsOpenQuestions.has(Number(q.id));
      const toggle = canTable
        ? `<button type="button" class="btn-link qz-resp-toggle" data-act="toggle-responses" data-qid="${q.id}" aria-expanded="${open ? 'true' : 'false'}">${open ? 'Скрыть ответы' : 'Ответы по участникам'}</button>`
        : '';
      const table = canTable && open ? statsQuestionResponsesTable(q, data) : '';
      return `<section class="qz-q">
        <div class="qz-q-head"><span class="qz-q-num">${i + 1}</span><span class="qz-q-text">${esc(q.text)}</span>
          <span style="flex:1"></span><span class="qz-hint">${meta.join(' · ')}</span></div>
        ${opts}${texts}
        ${toggle ? `<div class="qz-resp-actions">${toggle}</div>` : ''}
        ${table}
      </section>`;
    }).join('');
    const matrix = statsMatrixTable(data);
    body.innerHTML = head + filtersHtml + blocks + matrix + (questions || '<div class="qz-empty">Вопросов нет</div>');
    renderIcons();
  }

  function renderTab() {
    renderTabs();
    if (state.tab === 'attempts') { renderAttempts(); return; }
    if (state.tab === 'stats') { loadStats(); return; }
    if (state.attemptDetail) { renderAttemptDetail(); return; }
    if (state.result) { renderResult(); return; }
    renderTake();
  }

  async function start() {
    const until = retryUntil();
    if (until) { showToast(retryLeftText(until), true); return; }
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId + '/attempts', { method: 'POST', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось начать');
      state.attempt = data.attempt;
      if (data.quiz) {
        state.quiz.can_take = data.quiz.can_take;
        state.questions = data.quiz.questions || state.questions;
      }
      state.selection = new Map();
      state.texts = new Map();
      state.pairs = new Map();
      state.systemIds = new Map();
      state.sugTimers = new Map();
      state.result = null;
      state.attemptDetail = null;
      state.qIndex = 0;
      state.qHistory = [];
      state.visited = new Set([0]);
      renderTake();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function finishQuiz() {
    if (!state.attempt) return;
    if (!confirm('Завершить квиз и отправить ответы?')) return;
    submit(false);
  }

  async function submit(auto) {
    if (!state.attempt) return;
    if (!auto) {
      const indices = isQuizMode()
        ? [...(state.visited || new Set([currentQuestionIndex()]))].sort((a,b) => a-b)
        : state.questions.map((_, i) => i);
      for (const i of indices) {
        const q = state.questions[i];
        if (!q || q.required === false) continue;
        const answered = isFree(q.kind)
          ? !!String(state.texts.get(q.id) || '').trim()
          : isPair(q.kind)
            ? pairAnswered(q)
            : !!(state.selection.get(q.id) || new Set()).size;
        if (!answered) {
          if (isQuizMode()) { state.qIndex = i; renderTake(); }
          showToast(`Вопрос ${i + 1}: ответ обязателен`, true);
          const qEl = document.querySelectorAll('#qzQuestions .qz-q')[isQuizMode() ? 0 : i];
          if (qEl) qEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      for (const i of indices) {
        const q = state.questions[i];
        if (!q || !isFree(q.kind) || q.required === false || !(q.min_length > 0)) continue;
        const value = String(state.texts.get(q.id) || '').trim();
        if (value.length < q.min_length) {
          if (isQuizMode()) { state.qIndex = i; renderTake(); }
          showToast(`Вопрос ${i + 1}: минимум ${q.min_length} символов`, true);
          return;
        }
      }
    }
    const btn = document.querySelector('[data-act="submit"]') || document.querySelector('[data-act="finish"]');
    if (btn) btn.disabled = true;
    const answers = state.questions.map(q => {
      if (isPair(q.kind)) {
        const picked = state.pairs.get(q.id) || new Map();
        const rows = (q.pairs || []).map((_, i) => ({ index: i, option_id: picked.get(i) || null }));
        return { question_id: q.id, option_ids: [], text: '', answer_id: null, rows };
      }
      return {
        question_id: q.id,
        option_ids: isFree(q.kind) ? [] : [...(state.selection.get(q.id) || new Set())],
        text: isFree(q.kind) ? (state.texts.get(q.id) || '') : '',
        answer_id: isSystemKind(q.kind) ? (state.systemIds.get(q.id) || null) : null,
      };
    });
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId + '/attempts/' + state.attempt.id, {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({ answers, time_up: auto === true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось отправить ответы');
      stopTimer();
      state.attempt = data.attempt;
      state.result = data.result;
      state.revealed = data.revealed;
      state.tab = 'take';
      markRetry();
      renderTab();
      await loadQuiz(true);
      showToast(data.revealed ? 'Ответы отправлены' : 'Ответы сохранены');
    } catch (e) {
      showToast(e.message, true);
      if (btn) btn.disabled = false;
    }
  }

  async function restart() {
    const until = retryUntil();
    if (until) { showToast(retryLeftText(until), true); return; }
    if (!confirm('Начать попытку заново? Текущие ответы не сохранятся.')) return;
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId + '/attempts/restart', {
        method: 'POST',
        headers: hdr(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось начать заново');
      stopTimer();
      state.attempt = data.attempt;
      state.result = null;
      state.attemptDetail = null;
      state.selection = new Map();
      state.texts = new Map();
      state.pairs = new Map();
      state.systemIds = new Map();
      state.sugTimers = new Map();
      renderTake();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function openAttempt(id) {
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId + '/attempts/' + id, { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить попытку');
      state.attemptDetail = data;
      state.tab = 'take';
      renderTab();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function bind() {
    document.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.q && el.dataset.rowIndex != null) {
        const qid = Number(el.dataset.q);
        const idx = Number(el.dataset.rowIndex);
        const oid = Number(el.value);
        let picked = state.pairs.get(qid);
        if (!picked) { picked = new Map(); state.pairs.set(qid, picked); }
        if (oid) picked.set(idx, oid);
        else picked.delete(idx);
        updateProgress();
        return;
      }
      if (el.tagName === 'SELECT' && el.dataset.q) {
        const qid = Number(el.dataset.q);
        const oid = Number(el.value);
        state.selection.set(qid, oid ? new Set([oid]) : new Set());
        updateProgress();
        return;
      }
      if (el.dataset.q && el.dataset.opt) {
        const qid = Number(el.dataset.q);
        const oid = Number(el.dataset.opt);
        let set = state.selection.get(qid);
        if (!set) { set = new Set(); state.selection.set(qid, set); }
        if (el.type === 'radio') {
          set.clear();
          set.add(oid);
        } else if (el.checked) set.add(oid);
        else set.delete(oid);
        updateProgress();
        return;
      }
      if (el.dataset.matrixCol) {
        const qid = Number(el.dataset.matrixCol);
        if (!qid) return;
        const data = state.statsData;
        const cur = statsMatrixSelected(data);
        state._statsMatrixTouched = true;
        if (el.checked) cur.add(qid);
        else cur.delete(qid);
        state.statsMatrixCols = cur;
        renderStats();
      }
    });
    document.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset.qtext) {
        const qid = Number(el.dataset.qtext);
        state.texts.set(qid, el.value);
        updateProgress();
        if (el.dataset.qsys) {
          state.systemIds.delete(qid);
          const kind = el.dataset.qsys;
          clearTimeout(state.sugTimers.get(qid));
          state.sugTimers.set(qid, setTimeout(() => systemLookup(qid, kind, el.value), 250));
        }
      }
    });
    document.addEventListener('click', e => {
    if (e.target && e.target.id === 'qzExportModal') { closeStatsExport(); return; }
      const sug = e.target.closest('[data-sug-id]');
      if (sug) {
        e.preventDefault();
        const qid = Number(sug.dataset.sugQ);
        const name = sug.dataset.sugName || '';
        state.systemIds.set(qid, Number(sug.dataset.sugId));
        state.texts.set(qid, name);
        const input = document.querySelector('[data-qsys][data-qtext="' + qid + '"]');
        if (input) input.value = name;
        const box = document.querySelector('[data-sug="' + qid + '"]');
        if (box) { box.hidden = true; box.innerHTML = ''; }
        updateProgress();
        return;
      }
      if (!e.target.closest('.qz-suggest-wrap')) {
        document.querySelectorAll('.qz-suggest').forEach(box => { box.hidden = true; });
      }
      const tabBtn = e.target.closest('[data-act="tab"]');
      if (tabBtn) {
        e.preventDefault();
        state.tab = tabBtn.dataset.tab || 'take';
        state.attemptDetail = null;
        renderTab();
        return;
      }
      const startBtn = e.target.closest('[data-act="start"]');
      if (startBtn) { e.preventDefault(); start(); return; }
      const subBtn = e.target.closest('[data-act="submit"]');
      if (subBtn) { e.preventDefault(); submit(false); return; }
      const prevBtn = e.target.closest('[data-act="prev-q"]');
      if (prevBtn) { e.preventDefault(); if (state.qHistory.length) { state.qIndex = state.qHistory.pop(); renderTake(); } return; }
      const nextBtn = e.target.closest('[data-act="next-q"]');
      if (nextBtn) {
        e.preventDefault();
        const idx = currentQuestionIndex();
        const next = nextQuestionIndex(idx);
        if (next === -2) { finishQuiz(); return; }
        if (next >= 0) {
          state.qHistory.push(idx);
          state.qIndex = next;
          state.visited.add(next);
          renderTake();
        } else {
          // no explicit next (end of list) - stay/go to finish
          finishQuiz();
        }
        return;
      }
      const finishBtn = e.target.closest('[data-act="finish"]');
      if (finishBtn) { e.preventDefault(); finishQuiz(); return; }
      const restartBtn = e.target.closest('[data-act="restart"]');
      if (restartBtn) { e.preventDefault(); restart(); return; }
      const open = e.target.closest('[data-act="open-attempt"]');
      if (open) { e.preventDefault(); openAttempt(open.dataset.attempt); return; }
      const statsReset = e.target.closest('[data-act="stats-reset"]');
      if (statsReset) { e.preventDefault(); statsResetFilters(); return; }
      const statsExport = e.target.closest('[data-act="stats-export"]');
      if (statsExport) { e.preventDefault(); openStatsExport(); return; }
      const matrixAll = e.target.closest('[data-act="matrix-all"]');
      if (matrixAll) {
        e.preventDefault();
        const data = state.statsData;
        state._statsMatrixTouched = true;
        state.statsMatrixCols = new Set(((data && data.questions) || []).map(q => Number(q.id)));
        renderStats();
        return;
      }
      const matrixNone = e.target.closest('[data-act="matrix-none"]');
      if (matrixNone) {
        e.preventDefault();
        state._statsMatrixTouched = true;
        state.statsMatrixCols = new Set();
        renderStats();
        return;
      }
      const toggleResp = e.target.closest('[data-act="toggle-responses"]');
      if (toggleResp) {
        e.preventDefault();
        const qid = Number(toggleResp.dataset.qid);
        if (qid) {
          if (state.statsOpenQuestions.has(qid)) state.statsOpenQuestions.delete(qid);
          else state.statsOpenQuestions.add(qid);
          renderStats();
        }
        return;
      }
      const exportCancel = e.target.closest('[data-act="export-cancel"]');
      if (exportCancel) { e.preventDefault(); closeStatsExport(); return; }
      const exportRun = e.target.closest('[data-act="export-run"]');
      if (exportRun) { e.preventDefault(); runStatsExport(); return; }
      const exportAll = e.target.closest('[data-act="export-q-all"]');
      if (exportAll) {
        e.preventDefault();
        const modal = document.getElementById('qzExportModal');
        if (modal) modal.querySelectorAll('[data-export-q]').forEach(i => { i.checked = true; });
        return;
      }
      const exportNone = e.target.closest('[data-act="export-q-none"]');
      if (exportNone) {
        e.preventDefault();
        const modal = document.getElementById('qzExportModal');
        if (modal) modal.querySelectorAll('[data-export-q]').forEach(i => { i.checked = false; });
        return;
      }
      const exportAAll = e.target.closest('[data-act="export-a-all"]');
      if (exportAAll) {
        e.preventDefault();
        const modal = document.getElementById('qzExportModal');
        if (modal) modal.querySelectorAll('[data-export-a]').forEach(i => { i.checked = true; });
        return;
      }
      const exportANone = e.target.closest('[data-act="export-a-none"]');
      if (exportANone) {
        e.preventDefault();
        const modal = document.getElementById('qzExportModal');
        if (modal) modal.querySelectorAll('[data-export-a]').forEach(i => { i.checked = false; });
        return;
      }
      const tab = e.target.closest('.qz-tab');
      if (tab) {
        state.tab = tab.dataset.tab;
        state.attemptDetail = null;
        renderTab();
      }
    });
    document.addEventListener('change', e => {
      const el = e.target.closest('[data-stat-filter]');
      if (!el) return;
      state.statsFilters[el.dataset.statFilter] = el.value || '';
      loadStats();
    });
    window.addEventListener('beforeunload', e => {
      if (!state.attempt || state.result) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  async function loadQuiz(keepResult) {
    const res = await fetch(API + '/api/quizzes/' + quizId, { headers: hdr() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить тест');
    const prevResult = keepResult ? state.result : null;
    const prevAttempt = keepResult ? state.attempt : null;
    state.quiz = data.quiz;
    state.quiz.can_edit = data.can_edit;
    state.quiz.stats_available = data.stats_available === true;
    state.quiz.can_take = data.can_take;
    state.quiz.attempts_left = data.attempts_left;
    state.quiz.my_attempts = data.my_attempts || [];
    state.quizAssets = data.quiz_assets || [];
    state.questions = (data.questions || []).map(q => ({ ...q }));
    if (state.quiz.shuffle_questions && !prevAttempt) {
      const pinned = state.questions.filter(q => q.no_shuffle);
      const rest = state.questions.filter(q => !q.no_shuffle);
      state.questions = pinned.concat(shuffle(rest));
    }
    if (state.quiz.shuffle_options) {
      state.questions = state.questions.map(q => ({ ...q, options: shuffle(q.options || []) }));
    }
    state.questions = state.questions.map(q => isPair(q.kind)
      ? { ...q, row_order: rowOrderFor(q, state.quiz.shuffle_questions && !prevAttempt) }
      : q);
    if (!keepResult) {
      state.attempt = data.current_attempt || null;
      state.result = null;
      state.revealed = false;
      state.selection = new Map();
      state.texts = new Map();
      state.pairs = new Map();
      state.systemIds = new Map();
      state.sugTimers = new Map();
    } else {
      state.attempt = prevAttempt;
      state.result = prevResult;
    }
    if (!state.quiz.stats_available && state.tab === 'stats') state.tab = 'take';
  }

  async function init() {
    if (!Number.isInteger(quizId) || quizId < 1) {
      document.getElementById('qzHead').innerHTML = '<div class="qz-error">Неверный адрес теста</div>';
      return;
    }
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    bind();
    try {
      await loadQuiz(false);
      renderHead();
      renderTab();
    } catch (e) {
      document.getElementById('qzHead').innerHTML = `<div class="qz-error">${esc(e.message)}</div>`;
    }
  }

  init();
})();
