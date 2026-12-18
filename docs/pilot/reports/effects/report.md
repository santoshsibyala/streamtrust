# LibreChat: external application verification

Run: cf85805f-bea6-42b4-a73f-c79e7d6f8f37 · StreamTrust 0.11.0 · exit 0

{"PASS":15}

| Scenario | Repetition | Result |
|---|---:|---|
| mcp.disconnect-during-execution | 1 | PASS |
| mcp.complete-while-disconnected | 1 | PASS |
| mcp.lost-acknowledgment | 1 | PASS |
| mcp.idempotent-retry | 1 | PASS |
| mcp.crash-after-commit | 1 | PASS |
| mcp.disconnect-during-execution | 2 | PASS |
| mcp.complete-while-disconnected | 2 | PASS |
| mcp.lost-acknowledgment | 2 | PASS |
| mcp.idempotent-retry | 2 | PASS |
| mcp.crash-after-commit | 2 | PASS |
| mcp.disconnect-during-execution | 3 | PASS |
| mcp.complete-while-disconnected | 3 | PASS |
| mcp.lost-acknowledgment | 3 | PASS |
| mcp.idempotent-retry | 3 | PASS |
| mcp.crash-after-commit | 3 | PASS |



PASS covers only the adapter's declared assertions. FAIL needs review before attribution to an upstream defect. UNSUPPORTED is not a pass. HARNESS_ERROR is inconclusive. See report.json for evidence and junit.xml for CI results.
