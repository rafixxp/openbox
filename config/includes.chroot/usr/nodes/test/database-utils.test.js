const assert = require('node:assert/strict');
const test = require('node:test');
const { parseTsv, hasMultipleStatements } = require('../src/sql-utils');

test('parseTsv returns no rows for an empty mysql result', () => {
  assert.deepEqual(parseTsv(''), []);
});

test('parseTsv decodes tabular mysql escapes', () => {
  assert.deepEqual(parseTsv('name\tvalue\nalpha\\tbeta\tline\\nnext\n'), [
    ['name', 'value'],
    ['alpha\tbeta', 'line\nnext'],
  ]);
});

test('SQL statement validation allows quoted semicolons and trailing comments', () => {
  assert.equal(hasMultipleStatements("SELECT 'one; two'; -- trailing comment"), false);
  assert.equal(hasMultipleStatements('SELECT `value;name` FROM `items`;'), false);
});

test('SQL statement validation rejects a second statement', () => {
  assert.equal(hasMultipleStatements('SELECT 1; DELETE FROM items'), true);
  assert.equal(hasMultipleStatements('SELECT 1; /* comment */ SELECT 2'), true);
});
