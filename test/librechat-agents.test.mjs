import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { selectedScenarios } from '../examples/librechat/agent-checks.mjs';

test('LibreChat selects only requested suites and rejects ambiguous selections', () => {
  assert.deepEqual(selectedScenarios('chat'), ['persistence', 'cancellation', 'regeneration', 'error-retry']);
  assert.equal(new Set(selectedScenarios('all')).size, 12);
  assert.equal(selectedScenarios('agents,mcp').length, 8);
  assert.ok(selectedScenarios('mcp').every(name => name.startsWith('mcp.')));
  for (const bad of ['', 'agents,agents', 'all,mcp', 'unknown', 'constructor'])
    assert.throws(() => selectedScenarios(bad));
});

test('stdio fixture records duplicates and fails only the first recovery attempt per key', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'streamtrust-mcp-'));
  const ledger = join(folder, 'calls.jsonl');
  try {
    await writeFile(ledger, '');
    const keys = ['recover-one','recover-one','recover-two','test-one','test-one'];
    const requests = keys.map((key, id) => JSON.stringify({
      jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: id < 3 ? 'lookup' : 'ticket', arguments: { key } },
    }));
    const script = fileURLToPath(new URL('../examples/librechat/fixture-mcp.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script,ledger], {
      input: requests.join('\n') + '\n', encoding: 'utf8', timeout: 5000,
    });
    assert.equal(result.status, 0);
    const responses = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(responses.map(r => r.result.isError), [true,false,true,false,false]);
    const calls = (await readFile(ledger,'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(calls.map(call => call.args.key), keys);
    assert.equal(calls.filter(call => call.name === 'ticket').length, 2);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
