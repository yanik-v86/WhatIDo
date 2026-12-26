'use strict';

const { purgeEntries } = require('./entries');
const { purgeGroups } = require('./groups');
const { purgeChatThreads } = require('./chat');
const { purgeShortMessages } = require('./shorts');
const { purgeNotes } = require('./notes');
const { purgeFeedbacks } = require('./feedbacks');
const { purgeFarewellMessages } = require('./farewell');
const { purgeCalendarEvents } = require('./calendar');
const { purgeQuizzes } = require('./quizzes');
const { purgeBrokenImages } = require('./broken-images');
const { purgeStudents } = require('./students');

function createPurgeService(deps) {
  async function purgeScheduledDeletions() {
    const {
      pool,
      safeUnlink,
      removeEntryFiles,
      invalidateLessonReports,
      publishChat,
      invalidateEntries,
      invalidateGroups,
      invalidateStats,
      invalidateShorts,
      invalidateFeedbacks,
      invalidateStudents,
      invalidateAll,
    } = deps;

    const entries = await purgeEntries(pool, { removeEntryFiles });
    const groups = await purgeGroups(pool, { safeUnlink, invalidateLessonReports });
    const chatThreads = await purgeChatThreads(pool, { safeUnlink, publishChat });
    const shortMessages = await purgeShortMessages(pool);
    await purgeNotes(pool);
    const feedbacks = await purgeFeedbacks(pool);
    const farewellMessages = await purgeFarewellMessages(pool);
    const calendarEvents = await purgeCalendarEvents(pool);
    const quizPurge = await purgeQuizzes(pool);
    quizPurge.paths.forEach(p => safeUnlink(p));
    const brokenImages = await purgeBrokenImages(pool);
    const students = await purgeStudents(pool, { safeUnlink });

    if (entries || groups || chatThreads || shortMessages || feedbacks || students || brokenImages) {
      invalidateEntries();
      invalidateGroups();
      invalidateStats();
    }
    if (shortMessages) invalidateShorts();
    if (feedbacks) invalidateFeedbacks();
    if (students) invalidateStudents();
    if (brokenImages) invalidateAll();

    return {
      entries,
      groups,
      chat_threads: chatThreads,
      short_messages: shortMessages,
      feedbacks,
      farewell_messages: farewellMessages,
      students,
      broken_images: brokenImages,
      calendar_events: calendarEvents,
      quizzes: quizPurge.count,
    };
  }

  return { purgeScheduledDeletions };
}

module.exports = { createPurgeService };
