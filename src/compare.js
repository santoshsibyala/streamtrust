import { applyRegressionPolicy } from './regression-policy.js';
import { comparisonJUnit } from './comparison-junit.js';
import {
  readFile,
  writeFile,
  open,
  unlink,
  rm,
  realpath,
} from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { classifyExternal, VERSION } from './index.js';
import { applyDifferences, compileDifferences } from './differences.js';

function requireMatch(condition, message) {
  if (!condition) throw new Error(message);
}

const text = (value) => typeof value === 'string' && !!value.trim();
const sorted = (map) => [...map.keys()].sort();

// Validate the full repetition grid. Counts alone can hide a missing check or
// a different failing assertion inside an already failing scenario.
function index(report) {
  const { repetitions, scenarios, results, adapter } = report;
  requireMatch(
    report.metadata?.trackedSourceModified !== true &&
      report.metadataAfter?.trackedSourceModified !== true,
    'Tracked application source was modified',
  );
  requireMatch(
    report.schemaVersion === 1 &&
      text(adapter) &&
      text(report.version) &&
      text(report.runId) &&
      report.complete === true &&
      equal(report.suiteErrors, []) &&
      [0, 1].includes(report.exitCode),
    'Need a complete schema 1 report without harness errors',
  );
  requireMatch(
    Number.isInteger(repetitions) &&
      repetitions > 0 &&
      repetitions <= 1000 &&
      Array.isArray(scenarios) &&
      scenarios.length &&
      scenarios.every(text) &&
      new Set(scenarios).size === scenarios.length &&
      Array.isArray(results) &&
      results.length === scenarios.length * repetitions,
    'Invalid scenario or repetition count',
  );

  const groups = new Map(
    scenarios.map((name) => [
      name,
      {
        seen: new Set(),
        failures: new Map(),
        blocked: 0,
        expected: 0,
      },
    ]),
  );
  const counts = {};
  for (const row of results) {
    const group = groups.get(row.scenario);
    requireMatch(
      group &&
        Number.isInteger(row.repetition) &&
        row.repetition >= 1 &&
        row.repetition <= repetitions &&
        !group.seen.has(row.repetition),
      'Invalid or duplicate repetition',
    );
    group.seen.add(row.repetition);
    const raw = classifyExternal(row);
    requireMatch(
      raw !== 'HARNESS_ERROR',
      'Harness error or malformed observation',
    );
    const checked = { classification: raw, checks: row.checks };
    if (row.differences !== undefined) {
      const rules = row.differences.map(({ assertion, reason }) => ({
        adapter,
        scenario: row.scenario,
        assertion,
        reason,
      }));
      applyDifferences(
        checked,
        compileDifferences(rules, adapter, scenarios).get(row.scenario),
      );
    }
    requireMatch(
      checked.classification !== 'HARNESS_ERROR' &&
        row.classification === checked.classification &&
        row.rawClassification === checked.rawClassification &&
        equal(row.differences, checked.differences),
      'Inconsistent assertion or policy outcome',
    );
    counts[row.classification] = (counts[row.classification] ?? 0) + 1;
    if (['FAIL', 'UNSUPPORTED'].includes(row.classification)) group.blocked++;
    if (row.classification === 'EXPECTED_DIFFERENCE') group.expected++;
    // Compare policy targets and reasons in memory only.
    const policy = new Map(
      (row.differences ?? []).map((d) => [d.assertion, d.reason]),
    );
    const contract = {
      policy,
      assertions: row.checks.map((c) => c.name).sort(),
    };
    group.contract ??= contract;
    requireMatch(
      equal(group.contract, contract),
      'Assertions or policy changed between repetitions',
    );
    for (const { name, passed } of row.checks) {
      const count = group.failures.get(name) ?? 0;
      group.failures.set(
        name,
        count + Number(policy.has(name) ? passed : !passed),
      );
    }
  }
  requireMatch(
    equal(counts, report.counts) &&
      report.exitCode === Number(!!(counts.FAIL || counts.UNSUPPORTED)),
    'Inconsistent report counts or exit code',
  );
  return groups;
}

function identity(report) {
  const sha = report.metadata?.commit ?? report.metadata?.revision;
  return {
    runId: report.runId,
    exitCode: report.exitCode,
    revision:
      typeof sha === 'string' && /^[a-f0-9]{7,64}$/i.test(sha) ? sha : null,
  };
}

