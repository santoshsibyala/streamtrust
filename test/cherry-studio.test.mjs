import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExternal } from '../src/index.js';
import { controls, evaluate, scenarios, select } from '../examples/cherry-studio/checks.mjs';

const expected = 'synthetic private reply';
const warning = 'This turn was interrupted when the app restarted.';
const pending = { id: 'private-id', topic_id: 'private-topic', same: true, status: 'pending', text: '' };
const paused = { ...pending, status: 'paused', text: expected };
const interrupted = { ...pending, status: 'error', interrupted: true };
function sample(kind) {
  const crash = kind === 'kill';
  return {
    expected, before: pending, stopped: paused, closed: crash ? pending : paused,
    after: crash ? interrupted : paused, requests: 1, screen: crash ? warning : expected, away: true,
  };
}

test('Cherry Studio controls select exactly one scenario and reject unknown faults', () => {
  assert.deepEqual(select(''), Object.values(scenarios));
  for (const [fault, [kind]] of Object.entries(controls)) assert.deepEqual(select(fault), [scenarios[kind]]);
  for (const bad of ['typo', 'constructor', '__proto__']) assert.throws(() => select(bad), /Unknown/);
});

for (const kind of Object.keys(scenarios)) {
  test(scenarios[kind] + ' requires matching observations and returns only summary evidence', () => {
    const run = changes => evaluate(kind, { ...sample(kind), ...changes });
    const result = run({});
    assert.equal(classifyExternal(result), 'PASS');
    assert.doesNotMatch(JSON.stringify(result), /private|synthetic|This turn/);
    for (const changes of [
      { before: paused }, { requests: 2 }, { after: null },
      { after: { ...sample(kind).after, id: 'other' } },
      { after: { ...sample(kind).after, topic_id: 'other' } },
      { screen: '' },
    ]) assert.equal(classifyExternal(run(changes)), 'FAIL');
    if (kind === 'swap') assert.equal(classifyExternal(run({ away: false })), 'FAIL');
    if (kind === 'stop' || kind === 'swap')
      assert.equal(classifyExternal(run({ stopped: pending })), 'FAIL');
    if (kind !== 'swap') assert.equal(classifyExternal(run({ closed: null })), 'FAIL');
    if (kind === 'kill') {
      assert.equal(classifyExternal(run({ screen: warning + expected })), 'FAIL');
      assert.equal(classifyExternal(run({ after: { ...interrupted, interrupted: false } })), 'FAIL');
    } else {
      assert.equal(classifyExternal(run({ screen: expected + ' late' })), 'FAIL');
      assert.equal(classifyExternal(run({ after: { ...paused, text: 'different' } })), 'FAIL');
    }
  });
}
