(async function () {
  'use strict';
  const API = location.origin;
  let studentId = 0;
  let data = null;
  let activeTab = 'entries';
  let facesLoaded = false;
  let facesData = null;

  const TABS = [
    { key: 'entries', label: 'Журнал', icon: 'book-open' },
    { key: 'shorts', label: 'Короткие сообщения', icon: 'zap' },
    { key: 'feedbacks', label: 'Обратная связь', icon: 'message-square-heart' },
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

  function tabCount(key) {
    if (key === 'entries') return data.entries.total;
    if (key === 'shorts') return data.shorts.total;
    if (key === 'feedbacks') return data.feedbacks.total;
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
      ${f.text ? `<div class="lesson-text">${esc(f.text)}</div>` : '<div class="lesson-text" style="color:var(--muted)">Без текста</div>'}
    </div>`).join('')}</div>${moreHint(data.feedbacks.total, items.length)}`;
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
      pane.innerHTML = facesHtml();
    } else if (activeTab === 'entries') {
      pane.innerHTML = entriesHtml();
    } else if (activeTab === 'shorts') {
      pane.innerHTML = shortsHtml();
    } else if (activeTab === 'feedbacks') {
      pane.innerHTML = feedbacksHtml();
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
        ${statCard('image', photoCount, 'Фотографий', 'photos')}
        ${statCard('scan-face', data.faces.found, 'Найдено лиц', 'faces')}
      </div>
      ${profileHtml(s.profile)}
      <div class="sp-section">
        <div class="sp-tabs" id="spTabs"></div>
        <div id="spPane"></div>
      </div>`;
    page.addEventListener('click', e => {
      const g = e.target.closest('[data-tab],[data-goto]');
      if (!g) return;
      const tab = g.dataset.tab || g.dataset.goto;
      if (tab && tab !== activeTab) {
        activeTab = tab;
        renderTabs();
        renderPane();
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
