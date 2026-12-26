const apps = {
  librechat: [
    "LibreChat · v0.8.9",
    ["chat", "agents", "mcp", "effects", "prompts", "memory", "schedules"],
    "Node 24 · disposable MongoDB · schedules use Run Now",
  ],
  nextchat: [
    "NextChat · 1d3dc3315",
    [
      "persistence.saved-turn",
      "cancellation.saved-partial",
      "regeneration.replace-turn",
      "error-retry.replace-turn-same-session",
    ],
    "Yarn Classic · Chromium · IndexedDB",
  ],
  "open-webui": [
    "Open WebUI · c38885a1a",
    [
      "persistence",
      "cancellation.provider-abort-saved-partial",
      "regeneration",
      "error-retry",
    ],
    "Docker · pinned image · saved-chat API",
  ],
  ragflow: [
    "RAGFlow · v1.1.0",
    ["citation.regenerate-reload", "citation.multi-regenerate-reload"],
    "Docker Compose · large image downloads · use a fresh runner",
  ],
  "vercel-ai": [
    "Vercel AI SDK · 7.0.138",
    ["persistence", "cancellation", "regeneration", "error-retry"],
    "Bundled Next.js reference app · synthetic provider",
  ],
};
function workflow(app, checks, reps, own = false, legacy = false) {
  const libre = app === "librechat",
    next = app === "nextchat",
    rag = app === "ragflow";
  if (
    !Object.hasOwn(apps, app) ||
    !checks.length ||
    !checks.every((c) => apps[app][1].includes(c)) ||
    ![1, 3, 5].includes(reps) ||
    (own && !(libre || next))
  )
    throw Error("Select at least one check");
  const rev = own ? "current" : "d4e85d2205c78413ee27d631d7e3b7313556f21d";
  const tag = legacy ? "v0.27.2" : "v1.1.0";
  const root = "${{ github.workspace }}/app";
  const env = libre
    ? {
        LIBRECHAT_ROOT: root,
        LIBRECHAT_COMMIT: rev,
        LIBRECHAT_SUITES: checks.join(","),
      }
    : next
      ? {
          NEXTCHAT_ROOT: root,
          NEXTCHAT_REF: own
            ? "current"
            : "1d3dc331512929a4b1d3e82354e72acce33b5c7a",
        }
      : rag
        ? { RAGFLOW_ROOT: root, RAGFLOW_VERSION: tag }
        : {};
  const setup = libre
    ? "node integration/setup.mjs"
    : next
      ? "(cd app && npx --yes --package=yarn@1.22.22 -- yarn install --frozen-lockfile --ignore-scripts)"
      : rag
        ? "git clone --depth 1 --branch " +
          tag +
          " https://github.com/infiniflow/ragflow.git app"
        : app === "vercel-ai"
          ? "node integration/setup.mjs"
          : "";
  const filter = !libre && checks.length < apps[app][1].length;
  return `name: StreamTrust · ${app}
on: workflow_dispatch
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    timeout-minutes: 70
${
  Object.keys(env).length
    ? "    env:\n" +
      Object.entries(env)
        .map(([k, v]) => "      STREAMTRUST_" + k + ": '" + v + "'")
        .join("\n") +
      "\n"
    : ""
}    steps:
${
  own || next
    ? `      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
${
  own
    ? ""
    : `          repository: ChatGPTNextWeb/NextChat
          ref: ${env.NEXTCHAT_REF}
`
}          path: app
          persist-credentials: false
`
    : ""
}      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1
        with:
          node-version: '${libre ? 24 : 22}'
          package-manager-cache: false
      - name: Prepare isolated browser adapter
        run: |
          npx --yes streamtrust@0.21.0 init integration --preset ${app}
          (cd integration && npm pkg set dependencies.streamtrust=0.21.0)
${setup ? "          " + setup + "\n" : ""}${
    filter
      ? `          cat > integration/selected.mjs <<'JS'
          import create from './adapter.mjs'
          export default async options => {
            const adapter = await create(options)
            const selected = ${JSON.stringify(checks)}
            if (!selected.every(s => adapter.scenarios.includes(s))) throw Error('Preset mismatch')
            adapter.scenarios = selected
            return adapter
          }
          JS
`
      : ""
  }      - uses: santoshsibyala/streamtrust-action@e8bb49b12b509ecb785647038e6c09702a96da47 # v1.2.6 candidate
        with:
          version: '0.21.0'
          adapter: ./integration/${filter ? "selected" : "adapter"}.mjs
          install-dependencies: 'true'
          repetitions: '${reps}'
          timeout-ms: '2400000'
          artifact-name: streamtrust-${app}
          fail-on: failures
`;
}
export { apps, workflow };
if (typeof document !== "undefined") {
  const by = (id) => document.getElementById(id),
    app = by("app"),
    options = by("choices"),
    preview = by("preview");
  for (const [k, [label]] of Object.entries(apps))
    app.add(new Option(label, k));
  const init = () => {
    const [label, checks, info] = apps[app.value];
    by("own").checked = by("legacy").checked = false;
    by("own").parentElement.hidden = !["librechat", "nextchat"].includes(
      app.value,
    );
    by("legacy").parentElement.hidden = app.value !== "ragflow";
    by("info").textContent = info;
    options.replaceChildren();
    for (const c of checks) {
      const el = document.createElement("label"),
        box = document.createElement("input");
      box.type = "checkbox";
      box.value = c;
      box.checked = app.value !== "librechat" || c === "chat";
      el.append(box, " " + c);
      options.append(el);
    }
    update();
  };
  function update() {
    const selected = [...options.querySelectorAll(":checked")].map(
      (i) => i.value,
    );
    const valid = selected.length > 0;
    by("copy").disabled = by("download").disabled = !valid;
    by("status").textContent = valid
      ? selected.length + " selected · manual run"
      : "Select a check to continue";
    preview.textContent = valid
      ? workflow(
          app.value,
          selected,
          Number(by("runs").value),
          by("own").checked,
          by("legacy").checked,
        )
      : "";
  }
  app.onchange = init;
  by("settings").onchange = update;
  by("copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(preview.textContent);
      by("status").textContent = "Workflow copied";
    } catch {
      const r = document.createRange();
      r.selectNodeContents(preview);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      by("status").textContent = "Selected. Copy with Ctrl+C or ⌘C.";
    }
  };
  by("download").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([preview.textContent], { type: "text/yaml" }),
    );
    a.download = "streamtrust-" + app.value + ".yml";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  };
  app.value = Object.hasOwn(apps, location.hash.slice(1))
    ? location.hash.slice(1)
    : "librechat";
  init();
}
