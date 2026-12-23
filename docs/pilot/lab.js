const list = document.getElementById("live");
const statusLine = document.getElementById("fresh");
const names = {
  librechat: "LibreChat",
  nextchat: "NextChat",
  "open-webui": "Open WebUI",
  ragflow: "RAGFlow",
  "vercel-ai": "Vercel AI SDK",
};
async function refresh() {
  const fetchJSON = async (url) => {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    return response.json();
  };
  let rows,
    fallback = false;
  try {
    rows = await fetchJSON(
      "https://raw.githubusercontent.com/santoshsibyala/streamtrust/lab-results/lab.json",
    );
  } catch {
    fallback = true;
    rows = await Promise.all(
      (await fetchJSON("lab/index.json")).map((x) =>
        fetchJSON("lab/" + x.file),
      ),
    );
  }
  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    e.textContent = text || "";
    if (cls) e.className = cls;
    return e;
  };
  const link = (text, url) => {
    const a = el("a", text);
    a.href = url;
    return a;
  };
  for (const row of rows) {
    const { app, profile, revision, cli, status, run, results, expected } = row;
    if (
      !Object.hasOwn(names, app) ||
      !/^https:\/\/github\.com\/santoshsibyala\/streamtrust\/actions\/runs\/\d+$/.test(
        run.url,
      )
    )
      throw Error();
    const passed = results.filter((r) => r.classification === "PASS").length;
    const card = el("article", "", status === "PASS" ? "ok" : "review");
    const info = el("div"),
      score = el("div", "", "score"),
      proof = el("div", "", "proof");
    info.append(el("h2", names[app]), el("div", profile, "pin"));
    score.append(el("strong", status), passed + "/" + expected + " passed");
    proof.append(
      link("Workflow ↗", run.url),
      el("br"),
      " " + run.startedAt.slice(0, 10) + " UTC",
    );
    const detail = el("details"),
      counts = new Map();
    for (const r of results) {
      const n = counts.get(r.scenario) || [0, 0];
      n[0] += Number(r.classification === "PASS");
      n[1]++;
      counts.set(r.scenario, n);
    }
    const ul = el("ul");
    for (const [s, [p, t]] of counts) {
      const li = el("li");
      li.append(el("span", s), el("b", p + "/" + t + " passed"));
      ul.append(li);
    }
    const file = link(
      "Download JSON",
      URL.createObjectURL(
        new Blob([JSON.stringify(row, null, 2)], { type: "application/json" }),
      ),
    );
    file.download = app + "-" + profile + ".json";
    const age = Date.now() - Date.parse(run.startedAt);
    const stale =
      age > 9 * 86400000 && !(app === "librechat" && profile !== "v0.8.9");
    detail.append(
      el("summary", counts.size + " scenarios · Inspect results"),
      ul,
      "Source " +
        run.headSha +
        " · " +
        run.startedAt +
        " · " +
        row.issues.join(" "),
    );
    const scope = el("div", "", "scope");
    scope.append(
      el(
        "div",
        (app === "vercel-ai" ? "SDK " : "Revision ") +
          (revision.join(", ") || "unavailable"),
        "pin",
      ),
      el("div", "CLI " + cli.join(", ") + (stale ? " · Refresh overdue" : "")),
      file,
    );
    card.append(info, scope, score, proof, detail);
    list.append(card);
  }
  statusLine.textContent = fallback
    ? "Live feed unavailable. Showing the dated fallback snapshot."
    : "Latest recorded run for each build · UTC";
}
refresh().catch(
  () =>
    (statusLine.textContent =
      "Unable to read the lab data. Check the linked workflows below."),
);