export function compareReports(baseline, candidate) {
  const before = index(baseline);
  const after = index(candidate);
  requireMatch(
    baseline.runId !== candidate.runId,
    'Choose two distinct verification runs',
  );
  requireMatch(
    baseline.adapter === candidate.adapter &&
      baseline.version === candidate.version &&
      equal(
        baseline.metadata?.checkVersion,
        candidate.metadata?.checkVersion,
      ) &&
      baseline.repetitions === candidate.repetitions &&
      equal(sorted(before), sorted(after)),
    'Adapter, verifier version, check version, repetitions and scenario set must match',
  );

  const scenarios = [];
  for (const [scenario, left] of before) {
    const right = after.get(scenario);
    const changes = [];
    let outcome;
    if (!left.failures.size || !right.failures.size) {
      outcome = right.failures.size
        ? 'COVERAGE_GAINED'
        : left.failures.size
          ? 'COVERAGE_LOST'
          : 'UNSUPPORTED';
    } else {
      requireMatch(
        equal(left.contract, right.contract),
        'Assertion names and expected-difference policies must match',
      );
      for (const [assertion, previous] of left.failures) {
        const current = right.failures.get(assertion);
        if (current || previous)
          changes.push({
            assertion,
            kind: left.contract.policy.has(assertion)
              ? 'UNEXPECTED_PASS'
              : 'FAIL',
            baseline: previous,
            candidate: current,
          });
      }
      if (
        right.blocked > left.blocked ||
        changes.some((c) => c.candidate > c.baseline)
      )
        outcome = 'REGRESSION';
      else if (
        left.blocked > right.blocked ||
        changes.some((c) => c.candidate < c.baseline)
      )
        outcome = 'IMPROVEMENT';
      else outcome = right.blocked ? 'PERSISTING_FAILURE' : 'UNCHANGED';
    }
    scenarios.push({
      scenario,
      outcome,
      baselineBlocked: left.blocked,
      candidateBlocked: right.blocked,
      baselineExpected: left.expected,
      candidateExpected: right.expected,
      changes,
    });
  }
  return {
    schemaVersion: 1,
    version: VERSION,
    verifierVersion: baseline.version,
    adapter: baseline.adapter,
    repetitions: baseline.repetitions,
    baseline: identity(baseline),
    candidate: identity(candidate),
    scenarios,
    exitCode: candidate.exitCode,
  };
}

const escape = (value) =>
  String(value)
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/[&<>|\\`*_\[\]!]/g, (c) => '&#' + c.charCodeAt(0) + ';');

function markdown(result) {
  const { baseline, candidate, repetitions } = result;
  const lines = [
    '# StreamTrust comparison · ' + escape(result.adapter),
    '',
    'Baseline → candidate: ' +
      (baseline.revision ?? 'unknown') +
      ' → ' +
      (candidate.revision ?? 'unknown'),
    '',
    '**CI exit ' +
      result.exitCode +
      '** · Blocked repetitions include failures and unsupported checks.',
    '',
    '| Scenario | Baseline blocked | Candidate blocked | Outcome |',
    '|---|---:|---:|---|',
  ];
  for (const s of result.scenarios)
    lines.push(
      '| ' +
        escape(s.scenario) +
        ' | ' +
        s.baselineBlocked +
        '/' +
        repetitions +
        ' | ' +
        s.candidateBlocked +
        '/' +
        repetitions +
        ' | ' +
        s.outcome +
        ' |',
    );
  lines.push('');
  for (const s of result.scenarios) {
    if (s.baselineExpected || s.candidateExpected)
      lines.push(
        '- ' +
          escape(s.scenario) +
          ' · EXPECTED_DIFFERENCE: ' +
          s.baselineExpected +
          ' → ' +
          s.candidateExpected,
      );
    for (const c of s.changes)
      lines.push(
        '- ' +
          escape(s.scenario) +
          ' · ' +
          escape(c.assertion) +
          ' · ' +
          c.kind +
          ': ' +
          c.baseline +
          ' → ' +
          c.candidate,
      );
  }
  if (result.policyVersion) {
    lines.push(
      '',
      'Policy v1 · raw candidate exit ' +
        candidate.exitCode +
        ' · gate exit ' +
        result.exitCode,
    );
    for (const s of result.scenarios)
      for (const c of s.carried)
        lines.push(
          '- Carried failure · ' +
            escape(s.scenario) +
            ' · ' +
            escape(c.assertion) +
            ' · ' +
            escape(c.reason),
        );
  }
  return lines.join('\n') + '\n';
}

export async function compareFiles(values, outputDir) {
  async function load(key) {
    try {
      return JSON.parse(await readFile(values.get(key), 'utf8'));
    } catch {
      if (key === '--policy')
        throw new Error('Cannot read --policy. Supply a readable JSON policy file.');
      throw new Error(
        'Cannot read ' + key + ' report. Supply a readable report.json file.',
      );
    }
  }
  // Do not leave an old green result for CI to upload after invalid input.
  const folder = await realpath(outputDir);
  for (const flag of ['--baseline', '--candidate', '--policy']) {
    if (!values.has(flag)) continue;
    const input = await realpath(values.get(flag)).catch(() => null);
    requireMatch(
      input !== join(folder, 'comparison.json') &&
        input !== join(folder, 'comparison.md') &&
        input !== join(folder, 'comparison.junit.xml'),
      'Choose a separate output path for comparison reports',
    );
  }
  const lock = join(outputDir, '.comparison.lock');
  const handle = await open(lock, 'wx').catch(() => {
    throw new Error(
      'Cannot lock comparison output. Use a separate directory per job.',
    );
  });
  try {
    const json = join(outputDir, 'comparison.json');
    const md = join(outputDir, 'comparison.md');
    const xml = join(outputDir, 'comparison.junit.xml');
    await rm(xml, { force: true });
    await rm(json, { force: true });
    await rm(md, { force: true });
    let result = compareReports(
      await load('--baseline'),
      await load('--candidate'),
    );
    if (values.has('--policy'))
      result = applyRegressionPolicy(result, await load('--policy'));
    const summary = markdown(result);
    await writeFile(xml, comparisonJUnit(result), { flag: 'wx' });
    await writeFile(md, summary, { flag: 'wx' });
    await writeFile(json, JSON.stringify(result, null, 2) + '\n', {
      flag: 'wx',
    });
    console.log(summary);
    return result.exitCode;
  } finally {
    await handle.close();
    await unlink(lock);
  }
}
