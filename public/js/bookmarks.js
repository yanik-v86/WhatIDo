(async function() {
  'use strict';
  let bookmarks = [];
  let editingId = null;
  let dragId = null;
  let saving = false;
  let bookmarkPhotoDeleteFlag = false;
  let bookmarkPhotoLimitMb = 50;
  let bSearchTimer = null;

  function esc(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function fullSrc(p) {
    if (!p) return p;
    if (/^https?:\/\//i.test(p)) return p;
    return API + p;
  }

  function hostOf(url) {
    try { return new URL(url).host; } catch (e) { return url; }
  }

  function sortByType(list) {
    const covers = [];
    const logos = [];
    list.forEach(function (b) {
      if (b.image_mode === 'cover') covers.push(b);
      else logos.push(b);
    });
    return covers.concat(logos);
  }

  function bookmarkPhotoHint() {
    return `jpg, png, gif, webp, avif, heic и др., до ${bookmarkPhotoLimitMb} МБ · или вставьте из буфера (Ctrl+V)`;
  }

  function bookmarkCardHtml(b) {
    const admin = isAdmin();
    const hidden = !b.is_active;
    const target = b.open_new_tab ? '_blank' : '_self';
    const relAttr = b.open_new_tab ? ' rel="noopener noreferrer"' : '';
    const mode = b.image_mode === 'cover' ? 'cover' : 'logo';

    let mediaHtml = '';
    if (b.photo_path) {
      mediaHtml = mode === 'cover'
        ? '<img class="bookmark-cover" src="' + esc(fullSrc(b.photo_path)) + '" alt="">'
        : '<img class="bookmark-logo" src="' + esc(thumbSrc(b.photo_path)) + '" alt="">';
    } else if (mode === 'logo') {
      mediaHtml = '<span class="bookmark-logo-ph"><i data-lucide="bookmark"></i></span>';
    }

    const body =
      '<div class="bookmark-body">' +
        '<div class="bookmark-title-row">' +
          (admin ? '<span class="bookmark-drag" draggable="true" title="Перетащите, чтобы изменить порядок">⠿</span>' : '') +
          '<div class="bookmark-title">' + esc(b.title) + '</div>' +
          (hidden ? '<span class="bookmark-badge">Скрыта</span>' : '') +
        '</div>' +
        (b.description ? '<div class="bookmark-desc">' + esc(b.description) + '</div>' : '') +
        '<div class="bookmark-foot">' +
          '<span class="bookmark-host" title="' + esc(b.url) + '">' + esc(hostOf(b.url)) + '</span>' +
          '<div class="bookmark-actions">' +
            '<a class="bookmark-link" href="' + esc(b.url) + '" target="' + target + '"' + relAttr + ' title="Открыть ссылку"><i data-lucide="external-link"></i></a>' +
            (admin
              ? '<button type="button" class="btn-link" data-action="edit" data-id="' + b.id + '">Изменить</button>' +
                '<button type="button" class="btn-link" data-action="toggle" data-id="' + b.id + '">' + (b.is_active ? 'Скрыть' : 'Показать') + '</button>' +
                '<button type="button" class="btn-link danger" data-action="delete" data-id="' + b.id + '">Удалить</button>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>';

    const inner = mode === 'cover'
      ? mediaHtml + body
      : '<div class="bookmark-main">' + mediaHtml + body + '</div>';

    return '<div class="bookmark-card' + (hidden ? ' bookmark-hidden' : '') + '" data-id="' + b.id + '">' + inner + '</div>';
  }

  function renderBookmarks() {
    const el = document.getElementById('bookmarksList');
    if (!el) return;
    if (!bookmarks.length) {
      el.innerHTML = '<div class="bookmark-empty">Закладок пока нет.</div>';
      return;
    }
    el.innerHTML = bookmarks.map(bookmarkCardHtml).join('');
    renderIcons();
  }

  function openBookmark(id) {
    const b = bookmarks.find(function (x) { return x.id === id; });
    if (!b || !b.url) return;
    if (b.open_new_tab) window.open(b.url, '_blank', 'noopener,noreferrer');
    else location.href = b.url;
  }

  async function persistBookmarkOrder() {
    const els = Array.prototype.slice.call(document.querySelectorAll('#bookmarksList .bookmark-card'));
    const order = els.map(function (el) { return parseInt(el.dataset.id, 10); });
    if (JSON.stringify(order) === JSON.stringify(bookmarks.map(function (b) { return b.id; }))) return;
    let res;
    try {
      res = await fetch(API + '/api/bookmarks/reorder', {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({ ids: order })
      });
    } catch (e) {
      showToast('Ошибка сети', true);
      renderBookmarks();
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(function () { return {}; });
      showToast(data.error || 'Не удалось сохранить порядок закладок', true);
      renderBookmarks();
      return;
    }
    bookmarks = order.map(function (id) {
      return bookmarks.find(function (b) { return b.id === id; });
    }).filter(Boolean);
    showToast('Порядок закладок сохранён');
  }

  function bindDrag() {
    const list = document.getElementById('bookmarksList');
    if (!list) return;
    list.addEventListener('dragstart', function (e) {
      const handle = e.target.closest('.bookmark-drag');
      if (!handle) { e.preventDefault(); return; }
      const card = handle.closest('.bookmark-card');
      if (!card) return;
      dragId = parseInt(card.dataset.id, 10);
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(dragId));
      try { e.dataTransfer.setDragImage(card, 24, 24); } catch (err) {}
    });
    list.addEventListener('dragover', function (e) {
      if (dragId == null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const target = e.target.closest('.bookmark-card');
      const dragged = list.querySelector('.bookmark-card[data-id="' + dragId + '"]');
      if (!target || !dragged || target === dragged || target.contains(dragged)) return;
      const rect = target.getBoundingClientRect();
      list.insertBefore(dragged, e.clientX > rect.left + rect.width / 2 ? target.nextSibling : target);
    });
    list.addEventListener('dragend', function (e) {
      const card = e.target.closest('.bookmark-card');
      if (card) card.classList.remove('dragging');
      if (dragId != null) persistBookmarkOrder();
      dragId = null;
    });
    list.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  function resetBookmarkPhoto(b) {
    bookmarkPhotoDeleteFlag = false;
    const fileInput = document.getElementById('bookmarkPhotoFile');
    const preview = document.getElementById('bookmarkPhotoPreview');
    const delBtn = document.getElementById('bookmarkPhotoDeleteBtn');
    const note = document.getElementById('bookmarkPhotoNote');
    fileInput.value = '';
    if (b && b.photo_path) {
      preview.src = thumbSrc(b.photo_path);
      preview.style.display = 'block';
      delBtn.style.display = 'inline-block';
      note.textContent = 'Загрузка новой картинки заменит текущую';
    } else {
      preview.removeAttribute('src');
      preview.style.display = 'none';
      delBtn.style.display = 'none';
      note.textContent = bookmarkPhotoHint();
    }
  }

  function previewBookmarkPhotoFile() {
    const file = document.getElementById('bookmarkPhotoFile').files[0];
    const preview = document.getElementById('bookmarkPhotoPreview');
    const delBtn = document.getElementById('bookmarkPhotoDeleteBtn');
    const note = document.getElementById('bookmarkPhotoNote');
    if (!file) return;
    bookmarkPhotoDeleteFlag = false;
    preview.src = URL.createObjectURL(file);
    preview.style.display = 'block';
    delBtn.style.display = 'none';
    note.textContent = 'Новая картинка будет сохранена после нажатия «Сохранить»';
  }

  function removeBookmarkPhoto() {
    const preview = document.getElementById('bookmarkPhotoPreview');
    const delBtn = document.getElementById('bookmarkPhotoDeleteBtn');
    const note = document.getElementById('bookmarkPhotoNote');
    if (!confirm('Удалить картинку закладки?')) return;
    bookmarkPhotoDeleteFlag = true;
    document.getElementById('bookmarkPhotoFile').value = '';
    preview.removeAttribute('src');
    preview.style.display = 'none';
    delBtn.style.display = 'none';
    note.textContent = 'Картинка будет удалена после нажатия «Сохранить»';
  }

  function pasteBookmarkPhotoFile(e) {
    const modal = document.getElementById('bookmarkModal');
    if (!modal || !modal.classList.contains('open')) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (!file) continue;
        e.preventDefault();
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.getElementById('bookmarkPhotoFile');
        input.files = dt.files;
        previewBookmarkPhotoFile();
        return;
      }
    }
  }

  function openBookmarkModal(b) {
    editingId = b ? b.id : null;
    document.getElementById('bookmarkModalTitle').textContent = b ? 'Редактировать закладку' : 'Новая закладка';
    document.getElementById('bookmarkTitle').value = b ? (b.title || '') : '';
    document.getElementById('bookmarkUrl').value = b ? (b.url || '') : '';
    document.getElementById('bookmarkDescription').value = b ? (b.description || '') : '';
    document.getElementById('bookmarkImageMode').value = b && b.image_mode === 'cover' ? 'cover' : 'logo';
    document.getElementById('bookmarkOpenNewTab').checked = b ? !!b.open_new_tab : true;
    resetBookmarkPhoto(b);
    document.getElementById('bookmarkModal').classList.add('open');
    renderIcons();
    setTimeout(function () { document.getElementById('bookmarkTitle').focus(); }, 50);
  }

  function closeBookmarkModal() {
    const m = document.getElementById('bookmarkModal');
    if (m) m.classList.remove('open');
    editingId = null;
  }

  async function saveBookmark() {
    const title = document.getElementById('bookmarkTitle').value.trim();
    const url = document.getElementById('bookmarkUrl').value.trim();
    const description = document.getElementById('bookmarkDescription').value.trim();
    const image_mode = document.getElementById('bookmarkImageMode').value === 'cover' ? 'cover' : 'logo';
    const open_new_tab = document.getElementById('bookmarkOpenNewTab').checked;
    if (!title) { showToast('Введите заголовок', true); return; }
    if (!/^https?:\/\//i.test(url)) { showToast('Ссылка должна начинаться с http:// или https://', true); return; }
    if (saving) return;
    const payload = { title: title, url: url, description: description, image_mode: image_mode, open_new_tab: open_new_tab };
    let res;
    saving = true;
    try {
      if (editingId) {
        const cur = bookmarks.find(function (b) { return b.id === editingId; });
        const body = Object.assign({}, payload, { is_active: cur ? !!cur.is_active : true });
        res = await fetch(API + '/api/bookmarks/' + editingId, { method: 'PUT', headers: hdrJson(), body: JSON.stringify(body) });
      } else {
        res = await fetch(API + '/api/bookmarks', { method: 'POST', headers: hdrJson(), body: JSON.stringify(payload) });
      }
    } catch (e) {
      saving = false;
      showToast('Ошибка сети', true);
      return;
    }
    saving = false;
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      showToast(data.error || 'Ошибка при сохранении', true);
      return;
    }
    const item = data.item || data;
    const id = editingId || item.id;
    if (!id) {
      showToast('Не удалось определить id закладки', true);
      closeBookmarkModal();
      loadBookmarks();
      return;
    }
    if (bookmarkPhotoDeleteFlag) {
      await fetch(API + '/api/bookmarks/' + id + '/photo', { method: 'DELETE', headers: hdr() });
    }
    const file = document.getElementById('bookmarkPhotoFile').files[0];
    if (file) {
      const fd = new FormData();
      fd.append('photo', file);
      await fetch(API + '/api/bookmarks/' + id + '/photo', { method: 'POST', headers: hdr(), body: fd });
    }
    showToast(editingId ? 'Закладка обновлена' : 'Закладка создана');
    closeBookmarkModal();
    loadBookmarks();
  }

  async function toggleBookmark(id) {
    const b = bookmarks.find(function (x) { return x.id === id; });
    if (!b) return;
    let res;
    try {
      res = await fetch(API + '/api/bookmarks/' + id, {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({
          title: b.title,
          url: b.url,
          description: b.description || '',
          image_mode: b.image_mode === 'cover' ? 'cover' : 'logo',
          open_new_tab: !!b.open_new_tab,
          is_active: !b.is_active
        })
      });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      showToast(data.error || 'Ошибка при сохранении', true);
      return;
    }
    b.is_active = !b.is_active;
    renderBookmarks();
    showToast(b.is_active ? 'Закладка показана' : 'Закладка скрыта');
  }

  async function removeBookmark(id) {
    if (!confirm('Удалить эту закладку?')) return;
    let res;
    try {
      res = await fetch(API + '/api/bookmarks/' + id, { method: 'DELETE', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      showToast(data.error || 'Ошибка при удалении', true);
      return;
    }
    bookmarks = bookmarks.filter(function (b) { return b.id !== id; });
    renderBookmarks();
    showToast('Закладка удалена');
  }

  async function loadBookmarks() {
    const p = new URLSearchParams();
    const q = document.getElementById('bookmarkSearch').value.trim();
    if (q) p.set('search', q);
    let res;
    try {
      res = await fetch(API + '/api/bookmarks' + (p.toString() ? '?' + p.toString() : ''), { headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети при загрузке закладок', true);
      return;
    }
    if (!res.ok) return;
    const data = await res.json().catch(function () { return {}; });
    bookmarks = sortByType(data.items || []);
    renderBookmarks();
  }

  function bindModal() {
    document.getElementById('bookmarkModalClose').addEventListener('click', closeBookmarkModal);
    document.getElementById('bookmarkCancel').addEventListener('click', closeBookmarkModal);
    document.getElementById('bookmarkSave').addEventListener('click', saveBookmark);
    document.getElementById('bookmarkPhotoFile').addEventListener('change', previewBookmarkPhotoFile);
    document.getElementById('bookmarkPhotoDeleteBtn').addEventListener('click', removeBookmarkPhoto);
    document.getElementById('bookmarkModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeBookmarkModal();
    });
    document.addEventListener('paste', pasteBookmarkPhotoFile);
    document.addEventListener('keydown', function (e) {
      const m = document.getElementById('bookmarkModal');
      const open = m && m.classList.contains('open');
      if (e.key === 'Escape' && open) closeBookmarkModal();
    });
  }

  function bindPage() {
    document.getElementById('bookmarkSearch').addEventListener('input', function () {
      clearTimeout(bSearchTimer);
      bSearchTimer = setTimeout(loadBookmarks, 300);
    });
    document.addEventListener('click', async function (e) {
      const actEl = e.target.closest('[data-action]');
      if (actEl) {
        const action = actEl.dataset.action;
        const id = parseInt(actEl.dataset.id, 10);
        if (action === 'edit') {
          const b = bookmarks.find(function (x) { return x.id === id; });
          if (b) openBookmarkModal(b);
          return;
        }
        if (action === 'toggle') { await toggleBookmark(id); return; }
        if (action === 'delete') { await removeBookmark(id); return; }
        return;
      }
      if (e.target.closest('#bookmarksNewBtn')) { openBookmarkModal(null); return; }
      if (e.target.closest('a')) return;
      if (e.target.closest('.bookmark-drag')) return;
      const card = e.target.closest('.bookmark-card');
      if (card) openBookmark(parseInt(card.dataset.id, 10));
    });
  }

  async function init() {
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    if (!isAdmin()) {
      const nb = document.getElementById('bookmarksNewBtn');
      if (nb) nb.style.display = 'none';
    }
    try {
      const res = await fetch(API + '/api/public-settings');
      const f = await res.json();
      const n = parseInt(f.upload_file_limit_mb, 10);
      if (Number.isFinite(n) && n >= 1) bookmarkPhotoLimitMb = n;
    } catch (e) {}
    bindModal();
    bindPage();
    if (isAdmin()) bindDrag();
    renderIcons();
    await loadBookmarks();
  }

  init();
})();
