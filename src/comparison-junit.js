// A failed gate must remain visible even for an unsupported candidate.
const xml = (value) =>
  String(value)
    .replace(
      /[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,
      '',
    )
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');

export function comparisonJUnit(result) {
  let failures = 0,
    skipped = 0;
  const cases = result.scenarios.map((row) => {
    const blocked = row.blockedByPolicy ?? row.candidateBlocked > 0;
    let child = '';
    if (blocked) {
      failures++;
      child =
        '<failure message="' +
        xml(row.outcome) +
        '">' +
        row.candidateBlocked +
        ' blocked repetitions</failure>';
    } else if (
      row.candidateBlocked ||
      row.candidateExpected === result.repetitions
    ) {
      skipped++;
      child = '<skipped message="Reviewed exception"/>';
    }
    return (
      '<testcase classname="' +
      xml(result.adapter) +
      '" name="' +
      xml(row.scenario) +
      '">' +
      child +
      '</testcase>'
    );
  });
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="StreamTrust comparison" tests="' +
    cases.length +
    '" failures="' +
    failures +
    '" errors="0" skipped="' +
    skipped +
    '">\n' +
    cases.join('\n') +
    '\n</testsuite>\n'
  );
}
