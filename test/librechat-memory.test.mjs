import test from 'node:test';
import assert from 'node:assert/strict';
import {
  selectedScenarios,
  validateFault,
} from '../examples/librechat/agent-checks.mjs';
import {
  matchesMemory,
  memoryEvidence,
} from '../examples/librechat/memory-checks.mjs';

test('memory is opt-in and each fixture fault requires its target', () => {
  const names = selectedScenarios('memory');
  assert.deepEqual(names, [
    'memory.create-reload',
    'memory.cross-conversation',
    'memory.update',
    'memory.delete',
    'memory.access-isolation',
  ]);
  assert.deepEqual(
    selectedScenarios('all').filter((n) => n.startsWith('memory.')),
    names,
  );
  assert.equal(selectedScenarios('chat,memory').length, 9);
  assert.throws(() => selectedScenarios('memory,memory'));
  validateFault(['memory.access-isolation'], 'db-leak-memory');
  assert.throws(() => validateFault(['memory.update'], 'db-leak-memory'));
  [
    'lost-memory',
    'missing-memory',
    'stale-memory',
    'deleted-memory',
    'leak-private-memory',
  ].forEach((fault, i) => {
    validateFault([names[i]], fault);
    assert.throws(() =>
      validateFault(
        names.filter((n) => n !== names[i]),
        fault,
      ),
    );
  });
});

test('one current row is required and deletion requires the key to be absent', () => {
  const current = { key: 'preferences', value: 'current' };
  const old = { ...current, value: 'old' };
  assert.ok(matchesMemory([current], current.key, current.value));
  for (const rows of [[], [old], [current, old], [current, current]])
    assert.equal(matchesMemory(rows, current.key, current.value), false);
  assert.equal(matchesMemory([current], current.key), false);
  assert.ok(matchesMemory([current], 'absent'));
});

test('only instructions prove delivery and forbidden values fail anywhere in the request', () => {
  for (const role of ['system', 'developer', 'user', 'assistant', 'tool']) {
    const messages = [{ role, content: [{ type: 'text', text: 'expected' }] }];
    assert.deepEqual(memoryEvidence({ messages }, 'expected', 'secret'), {
      present: ['system', 'developer'].includes(role),
      absent: true,
    });
    assert.equal(
      memoryEvidence({ messages, metadata: 'secret' }, 'expected', 'secret')
        .absent,
      false,
    );
    assert.equal(
      memoryEvidence({ messages }, 'other', 'expected').absent,
      false,
    );
  }
});
