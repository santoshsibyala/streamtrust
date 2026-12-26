# LibreChat CI integration

This preset runs a **built local LibreChat checkout**, native browser UI and real disposable MongoDB. A controlled OpenAI-compatible HTTP provider supplies synthetic text. No live model key or existing database is used. Four scenarios cover saved answers, Stop, regeneration branches, and retry after a provider disconnect. This is not an official LibreChat integration.

For the v0.9.0-rc1 compatibility test, use a fresh 0.21.0 adapter and set `STREAMTRUST_LIBRECHAT_COMMIT=94707095c46a8b656f3a0e37ea8829fc5dbababe` with that exact checkout. It uses `/readyz`, Settings → Memories, Automations and the owner's expanded agent view. The default checkout is unchanged. Other revisions may need different navigation.

## Optional suites

Generate a fresh adapter with StreamTrust 0.16.0. Start in an empty verification directory with Node 24 and npm 11. Keep your application checkout separate.

```sh
npm init -y
npm install --save-dev --save-exact streamtrust@0.16.0
npx --no-install streamtrust init integration --preset librechat
(cd integration && npm install && npx playwright install --with-deps chromium)
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/LibreChat"
export STREAMTRUST_LIBRECHAT_COMMIT=d4e85d2205c78413ee27d631d7e3b7313556f21d
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=effects npx --no-install streamtrust verify \
  --adapter integration/adapter.mjs --repetitions 5 --timeout-ms 900000
```

For an existing clean, built v0.8.9 checkout set the root to its absolute path and skip setup. For committed patches, set `STREAMTRUST_LIBRECHAT_COMMIT=current` instead of the pinned SHA. Choose `effects`, `schedules`, `memory`, `prompts`, `agents`, `mcp`, `chat` (default), a comma-separated combination or `all` (31 scenarios). Only the Agent, MCP and effects suites require local stdio MCP. Run one verifier per checkout. Use the same environment variable in CI.

## Compare two LibreChat builds

Use the same generated integration and two clean, built checkouts. Set
`BEFORE_ROOT` and `AFTER_ROOT` to their absolute paths. For example, compare
v0.8.9-rc1 with v0.8.9. Use a fresh report directory on each CI run.

```sh
set -eu
export STREAMTRUST_LIBRECHAT_COMMIT=current
export STREAMTRUST_LIBRECHAT_SUITES=chat,agents,mcp
run_build() {
  STREAMTRUST_LIBRECHAT_ROOT="$1" npx --no-install streamtrust verify \
    --adapter integration/adapter.mjs --repetitions 3 --timeout-ms 900000 \
    --output "reports/$2" || { code=$?; [ "$code" -eq 1 ] || exit "$code"; }
}
run_build "${BEFORE_ROOT:?}" before
run_build "${AFTER_ROOT:?}" after
npx --no-install streamtrust compare --baseline reports/before/report.json \
  --candidate reports/after/report.json --output reports/comparison
```

The preset records the actual commit for each build. Check the two SHAs in
the summary. The comparison keeps candidate failures blocking even if they also
occurred on the baseline. Run without fixture faults for a real upgrade.

## Intentional differences in patched builds

Run the CLI without rules first. If a patch deliberately hides a memory after reload, for example, confirm that the saved value is still correct. Only then consider a reviewed file such as `differences.json` for the patched checkout.

```json
[
  {
    "adapter": "LibreChat",
    "scenario": "memory.create-reload",
    "assertion": "Memory visible after reload",
    "reason": "Our compact settings panel hides saved entries after reload"
  }
]
```

```sh
STREAMTRUST_LIBRECHAT_COMMIT=current STREAMTRUST_LIBRECHAT_SUITES=memory \
  npx --no-install streamtrust verify --adapter integration/adapter.mjs \
  --expected-differences differences.json --repetitions 3 --timeout-ms 900000
```

A matching failure is `EXPECTED_DIFFERENCE` and leaves the storage assertion enforced. On stock v0.8.9 the visibility check should pass, so this example deliberately fails CI with `UNEXPECTED_PASS`. Remove the rule when the patch no longer applies. A missing selector that prevents observation remains a harness error. Rules match assertion names, so a new cause of the same failure can also match. Use a custom check when the alternative behavior itself needs validation.

StreamTrust Action v1.2.0 accepts `expected-differences: ./differences.json` under `with` when using CLI 0.13.0. The standard CI example below runs without rules. Keep policy reasons short and free of personal data and secrets because they appear in reports.

