(async function() {
  'use strict';
  let digests = [];
  let editingId = null;
  let saving = false;
  let query = '';
  let digestLoaded = false;
  let previewPath = null;
  let previewRemoved = false;
  let previewFile = null;
  let digestImages = [];
  let activeDigestId = null;
  let digestNavObserver = null;
  let deletedMode = false;
  let cardsView = false;
  const DRAFT_KEY = 'whatido:digest:draft';
  const VIEW_KEY = 'whatido:digest:view';

  function draftPayload() {
    const titleEl = document.getElementById('digestTitle');
    const bodyEl = document.getElementById('digestBody');
    const pinnedEl = document.getElementById('digestPinned');
    const postAtEl = document.getElementById('digestPostAt');
    const hideAtEl = document.getElementById('digestHideAt');
    return {
      title: titleEl ? titleEl.value : '',
      body: bodyEl ? bodyEl.value : '',
      isPinned: pinnedEl ? pinnedEl.checked : false,
      postAt: postAtEl ? postAtEl.value : '',
      hideAt: hideAtEl ? hideAtEl.value : '',
      previewPath: previewPath || null
    };
  }

  function persistDraft() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draftPayload())); } catch (e) {}
  }

  function restoreDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return;
      const titleEl = document.getElementById('digestTitle');
      const bodyEl = document.getElementById('digestBody');
      const pinnedEl = document.getElementById('digestPinned');
      const postAtEl = document.getElementById('digestPostAt');
      const hideAtEl = document.getElementById('digestHideAt');
      let restored = false;
      if (titleEl && d.title != null) titleEl.value = d.title;
      if (bodyEl && d.body != null) bodyEl.value = d.body;
      if (pinnedEl && d.isPinned != null) pinnedEl.checked = !!d.isPinned;
      if (postAtEl && d.postAt != null) postAtEl.value = d.postAt;
      if (hideAtEl && d.hideAt != null) hideAtEl.value = d.hideAt;
      previewPath = d.previewPath || null;
      showPreview(previewPath);
      restored = !!(d.title || d.body || d.postAt || d.hideAt || previewPath || d.isPinned);
      return restored;
    } catch { return false; }
  }

  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
  }

  function hasDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw);
      return Boolean(d && (d.title || d.body || d.postAt || d.hideAt || d.previewPath || d.isPinned));
    } catch { return false; }
  }

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function digestInitial(name) {
    const s = String(name || '').trim();
    return s ? s.charAt(0).toUpperCase() : '?';
  }

  function digestCardHtml(d) {
    const admin = isAdmin();
    const mine = currentUser && d.author_id === currentUser.id;
    const canEdit = admin || mine;
    const pinned = !!d.is_pinned;
    const deleted = !!d.deleted_at;
    const nowTs = Date.now();
    const postFuture = d.post_at && new Date(d.post_at).getTime() > nowTs;
    const hidden = d.hide_at && new Date(d.hide_at) <= nowTs;

    const badges = [];
    if (deleted) {
      badges.push('<span class="digest-badge deleted"><i data-lucide="trash-2"></i>Удалено</span>');
    } else {
      if (pinned) badges.push('<span class="digest-badge"><i data-lucide="pin"></i>Закреплено</span>');
      if (postFuture) badges.push('<span class="digest-badge scheduled"><i data-lucide="clock"></i>Запланировано на ' + esc(fmtDateTimeY(d.post_at)) + '</span>');
      if (hidden) badges.push('<span class="digest-badge dim"><i data-lucide="eye-off"></i>Скрыто</span>');
      else if (d.hide_at) badges.push('<span class="digest-badge dim"><i data-lucide="clock"></i>Скроется ' + esc(fmtDateTimeY(d.hide_at)) + '</span>');
    }

    const metaHtml = '<div class="digest-meta">' +
      '<span class="digest-avatar" aria-hidden="true">' + esc(digestInitial(d.author_name)) + '</span>' +
      '<div class="digest-meta-text">' +
        '<span class="digest-author">' + esc(d.author_name || '—') + '</span>' +
        '<span class="digest-date"><i data-lucide="calendar"></i>' + esc(fmtDateTimeY(d.published_at || d.created_at)) + '</span>' +
      '</div>' +
    '</div>';

    const coverMeta = cardsView && d.preview_path ? metaHtml : '';
    const cover = d.preview_path
      ? '<div class="digest-cover"><button type="button" data-img="' + esc(d.preview_path) + '" title="Открыть обложку"><img src="' + esc(thumbSrc(d.preview_path)) + '" alt="' + esc(d.title) + '" loading="lazy" decoding="async"></button>' + coverMeta + '</div>'
      : '';

    const images = Array.isArray(d.images) ? d.images : [];
    let galleryHtml = '';
    if (images.length) {
      galleryHtml = '<div class="digest-gallery">' + images.slice(0, 4).map(function(img, i) {
        const more = (i === 3 && images.length > 4) ? '<span class="digest-more">+' + (images.length - 4) + '</span>' : '';
        return '<button type="button" class="digest-shot" data-img="' + esc(img.path) + '" title="' + esc(img.name || '') + '" aria-label="' + esc(img.name || '') + '">' +
          '<img src="' + esc(thumbSrc(img.path)) + '" alt="' + esc(img.name || '') + '" loading="lazy" decoding="async">' +
          more +
        '</button>';
      }).join('') + '</div>';
    }

    const actions = [];
    if (deleted) {
      actions.push('<button type="button" class="digest-act" title="Восстановить" data-action="restore" data-id="' + d.id + '"><i data-lucide="rotate-ccw"></i>Восстановить</button>');
      actions.push('<button type="button" class="digest-act danger" title="Удалить навсегда" data-action="permanent" data-id="' + d.id + '"><i data-lucide="trash-2"></i>Удалить навсегда</button>');
    } else {
      if (admin) {
        actions.push('<button type="button" class="digest-act' + (pinned ? ' is-pinned' : '') + '" title="' + (pinned ? 'Открепить' : 'Закрепить') + '" data-action="pin" data-id="' + d.id + '" data-pin="' + (pinned ? '0' : '1') + '"><i data-lucide="pin"></i>' + (pinned ? 'Открепить' : 'Закрепить') + '</button>');
      }
      if (canEdit) {
        actions.push('<button type="button" class="digest-act" title="Изменить" data-action="edit" data-id="' + d.id + '"><i data-lucide="pencil"></i>Изменить</button>');
        actions.push('<button type="button" class="digest-act danger" title="Удалить" data-action="delete" data-id="' + d.id + '"><i data-lucide="trash-2"></i>Удалить</button>');
      }
    }

    const bodyText = d.body || '';
    const longBody = bodyText.length > 600;
    const bodyHtml = '<div class="digest-body' + (longBody ? ' clamp' : '') + '">' + esc(bodyText) + '</div>' +
      (longBody ? '<button type="button" class="digest-body-toggle" data-action="toggle-body" data-id="' + d.id + '"><span class="digest-toggle-label">Читать полностью</span><i data-lucide="chevron-down"></i></button>' : '');

    const createdTs = d.created_at ? new Date(d.created_at).getTime() : 0;
    const updatedTs = d.updated_at ? new Date(d.updated_at).getTime() : 0;
    const edited = createdTs && updatedTs && updatedTs - createdTs > 60000;
    const note = deleted
      ? '<span class="digest-foot-note"><i data-lucide="trash-2"></i>Удалено ' + esc(fmtDateTimeY(d.deleted_at)) + '</span>'
      : (edited ? '<span class="digest-foot-note"><i data-lucide="pencil"></i>Изменено ' + esc(fmtDateTimeY(d.updated_at)) + '</span>' : '');
    const footHtml = (note || actions.length)
      ? '<footer class="digest-foot">' + note + '<div class="digest-actions">' + actions.join('') + '</div></footer>'
      : '';

    return '<article class="digest-card' + (pinned ? ' pinned' : '') + (hidden ? ' digest-hidden' : '') + (deleted ? ' is-deleted' : '') + '" data-id="' + d.id + '">' +
      (cardsView ? cover : '') +
      '<div class="digest-card-top">' +
        (badges.length ? '<div class="digest-badges">' + badges.join('') + '</div>' : '') +
        '<h3 class="digest-title">' + esc(d.title) + '</h3>' +
        (cardsView && d.preview_path ? '' : metaHtml) +
      '</div>' +
      '<div class="digest-main">' +
        (cardsView ? '' : cover) +
        '<div class="digest-content">' + bodyHtml + galleryHtml + '</div>' +
      '</div>' +
      footHtml +
    '</article>';
  }

  function filterDigests() {
    const q = query.trim().toLowerCase();
    if (!q) return digests;
    return digests.filter(function(d) {
      return (d.title || '').toLowerCase().includes(q) ||
        (d.body || '').toLowerCase().includes(q) ||
        (d.author_name || '').toLowerCase().includes(q);
    });
  }

  function updateCountInfo(list) {
    const el = document.getElementById('digestCount');
    if (!el) return;
    const label = deletedMode ? 'Удалённых' : 'Сообщений';
    el.textContent = query.trim()
      ? 'Найдено: ' + list.length + ' из ' + digests.length
      : (digests.length ? label + ': ' + digests.length : '');
  }

  function digestNavItemHtml(d) {
    const pinned = !!d.is_pinned;
    const deleted = !!d.deleted_at;
    return '<button type="button" class="digest-nav-item' + (pinned && !deleted ? ' is-pinned' : '') + (deleted ? ' is-deleted' : '') + '" data-scroll="' + d.id + '">' +
      '<span class="digest-nav-title">' + (deleted ? '<i data-lucide="trash-2"></i>' : (pinned ? '<i data-lucide="pin"></i>' : '')) + esc(d.title) + '</span>' +
      '<span class="digest-nav-date">' + esc(fmtDateTimeY(d.deleted_at || d.published_at || d.created_at)) + '</span>' +
    '</button>';
  }

  function setActiveDigestNav(id, scrollIntoView) {
    activeDigestId = id;
    const items = document.querySelectorAll('#digestNav [data-scroll]');
    items.forEach(function(el) {
      const on = Number(el.dataset.scroll) === id;
      el.classList.toggle('active', on);
      if (on && scrollIntoView) {
        const box = el.parentElement;
        if (box) {
          const top = el.offsetTop - box.clientHeight / 2 + el.offsetHeight / 2;
          box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        }
      }
    });
  }

  function observeDigestCards() {
    if (digestNavObserver) { digestNavObserver.disconnect(); digestNavObserver = null; }
    const cards = document.querySelectorAll('#digestList .digest-card');
    if (!cards.length || typeof IntersectionObserver === 'undefined') return;
    digestNavObserver = new IntersectionObserver(function(entries) {
      const visible = entries.filter(function(e) { return e.isIntersecting; });
      if (!visible.length) return;
      visible.sort(function(a, b) { return a.boundingClientRect.top - b.boundingClientRect.top; });
      setActiveDigestNav(Number(visible[0].target.dataset.id), false);
    }, { rootMargin: '-15% 0px -65% 0px', threshold: 0 });
    cards.forEach(function(c) { digestNavObserver.observe(c); });
  }

  function renderDigestNav(list) {
    const el = document.getElementById('digestNav');
    if (!el) return;
    if (!list.length) {
      if (digestNavObserver) { digestNavObserver.disconnect(); digestNavObserver = null; }
      el.innerHTML = '<div class="digest-nav-empty">' + (digests.length ? 'Ничего не найдено' : (deletedMode ? 'Удалённых нет' : 'Сообщений пока нет')) + '</div>';
      activeDigestId = null;
      return;
    }
    el.innerHTML = list.map(digestNavItemHtml).join('');
    const ids = list.map(function(d) { return d.id; });
    setActiveDigestNav(ids.indexOf(activeDigestId) === -1 ? list[0].id : activeDigestId, false);
    observeDigestCards();
  }

  function renderDigests() {
    const el = document.getElementById('digestList');
    if (!el) return;
    if (!digestLoaded) return;
    const list = filterDigests();
    updateCountInfo(list);
    if (!digests.length) {
      if (deletedMode) {
        el.innerHTML = '<div class="digest-empty"><i data-lucide="trash-2"></i>' +
          '<p>Удалённых сообщений нет</p>' +
          '<p class="sub">Здесь появятся сообщения, удалённые в корзину.</p></div>';
        renderDigestNav([]);
        renderIcons();
        return;
      }
      el.innerHTML = '<div class="digest-empty"><i data-lucide="megaphone"></i>' +
        '<p>Сообщений пока нет</p>' +
        '<p class="sub">Опубликуйте важное объявление — его увидят все тьюторы и админы.</p>' +
        (isAdmin() ? '<button type="button" class="btn-primary" data-action="new"><i data-lucide="plus"></i>Создать сообщение</button>' : '') +
        '</div>';
      renderDigestNav([]);
      renderIcons();
      return;
    }
    if (!list.length) {
      el.innerHTML = '<div class="digest-empty"><i data-lucide="search-x"></i>' +
        '<p>Ничего не найдено</p>' +
        '<p class="sub">По запросу «' + esc(query.trim()) + '» сообщений нет</p></div>';
      renderDigestNav([]);
      renderIcons();
      return;
    }
    el.innerHTML = list.map(digestCardHtml).join('');
    renderDigestNav(list);
    renderIcons();
  }

  function renderLoadError() {
    const el = document.getElementById('digestList');
    if (!el) return;
    el.innerHTML = '<div class="digest-empty error"><i data-lucide="wifi-off"></i>' +
      '<p>Не удалось загрузить сообщения</p>' +
      '<button type="button" class="btn-primary ghost" data-action="reload">Повторить</button></div>';
    const nav = document.getElementById('digestNav');
    if (nav) {
      if (digestNavObserver) { digestNavObserver.disconnect(); digestNavObserver = null; }
      nav.innerHTML = '<div class="digest-nav-empty">Не удалось загрузить</div>';
    }
    renderIcons();
  }

  function applyDeletedModeUI() {
    const btn = document.getElementById('digestDeletedBtn');
    if (btn) {
      btn.classList.toggle('active', deletedMode);
      btn.setAttribute('aria-pressed', deletedMode ? 'true' : 'false');
      btn.title = deletedMode ? 'Вернуться к актуальным' : 'Удалённые сообщения';
    }
    const title = document.getElementById('digestSideTitle');
    if (title) title.textContent = deletedMode ? 'Удалённые' : 'Сообщения';
    const search = document.getElementById('digestSearch');
    if (search) search.placeholder = deletedMode ? 'Поиск по удалённым' : 'Поиск по сообщениям';
    const nb = document.getElementById('digestNewBtn');
    if (nb) nb.style.display = (!deletedMode && isAdmin()) ? '' : 'none';
  }

  function applyViewMode() {
    const list = document.getElementById('digestList');
    if (list) list.classList.toggle('digest-cards', cardsView);
    const toggle = document.getElementById('digestCardsView');
    if (toggle) toggle.checked = cardsView;
  }

  async function toggleDeletedMode() {
    deletedMode = !deletedMode;
    query = '';
    const search = document.getElementById('digestSearch');
    if (search) search.value = '';
    activeDigestId = null;
    applyDeletedModeUI();
    await loadDigests();
  }

  async function loadDigests() {
    let res;
    try {
      res = await fetch(API + '/api/digests' + (deletedMode ? '?deleted=1' : ''), { headers: hdr() });
    } catch (e) {
      if (!digestLoaded) renderLoadError();
      showToast('Ошибка сети при загрузке дайджеста', true);
      return;
    }
    if (!res.ok) {
      if (!digestLoaded) renderLoadError();
      showToast('Не удалось загрузить дайджест', true);
      return;
    }
    const data = await res.json().catch(function() { return {}; });
    digests = Array.isArray(data.items) ? data.items : (Array.isArray(data) ? data : []);
    digestLoaded = true;
    renderDigests();
  }

  async function loadImages(digestId) {
    let res;
    try {
      res = await fetch(API + '/api/digests/' + digestId + '/images', { headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети при загрузке вложений', true);
      return [];
    }
    if (!res.ok) return [];
    const data = await res.json().catch(function() { return {}; });
    digestImages = Array.isArray(data.items) ? data.items : [];
    renderImageGallery();
    return digestImages;
  }

  function renderImageGallery() {
    const wrap = document.getElementById('digestImagesWrap');
    if (!wrap) return;
    if (!digestImages.length) {
      wrap.innerHTML = '<span class="digest-none">Ещё нет картинок</span>';
      return;
    }
    wrap.innerHTML = digestImages.map(function(img) {
      return '<div class="digest-image" data-id="' + img.id + '">' +
        '<img src="' + esc(thumbSrc(img.path)) + '" data-img="' + esc(img.path) + '" alt="">' +
        '<button type="button" class="digest-image-remove" data-action="del-image" data-id="' + img.id + '">×</button>' +
      '</div>';
    }).join('');
  }

  function showPreview(path) {
    const img = document.getElementById('digestPreviewImg');
    const wrap = document.getElementById('digestPreviewWrap');
    const btn = document.getElementById('digestPreviewRemove');
    if (path) {
      img.src = thumbSrc(path);
      img.style.display = 'block';
      previewPath = path;
    } else {
      img.src = '';
      img.style.display = 'none';
      previewPath = null;
    }
    btn.style.display = path || previewRemoved || previewFile ? '' : 'none';
  }

  function updateCounts() {
    const t = document.getElementById('digestTitle');
    const b = document.getElementById('digestBody');
    const tc = document.getElementById('digestTitleCount');
    const bc = document.getElementById('digestBodyCount');
    if (t && tc) tc.textContent = t.value.length + ' / 200';
    if (b && bc) bc.textContent = b.value.length + ' / 5000';
  }

  function openDigestModal(d) {
    editingId = d ? d.id : null;
    previewPath = d ? d.preview_path : null;
    previewRemoved = false;
    previewFile = null;
    digestImages = [];
    document.getElementById('digestModalTitle').textContent = d ? 'Редактирование сообщения' : 'Новое сообщение';
    document.getElementById('digestTitle').value = d ? d.title : '';
    document.getElementById('digestBody').value = d ? d.body : '';
    document.getElementById('digestPostAt').value = d ? dtToLocalInput(d.post_at) : '';
    document.getElementById('digestHideAt').value = d ? dtToLocalInput(d.hide_at) : '';
    const pinRow = document.getElementById('digestPinned').closest('.settings-field');
    const pinInput = document.getElementById('digestPinned');
    pinInput.checked = d ? !!d.is_pinned : false;
    pinRow.style.display = isAdmin() ? '' : 'none';
    showPreview(d ? d.preview_path : null);
    document.getElementById('digestImageFile').value = '';
    const canManageImages = !!editingId;
    document.getElementById('digestImageAdd').style.display = canManageImages ? '' : 'none';
    document.getElementById('digestImagesWrap').style.display = '';
    if (canManageImages) {
      loadImages(editingId);
    } else {
      document.getElementById('digestImagesWrap').innerHTML = '<span class="digest-none">Добавятся после сохранения. Или вставьте картинку из буфера — Ctrl+V в поле текста, сообщение сохранится автоматически.</span>';
    }
    let draftRestored = false;
    if (editingId) {
      clearDraft();
    } else {
      draftRestored = restoreDraft();
    }
    updateCounts();
    document.getElementById('digestModal').classList.add('open');
    document.getElementById('digestTitle').focus();
    if (draftRestored) showToast('Несохранённый черновик восстановлен');
  }

  function closeDigestModal() {
    if (saving) return;
    if (hasDraft() && !confirm('Есть несохранённые изменения. Закрыть без сохранения?')) return;
    document.getElementById('digestModal').classList.remove('open');
    editingId = null;
    previewPath = null;
    previewRemoved = false;
    previewFile = null;
    digestImages = [];
    clearDraft();
  }

  async function uploadPreview(digestId) {
    if (previewRemoved) {
      try {
        await fetch(API + '/api/digests/' + digestId + '/preview', { method: 'DELETE', headers: hdr() });
      } catch (e) { console.error('preview clear:', e); }
      previewRemoved = false;
      return;
    }
    if (!previewFile) return;
    const fd = new FormData();
    fd.append('image', previewFile);
    try {
      const res = await fetch(API + '/api/digests/' + digestId + '/preview', {
        method: 'POST', headers: hdr(), body: fd
      });
      if (!res.ok) {
        const data = await res.json().catch(function() { return {}; });
        showToast(data.error || 'Не удалось загрузить превью', true);
      }
    } catch (e) {
      showToast('Ошибка сети при загрузке превью', true);
    }
  }

  function setInvalid(el, on) {
    if (el) el.classList.toggle('invalid', !!on);
  }

  async function doSaveDigest() {
    const titleEl = document.getElementById('digestTitle');
    const bodyEl = document.getElementById('digestBody');
    const title = titleEl.value.trim();
    const body = bodyEl.value.trim();
    const isPinned = document.getElementById('digestPinned').checked;
    const postAt = dtInputToIso(document.getElementById('digestPostAt').value);
    const hideAt = dtInputToIso(document.getElementById('digestHideAt').value);
    if (!title || !body) {
      setInvalid(titleEl, !title);
      setInvalid(bodyEl, !body);
      if (!title) titleEl.focus(); else bodyEl.focus();
      showToast(!title ? 'Введите заголовок' : 'Введите текст сообщения', true);
      return null;
    }
    if (hideAt && postAt && new Date(hideAt).getTime() <= new Date(postAt).getTime()) {
      showToast('Дата скрытия должна быть позже даты публикации', true);
      document.getElementById('digestHideAt').focus();
      return null;
    }
    if (saving) return null;
    const payload = { title: title, body: body, is_pinned: isPinned, preview_path: previewPath || null, post_at: postAt, hide_at: hideAt };
    const saveBtn = document.getElementById('digestSave');
    saving = true;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Сохранение…';
    try {
      let res;
      try {
        if (editingId) {
          res = await fetch(API + '/api/digests/' + editingId, {
            method: 'PUT', headers: hdrJson(), body: JSON.stringify(payload)
          });
        } else {
          res = await fetch(API + '/api/digests', { method: 'POST', headers: hdrJson(), body: JSON.stringify(payload) });
        }
      } catch (e) {
        showToast('Ошибка сети', true);
        return null;
      }
      const data = await res.json().catch(function() { return {}; });
      if (!res.ok) {
        showToast(data.error || 'Ошибка при сохранении', true);
        return null;
      }
      const savedId = editingId || (data.item && data.item.id);
      if (savedId) {
        await uploadPreview(savedId);
        previewFile = null;
      }
      return savedId;
    } finally {
      saving = false;
      saveBtn.disabled = false;
      saveBtn.textContent = 'Сохранить';
    }
  }

  async function saveDigest() {
    const savedId = await doSaveDigest();
    if (savedId === null) return;
    if (!editingId) {
      showToast('Сообщение создано');
      clearDraft();
      closeDigestModal();
      if (deletedMode) {
        deletedMode = false;
        query = '';
        const search = document.getElementById('digestSearch');
        if (search) search.value = '';
        applyDeletedModeUI();
      }
      await loadDigests();
      return;
    }
    showToast('Сообщение обновлено');
    clearDraft();
    closeDigestModal();
    await loadDigests();
  }

  async function digestPaste(e) {
    const m = document.getElementById('digestModal');
    if (!m || !m.classList.contains('open')) return;
    const active = document.activeElement;
    if (!active || !m.contains(active)) return;
    const clip = e.clipboardData;
    if (!clip) return;
    const pasted = [];
    for (const item of Array.from(clip.items || [])) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file && /^image\//i.test(file.type || '')) pasted.push(file);
    }
    if (!pasted.length && clip.files && clip.files.length) {
      for (const f of Array.from(clip.files)) {
        if (/^image\//i.test(f.type || '')) pasted.push(f);
      }
    }
    if (!pasted.length) return;
    e.preventDefault();

    let targetId = editingId;
    if (!targetId) {
      const saved = await doSaveDigest();
      if (!saved) return;
      targetId = saved;
      editingId = targetId;
      clearDraft();
      document.getElementById('digestModalTitle').textContent = 'Редактирование сообщения';
      showToast('Сообщение сохранено — картинка добавляется к нему');
      document.getElementById('digestImageAdd').style.display = '';
      document.getElementById('digestImagesWrap').style.display = '';
    }

    let pending = pasted.length, failed = 0;
    for (const file of pasted) {
      const fd = new FormData();
      fd.append('image', file);
      try {
        const res = await fetch(API + '/api/digests/' + targetId + '/images', {
          method: 'POST', headers: hdr(), body: fd
        });
        if (!res.ok) { failed++; continue; }
        const data = await res.json().catch(function() { return {}; });
        if (data.item) digestImages.push(data.item);
      } catch (err) { failed++; }
    }
    renderImageGallery();
    await loadDigests();
    if (pending) {
      const ok = pending - failed;
      if (failed) showToast('Вставлено ' + ok + ' из ' + pending + ' картинок', true);
      else showToast('Картинок вставлено: ' + ok);
    }
  }

  async function addPreviewFile() {
    const input = document.getElementById('digestPreviewFile');
    if (!input.files || !input.files.length) return;
    previewFile = input.files[0];
    previewRemoved = false;
    const url = URL.createObjectURL(previewFile);
    const img = document.getElementById('digestPreviewImg');
    img.src = url;
    img.style.display = 'block';
    document.getElementById('digestPreviewRemove').style.display = '';
    input.value = '';
    showToast('Превью выбрано, загрузится при сохранении');
  }

  async function removePreview() {
    previewRemoved = true;
    previewFile = null;
    document.getElementById('digestPreviewImg').src = '';
    document.getElementById('digestPreviewImg').style.display = 'none';
    document.getElementById('digestPreviewRemove').style.display = 'none';
    previewPath = null;
  }

  async function addImages() {
    if (!editingId) { showToast('Сначала сохраните сообщение', true); return; }
    const input = document.getElementById('digestImageFile');
    if (!input.files || !input.files.length) return;
    const files = Array.from(input.files);
    let pending = files.length;
    let failed = 0;
    input.value = '';
    for (const file of files) {
      const fd = new FormData();
      fd.append('image', file);
      try {
        const res = await fetch(API + '/api/digests/' + editingId + '/images', {
          method: 'POST', headers: hdr(), body: fd
        });
        if (!res.ok) {
          failed++;
          continue;
        }
        const data = await res.json().catch(function() { return {}; });
        if (data.item) digestImages.push(data.item);
      } catch (e) {
        failed++;
      }
    }
    if (pending) {
      renderImageGallery();
      await loadDigests();
      if (failed) showToast('Загружено ' + (pending - failed) + ' из ' + pending + ' картинок', true);
      else showToast('Картинки добавлены');
    }
  }

  async function removeImage(imageId) {
    if (!confirm('Удалить картинку из сообщения и с диска?')) return;
    let res;
    try {
      res = await fetch(API + '/api/digests/images/' + imageId, { method: 'DELETE', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(function() { return {}; });
      showToast(data.error || 'Не удалось удалить картинку', true);
      return;
    }
    digestImages = digestImages.filter(function(img) { return img.id !== imageId; });
    renderImageGallery();
    await loadDigests();
    showToast('Картинка удалена');
  }

  async function togglePin(id, toPin) {
    let res;
    try {
      res = await fetch(API + '/api/digests/' + id + '/pin', { method: 'PUT', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    const data = await res.json().catch(function() { return {}; });
    if (!res.ok) {
      showToast(data.error || 'Ошибка', true);
      return;
    }
    await loadDigests();
    showToast(toPin ? 'Закреплено' : 'Откреплено');
  }

  async function removeDigest(id) {
    if (!confirm('Переместить это сообщение в удалённые? Его можно будет восстановить.')) return;
    let res;
    try {
      res = await fetch(API + '/api/digests/' + id, { method: 'DELETE', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(function() { return {}; });
      showToast(data.error || 'Ошибка при удалении', true);
      return;
    }
    showToast('Сообщение перемещено в удалённые');
    await loadDigests();
  }

  async function restoreDigest(id) {
    let res;
    try {
      res = await fetch(API + '/api/digests/' + id + '/restore', { method: 'PUT', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(function() { return {}; });
      showToast(data.error || 'Ошибка при восстановлении', true);
      return;
    }
    showToast('Сообщение восстановлено');
    await loadDigests();
  }

  async function purgeDigest(id) {
    const d = digests.find(function(x) { return x.id === id; });
    const label = d && d.title ? '«' + d.title + '»' : 'это сообщение';
    if (!confirm('Удалить ' + label + ' навсегда? Действие необратимо.')) return;
    let res;
    try {
      res = await fetch(API + '/api/digests/' + id + '/permanent', { method: 'DELETE', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(function() { return {}; });
      showToast(data.error || 'Ошибка при удалении', true);
      return;
    }
    showToast('Сообщение удалено навсегда');
    await loadDigests();
  }

  function bindModal() {
    document.getElementById('digestModalClose').addEventListener('click', closeDigestModal);
    document.getElementById('digestCancel').addEventListener('click', closeDigestModal);
    document.getElementById('digestSave').addEventListener('click', saveDigest);
    document.getElementById('digestPreviewFile').addEventListener('change', addPreviewFile);
    document.getElementById('digestPreviewRemove').addEventListener('click', removePreview);
    document.getElementById('digestImageFile').addEventListener('change', addImages);
    document.getElementById('digestModal').addEventListener('paste', digestPaste);
    const draftTitle = document.getElementById('digestTitle');
    const draftBody = document.getElementById('digestBody');
    const draftPinned = document.getElementById('digestPinned');
    const draftPostAt = document.getElementById('digestPostAt');
    const draftHideAt = document.getElementById('digestHideAt');
    [draftTitle, draftBody].forEach(el => el && el.addEventListener('input', function() {
      persistDraft();
      updateCounts();
      setInvalid(el, false);
    }));
    [draftPinned, draftPostAt, draftHideAt].forEach(el => el && el.addEventListener('change', persistDraft));
    document.getElementById('digestImagesWrap').addEventListener('click', function(e) {
      const btn = e.target.closest('[data-action="del-image"]');
      if (btn) removeImage(parseInt(btn.dataset.id, 10));
    });
    document.getElementById('digestModal').addEventListener('click', function(e) {
      if (e.target === e.currentTarget) closeDigestModal();
    });
    document.addEventListener('keydown', function(e) {
      const m = document.getElementById('digestModal');
      const open = m && m.classList.contains('open');
      if (!open) return;
      if (e.key === 'Escape') { closeDigestModal(); return; }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag !== 'INPUT' || document.activeElement.type !== 'file') saveDigest();
      }
    });
  }

  function bindPage() {
    document.getElementById('digestNewBtn').addEventListener('click', function() { openDigestModal(null); });
    const delBtn = document.getElementById('digestDeletedBtn');
    if (delBtn) delBtn.addEventListener('click', function() { toggleDeletedMode(); });
    const viewToggle = document.getElementById('digestCardsView');
    if (viewToggle) viewToggle.addEventListener('change', function() {
      cardsView = viewToggle.checked;
      try { localStorage.setItem(VIEW_KEY, cardsView ? 'cards' : 'list'); } catch (e) {}
      applyViewMode();
      if (digestLoaded) renderDigests();
    });
    const search = document.getElementById('digestSearch');
    if (search) search.addEventListener('input', function() { query = search.value; renderDigests(); });
    document.addEventListener('click', function(e) {
      const nav = e.target.closest('#digestNav [data-scroll]');
      if (!nav) return;
      const id = parseInt(nav.dataset.scroll, 10);
      const card = document.querySelector('#digestList .digest-card[data-id="' + id + '"]');
      if (!card) return;
      setActiveDigestNav(id, true);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      card.classList.add('digest-highlight');
      clearTimeout(card._hlTimer);
      card._hlTimer = setTimeout(function() { card.classList.remove('digest-highlight'); }, 1600);
    });
    document.addEventListener('click', async function(e) {
      const actEl = e.target.closest('[data-action]');
      if (actEl) {
        const action = actEl.dataset.action;
        const id = parseInt(actEl.dataset.id, 10);
        if (action === 'edit') {
          const d = digests.find(function(x) { return x.id === id; });
          if (d) openDigestModal(d);
          return;
        }
        if (action === 'delete') { await removeDigest(id); return; }
        if (action === 'restore') { await restoreDigest(id); return; }
        if (action === 'permanent') { await purgeDigest(id); return; }
        if (action === 'pin') { await togglePin(id, actEl.dataset.pin === '1'); return; }
        if (action === 'toggle-body') {
          const card = actEl.closest('.digest-card');
          if (card) {
            const body = card.querySelector('.digest-body');
            if (body) {
              const clamped = body.classList.toggle('clamp');
              actEl.classList.toggle('open', !clamped);
              const label = actEl.querySelector('.digest-toggle-label');
              if (label) label.textContent = clamped ? 'Читать полностью' : 'Свернуть';
            }
          }
          return;
        }
        if (action === 'new') { openDigestModal(null); return; }
        if (action === 'reload') { await loadDigests(); return; }
        return;
      }
    });
  }

  async function init() {
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    const nb = document.getElementById('digestNewBtn');
    if (nb) nb.style.display = isAdmin() ? '' : 'none';
    bindModal();
    bindPage();
    try { cardsView = localStorage.getItem(VIEW_KEY) === 'cards'; } catch (e) {}
    applyViewMode();
    applyDeletedModeUI();
    renderIcons();
    await loadDigests();
    const params = new URLSearchParams(location.search);
    const idParam = params.get('id');
    if (idParam) {
      const id = parseInt(idParam, 10);
      if (Number.isInteger(id)) {
        const d = digests.find(function(x) { return x.id === id; });
        if (d) {
          const admin = isAdmin();
          const mine = currentUser && d.author_id === currentUser.id;
          if (admin || mine) openDigestModal(d);
          else {
            const card = document.querySelector('[data-page="digest"] .digest-card[data-id="' + id + '"]');
            if (card) { setActiveDigestNav(id, true); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('digest-highlight'); setTimeout(function() { card.classList.remove('digest-highlight'); }, 1500); }
          }
        }
      }
    }
  }

  function setDigestNavOpen(open) {
    document.body.classList.toggle('digest-nav-open', !!open);
    const overlay = document.getElementById('digestNavOverlay');
    if (overlay) overlay.hidden = !open;
    const btn = document.getElementById('digestMenuBtn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  const digestMenuBtn = document.getElementById('digestMenuBtn');
  const digestNavOverlay = document.getElementById('digestNavOverlay');
  const digestSidebar = document.getElementById('sidebar');
  if (digestMenuBtn) digestMenuBtn.addEventListener('click', function() {
    setDigestNavOpen(!document.body.classList.contains('digest-nav-open'));
  });
  if (digestNavOverlay) digestNavOverlay.addEventListener('click', function() { setDigestNavOpen(false); });
  if (digestSidebar) {
    digestSidebar.addEventListener('click', function(e) {
      if (!document.body.classList.contains('digest-nav-open')) return;
      if (e.target.closest('.nav-dot')) return;
      if (e.target.closest('a')) setDigestNavOpen(false);
    });
  }
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && document.body.classList.contains('digest-nav-open')) setDigestNavOpen(false);
  });
  const digestMobileMq = window.matchMedia('(max-width: 900px)');
  const syncDigestViewport = function() {
    if (digestMobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
    else setDigestNavOpen(false);
  };
  if (digestMobileMq.addEventListener) digestMobileMq.addEventListener('change', syncDigestViewport);
  syncDigestViewport();

  init();
})();
