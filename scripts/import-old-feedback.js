#!/usr/bin/env node
'use strict';

const { DatabaseSync } = require('node:sqlite');
const { Pool } = require('pg');

const DAY_RU = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const FALLBACK_GROUP = 'Импорт из старой базы';
const SENT_HOUR = '12:00:00';

function usage() {
  console.log(`Импорт отзывов и коротких сообщений из старой SQLite-базы в WhatIDo.

Usage: node scripts/import-old-feedback.js <old.db> [options]

Options:
  --apply                 записать изменения (без флага — только отчёт, dry-run)
  --url <postgres-url>    целевая БД (по умолчанию DATABASE_URL)
  --author <userId>       author_id импортируемых строк (по умолчанию первый админ)
  --branch <branchId>     филиал для автосозданных групп (по умолчанию самый частый)
  --students <mode>       referenced | all | none  (по умолчанию referenced)
  --min-group <n>         слоты с числом отзывов меньше n уйдут в fallback-группу (по умолчанию 1)
  --hide-groups           созданные группы пометить hidden = true (не показывать в расписании)
  --skip-deleted          не импортировать мягко удалённые строки
  --no-dedupe             импортировать даже если такая строка уже есть
  --no-sent               не проставлять sent_at
  --no-ai                 не переносить ai_prompt/ai_model из ai_feedback
  --no-links              не заполнять feedbacks.short_message_ids
  --help                  эта справка
`);
}

function parseArgs(argv) {
  const out = { students: 'referenced', minGroup: 1 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--skip-deleted') out.skipDeleted = true;
    else if (a === '--no-dedupe') out.noDedupe = true;
    else if (a === '--no-sent') out.noSent = true;
    else if (a === '--no-ai') out.noAi = true;
    else if (a === '--no-links') out.noLinks = true;
    else if (a === '--hide-groups') out.hideGroups = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--min-group') out.minGroup = Number(argv[++i]);
    else if (a === '--url') out.url = argv[++i];
    else if (a === '--author') out.author = Number(argv[++i]);
    else if (a === '--branch') out.branch = Number(argv[++i]);
    else if (a === '--students') out.students = argv[++i];
    else if (a.startsWith('--')) { console.error('Неизвестный параметр:', a); process.exit(2); }
    else if (!out.db) out.db = a;
    else { console.error('Лишний аргумент:', a); process.exit(2); }
  }
  return out;
}

