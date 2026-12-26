import { apps, workflow } from "../docs/pilot/generator.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { selectedScenarios } from "../examples/librechat/agent-checks.mjs";
const data = JSON.parse(readFileSync("docs/pilot/lab/index.json"));
for (const [app, [, checks]] of Object.entries(apps)) {
  const run = data.find((d) => d.app === app);
  const report = JSON.parse(readFileSync("docs/pilot/lab/" + run.file));
  assert.deepEqual(
    new Set(app === "librechat" ? selectedScenarios(checks.join(",")) : checks),
    new Set(report.results.map((r) => r.scenario)),
  );
  for (const check of checks) {
    const file = workflow(app, [check], 3);
    assert(file.includes(check));
    assert.match(file, /contents: read/);
    assert.match(file, /install-dependencies: 'true'/);
    assert.ok(file.includes("version: '0.21.0'"));
    assert.ok(file.includes('streamtrust-action@e8bb49b12b509ecb785647038e6c09702a96da47'));
  }
  assert.throws(() => workflow(app, [], 3));
  assert.throws(() => workflow(app, ["unknown"], 3));
}
assert.match(workflow('nextchat',['persistence.saved-turn'],1),/\(cd app && [^\n]+\)\n +cat > integration/)
