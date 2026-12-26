async function groupOwnedBy(pool, userId, groupId) {
  const { rows } = await pool.query(
    'SELECT 1 FROM groups WHERE id = $1 AND tutor_id = $2',
    [groupId, userId]
  );
  return rows.length > 0;
}

async function hardDeleteGroup(pool, groupId, { safeUnlink, invalidateLessonReports }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const g = await client.query('SELECT id FROM groups WHERE id = $1', [groupId]);
    if (!g.rowCount) { await client.query('ROLLBACK'); return null; }
    const gres = await client.query(`SELECT photo_path AS p FROM group_photos WHERE group_id = $1
      UNION ALL
      SELECT photo_original_path AS p FROM group_photos WHERE group_id = $1 AND photo_original_path IS NOT NULL`, [groupId]);
    const eres = await client.query(
      `SELECT photo_path AS p FROM entries WHERE group_id = $1
       UNION ALL
       SELECT pf.path AS p FROM project_files pf JOIN entries e ON e.id = pf.entry_id WHERE e.group_id = $1
       UNION ALL
       SELECT ep.photo_path AS p FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE e.group_id = $1`,
      [groupId]
    );
    const lres = await client.query(
      `SELECT a.path AS p FROM lesson_report_attachments a
         JOIN lesson_reports lr ON lr.id = a.lesson_report_id
        WHERE lr.group_id = $1 AND a.path IS NOT NULL`,
      [groupId]
    );
    const files = eres.rows.concat(gres.rows, lres.rows);
    await client.query(
      `DELETE FROM photo_faces WHERE source_type = 'group' AND source_id IN (SELECT id FROM group_photos WHERE group_id = $1)`,
      [groupId]
    );
    await client.query(
      `DELETE FROM photo_faces WHERE source_type = 'entry' AND source_id IN (SELECT ep.id FROM entry_photos ep JOIN entries e ON e.id = ep.entry_id WHERE e.group_id = $1)`,
      [groupId]
    );
    await client.query('DELETE FROM group_photos WHERE group_id = $1', [groupId]);
    await client.query('DELETE FROM lesson_reports WHERE group_id = $1', [groupId]);
    await client.query('DELETE FROM entries WHERE group_id = $1', [groupId]);
    await client.query('UPDATE students SET group_id = NULL WHERE group_id = $1', [groupId]);
    await client.query('DELETE FROM share_links WHERE group_id = $1', [groupId]);
    const d = await client.query('DELETE FROM groups WHERE id = $1', [groupId]);
    await client.query('COMMIT');
    files.forEach(r => safeUnlink(r.p));
    invalidateLessonReports();
    return { entries: eres.rowCount, photos: gres.rowCount };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function purgeGroups(pool, deps) {
  const { rows } = await pool.query('SELECT id FROM groups WHERE purge_at IS NOT NULL AND purge_at <= now()');
  let count = 0;
  for (const g of rows) {
    if (await hardDeleteGroup(pool, g.id, deps)) count++;
  }
  return count;
}

module.exports = { groupOwnedBy, hardDeleteGroup, purgeGroups };
