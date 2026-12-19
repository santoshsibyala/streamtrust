import { readFileSync } from "node:fs";
import c from "node:crypto";
import { join } from "node:path";
export async function setup(repo, base, multi = false) {
  const key = readFileSync(join(repo, "web/src/utils/index.ts"), "utf8").match(
    /BEGIN PUBLIC KEY-----(.*?)-----END/,
  )[1];
  const email = "local" + c.randomUUID().slice(0, 8) + "@example.test",
    password = c
      .publicEncrypt(
        {
          key: Buffer.from(key, "base64"),
          type: "spki",
          format: "der",
          padding: c.constants.RSA_PKCS1_PADDING,
        },
        Buffer.from(
          Buffer.from(c.randomBytes(20).toString("hex")).toString("base64"),
        ),
      )
      .toString("base64");
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let auth, user;
  async function api(path, body, method = body ? "POST" : "GET") {
    const form = body instanceof FormData;
    const res = await fetch(base + "/api/v1/" + path, {
      method,
      signal: AbortSignal.timeout(30000),
      redirect: "error",
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(form ? {} : { "Content-Type": "application/json" }),
      },
      body: form ? body : JSON.stringify(body),
    });
    const raw = await res.text();
    let j;
    try {
      j = JSON.parse(raw);
    } catch {
      throw Error(path + " " + res.status + " " + raw.slice(0, 90));
    }
    if (j.code || !res.ok)
      throw Error(path + " " + res.status + " " + j.message?.slice(0, 210));
    if (path === "auth/login") {
      auth = res.headers.get("Authorization");
      user = j.data;
    }
    return j.data;
  }

  await api("users", { email, nickname: "Tester", password });
  await api("auth/login", { email, password });
  if (!auth) throw Error("Login failed");
  let provider = "OpenAI-API-Compatible";
  await api("providers", { provider_name: provider }, "PUT");
  const types = [
    ["chat", "cite"],
    ["embedding", "embed"],
  ];
  await api("providers/" + provider + "/instances", {
    instance_name: "local",
    api_key: "synthetic",
    region: "default",
    base_url: "http://fixture:8000/v1",
    model_info: types.map(([t, n]) => ({
      model_name: n,
      model_type: [t],
      max_tokens: 8192,
    })),
  });
  for (let [t, n] of types)
    await api(
      "models/default",
      {
        model_provider: provider,
        model_instance: "local",
        model_type: t,
        model_name: n,
      },
      "PATCH",
    );

  let ds = await api("datasets", {
    name: "Launch",
    parse_type: 1,
    parser_id: "general",
  });
  let path = "datasets/" + ds.id + "/documents";
  const fd = new FormData();
  fd.append(
    "file",
    new Blob(["Synthetic evidence."], { type: "text/plain" }),
    "codes.txt",
  );
  let doc = (await api(path, fd))[0];
  path += "/" + doc.id + "/chunks";
  let codes = ["Apollo-774", "Boreal-991"];
  if (multi) codes.push("Cygnus-128", "Draco-563");
  for (let code of codes)
    await api(path, {
      content: "The launch code for the orbital test is " + code + ".",
    });
  let list;
  for (let n = 0; n < 20; n++) {
    await wait(700);
    list = await api(path);
    if (list.chunks?.length === codes.length) break;
  }
  if (list.chunks?.length !== codes.length) throw Error("Indexing failed");
  let chat = await api("chats", {
    name: "Citation check",
    dataset_ids: [ds.id],
    similarity_threshold: 0.1,
  });

  return { base, path, chat, auth, user, list, codes, api, wait };
}
