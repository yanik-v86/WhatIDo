function fmtDateTimeTz(value, tz) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

function dayInTz(value, tz) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function mdCell(value) {
  const s = String(value == null ? '' : value).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim();
  return s || '—';
}

function quoteBlock(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return '> —';
  return s.split(/\r?\n/).map(line => '> ' + line).join('\n');
}

function statusLabel(status) {
  if (status === 'paused') return 'Приостановлен';
  if (status === 'left') return 'Ушёл';
  return 'Учится';
}

function deltaLabel(delta) {
  const n = Number(delta);
  if (!Number.isFinite(n)) return '';
  if (n > 0) return `+${n}`;
  return String(n);
}

function markLabel(delta) {
  const n = Number(delta);
  if (!Number.isFinite(n)) return '';
  return `${deltaLabel(n)} — ${n > 0 ? 'отлично' : n < 0 ? 'плохо' : 'норма'}`;
}

function profileLine(label, value) {
  const s = String(value == null ? '' : value).trim();
  return s ? `- **${label}:** ${s}` : '';
}

function renderProfile(profile) {
  const lines = [];
  if (!profile || typeof profile !== 'object') return lines;
  lines.push(profileLine('Роль / направление', profile.role));
  lines.push(profileLine('Статус (профиль)', profile.status));
  lines.push(profileLine('Примечание к статусу', profile.status_note));
  lines.push(profileLine('Город', profile.city));
  lines.push(profileLine('Наставник', profile.mentor));
  lines.push(profileLine('Начало обучения', profile.joined));
  lines.push(profileLine('О себе', profile.bio));
  lines.push(profileLine('Цитата', profile.quote));
  if (Array.isArray(profile.tags) && profile.tags.length) {
    lines.push(`- **Теги:** ${profile.tags.map(t => String(t)).join(', ')}`);
  }
  const out = lines.filter(Boolean);
  if (Array.isArray(profile.skills) && profile.skills.length) {
    out.push('', '### Навыки');
    for (const sk of profile.skills) {
      if (!sk || typeof sk !== 'object') continue;
      const parts = [sk.name, sk.level, sk.value != null ? `${sk.value}%` : ''].filter(v => v !== '' && v != null);
      const prefix = sk.group ? `${sk.group}: ` : '';
      if (parts.length) out.push(`- ${prefix}${parts.join(' — ')}`);
    }
  }
  if (Array.isArray(profile.achievements) && profile.achievements.length) {
    out.push('', '### Достижения (из профиля)');
    for (const a of profile.achievements) {
      if (a && typeof a === 'object') {
        const text = [a.title || a.name, a.description || a.note, a.date || a.achieved_at].filter(Boolean).join(' — ');
        if (text) out.push(`- ${text}`);
      } else if (a) {
        out.push(`- ${a}`);
      }
    }
  }
  if (Array.isArray(profile.experience) && profile.experience.length) {
    out.push('', '### Опыт');
    for (const ex of profile.experience) {
      if (!ex || typeof ex !== 'object') continue;
      const head = [ex.title, ex.company, ex.period].filter(Boolean).join(' — ');
      if (head) out.push(`- **${head}**${ex.badge ? ` (${ex.badge})` : ''}`);
      if (ex.description) out.push(`  ${ex.description}`);
      if (Array.isArray(ex.tags) && ex.tags.length) out.push(`  Теги: ${ex.tags.join(', ')}`);
    }
  }
  if (Array.isArray(profile.education) && profile.education.length) {
    out.push('', '### Образование');
    for (const ed of profile.education) {
      if (!ed || typeof ed !== 'object') continue;
      const parts = [
        ed.module,
        ed.progress ? `прогресс: ${ed.progress}` : '',
        ed.grade ? `оценка: ${ed.grade}` : '',
        ed.teacher ? `преподаватель: ${ed.teacher}` : '',
      ].filter(Boolean);
      if (parts.length) out.push(`- ${parts.join(' · ')}`);
    }
  }
  if (Array.isArray(profile.contacts) && profile.contacts.length) {
    out.push('', '### Контакты');
    for (const c of profile.contacts) {
      if (!c || typeof c !== 'object') continue;
      const label = c.label || c.icon || 'Контакт';
      if (c.href) out.push(`- ${label}: ${c.href}`);
      else if (c.label) out.push(`- ${label}`);
    }
  }
  return out;
}

