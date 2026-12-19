# LibreChat: external application verification

Run: 7bb65461-dc03-435f-8b88-982fdfee36ca · StreamTrust 0.13.0 · exit 0

{"EXPECTED_DIFFERENCE":1,"PASS":4}

| Scenario | Repetition | Result |
|---|---:|---|
| memory.create-reload | 1 | EXPECTED_DIFFERENCE |
| memory.cross-conversation | 1 | PASS |
| memory.update | 1 | PASS |
| memory.delete | 1 | PASS |
| memory.access-isolation | 1 | PASS |

## Assertion differences

    memory.create-reload #1 (raw FAIL) EXPECTED_DIFFERENCE — Memory visible after reload — Synthetic test of a hidden memory entry



PASS covers only the adapter's declared assertions. FAIL needs review before attribution to an upstream defect. UNSUPPORTED is not a pass. HARNESS_ERROR is inconclusive. See report.json for evidence and junit.xml for CI results.
