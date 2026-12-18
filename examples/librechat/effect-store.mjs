import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

export const effectFaults = {
  'duplicate-during-reconnect': 'mcp.disconnect-during-execution',
  'duplicate-while-away': 'mcp.complete-while-disconnected',
  'duplicate-after-loss': 'mcp.lost-acknowledgment',
  'unsafe-retry': 'mcp.idempotent-retry',
  'duplicate-before-crash': 'mcp.crash-after-commit',
};

export function gatedTicket(scenario) {
  return [
    'mcp.disconnect-during-execution',
    'mcp.complete-while-disconnected',
  ].includes(scenario);
}

export function trace(ledger, stage, key) {
  appendFileSync(ledger + '.events', JSON.stringify({ stage, key }) + '\n');
}
export function events(ledger) {
  return readFileSync(ledger + '.events', 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export async function tickets(ledger, key) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(ledger + '.sqlite', { readOnly: true });
  try {
    return db
      .prepare('SELECT id FROM tickets WHERE op=? ORDER BY id')
      .all(key)
      .map((row) => row.id);
  } finally {
    db.close();
  }
}

export async function executeTicket(ledger, key, fault) {
  const { DatabaseSync } = await import('node:sqlite');
  const [scenario] = key.split(':');
  const gated = gatedTicket(scenario);
  trace(ledger, 'handler', key);
  if (gated) {
    const deadline = Date.now() + 25000;
    while (
      !events(ledger).some((e) => e.key === key && e.stage === 'release')
    ) {
      if (Date.now() > deadline) throw new Error('Ticket gate timed out');
      await sleep(50);
    }
  }
  const inject = effectFaults[fault] === scenario;
  const db = new DatabaseSync(ledger + '.sqlite');
  let previous, id;
  try {
    db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS tickets(id INTEGER PRIMARY KEY,op TEXT NOT NULL); BEGIN IMMEDIATE',
    );
    previous = db
      .prepare('SELECT id FROM tickets WHERE op=? ORDER BY id LIMIT 1')
      .get(key);
    const insert = () =>
      db.prepare('INSERT INTO tickets(op) VALUES(?)').run(key).lastInsertRowid;
    const reuse =
      previous &&
      !inject &&
      ['mcp.idempotent-retry', 'mcp.crash-after-commit'].includes(scenario);
    id = reuse ? previous.id : insert();
    if (inject && fault !== 'unsafe-retry') insert();
    db.exec('COMMIT');
    trace(ledger, reuse ? 'reuse' : 'commit', key);
  } finally {
    db.close();
  }
  if (!gated && !previous) {
    if (scenario === 'mcp.crash-after-commit') {
      trace(ledger, 'exit', key);
      process.exit(1);
    }
    trace(ledger, 'withheld', key);
    return;
  }
  return { content: [{ type: 'text', text: 'ticket-number-' + id + '-ok' }] };
}
