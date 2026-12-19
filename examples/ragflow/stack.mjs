import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const exec = promisify(execFile);
export const revision = "43ee1ef65c11b15f6979c7a487fed7cc47a3da98";
export const image =
  "infiniflow/ragflow@sha256:98de5858713e8194747a555876b4eaceb66af961f21926fe510948bcb325e1fc";
export async function start(fault, signal) {
  const root = process.env.STREAMTRUST_RAGFLOW_ROOT;
  if (
    !root ||
    (
      await exec("git", ["-C", root, "rev-parse", "HEAD"]).catch(() => ({
        stdout: "",
      }))
    ).stdout.trim() !== revision
  )
    throw Error(
      "Set STREAMTRUST_RAGFLOW_ROOT to a clean RAGFlow v1.1.0 checkout",
    );
  const cwd = resolve(root, "docker");
  const dir = await mkdtemp(join(tmpdir(), "st-ragflow-"));
  const file = join(dir, "compose.json");
  const project = "stcite" + randomUUID().replaceAll("-", "");
  const run = async (args, opts = {}) =>
    (
      await exec("docker", ["compose", ...args], {
        cwd,
        timeout: 480000,
        maxBuffer: 8388608,
        ...opts,
      })
    ).stdout;
  const compose = (...args) =>
    run(["-p", project, "-f", file, ...args], {
      cwd: dir,
      ...(args[0] === "down" ? {} : { signal }),
    });
  let started = false;
  const close = async () => {
    if (started)
      await compose("down", "--volumes", "--timeout", "6").catch(() => {
        throw Error("RAGFlow cleanup failed for " + project);
      });
    await rm(dir, { recursive: true, force: true });
  };
  try {
    // Resolve upstream bind paths first, then isolate every resource and publish only the UI.
    const env = Object.fromEntries(
      ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    );
    const spec = JSON.parse(
      await run(["-f", "docker-compose.yml", "config", "--format", "json"], {
        env,
        signal,
      }),
    );
    spec.name = project;
    for (const item of [
      ...Object.values(spec.networks),
      ...Object.values(spec.volumes),
    ])
      delete item.name;
    for (const service of Object.values(spec.services)) {
      delete service.ports;
      delete service.profiles;
      service.restart = "no";
    }
    const { mysql, es01, "ragflow-cpu": app } = spec.services;
    es01.image = "elasticsearch:8.19.4";
    es01.environment.ES_JAVA_OPTS = "-Xms768m -Xmx768m";
    // mysqladmin via the Unix socket also accepts the transient initialization server.
    mysql.healthcheck.test.splice(2, 0, "--protocol=tcp", "-h127.0.0.1");
    app.image = image;
    app.ports = [{ target: 80, host_ip: "127.0.0.1", protocol: "tcp" }];
    app.volumes = app.volumes.filter((v) => v.target !== "/ragflow/logs");
    app.depends_on = Object.fromEntries(
      ["mysql", "es01", "kvrocks", "minio", "nats"].map((n) => [
        n,
        {
          condition: spec.services[n].healthcheck
            ? "service_healthy"
            : "service_started",
        },
      ]),
    );
    spec.services.fixture = {
      image: "node:22-alpine",
      networks: ["ragflow"],
      volumes: [
        {
          type: "bind",
          source: fileURLToPath(new URL("./fixture.mjs", import.meta.url)),
          target: "/fixture.mjs",
          read_only: true,
        },
      ],
      environment: { STALE: fault === "stale-answer" ? "1" : "0" },
      command: ["node", "/fixture.mjs"],
    };
    await writeFile(file, JSON.stringify(spec), { mode: 0o600 });
    started = true;
    await compose("up", "-d", "--quiet-pull");
    const host = (await compose("port", "ragflow-cpu", "80")).trim();
    if (!/^127\.0\.0\.1:\d+$/.test(host)) throw Error("Unexpected binding");
    const base = "http://" + host;
    for (let i = 0; i < 120; i++) {
      signal?.throwIfAborted();
      if (
        await fetch(base + "/api/v1/system/healthz", {
          signal: AbortSignal.timeout(2000),
        })
          .then((r) => r.ok)
          .catch(() => false)
      )
        return {
          base,
          root,
          close,
          requests: async () =>
            (await compose("logs", "--no-log-prefix", "fixture"))
              .split("\n")
              .filter((l) => l.startsWith('{"apollo"'))
              .map((l) => JSON.parse(l)),
        };
      await sleep(1000);
    }
  } catch {
    /* Never expose compose diagnostics or environments. */
  }
  await close();
  throw Error(
    "RAGFlow startup failed. Check Docker Compose, image availability, memory and service health.",
  );
}
