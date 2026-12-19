export const targets = {
  "stale-answer": "Regenerated answer uses the newly enabled passage",
  "wrong-chunk": "Reloaded citations retain their original chunk IDs",
  "wrong-preview": "Each citation preview shows its original passage",
  "first-chunk-preview": "Each reloaded citation preview shows its original passage",
  "hidden-preview": "Each reloaded citation preview shows its original passage",
};
export const singleScenario = "citation.regenerate-reload";
export const multiScenario = "citation.multi-regenerate-reload";
export function faultScenario(fault) {
  return fault === "first-chunk-preview" || fault === "hidden-preview"
    ? multiScenario
    : singleScenario;
}
export function validateFault(fault) {
  if (fault && !Object.hasOwn(targets, fault))
    throw Error("Unknown RAGFlow fixture fault");
}
export function evaluate({
  sources,
  before,
  after,
  reload,
  previews,
  visibleAnswers,
  sameSession,
  requests,
  markerCount,
}) {
  const checks = [];
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const answer = (row, i) =>
    row?.text === "The launch code is " + sources[i].code + ". [ID:0]";
  const ref = (row, i) =>
    row?.refs?.length === 1 &&
    row.refs[0].id === sources[i].id &&
    row.refs[0].text === sources[i].text;
  const pair = (rows, fn) => rows.length === 2 && rows.every(fn);
  check(
    "Only the enabled passage reached each generation",
    requests.length === 2 &&
      requests[0].apollo &&
      !requests[0].boreal &&
      !requests[1].apollo &&
      requests[1].boreal,
  );
  check(
    "First answer and citation saved before Regenerate",
    before.length === 1 && answer(before[0], 0) && ref(before[0], 0),
  );
  check(
    "Original turn retained and new turn distinct",
    after.length === 2 &&
      after[0].id === before[0]?.id &&
      after[0].id !== after[1].id &&
      answer(after[0], 0),
  );
  check(targets["stale-answer"], answer(after[1], 1));
  check(
    "Both citations saved with the expected IDs and passages",
    pair(after, ref),
  );
  check(
    "Same session and both turns restored in order",
    sameSession &&
      pair(
        reload,
        (row, i) => row.id === after[i]?.id && row.text === after[i]?.text,
      ),
  );
  check(
    targets["wrong-chunk"],
    pair(
      reload,
      (row, i) => row.refs?.length === 1 && row.refs[0].id === sources[i].id,
    ),
  );
  check(
    "Reloaded citation passages match source text",
    pair(reload, (row, i) => row.refs?.[0]?.text === sources[i].text),
  );
  check(
    "Each marker belongs to its saved answer",
    pair(
      visibleAnswers,
      (text, i) => text === reload[i]?.text?.replace("[ID:0]", "[1]"),
    ),
  );
  check(
    targets["wrong-preview"],
    markerCount === 2 && pair(previews, (text, i) => text === sources[i].text),
  );
  return {
    checks,
    evidence: {
      generations: requests.length,
      answersBefore: before.length,
      answersAfter: after.length,
      answersReloaded: reload.length,
      markerCount,
      sameSession,
    },
  };
}

export function evaluateMulti({
  sources,
  before,
  after,
  reload,
  regeneratedBrowser,
  reloadedBrowser,
  sameSession,
  requests,
}) {
  const checks = [];
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const expected = [0, 1].map((generation) => {
    const chunks = requests[generation]?.chunks ?? [];
    return [0, 1].map((index) =>
      sources.find((source) => source.code === chunks.find((c) => c.index === index)?.code),
    );
  });
  const paragraphs = expected.map(([first, second]) => [
    "The first cited launch code is " + second?.code + ". [ID:1]",
    "The second cited launch code is " + first?.code + ". [ID:0]",
    "The repeated launch code is " + second?.code + ". [ID:1]",
  ]);
  const answer = (row, i) => row?.text === paragraphs[i].join("\n\n");
  const refs = (row, i, field) =>
    row?.refs?.length === 2 &&
    expected[i].every((source, index) =>
      source && row.refs[index]?.[field] === source[field],
    );
  const pair = (rows, fn) => rows.length === 2 && rows.every(fn);
  check(
    "Only the enabled pair reached each generation at distinct indices",
    sources.length === 4 && requests.length === 2 && expected.every((pair, i) =>
      requests[i].chunks?.length === 2 &&
      requests[i].found?.length === 2 &&
      new Set(pair).size === 2 &&
      pair.every((source) =>
        sources.slice(i * 2, i * 2 + 2).includes(source) &&
        requests[i].found.includes(source.code),
      ),
    ),
  );
  check(
    "First multi-citation answer and references saved before Regenerate",
    before.length === 1 && answer(before[0], 0) &&
      refs(before[0], 0, "id") && refs(before[0], 0, "text"),
  );
  check(
    "Original multi-citation turn retained and new turn distinct",
    after.length === 2 && after[0].id === before[0]?.id &&
      after[0].id !== after[1].id && answer(after[0], 0),
  );
  check("Regenerated answer cites the newly enabled pair in order 1, 0, 1", answer(after[1], 1));
  check(
    "Both answers save chunk IDs and passages in retrieval order",
    pair(after, (row, i) => refs(row, i, "id") && refs(row, i, "text")),
  );
  check(
    "Same session and both multi-citation turns restored in order",
    sameSession && pair(reload, (row, i) =>
      row.id === after[i]?.id && row.text === after[i]?.text,
    ),
  );
  check("Reloaded multi-citation chunk IDs match retrieval order", pair(reload, (row, i) => refs(row, i, "id")));
  check("Reloaded multi-citation passages match source text", pair(reload, (row, i) => refs(row, i, "text")));

  const visible = paragraphs.flatMap((lines) => lines.map((line) =>
    line.replace(/\[ID:(\d+)\]/, (_, index) => `[${Number(index) + 1}]`),
  ));
  const passages = expected.flatMap(([first, second]) => [second?.text, first?.text, second?.text]);
  const markersMatch = (browser) =>
    browser.markerCount === 6 &&
    browser.groupSizes.length === 2 &&
    browser.groupSizes.every((size) => size === 3) &&
    browser.visibleAnswers.length === 6 &&
    browser.visibleAnswers.every((text, i) => text === visible[i]);
  const previewsMatch = (browser) =>
    browser.previews.length === 6 &&
    browser.previews.every((text, i) => !!passages[i] && text === passages[i]);
  check("Regenerated answers show all six markers in order 2, 1, 2 per answer", markersMatch(regeneratedBrowser));
  check("Each regenerated citation preview shows its original passage", previewsMatch(regeneratedBrowser));
  check("Reloaded answers show all six markers in order 2, 1, 2 per answer", markersMatch(reloadedBrowser));
  check(targets["first-chunk-preview"], previewsMatch(reloadedBrowser));
  return {
    checks,
    evidence: {
      generations: requests.length,
      answersBefore: before.length,
      answersAfter: after.length,
      answersReloaded: reload.length,
      markersAfter: regeneratedBrowser.markerCount,
      markersReloaded: reloadedBrowser.markerCount,
      sameSession,
    },
  };
}
