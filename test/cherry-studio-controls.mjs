import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { controls, scenarios } from '../examples/cherry-studio/checks.mjs';

for (const [fault, [kind, target]] of Object.entries(controls)) {
  const dir = 'reports/' + fault;
  const run = spawnSync(
    'node_modules/.bin/streamtrust',
    [
      'verify',
      '--adapter',
      'cherry-studio/adapter.mjs',
      '--repetitions',
      '1',
      '--timeout-ms',
      '900000',
      '--output',
      dir,
    ],
    {
      stdio: 'inherit',
      env: { ...process.env, STREAMTRUST_FIXTURE_FAULT: fault },
    },
  );
  assert.equal(run.status, 1, fault);
  const report = JSON.parse(readFileSync(dir + '/report.json', 'utf8'));
  assert.equal(report.metadata.negativeControl, fault);
  assert.equal(report.results.length, 1);
  const [row] = report.results;
  assert.equal(row.scenario, scenarios[kind]);
  assert.equal(row.classification, 'FAIL');
  assert.deepEqual(
    row.checks.filter((c) => !c.passed).map((c) => c.name),
    [target],
  );
  console.log('Verified control', fault);
}
