# Changelog

## 0.21.1

- Add `desktop.quit-first-visible-text` for Cherry Studio v2.2.12, [suggested by Luv Udeshi](https://github.com/CherryHQ/cherry-studio/discussions/28392#discussioncomment-20774201). Verify that an unsaved four-character reply survives orderly quit on disk and after restart. Report an unobserved timing window as unsupported.
- Add separate controls for missing text before reopening and on the restored screen. Generate a fresh adapter to get the seventh scenario.

## 0.21.0

- Cherry Studio v2.2.12 on macOS Apple silicon gains two orderly quit checks. One verifies that the saved reply starts with the text visible just before confirmation while more text arrives. The other checks both active topics independently. Both inspect SQLite before reopening and verify the restored UI and database.
- Add targeted observation faults for a truncated prefix and a missing second topic. Thanks to [Luv Udeshi for suggesting both cases](https://github.com/CherryHQ/cherry-studio/discussions/28392#discussioncomment-20747966).
- Adapt the LibreChat preset to the v0.9.0-rc1 endpoint picker, server readiness, memory and schedule navigation and expanded agent view. Keep the default revision and assertions.
- Generate a fresh adapter to pick up these changes. Existing generated files are unchanged.

## 0.20.1

- Cherry Studio crash recovery requires an interrupted turn and a visible restart warning. Retaining partial text no longer fails the check. The report records the synthetic marker on disk and on screen separately.
- A pending turn may already contain checkpointed text. Pause and orderly quit still require the correct partial reply.
- Refresh a generated adapter in a fresh directory with `npx --yes streamtrust@0.20.1 init desktop --preset cherry-studio`. Updating the CLI alone leaves existing adapters unchanged.
- Thanks to [Luv Udeshi for the suggestion](https://github.com/CherryHQ/cherry-studio/discussions/28392#discussioncomment-20744558).

## 0.20.0

- Add `streamtrust init cherry-studio` for Cherry Studio v2.2.12 on macOS Apple silicon. Four desktop checks compare the UI and SQLite after Pause and restart, orderly quit during streaming, forced termination and assistant switching.
- Use an isolated profile and a local synthetic provider. Crash recovery checks the interruption state, without requiring partial-text retention after a forced kill.
- Include four opt-in observation faults for testing individual assertions. No new CLI runtime dependencies.

## 0.19.0

- Use `compare --policy policy.json` to allow reviewed, non-worsening baseline failures by exact scenario and assertion. JSON preserves the original verdict, Markdown lists reasons and JUnit marks carried scenarios skipped. Strict candidate gating remains the default.

## 0.18.0

- Compare repeated observations at one revision and list intermittent assertions.

## 0.17.0

- Add comparison.junit.xml alongside comparison JSON and Markdown.

## 0.16.0

- Added `streamtrust compare` for two verification reports. Markdown and JSON show changes in blocked runs, assertion failures, coverage and expected differences. The candidate retains its CI verdict. Incompatible or incomplete runs exit 2.

## 0.15.0

- Added opt-in RAGFlow v0.27.2 compatibility for both citation scenarios following the [Olares request](https://github.com/beclab/apps/discussions/4328#discussioncomment-20618140). Set `STREAMTRUST_RAGFLOW_VERSION=v0.27.2` with the matching checkout. Regenerate older adapters in a fresh folder. The default remains v1.1.0.

## 0.14.0

Thanks to [Linn (@IMaLLinn)](https://github.com/IMaLLinn) for contributing [PR #28](https://github.com/santoshsibyala/streamtrust/pull/28).

- The new `citation.multi-regenerate-reload` scenario runs alongside the original single-citation check on RAGFlow v1.1.0. It checks repeated and out-of-order citations against the actual retrieval context, then verifies saved references and six browser previews before and after reload.
- Two new controls simulate previews resolving to the first chunk and a hidden preview. The preset now has five negative controls.
- Existing generated adapters keep their old behavior. Generate a fresh adapter in a new directory with `npx --yes streamtrust@0.14.0 init ragflow` and follow the [setup guide](https://github.com/santoshsibyala/streamtrust/tree/v0.14.0/examples/ragflow). Set the Action's `version` input to `'0.14.0'` when running this preset.

## 0.13.0

- Add opt-in `--expected-differences <file>` and `runVerification` rules for exact adapter, scenario and assertion names with a required reason. Existing runs keep their default behavior.
- Keep raw outcomes in reports. Count `EXPECTED_DIFFERENCE` separately from passes and mark it skipped in JUnit. Unexpected passes and unlisted failures block CI. Invalid rules and missing assertions produce harness errors.
- Add LibreChat memory controls for simulated UI differences, stale rules and unrelated regressions.

## 0.12.0

- Add `streamtrust init ragflow` and `--preset ragflow` for RAGFlow v1.1.0. The app-specific `citation.regenerate-reload` scenario checks saved source IDs, passages and browser previews across regeneration and reload.
- Include a local scripted provider, disposable Docker Compose project and three negative controls. No model key or new CLI dependencies are required.

## 0.11.0

- Add five opt-in MCP side-effect checks for LibreChat v0.8.9. Generate a fresh adapter and select `STREAMTRUST_LIBRECHAT_SUITES=effects`. Chat remains the default. The combined suite contains 31 scenarios.
- Track browser disconnection, tool dispatches, handler entries and committed synthetic tickets separately. Test reconnecting during execution, completion while away, lost acknowledgment, same-key Regenerate and a stdio process exit after commit.
- Report recovery separately from duplicate prevention. The local ticket fixture provides idempotency. A closed transport can leave one ticket without recovering.
- Add five duplicate-ticket negative controls and a dedicated Ubuntu workflow matrix entry. No new package dependencies.

## 0.10.0

- Add five opt-in LibreChat v0.8.9 Scheduled Chats checks for configuration after reload, saved Run Now results, pause and resume eligibility, deletion and duplicate creates and concurrent manual runs.
- Generate a fresh adapter and set `STREAMTRUST_LIBRECHAT_SUITES=schedules`. Chat remains the default. The combined suite has 26 scenarios.
- Add five simulated negative controls and a separate Ubuntu matrix job. No timer, restart or multi-replica testing.

## 0.9.0

- Add five opt-in LibreChat v0.8.9 checks for personal memory after reload, delivery across chats, updates, deletion and isolation between two synthetic users.
- Generate a fresh adapter and set `STREAMTRUST_LIBRECHAT_SUITES=memory`. Chat remains the default. The combined suite now runs 21 scenarios.
- Add five simulated memory controls and a sixth that verifies cross-user delivery from deliberately seeded MongoDB state. Split LibreChat CI into suite jobs. No new runtime dependencies.

## 0.8.0

- LibreChat v0.8.9 now has four opt-in native prompt checks for saved content after reload, variable substitution at the provider, version promotion and isolation between two synthetic users.
- Generate a fresh LibreChat adapter for `STREAMTRUST_LIBRECHAT_SUITES=prompts`. The default remains chat. `all` now runs 16 scenarios. No new runtime dependencies.

## 0.7.0

- LibreChat agent requests now track refreshed browser credentials and retry once on HTTP 401. Missing login authorization and agent API status errors are reported without revealing tokens.
- Added v0.8.9 negative controls for duplicate tickets, dropped instructions and a quote executed after Stop. The Stop scenario checks tool execution separately from final answer visibility.

- LibreChat: opt in to four agent checks and four MCP checks with `STREAMTRUST_LIBRECHAT_SUITES=agents,mcp`. The original four chat checks remain the default. Generate a new preset folder to get the additional helpers. No new npm dependencies.
- The duplicate operation check covers a browser reconnect during one pending turn, not manual resubmission or exactly-once guarantees.

## 0.6.2

- Fixed: LibreChat model selection accepts the accessible “selected” suffix and waits for the fixture model label before submitting. This prevents intermittent pre-submit harness errors on v0.8.9 without changing lifecycle assertions.
- Added: browser regression coverage for selected/unselected options, delayed readiness, and a model that never becomes ready. The LibreChat workflow tests the helper from the packed, generated preset.
- Existing generated adapters are not updated by upgrading the CLI alone. Generate the LibreChat preset in a new directory and merge both `adapter.mjs` and the new `model-selection.mjs` into customized adapters.

## 0.6.1

- Fixed: generated browser adapters now declare Playwright and give a folder-specific install command when it is missing. LibreChat also declares its MongoDB dependencies.

## 0.6.0

### Breaking changes

Generated adapters use the following scenario names in reports. Update any CI filters or comparisons that use the old names.

| Preset | 0.5.0 name | 0.6.0 name |
| --- | --- | --- |
| http | `persistence` | `persistence.http-sse` |
| http | `cancellation` | `cancellation.http-sse` |
| http | `retry` | `retry.http-sse` |
| nextchat | `persistence` | `persistence.saved-turn` |
| nextchat | `cancellation` | `cancellation.saved-partial` |
| open-webui | `persistence.shared` | `persistence` |
| open-webui | `regeneration.shared-active-sibling` | `regeneration` |
| open-webui | `error-retry.shared-saved-visible` | `error-retry` |

No scenario names changed in librechat or vercel-ai. Open WebUI retains its active-selection checks.

To refresh an existing adapter, run `npx streamtrust@0.6.0 init fresh-adapter --preset <preset>` in a new directory and merge the generated files into your customized copy.

**Optional revision overrides for your own CI.** Omit these settings to keep the reproducible defaults.

- NextChat: set `STREAMTRUST_NEXTCHAT_REF` to a full lowercase commit SHA, or to `current` to test HEAD in the clean checkout at `STREAMTRUST_NEXTCHAT_ROOT`.
- LibreChat: set `STREAMTRUST_LIBRECHAT_COMMIT=current` to test the existing clean checkout, or supply an expected full lowercase commit SHA.
- Open WebUI: set `STREAMTRUST_OPEN_WEBUI_IMAGE` to a local image ID or a pulled repository digest, and `STREAMTRUST_OPEN_WEBUI_REF` to its expected full lowercase commit SHA. Alternatively, set the ref to `current` and point `STREAMTRUST_OPEN_WEBUI_ROOT` at the checkout. The image’s OCI revision label must match.

## 0.5.0

- Add the Open WebUI preset, a pinned upstream Docker image, named lifecycle contracts and a packed-CLI integration workflow.

## 0.4.0

- Added `streamtrust init nextchat` and `--preset nextchat`. A local provider and Playwright exercise a separate MIT-licensed NextChat checkout at `1d3dc331512929a4b1d3e82354e72acce33b5c7a`.
- Four scenarios check persistence across reload, stopping a partial reply, regenerating an answer and retrying after a provider disconnect. The adapter reads NextChat's browser-local saved history.
- Added the NextChat setup and CI guide, a packed-package integration workflow, and npm discovery keywords.
