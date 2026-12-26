import { spawn, execFileSync } from 'node:child_process';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

export function executable() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw Error('Cherry Studio requires macOS on Apple silicon and native arm64 Node.');
  const contents = join(process.env.STREAMTRUST_CHERRY_APP || '/Applications/Cherry Studio.app', 'Contents');
  try {
    const version = execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleShortVersionString',
      join(contents, 'Info.plist')], { stdio: ['ignore', 'pipe', 'ignore'] });
    if (String(version).trim() === '2.2.12') return join(contents, 'MacOS/Cherry Studio');
  } catch { /* Provide a stable error without exposing paths. */ }
  throw Error('Set STREAMTRUST_CHERRY_APP to the Cherry Studio 2.2.12 .app bundle.');
}

export async function launch(binary, home, signal, onboarding = false) {
  const profile = join(home, 'profile');
  await mkdir(profile, { recursive: true });
  const portFile = join(profile, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  signal?.throwIfAborted();
  const child = spawn(binary, ['--user-data-dir=' + profile, '--remote-debugging-port=0', '--lang=en-US'], {
    stdio: 'ignore', cwd: home,
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, CFFIXED_USER_HOME: home, TMPDIR: home, LANG: 'en_US.UTF-8' },
  });
  let ended = false;
  const exit = new Promise(resolve => {
    child.once('error', () => { ended = true; resolve('error'); });
    child.once('exit', (code, sig) => { ended = true; resolve(sig || code); });
  });
  const kill = () => { if (!ended) child.kill('SIGKILL'); };
  signal?.addEventListener('abort', kill, { once: true });
  async function close() {
    kill();
    await exit;
    signal?.removeEventListener('abort', kill);
  }
  try {
    const deadline = Date.now() + 30000;
    let browser;
    while (!ended && Date.now() < deadline) {
      if (!browser) {
        const port = Number((await readFile(portFile, 'utf8').catch(() => '')).split('\n')[0]);
        if (port) browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 5000 });
      }
      for (const page of browser?.contexts()[0]?.pages() ?? []) {
        const button = name => page.getByRole('button', { name, exact: true });
        if (onboarding && await button('Set up later').isVisible()) await button('Set up later').click();
        const chat = button('Chat').last();
        if (!await chat.isVisible()) continue;
        page.setDefaultTimeout(10000);
        await chat.click();
        await page.getByRole('region', { name: 'Messages' }).waitFor({ state: 'attached' });
        return {
          page, button, close,
          async quit(kind, beforeClick) {
            child.kill(kind === 'kill' ? 'SIGKILL' : 'SIGTERM');
            if (kind === 'quit') {
              const confirm = button('Interrupt and quit');
              await confirm.waitFor();
              await beforeClick?.();
              await confirm.click();
            }
            const timer = AbortSignal.timeout(20000);
            const status = await Promise.race([exit, new Promise(resolve =>
              timer.addEventListener('abort', () => resolve('timeout'), { once: true }))]);
            if (status !== (kind === 'kill' ? 'SIGKILL' : 0)) throw Error('Unexpected exit');
            await close();
          },
        };
      }
      await delay(100);
    }
    throw Error('Cherry Studio did not open');
  } catch (error) {
    await close();
    throw error;
  }
}
