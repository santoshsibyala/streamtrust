# LibreChat: external application verification

Run: daaa60b2-1e1a-4f09-82b5-52c6d8867364 · StreamTrust 0.10.0 · exit 0

{"PASS":12}

| Scenario | Repetition | Result |
|---|---:|---|
| persistence | 1 | PASS |
| cancellation | 1 | PASS |
| regeneration | 1 | PASS |
| error-retry | 1 | PASS |
| persistence | 2 | PASS |
| cancellation | 2 | PASS |
| regeneration | 2 | PASS |
| error-retry | 2 | PASS |
| persistence | 3 | PASS |
| cancellation | 3 | PASS |
| regeneration | 3 | PASS |
| error-retry | 3 | PASS |



PASS covers only the adapter's declared assertions. FAIL needs review before attribution to an upstream defect. UNSUPPORTED is not a pass. HARNESS_ERROR is inconclusive. See report.json for evidence and junit.xml for CI results.
