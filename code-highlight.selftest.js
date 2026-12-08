global.window = {};
require('./public/js/code-highlight.js');
const hl = global.window.WhatIDoCodeHighlight;

let failed = 0;
function ok(label, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra !== undefined && !cond ? ' -> ' + JSON.stringify(extra) : ''}`);
  if (!cond) failed++;
}

ok('js определяется по расширению', hl.langForName('script.js') === 'js');
ok('py определяется по расширению', hl.langForName('main.PY') === 'py');
ok('cs определяется по расширению', hl.langForName('Program.cs') === 'cs');
ok('css определяется по расширению', hl.langForName('style.css') === 'css');
ok('md определяется по расширению', hl.langForName('README.md') === 'md');
ok('txt не подсвечивается', hl.langForName('notes.txt') === '');
ok('неизвестное расширение не подсвечивается', hl.langForName('archive.zip') === '');

const js = hl.highlight('const x = "hi"; // note\nlet n = 42;', 'js');
ok('js: ключевое слово', js.includes('class="ch-kw">const<'));
ok('js: строка', js.includes('class="ch-str">"hi"<'));
ok('js: комментарий', js.includes('class="ch-com">// note<'));
ok('js: число', js.includes('class="ch-num">42<'));

const py = hl.highlight('def f():\n    """doc"""\n    return None  # comment', 'py');
ok('py: ключевое слово', py.includes('class="ch-kw">def<'));
ok('py: тройная строка', py.includes('class="ch-str">"""doc"""<'));
ok('py: литерал', py.includes('class="ch-lit">None<'));
ok('py: комментарий', py.includes('class="ch-com"># comment<'));

const cs = hl.highlight('using System;\nvar s = @"C:\\temp";\npublic class A {}', 'cs');
ok('cs: ключевое слово', cs.includes('class="ch-kw">using<'));
ok('cs: verbatim-строка', cs.includes('class="ch-str">@"C:\\temp"<'));
ok('cs: class', cs.includes('class="ch-kw">class<'));

const css = hl.highlight('@media (max-width: 600px) {\n  color: #fff;\n  margin: 10px;\n}', 'css');
ok('css: at-rule', css.includes('class="ch-at">@media<'));
ok('css: hex-цвет', css.includes('class="ch-num">#fff<'));
ok('css: свойство', css.includes('class="ch-prop">color<'));
ok('css: значение с единицей', css.includes('class="ch-num">10px<'));

const md = hl.highlight('# Заголовок\n**жирный**\n`code`', 'md');
ok('md: заголовок', md.includes('class="ch-kw"># Заголовок<'));
ok('md: жирный', md.includes('class="ch-lit">**жирный**<'));
ok('md: инлайн-код', md.includes('class="ch-str">`code`<'));

const xss = hl.highlight('const s = "<script>alert(1)</script>";', 'js');
ok('html экранируется', !xss.includes('<script>') && xss.includes('&lt;script&gt;'));

const plain = hl.highlight('a < b && c > d', 'txt');
ok('без языка возвращается экранированный текст', plain === 'a &lt; b &amp;&amp; c &gt; d', plain);

const big = 'x'.repeat(300001);
ok('слишком длинный текст не подсвечивается', !hl.highlight(big, 'js').includes('<span'));

console.log(failed ? `\n${failed} проверок провалено` : '\nCODE HIGHLIGHT SELFTEST OK');
process.exit(failed ? 1 : 0);
