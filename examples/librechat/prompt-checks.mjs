import { randomUUID } from 'node:crypto';
import { agentRequest, AgentSetupError } from './agent-checks.mjs';
import { ensureFixtureModel } from './model-selection.mjs';

export function matchesTurn(input, expected) {
  const turn = input?.messages?.findLast((m) => m.role === 'user');
  const content = turn?.content;
  if (typeof content === 'string') return content === expected;
  return (
    Array.isArray(content) &&
    content.length === 1 &&
    content[0]?.type === 'text' &&
    content[0].text === expected
  );
}

export function denied(status) {
  return status === 403 || status === 404;
}

export async function runPrompt({
  scenario,
  owner,
  other,
  baseUrl,
  db,
  provider,
  until,
}) {
  const { ObjectId } = await import('mongodb');
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT;
  const checks = [];
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const request = (user, path, method = 'GET', data) =>
    agentRequest(user.registration, baseUrl, user.getAuthorization, (headers) =>
      user.registration.request.fetch(baseUrl + '/api/prompts' + path, {
        method,
        headers,
        data,
        maxRedirects: 0,
      }),
    );
  async function read(user, path, method, data) {
    const res = await request(user, path, method, data);
    if (!res.ok())
      throw new AgentSetupError(
        'LibreChat prompt API returned HTTP ' + res.status(),
      );
    return res.json();
  }
  const payload = (prompt) => ({ prompt, type: 'text' });
  async function create(user, name, text) {
    const { prompt } = await read(user, '', 'POST', {
      group: { name, category: 'Writing' },
      prompt: payload(text),
    });
    if (!prompt?.groupId || !prompt._id)
      throw new Error('Missing prompt identity');
    return prompt;
  }
  const name = 'Ticket' + randomUUID().replaceAll('-', '').slice(0, 12);
  const variables = scenario === 'prompt.variable-substitution';
  const template = variables
    ? 'Summarize the support ticket for {{customer_name}} with priority {{priority}}.'
    : 'Summarize ticket ' + name + '.';
  const first = await create(owner, name, template);
  const path = '/groups/' + first.groupId;
  const catalog = async (user) => {
    const groups = await read(user, '/all');
    if (!Array.isArray(groups)) throw new Error('Unexpected prompt catalog');
    return groups;
  };
  const active = async () =>
    (await catalog(owner)).find((g) => g._id === first.groupId);
  const saved = async (id, text) => {
    const doc = await db
      .collection('prompts')
      .findOne({ _id: new ObjectId(id) });
    return String(doc?.groupId) === first.groupId && doc.prompt === text;
  };
  check(
    'Original template stored in MongoDB',
    await saved(first._id, template),
  );
  const initial = await active();
  check(
    'Original version active for owner',
    initial?.productionId === first._id &&
      initial.productionPrompt?.prompt === template,
  );

  if (scenario === 'prompt.access-isolation') {
    const own = await create(other, name + 'Other', 'Independent control.');
    const list = await catalog(other);
    if (own.author === first.author || !list.some((g) => g._id === own.groupId))
      throw new Error('Second account positive control failed');
    check(
      'Private prompt absent from other catalog',
      !list.some(
        (g) =>
          g._id === first.groupId ||
          g.name === name ||
          g.productionPrompt?.prompt === template,
      ),
    );
    for (const [label, route, control] of [
      ['group', path, '/groups/' + own.groupId],
      ['version', '/' + first._id, '/' + own._id],
    ]) {
      const ownerRead = await read(owner, route);
      const otherRead = await read(other, control);
      if (
        ownerRead?._id !== (label === 'group' ? first.groupId : first._id) ||
        otherRead?._id !== (label === 'group' ? own.groupId : own._id)
      )
        throw new Error('Prompt read control failed');
      const response = await request(other, route);
      if (!denied(response.status()) && !response.ok())
        throw new Error('Unexpected access response');
      // Simulate a leaked version only after the real authenticated reads.
      const leak = fault === 'leak-private-prompt' && label === 'version';
      const status = leak ? 200 : response.status();
      const body = leak ? template : await response.text();
      check(
        'Other user denied private ' + label,
        denied(status) && !body.includes(template),
      );
    }
    return { checks, evidence: { accounts: 2 } };
  }

  const page = await owner.registration.newPage();
  const requests = [];
  try {
    await page.goto(baseUrl + '/c/new');
    const input = page.getByRole('textbox', { name: 'Message input' });
    await input.waitFor();
    const option = page.getByRole('option').filter({ hasText: name + ':' });
    // The picker limits the unfiltered results as the catalog grows across runs.
    async function openPicker() {
      await input.press('/');
      await page.getByPlaceholder('Select a Prompt by command or name').fill(name);
    }
    if (scenario === 'prompt.create-reload') {
      await openPicker();
      await option.waitFor();
      await page.reload();
      await input.waitFor();
      await openPicker();
      await option.waitFor();
      check(
        'Exact template visible after reload',
        (await option.count()) === 1 &&
          (await option.innerText()).trim() === name + ': ' + template,
      );
      check(
        'Same saved version after reload',
        (await saved(first._id, template)) &&
          (await active())?.productionId === first._id,
      );
      return { checks, evidence: { reloads: 1 } };
    }
    const customer = 'Customer-' + randomUUID();
    const priority = 'High';
    const replacement = 'Escalate ticket ' + name + '.';
    if (!variables) {
      const { prompt } = await read(owner, path + '/prompts', 'POST', {
        prompt: payload(replacement),
      });
      if (!prompt?._id) throw new Error('Missing revision');
      check(
        'Distinct saved draft leaves original active',
        prompt._id !== first._id &&
          (await saved(prompt._id, replacement)) &&
          (await active())?.productionId === first._id,
      );
      await read(owner, '/' + prompt._id + '/tags/production', 'PATCH');
      await page.reload();
      await input.waitFor();
      const current = await active();
      check(
        'Promoted version active after reload',
        current?.productionId === prompt._id &&
          current.productionPrompt?.prompt === replacement,
      );
      check('Original still saved', await saved(first._id, template));
    }
    await ensureFixtureModel(page, until);
    provider.setHandler((body, g, send) => {
      // Change only the mock provider's observation, never the expected turn.
      const turn = body.messages?.findLast((m) => m.role === 'user');
      if (turn && variables && fault === 'unresolved-variables')
        turn.content = template.replace('{{priority}}', priority);
      if (turn && scenario === 'prompt.update-version' && fault === 'stale-version')
        turn.content = template;
      requests.push(body);
      send({ content: g.prefix });
      send({ content: g.suffix }, 'stop');
    });
    await openPicker();
    await option.click();
    if (variables) {
      await page.getByLabel('customer_name', { exact: true }).fill(customer);
      await page.getByLabel('priority', { exact: true }).fill(priority);
      await page.getByRole('button', { name: 'Submit', exact: true }).click();
    }
    await until(() => requests.length > 0, 'prompt delivery');
    await page
      .getByTestId('messages-view')
      .getByText(/Response \d+ completes\./)
      .first()
      .waitFor();
    const expected = variables
      ? 'Summarize the support ticket for ' +
        customer +
        ' with priority ' +
        priority +
        '.'
      : replacement;
    check(
      variables
        ? 'Provider received both substituted values'
        : 'Provider received promoted version',
      requests.length === 1 && matchesTurn(requests[0], expected),
    );
    return { checks, evidence: { modelRequests: requests.length } };
  } finally {
    provider.setHandler(null);
    await page.close();
  }
}
