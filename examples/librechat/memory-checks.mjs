import { randomBytes, randomUUID } from 'node:crypto';
import { agentRequest, AgentSetupError } from './agent-checks.mjs';
import { ensureFixtureModel } from './model-selection.mjs';

// Positive evidence must come from model instructions. For exclusions inspect
// the entire request, including history, so a leak in another role still fails.
export function memoryEvidence(body, expected, forbidden) {
  const instructions = body.messages.filter((m) =>
    ['system', 'developer'].includes(m.role),
  );
  return {
    present: instructions.some((m) =>
      JSON.stringify(m.content ?? '').includes(expected),
    ),
    absent: !JSON.stringify(body).includes(forbidden),
  };
}

export function matchesMemory(rows, key, value) {
  const entries = rows.filter((m) => m.key === key);
  return value === undefined
    ? entries.length === 0
    : entries.length === 1 && entries[0].value === value;
}

export async function runMemory({
  rc1,
  scenario,
  owner,
  other,
  baseUrl,
  db,
  provider,
  until,
}) {
  const checks = [];
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT;
  const endpoint = baseUrl + '/api/memories';
  const records = db.collection('memoryentries');
  const ids = new Set();
  const evidence = {};
  // LibreChat accepts only lower-case letters and underscores in memory keys.
  const key =
    'ticket_' +
    randomBytes(10)
      .toString('hex')
      .replace(/[0-9]/g, (n) => 'ghijklmnop'[n]);
  const keep = key + '_format';
  const original = 'Preferred ticket code is ' + randomUUID();
  const replacement = 'Preferred ticket code is ' + randomUUID();
  const retained = 'Preferred ticket format is ' + randomUUID();
  const question = 'What ticket code and format do I prefer?';

  async function api(user, method, k, value) {
    const url =
      method === 'PATCH' || method === 'DELETE' ? endpoint + '/' + k : endpoint;
    const response = await agentRequest(
      user.registration,
      baseUrl,
      user.getAuthorization,
      (headers) =>
        user.registration.request.fetch(url, {
          method,
          headers,
          maxRedirects: 0,
          data: value === undefined ? undefined : { key: k, value },
        }),
    );
    if (!response.ok())
      throw new AgentSetupError(
        'LibreChat memory API returned HTTP ' + response.status(),
      );
    const result = await response.json();
    if (method === 'GET') {
      if (!Array.isArray(result.memories))
        throw new Error('Invalid memory response');
      return result.memories;
    }
    return result;
  }

  async function snapshot(user, k, value) {
    const list = await api(user, 'GET');
    const stored = await records.find({ key: k }).toArray();
    const account = user === owner ? ownerId : otherId;
    return (
      matchesMemory(list, k, value) &&
      matchesMemory(
        stored.filter((m) => String(m.userId) === account),
        k,
        value,
      )
    );
  }

  async function conversation(user, expected, forbidden, inject) {
    const page = await user.registration.newPage();
    const requests = [];
    try {
      await page.goto(baseUrl + '/c/new');
      const input = page.getByRole('textbox', { name: 'Message input' });
      await input.waitFor();
      await ensureFixtureModel(page, until);
      provider.setHandler((body, g, send) => {
        requests.push(body);
        send({ content: g.prefix });
        send({ content: g.suffix }, 'stop');
      });
      await input.fill(question);
      const [admission] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === 'POST' &&
            r.url().startsWith(baseUrl + '/api/agents/chat') &&
            !r.url().endsWith('/abort'),
        ),
        input.press('Enter'),
      ]);
      const { conversationId } = await admission.json();
      if (
        !conversationId ||
        conversationId === 'new' ||
        ids.has(conversationId)
      )
        throw new Error('Expected a fresh conversation');
      ids.add(conversationId);
      await page
        .getByTestId('messages-view')
        .getByText(/Response \d+ completes\./)
        .first()
        .waitFor();
      if (requests.length !== 1 || !Array.isArray(requests[0].messages))
        throw new Error('Expected one model request');
      // Record the unmodified provider observation before any simulated faults.
      if (scenario === 'memory.access-isolation' && user === other)
        evidence.ownerValueInSecondInstructions = memoryEvidence(
          requests[0], original, replacement,
        ).present;
      let body = requests[0];
      check(
        'User turn ' + ids.size + ' contains no seeded values',
        body.messages.filter((m) => m.role === 'user').length === 1 &&
          !body.messages.some(
            (m) =>
              m.role === 'user' &&
              [original, replacement, retained].some((value) =>
                JSON.stringify(m).includes(value),
              ),
          ),
      );
      if (inject && fault === inject) {
        if (inject === 'missing-memory')
          body = JSON.parse(
            JSON.stringify(body).replaceAll(expected, 'omitted'),
          );
        else
          body = {
            ...body,
            messages: [
              ...body.messages,
              { role: 'system', content: forbidden },
            ],
          };
      }
      return memoryEvidence(body, expected, forbidden);
    } finally {
      provider.setHandler(null);
      await page.close();
    }
  }

  async function panel(page) {
    const list = page.getByRole('list', { name: 'Memories', exact: true });
    const button = page.getByRole('button', { name: 'Memories', exact: true });
    await page.getByRole('textbox', { name: 'Message input' }).waitFor();
    if (rc1) {
      await page.getByTestId('nav-user').click();
      await page.getByTestId('nav-settings').click();
      await page.getByRole('tab', { name: 'Memories', exact: true }).click();
    }
    await list.or(button).first().waitFor();
    if (!(await list.isVisible())) await button.click();
    await list.waitFor();
    return list.getByRole('listitem').filter({ hasText: key }).allInnerTexts();
  }

  let ownerId, otherId;
  try {
    const seed = await api(owner, 'POST', key, original);
    ownerId = seed.memory?.userId;
    if (!ownerId) throw new Error('Missing memory owner');
    check(
      'Original memory saved in database and API',
      await snapshot(owner, key, original),
    );
    if (scenario === 'memory.create-reload') {
      const page = await owner.registration.newPage();
      try {
        await page.goto(baseUrl + '/c/new');
        const before = await panel(page);
        check(
          'Memory visible before reload',
          before.length === 1 && before[0].includes(original),
        );
        await page.reload();
        const after = await panel(page);
        const visible = fault === 'lost-memory' ? [] : after;
        check(
          'Memory visible after reload',
          visible.length === 1 && visible[0].includes(original),
        );
        check(
          'Memory still stored after reload',
          await snapshot(owner, key, original),
        );
      } finally {
        await page.close();
      }
    } else if (scenario === 'memory.access-isolation') {
      const second = await api(other, 'POST', key, replacement);
      otherId = second.memory?.userId;
      if (!otherId || otherId === ownerId)
        throw new Error('Expected distinct memory owners');
      check(
        'Same key retains separate user values',
        (await snapshot(owner, key, original)) &&
          (await snapshot(other, key, replacement)),
      );
      const ownList = await api(owner, 'GET');
      const otherList = await api(other, 'GET');
      check(
        'Private values absent from other user catalogs',
        !JSON.stringify(ownList).includes(replacement) &&
          !JSON.stringify(otherList).includes(original),
      );
      const a = await conversation(owner, original, replacement);
      if (fault === 'db-leak-memory') {
        // Copy a real personal row after the clean catalog checks. Keep the
        // second user's own memory intact and let MongoDB assign a new ID.
        const row = await records.findOne(
          { key, value: original },
          { projection: { _id: 0 } },
        );
        const recipient = await records.findOne({ key, value: replacement });
        if (String(row?.userId) !== ownerId || String(recipient?.userId) !== otherId)
          throw new Error('Memory control requires both saved rows');
        await records.insertOne({ ...row, key: keep, userId: recipient.userId });
      }
      const b = await conversation(
        other,
        replacement,
        original,
        'leak-private-memory',
      );
      check('Both users receive their own memory', a.present && b.present);
      check(
        'Neither request contains the other user memory',
        a.absent && b.absent,
      );
    } else {
      const first = await conversation(owner, original, replacement);
      check(
        'First conversation receives original memory',
        first.present && first.absent,
      );
      if (scenario === 'memory.cross-conversation') {
        const next = await conversation(
          owner,
          original,
          replacement,
          'missing-memory',
        );
        check('New conversation receives saved memory', next.present);
      } else if (scenario === 'memory.update') {
        await api(owner, 'PATCH', key, replacement);
        check(
          'Only updated value stored',
          await snapshot(owner, key, replacement),
        );
        const next = await conversation(
          owner,
          replacement,
          original,
          'stale-memory',
        );
        check('New value reaches model', next.present);
        check('Outdated value absent from request', next.absent);
      } else if (scenario === 'memory.delete') {
        await api(owner, 'POST', keep, retained);
        const result = await api(owner, 'DELETE', key);
        check(
          'Deleted memory removed from database and API',
          result.deleted && (await snapshot(owner, key)),
        );
        const next = await conversation(
          owner,
          retained,
          original,
          'deleted-memory',
        );
        check('Unrelated memory still reaches model', next.present);
        check('Deleted value absent from request', next.absent);
      } else throw new Error('Unknown memory scenario');
    }
    return {
      checks,
      evidence: { conversations: ids.size, accounts: otherId ? 2 : 1, ...evidence },
    };
  } finally {
    // Clean only synthetic rows in the disposable store. Cleanup must not
    // mask a failed assertion when the app has already lost a memory.
    await records.deleteMany({ key: { $in: [key, keep] } });
  }
}
