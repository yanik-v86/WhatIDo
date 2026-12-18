(function () {
  const API = location.origin;
  const quizToken = (new URLSearchParams(location.search).get('t') || '').trim();
  const SYSTEM_KINDS = ['student', 'group', 'branch', 'module'];
  const FREE_KINDS = ['line', 'text', 'number', 'date', ...SYSTEM_KINDS];
  const PAIR_KINDS = ['matching'];
  const SYSTEM_LABELS = { student: 'ученика', group: 'группы', branch: 'филиала', module: 'темы модуля' };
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
    code: '',
    timer: null,
    done: false,
    qIndex: 0,
    qHistory: [],
    visited: new Set([0]),
  };
  const RETRY_KEY = 'whatido_quiz_retry_' + quizToken;
  let retryTimer = null;

  function esc2(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function at(v) {
    return esc2(v);
  }

  function thumb(p) {
    const path = String(p || '');
    if (path.startsWith('/uploads/')) return '/uploads/thumb/' + path.slice('/uploads/'.length);
    return path;
  }

  function renderMd(text) {
    if (typeof WhatIDoMD !== 'undefined' && WhatIDoMD && typeof WhatIDoMD.render === 'function') {
      return WhatIDoMD.render(String(text || ''));
    }
    return esc2(text);
  }

  function renderMdInline(text) {
    if (typeof WhatIDoMD !== 'undefined' && WhatIDoMD && typeof WhatIDoMD.inline === 'function') {
      return WhatIDoMD.inline(String(text || ''));
    }
    return esc2(text);
  }

  function fileUrl(asset) {
    const name = String(asset.path || '').split('/').pop();
    const play = asset.kind === 'audio' || asset.kind === 'video' ? '&play=1' : '';
    return API + '/api/public-quizzes/files/' + encodeURIComponent(name) + '?x=1' + play;
  }

  function shuffleList(list) {
    const arr = Array.isArray(list) ? list.slice() : [];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function prepareQuestions(list) {
    const quiz = state.quiz || {};
    let items = Array.isArray(list) ? list.slice() : [];
    if (quiz.shuffle_questions) {
      const pinned = items.filter(q => q.no_shuffle);
      const rest = items.filter(q => !q.no_shuffle);
      items = pinned.concat(shuffleList(rest));
    }
    if (quiz.shuffle_options) {
      items = items.map(q => ({ ...q, options: shuffleList(q.options || []) }));
    }
    items = items.map(q => isPair(q.kind)
      ? { ...q, row_order: rowOrderFor(q, quiz.shuffle_questions) }
      : q);
    return items;
  }

  function toast(message, isError) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.className = 'toast'; }, 3200);
  }

  function retryUntil() {
    const min = Number(state.quiz && state.quiz.retry_cooldown_min) || 0;
    if (min <= 0) return 0;
    let raw = null;
    try { raw = localStorage.getItem(RETRY_KEY); } catch (e) { raw = null; }
    const at = parseInt(raw, 10);
    if (!Number.isFinite(at)) return 0;
    const until = at + min * 60000;
    if (Date.now() >= until) {
      try { localStorage.removeItem(RETRY_KEY); } catch (e) { /* ignore */ }
      return 0;
    }
    return until;
  }

  function markRetry() {
    if (!(Number(state.quiz && state.quiz.retry_cooldown_min) > 0)) return;
    try { localStorage.setItem(RETRY_KEY, String(Date.now())); } catch (e) { /* ignore */ }
  }

  function retryLeftText(until) {
    const left = Math.max(0, until - Date.now());
    const min = Math.floor(left / 60000);
    const sec = Math.floor((left % 60000) / 1000);
    return `Повторно пройти можно через ${min} мин ${sec} сек`;
  }

  function stopRetryTimer() {
    if (retryTimer) clearInterval(retryTimer);
    retryTimer = null;
  }

  function startRetryTimer(until) {
    stopRetryTimer();
    const tick = () => {
      const el = document.getElementById('qpRetryTimer');
      if (!el) { stopRetryTimer(); return; }
      if (Date.now() >= until) {
        stopRetryTimer();
        render();
        return;
      }
      el.textContent = retryLeftText(until);
    };
    tick();
    retryTimer = setInterval(tick, 1000);
  }

  function assetsHtml(list) {
    if (!Array.isArray(list) || !list.length) return '';
    const cards = list.map(a => {
      let inner;
      if (a.kind === 'image') {
        inner = `<img src="${at(thumb(a.path))}" data-img="${at(API + a.path)}" alt="${at(a.original_name || '')}">`;
      } else if (a.kind === 'audio') {
        inner = `<audio controls preload="none" src="${at(fileUrl(a))}"></audio>`;
      } else if (a.kind === 'video') {
        inner = `<video controls preload="metadata" src="${at(fileUrl(a))}"></video>`;
      } else {
        inner = `<a href="${at(fileUrl(a))}" target="_blank" rel="noopener noreferrer">${esc2(a.original_name || 'Файл')}</a>`;
      }
      return `<div class="qz-asset">${inner}${a.caption ? `<div class="qz-asset-cap">${esc2(a.caption)}</div>` : ''}</div>`;
    });
    return `<div class="qz-assets">${cards.join('')}</div>`;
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
    return doShuffle && !q.no_shuffle ? shuffleList(order) : order;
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
      const optionsHtml = opts.map(o => `<option value="${o.id}"${Number(selected) === Number(o.id) ? ' selected' : ''}>${esc2(o.text)}</option>`).join('');
      return `<div class="qz-pair-row">
        <div class="qz-pair-label">${esc2(pair.text || '')}</div>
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
        ? `<div class="qp-hint">Верно: ${esc2(row.correct_text)}</div>`
        : '';
      const picked = row.option_id == null
        ? '<span class="qp-hint">Без ответа</span>'
        : esc2(row.option_text || '—');
      return `<tr>
        <td>${esc2(row.text || '')}</td>
        <td>${picked}${correct}</td>
        <td>${mark}</td>
      </tr>`;
    }).join('');
    return `<table class="qz-pairs-table"><tbody>${body}</tbody></table>`;
  }

  function isQuizMode() {
    return !!(state.quiz && state.quiz.kind === 'quiz');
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
    if (q.kind === 'single' || q.kind === 'select') {
      const sel = [...(state.selection.get(q.id) || new Set())][0];
      if (sel != null) {
        const opt = (q.options || []).find(o => Number(o.id) === Number(sel));
        if (opt && opt.next_question_id != null) {
          const target = Number(opt.next_question_id);
          if (target === 0) return -2;
          const idx = findQuestionIndexById(target);
          if (idx >= 0) return idx;
        }
      }
    }
    const next = fromIndex + 1;
    return next < state.questions.length ? next : -2;
  }

  function isSystemKind(kind) {
    return SYSTEM_KINDS.includes(kind);
  }

  function systemAnswerHtml(q) {
    const value = state.texts.get(q.id) || '';
    const picked = state.systemIds.get(q.id) || '';
    const label = SYSTEM_LABELS[q.kind] || 'названия';
    return `<div class="qz-suggest-wrap">
      <input type="text" class="settings-input qz-answer" data-qtext="${q.id}" data-qsys="${q.kind}" placeholder="Начните вводить название ${label}" autocomplete="off" maxlength="200" value="${esc2(value)}">
      <input type="hidden" data-qsysid="${q.id}" value="${picked}">
      <div class="qz-suggest" data-sug="${q.id}" hidden></div>
    </div>`;
  }

  function freeAnswerHtml(q) {
    if (isSystemKind(q.kind)) return systemAnswerHtml(q);
    const value = state.texts.get(q.id) || '';
    const hint = q.required !== false && q.min_length > 0
      ? `<div class="qp-hint" style="margin-top:4px">Минимум ${q.min_length} символов</div>`
      : '';
    if (q.kind === 'text') {
      return `<textarea class="settings-input qz-answer" rows="3" data-qtext="${q.id}" placeholder="Ваш ответ" maxlength="2000">${esc2(value)}</textarea>${hint}`;
    }
    if (q.kind === 'number') {
      return `<input type="number" step="any" class="settings-input qz-answer" data-qtext="${q.id}" placeholder="Число" value="${esc2(value)}">`;
    }
    if (q.kind === 'date') {
      return `<input type="date" class="settings-input qz-answer" data-qtext="${q.id}" value="${esc2(value)}">`;
    }
    return `<input type="text" class="settings-input qz-answer" data-qtext="${q.id}" placeholder="Ваш ответ" maxlength="2000" value="${esc2(value)}">${hint}`;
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
      const url = API + '/api/public-quizzes/' + encodeURIComponent(quizToken) + '/options?field=' + encodeURIComponent(kind)
        + '&q=' + encodeURIComponent(text) + '&code=' + encodeURIComponent(state.code || '');
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        box.hidden = true;
        return;
      }
      const items = Array.isArray(data.items) ? data.items : [];
      box.innerHTML = items.length
        ? items.map(it => `<button type="button" class="qz-sug-item" data-sug-q="${qid}" data-sug-id="${it.id}" data-sug-name="${esc2(it.name)}"><span>${esc2(it.name)}</span>${it.sub ? `<small>${esc2(it.sub)}</small>` : ''}</button>`).join('')
        : '<div class="qz-sug-empty">Ничего не найдено</div>';
      box.hidden = false;
    } catch (e) {
      box.hidden = true;
    }
  }

  function questionHtml(q, index) {
    const chosen = state.selection.get(q.id) || new Set();
    let body;
    if (isFree(q.kind)) {
      body = freeAnswerHtml(q);
    } else if (isPair(q.kind)) {
      body = pairAnswerHtml(q);
    } else if (q.kind === 'select') {
      body = `<select class="settings-input qz-answer" data-q="${q.id}">
        <option value="">— выберите —</option>
        ${(q.options || []).map(o => `<option value="${o.id}"${chosen.has(Number(o.id)) ? ' selected' : ''}>${esc2(o.text)}</option>`).join('')}
      </select>`;
    } else {
      const items = (q.options || []).map(o => {
        const checked = chosen.has(Number(o.id)) ? ' checked' : '';
        const input = q.kind === 'multiple'
          ? `<input type="checkbox" data-q="${q.id}" data-opt="${o.id}"${checked}>`
          : `<input type="radio" name="q${q.id}" data-q="${q.id}" data-opt="${o.id}"${checked}>`;
        return `<label class="qz-opt">${input}<span class="qz-opt-text">${esc2(o.text)}${o.description ? `<div class="qz-opt-desc">${renderMdInline(o.description)}</div>` : ''}${assetsHtml(o.assets)}</span></label>`;
      }).join('');
      body = `<div class="qz-opts${q.options_inline ? ' inline' : ''}">${items}</div>`;
    }
    return `<section class="qz-q">
      <div class="qz-q-head"><span class="qz-q-num">${index + 1}</span><span class="qz-q-text">${esc2(q.text)}</span></div>
      ${q.description ? `<div class="qz-q-desc">${renderMd(q.description)}</div>` : ''}
      ${assetsHtml(q.assets)}
      <div style="margin-top:8px">${body}</div>
    </section>`;
  }

  function introHtml() {
    const q = state.quiz;
    const isTest = q.kind === 'test';
    const until = retryUntil();
    return `<div class="qp-card">
      ${q.cover_path ? `<img class="qp-cover" src="${at(thumb(q.cover_path))}" data-img="${at(API + q.cover_path)}" alt="Обложка">` : ''}
      <div class="qp-title">${esc2(q.title || (isTest ? 'Тест' : 'Опрос'))}</div>
      <div class="qp-sub"><span>Вопросов: ${state.questions.length}</span>${q.time_limit_min ? `<span>Время: ${q.time_limit_min} мин</span>` : ''}${q.retry_cooldown_min ? `<span>Повтор: через ${q.retry_cooldown_min} мин</span>` : ''}${isTest ? `<span>${q.show_results === false ? 'Результат виден автору' : 'Результат после отправки'}</span>` : ''}</div>
      ${q.description ? `<div class="qp-desc">${renderMd(q.description)}</div>` : ''}
      ${assetsHtml(state.quizAssets)}
      ${q.requires_code ? `<div class="settings-field" style="margin-top:14px">
        <label for="qpAccessCode">Код доступа</label>
        <input class="settings-input" id="qpAccessCode" maxlength="64" autocomplete="off" placeholder="Введите код">
        <div class="qp-hint">Код выдает тьютор.</div>
      </div>` : ''}
      <div class="qp-actions">
        ${until ? '' : '<button type="button" class="btn-primary" data-act="start">Начать</button>'}
        <span class="qp-hint">${until ? `Вы уже прошли ${isTest ? 'этот тест' : 'этот опрос'} в этом браузере.` : (isTest ? 'Вход в систему не нужен.' : 'Ответы сохраняются без имени и входа в систему.')}</span>
      </div>
      ${until ? `<div class="qp-hint" id="qpRetryTimer" style="margin-top:8px">${esc2(retryLeftText(until))}</div>` : ''}
    </div>`;
  }

  function renderQuestions() {
    const deadline = state.quiz.time_limit_min > 0
      ? new Date(state.attempt.started_at).getTime() + state.quiz.time_limit_min * 60000
      : 0;
    if (isQuizMode()) {
      const idx = currentQuestionIndex();
      const q = state.questions[idx];
      const total = state.questions.length;
      const answeredCount = state.questions.filter(questionAnswered).length;
      return `<div class="qp-card">
        <div class="qp-title">${esc2(state.quiz.title || 'Квиз')}</div>
        <div class="qp-sub"><span>Вопрос ${Math.min(idx+1,total)} из ${total}</span></div>
        <div class="qp-actions">
          <span class="qz-timer" id="qzTimer"${deadline ? '' : ' hidden'}>—</span>
          <span class="qp-hint">Отвечено: <b id="qpProgress">${answeredCount}</b> из ${total}</span>
        </div>
        <div id="qpQuestions">${q ? questionHtml(q, idx) : '<div class="qz-empty">Вопросов нет</div>'}</div>
        <div class="qp-actions">
          <button type="button" class="btn-secondary" data-act="prev-q"${state.qHistory.length ? '' : ' disabled'}>Назад</button>
          <span style="flex:1"></span>
          ${nextQuestionIndex(idx) === -2 ? '' : '<button type="button" class="btn-secondary" data-act="next-q">Вперёд</button>'}
          <button type="button" class="btn-primary" data-act="finish">Завершить</button>
        </div>
      </div>`;
    }
    return `<div class="qp-card">
      <div class="qp-title">${esc2(state.quiz.title || 'Опрос')}</div>
      <div class="qp-sub"><span>Вопросов: ${state.questions.length}</span></div>
      <div class="qp-actions">
        <span class="qz-timer" id="qzTimer"${deadline ? '' : ' hidden'}>—</span>
        <span class="qp-hint">Отвечено: <b id="qpProgress">0</b> из ${state.questions.length}</span>
      </div>
      <div id="qpQuestions">${state.questions.map(questionHtml).join('')}</div>
      <div class="qp-actions">
        <button type="button" class="btn-primary" data-act="submit">Отправить ответы</button>
      </div>
    </div>`;
  }

  function render() {
    const body = document.getElementById('qpBody');
    if (!state.quiz) return;
    body.innerHTML = state.attempt ? renderQuestions() : introHtml();
    if (state.attempt) {
      stopRetryTimer();
      if (!isQuizMode()) updateProgress();
      const deadline = state.quiz.time_limit_min > 0
        ? new Date(state.attempt.started_at).getTime() + state.quiz.time_limit_min * 60000
        : 0;
      startTimer(deadline);
    } else {
      const until = retryUntil();
      if (until) startRetryTimer(until);
      else stopRetryTimer();
    }
  }

  function updateProgress() {
    const el = document.getElementById('qpProgress');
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
    el.hidden = false;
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

  async function start() {
    const until = retryUntil();
    if (until) { toast(retryLeftText(until), true); return; }
    const btn = document.querySelector('[data-act="start"]');
    if (btn) btn.disabled = true;
    const codeInput = document.getElementById('qpAccessCode');
    const code = codeInput ? codeInput.value.trim() : '';
    try {
      const res = await fetch(API + '/api/public-quizzes/' + encodeURIComponent(quizToken) + '/attempts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось начать');
      state.code = code;
      state.attempt = {
        id: data.attempt.id,
        started_at: data.attempt.started_at,
        anon_token: data.attempt.anon_token,
      };
      if (data.quiz) {
        state.quiz = data.quiz.quiz || state.quiz;
        const fresh = data.quiz.questions;
        state.questions = Array.isArray(fresh) && fresh.length ? prepareQuestions(fresh) : state.questions;
        state.quizAssets = data.quiz.quiz_assets || state.quizAssets;
      }
      state.selection = new Map();
      state.texts = new Map();
      state.pairs = new Map();
      state.systemIds = new Map();
      state.qIndex = 0;
      state.qHistory = [];
      state.visited = new Set([0]);
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      toast(e.message, true);
      if (btn) btn.disabled = false;
    }
  }

  function fmtPts(v) {
    const n = Math.round(Number(v) * 100) / 100;
    return Number.isFinite(n) ? String(n) : '0';
  }

  function resultItemHtml(r, num, isTest) {
    const local = state.questions.find(q => Number(q.id) === Number(r.question_id));
    const kind = r.kind || (local && local.kind) || '';
    const hasRows = Array.isArray(r.rows) && r.rows.length;
    const opts = !hasRows && !isFree(kind) && local && Array.isArray(local.options) ? local.options : [];
    const picked = new Set((r.option_ids || []).map(Number));
    const right = new Set((r.correct_option_ids || []).map(Number));
    const ok = r.is_correct === true;
    const bad = r.is_correct === false;
    const answer = r.text_answer ? String(r.text_answer) : '';
    const max = Number(r.max_score) || 0;
    const markCls = ['qp-result-mark', ok ? 'ok' : (bad ? 'bad' : '')].filter(Boolean).join(' ');
    const mark = isTest
      ? `<span class="${markCls}">${ok ? 'Верно' : (bad ? 'Неверно' : 'Без оценки')}</span>`
      : '';
    const pts = isTest && max > 0
      ? `<span class="qp-result-points">${esc2(fmtPts(r.score))} / ${esc2(fmtPts(max))}</span>`
      : '';
    let body = hasRows ? pairRowsHtml(r.rows) : '';
    if (opts.length) {
      body = `<div class="qp-result-opts">${opts.map(o => {
        const id = Number(o.id);
        const isPicked = picked.has(id);
        const isRight = right.has(id);
        const cls = !isTest ? (isPicked ? 'picked' : '') : (isRight ? 'ok' : (isPicked ? 'bad' : ''));
        const ic = !isTest ? (isPicked ? '•' : '') : (isRight ? '✓' : (isPicked ? '✕' : ''));
        const desc = o.description ? `<div class="qp-result-opt-desc">${renderMdInline(o.description)}</div>` : '';
        const tag = isPicked ? '<span class="qp-result-tag">ваш ответ</span>' : '';
        return `<div class="qp-result-opt${cls ? ' ' + cls : ''}"><span class="qp-result-ic">${ic}</span><span class="qp-result-opt-text">${esc2(o.text || '')}${desc}</span>${tag}</div>`;
      }).join('')}</div>`;
    }
    if (isFree(kind) || (!opts.length && answer)) {
      body += answer
        ? `<div class="qp-result-answer"><span class="qp-result-answer-label">Ваш ответ:</span> ${esc2(answer)}</div>`
        : '<div class="qp-result-answer muted">Ответ не дан</div>';
    }
    if (!body) body = '<div class="qp-result-answer muted">Ответ не дан</div>';
    return `<div class="qp-result-item${ok || bad ? ' ' + (ok ? 'ok' : 'bad') : ''}">
      <div class="qp-result-q"><span class="qp-result-num">${num}</span><span class="qp-result-q-text">${esc2(r.text || '')}</span><span class="qp-result-meta">${pts}${mark}</span></div>
      ${body}
    </div>`;
  }

  function questionsWord(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'вопрос';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'вопроса';
    return 'вопросов';
  }

  function resultListHtml(result, isTest) {
    const list = Array.isArray(result.questions) ? result.questions : [];
    if (!list.length) return '';
    const order = new Map();
    state.questions.forEach((q, i) => order.set(Number(q.id), i));
    const sorted = list
      .map((r, i) => ({ r, at: order.has(Number(r.question_id)) ? order.get(Number(r.question_id)) : list.length + i }))
      .sort((a, b) => a.at - b.at);
    const okCount = list.filter(r => r.is_correct === true).length;
    const badCount = list.filter(r => r.is_correct === false).length;
    const summary = isTest
      ? `<span class="qp-result-sum">${okCount ? `<b class="ok">${okCount} верно</b>` : ''}${badCount ? `<b class="bad">${badCount} неверно</b>` : ''}<b>${list.length} ${questionsWord(list.length)}</b></span>`
      : '';
    return `<div class="qp-result-head"><span>${isTest ? 'Разбор ответов' : 'Ваши ответы'}</span>${summary}</div>
      <div class="qp-result">${sorted.map((item, i) => resultItemHtml(item.r, i + 1, isTest)).join('')}</div>`;
  }

  function renderDone(data) {
    const isTest = state.quiz && state.quiz.kind === 'test';
    const result = data && data.result ? data.result : null;
    const passText = result && result.passed === true ? 'Тест сдан' : (result && result.passed === false ? 'Тест не сдан' : '');
    const grade = result && result.grade ? result.grade : null;
    const gradeHtml = grade
      ? `<div class="qp-grade">${grade.image_path ? `<img src="${at(thumb(grade.image_path))}" data-img="${at(API + grade.image_path)}" alt="">` : ''}<div class="qp-grade-label">${esc2(grade.label || '')}</div></div>`
      : '';
    const hiddenAnswers = !!(result && result.answers_hidden);
    const hasMax = result && Number(result.max_score) > 0;
    const scoreHtml = isTest && result && hasMax
      ? `<div class="qp-score">
          <span class="qp-score-val">${esc2(fmtPts(result.score))}<span class="qp-score-max">/ ${esc2(fmtPts(result.max_score))}</span></span>
          ${result.percent != null ? `<span class="qp-score-pct">${esc2(fmtPts(result.percent))}%</span>` : ''}
          ${passText ? `<span class="qp-badge ${result.passed ? 'ok' : 'bad'}">${esc2(passText)}</span>` : ''}
        </div>`
      : '';
    const details = result ? resultListHtml(result, isTest) : '';
    let hint = 'Ответы сохранены.';
    if (isTest) {
      if (!result) hint = 'Ответы сохранены. Подробный результат автор скрыл.';
      else if (hiddenAnswers) hint = 'Ответы сохранены. Автор скрыл разбор ответов.';
    }
    const until = retryUntil();
    const failed = !!(isTest && result && result.passed === false);
    document.getElementById('qpBody').innerHTML = `<div class="qp-card qp-done">
      <div class="qp-done-ic ${failed ? 'bad' : 'ok'}">${failed ? '✕' : '✓'}</div>
      <div class="qp-title">${isTest ? 'Тест завершён' : 'Спасибо!'}</div>
      ${scoreHtml}
      ${gradeHtml}
      <p class="qp-hint qp-done-hint">${esc2(hint)}</p>
      ${details}
      <div class="qp-actions qp-actions-center">
        ${until
          ? `<span class="qp-hint">${esc2(retryLeftText(until))}</span>`
          : '<button type="button" class="btn-primary ghost" data-act="again">Пройти ещё раз</button>'}
      </div>
    </div>`;
  }

  function finishQuiz() {
    if (!state.attempt || state.done) return;
    if (!confirm('Завершить квиз и отправить ответы?')) return;
    submit(false);
  }

  async function submit(auto) {
    if (!state.attempt) return;
    if (!auto) {
      const indices = isQuizMode() ? [...(state.visited || new Set([currentQuestionIndex()]))].sort((a,b)=>a-b) : state.questions.map((_,i)=>i);
      for (const i of indices) {
        const q = state.questions[i];
        if (!q || q.required === false) continue;
        const answered = isFree(q.kind)
          ? !!String(state.texts.get(q.id) || '').trim()
          : isPair(q.kind)
            ? pairAnswered(q)
            : !!(state.selection.get(q.id) || new Set()).size;
        if (!answered) {
          if (isQuizMode()) { state.qIndex = i; render(); }
          toast(`Вопрос ${i + 1}: ответ обязателен`, true);
          const qEl = document.querySelectorAll('.qz-q')[isQuizMode() ? 0 : i];
          if (qEl) qEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      for (const i of indices) {
        const q = state.questions[i];
        if (!q || !isFree(q.kind) || q.required === false || !(q.min_length > 0)) continue;
        const value = String(state.texts.get(q.id) || '').trim();
        if (value.length < q.min_length) {
          if (isQuizMode()) { state.qIndex = i; render(); }
          toast(`Вопрос ${i + 1}: минимум ${q.min_length} символов`, true);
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
      const res = await fetch(API + '/api/public-quizzes/' + encodeURIComponent(quizToken) + '/attempts/' + state.attempt.id, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: state.attempt.anon_token, answers, time_up: auto === true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось отправить ответы');
      stopTimer();
      state.done = true;
      markRetry();
      renderDone(data);
    } catch (e) {
      toast(e.message, true);
      if (btn) btn.disabled = false;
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
      const act = e.target.closest('[data-act]');
      if (act) {
        if (act.dataset.act === 'start') { e.preventDefault(); start(); return; }
        if (act.dataset.act === 'submit') { e.preventDefault(); submit(false); return; }
        if (act.dataset.act === 'prev-q') { e.preventDefault(); if (state.qHistory.length) { state.qIndex = state.qHistory.pop(); render(); } return; }
        if (act.dataset.act === 'next-q') {
          e.preventDefault();
          const idx = currentQuestionIndex();
          const next = nextQuestionIndex(idx);
          if (next === -2) { finishQuiz(); return; }
          if (next >= 0) { state.qHistory.push(idx); state.qIndex = next; state.visited.add(next); render(); }
          else { finishQuiz(); }
          return;
        }
        if (act.dataset.act === 'finish') { e.preventDefault(); finishQuiz(); return; }
        if (act.dataset.act === 'again') { e.preventDefault(); location.reload(); return; }
      }
      const themeBtn = e.target.closest('[data-theme-toggle]');
      if (themeBtn) { e.preventDefault(); if (window.WhatIDoTheme) WhatIDoTheme.next(); return; }
      const img = e.target.closest('[data-img]');
      if (img) {
        e.preventDefault();
        const modal = document.getElementById('imgModal');
        document.getElementById('imgModalSrc').src = img.dataset.img;
        modal.classList.add('open');
      }
    });
    document.getElementById('imgModal').addEventListener('click', e => {
      if (e.target.id !== 'imgModalSrc') e.target.classList.remove('open');
    });
    window.addEventListener('beforeunload', e => {
      if (!state.attempt || state.done) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  async function init() {
    if (!/^[a-f0-9]{32}$/i.test(quizToken)) {
      document.getElementById('qpBody').innerHTML = '<div class="qp-error">Неверная ссылка</div>';
      return;
    }
    bind();
    try {
      const res = await fetch(API + '/api/public-quizzes/' + encodeURIComponent(quizToken));
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Тест не найден');
      state.quiz = data.quiz;
      state.questions = prepareQuestions(data.questions || []);
      state.quizAssets = data.quiz_assets || [];
      const kindLabel = state.quiz.kind === 'survey' ? 'Опрос' : (state.quiz.kind === 'quiz' ? 'Квиз' : 'Тест');
      document.title = (state.quiz.title || kindLabel) + ' — ' + kindLabel.toLowerCase();
      const brand = document.getElementById('qpBrand');
      if (brand) brand.textContent = kindLabel;
      render();
    } catch (e) {
      document.getElementById('qpBody').innerHTML = `<div class="qp-error">${esc2(e.message)}</div>`;
    }
  }

  init();
})();
