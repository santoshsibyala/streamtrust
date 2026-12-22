# RAGFlow citation persistence

`citation.regenerate-reload` checks whether each answer still cites its own passage after Regenerate and a page reload. `citation.multi-regenerate-reload` extends this to out-of-order and repeated citations within each answer. Both are app-specific contracts for RAGFlow v1.1.0 (default) and v0.27.2 (opt-in). They use a real Chromium browser, the saved session API and a scripted OpenAI-compatible provider. No model key is needed.

## Local setup

Before 0.15.0 is published, replace the npm registry install below with `npm install --save-dev /path/to/streamtrust-0.15.0.tgz` from a local `npm pack`. The Action example requires publication.

Use Node 22+, Git, Docker with Compose v2 or later supporting include and JSON config, and a trusted clean RAGFlow checkout. Allow several GB for images and services. The local test used a Docker VM with about 9 GB of memory. Start in a fresh directory. If you have an older generated adapter, generate a new copy separately and port any customizations.

```sh
npm init -y
npm install --save-dev --save-exact streamtrust@0.15.0
npx --no-install streamtrust init ragflow
(cd ragflow && npm install && npx playwright install --with-deps chromium)
export STREAMTRUST_RAGFLOW_ROOT="$PWD/.cache/ragflow-v1.1.0"
git clone --depth 1 --branch v1.1.0 https://github.com/infiniflow/ragflow.git "$STREAMTRUST_RAGFLOW_ROOT"
npx --no-install streamtrust verify --adapter ./ragflow/adapter.mjs --repetitions 3 --timeout-ms 900000
```