const AI_PROMPT = `Ты — опытный педагогический аналитик и наставник в образовательном центре. Ниже приведён полный отчёт об ученике за указанный период: профиль, занятия, оценки занятий, отметки тьютора, короткие сообщения преподавателей и обратная связь.

Проанализируй данные и дай развёрнутую характеристику ученика на русском языке. Опирайся только на факты из отчёта, указывай даты и цитаты; если данных не хватает — прямо скажи об этом и не выдумывай. Не ставь медицинских и психологических диагнозов.

Не путай две разные сущности: **оценка за занятие** (1–10) — её ставит сам ученик занятию и тьютору; **отметка к занятию** — её ставит тьютор ученику (-1 плохо, 0 норма, +1 отлично).

Оформи ответ по разделам:
1. **Краткая характеристика** — кто это, как учится, вовлечённость, темп, сильные и слабые стороны.
2. **Динамика по датам** — как менялись посещаемость, оценки занятий от ученика, отметки тьютора, активность и содержание сообщений; переломные моменты.
3. **Отношение к занятиям и мотивация** — что даётся легко, что тяжело, на что ученик реагирует.
4. **Риски** — оцени риск того, что ученик бросит учёбу (низкий / средний / высокий) и объясни почему; перечисли конкретные признаки и причины (пробелы в темах, падение оценок занятий от ученика и отметок тьютора, пропуски, негатив в обратной связи, снижение активности и т.п.).
5. **Рекомендации** — конкретные действия для тьютора, родителя и самого ученика, чтобы удержать и повысить мотивацию.
6. **Вопросы для уточнения** — какие данные стоит собрать дополнительно.`;

