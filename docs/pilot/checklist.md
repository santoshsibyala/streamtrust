# LibreChat upgrade checklist

Release owner __________  Date __________  Expected behavior after Stop __________

## Before the run
- [ ] Choose one patched workflow and write what should survive a reload.
- [ ] Record baseline and candidate commit SHAs. Use separate clean builds without application credentials. Review build scripts.
- [ ] Hold CLI, browser, suite and repetitions constant. Unset STREAMTRUST_FIXTURE_FAULT.
- [ ] Choose chat first. Add agents, mcp, prompts, memory, schedules or effects on both builds as needed.

## Compare
- [ ] Run three repetitions per scenario on each build. Keep separate reports. Check metadata.commit against each selected SHA.
- [ ] Check complete, suiteErrors and exitCode in report.json. Record setup time separately from verification time.
- [ ] For chat, inspect the persisted reply, stopped partial, original and regenerated branches, and saved error before Retry.

| Record | Baseline | Candidate |
|---|---|---|
| Revision and suite | | |
| PASS / FAIL / UNSUPPORTED / HARNESS_ERROR | | |
| Exit code and runtime | | |
| Report location | | |

## Decide
- [ ] Both pass → continue release checks, including any migrations and production-specific tests.
- [ ] Candidate alone fails → hold the affected change for review. Save the first failure, reproduce manually and check intended behavior.
- [ ] Both fail or only the baseline fails → investigate the baseline and confirm the comparison is valid.
- [ ] Missing coverage or setup error → mark inconclusive. Repair setup or document the uncovered risk.
- [ ] Review reports for sensitive details before sharing. Keep private logs local.

Decision and reason __________  Follow-up owner __________  Retest date __________
