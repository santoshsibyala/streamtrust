import assert from 'node:assert/strict';
import test from 'node:test';
import {
  erased,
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
