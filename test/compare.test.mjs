import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runVerification } from '../src/index.js';
import { compareReports } from '../src/compare.js';

async function pair(t, first, second, policy) {
  const dir = await mkdtemp(join(tmpdir(), 'streamtrust-compare-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const reports = [];
  for (const [label, runs] of [
    ['old', first],
    ['new', second],
  ]) {
    const adapter = {
      name: 'Chat',
      scenarios: ['retry'],
      metadata: () => ({
        commit: label === 'old' ? 'a'.repeat(40) : 'b'.repeat(40),
        private: 'SECRET',
      }),
      close() {},
      run(scenario, { repetition }) {
        const failures = runs[repetition - 1];
        if (failures === null) return { checks: [], unsupported: 'SECRET' };
        return {
          checks: ['saved', 'shown'].map((name) => ({
            name,
            passed: !failures.includes(name),
          })),
          evidence: { text: 'SECRET' },
        };
      },
    };
    reports.push(
      await runVerification(adapter, join(dir, label), runs.length, {
        expectedDifferences: policy,
      }),
    );
  }
  const cli = fileURLToPath(new URL('../bin/streamtrust.js', import.meta.url));
  const run = (...extra) =>
    spawnSync(
      process.execPath,
      [
        cli,
        'compare',
        '--baseline',
        'old/report.json',
        '--candidate',
        'new/report.json',
        ...extra,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
  return { dir, run, reports };
}

test('detects a one-off regression without copying raw observations', async (t) => {
  const { dir, run } = await pair(t, [[], [], []], [[], ['saved'], []]);
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /REGRESSION/);
  assert.match(result.stdout, /saved · FAIL: 0 → 1/);
  const json = await readFile(
    join(dir, 'reports/comparison/comparison.json'),
    'utf8',
  );
  assert.equal(JSON.parse(json).scenarios[0].candidateBlocked, 1);
  assert.doesNotMatch(json + result.stdout, /SECRET/);
  assert.equal(run('--output', 'another').status, 1);
});

test('does not hide a new failure behind equal counts or changed repetition order', async (t) => {
  const {
    reports: [a, b],
  } = await pair(t, [['saved'], []], [[], ['shown']]);
  b.results.reverse();
  assert.equal(compareReports(a, b).scenarios[0].outcome, 'REGRESSION');
  b.results[0].checks.reverse();
  for (const c of b.results[0].checks) c.passed = c.name !== 'saved';
  assert.equal(compareReports(a, b).scenarios[0].outcome, 'PERSISTING_FAILURE');
  assert.equal(compareReports(a, b).exitCode, 1);
});

test('fixes and new coverage can pass, loss of coverage blocks', async (t) => {
  for (const [before, forward, reverse] of [
    [['saved'], 'IMPROVEMENT', 'REGRESSION'],
    [null, 'COVERAGE_GAINED', 'COVERAGE_LOST'],
    [[], 'UNCHANGED', 'UNCHANGED'],
  ]) {
    const {
      reports: [a, b],
      run,
    } = await pair(t, [before], [[]]);
    assert.equal(run().status, 0);
    assert.equal(compareReports(a, b).scenarios[0].outcome, forward);
    assert.equal(compareReports(b, a).scenarios[0].outcome, reverse);
    assert.equal(compareReports(b, a).exitCode, a.exitCode);
  }
});

test('expected differences stay visible and stale rules still block CI', async (t) => {
  const policy = [
    {
      adapter: 'Chat',
      scenario: 'retry',
      assertion: 'saved',
      reason: 'SECRET',
    },
  ];
  const {
    reports: [a, b],
    run,
  } = await pair(t, [['saved']], [[]], policy);
  assert.equal(run().status, 1);
  assert.match(run().stdout, /UNEXPECTED_PASS: 0 → 1/);
  assert.doesNotMatch(run().stdout, /SECRET/);
  assert.equal(compareReports(b, a).scenarios[0].candidateExpected, 1);
  b.results[0].differences[0].reason = 'other';
  assert.throws(() => compareReports(a, b), /policies/);
});

test('rejects broken, copied and incomparable reports with exit 2', async (t) => {
  const {
    reports: [a, b],
    run,
    dir,
  } = await pair(t, [[], []], [[], []]);
  for (const patch of [
    { runId: a.runId },
    { adapter: 'Other' },
    { version: '0.1' },
    { complete: false },
    { suiteErrors: ['failure'] },
    { results: b.results.slice(1) },
    { results: [b.results[0], b.results[0]] },
    { counts: { PASS: 1 } },
    { exitCode: 2 },
    { metadata: { checkVersion: 2 } },
  ]) {
    assert.throws(() => compareReports(a, { ...b, ...patch }));
  }
  for (const row of b.results) row.checks.pop();
  await writeFile(join(dir, 'new/report.json'), JSON.stringify(b));
  assert.equal(run().status, 2);
  assert.match(run().stderr, /Assertion names/);
  await writeFile(join(dir, 'new/report.json'), 'SECRET');
  assert.equal(run().status, 2);
  assert.doesNotMatch(run().stderr, /SECRET/);
  assert.equal(run('--baseline', 'old/report.json').status, 2);
});

test('a harness error clears stale output and never counts as an improvement', async (t) => {
  const {
    reports: [, candidate],
    run,
    dir,
  } = await pair(t, [[]], [[]]);
  assert.equal(run().status, 0);
  candidate.exitCode = 2;
  candidate.suiteErrors.push('private failure details');
  await writeFile(join(dir, 'new/report.json'), JSON.stringify(candidate));
  const result = run();
  assert.equal(result.status, 2);
  assert.doesNotMatch(result.stderr, /private failure/);
  for (const file of ['comparison.md', 'comparison.json'])
    await assert.rejects(readFile(join(dir, 'reports/comparison', file)), {
      code: 'ENOENT',
    });
});

test('refuses a changed repetition count, missing scenario or unstable assertion set', async (t) => {
  const {
    reports: [a, b],
  } = await pair(t, [[], []], [[]]);
  assert.throws(() => compareReports(a, b), /repetitions/);
  const c = structuredClone(a);
  c.runId = b.runId;
  c.scenarios = ['edited'];
  for (const row of c.results) row.scenario = 'edited';
  assert.throws(() => compareReports(a, c), /scenario set/);
  c.results[1].checks.pop();
  assert.throws(() => compareReports(a, c), /between repetitions/);
});

test('HTTP demo drop-save fault blocks comparison and recovery clears it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'streamtrust-demo-compare-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../bin/streamtrust.js', import.meta.url));
  const adapter = fileURLToPath(
    new URL('../examples/http.adapter.mjs', import.meta.url),
  );
  function run(args, expected, fault = '') {
    const child = spawnSync(process.execPath, [cli, ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, STREAMTRUST_DEMO_FAULT: fault },
    });
    assert.equal(child.status, expected, child.stdout + child.stderr);
    return child.stdout;
  }
  const verify = [
    'verify',
    '--adapter',
    adapter,
    '--repetitions',
    '1',
    '--output',
  ];
  run([...verify, 'clean'], 0);
  run([...verify, 'fault'], 1, 'drop-save');
  const args = (a, b) => [
    'compare',
    '--baseline',
    a + '/report.json',
    '--candidate',
    b + '/report.json',
  ];
  assert.equal(run(args('clean', 'fault'), 1).match(/REGRESSION/g)?.length, 3);
  assert.equal(run(args('fault', 'clean'), 0).match(/IMPROVEMENT/g)?.length, 3);
});

test('comparison JUnit tracks failure, recovery and cleanup', async (t) => {
  const { dir, run } = await pair(t, [[]], [['saved']]);
  const file = join(dir, 'reports/comparison/comparison.junit.xml');
  assert.equal(run().status, 1);
  assert.match(await readFile(file, 'utf8'), /failures="1".*\n.*REGRESSION/);
  await writeFile(join(dir, 'new/report.json'), '{}');
  assert.equal(run().status, 2);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  const clean = await pair(t, [['shown']], [[]]);
  assert.equal(clean.run().status, 0);
  assert.match(
    await readFile(
      join(clean.dir, 'reports/comparison/comparison.junit.xml'),
      'utf8',
    ),
    /failures="0"/,
  );
});

test('history identifies mixed raw outcomes without pooling builds or copied runs', async (t) => {
  const {
    dir,
    reports: [a, b],
  } = await pair(t, [[], []], [['saved'], []]);
  const { analyzeHistory, history } = await import('../src/history.js');
  assert.throws(() => analyzeHistory([a, b]), /revision/);
  b.metadata.commit = a.metadata.commit;
  const h = analyzeHistory([a, b]);
  assert.equal(h.intermittent, 1);
  assert.equal(
    h.checks.find((c) => c.assertion === 'saved').status,
    'INTERMITTENT',
  );
  assert.throws(() => analyzeHistory([a, a]), /distinct/);
  await writeFile(join(dir, 'b.json'), JSON.stringify(b));
  const args = [
    join(dir, 'old/report.json'),
    join(dir, 'b.json'),
    '--output',
    join(dir, 'trend'),
  ];
  assert.equal(await history(args), 0);
  assert.doesNotMatch(
    await readFile(join(dir, 'trend/history.json'), 'utf8'),
    /SECRET/,
  );
  await assert.rejects(history(args), { code: 'EEXIST' });
});

test('policy can carry one known failure without hiding new or increased failures', async (t) => {
  const rule = { scenario: 'retry', assertion: 'saved', reason: 'PATCH-42' };
  const policy = { version: 1, allowExisting: [rule] };
  const { applyRegressionPolicy } = await import('../src/regression-policy.js');
  const { dir, run, reports } = await pair(t, [['saved'], []], [['saved'], []]);
  await writeFile(join(dir, 'policy.json'), JSON.stringify(policy));
  assert.equal(run().status, 1);
  const child = run('--policy', 'policy.json');
  assert.equal(child.status, 0);
  assert.match(child.stdout, /PATCH-42/);
  const json = JSON.parse(
    await readFile(join(dir, 'reports/comparison/comparison.json')),
  );
  assert.equal(json.candidate.exitCode, 1);
  assert.equal(json.exitCode, 0);
  assert.match(
    await readFile(
      join(dir, 'reports/comparison/comparison.junit.xml'),
      'utf8',
    ),
    /skipped="1"/,
  );
  for (const runs of [
    [['shown'], []],
    [['saved'], ['saved']],
    [null, null],
  ]) {
    const { reports: r } = await pair(t, [['saved'], []], runs);
    const c = compareReports(...r);
    if (runs[0] === null) assert.throws(() => applyRegressionPolicy(c, policy));
    else assert.equal(applyRegressionPolicy(c, policy).exitCode, 1);
  }
  for (const bad of [
    {},
    { ...policy, extra: true },
    { version: 1, allowExisting: [rule, rule] },
    { version: 1, allowExisting: [{ ...rule, assertion: 'shown' }] },
  ])
    assert.throws(() => applyRegressionPolicy(compareReports(...reports), bad));
});

test('policy cannot waive an increase in blocked runs even with unchanged assertion counts', async (t) => {
  const { applyRegressionPolicy } = await import('../src/regression-policy.js');
  const allowExisting = ['saved', 'shown'].map(assertion => ({
    scenario: 'retry', assertion, reason: 'Reviewed',
  }));
  const { reports } = await pair(t, [['saved', 'shown'], []], [['saved'], ['shown']]);
  const result = applyRegressionPolicy(compareReports(...reports), { version: 1, allowExisting });
  assert.equal(result.exitCode, 1);
  assert.deepEqual(result.scenarios[0].carried, []);
});

test('policy allows recovery but cannot waive an unexpected pass or an unlisted failure', async (t) => {
  const { applyRegressionPolicy } = await import('../src/regression-policy.js');
  const rule = { scenario: 'retry', assertion: 'saved', reason: 'Reviewed' };
  const policy = { version: 1, allowExisting: [rule] };
  for (const [candidate, expected] of [[[], 0], [['saved', 'shown'], 1]]) {
    const { reports } = await pair(t, [['saved', 'shown']], [candidate]);
    const result = applyRegressionPolicy(compareReports(...reports), policy);
    assert.equal(result.exitCode, expected);
    assert.deepEqual(result.scenarios[0].carried, []);
  }
  const { reports } = await pair(t, [['saved']], [['saved']], [
    { ...rule, adapter: 'Chat', assertion: 'shown' },
  ]);
  assert.equal(applyRegressionPolicy(compareReports(...reports), policy).exitCode, 1);
});
