# LibreChat: external application verification

Run: 6be80cbb-7fd8-44d2-88d9-7738af239116 · StreamTrust 0.10.0 · exit 0

{"PASS":5}

| Scenario | Repetition | Result |
|---|---:|---|
| schedule.create-reload | 1 | PASS |
| schedule.execute | 1 | PASS |
| schedule.pause-resume | 1 | PASS |
| schedule.delete | 1 | PASS |
| schedule.duplicate-execution | 1 | PASS |



PASS covers only the adapter's declared assertions. FAIL needs review before attribution to an upstream defect. UNSUPPORTED is not a pass. HARNESS_ERROR is inconclusive. See report.json for evidence and junit.xml for CI results.
