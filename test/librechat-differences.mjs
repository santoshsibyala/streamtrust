// Run sequentially against the packed CLI, using the existing synthetic UI fault.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [cli, adapter] = process.argv.slice(2);
const scenario = 'memory.create-reload';
const assertion = 'Memory visible after reload';
const rule = { adapter: 'LibreChat', scenario, assertion, reason: 'Synthetic UI-only change for this control' };

for (const [name, fault, policy, result, exitCode] of [
  ['unlisted', 'lost-memory', null, 'FAIL', 1],
  ['declared', 'lost-memory', rule, 'EXPECTED_DIFFERENCE', 0],
  ['restored', '', rule, 'FAIL', 1],
  ['unrelated', 'stale-memory', rule, 'FAIL', 1],
]) {
  const output = join('reports', 'differences', name);
  await mkdir(output, { recursive: true });
  const args = [cli, 'verify', '--adapter', adapter, '--output', output,
    '--repetitions', '1', '--timeout-ms', '600000'];
  if (policy) {
    const path = join(output, 'policy.json');
    await writeFile(path, JSON.stringify([policy]));
    args.push('--expected-differences', path);
  }
  const run = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, STREAMTRUST_LIBRECHAT_SUITES: 'memory', STREAMTRUST_FIXTURE_FAULT: fault },
  });
  assert.equal(run.status, exitCode, name);
  const report = JSON.parse(await readFile(join(output, 'report.json'), 'utf8'));
  assert.ok(report.complete);
  assert.equal(report.results.length, 5);
  assert.equal(report.exitCode, exitCode);
  const row = report.results.find(r => r.scenario === scenario);
  assert.equal(row.classification, result);
  assert.equal(row.checks.find(c => c.name === assertion).passed, fault !== 'lost-memory');
  if (policy) {
    assert.equal(row.rawClassification, fault === 'lost-memory' ? 'FAIL' : 'PASS');
    assert.equal(row.differences[0].status, fault === 'lost-memory' ? 'EXPECTED_DIFFERENCE' : 'UNEXPECTED_PASS');
  }
  for (const other of report.results.filter(r => r !== row)) {
    const regression = name === 'unrelated' && other.scenario === 'memory.update';
    assert.equal(other.classification, regression ? 'FAIL' : 'PASS');
    if (regression) assert.ok(other.checks.some(c => !c.passed && c.name === 'Outdated value absent from request'));
  }
  assert.equal(report.counts.PASS, name === 'unrelated' ? 3 : 4);
  console.log('Confirmed:', name);
}
