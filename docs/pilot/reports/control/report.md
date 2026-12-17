# LibreChat: external application verification

Run: 4bff6c0f-9e14-4741-8182-b3340fde96ea · StreamTrust 0.10.0 · exit 1

{"PASS":4,"FAIL":1}

| Scenario | Repetition | Result |
|---|---:|---|
| schedule.create-reload | 1 | PASS |
| schedule.execute | 1 | PASS |
| schedule.pause-resume | 1 | PASS |
| schedule.delete | 1 | PASS |
| schedule.duplicate-execution | 1 | FAIL |



PASS covers only the adapter's declared assertions. FAIL needs review before attribution to an upstream defect. UNSUPPORTED is not a pass. HARNESS_ERROR is inconclusive. See report.json for evidence and junit.xml for CI results.