For a custom folder use `streamtrust init my-check --preset ragflow`. The checkout supplies Compose files and the public login encryption key. The preset verifies [the v1.1.0 commit](https://github.com/infiniflow/ragflow/tree/43ee1ef65c11b15f6979c7a487fed7cc47a3da98) and uses the official image pinned by digest in compat.mjs. RAGFlow is a separate [Apache-2.0 project](https://github.com/infiniflow/ragflow/blob/v1.1.0/LICENSE).

The preset starts a unique Compose project with MySQL, Elasticsearch 8.19.4 (overriding the tag's 8.11.3), Kvrocks, Silo, NATS and a Node fixture. Only the app HTTP port is published, on a random loopback port. Use a local Docker host. Each repetition uses a new synthetic user, browser context, dataset and chat. Normal cleanup removes the project and its volumes. Forced termination may leave a project with prefix stcite. Check Docker Compose projects before removing leftovers.

## RAGFlow v0.27.2 compatibility

For the version referenced by Olares Market chart 1.0.38, use a fresh directory with the 0.15.0 candidate installed. Run the following instead of the default initialization and checkout. Keep both variables set when verifying. Existing 0.14.0 adapters require regeneration in a new folder.

```sh
export STREAMTRUST_RAGFLOW_VERSION=v0.27.2
export STREAMTRUST_RAGFLOW_ROOT="$PWD/.cache/ragflow-v0.27.2"
git clone --depth 1 --branch v0.27.2 https://github.com/infiniflow/ragflow.git "$STREAMTRUST_RAGFLOW_ROOT"
npx --no-install streamtrust init ragflow
(cd ragflow && npm install && npx playwright install --with-deps chromium)
npx --no-install streamtrust verify --adapter ./ragflow/adapter.mjs --repetitions 3 --timeout-ms 900000
```

The preset pairs [revision a024bea0](https://github.com/infiniflow/ragflow/tree/a024bea0cd93f39e6652a42bf84dd20c55bc560b) with the v0.27.2 image digest in `compat.mjs`. It uses Redis, reads the older chunk IDs, skips the welcome message and uses session references by answer position when message references are absent. English markers such as `Fig. 2` are read as `[2]`. Both versions use the same citation checks. This exercises the RAGFlow image in Docker Compose. It does not run an Olares cluster or perform an upgrade.

Unset `STREAMTRUST_RAGFLOW_VERSION` and restore the v1.1.0 checkout path to return to the default. Other versions and mismatched checkouts are rejected.

## What counts as a pass

For `citation.regenerate-reload`:

1. Add two chunks to one document. Read their IDs from the chunk API. Enable only the first and send the question. Check the first saved answer, citation ID and text before clicking Regenerate.
2. Reverse availability with the chunk PATCH endpoint and confirm availability by reading it back. Use the actual Regenerate control. Require a distinct answer and the original turn, with the correct passage and ID on each.
3. Enable both chunks, reload the same session and read `GET /api/v1/chats/{chat}/sessions/{session}?include_reference=true`. Compare message IDs, text, reference IDs and passages. Hover over the two [1] markers in order and compare both previews.
4. Require exactly two streamed model requests with the correct passage in each system prompt. The earlier assistant reply can also appear in conversation history.

For `citation.multi-regenerate-reload`:

1. Add four distinct chunks. Enable Apollo-774 and Boreal-991 before the first answer, then switch availability to Cygnus-128 and Draco-563 before Regenerate. Restore all four before reload.
2. Read the retrieval indices from each actual system prompt. Require exactly the enabled pair of synthetic codes anywhere in that prompt, and generate three paragraphs citing `[ID:1]`, `[ID:0]`, `[ID:1]`. The fixture does not assume the retrieval order of either pair.
3. Match the prompt's indices to the independently recorded chunk IDs and passages. Check the first saved answer, both turns after Regenerate and the same turns after reload, including the order of each saved reference list.
4. Require three displayed citation markers (`[2]`, `[1]`, `[2]`) on each answer, with the expected paragraph text and all six visible hover previews before and after reload. The plain chat in v1.1.0 uses [markdown-content](https://github.com/infiniflow/ragflow/blob/43ee1ef65c11b15f6979c7a487fed7cc47a3da98/web/src/components/markdown-content/index.tsx#L321-L369), which displays the retrieval index plus one. Each preview must independently resolve to the passage selected by the original retrieval context. This covers the failure reported in [RAGFlow #8594](https://github.com/infiniflow/ragflow/issues/8594).

Reports include the pinned app, fault mode, named checks and boolean/count evidence. Raw prompts, credentials, IDs, screenshots and service logs stay out of the reports. Fixture or browser setup errors exit 2. The test uses constant embeddings and scripted answers. It does not measure ranking, factual accuracy, arbitrary documents, source deletion or behavior on production deployments.

## Negative controls

Set `STREAMTRUST_FIXTURE_FAULT` only for a control run with one repetition. Each should report FAIL and exit 1. Use a separate output directory per run.

| Value | Injected behavior |
| --- | --- |
| stale-answer | The provider replies with the old code on the second generation. |
| wrong-chunk | The test substitutes the other ID in its copy of the reloaded first reference. |
| wrong-preview | The test swaps the two observed browser preview texts. |
| first-chunk-preview | For the multi-citation scenario, the test replaces every reloaded preview with the first retrieved passage of its answer while leaving saved references intact. |
| hidden-preview | For the multi-citation scenario, the browser hides the first reloaded preview's passage while leaving its text and saved references intact. |

The four observation controls simulate errors in gathered observations or the browser DOM. Each control runs only its target scenario; a normal verify run executes both. See the [original discussion](https://github.com/infiniflow/ragflow/discussions/23763#discussioncomment-20515462) for the availability-switch technique.

## Run in CI

For v0.27.2, set both variables in the Action environment to match the compatibility example. On Ubuntu with Docker, run the setup steps above in the same job. Export the checkout path through the step environment. The workflow in `.github/workflows/ragflow.yml` uses the packed CLI and uploads the safe reports from the baseline and all controls. The [Action](https://github.com/santoshsibyala/streamtrust-action) can replace the verify command. Set `version` explicitly so the Action uses the same CLI as the generated adapter.

```yaml
- uses: santoshsibyala/streamtrust-action@v1
  env:
    STREAMTRUST_RAGFLOW_ROOT: ${{ github.workspace }}/.cache/ragflow-v1.1.0
  with:
    version: '0.15.0'
    adapter: ./ragflow/adapter.mjs
    timeout-ms: '900000'
```
