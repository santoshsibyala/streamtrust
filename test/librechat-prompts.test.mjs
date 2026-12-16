import test from 'node:test';
import assert from 'node:assert/strict';
import { selectedScenarios, validateFault } from '../examples/librechat/agent-checks.mjs';
import { denied, matchesTurn } from '../examples/librechat/prompt-checks.mjs';

test('fixture faults require a known target in the selected suites', () => {
  const prompts = selectedScenarios('prompts');
  validateFault(prompts, undefined);
  for (const fault of ['unresolved-variables', 'stale-version', 'leak-private-prompt']) {
    validateFault(prompts, fault);
    validateFault(selectedScenarios('all'), fault);
    assert.throws(() => validateFault(selectedScenarios('chat'), fault));
  }
  assert.throws(() => validateFault(prompts, 'duplicate-ticket'));
  assert.throws(() => validateFault(prompts, 'unknown'));
});

test('prompt checks are opt-in and included once in all', () => {
  const prompts = [
    'prompt.create-reload',
    'prompt.variable-substitution',
    'prompt.update-version',
    'prompt.access-isolation',
  ];
  assert.deepEqual(selectedScenarios('prompts'), prompts);
  assert.deepEqual(
    selectedScenarios('all').filter((s) => s.startsWith('prompt.')),
    prompts,
  );
  assert.equal(selectedScenarios('chat,prompts').length, 8);
  assert.throws(() => selectedScenarios('prompts,prompts'));
});

test('only the exact latest user turn proves prompt delivery', () => {
  const expected = 'Summarize Acme with priority High.';
  const matches = (content) =>
    matchesTurn(
      {
        messages: [
          { role: 'system', content: expected },
          { role: 'user', content: expected },
          { role: 'user', content },
        ],
      },
      expected,
    );
  assert.ok(matches(expected));
  assert.ok(matches([{ type: 'text', text: expected }]));
  for (const value of [
    'Summarize {{customer_name}} with priority High.',
    'Summarize High with priority Acme.',
    'Previous version',
    expected + ' stale',
    [
      { type: 'text', text: expected },
      { type: 'text', text: 'extra' },
    ],
    null,
  ])
    assert.equal(matches(value), false);
  assert.equal(
    matchesTurn(
      { messages: [{ role: 'assistant', content: expected }] },
      expected,
    ),
    false,
  );
});

test('an expired session or broken endpoint cannot prove isolation', () => {
  for (const status of [200, 302, 401, 429, 500])
    assert.equal(denied(status), false);
  for (const status of [403, 404]) assert.equal(denied(status), true);
});
