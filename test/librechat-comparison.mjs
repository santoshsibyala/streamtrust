// Run in a clean consumer with the packed CLI and a disposable candidate checkout.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

function run(args, expected, fault = '') {
  const result = spawnSync(process.execPath, ['node_modules/streamtrust/bin/streamtrust.js', ...args], {
    env: { ...process.env, STREAMTRUST_FIXTURE_FAULT: fault },
    stdio: 'inherit',
  });
  assert.equal(result.status, expected, args.join(' '));
}

function compare(before, after, output, expected, ...options) {
  run(['compare', '--baseline', 'reports/' + before + '/report.json',
    '--candidate', 'reports/' + after + '/report.json', '--output', 'reports/' + output, ...options], expected);
  const result = JSON.parse(readFileSync('reports/' + output + '/comparison.json', 'utf8'));
  assert.equal(result.exitCode, expected);
  assert.equal(result.repetitions, 3);
  assert.equal(result.scenarios.length, 12);
  return result;
}

const upgrade = compare('baseline', 'candidate', 'upgrade', 0);
assert.equal(upgrade.baseline.revision, process.env.BASELINE_SHA);
assert.equal(upgrade.candidate.revision, process.env.CANDIDATE_SHA);
assert.notEqual(upgrade.baseline.revision, upgrade.candidate.revision);
assert.equal(upgrade.baseline.exitCode, 0);
assert.ok(upgrade.scenarios.every(s => s.outcome === 'UNCHANGED' && !s.candidateExpected));

// A different build and a copy of the same run cannot establish intermittency.
for (const invalid of ['baseline', 'candidate']) {
  run(['history', 'reports/candidate/report.json', 'reports/' + invalid + '/report.json',
    '--output', 'reports/invalid-' + invalid], 2);
}

for (const [fault, scenario, assertion] of [
  ['duplicate-ticket', 'mcp.duplicate-execution', 'Exact tool count and order'],
  ['drop-instructions', 'agent.instruction-delivery', 'Agent instructions delivered'],
]) {
  run(['verify', '--adapter', 'integration/adapter.mjs', '--repetitions', '3',
    '--timeout-ms', '900000', '--output', 'reports/' + fault], 1, fault);
  const regression = compare('baseline', fault, fault + '-comparison', 1);
  assert.equal(regression.candidate.revision, process.env.CANDIDATE_SHA);
  const changed = regression.scenarios.filter(s => s.outcome !== 'UNCHANGED');
  assert.deepEqual(changed.map(s => s.scenario), [scenario]);
  assert.equal(changed[0].outcome, 'REGRESSION');
  assert.ok(changed[0].changes.some(c => c.assertion === assertion && c.kind === 'FAIL' &&
    c.baseline === 0 && c.candidate === 3));
  // Feed the fault first to verify that history orders the earlier clean run first.
  const folder = 'reports/' + fault + '-history';
  run(['history', 'reports/' + fault + '/report.json', 'reports/candidate/report.json',
    '--output', folder], 0);
  const history = JSON.parse(readFileSync(folder + '/history.json', 'utf8'));
  assert.equal(history.revision, process.env.CANDIDATE_SHA);
  assert.deepEqual(history.runs.map(r => r.exitCode), [0, 1]);
  const target = history.checks.find(c => c.scenario === scenario && c.assertion === assertion);
  assert.equal(target.status, 'INTERMITTENT');
  assert.deepEqual(target.failures, [0, 3]);
  assert.ok(history.checks.every(c => c.scenario === scenario || c.status === 'CONSISTENT_PASS'));
  assert.match(readFileSync(folder + '/history.md', 'utf8'), /INTERMITTENT/);
  console.log('Confirmed synthetic history control:', fault);
  const restored = compare(fault, 'candidate', fault + '-recovered', 0);
  assert.equal(restored.scenarios.find(s => s.scenario === scenario).outcome, 'IMPROVEMENT');
  console.log('Confirmed regression and recovery:', fault);
}

// Compare independent executions of the same fault, then substitute a different fault.
const rule = { scenario: 'agent.instruction-delivery', assertion: 'Agent instructions delivered',
  reason: 'CI fixture: missing instructions' };
writeFileSync('policy.json', JSON.stringify({ version: 1, allowExisting: [rule] }));
run(['verify', '--adapter', 'integration/adapter.mjs', '--repetitions', '3',
  '--timeout-ms', '900000', '--output', 'reports/repeated'], 1, 'drop-instructions');
const policy = ['--policy', 'policy.json'];
compare('drop-instructions', 'repeated', 'policy-strict', 1);
const carried = compare('drop-instructions', 'repeated', 'policy-carried', 0, ...policy);
assert.equal(carried.candidate.exitCode, 1);
assert.deepEqual(carried.scenarios.find(s => s.scenario === rule.scenario).carried,
  [{ assertion: rule.assertion, reason: rule.reason }]);
assert.ok(readFileSync('reports/policy-carried/comparison.md', 'utf8').includes(rule.reason));
const blocked = compare('drop-instructions', 'duplicate-ticket', 'policy-new', 1, ...policy);
assert.deepEqual(blocked.scenarios.filter(s => s.blockedByPolicy).map(s => s.scenario),
  ['mcp.duplicate-execution']);
run(['compare', '--baseline', 'reports/baseline/report.json', '--candidate',
  'reports/repeated/report.json', '--output', 'reports/policy-stale', ...policy], 2);
console.log('Verified strict, carried, new regression and stale policy controls');
