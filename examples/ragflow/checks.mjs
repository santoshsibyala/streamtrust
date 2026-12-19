export const targets = {
  "stale-answer": "Regenerated answer uses the newly enabled passage",
  "wrong-chunk": "Reloaded citations retain their original chunk IDs",
  "wrong-preview": "Each citation preview shows its original passage",
};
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
