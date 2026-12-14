// The words and steps SOMA shows while it answers (static/js/app/thinking.js).
import assert from 'node:assert/strict';
import test from 'node:test';
import { WORDS, elapsed, summary } from '../static/js/app/thinking.js';

test('the playful words include Gepering and have no repeats', () => {
  assert.ok(WORDS.includes('Gepering'));
  assert.equal(new Set(WORDS).size, WORDS.length);
});

test('the finished line counts real lookups only', () => {
  assert.equal(summary(14, 0), 'Worked for 14s');
  assert.equal(summary(14, 1), 'Worked for 14s · 1 lookup');
  assert.equal(summary(75, 2), 'Worked for 1m 15s · 2 lookups');
  assert.equal(elapsed(9), '9s');
});
