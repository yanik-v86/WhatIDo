'use strict';

const { ensureUserTables, ensureFirstAdmin } = require('./users');
const { ensureApiKeysTable } = require('./api-keys');
const { ensureUserNotesTable } = require('./notes');
const { ensureBookmarksTable } = require('./bookmarks');
const { ensureSoftwareTable } = require('./software');
const { ensureAchievementsTables } = require('./achievements');
const { ensureSidebarItemsTable } = require('./sidebar');
const { ensureDocsTables } = require('./docs');
const { ensureBackupTicketsTable } = require('./backup-tickets');
const { ensureDigestTable } = require('./digest');
const { ensureCalendarEventsTable } = require('./calendar');
const { ensureFarewellTable } = require('./farewell');
const { ensureQuizTables } = require('./quizzes');
const { ensureQuizAiJobsTable } = require('./quiz-ai-jobs');

async function ensureUsersAndFirstAdmin(pool, { username, password } = {}) {
  await ensureUserTables(pool);
  await ensureApiKeysTable(pool);
  await ensureUserNotesTable(pool);
  await ensureBookmarksTable(pool);
  await ensureSoftwareTable(pool);
  await ensureAchievementsTables(pool);
  await ensureSidebarItemsTable(pool);
  await ensureDocsTables(pool);
  await ensureBackupTicketsTable(pool);
  await ensureDigestTable(pool);
  await ensureCalendarEventsTable(pool);
  await ensureFarewellTable(pool);
  await ensureQuizTables(pool);
  await ensureQuizAiJobsTable(pool);
  await ensureFirstAdmin(pool, { username, password });
}

module.exports = { ensureUsersAndFirstAdmin };
