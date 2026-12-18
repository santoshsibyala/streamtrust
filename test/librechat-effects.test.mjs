import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { agentConfig, selectedScenarios, validateFault } from '../examples/librechat/agent-checks.mjs';
import { effectFaults, events, tickets, trace } from '../examples/librechat/effect-store.mjs';

test('Side effects require explicit selection and faults are scoped', () => {
  const effects = selectedScenarios('effects');
  assert.equal(effects.length, 5);
  assert.ok(effects.every(s => !selectedScenarios('agents,mcp,chat').includes(s)));
  assert.doesNotMatch(agentConfig('', 'ledger'), /delivery:/);
  assert.match(agentConfig('', 'ledger', true), /delivery:[\s\S]*timeout: 2000/);
  for (const [fault, scenario] of Object.entries(effectFaults)) {
    validateFault([scenario], fault);
    assert.throws(() => validateFault(effects.filter(s => s !== scenario), fault));
  }
});

const script = fileURLToPath(new URL('../examples/librechat/fixture-mcp.mjs', import.meta.url));
function call(ledger, key, fault = '') {
  return spawnSync(process.execPath, [script, ledger, fault], {
    encoding: 'utf8', timeout: 5000,
    input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'ticket', arguments: { key } } }) + '\n',
  });
}

for (const [fault, scenario] of Object.entries(effectFaults)) {
  test(scenario + ' commits before acknowledgment and detects ' + fault, async t => {
    const folder = await mkdtemp(join(tmpdir(), 'st-effects-'));
    t.after(() => rm(folder, { force: true, recursive: true }));
    const ledger = join(folder, 'calls');
    const gated = scenario.includes('disconnect');
    const crash = scenario === 'mcp.crash-after-commit';
    for (const inject of ['', fault]) {
      const key = scenario + ':' + (inject || 'normal');
      if (gated) trace(ledger,'release',key);
      const first = call(ledger,key,inject);
      assert.equal(first.status, crash ? 1 : 0, first.stderr);
      const ids = await tickets(ledger,key);
      assert.equal(ids.length, inject && fault !== 'unsafe-retry' ? 2 : 1);
      const stages = events(ledger).filter(e => e.key === key).map(e => e.stage);
      if (gated) assert.match(first.stdout,/ticket-number-\d+-ok/);
      else {
        assert.equal(first.stdout,'');
        assert.deepEqual(stages,['handler','commit',crash ? 'exit' : 'withheld']);
      }
      if (fault === 'unsafe-retry') {
        const second = call(ledger,key,inject);
        assert.equal(second.status,0);
        const after = await tickets(ledger,key);
        assert.equal(after.length,inject ? 2 : 1);
        assert.ok(second.stdout.includes('ticket-number-' + after.at(-1) + '-ok'));
      }
    }
  });
}
