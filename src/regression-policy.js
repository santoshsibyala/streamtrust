// Only explicitly reviewed, non-worsening failures may be carried forward.
export function applyRegressionPolicy(result, policy) {
  if (
    !policy ||
    Object.keys(policy).sort().join(',') !== 'allowExisting,version' ||
    policy.version !== 1 ||
    !Array.isArray(policy.allowExisting)
  )
    throw Error('Expected a version 1 policy with allowExisting');
  const selected = new Map();
  for (const rule of policy.allowExisting) {
    if (
      !rule ||
      Object.keys(rule).sort().join(',') !== 'assertion,reason,scenario' ||
      ![rule.scenario, rule.assertion, rule.reason].every(
        (v) => typeof v === 'string' && v.trim(),
      )
    )
      throw Error('Expected scenario, assertion and reason');
    const row = result.scenarios.find((s) => s.scenario === rule.scenario);
    const change = row?.changes.find(
      (c) =>
        c.assertion === rule.assertion && c.kind === 'FAIL' && c.baseline > 0,
    );
    if (!change || selected.has(change))
      throw Error('Unknown or duplicate baseline failure in regression policy');
    selected.set(change, rule.reason);
  }
  const scenarios = result.scenarios.map((s) => {
    const allowed = s.changes.filter(
      (c) => selected.has(c) && c.candidate > 0 && c.candidate <= c.baseline,
    );
    const waived =
      allowed.length > 0 &&
      s.candidateBlocked <= s.baselineBlocked &&
      s.changes.every((c) => !c.candidate || allowed.includes(c)) &&
      ['PERSISTING_FAILURE', 'IMPROVEMENT'].includes(s.outcome);
    return {
      ...s,
      blockedByPolicy: s.candidateBlocked > 0 && !waived,
      carried: waived
        ? allowed.map((c) => ({
            assertion: c.assertion,
            reason: selected.get(c),
          }))
        : [],
    };
  });
  return {
    ...result,
    scenarios,
    policyVersion: 1,
    exitCode: Number(scenarios.some((s) => s.blockedByPolicy)),
  };
}
