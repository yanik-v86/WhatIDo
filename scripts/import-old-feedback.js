#!/usr/bin/env node
'use strict';

const { DatabaseSync } = require('node:sqlite');
const { Pool } = require('pg');

const SENT_HOUR = '12:00:00';

function usage() {
  console.log(`Импорт отзывов и коротких сообщений из старой SQLite-базы в WhatIDo.
Данные только добавляются: уже существующие строки пропускаются и не обновляются.

Usage: node scripts/import-old-feedback.js <old.db> [options]

Options:
  --apply                 записать изменения (без флага — только отчёт, dry-run)
  --url <postgres-url>    целевая БД (по умолчанию DATABASE_URL)
  --author <userId>       author_id импортируемых строк (по умолчанию первый админ)
  --branch <branchId>     филиал для автосозданных групп (по умолчанию самый частый)
  --students <mode>       referenced | all | none  (по умолчанию referenced; импортируются только записи уже существующих учеников)
  --min-group <n>         (устарело, группы не создаются)
  --hide-groups           (устарело, группы не создаются)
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

function normName(v) {
  return String(v == null ? '' : v)
    .replace(/ё/g, 'е').replace(/Ё/g, 'Е')
    .trim().replace(/\s+/g, ' ')
    .toLowerCase();
}

function normText(v) {
  return String(v == null ? '' : v).trim().replace(/\s+/g, ' ');
}

function fkey(resident, date, topic, text) {
  return [normName(resident), date, normName(topic), normText(text)].join('\u0001');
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

    // stable canonical pick: prefer has group_id, then name with 'ё', then lower id
    const studentByNorm = new Map();
    const byNorm = new Map();
    for (const s of students) {
      const k = normName(s.name);
      if (!k) continue;
      const arr = byNorm.get(k) || [];
      arr.push(s);
      byNorm.set(k, arr);
    }
    for (const [k, arr] of byNorm) {
      arr.sort((a, b) => {
        const ag = a.group_id != null ? 0 : 1;
        const bg = b.group_id != null ? 0 : 1;
        if (ag !== bg) return ag - bg;
        const ae = String(a.name).includes('ё') ? 0 : 1;
        const be = String(b.name).includes('ё') ? 0 : 1;
        if (ae !== be) return ae - be;
        return a.id - b.id;
      });
      studentByNorm.set(k, arr[0]);
    }

    function canonResident(srcName) {
      const k = normName(srcName);
      const st = studentByNorm.get(k);
      return st ? st.name : String(srcName || '').trim().replace(/\s+/g, ' ');
    }
    const residentName = new Map();
    const residentAdded = new Map();
    for (const r of residents) {
      const canon = canonResident(r.name);
      residentName.set(r.id, canon);
      const k = normName(r.name);
      if (k && !residentAdded.has(canon)) residentAdded.set(canon, r.added_date);
    }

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
    const studentByName = new Map();
    for (const s of students) {
      studentByName.set(s.name, s);
      const k = normName(s.name);
      const canon = studentByNorm.get(k);
      if (canon) studentByName.set(canon.name, canon);
    }
    const groupBranchById = new Map(groups.map((g) => [g.id, g.branch_id]));

    const fbPlan = [];
    const fbStats = { total: feedbackRows.length, orphan: 0, noStudent: 0, skippedDeleted: 0, dup: 0, exact: 0, student: 0, branch: 0, lowest: 0, created: 0, fallback: 0, remap: 0 };
    for (const row of feedbackRows) {
      const srcResident = residentName.get(row.resident_id);
      if (!srcResident) { fbStats.orphan++; continue; }
      if (!studentByNorm.has(normName(srcResident))) { fbStats.noStudent++; continue; }
      const resident = canonResident(srcResident);
      if (resident !== srcResident) fbStats.remap++;
      if (row.is_deleted && args.skipDeleted) { fbStats.skippedDeleted++; continue; }
      const date = dayOf(row.date);
      if (!date) { fbStats.orphan++; continue; }
      const time = normTime(row.group_name);
      const dow = dowOf(date);
      const topic = row.topic == null ? null : String(row.topic).trim();
      const text = row.feedback_text == null ? '' : String(row.feedback_text);
      const fbKey = fkey(resident, date, topic, text);
      const ai = args.noAi ? null : (aiByFb.get(row.id) || null);

      if (!args.noDedupe && existingFb.has(fbKey)) { fbStats.dup++; continue; }

      let group = null;
      let how = 'nogroup';
      const cands = time ? (groupIdx.get(dow + '|' + time) || []) : [];
      if (cands.length === 1) { group = cands[0]; how = 'exact'; }
      else if (cands.length > 1) {
        const st = studentByName.get(resident);
        if (st && st.group_id != null && cands.some((x) => x.id === st.group_id)) { group = cands.find((x) => x.id === st.group_id); how = 'student'; }
        else if (branchId && cands.some((x) => x.branch_id === branchId)) { group = cands.find((x) => x.branch_id === branchId); how = 'branch'; }
        else { group = cands.slice().sort((a, b) => a.id - b.id)[0]; how = 'lowest'; }
      }
      fbStats[how] = (fbStats[how] || 0) + 1;
      fbPlan.push({ resident, date, topic, text, deleted: !!row.is_deleted, group, ai });
      existingFb.add(fbKey);
    }


    const notePlan = [];
    const noteStats = { total: noteRows.length, orphan: 0, noStudent: 0, skippedDeleted: 0, dup: 0, insert: 0, remap: 0 };
    for (const row of noteRows) {
      const srcResident = residentName.get(row.resident_id);
      if (!srcResident) { noteStats.orphan++; continue; }
      if (!studentByNorm.has(normName(srcResident))) { noteStats.noStudent++; continue; }
      const resident = canonResident(srcResident);
      if (resident !== srcResident) noteStats.remap++;
      if (row.is_deleted && args.skipDeleted) { noteStats.skippedDeleted++; continue; }
      const date = dayOf(row.note_date);
      if (!date) { noteStats.orphan++; continue; }
      const topic = row.topic == null ? null : String(row.topic).trim();
      const message = row.note_text == null ? '' : String(row.note_text);
      const noteKey = fkey(resident, date, topic, message);
      if (!args.noDedupe && existingNotes.has(noteKey)) { noteStats.dup++; continue; }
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
      existingNotes.add(noteKey);
    }
    noteStats.insert = notePlan.length;

    let studentNames;
    if (args.students === 'none') studentNames = [];
    else if (args.students === 'all') studentNames = [...new Set(residents.map((r) => canonResident(r.name)))];
    else {
      const s = new Set();
      for (const f of fbPlan) s.add(f.resident);
      for (const n of notePlan) s.add(n.resident);
      studentNames = [...s];
    }
    const studentsToCreate = studentNames.filter((n) => !studentByNorm.has(normName(n)));

    console.log('=== Источник ===');
    console.log('резидентов:', residents.length, '| отзывов:', feedbackRows.length, '| коротких сообщений:', noteRows.length, '| ai_feedback(linked):', aiByFb.size);
    console.log('=== Цель ===');
    console.log('групп:', groups.length, '| учеников:', students.length, '| филиалов:', branches.length);
    console.log('author_id:', authorId, '| branch для новых групп:', branchId, '| режим:', dryRun ? 'DRY-RUN' : 'APPLY');
    console.log('=== Отзывы ===');
    console.log('новых к импорту:', fbPlan.length, '| пропущено (уже есть в БД):', fbStats.dup, '| без резидента:', fbStats.orphan, '| нет ученика:', fbStats.noStudent, '| имена нормализованы к БД:', fbStats.remap, args.skipDeleted ? ('| удалённых пропущено: ' + fbStats.skippedDeleted) : '');
    console.log('группа: точно:', fbStats.exact, '| по ученику:', fbStats.student, '| по филиалу:', fbStats.branch, '| по min id:', fbStats.lowest, '| без совпадения группы:', fbStats.nogroup || 0, '(группы не создаются)');
    console.log('=== Короткие сообщения ===');
    console.log('новых к импорту:', notePlan.length, '| пропущено (уже есть в БД):', noteStats.dup, '| без резидента:', noteStats.orphan, '| нет ученика:', noteStats.noStudent, '| имена нормализованы к БД:', noteStats.remap, args.skipDeleted ? ('| удалённых пропущено: ' + noteStats.skippedDeleted) : '');
    console.log('=== Ученики ===');
    console.log('к созданию:', studentsToCreate.length, '(режим:', args.students + ')');
    console.log('=== Группы ===');
    console.log('новые группы не создаются; отзывы без совпадения по дню+времени импортируются без group_id');
    if (studentsToCreate.length) console.log('ученики (первые 30):', studentsToCreate.slice(0, 30).join(', '));

    if (dryRun) {
      console.log('\nDRY-RUN: изменения не записаны. Добавьте --apply чтобы применить.');
      return;
    }

    await client.query('BEGIN');

    for (const name of studentsToCreate) {
      const added = isoOf(residentAdded.get(name));
      await client.query(
        'INSERT INTO students (name, created_at, status) VALUES ($1, COALESCE($2::timestamptz, now()), $3) ON CONFLICT (name) DO NOTHING',
        [name, added, 'active']
      );
    }

    const oldToNewNote = new Map();
    let noteInserted = 0;
    for (const n of notePlan) {
      const r = await client.query(
        'INSERT INTO short_messages (resident, lesson_date, topic, message, used, used_at, author_id, deleted_at, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamptz, now()),COALESCE($9::timestamptz, now())) RETURNING id',
        [n.resident, n.date, n.topic, n.message, n.used, n.usedAt, authorId, n.deletedAt, n.createdAt]
      );
      oldToNewNote.set(n.oldId, r.rows[0].id);
      noteInserted++;
    }

    let fbInserted = 0;
    for (const f of fbPlan) {
      const ai = f.ai;
      const aiStatus = ai ? 'done' : 'none';
      const aiPrompt = ai ? (ai.prompt || null) : null;
      const aiModel = ai ? (ai.used_model || null) : null;
      const aiDuration = ai && ai.response_time_sec != null ? Math.round(ai.response_time_sec * 1000) : null;
      const aiCheckedAt = ai ? isoOf(ai.finished_at || ai.confirmed_at) : null;
      const sentAt = args.noSent ? null : (f.date ? (f.date + 'T' + SENT_HOUR + 'Z') : null);
      const deletedAt = f.deleted ? sentAt : null;
      let linkIds = [];
      if (ai && !args.noLinks) {
        linkIds = parseJsonArray(ai.short_note_ids).map((id) => oldToNewNote.get(id)).filter((id) => id != null);
      }

      const gid = f.group && f.group.id != null ? f.group.id : null;
      const branch = gid != null ? (groupBranchById.get(gid) || null) : null;
      await client.query(
        'INSERT INTO feedbacks (feedback_date, group_id, resident, topic, text, short_message_ids, ai_status, ai_prompt, ai_model, ai_duration_ms, ai_checked_at, author_id, branch_id, sent_at, created_at, updated_at, deleted_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($14::timestamptz, now()),COALESCE($14::timestamptz, now()),$15)',
        [f.date, gid, f.resident, f.topic, f.text, linkIds, aiStatus, aiPrompt, aiModel, aiDuration, aiCheckedAt, authorId, branch, sentAt, deletedAt]
      );
      fbInserted++;
    }
    await client.query('COMMIT');
    console.log('\nГОТОВО: отзывов вставлено ' + fbInserted + ', коротких сообщений вставлено ' + noteInserted + ', учеников создано до ' + studentsToCreate.length + '.');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch {}
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error('ОШИБКА:', e.message); process.exit(1); });
