const ACTION_LABELS = {
  'settings.update': 'Изменены настройки',
  'group.create': 'Создана группа',
  'group.update': 'Изменена группа',
  'group.delete': 'Удалена группа',
  'group.photo.create': 'Загружена фото группы',
  'group.photo.update': 'Изменено фото группы',
  'group.photo.delete': 'Удалено фото группы',
  'student.create': 'Добавлен ученик',
  'student.update': 'Изменён ученик',
  'student.delete': 'Удалён ученик',
  'student.batch-group': 'Ученики перенесены в группу',
  'entry.update': 'Изменена запись',
  'entry.soft-delete': 'Запись в корзину',
  'entry.restore': 'Запись восстановлена',
  'entry.permanent-delete': 'Запись удалена безвозвратно',
  'link.create': 'Создана ссылка',
  'link.update': 'Изменена ссылка',
  'link.delete': 'Удалена ссылка',
  'backup.download': 'Скачан бэкап',
  'backup.restore': 'Выполнено восстановление',
  'entry.ai.auto-check': 'ИИ-автопроверка записи',
  'entry.ai.retry': 'Повтор ИИ-проверки записи',
  'entry.ai.recheck': 'Запись отправлена на ИИ-проверку',
  'entry.ai.revert': 'Возвращён оригинал текста записи',
  'entry.ai.error': 'Ошибка ИИ-проверки записи',
  'ai.wake': 'Воркер ИИ разбужен вручную',
  'ai.enabled': 'Переключена автопроверка ИИ',
  'ai.requeue-failed': 'Ошибочные записи возвращены в очередь ИИ',
};

const AUDIT_PAGE_SIZE = 50;
let auditPage = 1;
let auditTotal = 0;

function fmtTime(t) {
  try { return new Date(t).toLocaleString('ru'); } catch { return t || ''; }
}

function dt(t) {
  if (!t) return '';
  if (typeof t === 'object') {
    return esc(JSON.stringify(t).slice(0, 120));
  }
  try {
    const o = JSON.parse(t);
    return esc(JSON.stringify(o).slice(0, 120));
  } catch { return esc(String(t).slice(0, 120)); }
}

function renderPager(container, page, totalPages, onPageChange) {
  if (totalPages <= 1) { container.innerHTML = ''; return; }
  const pages = [];
  const maxVisible = 5;
  let start = Math.max(1, page - Math.floor(maxVisible / 2));
  let end = Math.min(totalPages, start + maxVisible - 1);
  if (end - start + 1 < maxVisible) start = Math.max(1, end - maxVisible + 1);
  for (let i = start; i <= end; i++) pages.push(i);
  let html = '';
  if (page > 1) html += `<button data-page="${page - 1}">&laquo;</button>`;
  if (start > 1) { html += `<button data-page="1">1</button>`; if (start > 2) html += `<span class="pager-ellipsis">…</span>`; }
  for (const p of pages) html += `<button data-page="${p}"${p === page ? ' class="active"' : ''}>${p}</button>`;
  if (end < totalPages) { if (end < totalPages - 1) html += `<span class="pager-ellipsis">…</span>`; html += `<button data-page="${totalPages}">${totalPages}</button>`; }
  if (page < totalPages) html += `<button data-page="${page + 1}">&raquo;</button>`;
  container.innerHTML = html;
  container.querySelectorAll('button').forEach(b => b.addEventListener('click', () => onPageChange(parseInt(b.dataset.page, 10))));
}

async function loadAudit() {
  const el = document.getElementById('auditTable').querySelector('tbody');
  el.innerHTML = '<tr><td colspan="4" style="color:var(--muted)">Загрузка…</td></tr>';
  const p = new URLSearchParams();
  p.set('limit', AUDIT_PAGE_SIZE);
  p.set('offset', (auditPage - 1) * AUDIT_PAGE_SIZE);
  const res = await fetch(`${API}/api/audit?${p}`, { headers: hdr() });
  if (!res.ok) { el.innerHTML = '<tr><td colspan="4" style="color:var(--muted)">Ошибка загрузки</td></tr>'; return; }
  const rows = await res.json();
  // Total count for pagination (approximate: if we got less than page size, we're on last page)
  const totalPages = rows.length < AUDIT_PAGE_SIZE ? auditPage : auditPage + 1;
  auditTotal = totalPages;
  document.getElementById('auditCount').textContent = rows.length ? `Записей на странице: ${rows.length}` : '';
  const q = (document.getElementById('auditFilter').value || '').toLowerCase().trim();
  const filtered = q ? rows.filter(r => (ACTION_LABELS[r.action] || r.action).toLowerCase().includes(q)) : rows;
  if (!filtered.length) {
    document.getElementById('auditEmpty').style.display = 'block';
    el.innerHTML = '';
  } else {
    document.getElementById('auditEmpty').style.display = 'none';
    el.innerHTML = filtered.map(r => `
      <tr>
        <td style="white-space:nowrap">${fmtTime(r.created_at)}</td>
        <td><b>${esc(ACTION_LABELS[r.action] || r.action)}</b></td>
        <td style="color:var(--muted)">${dt(r.target)}</td>
        <td style="color:var(--muted);white-space:nowrap">${esc(r.ip || '')}</td>
      </tr>`).join('');
  }
  renderPager(document.getElementById('auditPager'), auditPage, auditTotal, goAuditPage);
}

function goAuditPage(p) {
  auditPage = p;
  loadAudit();
}

document.getElementById('auditFilter').addEventListener('input', () => { auditPage = 1; loadAudit(); });
document.getElementById('auditRefreshBtn').addEventListener('click', loadAudit);

(async () => {
  if (await requireAdminPage()) {
    buildSidebar(document.body.dataset.page);
    loadAudit();
  }
})();