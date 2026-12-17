# StreamTrust pilot for LibreChat

Open the [online kit](https://santoshsibyala.github.io/streamtrust/pilot/) or extract the ZIP and open **START.html** locally. Watch the [five-minute silent walkthrough](demo.mp4) or [read the transcript](transcript.txt). The five minutes cover the walkthrough. Installing and building LibreChat takes additional time.

## First decision

Does your team expect a partial reply to survive Stop and reload? Write that expectation down. [Inspect the chat example](reports/chat/index.html), then run the same test on the release you trust and your proposed upgrade. Record both commit SHAs. The samples use LibreChat v0.8.9, not your deployment.

## Option A • Run in your LibreChat fork

Copy [librechat-pilot.yml](librechat-pilot.yml) to .github/workflows/librechat-pilot.yml on the default branch of a trusted LibreChat fork. Include the workflow on both branches or tags you want to test. To compare historical builds without adding a workflow commit, use Option B. Review the build scripts first. Use a disposable Ubuntu runner without application credentials or production data.

In GitHub Actions choose **LibreChat pilot → Run workflow**. Select the baseline branch and chat. Repeat on the candidate with the same suite. In each run, open the summary and download the librechat-chat artifact. Extract it and open index.html. Compare metadata.commit in report.json with the SHA printed in the build step. The workflow runs only on manual dispatch. It does not deploy or enforce branch protection. A failed check marks that run red.

The workflow builds app/ with npm ci and npm run frontend. It generates integration/ alongside app/ and uses Action v1.1.2 to install browser dependencies. Forks with different build commands need a matching build step. Allow up to 45 minutes per job, including 15 minutes for verification. These are limits, not timing estimates.

## Option B • Run locally

The adapter imports streamtrust/checks, so install the CLI package in the generated folder even when using npx. Use a fresh directory on Ubuntu or macOS, Node 24 and npm 11. Allow downloads for Chromium, MongoDB and the frontend build. Use only reviewed, disposable checkouts without .env, .env.local or .env.production. Never point this at a live deployment. Run one verifier per checkout. No paid model keys or production database are needed.

From an empty directory in Bash or zsh, run the reference baseline below. For a patched baseline use the candidate pattern with the baseline path and reports/baseline instead.

```sh
unset STREAMTRUST_FIXTURE_FAULT
npx --yes streamtrust@0.10.0 init integration --preset librechat
(cd integration && npm pkg set dependencies.streamtrust=0.10.0)
(cd integration && npm install && npx playwright install --with-deps chromium)
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/LibreChat-baseline"
export STREAMTRUST_LIBRECHAT_COMMIT=d4e85d2205c78413ee27d631d7e3b7313556f21d
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=chat npx --yes streamtrust@0.10.0 verify \
  --adapter integration/adapter.mjs --repetitions 3 --timeout-ms 900000 --output reports/baseline
```

In the same shell, substitute the absolute path to a second clean, committed LibreChat checkout. Skip setup only when that exact checkout has already been built. Keep each output directory new.

```sh
export STREAMTRUST_LIBRECHAT_ROOT="/absolute/path/to/LibreChat-candidate"
export STREAMTRUST_LIBRECHAT_COMMIT=current
git -C "$STREAMTRUST_LIBRECHAT_ROOT" rev-parse HEAD
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=chat npx --yes streamtrust@0.10.0 verify \
  --adapter integration/adapter.mjs --repetitions 3 --timeout-ms 900000 --output reports/candidate
```

## Reproduce the sample failure

Use the built reference baseline in the original shell. These two runs change only the observed run count in the second test. The second command should exit 1. Keep it separate from normal CI.

```sh
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/LibreChat-baseline"
export STREAMTRUST_LIBRECHAT_COMMIT=d4e85d2205c78413ee27d631d7e3b7313556f21d
STREAMTRUST_LIBRECHAT_SUITES=schedules npx --yes streamtrust@0.10.0 verify \
  --adapter integration/adapter.mjs --repetitions 1 --timeout-ms 900000 --output reports/clean-schedules
STREAMTRUST_LIBRECHAT_SUITES=schedules STREAMTRUST_FIXTURE_FAULT=duplicate-schedule-run \
  npx --yes streamtrust@0.10.0 verify --adapter integration/adapter.mjs \
  --repetitions 1 --timeout-ms 900000 --output reports/simulated-duplicate
```

Compare [clean schedules](reports/pass/index.html) and the [simulated regression](reports/control/index.html). In report.json find schedule.duplicate-execution and compare evidence.accepted with evidence.runs. Two concurrent requests may yield one accepted and one conflict, or two distinct starts. Each accepted request should produce one run. The control simulates an extra observation. It does not demonstrate a LibreChat defect.

## Interpret a run

- PASS means the selected assertions held. Four chat checks repeated three times give 12 passes on a clean run.
- FAIL means an assertion disagreed. Preserve the first failure and check intended behavior and adapter mappings.
- UNSUPPORTED means coverage is missing. FAIL and UNSUPPORTED both produce exit 1.
- HARNESS_ERROR or a setup error means the run is inconclusive (exit 2). Check Node, dependencies, checkout, browser and available ports. Do not label it an app regression.

Use the [checklist](checklist.md), [feedback form](feedback.md) and optional [case study](case-study.md). Review any report before sharing. Build logs can contain sensitive details. Nothing in this kit sends feedback automatically.

[Preset contracts](https://github.com/santoshsibyala/streamtrust/tree/v0.10.0/examples/librechat) • [Action](https://github.com/santoshsibyala/streamtrust-action/tree/v1.1.2) • [StreamTrust](https://github.com/santoshsibyala/streamtrust)