function buildStudentMarkdownReport(data) {
  const {
    student,
    entries = [],
    shortMessages = [],
    feedbacks = [],
    achievements = [],
    quizzes = [],
    timezone,
    dateFrom = null,
    dateTo = null,
    generatedAt = new Date(),
  } = data;
  const tz = timezone || 'Europe/Moscow';
  const profile = student.profile || null;
  const period = dateFrom || dateTo
    ? `${dateFrom ? 'с ' + dateFrom : 'с начала'} ${dateTo ? 'по ' + dateTo : 'по текущий день'}`
    : 'за весь период';

  const rated = entries.filter(e => e.rating != null && e.rating !== '');
  const avgRating = rated.length
    ? String(Number((rated.reduce((sum, e) => sum + Number(e.rating), 0) / rated.length).toFixed(2)))
    : null;
  const markedShorts = shortMessages.filter(s => s.mark_delta != null);
  const totalDelta = markedShorts.reduce((sum, s) => sum + Number(s.mark_delta || 0), 0);
  const plusCount = markedShorts.filter(s => Number(s.mark_delta) > 0).length;
  const minusCount = markedShorts.filter(s => Number(s.mark_delta) < 0).length;
  const okCount = markedShorts.length - plusCount - minusCount;

  const out = [];
  out.push(`# Отчёт об ученике: ${student.name}`);
  out.push('');
  out.push(`> Сформировано: ${fmtDateTimeTz(generatedAt, tz)} (${tz}) · Период: ${period}`);
  out.push('');
  out.push('## Промпт для ИИ-анализа');
  out.push('');
  out.push(AI_PROMPT);
  out.push('');
  out.push('## Сводка');
  out.push('');
  out.push(`- **ФИО:** ${student.name}`);
  if (student.group_name) out.push(`- **Группа:** ${student.group_name}`);
  if (student.branch_name) out.push(`- **Филиал:** ${student.branch_name}`);
  out.push(`- **Статус:** ${statusLabel(student.status)}`);
  if (student.created_at) out.push(`- **В системе с:** ${fmtDateTimeTz(student.created_at, tz)}`);
  out.push(`- **Занятий в журнале:** ${entries.length}`);
  out.push(`- **Средняя оценка за занятие (ставит ученик занятию и тьютору):** ${avgRating != null ? avgRating + ' / 10' : 'нет оценок'}`);
  out.push(`- **Отметки к занятиям (ставит тьютор: +1 отлично, 0 норма, -1 плохо):** ${markedShorts.length} (отлично: ${plusCount}, норма: ${okCount}, плохо: ${minusCount}, баланс: ${deltaLabel(totalDelta) || '0'})`);
  out.push(`- **Коротких сообщений:** ${shortMessages.length}`);
  out.push(`- **Обратной связи:** ${feedbacks.length}`);
  if (achievements.length) out.push(`- **Достижений:** ${achievements.length}`);
  if (quizzes.length) out.push(`- **Пройдено тестов и опросов:** ${quizzes.length}`);

  out.push('');
  out.push('## Профиль ученика');
  out.push('');
  const profileLines = renderProfile(profile);
  if (profileLines.length) out.push(...profileLines);
  else out.push('Данные профиля не заполнены.');

  if (achievements.length) {
    out.push('');
    out.push('## Достижения');
    out.push('');
    out.push('| Дата | Тип | Значение | Заметка |');
    out.push('|---|---|---|---|');
    for (const a of achievements) {
      out.push(`| ${mdCell(a.achieved_at || '—')} | ${mdCell(a.type_name)} | ${mdCell(a.value)} | ${mdCell(a.note)} |`);
    }
  }

  const days = new Map();
  const ensureDay = (day) => {
    const key = day || 'Без даты';
    if (!days.has(key)) days.set(key, { entries: [], shorts: [], feedbacks: [] });
    return days.get(key);
  };
  for (const e of entries) ensureDay(e.day).entries.push(e);
  for (const s of shortMessages) ensureDay(s.lesson_date).shorts.push(s);
  for (const f of feedbacks) ensureDay(f.feedback_date).feedbacks.push(f);

  out.push('');
  out.push('## Хронология по дням');
  out.push('');
  if (!days.size) {
    out.push('Данных за выбранный период нет.');
  } else {
    const dayKeys = [...days.keys()].sort((a, b) => {
      if (a === 'Без даты') return 1;
      if (b === 'Без даты') return -1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    for (const day of dayKeys) {
      const group = days.get(day);
      out.push(`### ${day}`);
      out.push('');
      for (const e of group.entries) {
        const time = e.time ? `, ${e.time}` : '';
        out.push(`#### Занятие${time}`);
        out.push('');
        if (e.group_name) out.push(`- **Группа:** ${e.group_name}`);
        if (e.module_name) out.push(`- **Модуль / тема:** ${e.module_name}`);
        if (e.rating != null && e.rating !== '') out.push(`- **Оценка за занятие (ставит ученик):** ${e.rating} / 10`);
        out.push('');
        out.push('**Сообщение о занятии:**');
        out.push('');
        out.push(quoteBlock(e.description));
        out.push('');
      }
      for (const s of group.shorts) {
        out.push('#### Короткое сообщение о занятии');
        out.push('');
        if (s.lesson_date) out.push(`- **Дата занятия:** ${s.lesson_date}`);
        if (s.topic) out.push(`- **Тема:** ${s.topic}`);
        const author = s.author_name || s.author_username;
        if (author) out.push(`- **Автор:** ${author}`);
        if (s.mark_delta != null) out.push(`- **Отметка к занятию (ставит тьютор):** ${markLabel(s.mark_delta)}`);
        out.push(`- **Использовано в отзыве:** ${s.used ? `да${s.used_at ? ' (' + s.used_at + ')' : ''}` : 'нет'}`);
        out.push('');
        out.push('**Сообщение:**');
        out.push('');
        out.push(quoteBlock(s.message));
        out.push('');
      }
      for (const f of group.feedbacks) {
        out.push('#### Обратная связь');
        out.push('');
        if (f.topic) out.push(`- **Тема:** ${f.topic}`);
        if (f.group_name) out.push(`- **Группа:** ${f.group_name}`);
        const author = f.author_name || f.author_username;
        if (author) out.push(`- **Автор:** ${author}`);
        if (f.sent_at) out.push(`- **Отправлено:** ${fmtDateTimeTz(f.sent_at, tz)}`);
        out.push('');
        out.push('**Текст обратной связи:**');
        out.push('');
        out.push(quoteBlock(f.text));
        out.push('');
      }
    }
  }

  if (quizzes.length) {
    out.push('## Тесты и опросы');
    out.push('');
    out.push('| Дата | Название | Тип | Результат | Оценка |');
    out.push('|---|---|---|---|---|');
    for (const q of quizzes) {
      const day = q.finished_at ? dayInTz(q.finished_at, tz) : (q.started_at ? dayInTz(q.started_at, tz) : '—');
      const kind = q.kind === 'survey' ? 'опрос' : 'тест';
      let result = '—';
      if (q.score != null && q.max_score != null) {
        const percent = q.percent != null ? ` (${q.percent}%)` : '';
        const passed = q.passed === true ? ', сдал' : q.passed === false ? ', не сдал' : '';
        result = `${q.score} / ${q.max_score}${percent}${passed}`;
      }
      const grade = q.grade && q.grade.label ? q.grade.label : '';
      out.push(`| ${mdCell(day)} | ${mdCell(q.title)} | ${mdCell(kind)} | ${mdCell(result)} | ${mdCell(grade)} |`);
    }
    out.push('');
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

async function collectStudentReportData(pool, deps, { studentId, user, dateFrom = null, dateTo = null }) {
  const { branchScope, appTimezone, tzDayStart, tzDayEnd, bindTz, achListForStudent, studentQuizResults } = deps;
  const tz = await appTimezone();
  const sRes = await pool.query(
    `SELECT s.id, s.name, s.status, s.created_at, s.profile, s.group_id,
            g.name AS group_name, b.name AS branch_name
     FROM students s
     LEFT JOIN groups g ON g.id = s.group_id
     LEFT JOIN branches b ON b.id = g.branch_id
     WHERE s.id = $1 AND s.deleted_at IS NULL`,
    [studentId]
  );
  if (!sRes.rows.length) {
    const err = new Error('Ученик не найден');
    err.status = 404;
    throw err;
  }
  const student = sRes.rows[0];
  const name = student.name;
  const bs = branchScope(user);

  const eConds = ['e.student_name = $1', 'e.deleted_at IS NULL'];
  const eParams = [name];
  if (bs.ids) {
    if (!bs.ids.length) eConds.push('1 = 0');
    else {
      eParams.push(bs.ids);
      eConds.push(`g.branch_id = ANY($${eParams.length}::int[])`);
    }
  }
  if (dateFrom) {
    eParams.push(dateFrom);
    eConds.push(`e.created_at >= ${tzDayStart(eParams.length)}`);
  }
  if (dateTo) {
    eParams.push(dateTo);
    eConds.push(`e.created_at < ${tzDayEnd(eParams.length)}`);
  }
  const eQ = bindTz(
    `SELECT e.id, e.created_at, e.rating, e.description, e.group_id, g.name AS group_name, m.name AS module_name,
            to_char(e.created_at AT TIME ZONE $TZ$, 'YYYY-MM-DD') AS day,
            to_char(e.created_at AT TIME ZONE $TZ$, 'HH24:MI') AS time
     FROM entries e
     JOIN groups g ON g.id = e.group_id
     LEFT JOIN modules m ON m.id = e.module_id
     WHERE ${eConds.join(' AND ')}
     ORDER BY e.created_at ASC, e.id ASC`,
    eParams,
    tz
  );

  const sConds = ['sm.resident = $1', 'sm.deleted_at IS NULL'];
  const sParams = [name, studentId];
  if (dateFrom) {
    sParams.push(dateFrom);
    sConds.push(`sm.lesson_date >= $${sParams.length}`);
  }
  if (dateTo) {
    sParams.push(dateTo);
    sConds.push(`sm.lesson_date <= $${sParams.length}`);
  }

  const fConds = ['f.resident = $1', 'f.deleted_at IS NULL'];
  const fParams = [name];
  if (bs.ids) {
    if (!bs.ids.length) fConds.push('1 = 0');
    else {
      fParams.push(bs.ids);
      fConds.push(`f.branch_id = ANY($${fParams.length}::int[])`);
    }
  }
  if (dateFrom) {
    fParams.push(dateFrom);
    fConds.push(`f.feedback_date >= $${fParams.length}`);
  }
  if (dateTo) {
    fParams.push(dateTo);
    fConds.push(`f.feedback_date <= $${fParams.length}`);
  }

  const [entriesRes, shortsRes, feedbacksRes, achList, quizResults] = await Promise.all([
    pool.query(eQ.sql, eQ.params),
    pool.query(
      `SELECT sm.id, sm.lesson_date, sm.topic, sm.message, sm.used, sm.used_at, sm.created_at,
              u.name AS author_name, u.username AS author_username,
              wm.delta AS mark_delta, wm.created_at AS mark_created_at
       FROM short_messages sm
       LEFT JOIN users u ON u.id = sm.author_id
       LEFT JOIN LATERAL (
         SELECT swm.delta, swm.created_at
         FROM student_work_marks swm
         WHERE swm.short_message_id = sm.id AND swm.student_id = $2
         ORDER BY swm.id DESC
         LIMIT 1
       ) wm ON true
       WHERE ${sConds.join(' AND ')}
       ORDER BY sm.lesson_date ASC, sm.id ASC`,
      sParams
    ),
    pool.query(
      `SELECT f.id, f.feedback_date, f.topic, f.text, f.created_at, f.sent_at, f.ai_status,
              g.name AS group_name, u.name AS author_name, u.username AS author_username
       FROM feedbacks f
       LEFT JOIN groups g ON g.id = f.group_id
       LEFT JOIN users u ON u.id = f.author_id
       WHERE ${fConds.join(' AND ')}
       ORDER BY f.feedback_date ASC, f.id ASC`,
      fParams
    ),
    achListForStudent(pool, studentId),
    studentQuizResults(pool, studentId, user, { limit: 500 }).catch(e => {
      console.error('student md report quizzes:', e);
      return { items: [], total: 0 };
    }),
  ]);

  let achievements = achList && Array.isArray(achList.items) ? achList.items : [];
  if (dateFrom || dateTo) {
    achievements = achievements.filter(a => {
      if (!a.achieved_at) return true;
      if (dateFrom && a.achieved_at < dateFrom) return false;
      if (dateTo && a.achieved_at > dateTo) return false;
      return true;
    });
  }
  let quizzes = quizResults && Array.isArray(quizResults.items) ? quizResults.items : [];
  if (dateFrom || dateTo) {
    quizzes = quizzes.filter(q => {
      const day = q.finished_at ? dayInTz(q.finished_at, tz) : (q.started_at ? dayInTz(q.started_at, tz) : '');
      if (!day) return true;
      if (dateFrom && day < dateFrom) return false;
      if (dateTo && day > dateTo) return false;
      return true;
    });
  }

  return {
    student,
    entries: entriesRes.rows,
    shortMessages: shortsRes.rows,
    feedbacks: feedbacksRes.rows,
    achievements,
    quizzes,
    timezone: tz,
    dateFrom,
    dateTo,
  };
}

module.exports = {
  AI_PROMPT,
  collectStudentReportData,
  buildStudentMarkdownReport,
};
