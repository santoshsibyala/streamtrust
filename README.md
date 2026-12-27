# StreamTrust CLI

[![npm version](https://img.shields.io/npm/v/streamtrust.svg)](https://www.npmjs.com/package/streamtrust) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) [![CI status](https://img.shields.io/github/actions/workflow/status/santoshsibyala/streamtrust/ci.yml?branch=main&label=CI)](https://github.com/santoshsibyala/streamtrust/actions/workflows/ci.yml) [![GitHub Marketplace: StreamTrust CI Verifier](https://img.shields.io/badge/GitHub%20Marketplace-StreamTrust%20CI%20Verifier-blue)](https://github.com/marketplace/actions/streamtrust-ci-verifier)

**[Try StreamTrust](https://santoshsibyala.github.io/streamtrust/pilot/)** — Run a local demo, test a LibreChat upgrade, or connect your own app with a working adapter.

## About

StreamTrust checks that what users see in an AI chat app after Stop, Retry or refresh matches what the app actually saved.

Free and open source under the MIT license.

[Releases / What's new](https://github.com/santoshsibyala/streamtrust/releases) · [CHANGELOG](CHANGELOG.md) · [CI results](https://santoshsibyala.github.io/streamtrust/pilot/compatibility.html) · [MCP retry study](https://santoshsibyala.github.io/streamtrust/blog/mcp-lost-acknowledgment/) · [Six-app study](https://santoshsibyala.github.io/streamtrust/blog/six-chat-apps/)

StreamTrust is a CI check for streaming applications such as AI chat. Its reusable checks compare what was displayed with what the application authoritatively saved and report disagreements as failed checks. It does not replace Playwright: Playwright drives the browser, and the bundled presets use it inside their adapters.

- **Three outcomes, kept apart.** "The app failed" (FAIL), "this capability is not supported" (UNSUPPORTED) and "we could not determine whether it failed" (HARNESS_ERROR) are reported separately, and harness errors exit with their own code.
- **Repeated runs.** Each scenario runs N times and the report shows every repetition, because cancellation and retry bugs are often intermittent.
- **Your contract, written down.** An adapter implements your app's start, stream, cancel, retry and saved-state operations; StreamTrust invokes the adapter scenarios and writes JSON, JUnit, Markdown and HTML reports.

**Version:** `0.21.1`, an early 0.x release for independent teams. APIs and report formats may change before 1.0. The CLI is dependency-free, ESM, and requires Node.js 22+. MIT licensed. Browser and database libraries belong to your adapter and are not installed by StreamTrust.

## Compare two application versions

Run the same adapter against two builds. Give each run a separate output directory.
Keep the StreamTrust version, adapter code, policy, fixtures and repetition count fixed.
See the [LibreChat upgrade example](examples/librechat/README.md#compare-two-librechat-builds).

```sh
npx --no-install streamtrust compare --baseline reports/before/report.json \
  --candidate reports/after/report.json --output reports/comparison
```

This reads two distinct local verification reports without running either app. It prints
a Markdown summary and writes `comparison.md`, `comparison.json` and `comparison.junit.xml` in the output
directory (default `reports/comparison`). Use a dedicated directory per job. Reports
include run IDs in JSON and Git revisions when available. Use public-safe adapter,
scenario and assertion names. Raw observations, error text and verification-time expected-difference reasons stay
out of the comparison.

Import `comparison.junit.xml` for one case per scenario. By default, any blocked candidate
repetition fails that case, including unsupported coverage. A scenario with only
reviewed expected differences is skipped. Keep the CLI exit code as the gate
because a harness error can prevent file creation. The separate verification
report `junit.xml` still contains one case per repetition.

- `REGRESSION` means more blocked repetitions or more failures of any named
  assertion, including unexpected passes under a policy. A new failure takes
  priority over improvements elsewhere. Inspect the counts before attributing
  an observed change to an upgrade. Repetitions are compared by frequency, not order.
- `IMPROVEMENT` means at least one count fell and none rose. Equal counts give
  `UNCHANGED` or `PERSISTING_FAILURE`. Expected differences remain visible.
  Unsupported scenarios are labeled `COVERAGE_LOST`, `COVERAGE_GAINED` or `UNSUPPORTED`.
- By default, exit 0 requires a passing candidate (reviewed expected differences allowed).
  Exit 1 includes existing failures, unexpected passes and unsupported scenarios.
  Exit 2 means invalid or incomplete input, harness errors, incompatible contracts
  or an output error. A changed assertion set or policy on a supported scenario
  requires rerunning both builds with the same checks.
- In CI, retain reports from `verify` even on exit 1 so the comparison can explain
  the failure. Stop on exit 2. A matching name cannot prove identical adapter code
  or configuration. Keep the original reports for investigation.

### Gate known failures explicitly (0.19.0)

By default any blocked candidate still blocks comparison. To carry a reviewed pre-existing failure, run `streamtrust compare --baseline old/report.json --candidate new/report.json --policy policy.json` with a versioned file like this (replace the example names with an exact failing baseline assertion).

```json
{"version":1,"allowExisting":[{"scenario":"retry","assertion":"saved","reason":"PATCH-42"}]}
```

The rule applies only when every remaining failure in that scenario is covered, no assertion gets worse and blocked repetitions do not increase. New failures, unexpected passes and unsupported candidate scenarios still block the upgrade. Invalid or stale rules and incomplete measurements exit 2. A recovered baseline assertion can pass in the candidate. Remove its rule before using that clean report as the next baseline. JSON keeps the raw candidate exit code. Both JSON and Markdown include the reasons for carried failures. JUnit marks carried scenarios skipped. Keep reasons free of sensitive information. To evaluate a failed candidate in CI, preserve verify exit 1 and gate on compare. Always stop on exit 2.

## Assertion history (0.18.0)

Keep the original JSON artifacts. Pass at least two distinct runs of the same recorded revision, image, verifier, adapter, checks, policy and repetition count. Use a new output folder with an existing parent.

```sh
streamtrust history monday/report.json tuesday/report.json --output trend
```

Read history.md or history.json for raw assertion failures by date. INTERMITTENT means both outcomes were observed. Different environments, fixtures or timing may explain the variation. Policy targets are marked. History is descriptive (0 for a completed analysis, 2 for invalid inputs), so keep the original verify gate. Unsupported or incomplete runs are rejected. Store the input artifacts privately.

## Expected differences (0.13.0)

For a patched app, start with a normal run. Copy the adapter, scenario and assertion names from its report. Review a JSON array of exact rules alongside the patch. Add a short public-safe reason to each rule. See the [LibreChat example](examples/librechat/README.md#intentional-differences-in-patched-builds).

```sh
npx --no-install streamtrust verify --adapter ./integration/adapter.mjs --expected-differences ./differences.json
```

The CLI loads rules only with this flag. Node callers can pass the array as `options.expectedDifferences` to `runVerification`. Each rule needs exactly `adapter`, `scenario`, `assertion`, and `reason` (one line, 1–240 characters). No wildcards or scenario-wide exemptions. Include only rules for the selected suites.

- Every repetition must fail the named assertion. Only fully explained failures receive `EXPECTED_DIFFERENCE`. Check booleans remain unchanged. JSON includes `rawClassification` and `differences`, Markdown and HTML show reasons, and JUnit marks expected cases skipped.
- Any other failure still blocks CI. If the named assertion passes, the scenario fails with `UNEXPECTED_PASS` so stale rules get reviewed. Invalid or duplicate rules, unknown targets and missing assertions are harness errors. Unsupported results and harness errors cannot be excused.
- Keep the rules under review. A rule cannot distinguish different causes of the same boolean failure. For a new positive requirement, test it directly in the adapter. With StreamTrust Action v1.2.0 and CLI 0.13.0, set `expected-differences: ./differences.json` under `with` to apply a reviewed file.

## Check a LibreChat upgrade

[Read the upgrade guide](docs/librechat-upgrade.md) · [Share pilot feedback](docs/pilot-feedback.md)

[![Watch the 69-second LibreChat upgrade walkthrough](docs/media/librechat-upgrade-0.10.0.png)](https://santoshsibyala.github.io/streamtrust/)

[Watch the 69-second demo](https://santoshsibyala.github.io/streamtrust/) · [Download MP4](docs/media/librechat-upgrade-0.10.0.mp4) · [Read the transcript](docs/media/librechat-upgrade-0.10.0.txt)

The silent walkthrough includes on-screen instructions and results from StreamTrust 0.10.0 on LibreChat v0.8.9. It includes a deliberately simulated duplicate run. The [older narrated demo](docs/media/streamtrust-demo-0.1.1-brian.mp4) covers the 0.1.1 HTTP/SSE example.

## Install

```sh
npm install --save-dev streamtrust
npx streamtrust init
npx streamtrust verify --adapter ./streamtrust/adapter.mjs
```

Browser presets generate a private package.json alongside the adapter. For example:

```sh
npx streamtrust init nextchat
(cd nextchat && npm install && npx playwright install --with-deps chromium)
```

Follow the remaining app setup and verify commands printed by init. Keep the CLI installed in the verification project for presets that import `streamtrust/checks`. Commit the adapter lockfile for reproducible CI and use `npm ci` in that folder. In a Yarn or pnpm workspace, you can instead register the generated folder as a workspace and install with the project’s package manager. An existing manifest is preserved. Chromium and its system dependencies require a separate install on the runner.

For reproducible CI, pin `streamtrust@0.10.0` and commit your lockfile. The generated adapter initially exercises the bundled demonstration; map it to your application before using its results as application evidence.

## GitHub Action

Run StreamTrust through the [official composite GitHub Action](https://github.com/santoshsibyala/streamtrust-action), listed as [StreamTrust CI Verifier on GitHub Marketplace](https://github.com/marketplace/actions/streamtrust-ci-verifier):

```yaml
- uses: santoshsibyala/streamtrust-action@v1
  with:
    adapter: ./streamtrust/adapter.mjs
    node-version: "22"
    artifact-name: streamtrust-report
```

Check out your repository, install adapter dependencies, and start your test services first. The Action runs the pinned StreamTrust CLI, adds a job summary, and uploads diagnostic reports even when verification fails. By default, failed or unsupported checks and harness errors fail the job. See the [complete workflow, inputs, outputs, and failure policies](https://github.com/santoshsibyala/streamtrust-action/blob/main/README.md).

Use `@v1.0.0` to pin this Action release; `@v1` follows compatible Action updates. The generated HTTP adapter initially tests a bundled demo: adapt it to your application before treating its results as application coverage. Adapters run trusted repository code; use disposable test data and keep secrets out of uploaded reports.

### Published HTTP/SSE demo

StreamTrust uses the published Action in its own CI. This [successful main-branch run](https://github.com/santoshsibyala/streamtrust/actions/runs/42171351265) used Action v1.0.0 and CLI 0.3.0 on Node 22: persistence, cancellation, and retry each passed three repetitions (9 PASS).

[![Published HTTP/SSE demo: StreamTrust Action job summary showing 9 PASS, 0 FAIL, 0 UNSUPPORTED, and 0 HARNESS_ERROR](docs/images/published-action-http-sse-summary.png)](https://github.com/santoshsibyala/streamtrust/actions/runs/42171351265#summary-127739661923)

This run checks the bundled HTTP/SSE teaching demo. The existing CLI, LibreChat, NextChat, and Vercel AI SDK workflows separately test the package built from the current checkout.

## LibreChat integration

StreamTrust 0.11.0 adds [five opt-in MCP side-effect checks](examples/librechat/README.md#mcp-side-effect-checks) for LibreChat v0.8.9. Select `STREAMTRUST_LIBRECHAT_SUITES=effects` to count durable synthetic tickets across browser disconnects, lost acknowledgments, regeneration and tool process exit. The `all` selection now includes 31 scenarios. Chat remains the default.

StreamTrust 0.10.0 adds [five Scheduled Chats checks](examples/librechat/README.md#scheduled-chats-checks) on LibreChat v0.8.9. Generate a fresh adapter and set `STREAMTRUST_LIBRECHAT_SUITES=schedules` to check reload, Run Now, pause and resume state, deletion and duplicate execution. Timer firing and distributed scheduling remain outside this suite.

StreamTrust 0.9.0 added [five personal memory checks](examples/librechat/README.md#memory-checks) on LibreChat v0.8.9. Generate a fresh adapter and set `STREAMTRUST_LIBRECHAT_SUITES=memory` to check reload, delivery across conversations, updates, deletion and user isolation.

StreamTrust 0.8.0 added four [LibreChat prompt checks](examples/librechat/README.md#prompt-checks) for reload, variable substitution, version promotion and private access. Generate a fresh adapter and set `STREAMTRUST_LIBRECHAT_SUITES=prompts`. Chat remains the default.

StreamTrust 0.7.0 added optional [Agent and MCP checks](examples/librechat/README.md#agent-and-mcp-checks) on LibreChat v0.8.9. Set `STREAMTRUST_LIBRECHAT_SUITES=agents,mcp` for those eight checks or `all` for all 26 scenarios in 0.10.0.

A LibreChat preset now exercises persistence, native Stop, regeneration and error-retry through its browser UI and disposable MongoDB. It uses reusable `streamtrust/checks` assertions and summary-only evidence; no chat text, screenshots or application logs are included in its reports.

**Available since StreamTrust 0.2.0.** Install from npm using the [LibreChat quick start and CI guide](examples/librechat/README.md). It requires Node 24 and optional Playwright/MongoDB dependencies. An [integration workflow](.github/workflows/librechat.yml) exercises the packed CLI against the pinned upstream version. The default `init` demonstration remains available.

## Vercel AI SDK integration

A `vercel-ai` preset runs a minimal Next.js chat built on the AI SDK (`useChat`, `streamText`) in production mode with a synthetic OpenAI-compatible provider, so it needs no API key. It covers the same four scenarios through the browser and the app's saved state, and can be pointed at your own built AI SDK app after you adjust its selectors and saved-state read. It is not an official Vercel integration.

**Available since StreamTrust 0.3.0.** Install from npm and generate it with `npx streamtrust init streamtrust-vercel-ai --preset vercel-ai`. See the [Vercel AI SDK quick start](examples/vercel-ai/README.md) for what it does and does not verify. It requires Node 22+ and Playwright in your verification project. An [integration workflow](.github/workflows/vercel-ai.yml) exercises the packed CLI against the reference app.

## NextChat integration

Run `npx streamtrust init nextchat` to generate a Playwright adapter for a separate pinned NextChat checkout. It checks saved replies, Stop, regeneration and retry after a provider disconnect against the chat history stored in the browser. The local provider needs no model key. See the [NextChat setup and CI guide](examples/nextchat/README.md) and [integration workflow](.github/workflows/nextchat.yml).

## Open WebUI integration

Generate the Open WebUI preset with `npx streamtrust init open-webui`. The adapter starts a disposable upstream container, drives chat through a browser and compares results with the saved-chat API. The [setup and CI guide](examples/open-webui/README.md) lists the contract for each report scenario.

## RAGFlow integration

Run `npx --no-install streamtrust init ragflow` after installing the candidate to test whether original and regenerated answers retain their citation mappings after reload, including single citations and out-of-order, repeated citations within each answer. This preset uses Docker Compose, Chromium and a separate RAGFlow v1.1.0 checkout by default. Set `STREAMTRUST_RAGFLOW_VERSION=v0.27.2` with the matching checkout for the older version used by Olares Market chart 1.0.38. See the [setup and controls](examples/ragflow/README.md) and [CI workflow](.github/workflows/ragflow.yml).

## Cherry Studio desktop integration

Run `npx streamtrust init cherry-studio` on macOS Apple silicon to test Cherry Studio v2.2.12. The [desktop preset](examples/cherry-studio/README.md) checks Pause, orderly shutdown, forced termination and assistant switching with a controlled provider, disposable profiles and SQLite reads. Additional quit checks cover the first visible text before a save, text arriving during confirmation and two simultaneously active topics. A forced quit should show an interruption warning after restart. The report records whether partial text survived on disk and on screen without requiring either outcome.

## Run from source

```sh
git clone https://github.com/santoshsibyala/streamtrust.git
cd streamtrust
node bin/streamtrust.js init demo
node bin/streamtrust.js verify --adapter ./demo/adapter.mjs
```

Node.js 22+ is required. No dependency installation is needed to run this CLI or its tests. Run `npm test` to check the source, or `npm pack` to build an installable tarball. This repository contains the standalone CLI; the separate experimental application harnesses are not included.

## Quick start: install a locally built tarball

Build the tarball with `npm pack` in this repository.

Put the supplied tarball in your project's `vendor/` directory, then:

```sh
npm install --save-dev ./vendor/streamtrust-0.10.0.tgz
npx streamtrust init
npx streamtrust verify --adapter ./streamtrust/adapter.mjs
```

`init` creates `streamtrust/adapter.mjs` and `streamtrust/demo-app.mjs`. Existing files are never overwritten. Commit your adapted files and package-lock.json.

Without `STREAMTRUST_BASE_URL`, the example starts an isolated local HTTP/SSE service with temporary file-backed state. It checks persistence, cancellation and retry, three times each. It requires no API key, browser, Redis or database installation. The fixture is removed at the end of the run.

**The demonstration passing says nothing about your own application's reliability.** Replace the route mappings and assertions before using the result as application evidence.

Reports appear in `reports/streamtrust/`:

- `report.json`: versioned results, named assertions, evidence, metadata, run ID and suite errors.
- `junit.xml`: test results for CI consumers.
- `report.md` and `index.html`: human-readable diagnostics.

## Connect your application

The generated adapter is executable JavaScript. Map each scenario to your app's native operations and persistence contract. The bundled example uses this teaching protocol:

| Operation | Example mapping |
|---|---|
| Start | `POST /runs` → `{id, parentId, status, content}` |
| Observe stream | `GET /runs/:id/events` → SSE `text` and `terminal` JSON events |
| Release model fixture | `POST /runs/:id/complete` |
| Cancel | `POST /runs/:id/cancel` → `{accepted}` |
| Retry | `POST /runs/:id/retry` → a new run linked to the old run |
| Authoritative read | `GET /runs/:id` → saved state |

The completion route is a test-fixture control, not an endpoint you must add to production. An adapter can instead control a deterministic provider, use Playwright to click the real Stop button, or read your database directly. Preserve your app's semantics: for example, regeneration may create a branch instead of replacing history. Do not invent commit receipts or cancellation guarantees your app does not expose.

For an existing test service implementing this protocol:

```sh
STREAMTRUST_BASE_URL=http://127.0.0.1:8080 \
  npx streamtrust verify --adapter ./streamtrust/adapter.mjs \
  --output reports/streamtrust --repetitions 3 --timeout-ms 300000
```

The example optionally reads `STREAMTRUST_API_TOKEN` for bearer authentication, but does not put the token or authorization headers in reports. Run against a disposable test environment: these scenarios create, complete, cancel and retry operations. Adapters are trusted code and can access the same filesystem/network as your CI job. StreamTrust does not sandbox them or automatically redact arbitrary evidence. Return only the diagnostics you want uploaded as artifacts.

## Adapter contract

Export a default async factory. The CLI supplies `{outputDir, signal}`. Return:

```js
export default async function createAdapter({ signal }) {
  return {
    name: 'My application',
    scenarios: ['persistence'],
    async metadata() {
      return { appRevision: process.env.APP_REVISION ?? 'unknown' };
    },
    async run(scenario, { repetition, outputDir, signal }) {
      // Replace these calls with real observations in your adapter.
      const displayed = await observeApplication(signal);
      const saved = await readAuthoritativeState(signal);
      return {
        checks: [{
          name: 'Displayed answer matches saved answer',
          passed: displayed.text === saved.text,
        }],
        evidence: { displayed, saved },
      };
    },
    async close() {
      // Close browsers, connections and services owned by this adapter.
    },
  };
}
```

The snippet illustrates the contract; `observeApplication` and `readAuthoritativeState` are your implementation. The generated HTTP adapter is the complete runnable example.

Scenarios must be unique identifiers containing letters, digits, `_`, `-` or `.`. Assertions must have unique nonempty names and **boolean** `passed` values. Empty or malformed checks are harness errors. Unknown extra result fields cannot override the verdict. Evidence must be JSON-serializable. Unsupported capabilities return `{ checks: [], evidence: {}, unsupported: 'Reason' }`; they do not count as passes.

The runner calls metadata before and after the suite, and calls close even when execution or validation fails. If your factory fails before returning an adapter, clean up resources in the factory's catch/finally. Use `signal` in network calls and release resources cooperatively. A failed assertion means the stated contract failed; it does not automatically identify a library defect.

Types are exported from `streamtrust`: `ExternalAppAdapter`, `AdapterFactory`, `ExternalObservation`, `Check`, `Report`. The programmatic `runVerification(adapter, outputDir, repetitions)` returns a report; inspect `report.exitCode`. Only the CLI provides a separate watchdog process.

JavaScript `.mjs` adapters work out of the box. For TypeScript adapters, install your own loader:

```sh
npm install --save-dev tsx
node --import tsx ./node_modules/streamtrust/bin/streamtrust.js verify \
  --adapter ./streamtrust/adapter.ts
```

## CI

Add StreamTrust as a test step in your existing CI. For GitHub Actions, follow these steps:

1. Install StreamTrust and create the starting adapter:

   ```sh
   npm install --save-dev --save-exact streamtrust@0.10.0
   npx streamtrust init
   ```

2. Adapt `streamtrust/adapter.mjs` to your application's native start, stream, cancel, retry, and saved-state operations. **The generated adapter initially tests a bundled demo. Setting a base URL alone does not adapt it to arbitrary application APIs.** See [Connect your application](#connect-your-application) above.
3. Commit the adapter, `package.json`, and `package-lock.json`. If the adapter imports browser or database libraries, add those dependencies and their required CI setup too.
4. Save the workflow below as `.github/workflows/streamtrust.yml`, or copy its relevant steps into an existing job.

**Replace `npm run start:test`, port `3000`, and `/health` with your application's test-server command and readiness endpoint.** These are placeholders, not commands or routes supplied by StreamTrust. Add any required build, database, migration, fixture, or browser-install steps before starting your app. Use a disposable test environment because the checks create and modify application state.

```yaml
name: Streaming application verification
on: [push, pull_request]
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm

      - run: npm ci

      # Add your application's build and test-service setup here.
      - name: Start application and wait for readiness
        shell: bash
        run: |
          npm run start:test > app.log 2>&1 &
          app_pid=$!
          for attempt in {1..30}; do
            if ! kill -0 "$app_pid" 2>/dev/null; then
              cat app.log
              exit 1
            fi
            if curl --fail --silent --max-time 2 http://localhost:3000/health; then
              exit 0
            fi
            sleep 2
          done
          cat app.log
          echo "Application did not become ready in time."
          exit 1

      - name: Verify streaming behavior
        run: |
          npx --no-install streamtrust verify \
            --adapter ./streamtrust/adapter.mjs \
            --output ./reports/streamtrust
        env:
          STREAMTRUST_BASE_URL: http://localhost:3000

      - name: Save diagnostic reports
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: streamtrust-reports
          path: reports/streamtrust/
```

If your application is already running in the job, omit the startup step and point your adapter at its test URL. For the bundled HTTP adapter's optional bearer authentication, add `STREAMTRUST_API_TOKEN: ${{ secrets.TEST_APP_TOKEN }}` to the verification step's `env`, and configure that secret in GitHub. Fork pull requests generally do not receive repository secrets; use a suitable unauthenticated test fixture or an explicitly trusted workflow for those runs. Never put credentials in the adapter or uploaded evidence.

A failed assertion or harness error fails the verification step. The report-upload step runs even after a failure, so teams can inspect diagnostics when they were generated; startup failures may have no StreamTrust report. To block merging, configure the repository's branch protection or ruleset to require this workflow's `verify` check. StreamTrust does not configure merge rules itself.

If you use a locally built tarball instead of npm, keep it in `vendor/` and commit the corresponding file dependency and lockfile so `npm ci` can resolve it.

| Exit | Meaning |
|---|---|
| 0 | All scenarios passed or had only declared expected differences. |
| 1 | Unexpected failures, unexpected passes under a rule, or unsupported scenarios. |
| 2 | Invalid arguments/adapter, setup or cleanup failure, malformed observations, interrupted process or timeout. |

Use a unique output directory per concurrent job. The CLI takes an exclusive lock and records a fresh run ID; it cannot reuse an old passing report after setup failure. Reports are overwritten on subsequent runs. If a process was forcibly killed, remove a stale `.streamtrust.lock` only after confirming that process has stopped. Invalid arguments and lock contention fail before a run starts and do not replace existing evidence.

`--timeout-ms` bounds the entire invocation, including factory setup and cleanup (default five minutes), followed by up to one second of termination grace. On Linux/macOS the CLI terminates its worker process group, including ordinary child processes. Adapters that detach external services must arrange their own cleanup. Windows process-tree cleanup is not validated in this release. An outer CI timeout remains useful.

## Scope and attribution

StreamTrust checks what an adapter asserts. It does not prove exactly-once external effects, AI factuality, automatic recovery, production incident rates or adoption. The HTTP demo is synthetic. Separate development experiments have tested pinned Vercel Chatbot and LibreChat applications; the LibreChat adapter is now available as an npm preset with optional dependencies. The `vercel-ai` preset targets its own minimal reference app, not the Vercel Chatbot template; that experiment remains separate.

Local preparation: `npm pack` in this package directory runs the package tests and creates the tarball. The public repository runs tests and a clean tarball installation on Node.js 22 and 24. This release is published interactively; npm build provenance is not configured.

## Third-party notices

The published StreamTrust CLI has zero runtime dependencies: its package metadata declares no runtime dependencies. Browser presets install dependencies separately in their generated adapter folders:

| Package | Declared version (as of 0.16.0) | License | Used by |
|---|---|---|---|
| [Playwright](https://github.com/microsoft/playwright) | 1.64.1 | Apache-2.0 | All browser presets |
| [MongoDB Node.js driver](https://github.com/mongodb/node-mongodb-native) (`mongodb`) | 6.20.0 | Apache-2.0 | LibreChat preset |
| [MongoDB Memory Server](https://github.com/typegoose/mongodb-memory-server) (`mongodb-memory-server`) | 11.3.0 | MIT | LibreChat preset |

These are the direct adapter dependencies, not a complete inventory of their transitive dependencies, browser binaries or database binaries; those retain their respective licenses.

The presets drive separate [Cherry Studio](https://github.com/CherryHQ/cherry-studio), [RAGFlow](https://github.com/infiniflow/ragflow), [LibreChat](https://github.com/LibreChat-AI/LibreChat), [NextChat](https://github.com/ChatGPTNextWeb/NextChat) and [Open WebUI](https://github.com/open-webui/open-webui) applications. Those applications are not bundled with StreamTrust and remain under their own licenses. The `vercel-ai` preset instead includes a minimal StreamTrust reference app under this repository's MIT license; it installs its own dependencies, including the [Vercel AI SDK](https://github.com/vercel/ai) (`ai` 7.0.138, Apache-2.0). The reference app's dependencies retain their own licenses; it is not the Vercel Chatbot template.

## Help StreamTrust grow

StreamTrust is free and open source. You can help by:

- Starring [the repository](https://github.com/santoshsibyala/streamtrust).
- [Reporting a bug or suggesting an idea](https://github.com/santoshsibyala/streamtrust/issues/new).
- [Sharing feedback on which checks or presets would help your team](https://github.com/santoshsibyala/streamtrust/issues).
- Telling other teams building AI chat apps about StreamTrust.

## License

StreamTrust is available under the [MIT license](LICENSE).
