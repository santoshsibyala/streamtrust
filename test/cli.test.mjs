import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const cli = fileURLToPath(new URL('../bin/streamtrust.js', import.meta.url));
const example = fileURLToPath(
  new URL('../examples/http.adapter.mjs', import.meta.url),
);
function run(args, cwd, env = {}) {
  return new Promise((ok, fail) => {
    const p = spawn(process.execPath, [cli, ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    p.stdout.on('data', (x) => (text += x));
    p.stderr.on('data', (x) => (text += x));
    p.on('error', fail);
    p.on('exit', (code, signal) => ok({ code, signal, text }));
  });
}
test('CLI executes network demo and catches deliberate demo persistence loss', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-cli-'));
  try {
    const args = [
      'verify',
      '--adapter',
      example,
      '--output',
      'report',
      '--repetitions',
      '1',
    ];
    assert.equal((await run(args, cwd)).code, 0);
    const initial = JSON.parse(
      await readFile(join(cwd, 'report/report.json'), 'utf8'),
    );
    const failure = await run(args, cwd, {
      STREAMTRUST_DEMO_FAULT: 'drop-save',
    });
    assert.equal(failure.code, 1, failure.text);
    const report = JSON.parse(
      await readFile(join(cwd, 'report/report.json'), 'utf8'),
    );
    assert.notEqual(report.runId, initial.runId);
    assert.equal(report.counts.FAIL, 3);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test('timeouts and early exit replace stale reports with harness errors', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-timeout-'));
  try {
    for (const [name, source] of [
      ['hang', 'export default async()=>{while(true){}}'],
      ['exit', 'export default async()=>process.exit(0)'],
      ['missing', 'export const notAFactory=1'],
    ]) {
      await writeFile(join(cwd, 'adapter.mjs'), source);
      const result = await run(
        [
          'verify',
          '--adapter',
          'adapter.mjs',
          '--output',
          'report',
          '--timeout-ms',
          '500',
        ],
        cwd,
      );
      assert.equal(result.code, 2, `${name}: ${result.text}`);
      const report = JSON.parse(
        await readFile(join(cwd, 'report/report.json'), 'utf8'),
      );
      assert.equal(report.exitCode, 2);
      assert.ok(report.suiteErrors.length);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test('init preserves existing adapter and rejects bad CLI options', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-init-'));
  try {
    assert.equal((await run(['init'], cwd)).code, 0);
    await writeFile(join(cwd, 'streamtrust/adapter.mjs'), 'user content');
    assert.equal((await run(['init'], cwd)).code, 2);
    assert.equal(
      await readFile(join(cwd, 'streamtrust/adapter.mjs'), 'utf8'),
      'user content',
    );
    for (const args of [
      ['verify'],
      ['verify', '--adapter', 'a', '--repetitions', '0'],
      ['verify', '--adapter', 'a', '--mystery', 'x'],
    ])
      assert.equal((await run(args, cwd)).code, 2);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('unsupported scenarios are non-green and setup/cleanup errors remain harness failures', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-status-'));
  try {
    const fixtures = [
      [
        1,
        "export default async()=>({name:'app',scenarios:['cancel'],metadata:async()=>({}),run:async()=>({checks:[],evidence:{},unsupported:'No server stop contract'}),close:async()=>{}})",
      ],
      [
        2,
        "export default async()=>({name:'app',scenarios:['saved'],metadata:async()=>{throw Error('metadata unavailable')},run:async()=>({checks:[{name:'saved',passed:true}],evidence:{}}),close:async()=>{}})",
      ],
      [
        2,
        "export default async()=>({name:'app',scenarios:['saved'],metadata:async()=>({}),run:async()=>({checks:[{name:'saved',passed:true}],evidence:{}}),close:async()=>{throw Error('cleanup failed')}})",
      ],
    ];
    for (const [status, source] of fixtures) {
      await writeFile(join(cwd, 'adapter.mjs'), source);
      const result = await run(
        [
          'verify',
          '--adapter',
          'adapter.mjs',
          '--output',
          'report',
          '--repetitions',
          '1',
        ],
        cwd,
      );
      assert.equal(result.code, status, result.text);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('LibreChat init includes the model selection helper from the package', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-librechat-helper-'));
  try {
    assert.equal((await run(['init', 'integration', '--preset', 'librechat'], cwd)).code, 0);
    assert.equal(
      await readFile(join(cwd, 'integration/model-selection.mjs'), 'utf8'),
      await readFile(new URL('../examples/librechat/model-selection.mjs', import.meta.url), 'utf8'),
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('CLI and success/error reports identify the installed package version', async () => {
  const { version } = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  );
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-version-'));
  try {
    const cliVersion = await run(['--version'], cwd);
    assert.equal(cliVersion.code, 0);
    assert.equal(cliVersion.text.trim(), version);
    const help = await run(['--help'], cwd);
    assert.ok(help.text.includes(`StreamTrust ${version}`));
    for (const [adapter, exitCode, output] of [
      [example, 0, 'success'],
      ['missing.mjs', 2, 'error'],
    ]) {
      const result = await run(
        [
          'verify',
          '--adapter',
          adapter,
          '--output',
          output,
          '--repetitions',
          '1',
        ],
        cwd,
      );
      assert.equal(result.code, exitCode, result.text);
      const report = JSON.parse(
        await readFile(join(cwd, output, 'report.json'), 'utf8'),
      );
      assert.equal(report.version, version);
      for (const file of ['report.md', 'index.html']) {
        const content = await readFile(join(cwd, output, file), 'utf8');
        assert.ok(
          content.includes(`StreamTrust ${version}`),
          `${output}/${file} version`,
        );
      }
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('LibreChat preset scaffolds all files without overwriting user changes', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-librechat-init-'));
  try {
    assert.equal(
      (await run(['init', 'integration', '--preset', 'librechat'], cwd)).code,
      0,
    );
    for (const file of [
      'adapter.mjs',
      'provider.mjs',
      'agent-checks.mjs',
      'fixture-mcp.mjs',
      'prompt-checks.mjs',
      'memory-checks.mjs',
      'schedule-checks.mjs',
      'effect-store.mjs', 'effect-observer.mjs', 'effect-checks.mjs',
      'setup.mjs',
      'README.md',
    ])
      assert.ok(
        (await readFile(join(cwd, 'integration', file), 'utf8')).length > 0,
      );
    await writeFile(join(cwd, 'integration/adapter.mjs'), 'custom');
    assert.equal(
      (await run(['init', 'integration', '--preset', 'librechat'], cwd)).code,
      2,
    );
    assert.equal(
      await readFile(join(cwd, 'integration/adapter.mjs'), 'utf8'),
      'custom',
    );
    assert.equal((await run(['init', '--preset', 'unknown'], cwd)).code, 2);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('presets are listed by name and copied recursively with rollback on conflict', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-presets-'));
  try {
    const help = await run(['--help'], cwd);
    assert.ok(
      help.text.includes('Presets: http, librechat, vercel-ai'),
      help.text,
    );
    assert.equal((await run(['init', 'h', '--preset', 'http'], cwd)).code, 0);
    assert.ok((await readFile(join(cwd, 'h/demo-app.mjs'), 'utf8')).length);
    for (const preset of ['../examples', 'examples', '.', ''])
      assert.equal(
        (await run(['init', 'bad', '--preset', preset], cwd)).code,
        2,
        preset,
      );
    assert.equal((await run(['init', 'bad', '--preset'], cwd)).code, 2);
    assert.equal(
      (await run(['init', 'v', '--preset', 'vercel-ai'], cwd)).code,
      0,
    );
    for (const file of [
      'adapter.mjs',
      'provider.mjs',
      'setup.mjs',
      'README.md',
      'reference-app/package.json',
      'reference-app/app/api/chat/route.js',
      'reference-app/app/chat/[id]/chat.jsx',
    ])
      assert.ok((await readFile(join(cwd, 'v', file), 'utf8')).length, file);
    await mkdir(join(cwd, 'conflict/reference-app/lib'), { recursive: true });
    await writeFile(join(cwd, 'conflict/reference-app/lib/store.js'), 'mine');
    assert.equal(
      (await run(['init', 'conflict', '--preset', 'vercel-ai'], cwd)).code,
      2,
    );
    assert.equal(
      await readFile(join(cwd, 'conflict/reference-app/lib/store.js'), 'utf8'),
      'mine',
    );
    await assert.rejects(readFile(join(cwd, 'conflict/adapter.mjs')), {
      code: 'ENOENT',
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('NextChat shorthand and explicit preset scaffold the same adapter', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-nextchat-'));
  try {
    assert.equal((await run(['init', 'nextchat'], cwd)).code, 0);
    assert.equal((await run(['init', 'custom', '--preset', 'nextchat'], cwd)).code, 0);
    for (const file of ['adapter.mjs', 'provider.mjs', 'README.md']) {
      const expected = await readFile(new URL('../examples/nextchat/' + file, import.meta.url));
      for (const dir of ['nextchat', 'custom'])
        assert.deepEqual(await readFile(join(cwd, dir, file)), expected);
    }
    assert.equal((await run(['init', 'nextchat'], cwd)).code, 2);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test('browser scaffolds declare tested dependencies and respect an existing manifest', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-manifest-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  for (const preset of ['nextchat', 'open-webui', 'ragflow', 'librechat', 'vercel-ai', 'http']) {
    const init = await run(['init', preset, '--preset', preset], cwd);
    assert.equal(init.code, 0, init.text);
    const manifest = readFile(join(cwd, preset, 'package.json'), 'utf8');
    if (preset === 'http') {
      await assert.rejects(manifest, {code: 'ENOENT'});
      assert.doesNotMatch(init.text, /playwright install/);
    } else {
      const pkg = JSON.parse(await manifest);
      assert.equal(pkg.private, true);
      assert.equal(pkg.dependencies.playwright, '1.64.1');
      assert.match(init.text, /npm install && npx playwright install --with-deps chromium/);
    }
  }
  const original = '{"name":"existing","private":true}';
  await writeFile(join(cwd, 'package.json'), original);
  const init = await run(['init', '.', '--preset', 'nextchat'], cwd);
  assert.equal(init.code, 0, init.text);
  assert.match(init.text, /npm install --save-exact playwright@1.64.1/);
  assert.equal(await readFile(join(cwd, 'package.json'), 'utf8'), original);
});

test('missing playwright gives a folder-specific recovery command only for that package', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-missing-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  await run(['init', 'nextchat'], cwd);
  const args = ['verify', '--adapter', 'nextchat/adapter.mjs'];
  const result = await run(args, cwd);
  assert.equal(result.code, 2);
  assert.ok(result.text.includes("Missing package 'playwright'"));
  assert.ok(result.text.includes("(cd '" + await realpath(join(cwd, 'nextchat')) + "' && npm install && npx playwright install --with-deps chromium)"));
  const report = () => readFile(join(cwd, 'reports/streamtrust/report.json'), 'utf8').then(JSON.parse);
  assert.match((await report()).suiteErrors[0], /Missing package 'playwright'/);
  await writeFile(join(cwd, 'nextchat/adapter.mjs'), "import 'playwright-other';");
  assert.equal((await run(args, cwd)).code, 2);
  assert.match((await report()).suiteErrors[0], /ERR_MODULE_NOT_FOUND.*'playwright-other'/);
});

test('ragflow shorthand scaffolds the full browser preset and checkout instructions', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-ragflow-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  const result = await run(['init', 'ragflow'], cwd, { STREAMTRUST_RAGFLOW_VERSION: undefined, STREAMTRUST_RAGFLOW_ROOT: undefined });
  assert.equal(result.code, 0, result.text);
  assert.match(result.text, /--branch v1\.1\.0/);
  for (const file of ['adapter.mjs', 'compat.mjs', 'fixture.mjs', 'checks.mjs', 'setup.mjs', 'stack.mjs', 'README.md']) {
    assert.ok((await readFile(join(cwd, 'ragflow', file), 'utf8')).length);
  }
});

test('ragflow validates the profile before writing and prints matching setup', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-ragflow-version-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  const generate = version => run(['init', 'trial', '--preset', 'ragflow'], cwd, {
    STREAMTRUST_RAGFLOW_VERSION: version, STREAMTRUST_RAGFLOW_ROOT: undefined,
  });
  const invalid = await generate('latest');
  assert.equal(invalid.code, 2);
  assert.match(invalid.text, /STREAMTRUST_RAGFLOW_VERSION/);
  const selected = await generate('v0.27.2');
  assert.equal(selected.code, 0, selected.text);
  assert.match(selected.text, /--branch v0\.27\.2 /);
  assert.match(selected.text, /ragflow-v0\.27\.2/);
});

test('Cherry Studio scaffolds the standalone Electron preset without a Chromium download', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'streamtrust-cherry-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const args of [['cherry-studio'], ['desktop', '--preset', 'cherry-studio']]) {
    const result = await run(['init', ...args], cwd);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /Cherry Studio v2\.2\.12/);
    assert.doesNotMatch(result.text, /playwright install/);
    const dir = join(cwd, args[0]);
    const manifest = JSON.parse(await readFile(join(dir, 'package.json')));
    assert.deepEqual(manifest, { private: true, dependencies: { playwright: '1.64.1' } });
    for (const file of ['adapter.mjs', 'checks.mjs', 'desktop.mjs', 'fixture.mjs', 'README.md'])
      assert.deepEqual(await readFile(join(dir, file)), await readFile(new URL('../examples/cherry-studio/' + file, import.meta.url)));
  }
  assert.equal((await run(['init', 'cherry-studio'], cwd)).code, 2);
});