## MCP side-effect checks

Set `STREAMTRUST_LIBRECHAT_SUITES=effects` with the v0.8.9 checkout above. Generate a fresh adapter to include the new helpers. The original `mcp` suite still has four scenarios.

Each scenario requests one synthetic ticket. A local observer in the disposable LibreChat process counts outbound MCP writes and tracks browser event-stream connections. The stdio tool records handler entries and commits tickets in temporary SQLite. The verifier reads those rows independently, checks the scripted final turn in MongoDB and reloads the browser. Evidence contains counts and flags only.

| Scenario | Required observation |
| --- | --- |
| `mcp.disconnect-during-execution` | Disconnect while the handler is waiting. Reattach before releasing it. One dispatch, one ticket and one saved answer. |
| `mcp.complete-while-disconnected` | Release the handler after disconnection. Confirm the answer is saved before returning. One dispatch and one ticket. |
| `mcp.lost-acknowledgment` | Commit and withhold the result while the tool stays alive. The model receives a timeout. No automatic replay through reload. |
| `mcp.idempotent-retry` | After the same timeout, click Regenerate. Two calls with the same scripted operation key must return the original ticket on retry and leave one row. |
| `mcp.crash-after-commit` | Exit the stdio process after commit and before replying. Regenerate must either return the original ticket or report a closed transport. One row must remain. Check `recovered` separately. |

The timeout is two seconds. After a lost acknowledgment or process exit, the verifier waits three seconds after the first turn before taking the first ticket count. It waits another two seconds after a regenerated turn before reload. A new app instance isolates the next scenario after the process exit. A crash safety pass with `recovered: false` means the retry did not recover. The neutral final text comes from the scripted provider and does not claim the ticket succeeded.

The fixture supplies the stable key and implements deduplication in a SQLite transaction. A pass cannot establish exactly-once delivery for another MCP server, a real model, a longer retry window or distributed workers. No external ticket system is contacted.

For local negative controls, set `STREAMTRUST_FIXTURE_FAULT` to one of `duplicate-during-reconnect`, `duplicate-while-away`, `duplicate-after-loss`, `unsafe-retry` or `duplicate-before-crash`, in table order. The retry control disables deduplication. Each other control inserts a second ticket in the target transaction. CI requires the ticket-count assertion to fail and the four unrelated scenarios to pass. Unset the variable for normal use.

## Scheduled Chats checks

Set `STREAMTRUST_LIBRECHAT_SUITES=schedules` on the v0.8.9 checkout above. The preset enables Scheduled Chats only in a temporary configuration and uses one LibreChat process with `SCHEDULES_SINGLE_PROCESS=true`. It creates a synthetic agent and a daily UTC schedule with its next occurrence roughly twelve hours away. Writes and Run Now use LibreChat's authenticated API. Chromium checks the Scheduled chats panel. A local streaming provider supplies unique replies.

| Scenario | Required observations |
| --- | --- |
| `schedule.create-reload` | The schedule appears before and after browser reload. The API and MongoDB agree with the requested name, prompt, agent, target, time zone, cadence and enabled state. A future run is set. |
| `schedule.execute` | Run Now starts a conversation. The provider receives the prompt, the linked run succeeds and the exact completed answer is saved in MongoDB. |
| `schedule.pause-resume` | Pause disables automatic eligibility in the API and database. Manual execution succeeds while paused and leaves it disabled. Resume restores the configuration with a future run. |
| `schedule.delete` | Deletion succeeds. Read and Run Now return 404. Storage is empty or contains only an inert erasure record for duplicate-create protection. No run or matching provider call appears within 1.5 seconds. |
| `schedule.duplicate-execution` | Two creates with the same clientRequestId yield one schedule in the API and MongoDB. Two concurrent Run Now requests must start distinct conversations or return one start and one overlap conflict. After 1.5 seconds, each accepted request must have one successful run and one saved answer, with matching total provider calls. A skipped overlap is bookkeeping. |

