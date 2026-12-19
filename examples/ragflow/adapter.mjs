import { chromium } from "playwright";
import { setup } from "./setup.mjs";
import { start, revision, image } from "./stack.mjs";
import { evaluate, validateFault } from "./checks.mjs";

async function observe(stack, browser, fault) {
  const { base, root } = stack;
  const { path, chat, auth, user, list, codes, api, wait } = await setup(
    root,
    base,
  );
  const sources = codes.map((code) => {
    const text = "The launch code for the orbital test is " + code + ".";
    return {
      code,
      text,
      id: list.chunks.find((x) => x.content === text)?.chunk_id,
    };
  });
  if (sources.some((x) => !x.id) || sources[0].id === sources[1].id)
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
  await active(1, 0);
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
    await active(0, 1);
    await p.getByText(question, { exact: true }).last().hover();
    await p.locator("button:has(.lucide-refresh-cw)").click();
    const after = await saved(2);
    await active(1, 1);
    await p.reload();
    await p.getByText(question, { exact: true }).last().waitFor();
    const reload = await saved(2);
    const markers = p.locator("bdi").filter({ hasText: "[1]" });
    await markers
      .nth(1)
      .waitFor()
      .catch((e) => {
        if (e.name !== "TimeoutError") throw e;
      });
    const markerCount = await markers.count();
    const previews = [];
    const visibleAnswers = [];
    for (let i = 0; i < Math.min(2, markerCount); i++) {
      const marker = markers.nth(i);
      visibleAnswers.push(
        await marker.evaluate(
          (node) => node.closest("p")?.innerText.trim() ?? "",
        ),
      );
      await marker.hover();
      const popup = p.getByText(/^The launch code for the orbital test is /);
      const text = await popup.innerText({ timeout: 3500 }).catch((e) => {
        if (e.name !== "TimeoutError") throw e;
        return "";
      });
      previews.push(text);
      await p.mouse.move(5, 5);
      await popup.waitFor({ state: "hidden" });
    }
    // These controls perturb observations only. The stale answer comes from the provider.
    if (fault === "wrong-chunk" && reload[0]?.refs?.length)
      reload[0].refs[0].id = sources[1].id;
    if (fault === "wrong-preview") previews.reverse();
    return evaluate({
      sources,
      before,
      after,
      reload,
      markerCount,
      previews,
      visibleAnswers,
      sameSession: new URL(p.url()).searchParams.get("conversationId") === sid,
      requests: (await stack.requests()).slice(offset),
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
    scenarios: ["citation.regenerate-reload"],
    metadata: async () => ({
      revision,
      image,
      scope:
        "RAGFlow-specific saved citation IDs, passages and browser previews after Regenerate and reload",
      negativeControl: fault || "none",
    }),
    async run() {
      try {
        return await observe(stack, browser, fault);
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
