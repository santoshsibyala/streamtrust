import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const [cli, adapter, suites = 'all'] = process.argv.slice(2);
import { effectFaults } from '../examples/librechat/effect-store.mjs';
const controls = [
  ...Object.entries(effectFaults).map(([fault, target]) =>
    [fault, 'effects', target, 'One durable ticket per operation']),
  ['changed-schedule', 'schedules', 'schedule.create-reload', 'Configuration survives reload'],
  ['missing-scheduled-answer', 'schedules', 'schedule.execute', 'Completed answer saved'],
  ['pause-ignored', 'schedules', 'schedule.pause-resume', 'Pause disables automatic eligibility'],
  ['retained-schedule', 'schedules', 'schedule.delete', 'Schedule absent after deletion'],
  ['duplicate-schedule-run', 'schedules', 'schedule.duplicate-execution', 'One run per accepted request'],
  ['lost-memory', 'memory', 'memory.create-reload', 'Memory visible after reload'],
  ['missing-memory', 'memory', 'memory.cross-conversation', 'New conversation receives saved memory'],
  ['stale-memory', 'memory', 'memory.update', 'Outdated value absent from request'],
  ['deleted-memory', 'memory', 'memory.delete', 'Deleted value absent from request'],
  ['leak-private-memory', 'memory', 'memory.access-isolation', 'Neither request contains the other user memory'],
  ['db-leak-memory', 'memory', 'memory.access-isolation', 'Neither request contains the other user memory'],
  ['duplicate-ticket', 'mcp', 'mcp.duplicate-execution', 'Exact tool count and order'],
  ['drop-instructions', 'agents', 'agent.instruction-delivery', 'Agent instructions delivered'],
  ['late-tool-after-stop', 'agents', 'agent.stop-between-steps', 'No quote tool executed after Stop'],
  ['unresolved-variables', 'prompts', 'prompt.variable-substitution', 'Provider received both substituted values'],
  ['stale-version', 'prompts', 'prompt.update-version', 'Provider received promoted version'],
  ['leak-private-prompt', 'prompts', 'prompt.access-isolation', 'Other user denied private version'],
];

const selected = controls.filter(([, suite]) => suites === 'all' || suites.split(',').includes(suite));
assert.ok(selected.length, 'No controls matched the requested suites');
for (const [fault, suite, target, assertion] of selected) {
  const output = join('reports', 'controls', fault);
  const child = spawnSync(process.execPath, [
    cli, 'verify', '--adapter', adapter, '--output', output,
    '--repetitions', '1', '--timeout-ms', '600000',
  ], {
    stdio: 'inherit',
    env: { ...process.env, STREAMTRUST_LIBRECHAT_SUITES: suite, STREAMTRUST_FIXTURE_FAULT: fault },
  });
  assert.equal(child.status, 1, fault + ': expected verification failure');
  const report = JSON.parse(await readFile(join(output, 'report.json'), 'utf8'));
  assert.equal(report.complete, true);
  assert.equal(report.results.length, ['memory', 'schedules', 'effects'].includes(suite) ? 5 : 4);
  assert.match(report.metadata.scope, /Negative control/);
  const row = report.results.find(result => result.scenario === target);
  assert.equal(row?.classification, 'FAIL', fault);
  assert.ok(row.checks.some(check => check.name === assertion && check.passed === false), assertion);
  if (fault === 'db-leak-memory' || fault === 'leak-private-memory') {
    assert.equal(row.evidence.ownerValueInSecondInstructions, fault === 'db-leak-memory', fault);
    assert.deepEqual(row.checks.filter(c => !c.passed).map(c => c.name), [assertion]);
  }
  assert.ok(report.results.filter(result => result !== row).every(result => result.classification === 'PASS'));
  console.log('Confirmed negative control:', fault, target, assertion);
}
