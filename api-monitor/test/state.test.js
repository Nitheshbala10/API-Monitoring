const test = require('node:test');
const assert = require('node:assert');
const { nextState } = require('../src/state');

test('goes down only after the threshold', () => {
  assert.equal(nextState({ status: 'up', fails: 1 }, false, 3).event, null);
  assert.equal(nextState({ status: 'up', fails: 2 }, false, 3).event, 'down');
});
test('does not repeat the alert while down', () => {
  assert.equal(nextState({ status: 'down', fails: 3 }, false, 3).event, null);
});
test('reports recovery once', () => {
  assert.equal(nextState({ status: 'down', fails: 5 }, true, 3).event, 'recovered');
  assert.equal(nextState({ status: 'up', fails: 0 }, true, 3).event, null);
});
