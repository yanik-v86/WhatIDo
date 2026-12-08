(function () {
  const MAX_HIGHLIGHT_LENGTH = 300000;

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  function esc(s) {
    return String(s).replace(/[&<>]/g, c => ESCAPES[c]);
  }

  function kwSource(words) {
    return '\\b(?:' + words.join('|') + ')\\b';
  }

  const JS_KEYWORDS = [
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do',
    'switch', 'case', 'default', 'break', 'continue', 'new', 'class', 'extends', 'super',
    'this', 'try', 'catch', 'finally', 'throw', 'typeof', 'instanceof', 'in', 'of',
    'delete', 'void', 'yield', 'async', 'await', 'import', 'export', 'from', 'static',
    'get', 'set',
  ];

  const PY_KEYWORDS = [
    'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break', 'continue',
    'pass', 'try', 'except', 'finally', 'raise', 'with', 'as', 'import', 'from', 'lambda',
    'global', 'nonlocal', 'yield', 'assert', 'del', 'in', 'is', 'not', 'and', 'or',
    'async', 'await', 'self', 'print',
  ];

  const CS_KEYWORDS = [
    'using', 'namespace', 'class', 'struct', 'interface', 'enum', 'record', 'public',
    'private', 'protected', 'internal', 'static', 'readonly', 'const', 'void', 'int',
    'uint', 'string', 'bool', 'double', 'float', 'decimal', 'char', 'byte', 'long',
    'short', 'object', 'var', 'new', 'return', 'if', 'else', 'for', 'foreach', 'while',
    'do', 'switch', 'case', 'default', 'break', 'continue', 'try', 'catch', 'finally',
    'throw', 'this', 'base', 'override', 'virtual', 'abstract', 'sealed', 'async', 'await',
    'get', 'set', 'value', 'out', 'ref', 'params', 'in', 'is', 'as', 'typeof', 'nameof',
    'where', 'partial', 'init', 'required', 'global',
  ];

  const LANG_RULES = {
    js: [
      { cls: 'com', re: /\/\/[^\n]*/ },
      { cls: 'com', re: /\/\*[\s\S]*?\*\// },
      { cls: 'str', re: /"(?:\\.|[^"\\\n])*"/ },
      { cls: 'str', re: /'(?:\\.|[^'\\\n])*'/ },
      { cls: 'str', re: /`(?:\\.|[^`\\])*`/ },
      { cls: 'num', re: /\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/ },
      { cls: 'lit', re: /\b(?:true|false|null|undefined|NaN|Infinity)\b/ },
      { cls: 'kw', re: new RegExp(kwSource(JS_KEYWORDS)) },
    ],
    py: [
      { cls: 'str', re: /"""[\s\S]*?"""|'''[\s\S]*?'''/ },
      { cls: 'com', re: /#[^\n]*/ },
      { cls: 'str', re: /"(?:\\.|[^"\\\n])*"/ },
      { cls: 'str', re: /'(?:\\.|[^'\\\n])*'/ },
      { cls: 'num', re: /\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/ },
      { cls: 'lit', re: /\b(?:True|False|None)\b/ },
      { cls: 'kw', re: new RegExp(kwSource(PY_KEYWORDS)) },
    ],
    cs: [
      { cls: 'com', re: /\/\/[^\n]*/ },
      { cls: 'com', re: /\/\*[\s\S]*?\*\// },
      { cls: 'str', re: /@"(?:[^"]|"")*"/ },
      { cls: 'str', re: /"(?:\\.|[^"\\\n])*"/ },
      { cls: 'str', re: /'(?:\\.|[^'\\\n])*'/ },
      { cls: 'num', re: /\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[fFdDmMuUlL]*\b/ },
      { cls: 'lit', re: /\b(?:true|false|null)\b/ },
      { cls: 'kw', re: new RegExp(kwSource(CS_KEYWORDS)) },
    ],
    css: [
      { cls: 'com', re: /\/\*[\s\S]*?\*\// },
      { cls: 'str', re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/ },
      { cls: 'at', re: /@[a-zA-Z-]+/ },
      { cls: 'num', re: /#[0-9a-fA-F]{3,8}\b/ },
      { cls: 'num', re: /(?:\b\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|ex|ch|vh|vw|vmin|vmax|%|s|ms|deg|rad|turn|fr|pt|cm|mm|in|dpi|dppx)?\b/ },
      { cls: 'kw', re: /!important\b/ },
      { cls: 'prop', re: /[a-zA-Z-]+(?=\s*:)/ },
    ],
    md: [
      { cls: 'str', re: /```[\s\S]*?```/ },
      { cls: 'str', re: /`[^`\n]+`/ },
      { cls: 'kw', re: /^#{1,6}[ \t].*$/ },
      { cls: 'com', re: /^[ \t]*>[^\n]*$/ },
      { cls: 'lit', re: /\*\*[^*\n]+\*\*/ },
      { cls: 'prop', re: /\[[^\]\n]*\]\([^)\n]*\)/ },
      { cls: 'num', re: /^[ \t]*(?:[-*+]|\d+\.)[ \t]/ },
    ],
  };

  const EXT_LANG = {
    js: 'js',
    py: 'py',
    cs: 'cs',
    css: 'css',
    md: 'md',
  };

  function langForName(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? (EXT_LANG[m[1]] || '') : '';
  }

  function highlight(code, lang) {
    const text = String(code == null ? '' : code);
    const rules = LANG_RULES[lang];
    if (!rules || !text || text.length > MAX_HIGHLIGHT_LENGTH) return esc(text);
    const combined = new RegExp(rules.map(r => '(' + r.re.source + ')').join('|'), 'gm');
    let out = '';
    let last = 0;
    let m;
    while ((m = combined.exec(text)) !== null) {
      if (!m[0]) { combined.lastIndex++; continue; }
      out += esc(text.slice(last, m.index));
      let group = -1;
      for (let i = 1; i < m.length; i++) {
        if (m[i] !== undefined) { group = i - 1; break; }
      }
      if (group < 0) out += esc(m[0]);
      else out += `<span class="ch-${rules[group].cls}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    out += esc(text.slice(last));
    return out;
  }

  window.WhatIDoCodeHighlight = { highlight, langForName };
})();
