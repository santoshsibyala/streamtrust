import assert from 'node:assert/strict';
import test from 'node:test';
import {
  erased,
  singleSchedule,
  cleanupFixtures,
  deletedStatus,
  evaluateRuns,
  matchesSchedule,
} from '../examples/librechat/schedule-checks.mjs';
import {
  selectedScenarios,
  validateFault,
} from '../examples/librechat/agent-checks.mjs';

test('schedules opt in independently and controls require the selected suite', () => {
  const scenarios = selectedScenarios('schedules');
  assert.deepEqual(scenarios, [
    'schedule.create-reload',
    'schedule.execute',
    'schedule.pause-resume',
    'schedule.delete',
    'schedule.duplicate-execution',
  ]);
  assert.ok(
    selectedScenarios('chat').every((name) => !scenarios.includes(name)),
  );
  for (const fault of [
    'changed-schedule',
    'missing-scheduled-answer',
    'pause-ignored',
    'retained-schedule',
    'duplicate-schedule-run',
  ]) {
    validateFault(scenarios, fault);
    assert.throws(() => validateFault(selectedScenarios('chat'), fault));
  }
});

test('require the expected daily schedule and a future run', () => {
  const expected = {
    id: 'id',
    name: 'test',
    prompt: 'task',
    agent_id: 'agent',
    enabled: true,
    timezone: 'UTC',
    target: 'new',
    cadence: { frequency: 'daily', hour: 10, minute: 15 },
  };
  const saved = { ...expected, nextRunAt: new Date(Date.now() + 3600000) };
  assert.ok(matchesSchedule(saved, expected));
  for (const change of [
    { timezone: 'Asia/Tokyo' },
    { enabled: false },
    { cadence: { ...saved.cadence, minute: 10 } },
    { nextRunAt: new Date(0) },
    { nextRunAt: null },
    { agent_id: 'different' },
  ])
    assert.equal(matchesSchedule({ ...saved, ...change }, expected), false);
  assert.equal(matchesSchedule(undefined, expected), false);
});

test('deletion allows only absence or an inert erased tombstone', () => {
  const tombstone = { enabled: false, erased: true, deleting: true };
  assert.ok(erased(null));
  assert.ok(erased(tombstone));
  for (const change of [
    { enabled: true },
    { erased: false },
    { deleting: false },
    { prompt: 'task' },
    { nextRunAt: new Date() },
    { cadence: {} },
  ])
    assert.equal(erased({ ...tombstone, ...change }), false);
});

test('cleanup accepts 200 and 204 and continues after HTTP and transport failures', async () => {
  assert.ok(deletedStatus(200) && deletedStatus(204) && !deletedStatus(202));
  const evidence = { cleanup: 0 },
    attempts = [];
  await cleanupFixtures(
    async (method, path) => {
      attempts.push([method, path]);
      if (path === 'broken') throw Error('private details');
      return { status: () => Number(path) };
    },
    ['200', 'broken', '503', '204'],
    evidence,
  );
  assert.deepEqual(evidence, { cleanup: 2 });
  assert.deepEqual(
    attempts.map((x) => x[1]),
    ['200', 'broken', '503', '204'],
  );
  assert.ok(attempts.every(([method]) => method === 'DELETE'));
});

test('concurrent manual runs require one successful run and saved reply per distinct start', () => {
  const start = (conversationId) => ({
    status: 200,
    body: { scheduleId: 's', status: 'started', conversationId },
  });
  const row = (conversationId) => ({ status: 'success', conversationId });
  const conflict = {
    status: 409,
    body: { error: 'A run for this schedule is already in progress' },
  };
  const pair = [start('a'), start('b')],
    rows = [row('a'), row('b')];
  const evaluate = (responses = pair, runs = rows, first = [true], calls = 2) =>
    evaluateRuns(
      's',
      responses,
      runs,
      new Map([
        ['a', first],
        ['b', [true]],
      ]),
      calls,
    );
  assert.deepEqual(evaluate(), {
    valid: true,
    linked: true,
    saved: true,
    delivered: true,
    accepted: 2,
  });
  assert.equal(
    evaluate([conflict, start('a')], [row('a')], [true], 1).linked,
    true,
  );
  assert.equal(
    evaluate(
      [start('a'), { status: 409, body: { skipped: 'overlap' } }],
      [row('a'), { status: 'skipped_overlap' }],
      [true],
      1,
    ).linked,
    true,
  );
  for (const rejected of [
    conflict,
    { status: 409, body: {} },
    { status: 429, body: {} },
    start('a'),
  ]) {
    const responses =
      rejected === conflict ? [conflict, conflict] : [start('a'), rejected];
    assert.equal(evaluate(responses).valid, false);
  }
  assert.equal(evaluate(pair, [row('a'), row('a')]).linked, false);
  assert.equal(evaluate(pair, [...rows, row('b')]).linked, false);
  for (const first of [[], [false], [true, true]])
    assert.equal(evaluate(pair, rows, first).saved, false);
  assert.equal(evaluate(pair, rows, [true], 3).delivered, false);
});

test('create replay must return the original ID and exactly one matching row in both stores', () => {
  const one = [{ id: 's' }];
  assert.ok(singleSchedule('s', 's', one, one));
  assert.equal(singleSchedule('s', 'other', one, one), false);
  for (const bad of [[], [...one, ...one], [{ id: 'other' }]]) {
    assert.equal(singleSchedule('s', 's', one, bad), false);
    assert.equal(singleSchedule('s', 's', bad, one), false);
  }
});
