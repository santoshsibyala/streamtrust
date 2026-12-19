import { chromium } from "playwright";
import { setup } from "./setup.mjs";
import { start, revision, image } from "./stack.mjs";
import {
  evaluate,
  evaluateMulti,
  faultScenario,
  multiScenario,
  singleScenario,
  validateFault,
} from "./checks.mjs";

async function observePreviews(p, count, hideFirstPreview = false) {
  const markers = p.locator("bdi").filter({ hasText: /^\[\d+\]$/ });
  await markers.nth(count - 1).waitFor().catch((e) => {
    if (e.name !== "TimeoutError") throw e;
  });
  const markerCount = await markers.count();
  const groupSizes = await markers.evaluateAll((nodes) => {
    const groups = new Map();
    for (const node of nodes) {
      const answer = node.closest("p")?.parentElement;
      groups.set(answer, (groups.get(answer) ?? 0) + 1);
    }
    return [...groups.values()];
  });
  const previews = [];
  const visibleAnswers = [];
  for (let i = 0; i < Math.min(count, markerCount); i++) {
    const marker = markers.nth(i);
    visibleAnswers.push(
      await marker.evaluate(
        (node) => node.closest("p")?.innerText.trim() ?? "",
      ),
    );
    await marker.hover();
    const popup = p.getByText(/^The launch code for the orbital test is /);
    if (hideFirstPreview && i === 0) {
      await popup.waitFor({ state: "visible", timeout: 3500 });
      await popup.evaluate((node) =>
        node.style.setProperty("visibility", "hidden", "important"),
      );
    }
    const text = await popup
      .filter({ visible: true })
      .innerText({ timeout: 3500 })
      .catch((e) => {
        if (e.name !== "TimeoutError") throw e;
        return "";
      });
    previews.push(text);
    await p.mouse.move(5, 5);
    await popup.waitFor({ state: "hidden" });
  }
  return { markerCount, groupSizes, previews, visibleAnswers };
}

async function observe(stack, browser, fault, multi) {
  const { base, root } = stack;
  const { path, chat, auth, user, list, codes, api, wait } = await setup(
    root,
    base,
    multi,
  );
  const sources = codes.map((code) => {
    const text = "The launch code for the orbital test is " + code + ".";
    return {
      code,
      text,
      id: list.chunks.find((x) => x.content === text)?.chunk_id,
    };
  });
  if (
    sources.some((x) => !x.id) ||
    new Set(sources.map((s) => s.id)).size !== sources.length
  )
    throw Error("Invalid fixture");
  async function active(...enabled) {
    for (const [i, s] of sources.entries())
      await api(
        path,
        { available_int: enabled[i], chunk_ids: [s.id] },
        "PATCH",
      );
    for (let j = 0; j < 30; j++) {
      await wait(400);
      const items = (await api(path)).chunks;
      if (
        sources.every(
          (s, i) =>
            Number(items.find((x) => x.chunk_id === s.id)?.available) ===
            enabled[i],
        )
      )
        return;
    }
    throw Error("Availability did not settle");
  }
  await active(...(multi ? [1, 1, 0, 0] : [1, 0]));
  const offset = (await stack.requests()).length;
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    serviceWorkers: "block",
  });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(15000);
    await p.route("**/*", (r) =>
      r
        .request()
        .url()
        .startsWith(base + "/")
        ? r.continue()
        : r.abort(),
    );
    await p.addInitScript(
      ({ auth, user }) => {
        localStorage.setItem("Authorization", auth);
        localStorage.setItem("userInfo", JSON.stringify(user));
        localStorage.setItem("token", user.access_token);
      },
      { auth, user },
    );
    await p.goto(base + "/chat/" + chat.id);
    const question = "What is the launch code for the orbital test?";
    const input = p.getByPlaceholder("Type your message here...");
    await input.fill(question);
    await input.press("Enter");
    await p.waitForURL((u) => !!u.searchParams.get("conversationId"));
    const sid = new URL(p.url()).searchParams.get("conversationId");
    async function saved(count) {
      let rows;
      for (let j = 0; j < 30; j++) {
        await wait(350);
        const s = await api(
          "chats/" + chat.id + "/sessions/" + sid + "?include_reference=true",
        );
        rows = s.messages
          .filter((m) => m.id && m.role === "assistant")
          .map((m) => ({
            id: m.id,
            text: m.content,
            refs: m.reference?.chunks?.map((c) => ({
              id: c.id ?? c.chunk_id,
              text: c.content ?? c.content_with_weight,
            })),
          }));
        if (rows.length >= count && rows.every((m) => m.text && m.refs?.length))
          break;
      }
      return rows;
    }
    const before = await saved(1);
    await active(...(multi ? [0, 0, 1, 1] : [0, 1]));
    await p.getByText(question, { exact: true }).last().hover();
    await p.locator("button:has(.lucide-refresh-cw)").click();
    const after = await saved(2);
    const regeneratedBrowser = multi ? await observePreviews(p, 6) : null;
    await active(...sources.map(() => 1));
    await p.reload();
    await p.getByText(question, { exact: true }).last().waitFor();
    const reload = await saved(2);
    const reloadedBrowser = await observePreviews(
      p,
      multi ? 6 : 2,
      fault === "hidden-preview",
    );
    const requests = (await stack.requests()).slice(offset);
    const sameSession = new URL(p.url()).searchParams.get("conversationId") === sid;
    // These controls perturb observations only. The stale answer comes from the provider.
    if (multi) {
      if (fault === "first-chunk-preview")
        reloadedBrowser.previews = reloadedBrowser.previews.map((_, i) => {
          const first = requests[Math.floor(i / 3)]?.chunks?.find(
            (c) => c.index === 0,
          );
          return sources.find((s) => s.code === first?.code)?.text ?? "";
        });
      return evaluateMulti({
        sources, before, after, reload, regeneratedBrowser, reloadedBrowser,
        sameSession, requests,
      });
    }
    if (fault === "wrong-chunk" && reload[0]?.refs?.length)
      reload[0].refs[0].id = sources[1].id;
    if (fault === "wrong-preview") reloadedBrowser.previews.reverse();
    return evaluate({
      sources,
      before,
      after,
      reload,
      ...reloadedBrowser,
      sameSession,
      requests,
    });
  } finally {
    await ctx.close();
  }
}

export default async function create({ signal } = {}) {
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT || "";
  validateFault(fault);
  const stack = await start(fault, signal);
  let browser;
  try {
    browser = await chromium.launch();
  } catch {
    await stack.close();
    throw Error("RAGFlow requires Playwright Chromium");
  }
  return {
    name: "RAGFlow",
    scenarios: fault ? [faultScenario(fault)] : [singleScenario, multiScenario],
    metadata: async () => ({
      revision,
      image,
      scope:
        "RAGFlow-specific saved citation IDs, passages and browser previews after Regenerate and reload",
      negativeControl: fault || "none",
    }),
    async run(scenario) {
      try {
        return await observe(stack, browser, fault, scenario === multiScenario);
      } catch {
        throw Error(
          "RAGFlow fixture setup or browser observation failed. Check the pinned checkout, service health and browser compatibility.",
        );
      }
    },
    async close() {
      try {
        await browser.close();
      } finally {
        await stack.close();
      }
    },
  };
}
