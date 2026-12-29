(async function() {
  const API = location.origin;
  const PAGE_SIZE = 20;
  let page = 1, total = 0, searchTimer, groupsLoaded, feedbacks = [], shortsListCache = null, shortsFetchTimer = null, lastFbAutoText = '', userSettings = { settings: {}, defaults: {} }, aiActive = 'native', myModels = [], modelEditIdx = null, promptTpls = null;
  const topicReportCache = new Map();

  function hdr() { const t = sessionStorage.getItem('authToken'); return t ? { 'X-Auth-Token': t } : {}; }
  function fmtDate(d) { if (!d) return ''; if (window.datetime && datetime.fmtShortIso) return datetime.fmtShortIso(d); return d; }
  function fmtDay(d) {
    if (!d) return '';
    try { const dt = new Date(d + 'T12:00:00'); return dt.toLocaleDateString('ru-RU', { weekday: 'short' }); } catch (e) { return ''; }
  }
  function escapeHtml(s) { return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;'); }

  function aiBadge(s) {
    switch (s) {
      case 'pending': return '<span class="ai-badge pending">Ожидает</span>';
      case 'processing': return '<span class="ai-badge processing">В обработке</span>';
      case 'done': return '<span class="ai-badge done">Готово</span>';
      case 'error': return '<span class="ai-badge error">Ошибка</span>';
      case 'skipped': return '<span class="ai-badge skipped">Пропущен</span>';
      default: return '<span class="ai-badge none">Без ИИ</span>';
    }
  }

  function fbAuthorHtml(f, label) {
    const name = String(f.author_name || f.author_username || '').trim();
    if (!name) return '';
    const av = f.author_avatar
      ? `<span class="fb-author-av"><img src="${escapeHtml(thumbSrc(f.author_avatar))}" alt="" loading="lazy"></span>`
      : `<span class="fb-author-av">${escapeHtml(name.charAt(0).toUpperCase())}</span>`;
    return `<span class="fb-author" title="${escapeHtml(label || 'Автор отзыва')}: ${escapeHtml(name)}">${av}<span class="fb-author-name">${escapeHtml(name)}</span></span>`;
  }

  function fbItemHtml(f) {
    const text = (f.text||'').trim();
    const del = f.deleted_at ? ' style="opacity:.5"' : '';
    const day = fmtDay(f.feedback_date);
    const hasAiInfo = f.ai_status !== 'none' || !!f.ai_prompt;
    const aiDone = f.ai_status === 'done';
    const aiMade = aiDone ? ' fb-ai-made' : '';
    const canWrite = !aiDone || f.author_id == null || isAdmin() || Number(f.author_id) === Number(currentUser && currentUser.id);
    const actions = canWrite ? `${hasAiInfo ? `<button type="button" class="btn-link" data-aiinfo="${f.id}">AI</button>` : ''}
          ${f.ai_status === 'error' ? `<button type="button" class="btn-link" data-retry="${f.id}">Повторить</button>` : ''}
          ${f.deleted_at ? '' : `<button type="button" class="btn-link" data-sent="${f.id}">${f.sent_at ? 'Вернуть' : 'Отправлено'}</button>`}
          ${aiMade ? `<button type="button" class="icon-btn" data-quick="${f.id}" title="Быстрое редактирование"><i data-lucide="zap"></i></button>` : ''}
          <button type="button" class="icon-btn" data-versions="${f.id}" title="История версий"><i data-lucide="history"></i></button>
          <button type="button" class="icon-btn" data-edit="${f.id}" title="Изменить"><i data-lucide="pencil"></i></button>
          <button type="button" class="icon-btn danger" data-del="${f.id}" title="${f.deleted_at ? 'Удалить навсегда' : 'Удалить'}"><i data-lucide="trash-2"></i></button>
          ${f.deleted_at ? `<button type="button" class="btn-link" data-restore="${f.id}">Восстановить</button>` : ''}` : '';
    return `<div class="lesson-item feedback-item${aiMade}" data-id="${f.id}"${del}>
      ${f.deleted_at ? `<div class="fb-card-meta"><span class="lesson-badge">Удалён</span></div>` : ''}
      <div class="fb-card-resident">
        ${cardResidentPhoto(f.resident)}
        <div class="fb-card-info">
          <div class="fb-card-group-row">
            <span class="lesson-author">${escapeHtml(f.group_name||'')}</span>
            <span class="lesson-when">${fmtDate(f.feedback_date)}${day ? ` · ${day}` : ''}</span>
            ${actions ? `<div class="lesson-actions">${actions}</div>` : ''}
          </div>
          ${f.resident ? `<div class="lesson-group">${escapeHtml(f.resident)}</div>` : ''}
          ${f.topic ? `<div class="lesson-topic">${escapeHtml(f.topic)}</div>` : ''}
        </div>
      </div>
      ${text ? `<div class="lesson-text">${linkifyTextHtml(text)}</div>` : ''}
      <div class="fb-card-foot">
        ${aiBadge(f.ai_status)}
        ${f.sent_at ? '<span class="ai-badge ai-badge-sent">Отправлено</span>' : ''}
        ${aiMade ? fbAuthorHtml(f) : ''}
      </div>
      <div class="fb-ai-pop" id="fbAiPop-${f.id}" hidden>${fbAiInfoHtml(f)}</div>
    </div>`;
  }

  function fmtDurMs(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)} с` : `${Math.round(ms)} мс`;
  }

  function fmtTs(v) {
    if (!v) return '';
    try { if (typeof fmtFull === 'function') return fmtFull(v) || String(v); } catch (e) {}
    return String(v);
  }

  function fbAiInfoHtml(f) {
    let html = `<div class="fb-ai-row"><span>Статус</span>${aiBadge(f.ai_status)}</div>`;
    html += `<div class="fb-ai-row"><span>Модель</span><b>${escapeHtml(f.ai_model || '—')}</b></div>`;
    const dur = fmtDurMs(f.ai_duration_ms);
    html += `<div class="fb-ai-row"><span>Время ответа</span><b>${escapeHtml(dur || '—')}</b></div>`;
    if (f.ai_checked_at) html += `<div class="fb-ai-row"><span>Проверено</span><b>${escapeHtml(fmtTs(f.ai_checked_at))}</b></div>`;
    if (f.ai_error) html += `<div class="fb-ai-err"><b>Ошибка:</b> ${escapeHtml(f.ai_error)}</div>`;
    if (f.ai_prompt) {
      html += `<div class="fb-ai-label">Промпт, отправленный в модель</div><pre>${escapeHtml(f.ai_prompt)}</pre>`;
    } else {
      html += '<div class="fb-ai-empty">Нет данных о запуске ИИ</div>';
    }
    return html;
  }

  function closeAiPops() {
    document.querySelectorAll('.fb-ai-pop').forEach(p => { p.hidden = true; });
  }

  document.addEventListener('click', e => {
    if (e.target.closest('[data-aiinfo]') || e.target.closest('.fb-ai-pop')) return;
    closeAiPops();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAiPops(); });

  function ensureModal() {
    let m = document.getElementById('feedbackModal');
    if (m) return m;
    m = document.createElement('div');
    m.className = 'modal-overlay';
    m.id = 'feedbackModal';
    document.body.appendChild(m);
    return m;
  }

  function ensureVersionsModal() {
    let m = document.getElementById('fbVersionsModal');
    if (!m) {
      m = document.createElement('div');
      m.className = 'modal-overlay';
      m.id = 'fbVersionsModal';
      m.innerHTML = `
      <div class="edit-modal version-modal">
        <div class="fb-modal-head">
          <h3 id="fbVersionsTitle">История версий отзыва</h3>
          <button type="button" class="icon-btn" id="fbVersionsCloseBtn" title="Закрыть"><i data-lucide="x"></i></button>
        </div>
        <div class="settings-field" style="padding:10px 14px">
          <div id="fbVersionsList"><div class="empty">Загрузка…</div></div>
        </div>
        <div class="card-foot" style="justify-content:flex-end;gap:8px">
          <button type="button" class="btn-primary ghost" id="fbVersionsCloseBtnFoot">Закрыть</button>
        </div>
      </div>`;
      document.body.appendChild(m);
    }
    if (!m.dataset.versionHandlers) {
      m.dataset.versionHandlers = '1';
      m.addEventListener('click', e => { if (e.target === m) closeVersionsModal(); });
      m.querySelectorAll('button[id^="fbVersionsClose"]').forEach(btn => {
        btn.addEventListener('click', closeVersionsModal);
      });
    }
    return m;
  }

  function closeVersionsModal() {
    const m = document.getElementById('fbVersionsModal');
    if (m) m.classList.remove('open');
  }

  function feedbackVersionItemHtml(v, index) {
    const labels = { manual: 'Тьютор', ai: 'ИИ', restore: 'Восстановлено' };
    const label = labels[v.source] || v.source || 'Версия';
    const who = v.author_name || v.author_username || '';
    return `
      <div class="lesson-version${index === 0 ? ' current' : ''}">
        <div class="lesson-version-head">
          <span class="lesson-version-label">${esc(label)}</span>
          <span class="lesson-version-time">${esc(fmtTs(v.created_at))}</span>
        </div>
        <div class="lesson-version-text">${esc(v.text || '')}</div>
        <div class="lesson-version-foot">
          ${who ? `<span class="lesson-version-author">${esc(who)}</span>` : ''}
          ${index === 0 ? '<span class="lesson-badge">текущая</span>' : ''}
        </div>
      </div>`;
  }

  async function openVersionsModal(id) {
    const modal = ensureVersionsModal();
    const list = modal.querySelector('#fbVersionsList');
    list.innerHTML = '<div class="empty">Загрузка…</div>';
    modal.classList.add('open');
    renderIcons();
    try {
      const res = await fetch(`${API}/api/feedbacks/${id}/versions`, { headers: hdr() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { list.innerHTML = `<div class="empty">${esc(data.error || 'Не удалось загрузить историю')}</div>`; return; }
      const items = data.items || [];
      if (!items.length) { list.innerHTML = '<div class="empty">Версий пока нет</div>'; return; }
      list.innerHTML = items.map(feedbackVersionItemHtml).join('');
      renderIcons();
    } catch {
      list.innerHTML = '<div class="empty">Ошибка сети</div>';
    }
  }

  function openModal({id}) {
    const m = document.getElementById('feedbackModal');
    if (!m) return;
    m.classList.add('open');
    resetForm();
    if (id) loadFeedback(id);
  }
  function closeModal() {
    const m = document.getElementById('feedbackModal');
    if (m) m.classList.remove('open');
    closePromptModal();
  }

  function closePromptModal() {
    const m = document.getElementById('fbPromptModal');
    if (m) m.classList.remove('open');
  }

  function updatePromptCount() {
    const el = document.getElementById('fbPromptCount');
    const ta = document.getElementById('fbPromptText');
    if (el && ta) el.textContent = `${ta.value.length} / 15000`;
  }

  function parsePromptTemplates() {
    let data = null;
    try { data = JSON.parse(userSettings.settings.feedback_prompts || ''); } catch (e) {}
    let items = data && Array.isArray(data.items) ? data.items : [];
    items = items
      .filter(t => t && typeof t === 'object' && String(t.id || '').trim())
      .map(t => ({ id: String(t.id).trim(), name: String(t.name || '').trim() || 'Шаблон', text: String(t.text || '').slice(0, 15000) }));
    if (!items.length) items = [{ id: 'tpl-legacy', name: 'Шаблон', text: userSettings.settings.feedback_prompt || '' }];
    let active = data ? String(data.active || '').trim() : '';
    if (!items.some(t => t.id === active)) active = items[0].id;
    return { active, items };
  }

  function renderPromptTemplates() {
    const sel = document.getElementById('fbPromptTpl');
    if (!sel || !promptTpls) return;
    const name = document.getElementById('fbPromptTplName');
    const del = document.getElementById('fbPromptTplDel');
    const ta = document.getElementById('fbPromptText');
    sel.innerHTML = promptTpls.items.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
    sel.value = promptTpls.active;
    const act = promptTpls.items.find(t => t.id === promptTpls.active);
    if (name) name.value = act ? act.name : '';
    if (del) del.disabled = promptTpls.items.length <= 1;
    if (ta && act) ta.value = act.text;
    updatePromptCount();
  }

  function promptTextSync() {
    const ta = document.getElementById('fbPromptText');
    const act = promptTpls && promptTpls.items.find(t => t.id === promptTpls.active);
    if (ta && act) act.text = ta.value;
    updatePromptCount();
  }

  function addPromptTemplate() {
    if (!promptTpls) return;
    if (promptTpls.items.length >= 20) return alert('Не больше 20 шаблонов');
    promptTextSync();
    const id = `tpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    promptTpls.items.push({ id, name: `Шаблон ${promptTpls.items.length + 1}`, text: '' });
    promptTpls.active = id;
    renderPromptTemplates();
    const name = document.getElementById('fbPromptTplName');
    if (name) { name.focus(); name.select(); }
  }

  function deletePromptTemplate() {
    if (!promptTpls || promptTpls.items.length <= 1) return;
    promptTextSync();
    const act = promptTpls.items.find(t => t.id === promptTpls.active);
    if (!confirm(`Удалить шаблон «${act ? act.name : ''}»?`)) return;
    const idx = promptTpls.items.findIndex(t => t.id === promptTpls.active);
    promptTpls.items.splice(idx, 1);
    promptTpls.active = promptTpls.items[Math.min(idx, promptTpls.items.length - 1)].id;
    renderPromptTemplates();
  }

  async function loadUserSettings() {
    try {
      const r = await fetch(`${API}/api/user-settings`, { headers: hdr() });
      if (!r.ok) return;
      const j = await r.json();
      userSettings.settings = j.settings || {};
      userSettings.defaults = j.defaults || {};
      parseMyModels();
    } catch (e) {}
  }

  function parseMyModels() {
    try { myModels = JSON.parse(userSettings.settings.feedback_models || '[]'); } catch (e) { myModels = []; }
    if (!Array.isArray(myModels)) myModels = [];
  }

  function myModelsOptgroup() {
    const grp = document.createElement('optgroup');
    grp.label = 'Мои модели';
    myModels.forEach(m => {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.name;
      grp.appendChild(o);
    });
    return grp;
  }

  function nativeOption(label) {
    const o = document.createElement('option');
    o.value = 'native';
    o.textContent = label;
    return o;
  }

  function renderModelsList() {
    const el = document.getElementById('fbModelsList');
    if (!el) return;
    const cnt = document.getElementById('fbModelsCount');
    if (cnt) cnt.textContent = myModels.length ? ` (${myModels.length})` : '';
    if (!myModels.length) {
      el.innerHTML = '<div class="hint">Своих моделей нет — используются системные</div>';
      return;
    }
    el.innerHTML = myModels.map((m, i) => `
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:4px 0">
        <span>${escapeHtml(m.name)} — <span class="muted">${escapeHtml(m.model)}</span></span>
        <span style="display:flex;gap:6px">
          <button type="button" class="btn-xs" data-medit="${i}">Изменить</button>
          <button type="button" class="btn-xs" data-mdel="${i}">Удалить</button>
        </span>
      </div>`).join('');
  }

  function showModelForm(idx) {
    modelEditIdx = idx;
    const m = idx == null ? null : myModels[idx];
    document.getElementById('fbMName').value = m ? m.name : '';
    document.getElementById('fbMModel').value = m ? m.model : '';
    document.getElementById('fbMUrl').value = m ? m.base_url : '';
    document.getElementById('fbMKey').value = m ? (m.api_key || '') : '';
    document.getElementById('fbMMaxTok').value = m && m.max_tokens ? m.max_tokens : '';
    document.getElementById('fbModelEdit').hidden = false;
    document.getElementById('fbMName').focus();
  }

  function hideModelForm() {
    const el = document.getElementById('fbModelEdit');
    if (el) el.hidden = true;
    modelEditIdx = null;
  }

  function saveModelForm() {
    const name = document.getElementById('fbMName').value.trim();
    const model = document.getElementById('fbMModel').value.trim();
    const base = document.getElementById('fbMUrl').value.trim().replace(/\/+$/, '');
    const key = document.getElementById('fbMKey').value.trim();
    const tok = document.getElementById('fbMMaxTok').value.trim();
    if (!name) return alert('Укажите название модели');
    if (!model) return alert('Укажите имя модели');
    try {
      const u = new URL(base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad');
    } catch (e) { return alert('Base URL должен начинаться с http:// или https://'); }
    let maxTokens = null;
    if (tok) {
      maxTokens = parseInt(tok, 10);
      if (!Number.isFinite(maxTokens) || maxTokens < 16 || maxTokens > 131072) return alert('max_tokens: 16–131072');
    }
    if (modelEditIdx == null && myModels.length >= 10) return alert('Не больше 10 моделей');
    const entry = {
      id: modelEditIdx == null ? `me-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` : myModels[modelEditIdx].id,
      name, model, base_url: base, api_key: key, max_tokens: maxTokens
    };
    if (modelEditIdx == null) myModels.push(entry); else myModels[modelEditIdx] = entry;
    hideModelForm();
    renderModelsList();
    refreshModelSelects();
  }

  function deleteModel(i) {
    const m = myModels[i];
    if (!m) return;
    if (!confirm(`Удалить модель «${m.name}»?`)) return;
    myModels.splice(i, 1);
    const dst = document.getElementById('fbDefaultModel');
    if (dst && dst.value === m.id) dst.value = '';
    renderModelsList();
    refreshModelSelects();
  }

  function fillDefaultModelOptions(preserve) {
    const src = document.getElementById('fbModel');
    const dst = document.getElementById('fbDefaultModel');
    if (!src || !dst) return;
    dst.innerHTML = '<option value="">Активная модель по умолчанию</option>' + src.innerHTML;
    dst.value = preserve || '';
    if (preserve && dst.value !== preserve) {
      const o = document.createElement('option');
      o.value = preserve;
      o.textContent = `${preserve} (недоступна)`;
      dst.appendChild(o);
      dst.value = preserve;
    }
  }

  async function refreshModelSelects() {
    const keep = document.getElementById('fbDefaultModel').value;
    await loadAiProfiles();
    fillDefaultModelOptions(keep);
  }

  function openPromptModal() {
    fillDefaultModelOptions(userSettings.settings.feedback_profile);
    promptTpls = parsePromptTemplates();
    const ta = document.getElementById('fbPromptText');
    ta.placeholder = userSettings.defaults.feedback_prompt || 'Системный шаблон';
    renderPromptTemplates();
    document.getElementById('fbPromptStatus').hidden = true;
    hideModelForm();
    renderModelsList();
    document.getElementById('fbPromptModal').classList.add('open');
    if (window.lucide) lucide.createIcons();
  }

  async function savePromptSettings() {
    const st = document.getElementById('fbPromptStatus');
    if (!document.getElementById('fbModel').options.length) {
      st.hidden = false;
      st.innerHTML = '<span class="ai-badge error">Список моделей не загружен — сохранение отменено</span>';
      return;
    }
    promptTextSync();
    if (promptTpls) promptTpls.items.forEach(t => { t.name = String(t.name || '').trim() || 'Шаблон'; });
    const activeTpl = promptTpls && promptTpls.items.find(t => t.id === promptTpls.active);
    const body = {
      settings: {
        feedback_prompt: activeTpl ? activeTpl.text.trim() : '',
        feedback_prompts: promptTpls ? JSON.stringify(promptTpls) : '',
        feedback_profile: document.getElementById('fbDefaultModel').value || '',
        feedback_models: myModels.length ? JSON.stringify(myModels) : '',
      }
    };
    try {
      const r = await fetch(`${API}/api/user-settings`, { method: 'PUT', headers: {...hdr(), 'Content-Type': 'application/json'}, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        st.hidden = false;
        st.innerHTML = `<span class="ai-badge error">${escapeHtml(j.error || 'Не удалось сохранить')}</span>`;
        return;
      }
      userSettings.settings = j.settings || {};
      userSettings.defaults = j.defaults || userSettings.defaults;
      promptTpls = parsePromptTemplates();
      parseMyModels();
      renderModelsList();
      await loadAiProfiles();
      st.hidden = false;
      st.innerHTML = '<span class="ai-badge done">Сохранено</span>';
      setTimeout(closePromptModal, 700);
    } catch (e) {
      st.hidden = false;
      st.innerHTML = '<span class="ai-badge error">Не удалось сохранить</span>';
    }
  }

  function todayIso() {
    try { if (window.datetime && datetime.todayIso) return datetime.todayIso(); } catch (e) {}
    const d = new Date(); const y=d.getFullYear(), mo=String(d.getMonth()+1).padStart(2,'0'), da=String(d.getDate()).padStart(2,'0'); return `${y}-${mo}-${da}`;
  }

  let residentNamesLoaded = false;
  const residentGroups = new Map();
  const residentLastDates = new Map();
  const normName = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  async function loadResidentNames() {
    if (residentNamesLoaded) return;
    try {
      const r = await fetch(`${API}/api/students/names-with-groups`, { headers: hdr() });
      if (!r.ok) return;
      const rows = await r.json();
      residentGroups.clear();
      residentLastDates.clear();
      (rows||[]).forEach(x => {
        const k = normName(x.name);
        if (k && !residentGroups.has(k)) residentGroups.set(k, x.group_id);
        if (k && x.last_date && !residentLastDates.has(k)) residentLastDates.set(k, x.last_date);
      });
      const dl = document.getElementById('fbResidentList');
      if (dl) dl.innerHTML = (rows||[]).map(x => `<option value="${escapeHtml(x.name)}">`).join('');
      const fdl = document.getElementById('fwResidentList');
      if (fdl) fdl.innerHTML = (rows||[]).map(x => `<option value="${escapeHtml(x.name)}">`).join('');
      residentNamesLoaded = true;
    } catch (e) {}
  }

  function applyResidentGroup() {
    const k = normName(document.getElementById('fbResident').value);
    if (!k || !residentGroups.has(k)) return;
    const gid = residentGroups.get(k);
    const sel = document.getElementById('fbGroup');
    if (!gid || !sel) return;
    if (![...sel.options].some(o => o.value === String(gid))) return;
    sel.value = String(gid);
  }

  function weekAgoIso() {
    try { if (typeof isoAddDays === 'function') return isoAddDays(todayIso(), -7); } catch (e) {}
    const d = new Date(); d.setDate(d.getDate() - 7);
    const y=d.getFullYear(), mo=String(d.getMonth()+1).padStart(2,'0'), da=String(d.getDate()).padStart(2,'0');
    return `${y}-${mo}-${da}`;
  }

  function fmtDateLong(iso) {
    try { if (typeof fmtDateOnlyLongIso === 'function') return fmtDateOnlyLongIso(iso); } catch (e) {}
    return iso || '';
  }

  function journalLink(name, iso) {
    return `journal.html?student=${encodeURIComponent(name)}&date=${encodeURIComponent(iso)}`;
  }

  function applyResidentDateInfo() {
    const inp = document.getElementById('fbResident');
    const info = document.getElementById('fbResidentAtt');
    if (!inp || !info) return;
    const name = inp.value.trim();
    const k = normName(name);
    const last = k ? residentLastDates.get(k) : '';
    if (!last) { info.innerHTML = ''; info.hidden = true; return; }
    info.hidden = false;
    info.innerHTML = `<b>${escapeHtml(fmtDateLong(last))}</b> — <a href="${escapeHtml(journalLink(name, last))}" target="_blank" rel="noopener">посмотреть в журнале</a>`;
  }

  function applyResidentAutoDate() {
    if (document.getElementById('fbId').value) return;
    const k = normName(document.getElementById('fbResident').value);
    if (!k || !residentGroups.has(k)) return;
    const last = residentLastDates.get(k) || '';
    const dateEl = document.getElementById('fbDate');
    dateEl.value = (last && last >= weekAgoIso()) ? last : todayIso();
  }

  let fbWorksTimer = null, fbWorksSeq = 0, fbPastTimer = null;
  const FB_WORKS_FALLBACK_DAYS = 30;

  function fbIsImageFile(name) {
    return /\.(jpe?g|jfif|png|gif|webp|bmp|avif|svg|ico)$/i.test(String(name || ''));
  }

  function fbIsPlayableVideo(name) {
    return /\.(mp4|m4v|webm|ogv)$/i.test(String(name || ''));
  }

  function fbEntryWhen(iso) {
    try { if (typeof fmtDateTime === 'function') return fmtDateTime(iso); } catch (e) {}
    return iso ? String(iso).slice(0, 10) : '';
  }

  async function fetchResidentWorks() {
    const wrap = document.getElementById('fbWorksWrap');
    const list = document.getElementById('fbWorksList');
    const dateEl = document.getElementById('fbDate');
    if (!wrap || !list) return;
    const name = document.getElementById('fbResident').value.trim();
    const k = normName(name);
    const date = dateEl ? dateEl.value : '';
    if (!k || !residentGroups.has(k) || !date) {
      wrap.style.display = 'none';
      list.innerHTML = '';
      return;
    }
    const seq = ++fbWorksSeq;
    try {
      const fbId = document.getElementById('fbId').value;
      const qp = new URLSearchParams({ resident: name, before: date });
      if (fbId) qp.set('exclude', fbId);
      let prev = '';
      try {
        const pr = await fetch(`${API}/api/feedbacks/prev-date?${qp}`, { headers: hdr() });
        if (pr.ok) { const pd = await pr.json(); prev = pd.date || ''; }
      } catch (e) {}
      if (seq !== fbWorksSeq) return;
      const from = prev ? isoAddDays(prev, 1) : isoAddDays(todayIso(), -FB_WORKS_FALLBACK_DAYS);
      const p = new URLSearchParams({ student_name: name, date_from: from, date_to: date, limit: '200' });
      const r = await fetch(`${API}/api/entries?${p}`, { headers: hdr() });
      if (seq !== fbWorksSeq) return;
      if (!r.ok) { wrap.style.display = 'none'; list.innerHTML = ''; return; }
      const d = await r.json();
      if (seq !== fbWorksSeq) return;
      renderResidentWorks(d.entries || [], name, from, date, !!prev);
    } catch (e) {}
  }

  function renderResidentWorks(entries, name, from, to, hasPrev) {
    const wrap = document.getElementById('fbWorksWrap');
    const list = document.getElementById('fbWorksList');
    const dateEl = document.getElementById('fbWorksDate');
    const link = document.getElementById('fbWorksJournal');
    if (!wrap || !list) return;
    if (dateEl) dateEl.textContent = hasPrev ? `с ${fmtDateLong(from)} по ${fmtDateLong(to)}` : `за последние ${FB_WORKS_FALLBACK_DAYS} дней`;
    if (link) { link.href = journalLink(name, to); link.hidden = false; }
    const FB_WORKS_MAX_ENTRIES = 4;
    const blocks = [];
    let hidden = 0;
    entries.forEach(e => {
      const files = e.files || [];
      if (!files.length) return;
      if (blocks.length >= FB_WORKS_MAX_ENTRIES) { hidden++; return; }
      const filesHtml = files.map(f => {
        const url = `${API}/api/files/${f.token}`;
        if (fbIsImageFile(f.name)) {
          return `<a href="#" class="fb-work-thumb" data-img="${escapeHtml(url)}" title="${escapeHtml(f.name)}"><img src="${escapeHtml(thumbSrc(url))}" alt="${escapeHtml(f.name)}" loading="lazy"></a>`;
        }
        const href = fbIsPlayableVideo(f.name) ? `${url}?play=1` : url;
        return `<a class="fb-work-file" href="${escapeHtml(href)}" title="Скачать">${escapeHtml(f.name)}</a>`;
      }).join('');
      const when = fbEntryWhen(e.created_at);
      const txt = escapeHtml((e.description || '').slice(0, 160));
      blocks.push(`<div class="fb-work">${when ? `<div class="fb-work-head">${escapeHtml(when)}</div>` : ''}${txt ? `<div class="fb-work-text">${txt}</div>` : ''}<div class="fb-work-files">${filesHtml}</div></div>`);
    });
    if (!blocks.length) {
      list.innerHTML = '<div class="fb-works-empty">За выбранный период прикреплённых файлов нет</div>';
    } else {
      const more = hidden ? `<div class="fb-works-empty">…и ещё записей: ${hidden}</div>` : '';
      list.innerHTML = blocks.join('') + more;
    }
    wrap.style.display = '';
  }

  function applyResidentContext() {
    applyResidentGroup();
    applyResidentDateInfo();
    applyResidentAutoDate();
    applyResidentPhoto();
    applyMarkStripe();
    clearTimeout(fbWorksTimer);
    fbWorksTimer = setTimeout(fetchResidentWorks, 300);
    if (document.getElementById('fbPastCheck').checked && !document.getElementById('fbId').value) {
      clearTimeout(fbPastTimer);
      fbPastTimer = setTimeout(loadLastPastReview, 400);
    }
  }

  let studentPhotosLoaded = false;
  const studentPhotos = new Map();
  async function loadStudentPhotos() {
    if (studentPhotosLoaded) return;
    try {
      const r = await fetch(`${API}/api/students`, { headers: hdr() });
      if (!r.ok) return;
      const rows = await r.json();
      studentPhotos.clear();
      (rows||[]).forEach(s => {
        const parts = String(s.name || '').trim().split(/\s+/).filter(Boolean);
        const k = normName(parts.join(' '));
        if (!k || !s.photo_path) return;
        if (!studentPhotos.has(k)) studentPhotos.set(k, s.photo_path);
        const rk = normName(parts.slice().reverse().join(' '));
        if (rk && !studentPhotos.has(rk)) studentPhotos.set(rk, s.photo_path);
      });
      studentPhotosLoaded = true;
    } catch (e) {}
  }

  function fbStudentThumb(p) {
    if (typeof p === 'string' && p.startsWith('/uploads/')) return `${API}/uploads/thumb/${p.slice('/uploads/'.length)}`;
    return thumbSrc(p);
  }

  function fbPhotoFull(p) { return p ? (p.startsWith('/') ? `${API}${p}` : p) : ''; }

  function cardResidentPhoto(name) {
    const k = normName(name);
    const p = k ? studentPhotos.get(k) : '';
    if (!p) return '';
    return `<button type="button" class="student-avatar fb-card-photo" data-img="${escapeHtml(fbPhotoFull(p))}" title="Увеличить фото"><img src="${escapeHtml(fbStudentThumb(p))}" alt="" loading="lazy"></button>`;
  }

  function fbPhotoStripeHtml() {
    return '<span class="fb-mark-stripe" id="fbMarkStripe" hidden></span>';
  }

  function applyResidentPhoto() {
    const el = document.getElementById('fbResidentPhoto');
    if (!el) return;
    const k = normName(document.getElementById('fbResident').value);
    const p = k ? studentPhotos.get(k) : '';
    let img = el.querySelector('img');
    let stripe = el.querySelector('#fbMarkStripe');
    if (!img || !stripe || img.parentElement === stripe) {
      el.innerHTML = '<img src="" alt="" loading="lazy">' + fbPhotoStripeHtml();
      img = el.querySelector('img');
      stripe = el.querySelector('#fbMarkStripe');
      delete el.dataset.photoPath;
    }
    if (!p) {
      el.hidden = true;
      el.removeAttribute('data-img');
      delete el.dataset.photoPath;
      if (img) img.src = '';
      if (stripe) stripe.hidden = true;
      return;
    }
    if (el.dataset.photoPath !== p) {
      el.dataset.photoPath = p;
      el.dataset.img = fbPhotoFull(p);
      el.title = 'Увеличить фото';
      if (img) img.src = fbStudentThumb(p);
    }
    el.hidden = false;
  }

  let workMarksLoaded = false;
  const workMarks = new Map();
  async function loadWorkMarks() {
    if (workMarksLoaded) return;
    try {
      const r = await fetch(`${API}/api/feedbacks/work-marks`, { headers: hdr() });
      if (!r.ok) return;
      const d = await r.json();
      workMarks.clear();
      (d.items || []).forEach(x => {
        const k = normName(x.name);
        if (k && !workMarks.has(k)) workMarks.set(k, x);
      });
      workMarksLoaded = true;
    } catch (e) {}
  }

  async function loadImgbbConfig() {
    try {
      const r = await fetch(`${API}/api/public-settings`);
      if (!r.ok) return;
      const s = await r.json();
      if (window.WhatIDoImgBB) {
        window.WhatIDoImgBB.configure(s.feedback_imgbb_url || '', s.feedback_imgbb_key || '');
      }
    } catch (e) {}
  }

  let fbImgbbSelected = null;
  let fbImgbbTextBox = 'fbText';
  async function openImgbbPicker(textId, residentName) {
    fbImgbbTextBox = textId || 'fbText';
    const resident = residentName != null ? String(residentName) : document.getElementById('fbResident').value.trim();
    const inp = document.getElementById('fbImgbbResident');
    const list = document.getElementById('fbImgbbList');
    const empty = document.getElementById('fbImgbbEmpty');
    const ok = document.getElementById('fbImgbbModalOk');
    if (!inp || !list || !empty || !ok) return;
    inp.value = resident;
    fbImgbbSelected = null;
    ok.disabled = true;
    list.innerHTML = '';
    empty.hidden = true;
    document.getElementById('fbImgbbModal').classList.add('open');
    if (!resident) { empty.hidden = false; empty.textContent = 'Укажите ученика в поле «Фамилия/Имя резидента»'; return; }
    try {
      const p = new URLSearchParams({ student_name: resident, limit: '200' });
      const r = await fetch(`${API}/api/entries?${p}`, { headers: hdr() });
      if (!r.ok) { empty.hidden = false; empty.textContent = 'Не удалось загрузить работы'; return; }
      const d = await r.json();
      const entries = (d.items || d.entries || []).filter(e => {
        const files = (e.files || []).filter(f => fbIsImageFile(f.name));
        return files.length > 0;
      });
      renderImgbbWorks(entries);
    } catch (e) { empty.hidden = false; empty.textContent = 'Ошибка загрузки работ'; }
  }

  function renderImgbbWorks(entries) {
    const list = document.getElementById('fbImgbbList');
    const empty = document.getElementById('fbImgbbEmpty');
    if (!list) return;
    list.innerHTML = '';
    if (!entries.length) { empty.hidden = false; return; }
    empty.hidden = true;
    entries.forEach(e => {
      const files = (e.files || []).filter(f => fbIsImageFile(f.name));
      if (!files.length) return;
      const f = files[0];
      const url = `${API}/api/files/${f.token}`;
      const item = document.createElement('div');
      item.className = 'fb-imgbb-item';
      item.style.cssText = 'border:1px solid var(--border);border-radius:8px;overflow:hidden;background:var(--bg);cursor:pointer;display:flex;flex-direction:column;align-items:center';
      item.dataset.url = url;
      item.dataset.name = f.name || '';
      item.innerHTML = `<img src="${escapeHtml(thumbSrc(url))}" alt="${escapeHtml(f.name)}" style="width:100%;height:120px;object-fit:cover;display:block"><div style="padding:6px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;width:100%;box-sizing:border-box">${escapeHtml(f.name || '')}</div>`;
      item.addEventListener('click', () => {
        document.querySelectorAll('.fb-imgbb-item').forEach(x => { x.style.borderColor = 'var(--border)'; x.style.background = 'var(--bg)'; });
        item.style.borderColor = 'var(--accent)';
        item.style.background = 'rgba(99,102,241,.08)';
        fbImgbbSelected = { url: item.dataset.url, name: item.dataset.name };
        document.getElementById('fbImgbbModalOk').disabled = false;
      });
      list.appendChild(item);
    });
  }

  function closeImgbbPicker() {
    document.getElementById('fbImgbbModal').classList.remove('open');
    fbImgbbSelected = null;
    document.getElementById('fbImgbbModalOk').disabled = true;
  }

  function applyMarkStripe() {
    const el = document.getElementById('fbMarkStripe');
    const photo = document.getElementById('fbResidentPhoto');
    if (!el || !photo) return;
    const k = normName(document.getElementById('fbResident').value);
    const m = k ? workMarks.get(k) : null;
    if (!m) {
      el.hidden = true;
      el.style.borderColor = 'transparent';
      el.style.boxShadow = 'none';
      photo.title = 'Увеличить фото';
      return;
    }
    const t = Math.max(-4, Math.min(4, m.total));
    const hue = Math.round(120 * (t + 4) / 8);
    el.hidden = false;
    el.style.borderColor = `hsl(${hue}, 72%, 45%)`;
    el.style.boxShadow = `inset 0 0 10px hsla(${hue}, 72%, 45%, .4)`;
    photo.title = `Отметки к занятиям: ${m.total > 0 ? '+' : ''}${m.total} (отметок: ${m.marks})`;
  }

  let topicsLoaded = false;
  async function loadTopics() {
    if (topicsLoaded) return;
    try {
      const r = await fetch(`${API}/api/lesson-reports/topics`, { headers: hdr() });
      if (!r.ok) return;
      const topics = await r.json();
      const dl = document.getElementById('fbTopicList');
      if (dl) dl.innerHTML = (topics||[]).map(t => `<option value="${escapeHtml(t)}">`).join('');
      topicsLoaded = true;
    } catch (e) {}
  }

  async function applyTopicText() {
    const topicEl = document.getElementById('fbTopic');
    const textEl = document.getElementById('fbText');
    const hint = document.getElementById('fbTextHint');
    const topic = topicEl.value.trim();
    if (!topic) return;
    let rep = topicReportCache.get(topic);
    if (rep === undefined) {
      try {
        const r = await fetch(`${API}/api/lesson-reports/by-topic?topic=${encodeURIComponent(topic)}`, { headers: hdr() });
        rep = r.ok ? (await r.json()).report : null;
      } catch (e) { return; }
      topicReportCache.set(topic, rep);
    }
    const next = (rep && rep.text || '').trim();
    if (!next) return;
    const cur = textEl.value;
    if (cur.trim() && cur !== lastFbAutoText) return;
    textEl.value = next;
    lastFbAutoText = next;
    hint.textContent = `${next.length} / 5000`;
  }

  async function loadGroups() {
    if (groupsLoaded) return;
    try {
      const r = await fetch(`${API}/api/groups`, { headers: hdr() });
      if (r.ok) {
        const list = await r.json();
        const sel = document.getElementById('fbGroup');
        const fsel = document.getElementById('fbGroupFilter');
        if (sel) sel.innerHTML = '<option value="">-- выберите --</option>';
        if (fsel) fsel.innerHTML = '<option value="">Все группы</option>';
        (list||[]).filter(x=>!x.deleted_at).forEach(g => {
          const opt = document.createElement('option'); opt.value = g.id; opt.textContent = g.name; sel && sel.appendChild(opt.cloneNode(true)); fsel && fsel.appendChild(opt);
        });
        groupsLoaded = true;
      }
    } catch (e) {}
  }

  async function loadAiProfiles() {
    try {
      const r = await fetch(`${API}/api/ai/profiles/options`, { headers: hdr() });
      if (r.ok) {
        const d = await r.json();
        const sel = document.getElementById('fbModel');
        if (!sel) return;
        const keep = sel.value;
        const nativeLabel = d.native?.model ? `Нативная — ${d.native.model}` : 'Нативная (llama.cpp)';
        sel.innerHTML = '';
        if (isAdmin()) {
          if (myModels.length) sel.appendChild(myModelsOptgroup());
          const sys = document.createElement('optgroup');
          sys.label = 'Системные';
          sys.appendChild(nativeOption(nativeLabel));
          (d.profiles || []).forEach(p => { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; sys.appendChild(o); });
          sel.appendChild(sys);
        } else {
          sel.appendChild(nativeOption(nativeLabel));
          if (myModels.length) sel.appendChild(myModelsOptgroup());
        }
        aiActive = d.active || 'native';
        if (keep && [...sel.options].some(o => o.value === keep)) sel.value = keep;
        else sel.value = [...sel.options].some(o => o.value === aiActive) ? aiActive : 'native';
      }
    } catch (e) {}
  }

  async function fetchShorts(q) {
    if (!q || q.length < 2) { shortsListCache = []; renderShorts([]); return; }
    try {
      const r = await fetch(`${API}/api/shorts?search=${encodeURIComponent(q)}&limit=50&deleted=0&used=0`, { headers: hdr() });
      if (r.ok) {
        const j = await r.json();
        shortsListCache = j.items || []; renderShorts(shortsListCache);
      }
    } catch (e) {}
  }

  function setPastReviewLabel(row) {
    const el = document.getElementById('fbPastReviewLabel');
    if (!el) return;
    if (!row) { el.textContent = 'Прошлый отзыв'; return; }
    const meta = [`Дата: ${row.feedback_date || '—'}`, `Тема: ${row.topic || '—'}`].join(' | ');
    el.innerHTML = '';
    /*el.append(`Прошлый отзыв по резиденту: ${row.resident || ''}`);
    el.append(document.createElement('br'));*/
    el.append(meta);
  }

  async function loadLastPastReview() {
    if (!document.getElementById('fbPastCheck').checked) return;
    const resident = document.getElementById('fbResident').value.trim();
    if (!resident) return;
    try {
      const r = await fetch(`${API}/api/feedbacks/last?resident=${encodeURIComponent(resident)}`, { headers: hdr() });
      if (r.ok) {
        const row = await r.json();
        const found = row && row.text ? row : null;
        document.getElementById('fbPastReview').value = found ? found.text : '';
        setPastReviewLabel(found);
      }
    } catch (e) {}
  }

  function renderShorts(items) {
    const wrap = document.getElementById('fbShortsWrap');
    const list = document.getElementById('fbShortsList');
    if (!list || !wrap) return;
    if (!items.length) { wrap.style.display = 'none'; list.innerHTML = ''; return; }
    wrap.style.display = '';
    list.innerHTML = items.map(s => {
      const text = (s.message||'').slice(0,120);
      const topic = s.topic || '-';
      return `<div class="item"><input type="checkbox" name="fbShort" value="${s.id}" checked><label>${escapeHtml(s.lesson_date||'')} – ${escapeHtml(topic)} – ${escapeHtml(text)}</label></div>`;
    }).join('');
  }

  function resetForm() {
    document.getElementById('fbId').value = '';
    document.getElementById('fbDate').value = todayIso();
    document.getElementById('fbGroup').value = '';
    document.getElementById('fbResident').value = '';
    applyResidentPhoto();
    applyMarkStripe();
    const attInfo = document.getElementById('fbResidentAtt');
    if (attInfo) { attInfo.innerHTML = ''; attInfo.hidden = true; }
    const worksWrap = document.getElementById('fbWorksWrap');
    if (worksWrap) { worksWrap.style.display = 'none'; }
    const worksList = document.getElementById('fbWorksList');
    if (worksList) worksList.innerHTML = '';
    clearTimeout(fbWorksTimer);
    fbWorksSeq++;
    document.getElementById('fbTopic').value = '';
    clearTimeout(fbPastTimer);
    document.getElementById('fbPastCheck').checked = true;
    document.getElementById('fbPastReviewWrap').style.display = '';
    document.getElementById('fbPastReview').value = '';
    setPastReviewLabel(null);
    document.getElementById('fbShortsWrap').style.display = 'none';
    document.getElementById('fbShortsList').innerHTML = '';
    document.getElementById('fbText').value = '';
    lastFbAutoText = '';
    document.getElementById('fbTextHint').textContent = '0 / 5000';
    document.getElementById('fbAiCheck').checked = true;
    document.getElementById('fbAiStatus').hidden = true;
    const ms = document.getElementById('fbModel');
    const pref = userSettings.settings.feedback_profile;
    if (pref && [...ms.options].some(o => o.value === pref)) ms.value = pref;
    else if (aiActive && [...ms.options].some(o => o.value === aiActive)) ms.value = aiActive;
    document.getElementById('fbModalTitle').textContent = 'Добавить отзыв';
    document.getElementById('fbSubmit').textContent = 'Отправить в очередь';
  }

  async function loadFeedback(id) {
    try {
      const r = await fetch(`${API}/api/feedbacks/${id}`, { headers: hdr() });
      if (r.ok) {
        const f = await r.json();
        document.getElementById('fbId').value = f.id;
        document.getElementById('fbDate').value = f.feedback_date || todayIso();
        document.getElementById('fbGroup').value = f.group_id || '';
        document.getElementById('fbResident').value = f.resident || '';
        applyResidentContext();
        document.getElementById('fbTopic').value = f.topic || '';
        if (f.past_review) {
          document.getElementById('fbPastCheck').checked = true;
          document.getElementById('fbPastReviewWrap').style.display = '';
          document.getElementById('fbPastReview').value = f.past_review;
        } else {
          document.getElementById('fbPastCheck').checked = false;
          document.getElementById('fbPastReviewWrap').style.display = 'none';
        }
        document.getElementById('fbText').value = f.text || '';
        lastFbAutoText = '';
        document.getElementById('fbTextHint').textContent = `${(f.text||'').length} / 5000`;
        document.getElementById('fbAiCheck').checked = (f.ai_status === 'pending' || f.ai_status === 'processing' || f.ai_status === 'none') ? true : false;
        const fms = document.getElementById('fbModel');
        if (f.ai_profile && [...fms.options].some(o => o.value === f.ai_profile)) fms.value = f.ai_profile;
        document.getElementById('fbModalTitle').textContent = 'Редактировать отзыв';
        document.getElementById('fbSubmit').textContent = 'Сохранить';
        if (f.short_message_ids && f.short_message_ids.length) {
          try {
            const list = [];
            for (const sid of f.short_message_ids.slice(0,20)) {
              const sr = await fetch(`${API}/api/shorts/${sid}`, { headers: hdr() });
              if (sr.ok) list.push(await sr.json());
            }
            renderShorts(list);
          } catch (e) {}
        }
      }
    } catch (e) {}
  }

  let quickFeedback = null;

  function setQuickTextHint() {
    const ta = document.getElementById('fbQuickText');
    const hint = document.getElementById('fbQuickTextHint');
    if (ta && hint) hint.textContent = `${ta.value.length} / 5000`;
  }

  async function openQuickModal(id) {
    const m = document.getElementById('fbQuickModal');
    const f = feedbacks.find(x => x.id === id);
    if (!m || !f) return;
    quickFeedback = f;
    m.classList.add('open');
    try { await loadStudentPhotos(); } catch (e) {}
    const wrap = document.getElementById('fbQuickPhotoWrap');
    if (wrap) wrap.innerHTML = cardResidentPhoto(f.resident);
    const res = document.getElementById('fbQuickResident');
    if (res) res.textContent = f.resident || 'Резидент не указан';
    const topic = document.getElementById('fbQuickTopic');
    if (topic) { topic.textContent = f.topic || ''; topic.hidden = !f.topic; }
    const date = document.getElementById('fbQuickDate');
    if (date) date.textContent = fmtDate(f.feedback_date);
    const ta = document.getElementById('fbQuickText');
    if (ta) ta.value = f.text || '';
    setQuickTextHint();
    if (window.lucide) lucide.createIcons();
  }

  function closeQuickModal() {
    const m = document.getElementById('fbQuickModal');
    if (m) m.classList.remove('open');
    quickFeedback = null;
  }

  async function saveQuickFeedback(send) {
    if (!quickFeedback) return;
    const ta = document.getElementById('fbQuickText');
    if (!ta) return;
    const id = quickFeedback.id;
    const body = {
      feedback_date: quickFeedback.feedback_date || todayIso(),
      group_id: quickFeedback.group_id,
      resident: quickFeedback.resident || '',
      topic: quickFeedback.topic || '',
      past_review: quickFeedback.past_review || null,
      text: ta.value.trim(),
      ai_check: false,
      ai_profile: quickFeedback.ai_profile || null,
      short_message_ids: Array.isArray(quickFeedback.short_message_ids) ? quickFeedback.short_message_ids : [],
    };
    const btn = send ? document.getElementById('fbQuickSaveSend') : document.getElementById('fbQuickSave');
    const prev = btn ? btn.textContent : '';
    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }
      const r = await fetch(`${API}/api/feedbacks/${id}`, { method: 'PUT', headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify(body) });
      if (r.ok) {
        if (send) {
          try { await fetch(`${API}/api/feedbacks/${id}/sent`, { method:'PUT', headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify({ sent: true }) }); } catch (e) {}
        }
        closeQuickModal(); loadFeedbacks(); return;
      }
      const err = await r.json().catch(() => null);
      alert((err && err.error) || `Ошибка ${r.status}`);
    } catch (e) {
      alert('Ошибка сети');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = prev; }
    }
  }

  async function loadFeedbacks() {
    const el = document.getElementById('feedbackList');
    const st = document.getElementById('feedbackState');
    if (!el) return;
    el.innerHTML = '<div class="muted">Загрузка…</div>';
    const q = new URLSearchParams();
    q.set('limit', PAGE_SIZE); q.set('offset', (page-1)*PAGE_SIZE);
    const s = document.getElementById('fbSearch').value.trim(); if (s) q.set('search', s);
    const g = document.getElementById('fbGroupFilter').value; if (g) q.set('group_id', g);
    const stv = document.getElementById('fbStatusFilter').value; if (stv) q.set('status', stv);
    const df = document.getElementById('fbDateFrom').value; if (df) q.set('date_from', df);
    const dt = document.getElementById('fbDateTo').value; if (dt) q.set('date_to', dt);
    if (document.getElementById('fbDeletedToggle').checked) q.set('deleted', '1');
    try {
      const r = await fetch(`${API}/api/feedbacks?${q.toString()}`, { headers: hdr() });
      if (r.ok) {
        const j = await r.json();
        feedbacks = j.items || [];
        total = j.total || 0;
        el.innerHTML = feedbacks.length ? feedbacks.map(fbItemHtml).join('') : '<div class="muted">Список пуст</div>';
        if (st) st.textContent = `Всего: ${total}`;
        renderPager(total, page, PAGE_SIZE, p => { page = p; loadFeedbacks(); });
      } else { el.innerHTML = '<div class="muted">Ошибка загрузки</div>'; }
    } catch (e) { el.innerHTML = '<div class="muted">Ошибка</div>'; }
    if (window.lucide) lucide.createIcons();
  }

  function renderPager(total, cur, size, onChange) {
    const el = document.getElementById('pager');
    if (!el) return;
    const pages = Math.max(1, Math.ceil(total/size));
    if (pages <= 1) { el.innerHTML = ''; return; }
    let html = '';
    for (let i=1;i<=pages;i++) {
      html += `<button class="btn-xs ${i===cur?'primary':''}" data-page="${i}">${i}</button>`;
    }
    el.innerHTML = html;
    el.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => onChange(parseInt(b.dataset.page,10))));
  }

  document.addEventListener('DOMContentLoaded', async () => {
    await checkAuth().catch(()=>{});
    buildSidebar('feedback');
    await loadGroups();
    await loadUserSettings();
    await loadAiProfiles();
    await loadResidentNames();
    await loadWorkMarks();
    await loadImgbbConfig();
    await loadStudentPhotos();
    loadTopics();
    loadFeedbacks();
    connectFeedbackLive();
    document.getElementById('addFeedbackBtn').addEventListener('click', () => openModal({}));
    document.getElementById('fbCancel').addEventListener('click', closeModal);
    document.getElementById('fbPromptBtn').addEventListener('click', openPromptModal);
    document.getElementById('fbPromptClose').addEventListener('click', closePromptModal);
    document.getElementById('fbPromptModal').addEventListener('click', e => { if (e.target.id === 'fbPromptModal') closePromptModal(); });
    document.getElementById('imgModal').addEventListener('click', e => e.currentTarget.classList.remove('open'));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') document.getElementById('imgModal').classList.remove('open'); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeFwSettingsModal(); });
    document.getElementById('farewellBtn').addEventListener('click', openFarewellModal);
    document.getElementById('fwCancel').addEventListener('click', closeFarewellModal);
    document.getElementById('fwForm').addEventListener('submit', submitFarewell);
    document.getElementById('fwSettingsBtn').addEventListener('click', openFwSettingsModal);
    document.getElementById('fwSettingsClose').addEventListener('click', closeFwSettingsModal);
    document.getElementById('fwSettingsModal').addEventListener('click', e => { if (e.target.id === 'fwSettingsModal') closeFwSettingsModal(); });
    document.getElementById('fwPromptSave').addEventListener('click', saveFwPromptSettings);
    document.getElementById('fwPromptReset').addEventListener('click', () => { const ta = document.getElementById('fwPromptText'); if (ta) ta.value = ''; fwPromptTextSync(); });
    document.getElementById('fwPromptText').addEventListener('input', fwPromptTextSync);
    document.getElementById('fwPromptTpl').addEventListener('change', e => {
      if (!fwPromptTpls) return;
      fwPromptTextSync();
      fwPromptTpls.active = e.target.value;
      renderFwPromptTemplates();
    });
    document.getElementById('fwPromptTplName').addEventListener('input', e => {
      if (!fwPromptTpls) return;
      const act = fwPromptTpls.items.find(t => t.id === fwPromptTpls.active);
      if (!act) return;
      act.name = e.target.value;
      const sel = document.getElementById('fwPromptTpl');
      if (sel && sel.options[sel.selectedIndex]) sel.options[sel.selectedIndex].textContent = e.target.value;
    });
    document.getElementById('fwPromptTplAdd').addEventListener('click', addFwPromptTemplate);
    document.getElementById('fwPromptTplDel').addEventListener('click', deleteFwPromptTemplate);
    document.getElementById('fwPromptKeys').addEventListener('click', e => {
      const key = e.target.closest('.fb-key');
      const ta = document.getElementById('fwPromptText');
      const code = key && key.querySelector('code');
      if (!ta || !code) return;
      const token = code.textContent.trim();
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? start;
      ta.value = ta.value.slice(0, start) + token + ta.value.slice(end);
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
      fwPromptTextSync();
    });
    document.getElementById('fwAiCheck').addEventListener('change', updateFwSubmitLabel);
    document.getElementById('fwPastCheck').addEventListener('change', onFwPastToggle);
    document.getElementById('fwResident').addEventListener('input', onFwResidentChange);
    document.getElementById('fwTemplateBtns').addEventListener('click', e => {
      const btn = e.target.closest('[data-fw-template]');
      if (btn) document.getElementById('fwPrompt').value = btn.dataset.fwText || '';
    });
    document.getElementById('farewellList').addEventListener('click', async e => {
      const moreBtn = e.target.closest('[data-fw-more]');
      if (moreBtn) {
        const wrap = moreBtn.previousElementSibling;
        if (wrap && wrap.classList.contains('fw-text')) {
          const open = wrap.classList.toggle('open');
          moreBtn.textContent = open ? 'Свернуть' : 'Показать полностью';
        }
        return;
      }
      const aiinfo = e.target.closest('[data-aiinfo]');
      if (aiinfo) {
        const pop = document.getElementById(`fwAiPop-${aiinfo.dataset.aiinfo}`);
        if (pop) { const wasOpen = !pop.hidden; closeAiPops(); pop.hidden = wasOpen; }
        return;
      }
      const sentBtn = e.target.closest('[data-sent]');
      if (sentBtn) {
        const id = parseInt(sentBtn.dataset.sent, 10);
        if (!id) return;
        const f = fwItems.find(x => parseInt(x.id, 10) === id);
        const next = !(f && f.sent_at);
        try { const r = await fetch(`${API}/api/farewells/${id}/sent`, { method:'PUT', headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify({ sent: next }) }); if (r.ok) loadFarewells(); } catch (e2) {}
        return;
      }
      const quickBtn = e.target.closest('[data-quick]'); if (quickBtn) { openFwQuickModal(parseInt(quickBtn.dataset.quick, 10)); return; }
      const del = e.target.closest('[data-del]'); if (del) {
        const id = parseInt(del.dataset.id || del.dataset.del, 10);
        if (!id) return;
        const row = fwItems.find(x => parseInt(x.id, 10) === id);
        const perm = !!(row && row.deleted_at);
        if (!confirm(perm ? 'Удалить прощальное сообщение навсегда? Это действие нельзя отменить.' : 'Удалить прощальное сообщение?')) return;
        const url = perm ? `${API}/api/farewells/${id}/permanent` : `${API}/api/farewells/${id}`;
        try { const r = await fetch(url, { method: 'DELETE', headers: hdr() }); if (r.ok) loadFarewells(); } catch (e2) {}
        return;
      }
      const restore = e.target.closest('[data-restore]'); if (restore) {
        const id = parseInt(restore.dataset.restore, 10);
        if (!id) return;
        try { const r = await fetch(`${API}/api/farewells/${id}/restore`, { method: 'PUT', headers: hdr() }); if (r.ok) loadFarewells(); } catch (e2) {}
        return;
      }
      const btn = e.target.closest('[data-fw-retry]');
      if (!btn) return;
      btn.disabled = true;
      fetch(`${API}/api/farewells/${btn.dataset.fwRetry}/ai/retry`, { method: 'POST', headers: hdr() })
        .then(r => { if (r.ok) loadFarewells(); else btn.disabled = false; })
        .catch(() => { btn.disabled = false; });
    });
    const fwQuickClose = document.getElementById('fwQuickClose');
    if (fwQuickClose) {
      fwQuickClose.addEventListener('click', closeFwQuickModal);
      document.getElementById('fwQuickCancel').addEventListener('click', closeFwQuickModal);
      document.getElementById('fwQuickSave').addEventListener('click', () => saveFwQuick(false));
      document.getElementById('fwQuickSaveSend').addEventListener('click', () => saveFwQuick(true));
      document.getElementById('fwQuickText').addEventListener('input', setFwTextHint);
      document.getElementById('fwQuickModal').addEventListener('click', e => { if (e.target.id === 'fwQuickModal') closeFwQuickModal(); });
      document.getElementById('fwDeletedToggle').addEventListener('change', loadFarewells);
    }
    loadFarewells();
    document.getElementById('fbPromptText').addEventListener('input', promptTextSync);
    document.getElementById('fbPromptTpl').addEventListener('change', e => {
      if (!promptTpls) return;
      promptTextSync();
      promptTpls.active = e.target.value;
      renderPromptTemplates();
    });
    document.getElementById('fbPromptTplName').addEventListener('input', e => {
      if (!promptTpls) return;
      const act = promptTpls.items.find(t => t.id === promptTpls.active);
      if (!act) return;
      act.name = e.target.value;
      const sel = document.getElementById('fbPromptTpl');
      if (sel && sel.options[sel.selectedIndex]) sel.options[sel.selectedIndex].textContent = e.target.value;
    });
    document.getElementById('fbPromptTplAdd').addEventListener('click', addPromptTemplate);
    document.getElementById('fbPromptTplDel').addEventListener('click', deletePromptTemplate);
    document.getElementById('fbPromptKeys').addEventListener('click', e => {
      const key = e.target.closest('.fb-key');
      const ta = document.getElementById('fbPromptText');
      const code = key && key.querySelector('code');
      if (!ta || !code) return;
      const token = code.textContent.trim();
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? start;
      ta.value = ta.value.slice(0, start) + token + ta.value.slice(end);
      ta.focus();
      ta.setSelectionRange(start + token.length, start + token.length);
      promptTextSync();
    });
    document.getElementById('fbPromptReset').addEventListener('click', () => {
      document.getElementById('fbPromptText').value = '';
      document.getElementById('fbDefaultModel').value = '';
      document.getElementById('fbPromptStatus').hidden = true;
      promptTextSync();
    });
    document.getElementById('fbPromptSave').addEventListener('click', savePromptSettings);
    document.getElementById('fbModelAdd').addEventListener('click', () => showModelForm(null));
    document.getElementById('fbMCancel').addEventListener('click', hideModelForm);
    document.getElementById('fbMSave').addEventListener('click', saveModelForm);
    document.getElementById('fbModelsList').addEventListener('click', e => {
      const ed = e.target.closest('[data-medit]');
      if (ed) { showModelForm(parseInt(ed.dataset.medit, 10)); return; }
      const del = e.target.closest('[data-mdel]');
      if (del) deleteModel(parseInt(del.dataset.mdel, 10));
    });
    document.getElementById('fbForm').addEventListener('submit', async e => {
      e.preventDefault();
      const id = document.getElementById('fbId').value;
      const body = {
        feedback_date: document.getElementById('fbDate').value,
        group_id: parseInt(document.getElementById('fbGroup').value,10),
        resident: document.getElementById('fbResident').value.trim(),
        topic: document.getElementById('fbTopic').value.trim(),
        past_review: document.getElementById('fbPastCheck').checked ? document.getElementById('fbPastReview').value.trim() : null,
        text: document.getElementById('fbText').value.trim(),
        ai_check: document.getElementById('fbAiCheck').checked,
        ai_profile: document.getElementById('fbModel').value || null,
      };
      const shortIds = [];
      document.querySelectorAll('input[name="fbShort"]:checked').forEach(c => shortIds.push(parseInt(c.value,10)));
      body.short_message_ids = shortIds;
      const url = id ? `${API}/api/feedbacks/${id}` : `${API}/api/feedbacks`;
      const method = id ? 'PUT' : 'POST';
      const btn = document.getElementById('fbSubmit');
      const prev = btn ? btn.textContent : '';
      try {
        if (btn) {
          btn.disabled = true;
          btn.textContent = id ? 'Сохранение...' : 'Отправка...';
        }
        const r = await fetch(url, { method, headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify(body) });
        if (r.ok) {
          closeModal();
          loadFeedbacks();
          return;
        }
        const err = await r.json().catch(() => null);
        alert((err && err.error) || `Ошибка ${r.status}`);
      } catch (e) {
        alert('Ошибка сети');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = prev;
        }
      }
    });
    document.getElementById('fbResident').addEventListener('input', () => {
      clearTimeout(shortsFetchTimer);
      const v = document.getElementById('fbResident').value.trim();
      applyResidentContext();
      shortsFetchTimer = setTimeout(() => fetchShorts(v), 400);
    });
    document.getElementById('fbResident').addEventListener('change', () => {
      applyResidentContext();
    });
    document.getElementById('fbDate').addEventListener('change', () => {
      clearTimeout(fbWorksTimer);
      fbWorksTimer = setTimeout(fetchResidentWorks, 300);
    });
    document.getElementById('fbPastCheck').addEventListener('change', e => {
      document.getElementById('fbPastReviewWrap').style.display = e.target.checked ? '' : 'none';
      if (e.target.checked) loadLastPastReview();
      else clearTimeout(fbPastTimer);
    });
    document.getElementById('fbImgbbBtn').addEventListener('click', () => openImgbbPicker('fbText'));
    document.getElementById('fbImgbbModalClose').addEventListener('click', closeImgbbPicker);
    document.getElementById('fbImgbbModal').addEventListener('click', e => { if (e.target.id === 'fbImgbbModal') closeImgbbPicker(); });
    document.getElementById('fbImgbbModalCancel').addEventListener('click', closeImgbbPicker);
    document.getElementById('fbImgbbModalOk').addEventListener('click', async () => {
      if (!fbImgbbSelected) return;
      const text = document.getElementById(fbImgbbTextBox);
      const hint = document.getElementById(fbImgbbTextBox + 'Hint');
      const ok = document.getElementById('fbImgbbModalOk');
      const btn = document.getElementById('fbImgbbBtn');
      if (!window.WhatIDoImgBB || !window.WhatIDoImgBB.configured()) {
        alert('Загрузка картинок не настроена: укажите URL и ключ API в настройках системы.');
        return;
      }
      const prev = ok.textContent;
      ok.disabled = true;
      ok.textContent = 'Загрузка…';
      try {
        const res = await window.WhatIDoImgBB.uploadFromUrl(fbImgbbSelected.url, fbImgbbSelected.name);
        closeImgbbPicker();
        const cur = text.value || '';
        const add = (cur ? '\n' : '') + 'Работа резидента:\n' + res.url;
        text.value = cur + add;
        if (hint) hint.textContent = `${text.value.length} / 5000`;
      } catch (err) {
        alert('Не удалось загрузить картинку: ' + (err && err.message ? err.message : err));
      } finally {
        ok.disabled = false;
        ok.textContent = prev;
      }
    });
    document.getElementById('fbText').addEventListener('input', () => {
      document.getElementById('fbTextHint').textContent = `${document.getElementById('fbText').value.length} / 5000`;
    });
    document.getElementById('fbQuickClose').addEventListener('click', closeQuickModal);
    document.getElementById('fbQuickCancel').addEventListener('click', closeQuickModal);
    document.getElementById('fbQuickSave').addEventListener('click', () => saveQuickFeedback(false));
    document.getElementById('fbQuickSaveSend').addEventListener('click', () => saveQuickFeedback(true));
    document.getElementById('fbQuickImgbbBtn').addEventListener('click', () => openImgbbPicker('fbQuickText', quickFeedback ? quickFeedback.resident : ''));
    document.getElementById('fbQuickText').addEventListener('input', setQuickTextHint);
    document.getElementById('fbTopic').addEventListener('change', applyTopicText);
    document.getElementById('feedbackList').addEventListener('click', async e => {
      const aiinfo = e.target.closest('[data-aiinfo]'); if (aiinfo) {
        const pop = document.getElementById(`fbAiPop-${aiinfo.dataset.aiinfo}`);
        if (pop) { const wasOpen = !pop.hidden; closeAiPops(); pop.hidden = wasOpen; }
        return;
      }
      const sentBtn = e.target.closest('[data-sent]'); if (sentBtn) {
        const id = parseInt(sentBtn.dataset.sent, 10);
        if (!id) return;
        const f = feedbacks.find(x => x.id === id);
        const next = !(f && f.sent_at);
        try { const r = await fetch(`${API}/api/feedbacks/${id}/sent`, { method:'PUT', headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify({ sent: next }) }); if (r.ok) loadFeedbacks(); } catch (e) {}
        return;
      }
      const quickBtn = e.target.closest('[data-quick]'); if (quickBtn) { openQuickModal(parseInt(quickBtn.dataset.quick, 10)); return; }
      const edit = e.target.closest('[data-edit]'); if (edit) { openModal({id: parseInt(edit.dataset.edit,10)}); return; }
      const del = e.target.closest('[data-del]'); if (del) {
        const id = parseInt(del.dataset.id||del.dataset.del,10);
        if (!id) return;
        const row = feedbacks.find(x => x.id === id);
        const perm = !!(row && row.deleted_at);
        if (!confirm(perm ? 'Удалить отзыв навсегда? Это действие нельзя отменить.' : 'Удалить отзыв?')) return;
        const url = perm ? `${API}/api/feedbacks/${id}/permanent` : `${API}/api/feedbacks/${id}`;
        try {
          const r = await fetch(url, { method:'DELETE', headers: hdr() });
          if (r.ok) { loadFeedbacks(); return; }
          const err = await r.json().catch(() => null);
          alert((err && err.error) || `Ошибка ${r.status}`);
        } catch (err) { alert('Ошибка сети'); }
        return;
      }
      const ret = e.target.closest('[data-restore]'); if (ret) {
        const id = parseInt(ret.dataset.id||ret.dataset.restore,10);
        if (!id) return;
        try {
          const r = await fetch(`${API}/api/feedbacks/${id}/restore`, { method:'PUT', headers: hdr() });
          if (r.ok) { loadFeedbacks(); return; }
          const err = await r.json().catch(() => null);
          alert((err && err.error) || `Ошибка ${r.status}`);
        } catch (err) { alert('Ошибка сети'); }
        return;
      }
      const retry = e.target.closest('[data-retry]'); if (retry) {
        const id = parseInt(retry.dataset.id||retry.dataset.retry,10);
        if (!id) return;
        try { const r = await fetch(`${API}/api/feedbacks/${id}/ai/retry`, { method:'POST', headers: hdr() }); if (r.ok) loadFeedbacks(); } catch (e) {}
        return;
      }
      const versions = e.target.closest('[data-versions]'); if (versions) {
        const id = parseInt(versions.dataset.versions, 10);
        if (!id) return;
        openVersionsModal(id);
        return;
      }
    });
    ['fbSearch','fbGroupFilter','fbStatusFilter','fbDateFrom','fbDateTo','fbDeletedToggle'].forEach(id => {
      document.getElementById(id).addEventListener('change', () => { page = 1; loadFeedbacks(); if (id === 'fbStatusFilter') loadFarewells(); });
      if (id === 'fbSearch') document.getElementById(id).addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { page = 1; loadFeedbacks(); }, 350); });
    });
    if (window.lucide) lucide.createIcons();
  });

  function setFbNavOpen(open) {
    document.body.classList.toggle('fb-nav-open', !!open);
    const overlay = document.getElementById('fbNavOverlay');
    if (overlay) overlay.hidden = !open;
    const btn = document.getElementById('fbMenuBtn');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  const fbMenuBtn = document.getElementById('fbMenuBtn');
  const fbNavOverlay = document.getElementById('fbNavOverlay');
  const fbSidebar = document.getElementById('sidebar');
  if (fbMenuBtn) fbMenuBtn.addEventListener('click', () => setFbNavOpen(!document.body.classList.contains('fb-nav-open')));
  if (fbNavOverlay) fbNavOverlay.addEventListener('click', () => setFbNavOpen(false));
  if (fbSidebar) {
    fbSidebar.addEventListener('click', e => {
      if (!document.body.classList.contains('fb-nav-open')) return;
      if (e.target.closest('.nav-dot')) return;
      if (e.target.closest('a')) setFbNavOpen(false);
    });
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('fb-nav-open')) setFbNavOpen(false);
  });
  const fbMobileMq = window.matchMedia('(max-width: 900px)');
  const syncFbViewport = () => {
    if (fbMobileMq.matches) document.documentElement.classList.remove('sidebar-collapsed');
    else setFbNavOpen(false);
  };
  if (fbMobileMq.addEventListener) fbMobileMq.addEventListener('change', syncFbViewport);
  syncFbViewport();

  // --- Прощальное сообщение (farewell) ---
  let fwFbItems = [];
  let fwFbResident = '';
  let fwResidentTimer = null;

  function openFarewellModal() {
    const m = document.getElementById('farewellModal');
    if (!m) return;
    m.classList.add('open');
    resetFarewellForm();
  }
  function closeFarewellModal() {
    const m = document.getElementById('farewellModal');
    if (m) m.classList.remove('open');
    closeFwSettingsModal();
  }
  function closeFwSettingsModal() {
    const m = document.getElementById('fwSettingsModal');
    if (m) m.classList.remove('open');
  }
  function resetFarewellForm() {
    document.getElementById('fwResident').value = '';
    document.getElementById('fwTopic').value = '';
    document.getElementById('fwText').value = '';
    document.getElementById('fwPrompt').value = '';
    document.getElementById('fwDate').value = todayIso();
    document.getElementById('fwPastCheck').checked = true;
    document.getElementById('fwAiCheck').checked = true;
    fwFbItems = [];
    fwFbResident = '';
    const list = document.getElementById('fwFeedbacksList');
    if (list) list.innerHTML = '';
    updateFwSubmitLabel();
    hideFwStatus();
    syncFwModels(true);
    loadFwTemplates();
    onFwPastToggle();
  }
  function onFwPastToggle() {
    const wrap = document.getElementById('fwFeedbacksWrap');
    if (!wrap) return;
    if (!document.getElementById('fwPastCheck').checked) { wrap.style.display = 'none'; return; }
    const resident = document.getElementById('fwResident').value.trim();
    if (!resident) { wrap.style.display = 'none'; return; }
    wrap.style.display = '';
    if (fwFbResident !== normName(resident)) loadFwFeedbacks(resident);
  }
  function updateFwSubmitLabel() {
    const chk = document.getElementById('fwAiCheck');
    const btn = document.getElementById('fwSubmit');
    if (!btn) return;
    const on = !!(chk && chk.checked);
    btn.innerHTML = on ? '<i data-lucide="send"></i> Отправить в очередь' : '<i data-lucide="check"></i> Сохранить';
    if (window.lucide) lucide.createIcons();
  }
  function syncFwModels(reset) {
    const src = document.getElementById('fbModel');
    const dst = document.getElementById('fwModel');
    if (!src || !dst) return;
    const keep = dst.value;
    dst.innerHTML = src.innerHTML;
    const pref = String(userSettings.settings.farewell_profile || '');
    if (!reset && keep && [...dst.options].some(o => o.value === keep)) dst.value = keep;
    else if (pref && [...dst.options].some(o => o.value === pref)) dst.value = pref;
    else if ([...dst.options].some(o => o.value === aiActive)) dst.value = aiActive;
    else dst.value = [...dst.options].some(o => o.value === 'native') ? 'native' : '';
  }
  function showFwStatus(msg) {
    const el = document.getElementById('fwStatus');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
  }
  function hideFwStatus() {
    const el = document.getElementById('fwStatus');
    if (el) { el.textContent = ''; el.hidden = true; }
  }
  let fwPromptTpls = null;
  function updateFwPromptCount() {
    const el = document.getElementById('fwPromptCount');
    const ta = document.getElementById('fwPromptText');
    if (el && ta) el.textContent = `${ta.value.length} / 15000`;
  }
  function parseFwPromptTemplates() {
    let data = null;
    try { data = JSON.parse(userSettings.settings.farewell_prompts || ''); } catch (e) {}
    let items = data && Array.isArray(data.items) ? data.items : [];
    items = items
      .filter(t => t && typeof t === 'object' && String(t.id || '').trim())
      .map(t => ({ id: String(t.id).trim(), name: String(t.name || '').trim() || 'Шаблон', text: String(t.text || '').slice(0, 15000) }));
    if (!items.length) items = [{ id: 'tpl-legacy', name: 'Шаблон', text: userSettings.settings.farewell_prompt || '' }];
    let active = data ? String(data.active || '').trim() : '';
    if (!items.some(t => t.id === active)) active = items[0].id;
    return { active, items };
  }
  function renderFwPromptTemplates() {
    const sel = document.getElementById('fwPromptTpl');
    if (!sel || !fwPromptTpls) return;
    const name = document.getElementById('fwPromptTplName');
    const del = document.getElementById('fwPromptTplDel');
    const ta = document.getElementById('fwPromptText');
    sel.innerHTML = fwPromptTpls.items.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
    sel.value = fwPromptTpls.active;
    const act = fwPromptTpls.items.find(t => t.id === fwPromptTpls.active);
    if (name) name.value = act ? act.name : '';
    if (del) del.disabled = fwPromptTpls.items.length <= 1;
    if (ta && act) ta.value = act.text;
    updateFwPromptCount();
  }
  function fwPromptTextSync() {
    const ta = document.getElementById('fwPromptText');
    const act = fwPromptTpls && fwPromptTpls.items.find(t => t.id === fwPromptTpls.active);
    if (ta && act) act.text = ta.value;
    updateFwPromptCount();
  }
  function addFwPromptTemplate() {
    if (!fwPromptTpls) return;
    if (fwPromptTpls.items.length >= 20) return alert('Не больше 20 шаблонов');
    fwPromptTextSync();
    const id = `tpl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    fwPromptTpls.items.push({ id, name: `Шаблон ${fwPromptTpls.items.length + 1}`, text: '' });
    fwPromptTpls.active = id;
    renderFwPromptTemplates();
    const name = document.getElementById('fwPromptTplName');
    if (name) { name.focus(); name.select(); }
  }
  function deleteFwPromptTemplate() {
    if (!fwPromptTpls || fwPromptTpls.items.length <= 1) return;
    fwPromptTextSync();
    const act = fwPromptTpls.items.find(t => t.id === fwPromptTpls.active);
    if (!confirm(`Удалить шаблон «${act ? act.name : ''}»?`)) return;
    const idx = fwPromptTpls.items.findIndex(t => t.id === fwPromptTpls.active);
    fwPromptTpls.items.splice(idx, 1);
    fwPromptTpls.active = fwPromptTpls.items[Math.min(idx, fwPromptTpls.items.length - 1)].id;
    renderFwPromptTemplates();
  }
  function openFwSettingsModal() {
    syncFwModels();
    fwPromptTpls = parseFwPromptTemplates();
    const ta = document.getElementById('fwPromptText');
    if (ta) ta.placeholder = userSettings.defaults.farewell_prompt || 'Системный шаблон';
    renderFwPromptTemplates();
    const st = document.getElementById('fwPromptStatus');
    if (st) st.hidden = true;
    document.getElementById('fwSettingsModal').classList.add('open');
  }
  async function saveFwPromptSettings() {
    const st = document.getElementById('fwPromptStatus');
    if (!document.getElementById('fwModel').options.length) {
      st.hidden = false;
      st.innerHTML = '<span class="ai-badge error">Список моделей не загружен — сохранение отменено</span>';
      return;
    }
    fwPromptTextSync();
    if (fwPromptTpls) fwPromptTpls.items.forEach(t => { t.name = String(t.name || '').trim() || 'Шаблон'; });
    const activeTpl = fwPromptTpls && fwPromptTpls.items.find(t => t.id === fwPromptTpls.active);
    const body = {
      settings: {
        farewell_prompt: activeTpl ? activeTpl.text.trim() : '',
        farewell_prompts: fwPromptTpls ? JSON.stringify(fwPromptTpls) : '',
        farewell_profile: document.getElementById('fwModel').value || '',
      }
    };
    try {
      const r = await fetch(`${API}/api/user-settings`, { method: 'PUT', headers: { ...hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        st.hidden = false;
        st.innerHTML = `<span class="ai-badge error">${escapeHtml(j.error || 'Не удалось сохранить')}</span>`;
        return;
      }
      userSettings.settings = j.settings || {};
      userSettings.defaults = j.defaults || userSettings.defaults;
      fwPromptTpls = parseFwPromptTemplates();
      renderFwPromptTemplates();
      st.hidden = false;
      st.innerHTML = '<span class="ai-badge done">Сохранено</span>';
      setTimeout(closeFwSettingsModal, 700);
    } catch (e) {
      st.hidden = false;
      st.innerHTML = '<span class="ai-badge error">Не удалось сохранить</span>';
    }
  }
  function onFwResidentChange() {
    const name = document.getElementById('fwResident').value.trim();
    clearTimeout(fwResidentTimer);
    if (!name) {
      fwFbItems = [];
      fwFbResident = '';
      const list = document.getElementById('fwFeedbacksList');
      if (list) list.innerHTML = '';
      const wrap = document.getElementById('fwFeedbacksWrap');
      if (wrap) wrap.style.display = 'none';
      return;
    }
    fwResidentTimer = setTimeout(() => {
      applyFwResidentAutoDate();
      if (document.getElementById('fwPastCheck').checked && fwFbResident !== normName(name)) loadFwFeedbacks(name);
    }, 300);
  }
  async function loadFwFeedbacks(resident) {
    const list = document.getElementById('fwFeedbacksList');
    const wrap = document.getElementById('fwFeedbacksWrap');
    if (!list || !wrap) return;
    fwFbResident = normName(resident);
    const exact = fwFbResident;
    try {
      const qs = `?resident=${encodeURIComponent(resident)}&limit=100`;
      const [ra, rb] = await Promise.all([
        fetch(`${API}/api/feedbacks${qs}`, { headers: hdr() }),
        fetch(`${API}/api/feedbacks${qs}&status=sent`, { headers: hdr() }),
      ]);
      const ja = ra.ok ? await ra.json() : { items: [] };
      const jb = rb.ok ? await rb.json() : { items: [] };
      const seen = new Set();
      fwFbItems = [...(ja.items || []), ...(jb.items || [])].filter(f => {
        if (!f || seen.has(f.id)) return false;
        seen.add(f.id);
        return !exact || normName(f.resident) === exact;
      }).sort((x, y) => (y.id - x.id)).slice(0, 60);
      if (!fwFbItems.length) {
        list.innerHTML = '<div class="hint">Отзывов по этому ученику не найдено</div>';
        wrap.style.display = '';
        return;
      }
      list.innerHTML = fwFbItems.map(f => {
        const text = (f.text || '').replace(/\s+/g, ' ').slice(0, 160);
        return `<div class="fw-fb-item"><input type="checkbox" name="fwFeedback" value="${f.id}" checked><label><span class="fw-fb-line1">[${escapeHtml(f.feedback_date || '')}] - ${escapeHtml(f.topic || '-')} : ${escapeHtml(text)}</span></label></div>`;
      }).join('');
      wrap.style.display = '';
    } catch (e) {
      list.innerHTML = '<div class="hint">Ошибка загрузки отзывов</div>';
      wrap.style.display = '';
    }
  }
  function applyFwResidentAutoDate() {
    const idEl = document.getElementById('fwDate');
    if (!idEl) return;
    const k = normName(document.getElementById('fwResident').value);
    if (!k || !residentGroups.has(k)) return;
    const last = residentLastDates.get(k) || '';
    idEl.value = (last && last >= weekAgoIso()) ? last : todayIso();
  }
  async function loadFwTemplates() {
    const wrap = document.getElementById('fwTemplateBtns');
    if (!wrap) return;
    wrap.innerHTML = '<span class="hint">Загрузка…</span>';
    try {
      const r = await fetch(`${API}/api/farewells/templates`, { headers: hdr() });
      if (!r.ok) { wrap.innerHTML = ''; return; }
      const j = await r.json();
      const items = j.items || [];
      if (!items.length) { wrap.innerHTML = '<span class="hint">Прежних прощальных сообщений, созданных вами, нет</span>'; return; }
      wrap.innerHTML = items.map(t => `<button type="button" class="fw-tpl-btn" data-fw-template="${t.id}" data-fw-text="${escapeHtml(t.text || '')}" title="Подставить как шаблон (${escapeHtml(t.resident || '')})">${escapeHtml(fmtDate(String(t.created_at || '').slice(0, 10)))} · ${escapeHtml(t.resident || '')}</button>`).join('');
    } catch (e) { wrap.innerHTML = ''; }
  }
  async function submitFarewell(e) {
    e.preventDefault();
    const resident = document.getElementById('fwResident').value.trim();
    if (!resident) { showFwStatus('Укажите фамилию и имя ученика'); return; }
    const aiCheck = document.getElementById('fwAiCheck').checked;
    const ids = [...document.querySelectorAll('#fwFeedbacksList input[name="fwFeedback"]:checked')].map(i => parseInt(i.value, 10)).filter(Number.isInteger);
    const body = {
      resident,
      topic: document.getElementById('fwTopic').value.trim() || null,
      message_date: document.getElementById('fwDate').value || null,
      past_review: document.getElementById('fwPastCheck').checked,
      source_feedback_ids: ids,
      ai_check: aiCheck,
      text: document.getElementById('fwText').value.trim() || null,
      prompt: document.getElementById('fwPrompt').value.trim() || null,
      ai_profile: document.getElementById('fwModel').value || null,
    };
    const btn = document.getElementById('fwSubmit');
    if (btn) btn.disabled = true;
    try {
      const r = await fetch(`${API}/api/farewells`, { method: 'POST', headers: { ...hdr(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { showFwStatus(j.error || 'Не удалось сохранить'); if (btn) btn.disabled = false; return; }
      closeFarewellModal();
      loadFarewells();
    } catch (e2) {
      showFwStatus('Ошибка сети');
      if (btn) btn.disabled = false;
    }
  }
  function fwGroupName(resident) {
    const gid = residentGroups.get(normName(resident));
    if (!gid) return '';
    const sel = document.getElementById('fbGroupFilter');
    const opt = sel ? sel.querySelector(`option[value="${gid}"]`) : null;
    return opt ? opt.textContent : '';
  }

  function fwAiInfoHtml(f) {
    const srcCount = Array.isArray(f.source_feedback_ids) ? f.source_feedback_ids.length : 0;
    const ctx = `<div class="fb-ai-row fb-ai-sep"><span>Отзывов в контексте</span><b>${srcCount}</b></div>`;
    return fbAiInfoHtml(f) + ctx;
  }

  function fwItemHtml(f) {
    const when = f.created_at ? fmtTs(f.created_at) : '';
    const hasAiInfo = f.ai_status !== 'none' || !!f.ai_prompt;
    const aiDone = f.ai_status === 'done';
    const aiMade = aiDone ? ' fb-ai-made' : '';
    const del = f.deleted_at ? ' style="opacity:.5"' : '';
    const retry = f.ai_status === 'error' && !f.deleted_at ? `<button type="button" class="btn-link" data-fw-retry="${f.id}">Повторить</button>` : '';
    const actions = (hasAiInfo || retry || !f.deleted_at) ? `<div class="lesson-actions">
          ${hasAiInfo ? `<button type="button" class="btn-link" data-aiinfo="${f.id}">AI</button>` : ''}
          ${retry}
          ${f.deleted_at ? '' : `<button type="button" class="btn-link" data-sent="${f.id}">${f.sent_at ? 'Вернуть' : 'Отправлено'}</button>`}
          ${f.deleted_at ? '' : `<button type="button" class="icon-btn" data-quick="${f.id}" title="Быстрое редактирование"><i data-lucide="zap"></i></button>`}
          <button type="button" class="icon-btn danger" data-del="${f.id}" title="${f.deleted_at ? 'Удалить навсегда' : 'Удалить'}"><i data-lucide="trash-2"></i></button>
          ${f.deleted_at ? `<button type="button" class="btn-link" data-restore="${f.id}">Восстановить</button>` : ''}
        </div>` : '';
    const body = (aiDone && f.text)
      ? `<div class="fw-text"><div class="lesson-text">${linkifyTextHtml(f.text)}</div></div>
         <button type="button" class="btn-link fw-text-more" data-fw-more>Показать полностью</button>`
      : (f.ai_status === 'error' && !f.deleted_at ? `<div class="fb-ai-err">${escapeHtml(f.ai_error || 'Ошибка обработки')}</div>` : '');
    const gname = fwGroupName(f.resident);
    return `<div class="lesson-item feedback-item${aiMade}" data-id="${f.id}"${del}>
      ${f.deleted_at ? `<div class="fb-card-meta"><span class="lesson-badge">Удалено</span></div>` : ''}
      <div class="fb-card-resident">
        ${cardResidentPhoto(f.resident)}
        <div class="fb-card-info">
          <div class="fb-card-group-row">
            ${gname ? `<span class="lesson-author">${escapeHtml(gname)}</span>` : ''}
            <span class="lesson-when">${escapeHtml(when)}</span>
            ${actions}
          </div>
          ${f.resident ? `<div class="lesson-group">${escapeHtml(f.resident)}</div>` : ''}
          ${f.message_date ? `<div class="lesson-topic">Дата отзыва: ${escapeHtml(fmtDate(f.message_date))}</div>` : ''}
          ${f.topic ? `<div class="lesson-topic">${escapeHtml(f.topic)}</div>` : ''}
        </div>
      </div>
      ${body}
      <div class="fb-card-foot">
        ${aiBadge(f.ai_status)}
        ${f.sent_at ? '<span class="ai-badge ai-badge-sent">Отправлено</span>' : ''}
        ${fbAuthorHtml(f, 'Автор прощального сообщения')}
      </div>
      <div class="fb-ai-pop" id="fwAiPop-${f.id}" hidden>${fwAiInfoHtml(f)}</div>
    </div>`;
  }
  let fwItems = [];
  async function loadFarewells() {
    const el = document.getElementById('farewellList');
    if (!el) return;
    const q = new URLSearchParams({ limit: '10' });
    const dt = document.getElementById('fwDeletedToggle');
    const st = document.getElementById('fbStatusFilter');
    q.set('sent', st && st.value === 'sent' ? '1' : '0');
    if (dt && dt.checked) q.set('deleted', '1');
    try {
      const r = await fetch(`${API}/api/farewells?${q}`, { headers: hdr() });
      if (!r.ok) { el.innerHTML = '<div class="empty">Ошибка загрузки прощальных сообщений</div>'; return; }
      const j = await r.json();
      const items = j.items || [];
      fwItems = items;
      el.innerHTML = items.length ? items.map(fwItemHtml).join('') : '<div class="empty">Пока нет прощальных сообщений</div>';
      el.querySelectorAll('.fw-text').forEach(w => {
        if (w.scrollHeight > w.clientHeight + 2) { const b = w.nextElementSibling; if (b && b.classList.contains('fw-text-more')) b.classList.add('visible'); }
      });
      if (window.lucide) lucide.createIcons();
    } catch (e) {
      el.innerHTML = '<div class="empty">Ошибка сети</div>';
    }
  }

  let quickFarewell = null;
  function setFwTextHint() {
    const ta = document.getElementById('fwQuickText');
    const hint = document.getElementById('fwQuickTextHint');
    if (ta && hint) hint.textContent = `${ta.value.length} / 100000`;
  }
  async function openFwQuickModal(id) {
    const m = document.getElementById('fwQuickModal');
    const f = fwItems.find(x => parseInt(x.id, 10) === id);
    if (!m || !f) return;
    quickFarewell = f;
    m.classList.add('open');
    try { await loadStudentPhotos(); } catch (e) {}
    const wrap = document.getElementById('fwQuickPhotoWrap');
    if (wrap) wrap.innerHTML = cardResidentPhoto(f.resident);
    const res = document.getElementById('fwQuickResident');
    if (res) res.textContent = f.resident || 'Резидент не указан';
    const topic = document.getElementById('fwQuickTopic');
    if (topic) { topic.textContent = f.topic || ''; topic.hidden = !f.topic; }
    const date = document.getElementById('fwQuickDate');
    if (date) date.textContent = fmtTs(f.created_at);
    const ta = document.getElementById('fwQuickText');
    if (ta) ta.value = f.text || '';
    setFwTextHint();
    if (window.lucide) lucide.createIcons();
  }
  function closeFwQuickModal() {
    const m = document.getElementById('fwQuickModal');
    if (m) m.classList.remove('open');
    quickFarewell = null;
  }
  async function saveFwQuick(send) {
    if (!quickFarewell) return;
    const ta = document.getElementById('fwQuickText');
    if (!ta) return;
    const id = quickFarewell.id;
    const btn = send ? document.getElementById('fwQuickSaveSend') : document.getElementById('fwQuickSave');
    const prev = btn ? btn.textContent : '';
    try {
      if (btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }
      const r = await fetch(`${API}/api/farewells/${id}`, { method: 'PUT', headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify({ text: ta.value.trim() }) });
      if (r.ok) {
        if (send) {
          try { await fetch(`${API}/api/farewells/${id}/sent`, { method:'PUT', headers: {...hdr(), 'Content-Type':'application/json'}, body: JSON.stringify({ sent: true }) }); } catch (e) {}
        }
        closeFwQuickModal(); loadFarewells(); return;
      }
      const err = await r.json().catch(() => null);
      alert((err && err.error) || `Ошибка ${r.status}`);
    } catch (e) {
      alert('Ошибка сети');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = prev; }
    }
  }

  let liveSource = null, liveReconnectTimer = null;  function connectFeedbackLive() {
    if (liveSource) { liveSource.close(); liveSource = null; }
    const connect = () => {
      const t = sessionStorage.getItem('authToken');
      if (!t) return;
      liveSource = new EventSource(`${API}/api/events?token=${encodeURIComponent(t)}`);
      liveSource.addEventListener('feedbacks_changed', () => { page = 1; loadFeedbacks(); });
      liveSource.addEventListener('feedback_status', () => { loadFeedbacks(); });
      liveSource.addEventListener('farewell_status', () => { loadFarewells(); });
      liveSource.onerror = () => {
        if (liveSource) { liveSource.close(); liveSource = null; }
        if (liveReconnectTimer) clearTimeout(liveReconnectTimer);
        liveReconnectTimer = setTimeout(connect, 5000);
      };
    };
    connect();
  }
})();
