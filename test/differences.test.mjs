import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runVerification } from '../src/index.js';

const rule = { adapter: 'Patched', scenario: 'reload', assertion: 'Visible', reason: 'Compact UI <v2> & patch' };
const checks = (visible, saved = true) => ({
  checks: [{ name: 'Visible', passed: visible }, { name: 'Saved', passed: saved }],
});
const directory = async t => {
  const dir = await mkdtemp(join(tmpdir(), 'st-policy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
async function run(t, observations, rules = [rule]) {
  return runVerification({
    name: 'Patched', scenarios: ['reload'], async metadata() { return {}; },
    async run(_, { repetition }) { return observations[repetition - 1]; },
    async close() {},
  }, await directory(t), observations.length, { expectedDifferences: rules });
}

test('the same rule must match every repetition, retaining raw observations', async t => {
  const report = await run(t, [checks(false), checks(true), checks(false)]);
  assert.deepEqual(report.counts, { EXPECTED_DIFFERENCE: 2, FAIL: 1 });
  assert.equal(report.exitCode, 1);
  assert.equal(report.results[0].rawClassification, 'FAIL');
  assert.equal(report.results[0].checks[0].passed, false);
  assert.equal(report.results[1].rawClassification, 'PASS');
  assert.equal(report.results[1].differences[0].status, 'UNEXPECTED_PASS');
});

test('additional failure in the same scenario stays blocking', async t => {
  const r = await run(t, [checks(false, false)]);
  assert.equal(r.exitCode, 1);
  assert.equal(r.results[0].classification, 'FAIL');
  assert.equal(r.results[0].differences[0].status, 'EXPECTED_DIFFERENCE');
  const both = await run(t, [checks(false, false)], [rule, { ...rule, assertion: 'Saved' }]);
  assert.equal(both.exitCode, 0);
  assert.deepEqual(both.counts, { EXPECTED_DIFFERENCE: 1 });
});

test('rules cannot affect another scenario, unsupported or malformed observations', async t => {
  const r = await runVerification({
    name: 'Patched', scenarios: ['reload', 'other'], async metadata() { return {}; },
    async run() { return { ...checks(false), classification: 'EXPECTED_DIFFERENCE' }; },
    async close() {},
  }, await directory(t), 1, { expectedDifferences: [rule] });
  assert.deepEqual(r.counts, { EXPECTED_DIFFERENCE: 1, FAIL: 1 });
  assert.equal(r.exitCode, 1);
  const unsupported = await run(t, [{ checks: [], unsupported: 'No UI' }]);
  assert.deepEqual(unsupported.counts, { UNSUPPORTED: 1 });
  assert.equal(unsupported.exitCode, 1);
  const invalid = await run(t, [checks(0), { checks: [{ name: 'Saved', passed: false }] }]);
  assert.equal(invalid.exitCode, 2);
  assert.deepEqual(invalid.counts, { HARNESS_ERROR: 2 });
  assert.equal(invalid.results[1].differences[0].status, 'MISSING_ASSERTION');
});

test('bad or duplicate policy entries fail closed', async t => {
  for (const rules of [[], null, {}, [rule, rule], ...[
    { reason: ' ' }, { adapter: 'Other' }, { scenario: '*' }, { reason: 'a\nb' },
    { extra: true }, { reason: 'x'.repeat(241) }, { assertion: '' },
  ].map(change => [{ ...rule, ...change }])]) {
    const r = await run(t, [checks(false)], rules);
    assert.equal(r.exitCode, 2);
    assert.equal(r.results.length, 0);
  }
});

test('CLI requires explicit opt-in, escapes reasons, and reports differences as skipped in JUnit', async t => {
  const dir = await directory(t);
  const file = join(dir, 'policy.json');
  const adapter = join(dir, 'adapter.mjs');
  await writeFile(adapter, `export default () => ({
    name: 'Patched', scenarios: ['reload'], metadata() { return {}; }, close() {},
    run() { return ${JSON.stringify({ ...checks(false), classification: 'EXPECTED_DIFFERENCE' })}; }
  })`);
  const verify = (...args) => spawnSync(process.execPath, [
    'bin/streamtrust.js', 'verify', '--adapter', adapter, '--output', dir, '--repetitions', '1', ...args,
  ], { encoding: 'utf8' });
  const read = name => readFile(join(dir, name), 'utf8');
  const withPolicy = () => verify('--expected-differences', file);
  assert.equal(withPolicy().status, 2);
  await writeFile(file, '[private-invalid-data');
  assert.equal(withPolicy().status, 2);
  assert.doesNotMatch(await read('report.json'), /private-invalid-data/);
  await writeFile(file, JSON.stringify([rule]));
  assert.equal(verify().status, 1);
  assert.equal(withPolicy().status, 0);
  const report = JSON.parse(await read('report.json'));
  assert.deepEqual(report.counts, { EXPECTED_DIFFERENCE: 1 });
  assert.equal(report.results[0].differences[0].reason, rule.reason);
  assert.match(await read('report.md'), /raw FAIL.*EXPECTED_DIFFERENCE.*Visible.*Compact UI/);
  assert.match(await read('index.html'), /Compact UI &lt;v2&gt; &amp; patch/);
  assert.match(await read('junit.xml'), /failures="0" errors="0" skipped="1".*EXPECTED_DIFFERENCE.*Compact UI &lt;v2&gt;/);
});
