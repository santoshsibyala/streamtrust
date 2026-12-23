# Will your LibreChat patches survive the upgrade?

Extract the ZIP and open **START.html** locally. Choose [the HTTP demo](quickstart.html), [your own adapter](adapter.html) or the LibreChat instructions below. Watch the [five-minute silent walkthrough](demo.mp4) or [read the transcript](transcript.txt). The five minutes cover the walkthrough. Installing and building LibreChat takes additional time.

[Try an expected difference](differences.html) for an intentional UI change.

## First decision

Does your team expect a partial reply to survive Stop and reload? Write that expectation down. [Inspect the chat example](reports/chat/index.html), then run the same test on the release you trust and your proposed upgrade. Record both commit SHAs. The samples use LibreChat v0.8.9, not your deployment.

## MCP side effects

Select `effects` in the manual workflow or set `STREAMTRUST_LIBRECHAT_SUITES=effects` for both local runs. Five checks cover reconnect, completion while away, lost acknowledgment, same-key retry and process exit after commit. The local tool deduplicates synthetic SQLite tickets. After a crash, check `recovered` separately from the ticket count. [Ubuntu results](reports/effects/index.html) · [Deliberately unsafe retry](reports/unsafe-retry/report.json)

## Option A • Run in your LibreChat fork

Copy [librechat-pilot.yml](librechat-pilot.yml) to .github/workflows/librechat-pilot.yml on the default branch of a trusted LibreChat fork. The application revisions you test do not need to contain this file. Review the build scripts first. Use a disposable Ubuntu runner without application credentials or production data.

In GitHub Actions choose **LibreChat pilot → Run workflow**. Keep “Use workflow from” on the default branch. In the separate ref field, enter a trusted branch, tag such as v0.8.9, or a full commit SHA from your fork. Blank selects the workflow commit. Choose chat, then repeat with the candidate ref and the same suite. In each run, open the summary and download the librechat-chat artifact. Extract it and open index.html. Compare metadata.commit in report.json with the SHA printed in the build step. The workflow runs only on manual dispatch. It does not deploy or enforce branch protection. A failed check marks that run red.

One [hosted Ubuntu reference job](https://github.com/santoshsibyala/streamtrust/actions/runs/49980792718) took 2 minutes 21 seconds using the earlier pinned checkout and four chat scenarios repeated three times. This is a single measurement. Your build may take longer.

The workflow builds app/ with npm ci and npm run frontend. It generates integration/ alongside app/ and uses Action v1.2.0 to install browser dependencies. Forks with different build commands need a matching build step. Allow up to 45 minutes per job, including 15 minutes for verification. These are limits, not timing estimates.

## Option B • Run locally

The adapter imports streamtrust/checks, so install the CLI package in the generated folder even when using npx. Use a fresh directory on Ubuntu or macOS, Node 24 and npm 11. Allow downloads for Chromium, MongoDB and the frontend build. Use only reviewed, disposable checkouts without .env, .env.local or .env.production. Never point this at a live deployment. Run one verifier per checkout. No paid model keys or production database are needed.

From an empty directory in Bash or zsh, run the reference baseline below. For a patched baseline use the candidate pattern with the baseline path and reports/baseline instead.

```sh
unset STREAMTRUST_FIXTURE_FAULT
npx --yes streamtrust@0.13.0 init integration --preset librechat
(cd integration && npm pkg set dependencies.streamtrust=0.13.0)
(cd integration && npm install && npx playwright install --with-deps chromium)
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/LibreChat-baseline"
export STREAMTRUST_LIBRECHAT_COMMIT=d4e85d2205c78413ee27d631d7e3b7313556f21d
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=chat npx --yes streamtrust@0.13.0 verify \
  --adapter integration/adapter.mjs --repetitions 3 --timeout-ms 900000 --output reports/baseline
```

In the same shell, substitute the absolute path to a second clean, committed LibreChat checkout. Skip setup only when that exact checkout has already been built. Keep each output directory new.

```sh
export STREAMTRUST_LIBRECHAT_ROOT="/absolute/path/to/LibreChat-candidate"
export STREAMTRUST_LIBRECHAT_COMMIT=current
git -C "$STREAMTRUST_LIBRECHAT_ROOT" rev-parse HEAD
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=chat npx --yes streamtrust@0.13.0 verify \
  --adapter integration/adapter.mjs --repetitions 3 --timeout-ms 900000 --output reports/candidate
```

## Reproduce the sample failure

Use the built reference baseline in the original shell. These two runs change only the observed run count in the second test. The second command should exit 1. Keep it separate from normal CI.

```sh
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/LibreChat-baseline"
export STREAMTRUST_LIBRECHAT_COMMIT=d4e85d2205c78413ee27d631d7e3b7313556f21d
STREAMTRUST_LIBRECHAT_SUITES=schedules npx --yes streamtrust@0.13.0 verify \
  --adapter integration/adapter.mjs --repetitions 1 --timeout-ms 900000 --output reports/clean-schedules
STREAMTRUST_LIBRECHAT_SUITES=schedules STREAMTRUST_FIXTURE_FAULT=duplicate-schedule-run \
  npx --yes streamtrust@0.13.0 verify --adapter integration/adapter.mjs \
  --repetitions 1 --timeout-ms 900000 --output reports/simulated-duplicate
```

Compare [clean schedules](reports/pass/index.html) and the [simulated regression](reports/control/index.html). In report.json find schedule.duplicate-execution and compare evidence.accepted with evidence.runs. Two concurrent requests may yield one accepted and one conflict, or two distinct starts. Each accepted request should produce one run. The control simulates an extra observation. It does not demonstrate a LibreChat defect.

## Interpret a run

- PASS means the selected assertions held. Four chat checks repeated three times give 12 passes on a clean run.
- FAIL means an assertion disagreed. Preserve the first failure and check intended behavior and adapter mappings.
- UNSUPPORTED means coverage is missing. FAIL and UNSUPPORTED both produce exit 1.
- HARNESS_ERROR or a setup error means the run is inconclusive (exit 2). Check Node, dependencies, checkout, browser and available ports. Do not label it an app regression.

Use the [checklist](checklist.md), [feedback form](feedback.md) and optional [case study](case-study.md). Review any report before sharing. Build logs can contain sensitive details. Nothing in this kit sends feedback automatically.

[Preset contracts](https://github.com/santoshsibyala/streamtrust/tree/v0.13.0/examples/librechat) • [Action](https://github.com/santoshsibyala/streamtrust-action/tree/v1.2.0) • [StreamTrust](https://github.com/santoshsibyala/streamtrust)

## Live lab maintenance

Use scripts/lab.py to reduce safe artifacts. The older scripts/compatibility.py renderer produces the historical snapshot only. Do not run it over the live page. Weekly and manual runs use the five preset workflows. The separate daily job checks stable LibreChat tags above v0.8.9. Tests have read-only access. Only a separate main-branch job publishes reduced JSON to lab-results. A failed workflow can leave the last dated results visible. See Actions for aborted runs. Negative controls are in the linked workflows, outside the scenario totals.