function normTime(s) {
  if (s == null) return null;
  const m = String(s).trim().replace(',', '.').replace(':', '.').match(/^(\d{1,2})(?:\.(\d{1,2}))?$/);
  if (!m) return null;
  const h = Number(m[1]);
  let mm = m[2] == null ? 0 : Number(m[2]);
  if (m[2] != null && m[2].length === 1) mm *= 10;
  if (h > 23 || mm > 59) return null;
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

function nameTime(name) {
  const m = String(name || '').match(/(\d{1,2})[:.](\d{2})\s*$/);
  if (!m) return null;
  const h = Number(m[1]), mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

function dowOf(iso) {
  const [y, mo, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
}

function dayOf(v) {
  if (v == null || v === '') return null;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function isoOf(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim().replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s + (s.endsWith('Z') ? '' : 'Z');
  const d = dayOf(v);
  return d ? d + 'T' + SENT_HOUR + 'Z' : null;
}

function addMinutes(hhmm, n) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (h * 60 + m + n) % (24 * 60);
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

function fkey(resident, date, topic, text) {
  return [resident, date, topic == null ? '' : topic, text == null ? '' : text].join('\u0001');
}

function parseJsonArray(v) {
  if (v == null || v === '') return [];
  try {
    const a = JSON.parse(String(v));
    return Array.isArray(a) ? a.map(Number).filter(Number.isInteger) : [];
  } catch {
    return [];
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.db) { usage(); process.exit(args.help ? 0 : 1); }
  const dryRun = !args.apply;

  const sqlite = new DatabaseSync(args.db);
  const residents = sqlite.prepare('SELECT id, name, added_date FROM residents').all();
  const residentName = new Map(residents.map((r) => [r.id, r.name]));
  const residentAdded = new Map(residents.map((r) => [r.name, r.added_date]));
  const feedbackRows = sqlite.prepare('SELECT id, date, group_name, topic, resident_id, feedback_text, is_deleted FROM feedback').all();
  const noteRows = sqlite.prepare('SELECT id, resident_id, note_date, note_text, is_used, used_at, is_deleted, deleted_at, created_at, topic FROM resident_short_notes').all();
  const aiRows = sqlite.prepare('SELECT feedback_id, prompt, used_model, response_time_sec, finished_at, confirmed_at, short_note_ids FROM ai_feedback WHERE feedback_id IS NOT NULL').all();
  const aiByFb = new Map();
  for (const a of aiRows) if (!aiByFb.has(a.feedback_id)) aiByFb.set(a.feedback_id, a);

  const pool = new Pool({ connectionString: args.url || process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    const groups = (await client.query('SELECT id, name, day_of_week, branch_id FROM groups WHERE deleted_at IS NULL')).rows;
    const students = (await client.query('SELECT id, name, group_id FROM students')).rows;
    const branches = (await client.query('SELECT id FROM branches ORDER BY id')).rows;
    const existingFb = new Set((await client.query("SELECT resident, to_char(feedback_date,'YYYY-MM-DD') AS d, topic, text FROM feedbacks")).rows.map((r) => fkey(r.resident, r.d, r.topic, r.text)));
    const existingNotes = new Set((await client.query("SELECT resident, to_char(lesson_date,'YYYY-MM-DD') AS d, topic, message FROM short_messages")).rows.map((r) => fkey(r.resident, r.d, r.topic, r.message)));

    let authorId = args.author;
    if (!authorId) {
      const r = await client.query("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1");
      authorId = r.rows[0] ? r.rows[0].id : null;
    }
    if (!authorId) { console.error('Не найден админ для author_id, задайте --author'); process.exit(1); }

    let branchId = args.branch;
    if (!branchId) {
      const counts = new Map();
      for (const g of groups) if (g.branch_id) counts.set(g.branch_id, (counts.get(g.branch_id) || 0) + 1);
      const top = [...counts].sort((a, b) => b[1] - a[1])[0];
      branchId = top ? top[0] : (branches[0] ? branches[0].id : null);
    }

    const groupIdx = new Map();
    for (const g of groups) {
      const t = nameTime(g.name);
      if (!t || g.day_of_week == null) continue;
      const k = g.day_of_week + '|' + t;
      if (!groupIdx.has(k)) groupIdx.set(k, []);
      groupIdx.get(k).push(g);
    }
    const studentByName = new Map(students.map((s) => [s.name, s]));
    const groupBranchById = new Map(groups.map((g) => [g.id, g.branch_id]));

    const slotInfo = new Map();
    const slotCounts = new Map();
    const fbPlan = [];
    const fbStats = { total: feedbackRows.length, orphan: 0, skippedDeleted: 0, dup: 0, exact: 0, student: 0, branch: 0, lowest: 0, created: 0, fallback: 0 };
    for (const row of feedbackRows) {
      const resident = residentName.get(row.resident_id);
      if (!resident) { fbStats.orphan++; continue; }
      if (row.is_deleted && args.skipDeleted) { fbStats.skippedDeleted++; continue; }
      const date = dayOf(row.date);
      if (!date) { fbStats.orphan++; continue; }
      const time = normTime(row.group_name);
      const dow = dowOf(date);
      const topic = row.topic == null ? null : String(row.topic);
      const text = row.feedback_text == null ? '' : String(row.feedback_text);
      if (!args.noDedupe && existingFb.has(fkey(resident, date, topic, text))) { fbStats.dup++; continue; }

      let group = null;
      let how;
      const cands = time ? (groupIdx.get(dow + '|' + time) || []) : [];
      if (cands.length === 1) { group = cands[0]; how = 'exact'; }
      else if (cands.length > 1) {
        const st = studentByName.get(resident);
        if (st && st.group_id != null && cands.some((x) => x.id === st.group_id)) { group = cands.find((x) => x.id === st.group_id); how = 'student'; }
        else if (branchId && cands.some((x) => x.branch_id === branchId)) { group = cands.find((x) => x.branch_id === branchId); how = 'branch'; }
        else { group = cands.slice().sort((a, b) => a.id - b.id)[0]; how = 'lowest'; }
      } else {
        const name = time ? ('Импорт ' + DAY_RU[dow] + ' ' + time) : FALLBACK_GROUP;
        if (!slotInfo.has(name)) slotInfo.set(name, { name, dow: time ? dow : null, time });
        slotCounts.set(name, (slotCounts.get(name) || 0) + 1);
        group = { pending: name };
        how = time ? 'created' : 'fallback';
      }
      fbStats[how]++;
      fbPlan.push({ resident, date, topic, text, deleted: !!row.is_deleted, group, ai: args.noAi ? null : (aiByFb.get(row.id) || null) });
    }

    const neededGroups = new Map();
    let createdCount = 0, fallbackCount = 0;
    for (const f of fbPlan) {
      if (!f.group.pending) continue;
      let name = f.group.pending;
      if (name !== FALLBACK_GROUP && slotCounts.get(name) < args.minGroup) name = FALLBACK_GROUP;
      f.group.pending = name;
      if (name === FALLBACK_GROUP) fallbackCount++; else createdCount++;
      if (!neededGroups.has(name)) {
        const info = slotInfo.get(name) || { name, dow: null, time: null };
        neededGroups.set(name, { name: info.name, dow: info.dow, time: info.time, count: 0 });
      }
      neededGroups.get(name).count++;
    }
    fbStats.created = createdCount;
    fbStats.fallback = fallbackCount;

    const notePlan = [];
    const noteStats = { total: noteRows.length, orphan: 0, skippedDeleted: 0, dup: 0, insert: 0 };
    for (const row of noteRows) {
      const resident = residentName.get(row.resident_id);
      if (!resident) { noteStats.orphan++; continue; }
      if (row.is_deleted && args.skipDeleted) { noteStats.skippedDeleted++; continue; }
      const date = dayOf(row.note_date);
      if (!date) { noteStats.orphan++; continue; }
      const topic = row.topic == null ? null : String(row.topic);
      const message = row.note_text == null ? '' : String(row.note_text);
      if (!args.noDedupe && existingNotes.has(fkey(resident, date, topic, message))) { noteStats.dup++; continue; }
      notePlan.push({
        oldId: row.id,
        resident,
        date,
        topic,
        message,
        used: !!row.is_used,
        usedAt: dayOf(row.used_at),
        deletedAt: row.is_deleted ? isoOf(row.deleted_at || row.created_at) : null,
        createdAt: isoOf(row.created_at),
      });
    }
    noteStats.insert = notePlan.length;

    let studentNames;
    if (args.students === 'none') studentNames = [];
    else if (args.students === 'all') studentNames = residents.map((r) => r.name);
    else {
      const s = new Set();
      for (const f of fbPlan) s.add(f.resident);
      for (const n of notePlan) s.add(n.resident);
      studentNames = [...s];
    }
    const existingStudentNames = new Set(students.map((s) => s.name));
    const studentsToCreate = studentNames.filter((n) => !existingStudentNames.has(n));

    console.log('=== Источник ===');
    console.log('резидентов:', residents.length, '| отзывов:', feedbackRows.length, '| коротких сообщений:', noteRows.length, '| ai_feedback(linked):', aiByFb.size);
    console.log('=== Цель ===');
    console.log('групп:', groups.length, '| учеников:', students.length, '| филиалов:', branches.length);
    console.log('author_id:', authorId, '| branch для новых групп:', branchId, '| режим:', dryRun ? 'DRY-RUN' : 'APPLY');
    console.log('=== Отзывы ===');
    console.log('к импорту:', fbPlan.length, '| без резидента:', fbStats.orphan, '| дубли:', fbStats.dup, args.skipDeleted ? ('| удалённых пропущено: ' + fbStats.skippedDeleted) : '');
    console.log('группа: точно:', fbStats.exact, '| по ученику:', fbStats.student, '| по филиалу:', fbStats.branch, '| по min id:', fbStats.lowest, '| создать групп:', fbStats.created, '| в fallback:', fbStats.fallback);
    console.log('=== Короткие сообщения ===');
    console.log('к импорту:', notePlan.length, '| без резидента:', noteStats.orphan, '| дубли:', noteStats.dup, args.skipDeleted ? ('| удалённых пропущено: ' + noteStats.skippedDeleted) : '');
    console.log('=== Ученики ===');
    console.log('к созданию:', studentsToCreate.length, '(режим:', args.students + ')');
    console.log('=== Новые группы ===');
    if (neededGroups.size === 0) console.log('нет');
    for (const g of [...neededGroups.values()].sort((a, b) => b.count - a.count)) console.log('  ' + g.name + '  (' + g.count + ' отзывов)');
    if (studentsToCreate.length) console.log('ученики (первые 30):', studentsToCreate.slice(0, 30).join(', '));

    if (dryRun) {
      console.log('\nDRY-RUN: изменения не записаны. Добавьте --apply чтобы применить.');
      return;
    }

    await client.query('BEGIN');
    for (const info of neededGroups.values()) {
      const end = info.time ? addMinutes(info.time, 120) : null;
      const r = await client.query(
        'INSERT INTO groups (name, day_of_week, time_start, time_end, branch_id, hidden) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id',
        [info.name, info.dow, info.time, end, branchId, !!args.hideGroups]
      );
      info.id = r.rows[0].id;
      groupBranchById.set(info.id, branchId);
    }

    for (const name of studentsToCreate) {
      const added = isoOf(residentAdded.get(name));
      await client.query(
        'INSERT INTO students (name, created_at, status) VALUES ($1, COALESCE($2::timestamptz, now()), $3) ON CONFLICT (name) DO NOTHING',
        [name, added, 'active']
      );
    }

    const oldToNewNote = new Map();
    for (const n of notePlan) {
      const r = await client.query(
        'INSERT INTO short_messages (resident, lesson_date, topic, message, used, used_at, author_id, deleted_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamptz, now()),COALESCE($9::timestamptz, now())) RETURNING id',
        [n.resident, n.date, n.topic, n.message, n.used, n.usedAt, authorId, n.deletedAt, n.createdAt]
      );
      oldToNewNote.set(n.oldId, r.rows[0].id);
    }

    for (const f of fbPlan) {
      const gid = f.group.id != null ? f.group.id : neededGroups.get(f.group.pending).id;
      const branch = groupBranchById.get(gid) || null;
      const sentAt = args.noSent ? null : (f.date + 'T' + SENT_HOUR + 'Z');
      const ai = f.ai;
      const aiStatus = ai ? 'done' : 'none';
      const aiPrompt = ai ? (ai.prompt || null) : null;
      const aiModel = ai ? (ai.used_model || null) : null;
      const aiDuration = ai && ai.response_time_sec != null ? Math.round(ai.response_time_sec * 1000) : null;
      const aiCheckedAt = ai ? isoOf(ai.finished_at || ai.confirmed_at) : null;
      let linkIds = [];
      if (ai && !args.noLinks) {
        linkIds = parseJsonArray(ai.short_note_ids).map((id) => oldToNewNote.get(id)).filter((id) => id != null);
      }
      await client.query(
        'INSERT INTO feedbacks (feedback_date, group_id, resident, topic, text, short_message_ids, ai_status, ai_prompt, ai_model, ai_duration_ms, ai_checked_at, author_id, branch_id, sent_at, created_at, updated_at, deleted_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($14::timestamptz, now()),COALESCE($14::timestamptz, now()),$15)',
        [f.date, gid, f.resident, f.topic, f.text, linkIds, aiStatus, aiPrompt, aiModel, aiDuration, aiCheckedAt, authorId, branch, sentAt, f.deleted ? sentAt : null]
      );
    }
    await client.query('COMMIT');
    console.log('\nГОТОВО: отзывов вставлено ' + fbPlan.length + ', коротких сообщений ' + notePlan.length + ', учеников создано до ' + studentsToCreate.length + ', групп создано ' + neededGroups.size + '.');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch {}
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error('ОШИБКА:', e.message); process.exit(1); });
