import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const [cli, adapter] = process.argv.slice(2);
const controls = [
  ['lost-memory', 'memory', 'memory.create-reload', 'Memory visible after reload'],
  ['missing-memory', 'memory', 'memory.cross-conversation', 'New conversation receives saved memory'],
  ['stale-memory', 'memory', 'memory.update', 'Outdated value absent from request'],
  ['deleted-memory', 'memory', 'memory.delete', 'Deleted value absent from request'],
  ['leak-private-memory', 'memory', 'memory.access-isolation', 'Neither request contains the other user memory'],
  ['duplicate-ticket', 'mcp', 'mcp.duplicate-execution', 'Exact tool count and order'],
  ['drop-instructions', 'agents', 'agent.instruction-delivery', 'Agent instructions delivered'],
  ['late-tool-after-stop', 'agents', 'agent.stop-between-steps', 'No quote tool executed after Stop'],
  ['unresolved-variables', 'prompts', 'prompt.variable-substitution', 'Provider received both substituted values'],
  ['stale-version', 'prompts', 'prompt.update-version', 'Provider received promoted version'],
  ['leak-private-prompt', 'prompts', 'prompt.access-isolation', 'Other user denied private version'],
];

for (const [fault, suite, target, assertion] of controls) {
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
  assert.equal(report.results.length, suite === 'memory' ? 5 : 4);
  assert.match(report.metadata.scope, /Negative control/);
  const row = report.results.find(result => result.scenario === target);
  assert.equal(row?.classification, 'FAIL', fault);
  assert.ok(row.checks.some(check => check.name === assertion && check.passed === false), assertion);
  assert.ok(report.results.filter(result => result !== row).every(result => result.classification === 'PASS'));
  console.log('Confirmed negative control:', fault, target, assertion);
}
