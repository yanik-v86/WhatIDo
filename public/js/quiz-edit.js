(function () {
  const quizId = parseInt(new URLSearchParams(location.search).get('id'), 10);
  const state = { quiz: null, assets: [], questions: [], gradeScales: [] };
  let dirty = false;
  let saving = false;
  let dragState = null;

  const SYSTEM_KINDS = ['student', 'group', 'branch', 'module'];
  const FREE_KINDS = ['line', 'text', 'number', 'date', ...SYSTEM_KINDS];
  const OPTION_KINDS = ['single', 'multiple', 'select'];
  const PAIR_KINDS = ['matching'];

  function isFree(kind) {
    return FREE_KINDS.includes(kind);
  }

  function isSystemKind(kind) {
    return SYSTEM_KINDS.includes(kind);
  }

  function isOptionKind(kind) {
    return OPTION_KINDS.includes(kind);
  }

  function isPair(kind) {
    return PAIR_KINDS.includes(kind);
  }

  function isQuiz() {
    return !!(state.quiz && state.quiz.kind === 'quiz');
  }

  function normalizeKind(kind) {
    return isFree(kind) || isOptionKind(kind) || isPair(kind) ? kind : 'single';
  }

  function at(s) {
    return esc(String(s == null ? '' : s)).replace(/"/g, '&quot;');
  }

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function isPlainFree(kind) {
    return kind === 'line' || kind === 'text' || kind === 'number' || kind === 'date';
  }

  function syncPairBank(q) {
    if (!isPair(q.kind)) return;
    const options = Array.isArray(q.options) ? q.options : [];
    const out = [];
    const byText = new Map();
    (q.pairs || []).forEach(p => {
      const idx = Number.isInteger(p.correct_index) ? p.correct_index : null;
      const o = idx != null ? options[idx] : null;
      const text = o ? String(o.text || '') : '';
      if (!o || !text.trim()) {
        p.correct_index = null;
        return;
      }
      const key = text.trim().toLowerCase();
      let next = byText.get(key);
      if (next === undefined) {
        next = out.length;
        out.push(o);
        byText.set(key, next);
      }
      p.correct_index = next;
    });
    q.options = out;
  }

  function pairOption(q, pi) {
    const p = (q.pairs || [])[pi];
    if (!p || p.correct_index == null) return null;
    return (q.options || [])[p.correct_index] || null;
  }

  function questionPoints(q) {
    if (!state.quiz || state.quiz.kind !== 'test') return 0;
    if (isSystemKind(q.kind)) return 0;
    if (isFree(q.kind)) return round2(Math.max(0, Number(q.weight) || 0));
    if (isPair(q.kind)) {
      return round2((q.pairs || []).reduce((sum, p) => {
        const o = Number.isInteger(p.correct_index) ? q.options[p.correct_index] : null;
        return sum + (o ? Math.max(0, Number(o.weight) || 0) : 0);
      }, 0));
    }
    return round2((q.options || []).reduce((sum, o) => sum + (o.is_correct ? Math.max(0, Number(o.weight) || 0) : 0), 0));
  }

  function updatePoints() {
    const isTest = !!(state.quiz && state.quiz.kind === 'test');
    const totalEl = document.getElementById('qeTotalPoints');
    if (totalEl) {
      totalEl.hidden = !isTest;
      if (isTest) totalEl.textContent = 'Всего баллов: ' + round2(state.questions.reduce((sum, q) => sum + questionPoints(q), 0));
    }
    document.querySelectorAll('[data-qpoints]').forEach(node => {
      const q = state.questions[Number(node.dataset.qpoints)];
      if (!q) return;
      node.textContent = 'Макс. баллов: ' + round2(questionPoints(q));
    });
  }

  function assetName(a) {
    return String(a.path || '').split('/').pop();
  }

  function mediaSrc(a) {
    const name = assetName(a);
    const play = a.kind === 'audio' || a.kind === 'video' ? '&play=1' : '';
    return API + '/api/quizzes/files/' + encodeURIComponent(name) + '?token=' + encodeURIComponent(token || '') + play;
  }

  function allAssets() {
    const out = state.assets.slice();
    for (const q of state.questions) {
      out.push(...q.assets);
      for (const o of q.options) out.push(...o.assets);
    }
    return out;
  }

  function findAsset(id) {
    return allAssets().find(a => Number(a.id) === Number(id)) || null;
  }

  function markDirty() {
    dirty = true;
    document.getElementById('qeDirty').hidden = false;
  }

  function clearDirty() {
    dirty = false;
    document.getElementById('qeDirty').hidden = true;
  }

  function fromServer(data) {
    const quiz = data.quiz || {};
    state.quiz = {
      id: quiz.id,
      title: quiz.title || '',
      description: quiz.description || '',
      kind: (quiz.kind === 'survey' || quiz.kind === 'quiz') ? quiz.kind : 'test',
      is_published: quiz.is_published === true,
      shuffle_questions: quiz.shuffle_questions === true,
      shuffle_options: quiz.shuffle_options === true,
      show_results: quiz.show_results !== false,
      show_answers: quiz.show_answers !== false,
      grade_scale_id: quiz.grade_scale_id == null ? '' : quiz.grade_scale_id,
      allow_anonymous: quiz.allow_anonymous === true,
      stats_public: quiz.stats_public === true,
      access_code: quiz.access_code || '',
      max_attempts: quiz.max_attempts == null ? '' : quiz.max_attempts,
      time_limit_min: quiz.time_limit_min || 0,
      retry_cooldown_min: Number(quiz.retry_cooldown_min) || 0,
      pass_percent: quiz.pass_percent == null ? 60 : quiz.pass_percent,
      cover_path: quiz.cover_path || null,
    };
    state.assets = Array.isArray(data.quiz_assets) ? data.quiz_assets.slice() : [];
    state.questions = (data.questions || []).map(q => {
      const kind = normalizeKind(q.kind);
      const options = (q.options || []).map(o => ({
        id: o.id,
        text: o.text || '',
        description: o.description || '',
        is_correct: o.is_correct === true,
        weight: o.weight == null ? 0 : Number(o.weight),
        next_question_id: o.next_question_id == null ? null : Number(o.next_question_id),
        assets: Array.isArray(o.assets) ? o.assets.slice() : [],
      }));
      const pairs = isPair(kind) && Array.isArray(q.pairs)
        ? q.pairs.map(p => {
          const correct = p && p.correct != null ? Number(p.correct) : null;
          const idx = correct == null ? -1 : options.findIndex(o => o.id != null && Number(o.id) === correct);
          return { text: (p && p.text) || '', correct_index: idx >= 0 ? idx : null };
        })
        : [];
      return {
        id: q.id,
        kind,
        text: q.text || '',
        description: q.description || '',
        weight: q.weight == null ? 0 : Number(q.weight),
        partial_credit: q.partial_credit === true,
        required: q.required !== false,
        min_length: Number(q.min_length) || 0,
        options_inline: q.options_inline === true,
        no_shuffle: q.no_shuffle === true,
        text_match: q.text_match === 'contains' ? 'contains' : 'exact',
        accepted_answers: Array.isArray(q.accepted_answers) ? q.accepted_answers.slice() : [],
        pairs,
        assets: Array.isArray(q.assets) ? q.assets.slice() : [],
        options,
      };
    });
    state.questions.forEach(q => syncPairBank(q));
  }

  function payload() {
    const q = state.quiz;
    state.questions.forEach(item => syncPairBank(item));
    return {
      title: q.title,
      description: q.description,
      kind: q.kind,
      is_published: q.is_published,
      shuffle_questions: q.shuffle_questions,
      shuffle_options: q.shuffle_options,
      show_results: q.show_results,
      show_answers: q.show_answers,
      grade_scale_id: q.grade_scale_id === '' ? null : q.grade_scale_id,
      allow_anonymous: q.allow_anonymous,
      stats_public: q.stats_public,
      access_code: q.access_code || '',
      max_attempts: q.max_attempts === '' ? null : q.max_attempts,
      time_limit_min: q.time_limit_min === '' ? 0 : q.time_limit_min,
      retry_cooldown_min: q.retry_cooldown_min === '' ? 0 : q.retry_cooldown_min,
      pass_percent: q.pass_percent === '' ? 60 : q.pass_percent,
      cover_path: q.cover_path,
      asset_ids: state.assets.map(a => a.id),
      questions: state.questions.map(qq => ({
        id: qq.id || null,
        kind: qq.kind,
        text: qq.text,
        description: qq.description,
        weight: qq.weight,
        partial_credit: qq.partial_credit,
        required: qq.required,
        min_length: qq.min_length,
        options_inline: qq.options_inline,
        no_shuffle: qq.no_shuffle,
        text_match: qq.text_match,
        accepted_answers: qq.accepted_answers,
        pairs: isPair(qq.kind) ? (qq.pairs || []).map(p => ({ text: p.text, correct_index: p.correct_index })) : [],
        asset_ids: qq.assets.map(a => a.id),
        options: qq.options.map(o => {
          const raw = o.next_question_id;
          const isIdx = typeof raw === 'string' && raw.startsWith('idx:');
          return {
            id: o.id || null,
            text: o.text,
            description: o.description,
            is_correct: o.is_correct,
            weight: o.weight,
            next_question_id: (raw === '' || raw === undefined || raw === null) ? null : (isIdx ? null : Number(raw)),
            next_question_index: isIdx ? Number(raw.slice(4)) : null,
            asset_ids: o.assets.map(a => a.id),
          };
        }),
      })),
    };
  }

  function assetsHtml(assets, owner) {
    if (!assets.length) return '';
    const cards = assets.map(a => {
      const kind = a.kind || 'file';
      let inner;
      if (kind === 'image') {
        inner = `<img src="${at(thumbSrc(a.path))}" data-img="${at(API + a.path)}" alt="${at(a.original_name || '')}">`;
      } else if (kind === 'audio') {
        inner = `<audio controls preload="none" src="${at(mediaSrc(a))}"></audio>`;
      } else if (kind === 'video') {
        inner = `<video controls preload="metadata" src="${at(mediaSrc(a))}"></video>`;
      } else {
        inner = `<a class="qe-asset-file" href="${at(mediaSrc(a))}" target="_blank" rel="noopener noreferrer"><i data-lucide="file"></i> ${esc(a.original_name || assetName(a))}</a>`;
      }
      const caption = `<input class="qe-asset-cap" data-cap-asset="${a.id}" value="${at(a.caption || '')}" placeholder="Подпись к файлу" maxlength="300">`;
      return `<div class="qe-asset">${inner}<button type="button" class="qe-asset-del" data-act="del-asset" data-owner="${at(owner)}" data-asset="${a.id}" title="Удалить файл"><i data-lucide="x"></i></button>${caption}</div>`;
    });
    return cards.join('');
  }

  function jumpSelectHtml(qi, oi, value) {
    const cur = value == null ? '' : String(value);
    const opts = ['<option value="">Следующий вопрос</option>'];
    state.questions.forEach((q, i) => {
      if (i === qi) return;
      const label = `Вопрос ${i + 1}${q.text ? ': ' + q.text.slice(0, 60) : ''}`;
      const val = q.id != null ? String(q.id) : `idx:${i}`;
      opts.push(`<option value="${at(val)}"${cur === val ? ' selected' : ''}>${esc(label)}</option>`);
    });
    opts.push(`<option value="0"${cur === '0' ? ' selected' : ''}>Завершить квиз</option>`);
    return `<label class="qe-jump" title="Куда перейти после этого ответа"><span>Переход</span><select class="settings-input" data-oi="${oi}" data-field="next_question_id">${opts.join('')}</select></label>`;
  }

  function optionHtml(o, qi, oi, isTest) {
    const owner = `o:${qi}:${oi}`;
    const jump = isQuiz() && isOptionKind(state.questions[qi] && state.questions[qi].kind) ? jumpSelectHtml(qi, oi, o.next_question_id) : '';
    return `<div class="qe-opt" data-oi="${oi}">
      <div class="qe-opt-row">
        <span class="qe-opt-drag" draggable="true" title="Перетащить вариант">⠿</span>
        <input type="text" class="settings-input qe-opt-text" data-oi="${oi}" data-field="text" value="${at(o.text)}" placeholder="Текст варианта">
        ${isTest ? `<label class="toggle qe-correct" title="Отметить вариант как правильный">
          <input type="checkbox" data-oi="${oi}" data-field="is_correct"${o.is_correct ? ' checked' : ''}>
          <span class="toggle-track"><span class="toggle-thumb"></span></span>
          <span class="toggle-text"><small>Верный</small></span>
        </label>
        <label class="qe-weight" title="Баллы за вариант"><span>балл</span>
          <input type="number" class="settings-input qe-opt-weight" data-oi="${oi}" data-field="weight" min="0" max="100" step="0.5" value="${at(o.weight)}">
        </label>` : ''}
        <button type="button" class="icon-btn" data-act="del-option" data-oi="${oi}" title="Удалить вариант"><i data-lucide="trash-2"></i></button>
      </div>
      <div class="qe-opt-row" style="margin-top:8px">
        <input type="text" class="settings-input qe-opt-text" data-oi="${oi}" data-field="description" value="${at(o.description)}" placeholder="Пояснение (необязательно)">
        ${jump}
        <button type="button" class="btn-link qe-mini" data-act="upload" data-owner="${owner}">Файл</button>
      </div>
      <div class="qe-assets" data-assets="${owner}">${assetsHtml(o.assets, owner)}</div>
    </div>`;
  }

  function pairRowHtml(q, qi, p, pi, isTest) {
    const o = pairOption(q, pi);
    const answer = o ? o.text : '';
    const weight = o ? o.weight : 0;
    return `<div class="qe-row" data-pair="${pi}">
      <input type="text" class="settings-input qe-row-text" data-qi="${qi}" data-pair="${pi}" data-field="text" value="${at(p.text)}" placeholder="ВАР${pi + 1} — подпись строки" maxlength="500">
      <input type="text" class="settings-input qe-row-answer" data-qi="${qi}" data-pair="${pi}" data-field="answer" value="${at(answer)}" placeholder="ОТВЕТ${pi + 1}" maxlength="500">
      ${isTest ? `<label class="qe-weight" title="Баллы за верно сопоставленную строку"><span>балл</span>
        <input type="number" class="settings-input qe-row-weight" data-qi="${qi}" data-pair="${pi}" data-field="weight" min="0" max="100" step="0.5" value="${at(weight)}">
      </label>` : '<span></span>'}
      ${(q.pairs || []).length > 2 ? `<button type="button" class="icon-btn qe-row-del" data-act="del-pair" data-qi="${qi}" data-pair="${pi}" title="Удалить строку"><i data-lucide="trash-2"></i></button>` : '<span class="qe-row-del qe-row-del-off"></span>'}
    </div>`;
  }

  function pairsHtml(q, qi, isTest) {
    const rows = q.pairs || [];
    return `<div class="qe-rows" data-pairs="${qi}">
      ${rows.map((p, pi) => pairRowHtml(q, qi, p, pi, isTest)).join('')}
      ${rows.length < 20 ? `<button type="button" class="btn-link qe-mini" data-act="add-pair" data-qi="${qi}"><i data-lucide="plus"></i> Добавить строку</button>` : ''}
    </div>`;
  }

  function acceptedHtml(q, qi, isTest) {
    if (!isFree(q.kind) || !isTest || isSystemKind(q.kind)) return '';
    const hints = {
      line: 'Ответ вводится одной строкой. Регистр, «ё» и лишние пробелы не важны.',
      text: 'Ответ вводится многострочным текстом. Регистр, «ё» и лишние пробелы не важны.',
      number: 'Ответ сравнивается как число: «4», «4,0» и « 4 » совпадут.',
      date: 'Ответ сравнивается как дата: ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.',
    };
    const placeholder = q.kind === 'number'
      ? '4&#10;4.0'
      : q.kind === 'date'
        ? '2026-12-31&#10;31.12.2026'
        : '4&#10;четыре';
    const matchSelect = q.kind === 'line' || q.kind === 'text'
      ? `<select class="settings-input" data-qi="${qi}" data-field="text_match">
          <option value="exact"${q.text_match !== 'contains' ? ' selected' : ''}>Точное совпадение</option>
          <option value="contains"${q.text_match === 'contains' ? ' selected' : ''}>Содержит ответ</option>
        </select>`
      : '<span></span>';
    return `<div class="qe-accepted" data-accepted="${qi}">
      <label class="qe-hint" for="qeAccepted${qi}" style="margin:0">Принимаемые ответы — по одному в строке. Если пусто, ответ проверяется вручную.</label>
      <span></span>
      <textarea id="qeAccepted${qi}" class="settings-input" rows="2" data-qi="${qi}" data-field="accepted_raw" placeholder="${placeholder}" maxlength="4000">${esc((q.accepted_answers || []).join('\n'))}</textarea>
      ${matchSelect}
      <span class="qe-hint qe-accepted-note">${hints[q.kind] || ''} Балл за вопрос задаётся полем «балл» у вопроса.</span>
    </div>`;
  }

  function questionHtml(q, qi) {
    const isTest = state.quiz.kind === 'test';
    const owner = `q:${qi}`;
    const kindOptions = [
      ['single', 'Один ответ (радиокнопки)'],
      ['multiple', 'Несколько ответов (флажки)'],
      ['select', 'Выпадающий список'],
      ['matching', 'Соответствие (выбор из списка)'],
      ['line', 'Строка'],
      ['text', 'Многострочный текст'],
      ['number', 'Число'],
      ['date', 'Дата'],
      ['student', 'Ученик — поиск по имени'],
      ['group', 'Группа — поиск по названию'],
      ['branch', 'Филиал — поиск по названию'],
      ['module', 'Тема модуля — поиск по названию'],
    ].map(([value, label]) => `<option value="${value}"${q.kind === value ? ' selected' : ''}>${label}</option>`).join('');
    const isPairKind = isPair(q.kind);
    const hasOptions = isOptionKind(q.kind);
    const options = hasOptions ? `
      <div data-options="${qi}">${q.options.map((o, oi) => optionHtml(o, qi, oi, isTest)).join('')}</div>
      <button type="button" class="btn-link qe-mini" data-act="add-option" data-qi="${qi}"><i data-lucide="plus"></i> Добавить вариант</button>` : '';
    const pairs = isPairKind ? pairsHtml(q, qi, isTest) : '';
    return `<section class="qe-q" data-qi="${qi}">
      <div class="qe-q-head">
        <span class="qe-drag" draggable="true" title="Перетащить вопрос">⠿</span>
        <span class="qe-q-num">${qi + 1}</span>
        <select class="settings-input" data-role="qkind" data-qi="${qi}">${kindOptions}</select>
        ${isTest && isPlainFree(q.kind) ? `<label class="qe-weight" title="Баллы за вопрос"><span>балл</span><input type="number" class="settings-input qe-q-weight" style="max-width:90px" data-qi="${qi}" data-field="weight" min="0" max="100" step="0.5" value="${at(q.weight)}"></label>` : ''}
        ${isTest && !isSystemKind(q.kind) ? `<span class="qe-points" data-qpoints="${qi}">Макс. баллов: ${round2(questionPoints(q))}</span>` : ''}
        <span class="spacer"></span>
        <button type="button" class="icon-btn" data-act="up" data-qi="${qi}" title="Выше"><i data-lucide="arrow-up"></i></button>
        <button type="button" class="icon-btn" data-act="down" data-qi="${qi}" title="Ниже"><i data-lucide="arrow-down"></i></button>
        <button type="button" class="icon-btn" data-act="del-question" data-qi="${qi}" title="Удалить вопрос"><i data-lucide="trash-2"></i></button>
      </div>
      ${isPairKind ? `<div class="qe-hint" style="margin:-4px 0 8px">${isTest ? 'Пары «строка — ответ»: слева подпись, справа ответ этой строки. В выпадающий список при прохождении попадают все ответы.' : 'Пары «строка — ответ»: слева подпись, справа ответ этой строки; из ответов собирается выпадающий список при прохождении.'}</div>` : ''}
      <div class="settings-field">
        <textarea class="settings-input" rows="2" data-qi="${qi}" data-field="text" placeholder="Текст вопроса" maxlength="5000">${esc(q.text)}</textarea>
      </div>
      <div class="settings-field">
        <textarea class="settings-input" rows="2" data-qi="${qi}" data-field="description" placeholder="Пояснение к вопросу (необязательно)" maxlength="5000">${esc(q.description)}</textarea>
      </div>
      <div class="qe-row-btns" style="margin-bottom:8px">
        <button type="button" class="btn-link qe-mini" data-act="upload" data-owner="${owner}">Прикрепить файл</button>
        ${isTest && (q.kind === 'multiple' || isPairKind) ? `<label class="toggle" style="padding:2px 6px"><input type="checkbox" data-qi="${qi}" data-field="partial_credit"${q.partial_credit ? ' checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-text"><small>Частичный зачёт</small></span></label>` : ''}
        ${isOptionKind(q.kind) && q.kind !== 'select' ? `<label class="toggle" style="padding:2px 6px"><input type="checkbox" data-qi="${qi}" data-field="options_inline"${q.options_inline ? ' checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-text"><small>Ответы в строку</small></span></label>` : ''}
        <label class="toggle" style="padding:2px 6px"><input type="checkbox" data-qi="${qi}" data-field="required"${q.required ? ' checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-text"><small>Обязательный</small></span></label>
        <label class="toggle" style="padding:2px 6px" title="Вопрос останется в начале списка и не будет перемешиваться"><input type="checkbox" data-qi="${qi}" data-field="no_shuffle"${q.no_shuffle ? ' checked' : ''}><span class="toggle-track"><span class="toggle-thumb"></span></span><span class="toggle-text"><small>Не перемешивать</small></span></label>
        ${q.required && (q.kind === 'line' || q.kind === 'text') ? `<label class="qe-min-len">Мин. длина <input type="number" class="settings-input" data-qi="${qi}" data-field="min_length" min="0" max="2000" value="${at(q.min_length || 0)}"></label>` : ''}
      </div>
      <div class="qe-assets" data-assets="${owner}">${assetsHtml(q.assets, owner)}</div>
      ${acceptedHtml(q, qi, isTest)}
      ${options}
      ${pairs}
    </section>`;
  }

  function renderCover() {
    const el = document.getElementById('qeCover');
    const p = state.quiz.cover_path;
    el.innerHTML = (p
      ? `<img class="qe-cover-preview" src="${at(thumbSrc(p))}" data-img="${at(API + p)}" alt="Обложка">`
      : '<div class="qe-cover-empty">Без обложки</div>')
      + (p ? '<button type="button" class="btn-link danger qe-mini" data-act="del-cover">Удалить обложку</button>' : '');
    renderIcons();
  }

  function renderQuestions() {
    const wrap = document.getElementById('qeQuestions');
    if (!state.questions.length) {
      wrap.innerHTML = '<div class="qe-panel"><p class="qe-hint" style="margin:0">Вопросов пока нет. Добавьте первый вопрос.</p></div>';
      updatePoints();
      return;
    }
    wrap.innerHTML = state.questions.map(questionHtml).join('');
    renderIcons();
    updatePoints();
  }

  function renderQuizAssets() {
    const el = document.querySelector('[data-assets="quiz"]');
    if (el) {
      el.innerHTML = assetsHtml(state.assets, 'quiz');
      renderIcons();
    }
  }

  function renderPreview() {
    const box = document.getElementById('qeDescPreview');
    const btn = document.getElementById('qeDescPreviewBtn');
    if (!box) return;
    if (box.hidden) {
      btn.textContent = 'Предпросмотр Markdown';
      return;
    }
    const text = document.getElementById('qeDesc').value;
    box.innerHTML = text.trim() ? WhatIDoMD.render(text) : '<span class="qe-hint">Пусто</span>';
    btn.textContent = 'Скрыть предпросмотр';
  }

  function renderAnon() {
    const wrap = document.getElementById('qeAnonWrap');
    if (!wrap) return;
    wrap.hidden = false;
    const isTest = state.quiz.kind === 'test';
    document.getElementById('qeAnonymous').checked = state.quiz.allow_anonymous;
    const link = document.getElementById('qeAnonLink');
    const hint = document.getElementById('qeAnonPublishHint');
    const desc = document.getElementById('qeAnonDesc');
    if (desc) {
      desc.textContent = isTest
        ? 'По ссылке можно пройти тест без входа в систему. Перед началом ученик может указать имя; если оставить пустым, результат будет анонимным.'
        : 'По ссылке можно пройти опрос без входа в систему. Ответы сохраняются без имени.';
    }
    const ready = state.quiz.allow_anonymous && state.quiz.is_published && !!state.quiz.public_token;
    const visible = ready && !dirty;
    link.hidden = !visible;
    let text = '';
    if (state.quiz.allow_anonymous && !state.quiz.is_published) text = 'Опубликуйте, чтобы ссылка заработала.';
    else if (ready && dirty) text = 'Сохраните изменения, чтобы ссылка заработала.';
    hint.hidden = !text;
    hint.textContent = text;
    if (visible) {
      const url = location.origin + '/quiz-public.html?t=' + encodeURIComponent(state.quiz.public_token);
      document.getElementById('qeAnonUrl').value = url;
      document.getElementById('qeAnonOpen').href = url;
    }
  }

  async function rotatePublicLink() {
    if (!confirm('Обновить ссылку? Старая ссылка перестанет работать.')) return;
    const res = await fetch(API + '/api/quizzes/' + state.quiz.id + '/public-token/rotate', {
      method: 'POST',
      headers: hdr(),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || 'Не удалось обновить ссылку', true);
      return;
    }
    state.quiz.public_token = data.public_token;
    renderAnon();
    showToast('Ссылка обновлена');
  }

  function renderGradeSelect() {
    const sel = document.getElementById('qeGradeScale');
    if (!sel) return;
    const current = state.quiz.grade_scale_id === '' || state.quiz.grade_scale_id == null
      ? ''
      : String(state.quiz.grade_scale_id);
    let known = current === '';
    const opts = ['<option value="">Без градации</option>'];
    for (const s of state.gradeScales) {
      if (String(s.id) === current) known = true;
      opts.push(`<option value="${s.id}">${at(s.name)}</option>`);
    }
    if (!known) opts.push(`<option value="${at(current)}">Критерий не найден</option>`);
    sel.innerHTML = opts.join('');
    sel.value = current;
  }

  async function loadGradeScales() {
    try {
      const res = await fetch(API + '/api/grade-scales', { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      state.gradeScales = res.ok && Array.isArray(data.items) ? data.items : [];
    } catch (e) {
      state.gradeScales = [];
    }
  }

  function renderSide() {
    const q = state.quiz;
    document.getElementById('qeName').value = q.title;
    document.getElementById('qeDesc').value = q.description;
    document.getElementById('qePass').value = q.pass_percent;
    document.getElementById('qeAttempts').value = q.max_attempts;
    document.getElementById('qeTime').value = q.time_limit_min;
    document.getElementById('qeRetry').value = q.retry_cooldown_min;
    document.getElementById('qePublished').checked = q.is_published;
    document.getElementById('qeShuffleQ').checked = q.shuffle_questions;
    document.getElementById('qeShuffleO').checked = q.shuffle_options;
    document.getElementById('qeShowResults').checked = q.show_results;
    document.getElementById('qeShowAnswers').checked = q.show_answers;
    document.getElementById('qeStatsPublic').checked = q.stats_public;
    document.getElementById('qeAccessCode').value = q.access_code || '';
    document.getElementById('qeShowAnswersWrap').hidden = q.kind !== 'test';
    document.getElementById('qeGradeWrap').hidden = q.kind !== 'test';
    const kindHint = document.getElementById('qeKindHint');
    if (kindHint) kindHint.hidden = q.kind !== 'quiz';
    renderGradeSelect();
    document.querySelectorAll('#qeKindSeg .qe-seg-btn').forEach(b => {
      b.classList.toggle('on', b.dataset.kind === q.kind);
    });
    document.getElementById('qePassWrap').hidden = q.kind !== 'test';
    document.getElementById('qeBarTitle').textContent = q.title || 'Без названия';
    const previewBtn = document.getElementById('qePreviewBtn');
    if (previewBtn) previewBtn.href = 'quiz.html?id=' + q.id;
    renderCover();
    renderQuizAssets();
    renderAnon();
    if (location.hash === '#public') {
      const wrap = document.getElementById('qeAnonWrap');
      if (wrap) wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
      const url = document.getElementById('qeAnonUrl');
      if (url && !document.getElementById('qeAnonLink').hidden) url.focus();
    }
  }

  function renderAll() {
    renderSide();
    renderQuestions();
    renderPreview();
  }

  async function load() {
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId, { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить тест');
      if (!data.can_edit) throw new Error('Изменять тест может только автор или администратор');
      fromServer(data);
      clearDirty();
      renderAll();
    } catch (e) {
      showToast(e.message, true);
      document.getElementById('qeQuestions').innerHTML = `<div class="qe-panel"><p class="qe-hint" style="margin:0">${esc(e.message)}</p></div>`;
    }
  }

  async function save() {
    if (saving) return;
    const q = state.quiz;
    if (!q.title.trim()) { showToast('Укажите название теста', true); return; }
    for (let i = 0; i < state.questions.length; i++) {
      const item = state.questions[i];
      if (!String(item.text || '').trim()) { showToast('Вопрос ' + (i + 1) + ': заполните текст', true); return; }
      if (isFree(item.kind)) continue;
      if (isPair(item.kind)) {
        syncPairBank(item);
        const rows = item.pairs || [];
        if (rows.length < 2) { showToast('Вопрос ' + (i + 1) + ': нужно минимум две строки', true); return; }
        if (rows.some(p => !String(p.text || '').trim())) { showToast('Вопрос ' + (i + 1) + ': заполните подписи всех строк', true); return; }
        if (rows.some(p => p.correct_index == null)) { showToast('Вопрос ' + (i + 1) + ': укажите ответ для каждой строки', true); return; }
        if (item.options.length < 2) { showToast('Вопрос ' + (i + 1) + ': нужно минимум два разных ответа', true); return; }
        continue;
      }
      if (item.options.length < 2) { showToast('Вопрос ' + (i + 1) + ': нужно минимум два варианта', true); return; }
      if (item.options.some(o => !String(o.text || '').trim())) { showToast('Вопрос ' + (i + 1) + ': заполните все варианты', true); return; }
      if (q.kind === 'test') {
        const correct = item.options.filter(o => o.is_correct).length;
        if ((item.kind === 'single' || item.kind === 'select') && correct !== 1) {
          showToast('Вопрос ' + (i + 1) + ': отметьте ровно один верный ответ', true);
          return;
        }
        if (item.kind === 'multiple' && correct < 1) { showToast('Вопрос ' + (i + 1) + ': отметьте хотя бы один верный ответ', true); return; }
      }
    }
    saving = true;
    const btn = document.getElementById('qeSaveBtn');
    btn.disabled = true;
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId, {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify(payload()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось сохранить тест');
      fromServer(data);
      clearDirty();
      renderAll();
      showToast('Сохранено');
    } catch (e) {
      showToast(e.message, true);
    } finally {
      saving = false;
      btn.disabled = false;
    }
  }

  function pickFile(cb) {
    const input = document.createElement('input');
    input.type = 'file';
    input.addEventListener('change', () => {
      const file = input.files && input.files[0];
      if (file) cb(file);
    });
    input.click();
  }

  async function uploadAsset(owner, file) {
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch(API + '/api/quizzes/assets', { method: 'POST', headers: hdr(), body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить файл');
      const asset = data.item;
      if (owner === 'quiz') state.assets.push(asset);
      else if (owner.startsWith('q:')) state.questions[Number(owner.split(':')[1])].assets.push(asset);
      else {
        const parts = owner.split(':');
        state.questions[Number(parts[1])].options[Number(parts[2])].assets.push(asset);
      }
      markDirty();
      renderAll();
      showToast('Файл загружен');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function deleteAsset(owner, id) {
    if (!confirm('Удалить файл?')) return;
    try {
      const res = await fetch(API + '/api/quizzes/assets/' + id, { method: 'DELETE', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить файл');
      const strip = list => list.filter(a => Number(a.id) !== Number(id));
      if (owner === 'quiz') state.assets = strip(state.assets);
      else if (owner.startsWith('q:')) {
        const qi = Number(owner.split(':')[1]);
        state.questions[qi].assets = strip(state.questions[qi].assets);
      } else {
        const parts = owner.split(':');
        const qq = state.questions[Number(parts[1])];
        qq.options[Number(parts[2])].assets = strip(qq.options[Number(parts[2])].assets);
      }
      markDirty();
      renderAll();
      showToast('Файл удалён');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function saveCaption(input) {
    const id = Number(input.dataset.capAsset);
    const asset = findAsset(id);
    if (!asset) return;
    const caption = input.value.trim();
    try {
      const res = await fetch(API + '/api/quizzes/assets/' + id, {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({ caption }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось сохранить подпись');
      asset.caption = data.item ? data.item.caption : caption;
      input.value = asset.caption || '';
    } catch (e) {
      input.value = asset.caption || '';
      showToast(e.message, true);
    }
  }

  async function uploadCover(file) {
    try {
      const fd = new FormData();
      fd.append('photo', file);
      const res = await fetch(API + '/api/quizzes/' + quizId + '/cover', { method: 'POST', headers: hdr(), body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось загрузить обложку');
      state.quiz.cover_path = data.item.path;
      markDirty();
      renderCover();
      showToast('Обложка загружена');
    } catch (e) {
      showToast(e.message, true);
    }
  }

  async function deleteCover() {
    try {
      const res = await fetch(API + '/api/quizzes/' + quizId + '/cover', { method: 'DELETE', headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Не удалось удалить обложку');
      state.quiz.cover_path = null;
      markDirty();
      renderCover();
    } catch (e) {
      showToast(e.message, true);
    }
  }

  function onField(e) {
    const el = e.target;
    const isChoice = el.tagName === 'SELECT' || el.type === 'checkbox' || el.type === 'radio';
    if (isChoice && e.type !== 'change') return;
    if (!isChoice && e.type !== 'input') return;
    const role = el.dataset.role;
    if (role === 'qkind') {
      const qi = Number(el.dataset.qi);
      const q = state.questions[qi];
      q.kind = normalizeKind(el.value);
      if (isFree(q.kind)) {
        q.options = [];
        q.pairs = [];
      } else if (isPair(q.kind)) {
        q.options = [];
        q.pairs = [
          { text: '', correct_index: null },
          { text: '', correct_index: null },
        ];
      } else {
        if (q.options.length < 2) {
          q.options = [
            { id: null, text: '', description: '', is_correct: q.kind !== 'multiple', weight: 0, assets: [] },
            { id: null, text: '', description: '', is_correct: false, weight: 0, assets: [] },
          ];
        }
        q.pairs = [];
      }
      markDirty();
      renderQuestions();
      renderPreview();
      return;
    }
    const field = el.dataset.field;
    if (!field) return;
    if (el.dataset.pair !== undefined) {
      const qi = Number(el.dataset.qi);
      const pi = Number(el.dataset.pair);
      const q = state.questions[qi];
      const p = (q.pairs || [])[pi];
      if (!p) return;
      if (field === 'text') {
        p.text = el.value;
      } else if (field === 'answer') {
        let o = pairOption(q, pi);
        if (!o) {
          const key = String(el.value || '').trim().toLowerCase();
          const existing = key
            ? (q.options || []).find(x => String(x.text || '').trim().toLowerCase() === key)
            : null;
          if (existing) {
            o = existing;
            p.correct_index = (q.options || []).indexOf(existing);
          } else {
            o = { id: null, text: el.value, description: '', is_correct: false, weight: Number(p.weight) || 0, next_question_id: null, assets: [] };
            q.options = (q.options || []).concat(o);
            p.correct_index = q.options.length - 1;
          }
        } else {
          o.text = el.value;
        }
        p.weight = Number(o.weight) || 0;
        syncPairBank(q);
      } else if (field === 'weight') {
        const o = pairOption(q, pi);
        const value = el.value === '' ? 0 : Number(el.value);
        if (o) o.weight = value;
        p.weight = value;
      }
      markDirty();
      updatePoints();
      return;
    }
    if (el.dataset.oi !== undefined) {
      const qi = Number(el.closest('[data-qi]').dataset.qi);
      const oi = Number(el.dataset.oi);
      const opt = state.questions[qi].options[oi];
      if (field === 'is_correct') {
        opt.is_correct = el.checked;
        if (opt.is_correct && state.questions[qi].kind === 'single') {
          state.questions[qi].options.forEach((o, idx) => { if (idx !== oi) o.is_correct = false; });
          renderQuestions();
          renderPreview();
        }
      } else if (field === 'weight') {
        opt.weight = el.value === '' ? 0 : Number(el.value);
      } else if (field === 'next_question_id') {
        const v = el.value;
        if (v === '') opt.next_question_id = null;
        else if (v === '0') opt.next_question_id = 0;
        else if (v.startsWith('idx:')) opt.next_question_id = v;
        else opt.next_question_id = Number(v);
      } else {
        opt[field] = el.value;
      }
      markDirty();
      updatePoints();
      return;
    }
    if (el.dataset.qi !== undefined) {
      const qi = Number(el.dataset.qi);
      const q = state.questions[qi];
      if (field === 'weight') q.weight = el.value === '' ? 0 : Number(el.value);
      else if (field === 'min_length') q.min_length = el.value === '' ? 0 : Math.max(0, Math.min(2000, Math.round(Number(el.value) || 0)));
      else if (field === 'partial_credit' || field === 'required' || field === 'options_inline' || field === 'no_shuffle') {
        q[field] = el.checked;
        if (field === 'required' && (q.kind === 'line' || q.kind === 'text')) {
          markDirty();
          renderQuestions();
          return;
        }
      } else if (field === 'accepted_raw') {
        q.accepted_answers = el.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 50);
      } else if (field === 'text_match') {
        q.text_match = el.value === 'contains' ? 'contains' : 'exact';
      } else q[field] = el.value;
      markDirty();
      updatePoints();
    }
  }

  function moveItem(list, from, to) {
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
  }

  function clearDragMarks() {
    document.querySelectorAll('.qe-dragging').forEach(el => el.classList.remove('qe-dragging'));
    document.querySelectorAll('.qe-drag-over').forEach(el => el.classList.remove('qe-drag-over'));
  }

  function onDragStart(e) {
    const qHandle = e.target.closest('.qe-drag');
    const oHandle = e.target.closest('.qe-opt-drag');
    if (qHandle) {
      const card = qHandle.closest('.qe-q');
      dragState = { type: 'question', qi: Number(card.dataset.qi) };
      card.classList.add('qe-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'question');
      return;
    }
    if (oHandle) {
      const opt = oHandle.closest('.qe-opt');
      const card = oHandle.closest('[data-qi]');
      dragState = { type: 'option', qi: Number(card.dataset.qi), oi: Number(opt.dataset.oi) };
      opt.classList.add('qe-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'option');
    }
  }

  function onDragOver(e) {
    if (!dragState) return;
    const card = e.target.closest('.qe-q');
    if (!card) return;
    if (dragState.type === 'question') {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      document.querySelectorAll('.qe-q.qe-drag-over').forEach(el => el.classList.remove('qe-drag-over'));
      if (Number(card.dataset.qi) !== dragState.qi) card.classList.add('qe-drag-over');
      return;
    }
    const opt = e.target.closest('.qe-opt');
    if (!opt || Number(card.dataset.qi) !== dragState.qi) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const scope = card.querySelectorAll('.qe-opt.qe-drag-over');
    scope.forEach(el => el.classList.remove('qe-drag-over'));
    if (Number(opt.dataset.oi) !== dragState.oi) opt.classList.add('qe-drag-over');
  }

  function onDrop(e) {
    if (!dragState) return;
    const card = e.target.closest('.qe-q');
    if (!card) return;
    e.preventDefault();
    if (dragState.type === 'question') {
      const target = Number(card.dataset.qi);
      if (target !== dragState.qi) moveItem(state.questions, dragState.qi, target);
    } else {
      const opt = e.target.closest('.qe-opt');
      if (!opt || Number(card.dataset.qi) !== dragState.qi) { clearDragMarks(); dragState = null; return; }
      const target = Number(opt.dataset.oi);
      const opts = state.questions[dragState.qi].options;
      if (target !== dragState.oi) {
        moveItem(opts, dragState.oi, target);
      }
    }
    dragState = null;
    clearDragMarks();
    markDirty();
    renderQuestions();
  }

  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'add-option') {
      const qi = Number(btn.dataset.qi);
      state.questions[qi].options.push({ id: null, text: '', description: '', is_correct: false, weight: 0, assets: [] });
      markDirty();
      renderAll();
      return;
    }
    if (act === 'del-option') {
      const qi = Number(btn.closest('[data-qi]').dataset.qi);
      const oi = Number(btn.dataset.oi);
      state.questions[qi].options.splice(oi, 1);
      markDirty();
      renderAll();
      return;
    }
    if (act === 'add-pair') {
      const qi = Number(btn.dataset.qi);
      const q = state.questions[qi];
      if (!Array.isArray(q.pairs)) q.pairs = [];
      if (q.pairs.length >= 20) return;
      q.pairs.push({ text: '', correct_index: null });
      markDirty();
      renderAll();
      return;
    }
    if (act === 'del-pair') {
      const qi = Number(btn.dataset.qi);
      const pi = Number(btn.dataset.pair);
      const q = state.questions[qi];
      if (!Array.isArray(q.pairs) || q.pairs.length <= 2) return;
      q.pairs.splice(pi, 1);
      syncPairBank(q);
      markDirty();
      renderAll();
      return;
    }
    if (act === 'del-question') {
      const qi = Number(btn.dataset.qi);
      if (!confirm('Удалить вопрос?')) return;
      state.questions.splice(qi, 1);
      markDirty();
      renderAll();
      return;
    }
    if (act === 'up' || act === 'down') {
      const qi = Number(btn.dataset.qi);
      const target = act === 'up' ? qi - 1 : qi + 1;
      if (target < 0 || target >= state.questions.length) return;
      moveItem(state.questions, qi, target);
      markDirty();
      renderAll();
      return;
    }
    if (act === 'upload') {
      const owner = btn.dataset.owner;
      pickFile(file => uploadAsset(owner, file));
      return;
    }
    if (act === 'del-asset') {
      deleteAsset(btn.dataset.owner, btn.dataset.asset);
      return;
    }
    if (act === 'del-cover') {
      deleteCover();
      return;
    }
    if (act === 'rotate-anon') {
      rotatePublicLink();
      return;
    }
    if (act === 'copy-anon') {
      const input = document.getElementById('qeAnonUrl');
      input.select();
      const done = () => showToast('Ссылка скопирована');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(input.value).then(done, () => { document.execCommand('copy'); done(); });
      } else {
        document.execCommand('copy');
        done();
      }
    }
  }

  function bind() {
    document.getElementById('qeName').addEventListener('input', e => {
      state.quiz.title = e.target.value;
      document.getElementById('qeBarTitle').textContent = e.target.value || 'Без названия';
      markDirty();
    });
    document.getElementById('qeDesc').addEventListener('input', e => {
      state.quiz.description = e.target.value;
      markDirty();
      if (!document.getElementById('qeDescPreview').hidden) renderPreview();
    });
    document.getElementById('qeDescPreviewBtn').addEventListener('click', () => {
      const box = document.getElementById('qeDescPreview');
      box.hidden = !box.hidden;
      renderPreview();
    });
    document.getElementById('qePass').addEventListener('input', e => {
      state.quiz.pass_percent = e.target.value === '' ? '' : Number(e.target.value);
      markDirty();
    });
    document.getElementById('qeAttempts').addEventListener('input', e => {
      state.quiz.max_attempts = e.target.value === '' ? '' : Number(e.target.value);
      markDirty();
    });
    document.getElementById('qeTime').addEventListener('input', e => {
      state.quiz.time_limit_min = e.target.value === '' ? 0 : Number(e.target.value);
      markDirty();
    });
    document.getElementById('qeRetry').addEventListener('input', e => {
      state.quiz.retry_cooldown_min = e.target.value === '' ? 0 : Number(e.target.value);
      markDirty();
    });
    document.getElementById('qeAccessCode').addEventListener('input', e => {
      state.quiz.access_code = e.target.value;
      markDirty();
    });
    ['qePublished', 'qeShuffleQ', 'qeShuffleO', 'qeShowResults', 'qeShowAnswers', 'qeStatsPublic', 'qeAnonymous'].forEach(id => {
      document.getElementById(id).addEventListener('change', e => {
        const map = {
          qePublished: 'is_published',
          qeShuffleQ: 'shuffle_questions',
          qeShuffleO: 'shuffle_options',
          qeShowResults: 'show_results',
          qeShowAnswers: 'show_answers',
          qeStatsPublic: 'stats_public',
          qeAnonymous: 'allow_anonymous',
        };
        state.quiz[map[id]] = e.target.checked;
        markDirty();
        if (id === 'qePublished' || id === 'qeAnonymous') renderAnon();
      });
    });
    document.getElementById('qeGradeScale').addEventListener('change', e => {
      state.quiz.grade_scale_id = e.target.value === '' ? '' : Number(e.target.value);
      markDirty();
    });
    document.getElementById('qeKindSeg').addEventListener('click', e => {
      const btn = e.target.closest('[data-kind]');
      if (!btn) return;
      if (state.quiz.kind === btn.dataset.kind) return;
      state.quiz.kind = btn.dataset.kind;
      markDirty();
      renderSide();
      renderQuestions();
    });
    document.getElementById('qeAddQuestion').addEventListener('click', () => {
      state.questions.push({
        id: null,
        kind: 'single',
        text: '',
        description: '',
        weight: 0,
        partial_credit: true,
        required: true,
        min_length: 0,
        options_inline: false,
        no_shuffle: false,
        text_match: 'exact',
        accepted_answers: [],
        pairs: [],
        assets: [],
        options: [
          { id: null, text: '', description: '', is_correct: true, weight: 0, assets: [] },
          { id: null, text: '', description: '', is_correct: false, weight: 0, assets: [] },
        ],
      });
      markDirty();
      renderAll();
    });
    document.getElementById('qeSaveBtn').addEventListener('click', save);
    document.getElementById('qeCoverFile').addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      if (file) uploadCover(file);
      e.target.value = '';
    });
    document.getElementById('qeAssetFile').addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      if (file) uploadAsset('quiz', file);
      e.target.value = '';
    });

    const wrap = document.getElementById('qeQuestions');
    wrap.addEventListener('dragstart', onDragStart);
    wrap.addEventListener('dragover', onDragOver);
    wrap.addEventListener('drop', onDrop);
    wrap.addEventListener('dragend', () => { dragState = null; clearDragMarks(); });
    wrap.addEventListener('change', e => {
      const cap = e.target.closest('[data-cap-asset]');
      if (cap) saveCaption(cap);
    });

    document.addEventListener('input', onField);
    document.addEventListener('change', onField);
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    });
    window.addEventListener('beforeunload', e => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = '';
    });
  }

  async function init() {
    if (!Number.isInteger(quizId) || quizId < 1) {
      showToast('Неверный адрес теста', true);
      return;
    }
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    bind();
    await loadGradeScales();
    await load();
  }

  init();
})();
