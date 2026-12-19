import http from "node:http";
import { fileURLToPath } from "node:url";

export function retrievalContext(messages) {
  return messages
    .filter((m) => m.role === "system" && typeof m.content === "string")
    .flatMap((m) =>
      [...m.content.matchAll(
        /^ID: (\d+)\r?\n(?:├── [^\r\n]*\r?\n)*└── Content:\r?\n([^\r\n]*)/gm,
      )].map(
        ([, index, passage]) => ({
          index: Number(index),
          code: passage.match(
            /^The launch code for the orbital test is (Apollo-774|Boreal-991|Cygnus-128|Draco-563)\.$/,
          )?.[1] ?? null,
        }),
      ),
    );
}

export function observeRequest(messages) {
  const found = [
    ...new Set(
      messages.filter((m) => m.role === "system").flatMap((m) =>
        JSON.stringify(m.content ?? "").match(/Apollo-774|Boreal-991|Cygnus-128|Draco-563/g) || [],
      ),
    ),
  ];
  return {
    apollo: found.includes("Apollo-774"),
    boreal: found.includes("Boreal-991"),
    chunks: retrievalContext(messages),
    found,
  };
}

export function multiAnswer(chunks) {
  const first = chunks.find((chunk) => chunk.index === 0)?.code;
  const second = chunks.find((chunk) => chunk.index === 1)?.code;
  if (chunks.length !== 2 || !first || !second || first === second)
    return "No two matching codes.";
  return [
    "The first cited launch code is " + second + ". [ID:1]",
    "The second cited launch code is " + first + ". [ID:0]",
    "The repeated launch code is " + second + ". [ID:1]",
  ].join("\n\n");
}

const server = http
  .createServer(async (req, res) => {
    let str = "";
    for await (const x of req) str += x;
    let q = JSON.parse(str || "{}"),
      json = (v) => {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(v));
      };
    const usage = {
      prompt_tokens: 20,
      completion_tokens: 12,
      total_tokens: 32,
    };
    if (req.url.endsWith("/embeddings"))
      return json({
        model: q.model,
        object: "list",
        usage,
        data: (Array.isArray(q.input) ? q.input : [q.input]).map(
          (_, index) => ({
            index,
            object: "embedding",
            embedding: Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0)),
          }),
        ),
      });
    if (req.url.endsWith("/models"))
      return json({
        object: "list",
        data: ["cite", "embed"].map((id) => ({ id, object: "model" })),
      });
    const observation = observeRequest(q.messages || []);
    const { found, chunks } = observation;
    if (q.stream) console.log(JSON.stringify(observation));
    if (process.env.STALE === "1" && found[0] === "Boreal-991")
      found[0] = "Apollo-774";
    const content =
      found.length === 1
        ? "The launch code is " + found[0] + ". [ID:0]"
        : multiAnswer(chunks);
    const base = {
      id: "chatcmpl-fixture",
      created: Math.floor(Date.now() / 1000),
      model: q.model,
    };
    if (!q.stream)
      return json({
        ...base,
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content },
            finish_reason: "stop",
          },
        ],
        usage,
      });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const delta of [{ role: "assistant", content }, {}])
      res.write(
        "data: " +
          JSON.stringify({
            ...base,
            object: "chat.completion.chunk",
            choices: [
              { index: 0, delta, finish_reason: delta.content ? null : "stop" },
            ],
          }) +
          "\n\n",
      );
    res.end("data: [DONE]\n\n");
  });
if (process.argv[1] === fileURLToPath(import.meta.url)) server.listen(8000);
