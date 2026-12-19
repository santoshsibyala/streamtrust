import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExternal } from '../src/index.js';
import {
  evaluate,
  validateFault,
  targets,
} from '../examples/ragflow/checks.mjs';

function sample() {
  const sources = ['Alpha', 'Beta'].map((code) => ({
    code,
    id: code + '-id',
    text: code + '-text',
  }));
  const after = sources.map((s) => ({
    id: s.code + '-turn',
    text: 'The launch code is ' + s.code + '. [ID:0]',
    refs: [{ id: s.id, text: s.text }],
  }));
  return {
    sources,
    before: structuredClone(after.slice(0, 1)),
    after,
    reload: structuredClone(after),
    visibleAnswers: after.map((r) => r.text.replace('[ID:0]', '[1]')),
    previews: sources.map((s) => s.text),
    markerCount: 2,
    sameSession: true,
    requests: [
      { apollo: true, boreal: false },
      { apollo: false, boreal: true },
    ],
  };
}

test('RAGFlow checks both saved citations and previews without disclosing the fixture', () => {
  const result = evaluate(sample());
  assert.equal(classifyExternal(result), 'PASS');
  assert.doesNotMatch(JSON.stringify(result), /Alpha|Beta/);
  assert.ok(
    Object.values(result.evidence).every((x) =>
      ['boolean', 'number'].includes(typeof x),
    ),
  );
  assert.throws(() => validateFault('unknown'));
  validateFault('');
});

for (const [fault, change] of Object.entries({
  'wrong-chunk': (x) => {
    x.reload[0].refs[0].id = x.sources[1].id;
  },
  'wrong-preview': (x) => x.previews.reverse(),
  'stale-answer': (x) => {
    x.after[1].text = x.reload[1].text = x.after[0].text;
    x.visibleAnswers[1] = x.visibleAnswers[0];
  },
}))
  test('RAGFlow detects ' + fault, () => {
    validateFault(fault);
    const x = sample();
    change(x);
    const result = evaluate(x);
    assert.equal(classifyExternal(result), 'FAIL');
    assert.deepEqual(
      result.checks.filter((c) => !c.passed).map((c) => c.name),
      [targets[fault]],
    );
  });

test('RAGFlow rejects missing history, extra generations and incorrect passages', () => {
  for (const change of [
    (x) => x.visibleAnswers.reverse(),
    (x) => x.before.pop(),
    (x) => x.reload.shift(),
    (x) => x.requests.push(x.requests[0]),
    (x) => {
      x.reload[1].refs[0].text = 'wrong';
    },
    (x) => {
      x.sameSession = false;
    },
    (x) => {
      x.after[0].refs = [];
    },
  ]) {
    const x = sample();
    change(x);
    assert.equal(classifyExternal(evaluate(x)), 'FAIL');
  }
});