[Run Now is allowed while paused](https://www.librechat.ai/docs/features/scheduled_chats). These checks cover manual dispatch and persisted eligibility only. They do not exercise a timer deadline, automatic suppression while paused, late retries beyond the observation window, worker restarts, Redis or multi-replica coordination. The API tests do not exercise the schedule editor or Run Now button itself.

Cleanup accepts HTTP 200 or 204. The count in `evidence.cleanup` records best-effort cleanup failures without changing the test result.

The five CI controls simulate bad observations. Set `STREAMTRUST_FIXTURE_FAULT` to one of `changed-schedule`, `missing-scheduled-answer`, `pause-ignored`, `retained-schedule` or `duplicate-schedule-run` to expect a failure in the corresponding row above. Leave it unset for normal verification.

## Memory checks

Use the fresh 0.13.0 adapter and v0.8.9 checkout above. Set `STREAMTRUST_LIBRECHAT_SUITES=memory` for these five scenarios. The temporary server enables manual personal memory. StreamTrust writes synthetic preferences through LibreChat's authenticated memory API, compares the API with MongoDB's `memoryentries` collection and drives Chromium. For model delivery it inspects requests to a scripted local provider. The user question contains no saved value.

| Scenario | Required observations |
| --- | --- |
| `memory.create-reload` | The Memories panel shows the value before and after reload. MongoDB and the API retain it. |
| `memory.cross-conversation` | Two distinct chats receive the saved ticket preference in system or developer instructions. |
| `memory.update` | Confirm delivery before editing. After editing, only the replacement is stored and supplied. The old value must be absent from the whole request. |
| `memory.delete` | Confirm delivery before deleting. The key disappears from storage and the API. The next request omits the deleted value but still receives another saved preference. |
| `memory.access-isolation` | Two signed-in users save different values under the same key. Each sees only their own value in their catalog and model request. |

These checks cover manually saved personal memories in a disposable database. They do not measure automatic extraction, semantic relevance ranking, agent-specific memory, model recall quality or deletion from prior chat history. Reports include check outcomes and counts, never the seeded values or account IDs.

The v0.8.9 memory job tests five simulated observation faults. For a local negative control, prefix the verify command with `STREAMTRUST_FIXTURE_FAULT=stale-memory` alongside the memory suite selection. Expect exit 1 with only `memory.update` failing. Other controls are `lost-memory`, `missing-memory`, `deleted-memory` and `leak-private-memory`. Leave the variable unset for normal verification.

**Application-state control.** Set `STREAMTRUST_FIXTURE_FAULT=db-leak-memory` with `STREAMTRUST_LIBRECHAT_SUITES=memory`. After both synthetic users save their own values and the catalog checks pass, the fixture copies the owner's memory to a separate key for the second user in disposable MongoDB. LibreChat builds the next request from that state. The control requires `ownerValueInSecondInstructions: true` in the unmodified provider observation and a failure of “Neither request contains the other user memory” alone. The simulated `leak-private-memory` control requires the same failure with that flag false. The database control deliberately seeds incorrect state and does not establish a LibreChat vulnerability.

Ubuntu CI runs chat on both pins. Separate v0.8.9 jobs run agents and MCP together (three controls), prompts (three), memory (six), schedules (five) and effects (five). Each job has a 45-minute limit and separate reports.

## Prompt checks

Use the adapter above with `STREAMTRUST_LIBRECHAT_SUITES=prompts`. The preset writes synthetic native text prompts through LibreChat's authenticated API, checks MongoDB and uses Chromium's `/` picker. The local provider inspects the outgoing user turn before returning a scripted answer.

| Scenario | What must hold |
| --- | --- |
| `prompt.create-reload` | The same saved revision and exact template appear after reloading the chat and reopening the picker. |
| `prompt.variable-substitution` | Fill `{{customer_name}}` and `{{priority}}` in LibreChat's variable dialog. The latest user message must exactly match the expected sentence with both values in place. |
| `prompt.update-version` | Saving a draft leaves the original active. Promote the new revision to Production, reload and use it. The provider must receive the replacement and MongoDB must retain the original. |
| `prompt.access-isolation` | A second signed-in user can read their own prompt. The owner's private prompt must be absent from the second user's catalog and direct group and version reads must return 403 or 404 without the template. |

These are LibreChat-specific checks. They cover native prompts on a fresh database, not migration of existing data, the editor's save buttons, external prompt libraries or every sharing role. Generated reports omit template content, variable values, tokens and account IDs. A broken login or missing browser control is a harness error. For prompt checks in CI, use CLI 0.10.0 or later.

## Agent and MCP checks

| Local contract | What is observed |
| --- | --- |
| agent.create-reload | Create via the authenticated agent API. Compare name, instructions, model, provider and configured tools in MongoDB and the API after browser reload; look for the agent name on screen. |
| agent.instruction-delivery | The provider receives the unique agent instruction in a system or developer message. |
| agent.multi-step | Lookup then quote, with corresponding results returned to the model in order. |
| agent.stop-between-steps | After lookup, hold the next model step, click Stop, verify acknowledgment and release the pending quote if connected. Observe for two seconds: no second tool, extra model request or final text. |
| mcp.tool-discovery | All three configured tools appear in the model request. |
| mcp.tool-execution | One lookup receives the expected argument and its result reaches the model under the same call ID. |
| mcp.error-recovery | The first lookup returns an MCP error. The scripted model receives it, retries once and receives the successful result. |
| mcp.duplicate-execution | Reload after one mock ticket operation while its confirmation is pending. Expect the pending text to return, one ticket call in total and one matching saved answer. |

Completed chat turns also check the final answer in the browser and MongoDB before and after reload. The verifier uses synthetic instructions, an isolated local ledger and a scripted model, not a live agent service. It tests orchestration, not model judgment, user-facing error wording, manual Retry, or exactly-once execution across crashes. No real tickets are created. A missing prerequisite or timeout may produce HARNESS_ERROR; inspect the setup before attributing a failure to LibreChat.

## Installation

Use Node.js 24 and npm 11. In a separate verification project, install StreamTrust 0.13.0 from npm:

```sh
npm init -y
npm install --save-dev --save-exact streamtrust@0.13.0
npx streamtrust init streamtrust-librechat --preset librechat
(cd streamtrust-librechat && npm install && npx playwright install --with-deps chromium)
```

Use Node.js 24 and npm 11 for this preset. Commit the generated adapter and your package lock. The core CLI still has no runtime dependencies; browser/database dependencies belong to the verification project. Browser, MongoDB binary and LibreChat installation require network access and disk space. The first build takes several minutes; this is not a five-minute cold installation.

## Run the supported upstream version

```sh
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/.cache/librechat"
node streamtrust-librechat/setup.mjs
npx streamtrust@0.13.0 verify --adapter streamtrust-librechat/adapter.mjs --repetitions 3 --timeout-ms 900000
```

The setup script clones and builds commit `a378657583567310c841d652b0f6b00c83e2bd6b`. It refuses to reset an existing or dirty checkout. The verifier starts its own loopback-only server, chooses an available port, creates a synthetic test user, and tears down its browser, provider and disposable database. The preset refuses checkouts containing `.env`, `.env.local` or `.env.production`. Do not place production configuration in this checkout.

To test your team's committed changes, point `STREAMTRUST_LIBRECHAT_ROOT` at your **built, clean checkout** and set `STREAMTRUST_LIBRECHAT_COMMIT` to its full SHA. Skip setup if already built. This executes the actual application under test; it does not copy a test app into your repository. Compatibility with other commits is not guaranteed: changed selectors/routes/schema can cause HARNESS_ERROR rather than a product failure.

Optional settings:

| Variable | Purpose |
|---|---|
| `STREAMTRUST_LIBRECHAT_ROOT` | Required path to the built checkout |
| `STREAMTRUST_LIBRECHAT_COMMIT` | Expected full SHA; defaults to the tested upstream commit |
| `STREAMTRUST_LIBRECHAT_PORT` | Optional fixed loopback port; defaults to an ephemeral port |
| `STREAMTRUST_BROWSER_CHANNEL` | Optional installed browser channel, such as `chrome`; default is Playwright Chromium |

## CI

In your verification project, install once and commit package.json/package-lock.json and the generated preset. Add these steps to a Node 24 GitHub Actions job:

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with:
    node-version: '24'
    cache: npm
- run: npm ci
- run: npm ci && npx playwright install --with-deps chromium
  working-directory: streamtrust-librechat
- name: Build isolated LibreChat checkout
  run: node streamtrust-librechat/setup.mjs
  env:
    STREAMTRUST_LIBRECHAT_ROOT: ${{ runner.temp }}/librechat
- name: Verify LibreChat
  run: npx --no-install streamtrust verify --adapter streamtrust-librechat/adapter.mjs --output reports/librechat --repetitions 3 --timeout-ms 600000
  env:
    STREAMTRUST_LIBRECHAT_ROOT: ${{ runner.temp }}/librechat
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: librechat-verification
    path: |
      reports/librechat/report.json
      reports/librechat/report.md
      reports/librechat/junit.xml
      reports/librechat/index.html
    retention-days: 7
```

Use a fresh report directory for each job. Restrict workflow permissions to `contents: read`, set a 30-minute job timeout, and use normal pull-request workflows without production secrets. To verify your fork, replace the build step with checkout/build of the intended commit and pass its SHA to the verifier.

Without rules, exit 0 means all declared checks passed; 1 means failed or unsupported checks; 2 means setup, timeout, or harness error. Keep the exit status: do not use `continue-on-error`. Inspect reports before calling a failure an upstream defect.

## Running in your own CI

Point `STREAMTRUST_LIBRECHAT_ROOT` at your clean, built checkout and set `STREAMTRUST_LIBRECHAT_COMMIT` to its full lowercase Git SHA or `current`. Both setup and verification accept the same setting. With `current`, setup requires an existing checkout. Omitting the setting keeps the documented pin. The report records the actual checked-out SHA.

```yaml
  env:
    STREAMTRUST_LIBRECHAT_ROOT: ${{ github.workspace }}
    STREAMTRUST_LIBRECHAT_COMMIT: ${{ github.sha }}
```

Use these variables on the steps that build and verify your checkout.

## Run in CI

To use the published GitHub Action, keep the checkout, dependency installation, Playwright installation, and build steps in the CI example above. Replace only its verify step with:

```yaml
- name: Verify LibreChat with StreamTrust Action
  uses: santoshsibyala/streamtrust-action@v1
  with:
    adapter: streamtrust-librechat/adapter.mjs
    version: '0.13.0'
    node-version: '24'
    output: reports/librechat
    repetitions: '3'
    timeout-ms: '600000'
    artifact-name: librechat-action-report
    upload-report: 'false'
    fail-on: failures
  env:
    STREAMTRUST_LIBRECHAT_ROOT: ${{ runner.temp }}/librechat
```

Keep the existing upload step: `upload-report: 'false'` disables the Action's directory upload so CI continues uploading only the four listed report files. The Action still adds a job summary and fails the job on failed or unsupported checks and harness errors. Use a fresh report directory for each invocation.

`@v1` receives compatible Action updates; `@v1.0.0` pins the exact Action release. The CLI version is pinned separately by `version`. See the [Action README](https://github.com/santoshsibyala/streamtrust-action/blob/main/README.md) for setup, inputs, outputs, and failure policies. This uses the published CLI; retain direct CLI calls when testing a locally built, unreleased StreamTrust package.

## Evidence and limits

`summary-only-v1` returns stable check identifiers, booleans, message counts and provider-call counts. Raw chat text, database records, user identifiers, network URLs and tokens remain in memory and are not returned as report evidence. The preset does not write screenshots, browser traces or application logs. Browser/database exceptions are replaced with fixed errors. App subprocess output is discarded. Upload only the four report files, not the entire working directory.

This is data minimization, not a universal PII detector or sandbox. Other adapters, changes to this adapter, setup/build logs and third-party processes are outside that guarantee. The core verifier still runs trusted local code. The preset deliberately does not forward application environment variables, but LibreChat can load files in its checkout: use an isolated checkout with no production configuration.

The model provider is synthetic. The test uses one server and an in-memory stream store: no Redis, real model behavior, database crash, worker kill, multi-replica or production incident-rate coverage. A single matching saved answer is not proof of exactly-once external side effects. Regeneration is a distinct sibling branch, not reuse of a request idempotency key.

The exported `streamtrust/checks` evaluator can be reused by other adapters. Map observations to `LifecycleObservation`; the evaluator validates required types, computes checks, and returns summary-only evidence. Missing or malformed observations throw, becoming HARNESS_ERROR rather than a green result.

## Validation

Local validation used macOS arm64, Node 24.22.1, Playwright 1.64.1 Chromium 156.0.8078.4, MongoDB 8.2.6, and the pinned LibreChat commit. A clean tarball consumer passed all four scenarios with three repetitions (12 executions, 99 assertions). A checkout containing an environment file was rejected with exit 2. Success and error artifact checks found only the four intended files and no tested secret/chat-text markers. The package suite has 13 tests, including negative controls for shared checks and stale-screenshot exclusion.

The [Linux GitHub Actions run](https://github.com/santoshsibyala/streamtrust/actions/runs/40451851475) also passed a cold clone/install/build, clean tarball installation, all 12 scenario executions, and upload of exactly the four report files. The verified implementation commit is `b1b2b27a19b512c6abce164502901d1716bf86a3`. Passing results do not establish an upstream defect or production reliability.
