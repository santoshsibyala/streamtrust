import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExternal } from '../src/index.js';
import {
  evaluate,
  evaluateMulti,
  faultScenario,
  multiScenario,
  singleScenario,
  validateFault,
  targets,
} from '../examples/ragflow/checks.mjs';
import { observeRequest, multiAnswer } from '../examples/ragflow/fixture.mjs';

import { profile, savedAnswers } from '../examples/ragflow/compat.mjs';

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

function multiSample() {
  const sources = ['Apollo-774', 'Boreal-991', 'Cygnus-128', 'Draco-563'].map((code) => ({
    code,
    id: code + '-id',
    text: 'The launch code for the orbital test is ' + code + '.',
  }));
  // The first retrieval order differs from chunk creation order.
  const after = [[sources[1], sources[0]], [sources[2], sources[3]]].map(([first, second], i) => ({
    id: 'turn-' + i,
    text: [
      `The first cited launch code is ${second.code}. [ID:1]`,
      `The second cited launch code is ${first.code}. [ID:0]`,
      `The repeated launch code is ${second.code}. [ID:1]`,
    ].join('\n\n'),
    refs: [first, second].map(({ id, text }) => ({ id, text })),
  }));
  const browser = {
    markerCount: 6,
    groupSizes: [3, 3],
    visibleAnswers: after.flatMap((row) => row.text.split('\n\n').map((line) =>
      line.replace('[ID:1]', '[2]').replace('[ID:0]', '[1]'),
    )),
    previews: [0, 1, 0, 3, 2, 3].map((i) => sources[i].text),
  };
  return {
    sources,
    before: structuredClone(after.slice(0, 1)),
    after,
    reload: structuredClone(after),
    regeneratedBrowser: structuredClone(browser),
    reloadedBrowser: structuredClone(browser),
    sameSession: true,
    requests: [
      {
        chunks: [{ index: 0, code: 'Boreal-991' }, { index: 1, code: 'Apollo-774' }],
        found: ['Boreal-991', 'Apollo-774'],
      },
      {
        chunks: [{ index: 0, code: 'Cygnus-128' }, { index: 1, code: 'Draco-563' }],
        found: ['Cygnus-128', 'Draco-563'],
      },
    ],
  };
}

test('RAGFlow fixture extracts actual system prompt indices and repeats the second citation', () => {
  const { chunks, found } = observeRequest([
    { role: 'assistant', content: 'ID: 0\n└── Content:\nThe launch code for the orbital test is Cygnus-128.' },
    { role: 'user', content: 'What about Draco-563?' },
    { role: 'system', content: [
      'Knowledge:',
      'ID: 0\n├── Title: codes.txt\n└── Content:\nThe launch code for the orbital test is Boreal-991.',
      'ID: 1\n├── Title: codes.txt\n└── Content:\nThe launch code for the orbital test is Apollo-774.',
    ].join('\n\n') },
  ]);
  assert.deepEqual(chunks, multiSample().requests[0].chunks);
  assert.deepEqual(found, ['Boreal-991', 'Apollo-774']);
  assert.equal(multiAnswer(chunks), multiSample().after[0].text);
  assert.equal(multiAnswer(chunks.slice(1)), 'No two matching codes.');
});

test('RAGFlow checks out-of-order and repeated citations against the retrieval context', () => {
  const result = evaluateMulti(multiSample());
  assert.equal(classifyExternal(result), 'PASS');
  assert.doesNotMatch(JSON.stringify(result), /Apollo|Boreal|Cygnus|Draco/);
  assert.ok(Object.values(result.evidence).every((x) => ['boolean', 'number'].includes(typeof x)));
  assert.equal(faultScenario('wrong-preview'), singleScenario);
  assert.equal(faultScenario('first-chunk-preview'), multiScenario);
  assert.equal(faultScenario('hidden-preview'), multiScenario);
});

test('RAGFlow detects disabled passages anywhere in the system context', () => {
  for (const [generation, disabled] of [[0, 2], [1, 0]]) {
    const x = multiSample();
    const { chunks } = x.requests[generation];
    const content = chunks.map(({ index, code }) =>
      `ID: ${index}\n├── Title: codes.txt\n└── Content:\n${x.sources.find(s => s.code === code).text}`,
    ).concat(x.sources[disabled].text).join('\n\n');
    x.requests[generation] = observeRequest([{ role: 'system', content }]);
    assert.deepEqual(x.requests[generation].chunks, chunks);
    assert.ok(x.requests[generation].found.includes(x.sources[disabled].code));
    const result = evaluateMulti(x);
    assert.equal(classifyExternal(result), 'FAIL');
    assert.deepEqual(result.checks.filter(c => !c.passed).map(c => c.name), [
      'Only the enabled pair reached each generation at distinct indices',
    ]);
  }
});

