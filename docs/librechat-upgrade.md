# Check a LibreChat upgrade before deployment

Start with one question. After a user presses Stop, can they reload the conversation and see the partial answer? Run the same four chat checks against two isolated checkouts, first your current release and then the proposed upgrade. Compare the results before adding a deployment gate.

## Prepare a clean verifier

Use Node 24 and npm 11 on Ubuntu or macOS. Allow time and disk space for the LibreChat frontend build, Chromium and MongoDB downloads. Use a disposable test machine with no production credentials. Review any fork before running its build scripts. Keep the verifier outside both application checkouts.

~~~sh
mkdir librechat-upgrade && cd librechat-upgrade
npx --yes streamtrust@0.10.0 init integration --preset librechat
(cd integration && npm install && npx playwright install --with-deps chromium)
~~~

The generated adapter starts its own local server, browser, disposable MongoDB and scripted model provider. No paid keys are needed. It refuses .env, .env.local and .env.production. Never remove those files from a live deployment to run a test. Use a separate clean clone. A CLI update does not update your generated adapter. Generate into a new folder and compare local customizations before switching.

## Establish a baseline

Here is a reproducible starting point on LibreChat v0.8.9. If your current release includes patches, use the checkout method in the next section for both revisions. Keep the same verifier and shell throughout.

~~~sh
export STREAMTRUST_LIBRECHAT_ROOT="$PWD/LibreChat-baseline"
export STREAMTRUST_LIBRECHAT_COMMIT=d4e85d2205c78413ee27d631d7e3b7313556f21d
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=chat npx --yes streamtrust@0.10.0 verify \
  --adapter ./integration/adapter.mjs --repetitions 3 \
  --timeout-ms 900000 --output reports/baseline
~~~

Setup clones the pin if the directory is absent, runs npm ci and builds the frontend. Skip setup only for an already built checkout at the selected commit. Do not run two verifiers on the same checkout. An all-green chat run prints 12 passes and exits 0. Open reports/baseline/index.html. Keep report.json for the recorded commit and individual assertions.

## Check your patched build

Replace the path below with the absolute path to a second clean clone at the candidate commit. Commit patches first. Use the same approach for a patched baseline with a different output directory. The current option tests the checked-out commit and records its SHA.

~~~sh
export STREAMTRUST_LIBRECHAT_ROOT="/absolute/path/to/LibreChat-candidate"
export STREAMTRUST_LIBRECHAT_COMMIT=current
git -C "$STREAMTRUST_LIBRECHAT_ROOT" rev-parse HEAD
node integration/setup.mjs
STREAMTRUST_LIBRECHAT_SUITES=chat npx --yes streamtrust@0.10.0 verify \
  --adapter ./integration/adapter.mjs --repetitions 3 \
  --timeout-ms 900000 --output reports/candidate
~~~

Check the SHA in each report against the intended checkout. Use fresh output directories when repeating a run. If one Stop attempt fails, keep that report even if a later run passes.

| Result | Decision |
|---|---|
| Both pass | The tested behavior held on both builds. Continue other release checks. |
| Candidate alone fails | Compare the failed assertion and reproduce manually. Check mappings and intended behavior before calling it a regression. |
| Both fail | Investigate the baseline first. The comparison cannot attribute a change to the upgrade. |
| UNSUPPORTED or HARNESS_ERROR | Resolve missing coverage or setup before deciding. Exit 1 includes failures and unsupported checks. Exit 2 means the harness could not finish reliably. |

## Add the suite closest to your patches

Change the suite and output path on **both** runs. Start with chat, then add one risk at a time.

| Suite | Scenarios | Example question |
|---|---:|---|
| chat | 4 | Does the partial reply survive Stop and reload? |
| agents | 4 | Does Stop prevent a later quote step? |
| mcp | 4 | Does a mock ticket operation repeat after reload? |
| prompts | 4 | Does the promoted template reach the provider? |
| memory | 5 | Does a deleted preference still reach a new conversation? |
| schedules | 5 | Do concurrent Run Now requests produce a single result per accepted request? |

Use STREAMTRUST_LIBRECHAT_SUITES=agents,mcp for both tool suites or STREAMTRUST_LIBRECHAT_SUITES=all for 26 scenarios. Configure enough time for 78 runs at three repetitions. See the [exact assertions](../examples/librechat/README.md) and [Ubuntu verification](https://github.com/santoshsibyala/streamtrust/actions/runs/49737891824).

These checks start with fresh data. They cannot validate migrations of existing histories, production permissions, actual model quality or real external tools. Run Now is permitted while paused. Scheduled checks cover manual dispatch and saved eligibility. Timer deadlines, worker restarts and distributed coordination need separate tests.

## Start with optional CI

In a trusted GitHub Actions job on Ubuntu, check out your LibreChat revision, set up Node 24 and build the clean checkout first. Add the following **after** the build. Reserve the integration folder for the generated adapter. The Action installs the adapter dependencies and Chromium. Keep the explicit CLI version even if the Action default changes.

~~~yaml
- name: Generate the LibreChat adapter
  run: npx --yes streamtrust@0.10.0 init integration --preset librechat
- name: Check this LibreChat checkout
  uses: santoshsibyala/streamtrust-action@0c3b8de1aa94d5ccc23c60addfeb43f2352a5c5e # v1.1.1
  env:
    STREAMTRUST_LIBRECHAT_ROOT: ${{ github.workspace }}
    STREAMTRUST_LIBRECHAT_COMMIT: current
    STREAMTRUST_LIBRECHAT_SUITES: chat
  with:
    adapter: ./integration/adapter.mjs
    version: '0.10.0'
    node-version: '24'
    install-dependencies: 'true'
    repetitions: '3'
    timeout-ms: '900000'
    artifact-name: librechat-chat
~~~

Give each job its own artifact name. Use read-only permissions, review artifacts before sharing, and keep the workflow optional until you understand baseline failures. Record how long setup took and whether the result affected the release decision.
