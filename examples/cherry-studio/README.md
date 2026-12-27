# Cherry Studio desktop checks

This preset drives the English macOS Apple silicon build of [Cherry Studio v2.2.12](https://github.com/CherryHQ/cherry-studio/releases/tag/v2.2.12) with Playwright over Electron CDP. It opens real windows and quits or forcibly terminates **only the test instance**. Run in an isolated desktop session with other Cherry Studio instances closed. No model account, keys, external inference or separate Chromium download is needed. Cherry Studio may perform its own update checks.

## Setup

Use native arm64 Node 22+, macOS with a graphical session and the system sqlite3. From an empty project with the CLI installed, download and check the separate app bundle.

```sh
curl -fL https://github.com/CherryHQ/cherry-studio/releases/download/v2.2.12/Cherry-Studio-2.2.12-mac-arm64.zip -o cherry.zip
echo '186d1643146a8a0c70b5e97547564387df5af55b2bb0077cd1eb07a609c19576  cherry.zip' | shasum -a 256 -c - && ditto -xk cherry.zip app
export STREAMTRUST_CHERRY_APP="$PWD/app/Cherry Studio.app"
npx --no-install streamtrust init cherry-studio
(cd cherry-studio && npm install)
npx --no-install streamtrust verify --adapter cherry-studio/adapter.mjs --repetitions 3 --timeout-ms 900000
```

The default bundle path is /Applications/Cherry Studio.app. To customize the adapter directory, use `streamtrust init desktop --preset cherry-studio`. Run one verifier at a time. The application is distributed separately.

## What counts as a pass

All seven contracts are Cherry Studio specific. Each trial starts from a separate copy of a fresh, empty normal topic database. The adapter sets up a second assistant and a loopback OpenAI-compatible provider in the disposable LM Studio slot. It never requires an existing profile. The provider normally sends six deltas per topic and holds each connection open. The active-stream check keeps sending numbered deltas until disconnection. The test waits for visible partial text and the Pause button. It checks the same assistant message and topic in Data/cherrystudio.sqlite, the original prompt on screen and one generation request per topic.

| Scenario | Intervention and expected result |
|---|---|
| desktop.stop-restart | Click Pause (Stop), check saved text and paused status, quit and reopen the same profile. The partial must survive on disk and on screen. |
| desktop.quit-streaming | Request orderly shutdown during streaming and choose Interrupt and quit. Verify the paused partial on disk before reopening and again in the UI and SQLite. |
| desktop.quit-first-visible-text | Quit as soon as the first four characters appear. Require the same paused reply in SQLite before reopening and after restart, with the exact text visible in the restored topic. |
| desktop.quit-active-stream | Require visible text to grow while the confirmation is open. Sample the visible prefix just before clicking Interrupt and quit. Before reopening, the paused text must contain that prefix at the start and be a prefix of the actual provider output. Allow extra in-flight text. Require the same saved text after restart in SQLite and on screen. |
| desktop.quit-two-topics | Start two distinct normal topics. Both streams must be open and both turns pending at confirmation. Verify each paused answer against its own topic and message before reopening and after restart. Visit both topics and check that neither shows the other's answer. |
| desktop.crash-recovery | Kill the test main process while streaming. After restart, require the interrupted turn in SQLite and the visible restart warning. Partial text may survive or disappear. |
| desktop.assistant-switch | Pause, open a chat under Bravo, check the partial is absent there, then return to the original Cherie topic. Verify its saved and displayed partial. |

Starting with 0.20.1, crash recovery records the synthetic first-chunk marker separately in `evidence.partialInStorage` and `evidence.partialOnScreen`. These booleans do not affect the verdict. They indicate marker retention, not an exact transcript match. The existing `savedAfter` field tests an exact paused reply, so it is false for an interrupted turn. Earlier crash reports have two extra assertions. Regenerate the adapter in a fresh directory with `npx --yes streamtrust@0.21.1 init desktop --preset cherry-studio` and port local edits before comparing runs.

The [two additional checks](https://github.com/CherryHQ/cherry-studio/discussions/28392#discussioncomment-20747966) in 0.21.0 separate continued token delivery from concurrency. The two-topic case holds both connections open after the scripted chunks. The active case samples rendered text, with surrounding whitespace trimmed. It does not require an exact final token count.

The [early-quit case](https://github.com/CherryHQ/cherry-studio/discussions/28392#discussioncomment-20774201) sends a short word followed by whitespace to allow rendering. It samples the pending row when text is visible and immediately before confirming quit. If the text is already saved or the active, unsaved window cannot be established, the check returns `UNSUPPORTED`. A save can still occur between the last sample and the click. This check verifies the outcome without attributing it to a particular write.

Orderly shutdown uses SIGTERM and requires exit 0. Forced termination uses SIGKILL. The crash expectation describes this build's behavior. A pass does not imply crash-proof persistence. These checks exclude temporary chats, power loss, other platforms and server billing. UI automation and startup errors are inconclusive (exit 2). Reports contain check outcomes, flags and counts. No profile databases or conversation screenshots are exported.

## Negative controls and CI

The [macOS workflow](../../.github/workflows/cherry-studio.yml) installs the packed candidate and checks each control independently. Example for the generated folder:

```sh
STREAMTRUST_FIXTURE_FAULT=missing-interruption npx --no-install streamtrust verify --adapter cherry-studio/adapter.mjs --repetitions 1 --output reports/missing-interruption
```

Expect exit 1 and exactly one failed assertion. These controls simulate incorrect observations after real interactions. They are not upstream defects.

| Fault | Observation changed |
|---|---|
| lost-first-save | Remove the first visible text from the database observation before reopening. |
| lost-first-display | Remove the first visible text from the restored screen observation. |
| truncated-live-prefix | Remove the last visible character from the pre-reopen observation while leaving the restart intact. |
| lost-second-topic | Remove the second topic from the pre-reopen observation while leaving the restart intact. |
| lost-stopped-text | Remove the partial from the reopened screen. |
| lost-quit-text | Drop the text from the final saved-message observation. |
| missing-interruption | Remove the restart warning from the screen observation. |
| wrong-topic | Substitute a different topic identity after switching. |

Leave STREAMTRUST_FIXTURE_FAULT unset for ordinary runs. See [the community discussion](https://github.com/CherryHQ/cherry-studio/discussions/28392#discussioncomment-20740484) for the recovery expectations.
