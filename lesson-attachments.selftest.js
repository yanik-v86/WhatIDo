const {
  attachmentVisible,
  attachmentViewable,
  decodeAttachmentText,
  parseAttachmentUrl,
  normalizeAttachmentName,
  LESSON_ATTACH_NAME_MAX,
} = require('./lib/lesson-attachments');

let failed = 0;
function ok(label, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra !== undefined && !cond ? ' -> ' + JSON.stringify(extra) : ''}`);
  if (!cond) failed++;
}
function throws(label, fn) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  ok(label, threw);
}

const admin = { id: 1, role: 'admin' };
const author = { id: 2, role: 'tutor' };
const other = { id: 3, role: 'tutor' };

ok('публичное вложение видит любой тьютор', attachmentVisible({ author_only: false, author_id: 2 }, other));
ok('личное вложение видит автор', attachmentVisible({ author_only: true, author_id: 2 }, author));
ok('личное вложение скрыто от другого тьютора', !attachmentVisible({ author_only: true, author_id: 2 }, other));
ok('личное вложение видит админ', attachmentVisible({ author_only: true, author_id: 2 }, admin));
ok('без вложения — не видно', !attachmentVisible(null, admin));

ok('http-ссылка принимается', parseAttachmentUrl('http://example.test/a?b=1') === 'http://example.test/a?b=1');
ok('https-ссылка принимается', parseAttachmentUrl('https://example.test/') === 'https://example.test/');
ok('пустая ссылка — null', parseAttachmentUrl('   ') === null);
throws('javascript: отклоняется', () => parseAttachmentUrl('javascript:alert(1)'));
throws('ftp отклоняется', () => parseAttachmentUrl('ftp://example.test/file'));
throws('слишком длинная ссылка отклоняется', () => parseAttachmentUrl('https://example.test/' + 'a'.repeat(1100)));

ok('имя берётся из аргумента', normalizeAttachmentName('  Отчёт  ', 'fallback') === 'Отчёт');
ok('пустое имя — fallback', normalizeAttachmentName('', 'https://example.test/x') === 'https://example.test/x');
ok('имя обрезается по лимиту', normalizeAttachmentName('a'.repeat(400), 'x').length === LESSON_ATTACH_NAME_MAX);

ok('код и текст открываются для просмотра',
  ['.txt', '.md', '.csv', '.css', '.js', '.py', '.cs'].every(ext => attachmentViewable('file' + ext)));
ok('pdf и картинки не открываются для просмотра',
  !attachmentViewable('doc.pdf') && !attachmentViewable('pic.png') && !attachmentViewable('archive.zip'));
ok('расширение проверяется без учёта регистра', attachmentViewable('Program.CS'));

ok('UTF-8 текст декодируется', decodeAttachmentText(Buffer.from('привет', 'utf8')) === 'привет');
ok('BOM снимается', decodeAttachmentText(Buffer.from('\uFEFFconst a = 1;', 'utf8')) === 'const a = 1;');
ok('windows-1251 текст декодируется', decodeAttachmentText(Buffer.from([0xef, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])) === 'привет');
ok('пустой буфер — пустая строка', decodeAttachmentText(Buffer.alloc(0)) === '');

console.log(failed ? `\n${failed} проверок провалено` : '\nLESSON ATTACHMENTS SELFTEST OK');
process.exit(failed ? 1 : 0);
