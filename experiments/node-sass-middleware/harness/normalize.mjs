// FE-15 normalization, fixed before any repair run. Standard library only.
// Accepts flat CSS: rules with declarations and comments, no nested blocks, no at-rules.
// Removes formatting whitespace only. Selector text and order, property names, values, declaration order,
// !important, comment text and comment position are kept exactly. Anything it does not understand throws.

export function normalizeCss(css) {
  const items = []; // top-level: {rule: selector, body: [...]} | {comment}
  let i = 0;
  let depth = 0;
  let segs = []; // [{text, protected}]
  let current = null;

  const collapse = (s) => s.replace(/\s+/g, ' ');
  const takeText = () => {
    // Collapse whitespace in unprotected parts only, then trim the whole.
    const joined = segs.map((s) => (s.protected ? s.text : collapse(s.text))).join('');
    segs = [];
    return joined.trim();
  };
  const pushDecl = (text) => {
    if (text === '') return;
    const colon = findColon(text);
    if (colon === -1) throw new Error(`declaration without colon: ${text.slice(0, 60)}`);
    current.body.push({ decl: `${text.slice(0, colon).trim()}:${text.slice(colon + 1).trim()}` });
  };

  while (i < css.length) {
    const c = css[i];
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) throw new Error('unterminated comment');
      const pending = takeText();
      if (depth === 1) pushDecl(pending);
      else if (pending !== '') segs = [{ text: pending, protected: true }];
      const comment = { comment: collapse(css.slice(i + 2, end)).trim() };
      if (depth === 1) current.body.push(comment);
      else items.push(comment);
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === '\\' ? 2 : 1;
      if (j >= css.length) throw new Error('unterminated string');
      segs.push({ text: css.slice(i, j + 1), protected: true });
      i = j + 1;
      continue;
    }
    if (c === '{') {
      if (depth !== 0) throw new Error('nested block');
      const selector = takeText();
      if (selector === '' || selector.startsWith('@')) throw new Error(`unsupported rule: ${selector.slice(0, 40)}`);
      current = { rule: selector, body: [] };
      depth = 1;
      i += 1;
      continue;
    }
    if (c === ';') {
      if (depth !== 1) throw new Error('semicolon outside a block (at-rule?)');
      pushDecl(takeText());
      i += 1;
      continue;
    }
    if (c === '}') {
      if (depth !== 1) throw new Error('unbalanced }');
      pushDecl(takeText());
      items.push(current);
      current = null;
      depth = 0;
      i += 1;
      continue;
    }
    segs.push({ text: c, protected: false });
    i += 1;
  }
  if (depth !== 0) throw new Error('unbalanced {');
  if (takeText() !== '') throw new Error('trailing text outside rules');

  return items
    .map((it) =>
      'comment' in it
        ? `/*${it.comment}*/`
        : `${it.rule}{${it.body.map((b) => ('comment' in b ? `/*${b.comment}*/` : `${b.decl};`)).join('').replace(/;$/, '')}}`,
    )
    .join('');
}

function findColon(text) {
  let q = null;
  for (let k = 0; k < text.length; k += 1) {
    const ch = text[k];
    if (q !== null) {
      if (ch === '\\') k += 1;
      else if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === ':') return k;
  }
  return -1;
}