test('RAGFlow detects all reloaded previews resolving to the first retrieved chunk independently of saved references', () => {
  const x = multiSample();
  x.reloadedBrowser.previews = [1, 1, 1, 2, 2, 2].map((i) => x.sources[i].text);
  const result = evaluateMulti(x);
  validateFault('first-chunk-preview');
  assert.equal(classifyExternal(result), 'FAIL');
  assert.deepEqual(result.checks.filter((c) => !c.passed).map((c) => c.name), [targets['first-chunk-preview']]);
});

test('RAGFlow detects a reloaded preview that never becomes visible', () => {
  const x = multiSample();
  x.reloadedBrowser.previews[0] = '';
  validateFault('hidden-preview');
  const result = evaluateMulti(x);
  assert.equal(classifyExternal(result), 'FAIL');
  assert.deepEqual(result.checks.filter(c => !c.passed).map(c => c.name), [targets['hidden-preview']]);
});

test('RAGFlow rejects corrupt multi-citation mappings, missing repetitions and display numbers', () => {
  for (const change of [
    (x) => { x.before[0].refs.reverse(); },
    (x) => { x.after[1].refs.reverse(); },
    (x) => { x.reload[0].refs.reverse(); },
    (x) => {
      x.before[0].refs.reverse();
      x.after[0].refs.reverse();
      x.reload[0].refs.reverse();
      for (const browser of [x.regeneratedBrowser, x.reloadedBrowser])
        browser.previews.splice(0, 3, ...[1, 0, 1].map((i) => x.sources[i].text));
    },
    (x) => { x.reload[1].refs[1].text = 'wrong'; },
    (x) => { x.requests[0].chunks[1].index = 0; },
    (x) => { x.requests[1].chunks[0].code = x.sources[0].code; },
    (x) => { x.requests[1].chunks.push(x.requests[0].chunks[0]); },
    (x) => { delete x.requests[0].found; },
    (x) => { x.requests[1].found = ['Cygnus-128', 'Cygnus-128']; },
    (x) => { x.reloadedBrowser.markerCount--; x.reloadedBrowser.visibleAnswers.pop(); x.reloadedBrowser.previews.pop(); },
    (x) => { x.reloadedBrowser.groupSizes = [6]; },
    (x) => { x.reloadedBrowser.visibleAnswers[2] = x.reloadedBrowser.visibleAnswers[2].replace('[2]', '[3]'); },
    (x) => { x.regeneratedBrowser.previews[0] = x.sources[1].text; },
  ]) {
    const x = multiSample();
    change(x);
    assert.equal(classifyExternal(evaluateMulti(x)), 'FAIL');
  }
});


test('RAGFlow releases select pinned images and matching Compose services', () => {
  const current = profile();
  const legacy = profile('v0.27.2');
  assert.equal(current.version, 'v1.1.0');
  assert.ok(current.services.includes('kvrocks'));
  assert.ok(legacy.services.includes('redis'));
  assert.notEqual(current.image, legacy.image);
  for (const pin of [current, legacy]) {
    assert.match(pin.image, /@sha256:[a-f0-9]{64}$/);
    assert.match(pin.revision, /^[a-f0-9]{40}$/);
  }
  assert.throws(() => profile('latest'), /STREAMTRUST_RAGFLOW_VERSION/);
  assert.ok(legacy.marker.test('Fig. 2'));
  assert.equal(legacy.normalize('Fig. 2 Fig. 1 Fig. 2'), '[2] [1] [2]');
  assert.equal(current.normalize('Fig. 2'), 'Fig. 2');
});

test('legacy saved answers exclude the greeting and use per-answer references', () => {
  const answer = id => ({role: 'assistant', id, content: id});
  const ref = id => ({chunks: [{id, content: id}]});
  const session = {
    messages: [answer('welcome'), {role: 'user'}, answer('first'),
      {...answer('second'), reference: ref('direct')}],
    reference: [ref('original'), ref('wrong')],
  };
  const results = savedAnswers(session, 'v0.27.2');
  assert.deepEqual(results.map(r => [r.id, r.refs[0].id]), [['first', 'original'], ['second', 'direct']]);
  assert.equal(savedAnswers(session, 'v1.1.0')[1].refs, undefined);
  session.messages[2].reference = {chunks: []};
  assert.deepEqual(savedAnswers(session, 'v0.27.2')[0].refs, []);
  session.messages.shift();
  assert.throws(() => savedAnswers(session, 'v0.27.2'), /prologue/);
});
