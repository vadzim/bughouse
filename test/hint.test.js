import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';

test('moving out of turn is a rule rejection string, not an exception', () => {
  const g = new Game(); g.seats = { 'A-w': { id: 'a' }, 'A-b': { id: 'b' } };
  assert.equal(g.move('b', { board: 0, from: 52, to: 36, promo: null }), 'not your turn');
});
