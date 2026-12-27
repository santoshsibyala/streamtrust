import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { executable, launch } from './desktop.mjs';
import { configure, database, provider, state, turns } from './fixture.mjs';
import { evaluate, scenarios, select } from './checks.mjs';

const messages = app => app.page.getByRole('region', { name: 'Messages' });
async function returnToTopic(app, prompt) {
  const region = messages(app);
  await delay(600);
  if (!(await region.innerText()).includes(prompt)) {
    const list = app.page.getByRole('listbox');
    const topic = list.getByText(prompt, { exact: true });
    if (!await topic.count())
      await list.getByRole('button', { name: /^Cherie Expand/ }).getByRole('button', { name: 'Expand' }).click();
    await topic.click();
  }
  await region.getByText(prompt, { exact: true }).waitFor();
  await delay(500);
  return region.innerText();
}

async function observe({ binary, signal, home, kind, trial, mock, fault }) {
  let app;
  let phase = 'startup';
  try {
    app = await launch(binary, home, signal);
    phase = 'stream precondition';
    const expected = trial.early ? trial.marker : trial.marker + ' sample text. more words.';
    await app.page.locator('[contenteditable=true]').last().fill(trial.prompt);
    await app.button('Send').click();
    if (kind === 'live') await messages(app).getByText(/delta1 /).waitFor();
    else await messages(app).getByText(expected, { exact: true }).waitFor();
    if (!trial.early) await delay(350);
    if (!await app.button('Pause').isVisible() || !trial.active) throw Error('No active reply');
    const before = state(home);
    if (!before) throw Error('Missing initial turn');
    if (kind === 'pair' || kind === 'live') {
      const trials = [trial];
      if (kind === 'pair') {
        phase = 'second topic';
        const group = app.page.getByRole('listbox').getByRole('button', { name: /^Cherie .*New Chat/ });
        await group.hover();
        await group.getByRole('button', { name: 'New Chat' }).click();
        await messages(app).getByText(trial.prompt, { exact: true }).waitFor({ state: 'hidden' });
        const second = mock.second('second-' + trial.token);
        trials.push(second);
        await app.page.locator('[contenteditable=true]').last().fill(second.prompt);
        await app.button('Send').click();
        await messages(app).getByText(second.marker + ' sample text. more words.', { exact: true }).waitFor();
        await app.button('Pause').waitFor();
        await delay(350);
      }
      phase = 'quit confirmation';
      let entries;
      await app.quit('quit', async () => {
        const pending = turns(home);
        const other = pending.find(row => row.id !== before.id);
        if (trials.length !== pending.length || (kind === 'pair' && !other)) throw Error('Missing topic');
        let prefix, advanced = false;
        if (kind === 'live') {
          const read = async () => (await messages(app).innerText()).split('\n')
            .map(line => line.trim()).find(line => line.startsWith(trial.marker));
          const first = await read();
          if (!first) throw Error('Missing visible reply');
          for (let i = 0; i < 30; i++) {
            await delay(100);
            prefix = await read();
            advanced = prefix?.startsWith(first) && prefix.length > first.length;
            if (advanced) break;
          }
          if (!advanced) throw Error('Stream did not advance');
        }
        entries = trials.map((t, i) => ({
          before: i ? other : pending.find(row => row.id === before.id && row.topic_id === before.topic_id) ?? {},
          active: t.active === 1, advanced, prefix: prefix ?? t.sent.trim(),
        }));
      });
      phase = 'closed database';
      const closed = turns(home);
      phase = 'restart topics';
      app = await launch(binary, home, signal);
      for (const [i, entry] of entries.entries()) {
        entry.screen = await returnToTopic(app, trials[i].prompt);
        entry.restored = closed.find(row => row.id === entry.before.id)?.text;
        entry.sent = trials[i].sent;
      }
      const after = turns(home);
      entries.forEach((entry, i) => { entry.requests = trials[i].requests; });
      // Corrupt only the pre-reopen observation. Leave the actual database intact.
      if (fault === 'truncated-live-prefix' && closed[0]) closed[0].text = entries[0].prefix.slice(0, -1);
      if (fault === 'lost-second-topic') {
        const index = closed.findIndex(r => r.id === entries[1].before.id);
        if (index >= 0) closed.splice(index, 1);
      }
      const result = evaluate(kind, { entries, closed, after });
      await app.quit();
      return result;
    }
    const observed = { before, expected };
    if (trial.early) {
      phase = 'early quit confirmation';
      await app.quit('quit', async () => {
        observed.visible = await messages(app).getByText(expected, { exact: true }).isVisible();
        observed.active = trial.active === 1;
        observed.pending = state(home, before);
      });
      phase = 'early quit database';
      observed.closed = state(home, before);
      phase = 'early quit restart';
      app = await launch(binary, home, signal);
      observed.screen = await returnToTopic(app, trial.prompt);
      observed.after = state(home, before);
      observed.requests = trial.requests;
      if (fault === 'lost-first-save' && observed.closed) observed.closed.text = '';
      if (fault === 'lost-first-display') observed.screen = observed.screen.replace(expected, '');
      await app.quit();
      return evaluate(kind, observed);
    }
    phase = 'intervention';
    if (kind === 'stop' || kind === 'swap') {
      await app.button('Pause').click();
      await app.button('Pause').waitFor({ state: 'hidden' });
      for (let i = 0; i < 30 && state(home, before)?.status === 'pending'; i++) await delay(100);
      observed.stopped = state(home, before);
    }
    if (kind === 'swap') {
      const list = app.page.getByRole('listbox');
      const second = list.getByRole('button', { name: /^Bravo .*New Chat/ });
      await second.hover();
      await second.getByRole('button', { name: 'New Chat' }).click();
      await app.button("View Bravo's profile").waitFor();
      observed.away = !(await messages(app).innerText()).includes(trial.marker);
      await list.getByRole('button', { name: 'Cherie', exact: true }).click();
      await delay(400);
    } else {
      await app.quit(kind);
      if (kind !== 'kill') observed.closed = state(home, before);
      phase = 'restart';
      app = await launch(binary, home, signal);
    }
    phase = 'topic observation';
    observed.screen = await returnToTopic(app, trial.prompt);
    observed.after = state(home, before);
    observed.requests = trial.requests;
    // Test-only mutations of real observations, never the verdict or application.
    if (fault === 'lost-stopped-text') observed.screen = observed.screen.replace(expected, '');
    if (fault === 'lost-quit-text') observed.after.text = '';
    if (fault === 'missing-interruption') observed.screen = observed.screen.replace('This turn was interrupted when the app restarted.', '');
    if (fault === 'wrong-topic') observed.after.topic_id = 'synthetic-other-topic';
    const result = evaluate(kind, observed);
    phase = 'final shutdown';
    await app.quit();
    return result;
  } catch {
    throw Error('Cherry Studio failed during ' + phase + '. Check the pinned macOS build and English UI.');
  } finally {
    await app?.close();
  }
}

