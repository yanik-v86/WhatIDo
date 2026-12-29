(async function() {
  'use strict';
  let software = [];
  let editingId = null;
  let dragId = null;
  let saving = false;
  let softwareFileLimitMb = 100;
  let softwarePhotoLimitMb = 50;
  let photoDeleteFlag = false;
  let fileDeleteFlag = false;
  let pendingImageUrl = '';
  let photoObjectUrl = '';
  let aiModels = null;
  let aiBusy = false;
  let searchTimer = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }

  function hostOf(url) {
    try { return new URL(url).host; } catch (e) { return url; }
  }

  function fileNameOf(path) {
    const parts = String(path || '').split('/');
    return parts[parts.length - 1] || '';
  }

  function softwareFileUrl(b) {
    const name = fileNameOf(b && b.file_path);
    if (!name) return '';
    return API + '/api/software/files/' + encodeURIComponent(name) + '?token=' + encodeURIComponent(token);
  }

  function canManage(b) {
    if (!b) return false;
    if (isAdmin()) return true;
    return b.author_id != null && currentUser && Number(b.author_id) === Number(currentUser.id);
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

  function photoHint() {
    return `jpg, png, gif, webp, avif, heic и др., до ${softwarePhotoLimitMb} МБ · или вставьте из буфера (Ctrl+V)`;
  }

  function fileHint() {
    return `Программы, архивы, документы — до ${softwareFileLimitMb} МБ. Активное содержимое (html, js, svg) запрещено`;
  }

  function formattedSize(bytes) {
    if (!Number.isFinite(bytes)) return '';
    if (bytes < 1024) return bytes + ' Б';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' КБ';
    return (bytes / (1024 * 1024)).toFixed(1) + ' МБ';
  }

  function softwareCardHtml(b) {
    const manage = canManage(b);
    const admin = isAdmin();
    const hidden = !b.is_active;
    const mode = b.image_mode === 'logo' ? 'logo' : 'cover';

    let mediaHtml = '';
    if (b.photo_path) {
      mediaHtml = mode === 'cover'
        ? '<img class="software-cover" src="' + esc(thumbSrc(b.photo_path)) + '" alt="">'
        : '<img class="software-logo" src="' + esc(thumbSrc(b.photo_path)) + '" alt="">';
    } else if (mode === 'logo') {
      mediaHtml = '<span class="software-logo-ph"><i data-lucide="package"></i></span>';
    }

    const fileUrl = softwareFileUrl(b);
    let linksHtml = '';
    if (b.url) {
      linksHtml += '<a class="software-link" href="' + esc(b.url) + '" target="_blank" rel="noopener noreferrer" title="Открыть ссылку"><i data-lucide="external-link"></i>Сайт</a>';
    }
    if (b.file_path) {
      linksHtml += '<a class="software-link" href="' + esc(fileUrl) + '" title="Скачать файл"><i data-lucide="download"></i>' + esc(b.file_name || 'Файл') + '</a>';
    }

    let meta = '';
    if (b.url) meta = hostOf(b.url);
    else if (b.file_name) meta = b.file_name;
    else if (b.file_path) meta = fileNameOf(b.file_path);

    const body =
      '<div class="software-body">' +
        '<div class="software-title-row">' +
          (admin ? '<span class="software-drag" draggable="true" title="Перетащите, чтобы изменить порядок">⠿</span>' : '') +
          '<div class="software-title">' + esc(b.title) + '</div>' +
          (hidden ? '<span class="software-badge">Скрыта</span>' : '') +
        '</div>' +
        (b.description ? '<div class="software-desc">' + esc(b.description) + '</div>' : '') +
        '<div class="software-foot">' +
          '<span class="software-host" title="' + esc(meta || b.title) + '">' + esc(meta) + '</span>' +
          '<div class="software-actions">' +
            (linksHtml ? '<div class="software-links">' + linksHtml + '</div>' : '') +
            (manage
              ? '<button type="button" class="btn-link" data-action="edit" data-id="' + b.id + '">Изменить</button>' +
                '<button type="button" class="btn-link" data-action="toggle" data-id="' + b.id + '">' + (b.is_active ? 'Скрыть' : 'Показать') + '</button>' +
                '<button type="button" class="btn-link danger" data-action="delete" data-id="' + b.id + '">Удалить</button>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>';

    const inner = mode === 'cover'
      ? mediaHtml + body
      : '<div class="software-main">' + mediaHtml + body + '</div>';

    return '<div class="software-card' + (hidden ? ' software-hidden' : '') + '" data-id="' + b.id + '" data-mode="' + mode + '">' + inner + '</div>';
  }

  function renderSoftware() {
    const el = document.getElementById('softwareList');
    if (!el) return;
    if (!software.length) {
      el.innerHTML = '<div class="software-empty">В каталоге софта пока пусто.</div>';
      return;
    }
    el.innerHTML = software.map(softwareCardHtml).join('');
    renderIcons();
  }

  function openSoftware(b) {
    if (!b) return;
    if (b.url) {
      window.open(b.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (b.file_path) {
      const a = document.createElement('a');
      a.href = softwareFileUrl(b);
      a.download = b.file_name || fileNameOf(b.file_path) || 'file';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  async function persistSoftwareOrder() {
    const els = Array.prototype.slice.call(document.querySelectorAll('#softwareList .software-card'));
    const order = els.map(function (el) { return parseInt(el.dataset.id, 10); });
    if (JSON.stringify(order) === JSON.stringify(software.map(function (b) { return b.id; }))) return;
    let res;
    try {
      res = await fetch(API + '/api/software/reorder', {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({ ids: order })
      });
    } catch (e) {
      showToast('Ошибка сети', true);
      renderSoftware();
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(function () { return {}; });
      showToast(data.error || 'Не удалось сохранить порядок софта', true);
      renderSoftware();
      return;
    }
    software = order.map(function (id) {
      return software.find(function (b) { return b.id === id; });
    }).filter(Boolean);
    showToast('Порядок софта сохранён');
  }

  function bindDrag() {
    const list = document.getElementById('softwareList');
    if (!list) return;
    list.addEventListener('dragstart', function (e) {
      const handle = e.target.closest('.software-drag');
      if (!handle) { e.preventDefault(); return; }
      const card = handle.closest('.software-card');
      if (!card) return;
      if (document.getElementById('softwareSearch').value.trim()) {
        e.preventDefault();
        showToast('Сбросьте поиск, чтобы менять порядок', true);
        return;
      }
      dragId = parseInt(card.dataset.id, 10);
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(dragId));
      try { e.dataTransfer.setDragImage(card, 24, 24); } catch (err) {}
    });
    list.addEventListener('dragover', function (e) {
      if (dragId == null) return;
      const target = e.target.closest('.software-card');
      const dragged = list.querySelector('.software-card[data-id="' + dragId + '"]');
      if (!target || !dragged || target === dragged || target.contains(dragged) || target.dataset.mode !== dragged.dataset.mode) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = target.getBoundingClientRect();
      list.insertBefore(dragged, e.clientX > rect.left + rect.width / 2 ? target.nextSibling : target);
    });
    list.addEventListener('dragend', function (e) {
      const card = e.target.closest('.software-card');
      if (card) card.classList.remove('dragging');
      if (dragId != null) persistSoftwareOrder();
      dragId = null;
    });
    list.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  function aiNativeOption(label) {
    const opt = document.createElement('option');
    opt.value = 'native';
    opt.textContent = label;
    return opt;
  }

  function aiOptgroup(label, list) {
    const group = document.createElement('optgroup');
    group.label = label;
    list.forEach(function (m) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = [m.name, m.model].filter(Boolean).join(' — ');
      group.appendChild(opt);
    });
    return group;
  }

  async function loadAiModels() {
    const [mineRes, optRes] = await Promise.allSettled([
      fetch(API + '/api/user-settings', { headers: hdr() }),
      fetch(API + '/api/ai/profiles/options', { headers: hdr() })
    ]);
    const result = { native: 'Нативная', active: 'native', profiles: [], personal: [], loaded: 0 };
    if (optRes.status === 'fulfilled' && optRes.value.ok) {
      const d = await optRes.value.json().catch(function () { return {}; });
      result.loaded++;
      if (d.native && d.native.model) result.native = 'Нативная — ' + d.native.model;
      result.active = d.active || 'native';
      if (Array.isArray(d.profiles)) result.profiles = d.profiles;
    }
    if (mineRes.status === 'fulfilled' && mineRes.value.ok) {
      const d = await mineRes.value.json().catch(function () { return {}; });
      let arr = [];
      try {
        arr = JSON.parse((d.settings && d.settings.feedback_models) || '[]');
      } catch (e) {
        arr = [];
      }
      result.loaded++;
      if (Array.isArray(arr)) result.personal = arr.filter(function (m) { return m && m.id; });
    }
    return result;
  }

  function fillAiModels(models) {
    const sel = document.getElementById('softwareAiModel');
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = '';
    sel.appendChild(aiNativeOption(models.native));
    if (models.personal.length) sel.appendChild(aiOptgroup('Мои модели', models.personal));
    if (isAdmin() && models.profiles.length) sel.appendChild(aiOptgroup('Системные', models.profiles));
    const wanted = keep || models.active;
    sel.value = [...sel.options].some(function (o) { return o.value === wanted; }) ? wanted : 'native';
  }

  async function ensureAiModels(force) {
    if (aiModels && !force) return aiModels;
    const models = await loadAiModels();
    aiModels = models;
    fillAiModels(models);
    return models;
  }

  function resetSoftwarePhoto(b) {
    photoDeleteFlag = false;
    pendingImageUrl = '';
    if (photoObjectUrl) {
      try { URL.revokeObjectURL(photoObjectUrl); } catch (e) {}
      photoObjectUrl = '';
    }
    const fileInput = document.getElementById('softwarePhotoFile');
    const preview = document.getElementById('softwarePhotoPreview');
    const delBtn = document.getElementById('softwarePhotoDeleteBtn');
    const note = document.getElementById('softwarePhotoNote');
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
      note.textContent = photoHint();
    }
  }

  function previewSoftwarePhotoFile() {
    const file = document.getElementById('softwarePhotoFile').files[0];
    const preview = document.getElementById('softwarePhotoPreview');
    const delBtn = document.getElementById('softwarePhotoDeleteBtn');
    const note = document.getElementById('softwarePhotoNote');
    if (!file) return;
    if (file.size > softwarePhotoLimitMb * 1024 * 1024) {
      showToast('Картинка слишком большая (макс. ' + softwarePhotoLimitMb + ' МБ)', true);
      document.getElementById('softwarePhotoFile').value = '';
      return;
    }
    photoDeleteFlag = false;
    pendingImageUrl = '';
    if (photoObjectUrl) {
      try { URL.revokeObjectURL(photoObjectUrl); } catch (e) {}
    }
    photoObjectUrl = URL.createObjectURL(file);
    preview.src = photoObjectUrl;
    preview.style.display = 'block';
    delBtn.style.display = 'none';
    note.textContent = 'Новая картинка будет сохранена после нажатия «Сохранить»';
  }

  function removeSoftwarePhoto() {
    if (!confirm('Удалить картинку?')) return;
    const preview = document.getElementById('softwarePhotoPreview');
    const delBtn = document.getElementById('softwarePhotoDeleteBtn');
    const note = document.getElementById('softwarePhotoNote');
    const cur = editingId ? software.find(function (x) { return x.id === editingId; }) : null;
    photoDeleteFlag = !!(cur && cur.photo_path);
    pendingImageUrl = '';
    if (photoObjectUrl) {
      try { URL.revokeObjectURL(photoObjectUrl); } catch (e) {}
      photoObjectUrl = '';
    }
    document.getElementById('softwarePhotoFile').value = '';
    preview.removeAttribute('src');
    preview.style.display = 'none';
    delBtn.style.display = 'none';
    note.textContent = photoDeleteFlag ? 'Картинка будет удалена после нажатия «Сохранить»' : photoHint();
  }

  function resetSoftwareFile(b) {
    fileDeleteFlag = false;
    const fileInput = document.getElementById('softwareFileInput');
    const current = document.getElementById('softwareFileCurrent');
    const currentName = document.getElementById('softwareFileCurrentName');
    const note = document.getElementById('softwareFileNote');
    fileInput.value = '';
    if (b && b.file_path) {
      current.style.display = 'flex';
      currentName.textContent = b.file_name || fileNameOf(b.file_path) || 'Файл';
      note.textContent = fileHint();
    } else {
      current.style.display = 'none';
      currentName.textContent = '';
      note.textContent = fileHint();
    }
  }

  function onSoftwareFilePicked() {
    const input = document.getElementById('softwareFileInput');
    const note = document.getElementById('softwareFileNote');
    const file = input.files[0];
    if (!file) return;
    fileDeleteFlag = false;
    if (file.size > softwareFileLimitMb * 1024 * 1024) {
      showToast('Файл слишком большой (макс. ' + softwareFileLimitMb + ' МБ)', true);
      input.value = '';
      note.textContent = fileHint();
      return;
    }
    note.textContent = 'Выбран файл: ' + file.name + ' (' + formattedSize(file.size) + '). Он будет загружен после нажатия «Сохранить»';
  }

  function removeSoftwareFile() {
    if (!confirm('Удалить файл программы?')) return;
    const cur = editingId ? software.find(function (x) { return x.id === editingId; }) : null;
    if (!(cur && cur.file_path)) return;
    fileDeleteFlag = true;
    document.getElementById('softwareFileInput').value = '';
    document.getElementById('softwareFileCurrent').style.display = 'none';
    document.getElementById('softwareFileNote').textContent = 'Файл будет удалён после нажатия «Сохранить»';
  }

  function pasteSoftwarePhotoFile(e) {
    const modal = document.getElementById('softwareModal');
    if (!modal || !modal.classList.contains('open')) return;
    const clip = e.clipboardData;
    if (!clip) return;
    let file = null;
    const items = clip.items ? Array.from(clip.items) : [];
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        file = item.getAsFile();
        if (file) break;
      }
    }
    if (!file && clip.files) {
      for (const f of Array.from(clip.files)) {
        if (f && f.type && f.type.startsWith('image/')) { file = f; break; }
      }
    }
    if (!file) return;
    e.preventDefault();
    let named = file;
    if (!/\.[a-z0-9]{2,5}$/i.test(file.name || '')) {
      const m = /^image\/([a-z0-9.+-]+)$/i.exec(file.type || '');
      let ext = m ? m[1].toLowerCase() : 'png';
      if (ext === 'jpeg') ext = 'jpg';
      named = new File([file], `image-${Date.now()}.${ext}`, { type: file.type || 'image/png', lastModified: file.lastModified });
    }
    const dt = new DataTransfer();
    dt.items.add(named);
    const input = document.getElementById('softwarePhotoFile');
    input.files = dt.files;
    previewSoftwarePhotoFile();
  }

  function openSoftwareModal(b) {
    editingId = b ? b.id : null;
    document.getElementById('softwareModalTitle').textContent = b ? 'Редактировать программу' : 'Новая программа';
    document.getElementById('softwareTitle').value = b ? (b.title || '') : '';
    document.getElementById('softwareUrl').value = b ? (b.url || '') : '';
    document.getElementById('softwareDescription').value = b ? (b.description || '') : '';
    document.getElementById('softwareImageMode').value = b && b.image_mode === 'logo' ? 'logo' : 'cover';
    document.getElementById('softwareActive').checked = b ? b.is_active !== false : true;
    document.getElementById('softwareActiveField').style.display = b ? '' : 'none';
    document.getElementById('softwareAiNote').textContent = '';
    resetSoftwarePhoto(b);
    resetSoftwareFile(b);
    document.getElementById('softwareModal').classList.add('open');
    renderIcons();
    setTimeout(function () { document.getElementById('softwareTitle').focus(); }, 50);
    ensureAiModels(false).then(function (models) {
      if (!models.personal.length && !models.profiles.length && !models.loaded) {
        document.getElementById('softwareAiNote').textContent = 'Список моделей не загрузился — доступна нативная модель';
      }
    }).catch(function () {
      document.getElementById('softwareAiNote').textContent = 'Список моделей не загрузился — доступна нативная модель';
    });
  }

  function closeSoftwareModal() {
    const m = document.getElementById('softwareModal');
    if (m) m.classList.remove('open');
    editingId = null;
    if (photoObjectUrl) {
      try { URL.revokeObjectURL(photoObjectUrl); } catch (e) {}
      photoObjectUrl = '';
    }
  }

  async function aiDescribe() {
    if (aiBusy) return;
    const title = document.getElementById('softwareTitle').value.trim();
    const url = document.getElementById('softwareUrl').value.trim();
    const cur = editingId ? software.find(function (x) { return x.id === editingId; }) : null;
    const pickedFile = document.getElementById('softwareFileInput').files[0];
    const fileName = pickedFile ? pickedFile.name : (cur && cur.file_name ? cur.file_name : '');
    if (!title && !url && !fileName) {
      showToast('Укажите название или ссылку для описания', true);
      return;
    }
    if (url && !/^https?:\/\//i.test(url)) {
      showToast('Ссылка должна начинаться с http:// или https://', true);
      return;
    }
    const profile = document.getElementById('softwareAiModel').value || 'native';
    const btn = document.getElementById('softwareAiBtn');
    const note = document.getElementById('softwareAiNote');
    aiBusy = true;
    btn.disabled = true;
    note.textContent = 'Генерируем описание…';
    let res;
    let data = {};
    try {
      res = await fetch(API + '/api/software/ai-describe', {
        method: 'POST',
        headers: hdrJson(),
        body: JSON.stringify({ title: title, url: url, file_name: fileName, profile: profile })
      });
      data = await res.json().catch(function () { return {}; });
    } catch (e) {
      aiBusy = false;
      btn.disabled = false;
      note.textContent = 'Ошибка сети при обращении к ИИ';
      showToast('Ошибка сети', true);
      return;
    }
    aiBusy = false;
    btn.disabled = false;
    if (!res.ok) {
      note.textContent = data.error || 'Не удалось сгенерировать описание';
      showToast(data.error || 'Не удалось сгенерировать описание', true);
      return;
    }
    if (data.description) {
      document.getElementById('softwareDescription').value = data.description;
    }
    let imageAccepted = false;
    let imageSkipped = false;
    if (data.image_url) {
      const preview = document.getElementById('softwarePhotoPreview');
      const delBtn = document.getElementById('softwarePhotoDeleteBtn');
      const pickedPhoto = document.getElementById('softwarePhotoFile').files[0];
      const existingPhoto = !!(cur && cur.photo_path && !photoDeleteFlag);
      if (!pickedPhoto && !existingPhoto) {
        photoDeleteFlag = false;
        pendingImageUrl = data.image_url;
        if (photoObjectUrl) {
          try { URL.revokeObjectURL(photoObjectUrl); } catch (e) {}
          photoObjectUrl = '';
        }
        preview.src = API + '/api/software/image-preview?url=' + encodeURIComponent(data.image_url) + '&token=' + encodeURIComponent(token);
        preview.style.display = 'block';
        delBtn.style.display = 'inline-block';
        document.getElementById('softwarePhotoNote').textContent = 'Картинка найдена на странице — будет загружена при сохранении';
        imageAccepted = true;
      } else {
        imageSkipped = true;
      }
    }
    const parts = [];
    if (data.description) parts.push('Описание готово');
    if (imageAccepted) parts.push('картинка найдена');
    if (imageSkipped) parts.push('картинка со страницы не применена: у записи уже есть или выбрана другая картинка');
    note.textContent = parts.join(' · ');
  }

  async function uploadSoftwarePhoto(id, file) {
    const fd = new FormData();
    fd.append('photo', file);
    const res = await fetch(API + '/api/software/' + id + '/photo', { method: 'POST', headers: hdr(), body: fd });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || 'Не удалось загрузить картинку');
    return data;
  }

  async function saveSoftware() {
    if (saving) return;
    const title = document.getElementById('softwareTitle').value.trim();
    const url = document.getElementById('softwareUrl').value.trim();
    const description = document.getElementById('softwareDescription').value.trim();
    const imageMode = document.getElementById('softwareImageMode').value === 'logo' ? 'logo' : 'cover';
    const active = document.getElementById('softwareActive').checked;
    const photoFile = document.getElementById('softwarePhotoFile').files[0];
    const fileInput = document.getElementById('softwareFileInput').files[0];
    const cur = editingId ? software.find(function (x) { return x.id === editingId; }) : null;
    const hasExistingFile = !!(cur && cur.file_path && !fileDeleteFlag);
    if (!title) { showToast('Введите название', true); return; }
    if (url && !/^https?:\/\//i.test(url)) { showToast('Ссылка должна начинаться с http:// или https://', true); return; }
    if (!url && !fileInput && !hasExistingFile) {
      showToast('Укажите ссылку или выберите файл программы', true);
      return;
    }
    if (fileInput && fileInput.size > softwareFileLimitMb * 1024 * 1024) {
      showToast('Файл слишком большой (макс. ' + softwareFileLimitMb + ' МБ)', true);
      return;
    }
    if (photoFile && photoFile.size > softwarePhotoLimitMb * 1024 * 1024) {
      showToast('Картинка слишком большая (макс. ' + softwarePhotoLimitMb + ' МБ)', true);
      return;
    }
    const fileInline = !!fileInput;
    let body;
    let headers;
    if (fileInline) {
      const fd = new FormData();
      fd.append('title', title);
      fd.append('url', url);
      fd.append('description', description);
      fd.append('image_mode', imageMode);
      if (!photoFile && pendingImageUrl) fd.append('image_url', pendingImageUrl);
      if (editingId) fd.append('is_active', active ? 'true' : 'false');
      fd.append('file', fileInput);
      headers = hdr();
      body = fd;
    } else {
      const payload = {
        title: title,
        url: url,
        description: description,
        image_mode: imageMode
      };
      if (!photoFile && pendingImageUrl) payload.image_url = pendingImageUrl;
      if (editingId) payload.is_active = active;
      headers = hdrJson();
      body = JSON.stringify(payload);
    }
    saving = true;
    const saveBtn = document.getElementById('softwareSave');
    saveBtn.disabled = true;
    let res;
    try {
      if (editingId) {
        res = await fetch(API + '/api/software/' + editingId, { method: 'PUT', headers: headers, body: body });
      } else {
        res = await fetch(API + '/api/software', { method: 'POST', headers: headers, body: body });
      }
    } catch (e) {
      saving = false;
      saveBtn.disabled = false;
      showToast('Ошибка сети', true);
      return;
    }
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      saving = false;
      saveBtn.disabled = false;
      showToast(data.error || 'Ошибка при сохранении', true);
      return;
    }
    const item = data.item || data;
    const id = editingId || item.id;
    if (!id) {
      saving = false;
      saveBtn.disabled = false;
      showToast('Не удалось определить id записи', true);
      closeSoftwareModal();
      loadSoftware();
      return;
    }
    let extraError = data.image_error || '';
    try {
      if (photoDeleteFlag) {
        if (editingId) {
          const r = await fetch(API + '/api/software/' + id + '/photo', { method: 'DELETE', headers: hdr() });
          const d = await r.json().catch(function () { return {}; });
          if (!r.ok) throw new Error(d.error || 'Не удалось удалить картинку');
        }
      }
      if (photoFile) {
        await uploadSoftwarePhoto(id, photoFile);
      }
      if (fileDeleteFlag) {
        if (editingId) {
          const r = await fetch(API + '/api/software/' + id + '/file', { method: 'DELETE', headers: hdr() });
          const d = await r.json().catch(function () { return {}; });
          if (!r.ok) throw new Error(d.error || 'Не удалось удалить файл');
        }
      }
    } catch (e) {
      extraError = extraError || e.message || 'Не удалось загрузить вложение';
    }
    saving = false;
    saveBtn.disabled = false;
    if (extraError) showToast((editingId ? 'Программа обновлена, но: ' : 'Программа создана, но: ') + extraError, true);
    else showToast(editingId ? 'Программа обновлена' : 'Программа создана');
    closeSoftwareModal();
    loadSoftware();
  }

  async function toggleSoftware(id) {
    const b = software.find(function (x) { return x.id === id; });
    if (!b) return;
    let res;
    try {
      res = await fetch(API + '/api/software/' + id, {
        method: 'PUT',
        headers: hdrJson(),
        body: JSON.stringify({
          title: b.title,
          url: b.url || '',
          description: b.description || '',
          image_mode: b.image_mode === 'logo' ? 'logo' : 'cover',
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
    if (data.item) Object.assign(b, data.item);
    else b.is_active = !b.is_active;
    renderSoftware();
    showToast(b.is_active ? 'Программа показана' : 'Программа скрыта');
  }

  async function removeSoftware(id) {
    if (!confirm('Удалить эту программу?')) return;
    let res;
    try {
      res = await fetch(API + '/api/software/' + id, { method: 'DELETE', headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети', true);
      return;
    }
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      showToast(data.error || 'Ошибка при удалении', true);
      return;
    }
    software = software.filter(function (b) { return b.id !== id; });
    renderSoftware();
    showToast('Программа удалена');
  }

  async function loadSoftware() {
    const p = new URLSearchParams();
    const q = document.getElementById('softwareSearch').value.trim();
    if (q) p.set('search', q);
    let res;
    try {
      res = await fetch(API + '/api/software' + (p.toString() ? '?' + p.toString() : ''), { headers: hdr() });
    } catch (e) {
      showToast('Ошибка сети при загрузке софта', true);
      return;
    }
    if (!res.ok) {
      showToast('Не удалось загрузить каталог софта', true);
      return;
    }
    const data = await res.json().catch(function () { return {}; });
    software = sortByType(data.items || []);
    renderSoftware();
  }

  function bindModal() {
    document.getElementById('softwareModalClose').addEventListener('click', closeSoftwareModal);
    document.getElementById('softwareCancel').addEventListener('click', closeSoftwareModal);
    document.getElementById('softwareSave').addEventListener('click', saveSoftware);
    document.getElementById('softwareAiBtn').addEventListener('click', aiDescribe);
    document.getElementById('softwarePhotoFile').addEventListener('change', previewSoftwarePhotoFile);
    document.getElementById('softwarePhotoDeleteBtn').addEventListener('click', removeSoftwarePhoto);
    document.getElementById('softwareFileInput').addEventListener('change', onSoftwareFilePicked);
    document.getElementById('softwareFileDeleteBtn').addEventListener('click', removeSoftwareFile);
    document.getElementById('softwareModal').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) closeSoftwareModal();
    });
    document.addEventListener('paste', pasteSoftwarePhotoFile);
    document.addEventListener('keydown', function (e) {
      const m = document.getElementById('softwareModal');
      const open = m && m.classList.contains('open');
      if (e.key === 'Escape' && open) closeSoftwareModal();
    });
  }

  function setSoftwareNavOpen(open) {
    document.body.classList.toggle('software-nav-open', !!open);
    const overlay = document.getElementById('softwareNavOverlay');
    if (overlay) overlay.hidden = !open;
    const btn = document.getElementById('softwareMenuBtn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function bindMobileNav() {
    const menuBtn = document.getElementById('softwareMenuBtn');
    const navOverlay = document.getElementById('softwareNavOverlay');
    const sidebar = document.getElementById('sidebar');
    if (menuBtn) menuBtn.addEventListener('click', function () {
      setSoftwareNavOpen(!document.body.classList.contains('software-nav-open'));
    });
    if (navOverlay) navOverlay.addEventListener('click', function () { setSoftwareNavOpen(false); });
    if (sidebar) {
      sidebar.addEventListener('click', function (e) {
        if (!document.body.classList.contains('software-nav-open')) return;
        if (e.target.closest('.nav-dot')) return;
        if (e.target.closest('a')) setSoftwareNavOpen(false);
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && document.body.classList.contains('software-nav-open')) setSoftwareNavOpen(false);
    });
    const mobileMq = window.matchMedia('(max-width: 900px)');
    const syncViewport = function () {
      if (mobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
      else setSoftwareNavOpen(false);
    };
    if (mobileMq.addEventListener) mobileMq.addEventListener('change', syncViewport);
    syncViewport();
  }

  function bindPage() {
    document.getElementById('softwareSearch').addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadSoftware, 300);
    });
    document.addEventListener('click', async function (e) {
      const actEl = e.target.closest('[data-action]');
      if (actEl) {
        const action = actEl.dataset.action;
        const id = parseInt(actEl.dataset.id, 10);
        if (action === 'edit') {
          const b = software.find(function (x) { return x.id === id; });
          if (b) openSoftwareModal(b);
          return;
        }
        if (action === 'toggle') { await toggleSoftware(id); return; }
        if (action === 'delete') { await removeSoftware(id); return; }
        return;
      }
      if (e.target.closest('#softwareNewBtn')) { openSoftwareModal(null); return; }
      if (e.target.closest('a')) return;
      if (e.target.closest('.software-drag')) return;
      if (e.target.closest('button')) return;
      const card = e.target.closest('.software-card');
      if (card) {
        const b = software.find(function (x) { return x.id === parseInt(card.dataset.id, 10); });
        if (b) openSoftware(b);
      }
    });
  }

  async function init() {
    if (!(await checkAuth())) return;
    buildSidebar(document.body.dataset.page);
    bindMobileNav();
    try {
      const res = await fetch(API + '/api/public-settings');
      const f = await res.json();
      const fileLimit = parseInt(f.software_file_limit_mb, 10);
      if (Number.isFinite(fileLimit) && fileLimit >= 1) softwareFileLimitMb = fileLimit;
      const photoLimit = parseInt(f.upload_file_limit_mb, 10);
      if (Number.isFinite(photoLimit) && photoLimit >= 1) softwarePhotoLimitMb = photoLimit;
    } catch (e) {}
    bindModal();
    bindPage();
    if (isAdmin()) bindDrag();
    renderIcons();
    await loadSoftware();
  }

  init();
})();
