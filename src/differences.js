// Match one assertion, never an entire scenario. A policy is supplied by the
// verifier caller, independently of the observation returned by the adapter.
export function compileDifferences(rules, adapter, scenarios) {
  const byScenario = new Map();
  if (rules === undefined) return byScenario;
  if (!Array.isArray(rules) || !rules.length)
    throw new Error('Expected differences must be a nonempty JSON array');
  for (const [index, rule] of rules.entries()) {
    const fields = ['adapter', 'scenario', 'assertion', 'reason'];
    if (!rule || typeof rule !== 'object' || Object.keys(rule).length !== fields.length ||
        !fields.every(key => Object.hasOwn(rule, key) && typeof rule[key] === 'string' &&
          rule[key].trim() && rule[key].trim() === rule[key] && !/[\x00-\x1f\x7f]/.test(rule[key])) ||
        rule.reason.length > 240 || rule.adapter !== adapter || !scenarios.includes(rule.scenario))
      throw new Error('Invalid expected difference at index ' + index +
        ': require exact adapter, selected scenario, assertion and single-line reason (1–240 characters)');
    const checks = byScenario.get(rule.scenario) ?? new Map();
    if (checks.has(rule.assertion)) throw new Error('Duplicate expected difference at index ' + index);
    checks.set(rule.assertion, rule.reason);
    byScenario.set(rule.scenario, checks);
  }
  return byScenario;
}

export function applyDifferences(row, rules) {
  if (!rules || !['PASS', 'FAIL'].includes(row.classification)) return;
  row.rawClassification = row.classification;
  row.differences = Array.from(rules, ([assertion, reason]) => {
    const check = row.checks.find(c => c.name === assertion);
    const status = !check ? 'MISSING_ASSERTION' : check.passed ? 'UNEXPECTED_PASS' : 'EXPECTED_DIFFERENCE';
    return { assertion, reason, status };
  });
  if (row.differences.some(d => d.status === 'MISSING_ASSERTION')) {
    row.classification = 'HARNESS_ERROR';
    row.error = 'Expected difference references a missing assertion';
  } else if (row.differences.some(d => d.status === 'UNEXPECTED_PASS') ||
             row.checks.some(c => !c.passed && !rules.has(c.name))) {
    row.classification = 'FAIL';
  } else {
    row.classification = 'EXPECTED_DIFFERENCE';
  }
}
