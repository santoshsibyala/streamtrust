import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compareReports } from './compare.js';

export function analyzeHistory(reports) {
  if (
    reports.length < 2 ||
    new Set(reports.map((r) => r.runId)).size !== reports.length
  )
    throw Error('Need at least two distinct runs');
  const [base, ...rest] = reports;
  const revision = base.metadata?.commit ?? base.metadata?.revision;
  if (typeof revision !== 'string' || !/^[a-f0-9]{7,64}$/i.test(revision))
    throw Error('History requires a recorded application revision');
  for (const report of reports) {
    if (
      (report.metadata?.commit ?? report.metadata?.revision) !== revision ||
      report.metadata?.image !== base.metadata?.image ||
      !Number.isFinite(Date.parse(report.generatedAt))
    )
      throw Error('Use dated runs of the same revision and image');
    if (report.results.some((r) => r.classification === 'UNSUPPORTED'))
      throw Error('Cannot infer intermittency from unsupported runs');
  }
  for (const r of rest) compareReports(base, r);
  const ordered = [...reports].sort(
    (a, b) => Date.parse(a.generatedAt) - Date.parse(b.generatedAt),
  );
  const checks = [];
  for (const scenario of base.scenarios) {
    const sample = base.results.find((r) => r.scenario === scenario);
    for (const { name } of sample.checks) {
      const failures = ordered.map(
        (r) =>
          r.results.filter(
            (row) =>
              row.scenario === scenario &&
              row.checks.some((c) => c.name === name && !c.passed),
          ).length,
      );
      const count = failures.reduce((a, b) => a + b, 0);
      const status =
        count === 0
          ? 'CONSISTENT_PASS'
          : count === reports.length * base.repetitions
            ? 'CONSISTENT_FAILURE'
            : 'INTERMITTENT';
      checks.push({
        scenario,
        assertion: name,
        expectedDifference: !!sample.differences?.some(
          (d) => d.assertion === name,
        ),
        failures,
        status,
      });
    }
  }
  return {
    adapter: base.adapter,
    revision,
    verifierVersion: base.version,
    repetitions: base.repetitions,
    runs: ordered.map((r) => ({
      generatedAt: r.generatedAt,
      exitCode: r.exitCode,
    })),
    checks,
    intermittent: checks.filter((c) => c.status === 'INTERMITTENT').length,
  };
}
export async function history(args) {
  const dir = resolve(args.at(-1) || '.');
  if (
    args.length < 4 ||
    args.at(-2) !== '--output' ||
    args.slice(0, -2).some((x) => x.startsWith('--'))
  )
    throw Error(
      'history requires report files followed by --output <new directory>',
    );
  const reports = [];
  for (const p of args.slice(0, -2)) {
    try {
      reports.push(JSON.parse(await readFile(p, 'utf8')));
    } catch {
      throw Error('Unreadable history input');
    }
  }
  const summary = analyzeHistory(reports);
  await mkdir(dir);
  await writeFile(
    join(dir, 'history.json'),
    JSON.stringify(summary, null, 2) + '\n',
    { flag: 'wx' },
  );
  const safe = (s) =>
    s.replace(/[^a-zA-Z0-9 ._-]/g, (c) => '&#' + c.codePointAt(0) + ';');
  const lines = [
    '# Assertion history',
    summary.revision,
    '',
    summary.intermittent +
      ' intermittent assertions. Raw failures per run, oldest first. Expected differences are labeled.',
    '',
    'Runs: ' +
      summary.runs.map((r) => new Date(r.generatedAt).toISOString()).join(', '),
    '',
    ...summary.checks.map(
      (c) =>
        '- ' +
        safe(c.scenario) +
        ' / ' +
        safe(c.assertion) +
        ' ' +
        c.status +
        (c.expectedDifference ? ' (policy target)' : '') +
        ' — ' +
        c.failures.join(', '),
    ),
  ];
  await writeFile(join(dir, 'history.md'), lines.join('\n') + '\n', {
    flag: 'wx',
  });
  console.log(
    summary.intermittent +
      ' intermittent assertions across ' +
      reports.length +
      ' runs',
  );
  return 0;
}
