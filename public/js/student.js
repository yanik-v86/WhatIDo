(async function () {
  'use strict';
  const API = location.origin;
  let studentId = 0;
  let data = null;
  let activeTab = 'entries';
  let facesLoaded = false;
  let facesData = null;
  let brokenFaces = null;
  let brokenFacesLoaded = false;
  let achTypes = [];
  let achTypesLoaded = false;
  let achEditId = null;

  const TABS = [
    { key: 'entries', label: 'Журнал', icon: 'book-open' },
    { key: 'ach', label: 'Достижения', icon: 'trophy' },
    { key: 'shorts', label: 'Короткие сообщения', icon: 'zap' },
    { key: 'feedbacks', label: 'Обратная связь', icon: 'message-square-heart' },
    { key: 'quizzes', label: 'Тесты', icon: 'clipboard-list' },
    { key: 'photos', label: 'Фото', icon: 'image' },
    { key: 'faces', label: 'Лица', icon: 'scan-face' },
  ];

  function hdr() {
    const t = sessionStorage.getItem('authToken');
    return t ? { 'X-Auth-Token': t } : {};
  }

  function sThumb(p) {
    if (typeof p === 'string' && p.startsWith('/uploads/.originals/')) return `${API}${p}`;
    if (typeof p === 'string' && p.startsWith('/uploads/')) return `${API}/uploads/thumb/${p.slice('/uploads/'.length)}`;
    return thumbSrc(p);
  }

  function photoFull(p) {
    if (!p) return '';
    return p.startsWith('/') ? `${API}${p}` : p;
  }

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'У';
    const a = parts[0].charAt(0);
    const b = parts.length > 1 ? parts[1].charAt(0) : (parts[0].length > 1 ? parts[0].charAt(1) : '');
    return (a + b).toUpperCase();
  }

  function fmtTs(v) {
    try { return v ? (fmtDateTime(v) || '') : ''; } catch { return ''; }
  }

  function fmtDateIso(v) {
    try { return v ? (fmtDateOnlyIso(v) || '') : ''; } catch { return ''; }
  }

  function aiBadge(status) {
    if (!status || status === 'none') return '';
    const map = { pending: 'В очереди', processing: 'Обработка', done: 'Готово', error: 'Ошибка', skipped: 'Без изменений', reverted: 'Откат' };
    const cls = ['done', 'error', 'skipped', 'reverted'].includes(status) ? ' ai-badge-' + status : '';
    return `<span class="ai-badge${cls}">${esc(map[status] || status)}</span>`;
  }

  function photoTile(path, cls, original) {
    if (original) {
      return `<div class="${cls || 'sp-thumb'} sp-stack" title="Обработано ИИ · наведите, чтобы увидеть оригинал">
        <img class="sp-stack-under" src="${esc(sThumb(original))}" data-img="${esc(photoFull(original))}" alt="Оригинал" loading="lazy">
        <img class="sp-stack-over" src="${esc(sThumb(path))}" data-img="${esc(photoFull(path))}" alt="" loading="lazy">
        <span class="sp-ai-tag">ИИ</span>
      </div>`;
    }
    return `<div class="${cls || 'sp-thumb'}" data-img="${esc(photoFull(path))}"><img src="${esc(sThumb(path))}" alt="" loading="lazy"></div>`;
  }

  function quizNum(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, '');
  }

  function emptyHtml(msg) {
    return `<div class="sp-empty">${esc(msg)}</div>`;
  }

  function moreHint(total, shown) {
    if (!total || total <= shown) return '';
    return `<p style="text-align:center;margin-top:14px;color:var(--muted);font-size:.8rem">Показаны последние ${shown} из ${total}</p>`;
  }

  function statCard(icon, num, label, goto) {
    return `<button type="button" class="sp-stat" data-goto="${goto}">
      <div class="sp-stat-ic"><i data-lucide="${icon}"></i></div>
      <div class="sp-stat-num">${num}</div>
      <div class="sp-stat-label">${esc(label)}</div>
    </button>`;
  }

  function achCount() {
    if (!data.achievements) return 0;
    if (typeof data.achievements.total === 'number') return data.achievements.total;
    return (data.achievements.items || []).length;
  }

  function tabCount(key) {
    if (key === 'entries') return data.entries.total;
    if (key === 'ach') return achCount();
    if (key === 'shorts') return data.shorts.total;
    if (key === 'feedbacks') return data.feedbacks.total;
    if (key === 'quizzes') return (data.quizzes && data.quizzes.total) || 0;
    if (key === 'photos') return data.photos.items.length + (data.photos.photo_path ? 1 : 0);
    if (key === 'faces') return data.faces.found;
    return 0;
  }

  function renderTabs() {
    const el = document.getElementById('spTabs');
    if (!el) return;
    el.innerHTML = TABS.map(t =>
      `<button type="button" class="sp-tab ${activeTab === t.key ? 'active' : ''}" data-tab="${t.key}"><i data-lucide="${t.icon}"></i> ${t.label} <span class="sp-tab-count">${tabCount(t.key)}</span></button>`
    ).join('');
    renderIcons();
  }

  function profileHtml(p) {
    if (!p) return '';
    const kv = [];
    const add = (k, v) => { if (v !== undefined && v !== null && String(v).trim() !== '') kv.push(`<div class="sp-kv"><span class="sp-kv-k">${esc(k)}</span><span class="sp-kv-v">${esc(v)}</span></div>`); };
    add('Роль', p.role);
    add('Статус', p.status);
    add('Заметка статуса', p.status_note);
    add('Город', p.city);
    add('Наставник', p.mentor);
    add('В обучении с', p.joined);
    const tags = Array.isArray(p.tags) ? p.tags.filter(Boolean) : [];
    const skills = Array.isArray(p.skills) ? p.skills : [];
    const contacts = Array.isArray(p.contacts) ? p.contacts : [];
    let html = '<div class="sp-section"><div class="sp-section-title"><i data-lucide="id-card"></i> Профиль</div>';
    if (kv.length) html += `<div class="sp-kv-grid">${kv.join('')}</div>`;
    if (p.bio) html += `<div class="sp-block"><div class="sp-block-label">О себе</div><div class="sp-text">${esc(p.bio)}</div></div>`;
    if (p.quote) html += `<div class="sp-block"><div class="sp-block-label">Цитата</div><div class="sp-quote">${esc(p.quote)}</div></div>`;
    if (tags.length) html += `<div class="sp-block"><div class="sp-block-label">Теги</div><div class="sp-tags">${tags.map(t => `<span class="sp-tag">${esc(t)}</span>`).join('')}</div></div>`;
    if (skills.length) {
      html += `<div class="sp-block"><div class="sp-block-label">Навыки</div><div class="sp-skills">${skills.map(sk => {
        const name = [sk.group, sk.name].filter(Boolean).join(' · ') || 'Навык';
        const raw = Number(sk.value);
        const val = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 0;
        const lvl = sk.level ? esc(sk.level) : val + '%';
        return `<div class="sp-skill"><div class="sp-skill-top"><span class="sp-skill-name">${esc(name)}</span><span class="sp-skill-val">${lvl}</span></div><div class="sp-skill-bar"><div class="sp-skill-fill" style="width:${val}%"></div></div></div>`;
      }).join('')}</div></div>`;
    }
    if (contacts.length) {
      html += `<div class="sp-block"><div class="sp-block-label">Контакты</div><div class="sp-links">${contacts.map(c => {
        const href = typeof c.href === 'string' ? c.href : '';
        const safe = /^(https?:\/\/|mailto:|tel:)/i.test(href) ? href : '';
        const icon = /^[a-z0-9-]{2,40}$/i.test(c.icon || '') ? c.icon : '';
        const inner = `${icon ? `<i data-lucide="${icon}"></i>` : '<i data-lucide="link"></i>'} ${esc(c.label || href || 'Контакт')}`;
        return safe
          ? `<a class="sp-link" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
          : `<span class="sp-link">${inner}</span>`;
      }).join('')}</div></div>`;
    }
    if (!kv.length && !p.bio && !p.quote && !tags.length && !skills.length && !contacts.length) {
      html += `<div class="sp-empty">Профиль не заполнен — данные заполняются кнопкой «Данные» на странице «Ученики».</div>`;
    }
    return html + '</div>';
  }

  function entriesHtml() {
    const items = data.entries.items;
    if (!items.length) return emptyHtml('Записей в журнале пока нет');
    return `<div class="sp-list cards-3">${items.map(e => {
      const photos = (e.photos || []).filter(p => p.photo_path !== e.photo_path).map(p => photoTile(p.photo_path));
      if (e.photo_path) photos.unshift(photoTile(e.photo_path, null, e.photo_original_path));
      return `<div class="lesson-item">
        <div class="lesson-item-head">
          <span class="lesson-when">${esc(fmtTs(e.created_at))}</span>
          ${e.module_name ? `<span class="lesson-badge">${esc(e.module_name)}</span>` : ''}
          ${e.group_name ? `<span class="lesson-group">${esc(e.group_name)}</span>` : ''}
          ${aiBadge(e.ai_status)}
        </div>
        ${e.description ? `<div class="lesson-text">${esc(e.description)}</div>` : ''}
        ${photos.length ? `<div class="sp-entry-photos">${photos.join('')}</div>` : ''}
      </div>`;
    }).join('')}</div>${moreHint(data.entries.total, items.length)}`;
  }

  function shortsHtml() {
    const items = data.shorts.items;
    if (!items.length) return emptyHtml('Коротких сообщений нет');
    return `<div class="sp-list">${items.map(s => `<div class="lesson-item">
      <div class="lesson-item-head">
        ${s.lesson_date ? `<span class="lesson-when">${esc(fmtDateIso(s.lesson_date))}</span>` : ''}
        ${s.topic ? `<span class="lesson-topic">${esc(s.topic)}</span>` : ''}
        ${s.used ? '<span class="ai-badge ai-badge-done">Использовано</span>' : ''}
        ${(s.author_name || s.author_username) ? `<span class="lesson-author">${esc(s.author_name || s.author_username)}</span>` : ''}
      </div>
      <div class="lesson-text">${esc(s.message)}</div>
    </div>`).join('')}</div>${moreHint(data.shorts.total, items.length)}`;
  }

  function feedbacksHtml() {
    const items = data.feedbacks.items;
    if (!items.length) return emptyHtml('Обратной связи по ученику нет');
    return `<div class="sp-list">${items.map(f => `<div class="lesson-item">
      <div class="lesson-item-head">
        ${f.feedback_date ? `<span class="lesson-when">${esc(fmtDateIso(f.feedback_date))}</span>` : ''}
        ${f.topic ? `<span class="lesson-topic">${esc(f.topic)}</span>` : ''}
        ${f.group_name ? `<span class="lesson-group">${esc(f.group_name)}</span>` : ''}
        ${f.sent_at ? '<span class="ai-badge ai-badge-sent">Отправлено</span>' : aiBadge(f.ai_status)}
      </div>
      ${f.text ? `<div class="lesson-text">${linkifyTextHtml(f.text)}</div>` : '<div class="lesson-text" style="color:var(--muted)">Без текста</div>'}
    </div>`).join('')}</div>${moreHint(data.feedbacks.total, items.length)}`;
  }

  function quizzesHtml() {
    const q = data.quizzes || { items: [], total: 0 };
    const items = q.items || [];
    if (!items.length) return emptyHtml('Тесты и опросы не проходились');
    const cards = items.map(it => {
      const graded = it.kind === 'test';
      const badge = graded && it.passed != null
        ? (it.passed
          ? '<span class="ai-badge ai-badge-done">Пройден</span>'
          : '<span class="ai-badge ai-badge-error">Не пройден</span>')
        : '';
      const score = it.show_results
        ? `<div class="sp-quiz-score"><b>${quizNum(it.score)}</b> <span class="sp-quiz-of">/ ${quizNum(it.max_score)}</span>${graded ? ` <span class="sp-quiz-pct">${quizNum(it.percent)}%</span>` : ''}${it.grade ? ` <span class="sp-quiz-grade">${esc(it.grade.label)}</span>` : ''}</div>`
        : '<div class="sp-quiz-score muted">Результат скрыт автором</div>';
      return `<div class="sp-quiz">
        <div class="sp-quiz-head">
          <div>
            <div class="sp-quiz-title">${esc(it.title || 'Без названия')}</div>
            <div class="sp-quiz-meta">${graded ? 'Тест' : 'Опрос'}${it.finished_at ? ` · ${esc(fmtTs(it.finished_at))}` : ''}</div>
          </div>
          ${badge}
        </div>
        ${score}
        ${quizAnswersHtml(it)}
      </div>`;
    }).join('');
    return `<div class="sp-list">${cards}</div>${moreHint(q.total, items.length)}`;
  }

  function quizAnswersHtml(it) {
    const answers = it.answers || [];
    if (!answers.length) return '';
    const graded = it.kind === 'test' && it.revealed;
    const rows = answers.map(a => {
      const hasRows = Array.isArray(a.rows) && a.rows.length;
      const opts = hasRows ? '' : (a.selected || []).map(o => {
        let cls = '';
        let mark = '';
        if (graded) {
          const ok = o.is_correct === true;
          cls = ok ? ' ok' : ' bad';
          mark = `<i data-lucide="${ok ? 'check' : 'x'}"></i>`;
        }
        return `<span class="sp-quiz-opt${cls}">${mark}<span>${esc(o.text || '—')}</span></span>`;
      }).join('');
      const pairs = hasRows ? `<table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:.8rem">${a.rows.map(row => {
        const ok = row.is_correct === true;
        const bad = row.is_correct === false;
        const mark = ok || bad ? `<i data-lucide="${ok ? 'check' : 'x'}"></i>` : '';
        const cls = ok ? ' ok' : bad ? ' bad' : '';
        const chosen = row.option_id == null ? 'Без ответа' : (row.option_text || '—');
        const correct = bad && row.correct_text ? `<div class="sp-quiz-correct">Верно: ${esc(row.correct_text)}</div>` : '';
        return `<tr><td style="padding:5px 10px 5px 0;border-bottom:1px solid var(--border);font-weight:600;vertical-align:top">${esc(row.text || '')}</td><td style="padding:5px 0;border-bottom:1px solid var(--border);vertical-align:top"><span class="sp-quiz-opt${cls}">${mark}<span>${esc(chosen)}</span></span>${correct}</td></tr>`;
      }).join('')}</table>` : '';
      const free = hasRows ? '' : (a.text_answer
        ? `<div class="sp-quiz-free">${esc(a.text_answer)}</div>`
        : (a.selected && a.selected.length ? '' : '<div class="sp-quiz-free muted">Без ответа</div>'));
      const correct = graded && a.correct && a.correct.length && a.is_correct !== true
        ? `<div class="sp-quiz-correct">Верно: ${a.correct.map(o => esc(o.text)).join(', ')}</div>`
        : '';
      const pts = graded && Number(a.max_score) > 0
        ? `<span class="sp-quiz-pts">${quizNum(a.score)} / ${quizNum(a.max_score)}</span>`
        : '';
      return `<div class="sp-quiz-q">
        <div class="sp-quiz-q-head"><span class="sp-quiz-q-text">${esc(a.text || 'Вопрос удалён')}</span>${pts}</div>
        ${opts ? `<div class="sp-quiz-opts">${opts}</div>` : ''}
        ${pairs}
        ${free}${correct}
      </div>`;
    }).join('');
    return `<details class="sp-quiz-details"><summary>Варианты ответов (${answers.length})</summary>${rows}</details>`;
  }

  function photosHtml() {
    const main = data.photos.photo_path;
    const items = (data.photos.items || []).filter(p => p.photo_path !== main);
    if (!main && !items.length) return emptyHtml('Фотографий нет');
    const tiles = [];
    if (main) tiles.push(photoTile(main, 'sp-photo'));
    items.forEach(p => tiles.push(photoTile(p.photo_path, 'sp-photo')));
    return `<div class="sp-photos">${tiles.join('')}</div>`;
  }

  function facesHtml() {
    if (!facesData) return '';
    const found = facesData.photos || [];
    const similar = facesData.similar || [];
    let html = '';
    if (found.length) {
      html += `<div class="sp-block-label">Найдены на фото (${found.length})</div><div class="sp-photos">${found.map(f => {
        const cap = f.manual ? 'вручную' : (f.confidence != null ? Math.round(Number(f.confidence) * 100) + '%' : '');
        return `<figure class="sp-face">${photoTile(f.path, 'sp-photo', f.photo_original_path)}<figcaption class="sp-face-cap">${esc(f.group_name || '')}${cap ? ` · <b>${esc(cap)}</b>` : ''}</figcaption></figure>`;
      }).join('')}</div>`;
    }
    if (similar.length) {
      html += `<div class="sp-block-label" style="margin-top:20px">Похожие лица без привязки (${similar.length})</div><div class="sp-photos">${similar.map(f => {
        const cap = f.score != null ? Math.round(Number(f.score) * 100) + '%' : '';
        return `<figure class="sp-face">${photoTile(f.path, 'sp-photo', f.photo_original_path)}<figcaption class="sp-face-cap">${esc(f.group_name || '')}${cap ? ` · <b>${esc(cap)}</b>` : ''}</figcaption></figure>`;
      }).join('')}</div>`;
    }
    const broken = (brokenFaces && brokenFaces.broken) || [];
    if (broken.length) {
      const admin = typeof isAdmin === 'function' && isAdmin();
      html += `<div class="sp-block-label" style="margin-top:20px;color:var(--danger)">Битые ссылки на фото (${broken.length}) — файл не найден</div><div class="sp-photos">${broken.map(f => {
        return `<figure class="sp-face sp-face-broken"><div class="sp-broken-tile" data-img="${esc(photoFull(f.photo_path))}"><div class="sp-broken-icon"><i data-lucide="image-off"></i></div><div class="sp-broken-name">${esc(f.photo_path)}</div></div><figcaption class="sp-face-cap">${esc(f.group_name || '')} · ${f.table === 'student_face_refs' ? 'эталон лица' : 'найденное лицо'}${admin ? ` <button type="button" class="icon-btn danger" data-broken-del="${f.table}:${f.id}" title="Удалить битую ссылку"><i data-lucide="trash-2"></i></button>` : ''}</figcaption></figure>`;
      }).join('')}</div>`;
      if (admin) {
        html += `<div style="margin-top:10px"><button type="button" class="btn-danger" id="spBrokenClearBtn">Удалить все битые ссылки этого ученика (${broken.length})</button></div>`;
      }
    }
    if (!html) html = emptyHtml('Фото с распознанным лицом не найдены');
    return html;
  }

  function renderPane() {
    const pane = document.getElementById('spPane');
    if (!pane) return;
    if (activeTab === 'faces') {
      if (!facesLoaded) {
        pane.innerHTML = '<div class="sp-loading"><i data-lucide="loader-circle"></i> Загрузка…</div>';
        renderIcons();
        loadFaces();
        return;
      }
      if (!brokenFacesLoaded) {
        loadBrokenFaces();
      }
      pane.innerHTML = facesHtml();
    } else if (activeTab === 'entries') {
      pane.innerHTML = entriesHtml();
    } else if (activeTab === 'ach') {
      ensureAchTypes();
      pane.innerHTML = achievementsHtml();
      bindAch();
    } else if (activeTab === 'shorts') {
      pane.innerHTML = shortsHtml();
    } else if (activeTab === 'feedbacks') {
      pane.innerHTML = feedbacksHtml();
    } else if (activeTab === 'quizzes') {
      pane.innerHTML = quizzesHtml();
    } else if (activeTab === 'photos') {
      pane.innerHTML = photosHtml();
    }
    renderIcons();
  }

  async function loadFaces() {
    try {
      const res = await fetch(`${API}/api/students/${studentId}/face-photos`, { headers: hdr() });
      facesData = res.ok ? await res.json() : { photos: [], similar: [] };
    } catch {
      facesData = { photos: [], similar: [] };
    }
    facesLoaded = true;
    if (activeTab === 'faces') renderPane();
  }

  async function loadBrokenFaces() {
    try {
      const res = await fetch(`${API}/api/students/${studentId}/faces/broken`, { headers: hdr() });
      brokenFaces = res.ok ? await res.json() : { broken: [], total: 0 };
    } catch {
      brokenFaces = { broken: [], total: 0 };
    }
    brokenFacesLoaded = true;
    if (activeTab === 'faces') renderPane();
  }

  function achItemHtml(a) {
    return `<div class="sp-ach-item" data-ach-id="${a.id}">
      <div class="sp-ach-top">
        <span class="sp-ach-type"><i data-lucide="trophy"></i> ${esc(a.type_name)}</span>
        ${a.value ? `<span class="sp-ach-value">${esc(a.value)}</span>` : ''}
        <span class="sp-ach-date">
          ${a.achieved_at ? esc(fmtDateIso(a.achieved_at)) : ''}
          <button type="button" class="icon-btn" data-ach-edit="${a.id}" title="Редактировать"><i data-lucide="pencil"></i></button>
          <button type="button" class="icon-btn danger" data-ach-del="${a.id}" title="Удалить"><i data-lucide="trash-2"></i></button>
        </span>
      </div>
      ${a.note ? `<div class="sp-ach-note">${esc(a.note)}</div>` : ''}
    </div>`;
  }

  function achFormHtml() {
    return `<form class="sp-ach-form" id="spAchForm" hidden>
      <select id="spAchType"></select>
      <input id="spAchValue" maxlength="200" placeholder="Результат: 271 знак/мин, 1 место">
      <input type="date" id="spAchDate">
      <textarea id="spAchNote" maxlength="800" rows="2" placeholder="Комментарий (необязательно)"></textarea>
      <div class="sp-ach-acts">
        <button type="button" class="btn-primary ghost" id="spAchCancelBtn">Отмена</button>
        <button type="submit" class="btn-primary" id="spAchSaveBtn">Сохранить</button>
      </div>
    </form>`;
  }

  function achievementsHtml() {
    const list = (data.achievements && data.achievements.items) || [];
    return `<div class="sp-ach-head">
        <button type="button" class="btn-link" id="spAchAddBtn"><i data-lucide="plus"></i> Добавить достижение</button>
        ${achTypesLoaded ? (achTypes.length ? '<span class="sp-ach-hint">Типы достижений настраивает администратор (Настройки → Достижения)</span>' : '<span class="sp-ach-hint">Администратор ещё не добавил типы — он делает это в Настройки → Достижения</span>') : ''}
      </div>${achFormHtml()}${list.length ? `<div class="sp-ach-list" id="spAchList">${list.map(achItemHtml).join('')}</div>` : emptyHtml('Достижений пока нет')}`;
  }

  function achTypeForm(selected) {
    const act = achTypes.filter(t => t.is_active);
    const a = v => esc(String(v)).replace(/"/g, '&quot;');
    const opts = ['<option value="">Выберите тип…</option>']
      .concat(act.map(t => `<option value="${a(t.name)}"${selected === t.name ? ' selected' : ''}>${esc(t.name)}</option>`));
    if (selected && !act.some(t => t.name === selected)) {
      opts.push(`<option value="${a(selected)}" selected>${esc(selected)} (недоступен)</option>`);
    }
    return opts.join('');
  }

  function achFormOpen(rec) {
    const form = document.getElementById('spAchForm');
    if (!form) return;
    achEditId = rec ? rec.id : null;
    document.getElementById('spAchType').innerHTML = achTypeForm(rec ? rec.type_name : '');
    document.getElementById('spAchValue').value = rec ? (rec.value || '') : '';
    document.getElementById('spAchDate').value = rec ? (rec.achieved_at || '') : todayIso();
    document.getElementById('spAchNote').value = rec ? (rec.note || '') : '';
    form.hidden = false;
    document.getElementById('spAchType').focus();
  }

  function achFormClose() {
    const form = document.getElementById('spAchForm');
    if (form) form.hidden = true;
    achEditId = null;
  }

  async function ensureAchTypes() {
    if (achTypesLoaded) return;
    try {
      const res = await fetch(`${API}/api/achievement-types`, { headers: hdr() });
      const d = await res.json();
      achTypes = res.ok && Array.isArray(d.items) ? d.items : [];
      achTypesLoaded = true;
    } catch {
      achTypes = [];
    }
    if (activeTab === 'ach') renderPane();
  }

  function bindAch() {
    const addBtn = document.getElementById('spAchAddBtn');
    if (addBtn) addBtn.addEventListener('click', () => achFormOpen(null));
    const form = document.getElementById('spAchForm');
    if (!form) return;
    form.addEventListener('submit', onAchSubmit);
    document.getElementById('spAchCancelBtn').addEventListener('click', achFormClose);
    const list = document.getElementById('spAchList');
    if (list) {
      list.addEventListener('click', async e => {
        const items = (data.achievements && data.achievements.items) || [];
        const edit = e.target.closest('[data-ach-edit]');
        if (edit) {
          const rec = items.find(x => String(x.id) === edit.dataset.achEdit);
          if (rec) achFormOpen(rec);
          return;
        }
        const del = e.target.closest('[data-ach-del]');
        if (del) {
          const rec = items.find(x => String(x.id) === del.dataset.achDel);
          if (!rec) return;
          if (!confirm(`Удалить «${rec.type_name}${rec.value ? ' — ' + rec.value : ''}»?`)) return;
          try {
            const res = await fetch(`${API}/api/students/${studentId}/achievements/${rec.id}`, { method: 'DELETE', headers: hdr() });
            if (!res.ok) throw new Error('delete failed');
            showToast('Достижение удалено');
            await refreshAch();
          } catch {
            showToast('Не удалось удалить достижение', true);
          }
        }
      });
    }
  }

  async function onAchSubmit(e) {
    e.preventDefault();
    const typeName = document.getElementById('spAchType').value.trim();
    if (!typeName) { showToast('Выберите тип достижения', true); return; }
    const body = {
      type_name: typeName,
      value: document.getElementById('spAchValue').value.trim(),
      achieved_at: document.getElementById('spAchDate').value || null,
      note: document.getElementById('spAchNote').value.trim(),
    };
    const btn = document.getElementById('spAchSaveBtn');
    btn.disabled = true;
    try {
      const url = achEditId
        ? `${API}/api/students/${studentId}/achievements/${achEditId}`
        : `${API}/api/students/${studentId}/achievements`;
      const res = await fetch(url, {
        method: achEditId ? 'PUT' : 'POST',
        headers: { ...hdr(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Не удалось сохранить достижение');
      }
      showToast(achEditId ? 'Достижение обновлено' : 'Достижение добавлено');
      achFormClose();
      await refreshAch();
    } catch (err) {
      showToast(err.message || 'Не удалось сохранить достижение', true);
    } finally {
      btn.disabled = false;
    }
  }

  async function refreshAch() {
    try {
      const res = await fetch(`${API}/api/students/${studentId}/achievements`, { headers: hdr() });
      if (res.ok) {
        const d = await res.json();
        data.achievements = { items: d.items || [], total: typeof d.total === 'number' ? d.total : (d.items || []).length };
      }
    } catch {}
    renderTabs();
    if (activeTab === 'ach') renderPane();
  }

  async function downloadProfile() {
    const btn = document.getElementById('spDownloadBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch(`${API}/api/export/student?name=${encodeURIComponent(data.student.name)}`, { headers: hdr() });
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${data.student.name}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      showToast('Не удалось сформировать профиль', true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderPage() {
    const s = data.student;
    const photoCount = data.photos.items.length + (data.photos.photo_path ? 1 : 0);
    const avatar = s.photo_path
      ? `<button type="button" class="sp-avatar" data-img="${esc(photoFull(s.photo_path))}" title="Увеличить фото"><img src="${esc(sThumb(s.photo_path))}" alt=""></button>`
      : `<div class="sp-avatar empty"><span>${esc(initials(s.name))}</span></div>`;
    const page = document.getElementById('studentPage');
    page.innerHTML = `
      <div class="sp-top">
        <a class="sp-back" href="students.html"><i data-lucide="arrow-left"></i> Все ученики</a>
        <div class="sp-hero-actions">
          <button type="button" class="btn-link" id="spDownloadBtn" title="Скачать ZIP-профиль: данные, фото и работы"><i data-lucide="download"></i> Скачать профиль</button>
        </div>
      </div>
      <div class="sp-hero">
        ${avatar}
        <div class="sp-hero-main">
          <h2 class="sp-name">${esc(s.name)}</h2>
          <div class="sp-badges">
            ${s.group_name ? `<span class="sp-chip accent"><i data-lucide="users"></i> ${esc(s.group_name)}</span>` : '<span class="sp-chip"><i data-lucide="user-x"></i> Без группы</span>'}
            ${data.faces.refs ? `<span class="sp-chip"><i data-lucide="scan-face"></i> Эталонов лиц: ${data.faces.refs}</span>` : ''}
          </div>
          <div class="sp-meta">
            ${s.created_at ? `<span><i data-lucide="calendar-plus"></i> В системе с ${esc(fmtDateLong(s.created_at))}</span>` : ''}
            <span><i data-lucide="book-open"></i> Записей: ${data.entries.total}</span>
            <span><i data-lucide="message-square-heart"></i> Отзывов: ${data.feedbacks.total}</span>
          </div>
        </div>
      </div>
      <div class="sp-stats">
        ${statCard('book-open', data.entries.total, 'Записей в журнале', 'entries')}
        ${statCard('zap', data.shorts.total, 'Коротких сообщений', 'shorts')}
        ${statCard('message-square-heart', data.feedbacks.total, 'Отзывов', 'feedbacks')}
        ${statCard('clipboard-list', (data.quizzes && data.quizzes.total) || 0, 'Пройдено тестов', 'quizzes')}
        ${statCard('image', photoCount, 'Фотографий', 'photos')}
        ${statCard('scan-face', data.faces.found, 'Найдено лиц', 'faces')}
      </div>
      ${profileHtml(s.profile)}
      <div class="sp-section">
        <div class="sp-tabs" id="spTabs"></div>
        <div id="spPane"></div>
      </div>`;
    page.addEventListener('click', async e => {
      const g = e.target.closest('[data-tab],[data-goto]');
      if (!g) return;
      const tab = g.dataset.tab || g.dataset.goto;
      if (tab && tab !== activeTab) {
        activeTab = tab;
        renderTabs();
        renderPane();
      }
    });
    page.addEventListener('click', async e => {
      const del = e.target.closest('[data-broken-del]');
      if (del) {
        const parts = del.dataset.brokenDel.split(':');
        const table = parts[0];
        const id = parseInt(parts[1], 10);
        if (!confirm(`Удалить битую ссылку на фото «${table}:${id}»?`)) return;
        try {
          const url = table === 'student_face_refs'
            ? `${API}/api/students/${studentId}/face-refs/${id}/broken`
            : `${API}/api/photo-faces/${id}/broken`;
          const res = await fetch(url, { method: 'DELETE', headers: hdr() });
          if (!res.ok) throw new Error('delete failed');
          showToast('Битую ссылку удалено');
          brokenFacesLoaded = false;
          if (activeTab === 'faces') renderPane();
        } catch {
          showToast('Не удалось удалить битую ссылку', true);
        }
        return;
      }
      const clear = e.target.closest('#spBrokenClearBtn');
      if (clear) {
        if (!confirm(`Удалить все битые ссылки на фото этого ученика (${brokenFaces.total})?`)) return;
        try {
          const res = await fetch(`${API}/api/faces/cleanup`, {
            method: 'POST',
            headers: { ...hdr(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ student_id: studentId, limit: 5000 }),
          });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(d.error || 'cleanup failed');
          showToast(`Удалено битых ссылок: ${d.deleted || 0}`);
          brokenFacesLoaded = false;
          if (activeTab === 'faces') renderPane();
        } catch {
          showToast('Не удалось выполнить пакетную очистку', true);
        }
      }
    });
    document.getElementById('spDownloadBtn').addEventListener('click', downloadProfile);
    renderTabs();
    renderPane();
    renderIcons();
  }

  function renderError(msg) {
    const page = document.getElementById('studentPage');
    page.innerHTML = `<div class="sp-top"><a class="sp-back" href="students.html"><i data-lucide="arrow-left"></i> Все ученики</a></div><div class="sp-error">${esc(msg)}</div>`;
    renderIcons();
  }

  if (!(await checkAuth())) return;
  buildSidebar('students');
  document.getElementById('imgModal').addEventListener('click', e => e.currentTarget.classList.remove('open'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') document.getElementById('imgModal').classList.remove('open');
  });
  studentId = parseInt(new URLSearchParams(location.search).get('id'), 10) || 0;
  if (!studentId) { renderError('Ученик не указан'); return; }
  try {
    const res = await fetch(`${API}/api/students/${studentId}/overview`, { headers: hdr() });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      renderError(err.error || 'Не удалось загрузить данные ученика');
      return;
    }
    data = await res.json();
    document.title = `${data.student.name} — Админ-панель`;
    renderPage();
  } catch {
    renderError('Не удалось загрузить данные ученика');
  }
})();
