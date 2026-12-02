'use strict';

const { extractJson, normalizeDraft, quizAiUserPrompt, quizAiMaxTokens } = require('./lib/quiz-ai');

let failed = 0;
function ok(label, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra !== undefined && !cond ? ' -> ' + JSON.stringify(extra) : ''}`);
  if (!cond) failed++;
}

function status(fn) {
  try {
    fn();
    return 0;
  } catch (e) {
    return e && e.status ? e.status : -1;
  }
}

const fenced = extractJson('```json\n{"title":"T","questions":[{"text":"Q","kind":"single","options":[{"text":"A","is_correct":true},{"text":"B"}]}]}\n```');
ok('extractJson: снимает markdown-обёртку', fenced.title === 'T' && fenced.questions.length === 1);

const chatty = extractJson('Вот тест: {"questions":[]} — готово');
ok('extractJson: вырезает JSON из текста', Array.isArray(chatty.questions));

const arrayDraft = normalizeDraft([{ text: 'Q1', kind: 'single', options: ['1) A', 'B'] }], { kind: 'test', count: 5, fallbackTitle: 'Черновик' });
ok('normalizeDraft: голый массив вопросов', arrayDraft.questions.length === 1 && arrayDraft.title === 'Черновик');
ok('normalizeDraft: строковые варианты превращаются в объекты', arrayDraft.questions[0].options[0].text === 'A');
ok('normalizeDraft: снимает нумерацию из текста', arrayDraft.questions[0].text === 'Q1');

const single = normalizeDraft({
  title: 'Фотошоп',
  questions: [{ text: 'Что такое слой?', kind: 'single_choice', options: ['Слой', 'Маска', 'Фильтр'] }],
}, { kind: 'test', count: 10, fallbackTitle: 'X' });
ok('normalizeDraft: алиас типа вопроса', single.questions[0].kind === 'single');
ok('normalizeDraft: один верный вариант назначается сам',
  single.questions[0].options.filter(o => o.is_correct).length === 1);

const multi = normalizeDraft({
  questions: [{ text: 'Выберите форматы', kind: 'multiple', options: [{ text: 'PSD' }, { text: 'PNG' }, { text: 'DOC' }] }],
}, { kind: 'test', count: 10, fallbackTitle: 'X' });
ok('normalizeDraft: multiple получает минимум один верный',
  multi.questions[0].options.filter(o => o.is_correct).length >= 1);

const survey = normalizeDraft({
  questions: [{ text: 'Как вам занятие?', kind: 'single', options: [{ text: 'Хорошо', is_correct: true }, { text: 'Плохо', is_correct: true }] }],
}, { kind: 'survey', count: 10, fallbackTitle: 'X' });
ok('normalizeDraft: у опроса нет правильных ответов',
  survey.questions[0].options.every(o => o.is_correct === false));

const free = normalizeDraft({
  questions: [{ text: 'Назовите формат', kind: 'line', accepted_answers: ['PSD', 'psd', ' TIFF '] }],
}, { kind: 'test', count: 10, fallbackTitle: 'X' });
ok('normalizeDraft: свободный ответ получает accepted_answers', free.questions[0].accepted_answers.length === 2, free.questions[0]);

const noisy = normalizeDraft({
  questions: [
    { kind: 'single', options: ['A', 'B'] },
    { text: 'Пропуск', kind: 'single', options: ['A'] },
    { text: 'Один вариант', kind: 'single', options: ['A', 'A'] },
    { text: 'Нормальный', kind: 'single', options: ['A', 'B'] },
  ],
}, { kind: 'test', count: 10, fallbackTitle: 'X' });
ok('normalizeDraft: битые вопросы отбрасываются', noisy.questions.length === 1 && noisy.questions[0].text === 'Нормальный', noisy.questions);

const capped = normalizeDraft({
  questions: Array.from({ length: 50 }, (_, i) => ({ text: 'Q' + i, kind: 'single', options: ['A', 'B'] })),
}, { kind: 'test', count: 3, fallbackTitle: 'X' });
ok('normalizeDraft: соблюдает запрошенное число вопросов', capped.questions.length === 3);

const nested = normalizeDraft({
  quiz: { title: 'Вложенный', questions: [{ text: 'Q', kind: 'single', options: [{ text: 'A', is_correct: 'true' }, { text: 'B' }] }] },
}, { kind: 'test', count: 5, fallbackTitle: 'X' });
ok('normalizeDraft: разворачивает объект quiz', nested.title === 'Вложенный' && nested.questions.length === 1, nested);
ok('normalizeDraft: строка "true" считается верным ответом', nested.questions[0].options[0].is_correct === true);

const truncated = '{"title":"Обрезанный","questions":[' +
  '{"text":"Q1","kind":"single","options":[{"text":"A","is_correct":true},{"text":"B"}]},' +
  '{"text":"Q2","kind":"single","options":[{"text":"A","is_correct":true},{"text":"B"}]},' +
  '{"text":"Q3","kind":"sin';
const salvaged = extractJson(truncated);
ok('extractJson: спасает полные вопросы из обрезанного ответа',
  salvaged.title === 'Обрезанный' && salvaged.questions.length === 2, salvaged.questions);

ok('normalizeDraft: битый JSON — 502', status(() => extractJson('не json вовсе')) === 502);
ok('normalizeDraft: пустой ответ — 502', status(() => extractJson('')) === 502);
ok('normalizeDraft: нет вопросов — 502',
  status(() => normalizeDraft({ title: 'X', questions: [] }, { kind: 'test', count: 5, fallbackTitle: 'Y' })) === 502);
ok('normalizeDraft: не объект — 502',
  status(() => normalizeDraft('строка', { kind: 'test', count: 5, fallbackTitle: 'Y' })) === 502);

ok('quizAiUserPrompt: тест просит правильные ответы',
  quizAiUserPrompt({ prompt: 'Тема', kind: 'test', count: 5, difficulty: 'hard' }).includes('правильные ответы'));
ok('quizAiUserPrompt: опрос не просит is_correct',
  quizAiUserPrompt({ prompt: 'Тема', kind: 'survey', count: 5, difficulty: 'easy' }).includes('не указывай is_correct'));
ok('quizAiMaxTokens: растёт с числом вопросов', quizAiMaxTokens(20) > quizAiMaxTokens(5));

if (failed) {
  console.error(`\n${failed} проверок не прошло`);
  process.exit(1);
}
console.log('\nВсе проверки ИИ-генерации тестов прошли');
