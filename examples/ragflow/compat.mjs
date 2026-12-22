// Select a tested checkout and image together. Never interpolate arbitrary tags.
export function profile(version = "v1.1.0") {
  switch (version) {
    case "v1.1.0":
      return {
        version,
        revision: "43ee1ef65c11b15f6979c7a487fed7cc47a3da98",
        image: "infiniflow/ragflow@sha256:98de5858713e8194747a555876b4eaceb66af961f21926fe510948bcb325e1fc",
        services: ["mysql", "es01", "kvrocks", "minio", "nats"],
        dataset: { parser_id: "general" },
        chunkKey: "chunk_id",
        marker: /^\[\d+\]$/,
        normalize: text => text,
      };
    case "v0.27.2":
      return {
        version,
        revision: "a024bea0cd93f39e6652a42bf84dd20c55bc560b",
        image: "infiniflow/ragflow@sha256:e6b3f1a185c0a70abb3a72e1092415df8c5c6a4fae0089545554f2936c4b27ab",
        services: ["mysql", "es01", "redis", "minio"],
        dataset: { chunk_method: "naive" },
        chunkKey: "id",
        marker: /^Fig\. \d+$/,
        normalize: text => text.replace(/Fig\. (\d+)/g, "[$1]"),
      };
    default:
      throw Error("STREAMTRUST_RAGFLOW_VERSION must be v1.1.0 or v0.27.2");
  }
}

export function savedAnswers(session, version) {
  const legacy = version === "v0.27.2";
  // The older client can assign the greeting an ID after regeneration.
  if (legacy && session.messages[0]?.role !== "assistant")
    throw Error("Expected RAGFlow prologue");
  return session.messages.slice(legacy ? 1 : 0)
    .filter(m => m.id && m.role === "assistant")
    .map((m, index) => ({
      id: m.id,
      text: m.content,
      refs: (m.reference?.chunks ?? (legacy ? session.reference?.[index]?.chunks : undefined))
        ?.map(c => ({ id: c.id ?? c.chunk_id, text: c.content ?? c.content_with_weight })),
    }));
}
