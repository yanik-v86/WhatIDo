(function () {
  const SYSTEM_KINDS = ['student', 'group', 'branch', 'module'];
  const FREE_KINDS = ['line', 'text', 'number', 'date', ...SYSTEM_KINDS];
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
    systemIds: new Map(),
    sugTimers: new Map(),
    timer: null,
    retryTimer: null,
    result: null,
    revealed: false,
    tab: params.get('tab') === 'stats' ? 'stats' : params.get('tab') === 'attempts' ? 'attempts' : 'take',
    statsFilters: { date_from: '', date_to: '', student_id: '', group_id: '', branch_id: '', module_id: '' },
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
    return kind === 'survey' ? 'Опрос' : 'Тест';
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
    const list = state.questions.map(questionTakeHtml).join('');
    const deadline = state.quiz.time_limit_min > 0
      ? new Date(state.attempt.started_at).getTime() + state.quiz.time_limit_min * 60000
      : 0;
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
        const picked = (r.option_ids || [])
          .map(id => (local && local.options || []).find(o => Number(o.id) === Number(id)))
          .filter(Boolean)
          .map(o => o.text);
        const pickedHtml = picked.length ? `<div class="qz-hint">Ответ: ${esc(picked.join(', '))}</div>` : '';
        return `<section class="qz-q">
          <div class="qz-q-head"><span class="qz-q-num">${i + 1}</span><span class="qz-q-text">${esc(r.text || '')}</span>
            <span style="flex:1"></span>${mark}
            ${state.quiz.kind === 'test' && r.max_score ? `<span class="qz-hint">${Number(r.score).toFixed(2)} / ${Number(r.max_score).toFixed(2)}</span>` : ''}
          </div>
          ${pickedHtml}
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
      const selected = new Set((row.option_ids || []).map(Number));
      const opts = q && q.options
        ? q.options.map(o => {
          const okClass = data.revealed ? (o.is_correct ? ' ok' : selected.has(Number(o.id)) ? ' bad' : '') : (selected.has(Number(o.id)) ? ' ok' : '');
          const tag = data.revealed && o.is_correct ? ' ✓' : '';
          return `<div class="qz-opt${okClass}"><span class="qz-opt-text">${esc(o.text)}${tag}</span>${data.revealed && o.weight ? `<span class="qz-opt-weight">балл ${o.weight}</span>` : ''}</div>`;
        }).join('')
        : '';
      return `<section class="qz-q">
        <div class="qz-q-head"><span class="qz-q-num">${i + 1}</span><span class="qz-q-text">${esc(row.question_text || '')}</span>
          <span style="flex:1"></span>
          ${data.revealed && row.is_correct !== null ? `<span class="qz-check ${row.is_correct ? 'ok' : 'bad'}">${row.is_correct ? 'верно' : 'неверно'}</span>` : ''}
          ${data.revealed && state.quiz.kind === 'test' ? `<span class="qz-hint">${Number(row.score).toFixed(2)} / ${Number(row.max_score).toFixed(2)}</span>` : ''}
        </div>
        ${row.text_answer ? `<div class="qz-hint">Ответ: ${esc(row.text_answer)}</div>` : ''}
        ${opts}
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
    renderStats();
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

  async function renderStats() {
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
        return `<section class="qz-q">
          <div class="qz-q-head"><span class="qz-q-num">${i + 1}</span><span class="qz-q-text">${esc(q.text)}</span>
            <span style="flex:1"></span><span class="qz-hint">${meta.join(' · ')}</span></div>
          ${opts}${texts}
        </section>`;
      }).join('');
      body.innerHTML = head + filtersHtml + blocks + (questions || '<div class="qz-empty">Вопросов нет</div>');
      renderIcons();
    } catch (e) {
      body.innerHTML = `<div class="qz-error">${esc(e.message)}</div>`;
    }
  }

  function renderTab() {
    renderTabs();
    if (state.tab === 'attempts') { renderAttempts(); return; }
    if (state.tab === 'stats') { renderStats(); return; }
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
      state.systemIds = new Map();
      state.sugTimers = new Map();
      state.result = null;
      state.attemptDetail = null;
      renderTake();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function submit(auto) {
    if (!state.attempt) return;
    if (!auto) {
      for (let i = 0; i < state.questions.length; i++) {
        const q = state.questions[i];
        if (q.required === false) continue;
        const answered = isFree(q.kind)
          ? !!String(state.texts.get(q.id) || '').trim()
          : !!(state.selection.get(q.id) || new Set()).size;
        if (!answered) {
          showToast(`Вопрос ${i + 1}: ответ обязателен`, true);
          const qEl = document.querySelectorAll('#qzQuestions .qz-q')[i];
          if (qEl) qEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }
      for (let i = 0; i < state.questions.length; i++) {
        const q = state.questions[i];
        if (!isFree(q.kind) || q.required === false || !(q.min_length > 0)) continue;
        const value = String(state.texts.get(q.id) || '').trim();
        if (value.length < q.min_length) {
          showToast(`Вопрос ${i + 1}: минимум ${q.min_length} символов`, true);
          return;
        }
      }
    }
    const btn = document.querySelector('[data-act="submit"]');
    if (btn) btn.disabled = true;
    const answers = state.questions.map(q => ({
      question_id: q.id,
      option_ids: isFree(q.kind) ? [] : [...(state.selection.get(q.id) || new Set())],
      text: isFree(q.kind) ? (state.texts.get(q.id) || '') : '',
      answer_id: isSystemKind(q.kind) ? (state.systemIds.get(q.id) || null) : null,
    }));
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
      const restartBtn = e.target.closest('[data-act="restart"]');
      if (restartBtn) { e.preventDefault(); restart(); return; }
      const open = e.target.closest('[data-act="open-attempt"]');
      if (open) { e.preventDefault(); openAttempt(open.dataset.attempt); return; }
      const statsReset = e.target.closest('[data-act="stats-reset"]');
      if (statsReset) { e.preventDefault(); statsResetFilters(); return; }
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
      renderStats();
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
    if (!keepResult) {
      state.attempt = data.current_attempt || null;
      state.result = null;
      state.revealed = false;
      state.selection = new Map();
      state.texts = new Map();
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
