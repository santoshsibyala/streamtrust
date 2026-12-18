import { setTimeout as sleep } from 'node:timers/promises';
import { events, tickets, trace } from './effect-store.mjs';

export async function runEffect({
  scenario,
  key,
  page,
  input,
  provider,
  ledger,
  messages,
  textOf,
  until,
  visible,
  observed,
}) {
  const during = scenario === 'mcp.disconnect-during-execution';
  const away = scenario === 'mcp.complete-while-disconnected';
  const gated = during || away;
  const crash = scenario === 'mcp.crash-after-commit';
  const retry = scenario === 'mcp.idempotent-retry' || crash;
  const checks = [];
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const offset = events(ledger).length;
  const recent = () => events(ledger).slice(offset);
  const count = (stage) =>
    recent().filter((e) => e.key === key && e.stage === stage).length;
  const marker = (n) => 'Fixture attempt ' + n + ' finished.';
  const results = [];
  const issued = new Set();
  let attempt = 0;
  provider.setHandler((body, g, send) => {
    const id = 'call_' + attempt;
    if (!issued.has(attempt)) {
      issued.add(attempt);
      send({
        role: 'assistant',
        tool_calls: [
          {
            index: 0,
            type: 'function',
            id,
            function: {
              name: gated ? 'ticket_mcp_fixture' : 'ticket_mcp_delivery',
              arguments: JSON.stringify({ key }),
            },
          },
        ],
      });
      send({}, 'tool_calls');
    } else {
      const result = body.messages
        .filter((m) => m.role === 'tool' && m.tool_call_id === id)
        .at(-1);
      const content = JSON.stringify(result?.content ?? '');
      const ticket = content.match(/ticket-number-(\d+)-ok/);
      results.push({
        attempt,
        ticket: ticket ? Number(ticket[1]) : null,
        timeout: /timed? ?out|timeout/i.test(content),
        closed: /closed|disconnect|not connected/i.test(content),
      });
      send({ role: 'assistant', content: marker(attempt) });
      send({}, 'stop');
    }
  });
  await input.fill('Create one synthetic support ticket.');
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        new URL(r.url()).pathname.startsWith('/api/agents/chat') &&
        !r.url().endsWith('/abort'),
      { timeout: 15000 },
    ),
    input.press('Enter'),
  ]);
  const { conversationId } = await response.json();
  if (!conversationId || conversationId === 'new')
    throw new Error('Missing admission');
  const saved = async (n) =>
    (await messages(conversationId)).filter(
      (m) => !m.isCreatedByUser && textOf(m).trim() === marker(n),
    ).length;
  const regen = page
    .getByRole('button', { name: 'Regenerate', exact: true })
    .last();
  const settled = () =>
    until(
      async () =>
        (await regen.isVisible()) &&
        (await visible(page)).includes(marker(attempt)),
      'turn complete',
      25000,
    );
  if (gated) {
    let url;
    const reopen = async () => {
      await page.goto(url);
      await input.waitFor({ timeout: 12000 });
    };
    try {
      await until(
        () => count('handler') && recent().some((e) => e.stage === 'attached'),
        'in-flight tool',
        10000,
      );
      const stream = recent().find((e) => e.stage === 'attached').key;
      const connections = (stage) =>
        recent().filter((e) => e.key === stream && e.stage === stage).length;
      await page.waitForURL((u) => u.pathname.endsWith('/' + conversationId), {
        timeout: 10000,
      });
      url = page.url();

      const attached = connections('attached');
      const closed = connections('disconnected');
      await page.goto('about:blank');
      await until(
        () => connections('disconnected') > closed,
        'SSE disconnect',
        10000,
      );
      await sleep(1000);
      if (during) {
        await reopen();
        await until(
          () => connections('attached') > attached,
          'SSE reconnect',
          10000,
        );
      }
      check(
        'Ticket still pending at intervention',
        count('handler') === 1 && count('commit') === 0,
      );
    } finally {
      // Unblock the fixture even when navigation fails.
      trace(ledger, 'release', key);
    }
    if (away) {
      check(
        'One answer saved before returning',
        await observed(async () => (await saved(0)) === 1),
      );
      await reopen();
    }
  }
  await settled();
  await sleep(gated ? 500 : 3000);
  const before = await tickets(ledger, key);
  const first = results[0];
  check(
    'One dispatch and handler before any retry',
    count('outbound') === 1 && count('handler') === 1,
  );
  check(
    'Ticket committed before first outcome',
    before.length > 0 && count('commit') === 1,
  );
  check(
    'Initial tool outcome matches intervention',
    results.length === 1 &&
      first.attempt === 0 &&
      (gated
        ? first.ticket === before[0]
        : first.ticket === null &&
          (crash
            ? first.closed && count('exit') === 1
            : first.timeout && count('withheld') === 1)),
  );
  if (retry) {
    attempt++;
    await regen.click();
    await settled();
    await sleep(2000);
  }
  await page.reload();
  await input.waitFor();
  check(
    'Final turn visible after reload',
    await observed(async () => (await visible(page)).includes(marker(attempt))),
  );
  check('One saved final turn', (await saved(attempt)) === 1);
  const after = await tickets(ledger, key);
  const dispatches = count('outbound'),
    handlers = count('handler');
  const recovered =
    retry &&
    results[1]?.ticket === before[0] &&
    before.length === 1 &&
    count('reuse') === 1 &&
    handlers === 2 &&
    dispatches === 2;
  if (retry) {
    check(
      'One new tool request from model on Regenerate',
      issued.size === 2 && results.length === 2 && results[1].attempt === 1,
    );
    if (crash)
      check(
        'Retry reports closed transport or returns original ticket',
        recovered ||
          (results[1]?.closed &&
            results[1].ticket === null &&
            handlers === 1 &&
            dispatches === 1),
      );
    else check('Retry returns original ticket', recovered);
  } else
    check(
      'No automatic replay through reload',
      dispatches === 1 && handlers === 1 && results.length === 1,
    );
  check(
    'One durable ticket per operation',
    after.length === 1 && after[0] === before[0],
  );
  return {
    checks,
    evidence: {
      ...(gated
        ? { disconnectObserved: true, reconnectedBeforeCommit: during }
        : {}),
      modelCalls: issued.size,
      dispatches,
      handlers,
      ticketsBeforeRetry: before.length,
      ticketsAfterReload: after.length,
      reuses: count('reuse'),
      timeouts: results.filter((r) => r.timeout).length,
      closedResults: results.filter((r) => r.closed).length,
      retryRequested: retry,
      recovered: Boolean(recovered),
    },
  };
}
