function unescapeCell(cell) {
  let out = '';
  for (let i = 0; i < cell.length; i++) {
    const ch = cell[i];
    if (ch === '\\' && i + 1 < cell.length) {
      const next = cell[++i];
      const map = { t: '\t', n: '\n', r: '\r', 0: '\0', b: '\b', Z: '\x1a', '\\': '\\' };
      out += map[next] !== undefined ? map[next] : next;
    } else out += ch;
  }
  return out;
}

function parseTsv(text) {
  const value = String(text || '');
  if (!value) return [];
  const lines = value.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => (line === '' ? [''] : line.split('\t')).map(unescapeCell));
}

function hasMultipleStatements(sql) {
  let quote = '';
  let lineComment = false;
  let blockComment = false;
  let ended = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (lineComment) {
      if (ch === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (ch === '*' && next === '/') {
        blockComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (ch === '\\' && quote !== '`') {
        i++;
      } else if (ch === quote) {
        if (next === quote) i++;
        else quote = '';
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      if (ended) return true;
      quote = ch;
      continue;
    }
    if (ch === '#' || (ch === '-' && next === '-' && /\s/.test(sql[i + 2] || ''))) {
      lineComment = true;
      if (ch === '-') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      blockComment = true;
      i++;
      continue;
    }
    if (ch === ';') {
      if (ended) return true;
      ended = true;
      continue;
    }
    if (ended && !/\s/.test(ch)) return true;
  }
  return false;
}

module.exports = { parseTsv, hasMultipleStatements };
