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

for (const kind of ['stop', 'quit', 'kill', 'swap']) {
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
    if (kind === 'stop' || kind === 'quit') assert.equal(classifyExternal(run({ closed: null })), 'FAIL');
    if (kind === 'kill') {
      assert.equal(classifyExternal(run({ screen: expected })), 'FAIL');
      assert.equal(classifyExternal(run({ after: { ...interrupted, interrupted: false } })), 'FAIL');
    } else {
      assert.equal(classifyExternal(run({ screen: expected + ' late' })), 'FAIL');
      assert.equal(classifyExternal(run({ after: { ...paused, text: 'different' } })), 'FAIL');
    }
  });
}

test('crash recovery records storage and screen retention independently of interruption', () => {
  for (const disk of [false, true]) for (const ui of [false, true]) {
    const observation = {
      ...sample('kill'), before: { ...pending, text: expected }, closed: undefined,
      after: { ...interrupted, text: disk ? expected : '' },
      screen: ui ? expected + '\n' + warning : warning,
    };
    const result = evaluate('kill', observation);
    assert.equal(classifyExternal(result), 'PASS');
    assert.equal(result.evidence.partialInStorage, disk);
    assert.equal(result.evidence.partialOnScreen, ui);
    assert.doesNotMatch(JSON.stringify(result), /private|synthetic|This turn/);
    const missing = evaluate('kill', { ...observation, screen: ui ? expected : '' });
    assert.equal(classifyExternal(missing), 'FAIL');
    assert.deepEqual(missing.checks.filter(c => !c.passed).map(c => c.name),
      ['Restart shows the interruption notice']);
    assert.equal(classifyExternal(evaluate('kill', { ...observation, after: paused })), 'FAIL');
  }
});

test('a checkpoint while pending cannot substitute for a paused partial at orderly exit', () => {
  const row = { ...pending, text: expected };
  const run = closed => classifyExternal(evaluate('quit', { ...sample('quit'), before: row, closed }));
  assert.equal(run(paused), 'PASS');
  assert.equal(run(row), 'FAIL');
  assert.equal(run({ ...paused, text: '' }), 'FAIL');
});

function quitSample(kind) {
  const entries = (kind === 'live' ? ['one'] : ['one', 'two']).map(key => {
    const prefix = 'synthetic ' + key;
    const restored = kind === 'live' ? prefix + ' extra' : prefix;
    return {
      before: { ...pending, id: 'private-' + key, topic_id: 'topic-' + key },
      requests: 1, active: true, advanced: true, prefix, restored,
      sent: restored + ' later', screen: restored,
    };
  });
  const closed = entries.map(e => ({ ...e.before, text: e.restored, status: 'paused' }));
  return { entries, closed, after: structuredClone(closed).reverse() };
}

for (const kind of ['live', 'pair']) {
  test(scenarios[kind] + ' requires active turns, durable partials and independent restoration', () => {
    const passing = evaluate(kind, quitSample(kind));
    assert.equal(classifyExternal(passing), 'PASS');
    assert.doesNotMatch(JSON.stringify(passing), /private|synthetic|topic-/);
    const reject = mutate => {
      const data = quitSample(kind);
      mutate(data);
      assert.equal(classifyExternal(evaluate(kind, data)), 'FAIL');
    };
    reject(x => x.entries[0].active = false);
    reject(x => x.entries[0].requests++);
    reject(x => x.closed.pop());
    reject(x => x.closed[0].status = 'pending');
    reject(x => x.closed[0].text = x.entries[0].prefix.slice(0, -1));
    reject(x => x.after[0].topic_id = 'wrong');
    reject(x => x.after[0].id = 'wrong');
    reject(x => x.entries[0].screen = '');
    if (kind === 'live') {
      reject(x => x.entries[0].advanced = false);
      reject(x => x.closed[0].text += ' invented');
      reject(x => x.after[0].text = x.entries[0].prefix);
    } else {
      reject(x => x.entries[0].screen += '\n' + x.entries[1].screen);
      reject(x => x.entries[1].before.topic_id = x.entries[0].before.topic_id);
      reject(x => x.closed[1].text = x.closed[0].text);
    }
  });
}

test('early quit distinguishes missed timing from a lost save or display', () => {
  const run = changes => evaluate('early', {
    ...sample('quit'), pending, active: true, visible: true, ...changes,
  });
  const result = run({});
  assert.equal(classifyExternal(result), 'PASS');
  assert.doesNotMatch(JSON.stringify(result), /private|synthetic/);
  for (const changes of [
    { before: { ...pending, text: expected } }, { pending: { ...pending, text: expected } },
    { pending: null }, { pending: { ...pending, same: false } }, { pending: paused },
    { active: false }, { visible: false },
  ]) assert.equal(classifyExternal(run(changes)), 'UNSUPPORTED');
  for (const [fault, changes] of [
    ['lost-first-save', { closed: { ...paused, text: '' } }],
    ['lost-first-display', { screen: '' }],
  ]) {
    const failed = run(changes);
    assert.equal(classifyExternal(failed), 'FAIL');
    assert.deepEqual(failed.checks.filter(c => !c.passed).map(c => c.name), [controls[fault][1]]);
  }
  for (const changes of [
    { requests: 2 }, { closed: null }, { after: null }, { after: { ...paused, same: false } },
    { closed: { ...paused, status: 'pending' } }, { screen: expected + ' extra' },
  ]) assert.equal(classifyExternal(run(changes)), 'FAIL');
});