export default async function create({ signal } = {}) {
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT || '';
  const selected = select(fault);
  const binary = executable();
  const root = await mkdtemp(join(tmpdir(), 'streamtrust-cherry-'));
  const seed = join(root, 'seed');
  let mock;
  async function close() {
    mock?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
  try {
    mock = await provider();
    const app = await launch(binary, seed, signal, true);
    try { await app.quit(); } finally { await app.close(); }
    configure(seed, mock.port);
  } catch {
    await close();
    throw Error('Cherry Studio disposable profile setup failed. Check desktop access, sqlite3 and onboarding.');
  }
  return {
    name: 'Cherry Studio', scenarios: selected, close,
    metadata: async () => ({
      revision: 'v2.2.12', platform: 'darwin-arm64', negativeControl: fault || 'none',
      scope: 'Normal topics in an isolated Electron profile. UI and SQLite after Pause, quit, crash or assistant switch.',
    }),
    async run(scenario, { repetition }) {
      const kind = Object.keys(scenarios).find(key => scenarios[key] === scenario);
      const home = await mkdtemp(join(root, 'trial-'));
      try {
        await mkdir(join(home, 'profile/Data'), { recursive: true });
        await copyFile(database(seed), database(home));
        const trial = mock.begin(kind + repetition, kind === 'live', kind === 'early');
        return await observe({ binary, signal, home, kind, trial, mock, fault });
      } finally {
        await rm(home, { recursive: true, force: true, maxRetries: 3 });
      }
    },
  };
}
