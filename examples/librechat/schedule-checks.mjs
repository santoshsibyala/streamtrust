import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { agentRequest, AgentSetupError } from './agent-checks.mjs';

export function matchesSchedule(row, expected) {
  return (
    row?.id === expected.id &&
    ['name', 'prompt', 'agent_id', 'enabled', 'timezone', 'target'].every(
      (k) => row[k] === expected[k],
    ) &&
    ['frequency', 'hour', 'minute'].every(
      (k) => row.cadence?.[k] === expected.cadence[k],
    ) &&
    Date.parse(row.nextRunAt) > Date.now()
  );
}

// LibreChat retains a disabled create-idempotency tombstone after erasure.
export function erased(row) {
  return (
    row === null ||
    (row?.deleting === true &&
      row.erased === true &&
      row.enabled === false &&
      [
        'name',
        'prompt',
        'agent_id',
        'cadence',
        'nextRunAt',
        'target',
        'timezone',
      ].every((k) => row[k] == null))
  );
}

export async function runSchedule({
  scenario,
  owner,
  baseUrl,
  db,
  provider,
  messages,
  textOf,
  observed,
}) {
  const { registration, getAuthorization } = owner;
  const request = (method, path, data) =>
    agentRequest(registration, baseUrl, getAuthorization, (headers) =>
      registration.request.fetch(baseUrl + '/api/' + path, {
        headers,
        method,
        data,
        maxRedirects: 0,
      }),
    );
  async function api(method, path, data) {
    const response = await request(method, path, data);
    if (!response.ok())
      throw new AgentSetupError(
        'Schedule fixture ' +
          method +
          ' ' +
          path.split('/')[0] +
          ' failed (HTTP ' +
          response.status() +
          ')',
      );
    return response.json();
  }
  const key = randomUUID();
  const agent = await api('POST', 'agents', {
    name: 'Schedule ' + key.slice(-8),
    instructions: 'Answer the scheduled request.',
    model: 'fixture-model',
    provider: 'StreamTrust Fixture',
    tools: [],
  });
  if (!agent.id) throw new AgentSetupError('Missing schedule agent ID');
  // Keep the next automatic occurrence far outside the manual test window.
  const config = {
    clientRequestId: randomUUID(),
    name: 'Daily ' + key.slice(-8),
    prompt: 'Task ' + key,
    agent_id: agent.id,
    timezone: 'UTC',
    target: 'new',
    enabled: true,
    cadence: {
      frequency: 'daily',
      hour: (new Date().getUTCHours() + 12) % 24,
      minute: 0,
    },
  };
  const { id } = await api('POST', 'schedules', config);
  if (!id) throw new AgentSetupError('Missing schedule ID');
  const path = 'schedules/' + id;
  const stored = () => db.collection('schedules').findOne({ id });
  const runs = () =>
    db.collection('scheduleruns').find({ scheduleId: id }).toArray();
  const answer = 'Result ' + randomUUID();
  let calls = 0;
  const checks = [],
    evidence = {};
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT;
  let deleted = false;
  provider.setHandler((input, g, send) => {
    if (JSON.stringify(input.messages ?? []).includes(config.prompt)) calls++;
    send({ content: answer }, 'stop');
  });
  try {
    if (scenario === 'schedule.create-reload') {
      const page = await registration.newPage();
      try {
        await page.goto(baseUrl + '/c/new');
        async function visible() {
          await page.getByRole('textbox', { name: 'Message input' }).waitFor();
          const options = { name: 'Scheduled chats', exact: true };
          const list = page.getByRole('list', options);
          const button = page.getByRole('button', options);
          await list.or(button).first().waitFor({ timeout: 8000 });
          if (!(await list.isVisible())) await button.click();
          return observed(() =>
            list.getByText(config.name, { exact: true }).isVisible(),
          );
        }
        check('Schedule visible before reload', await visible());
        await page.reload();
        check('Schedule visible after reload', await visible());
        const listed = (await api('GET', 'schedules')).schedules.find(
          (row) => row.id === id,
        );
        const expected = { ...config, id };
        if (listed && fault === 'changed-schedule')
          listed.timezone = 'Asia/Tokyo';
        check(
          'Configuration survives reload',
          matchesSchedule(listed, expected),
        );
        check(
          'Configuration stored in MongoDB',
          matchesSchedule(await stored(), expected),
        );
      } finally {
        await page.close();
      }
    } else if (scenario === 'schedule.delete') {
      const removal = await request('DELETE', path);
      deleted = removal.status() === 200;
      check('Delete acknowledged', deleted);
      const read = await request('GET', path);
      const remaining = fault === 'retained-schedule' ? config : await stored();
      check(
        'Schedule absent after deletion',
        read.status() === 404 && erased(remaining),
      );
      check(
        'Run Now rejects deleted schedule',
        (await request('POST', path + '/run')).status() === 404,
      );
      await wait(1500);
      evidence.runs = (await runs()).length;
      check('No execution after deletion', evidence.runs === 0 && calls === 0);
    } else {
      const pause = scenario === 'schedule.pause-resume';
      if (pause) {
        const paused = await api('PATCH', path, { enabled: false });
        const row = await stored();
        if (row && fault === 'pause-ignored') row.enabled = true;
        check(
          'Pause disables automatic eligibility',
          paused.enabled === false && row?.enabled === false,
        );
        check(
          'No run before manual trigger',
          calls === 0 && (await runs()).length === 0,
        );
      }
      // Run Now is explicitly allowed while paused. It must not re-enable recurrence.
      const trigger = await request('POST', path + '/run');
      if ([401, 403, 503].includes(trigger.status()))
        throw new AgentSetupError(
          'Run Now unavailable (HTTP ' + trigger.status() + ')',
        );
      const started = trigger.ok() ? await trigger.json() : {};
      const conversation = started.conversationId;
      check(
        'Run Now starts a conversation',
        started.scheduleId === id &&
          !!conversation &&
          started.status === 'started',
      );
      if (conversation)
        await observed(async () =>
          (await runs()).some(
            (r) => r.conversationId === conversation && r.status === 'success',
          ),
        );
      if (scenario === 'schedule.duplicate-execution') await wait(1500);
      const rows = await runs();
      if (
        scenario === 'schedule.duplicate-execution' &&
        fault === 'duplicate-schedule-run' &&
        rows.length
      )
        rows.push(rows[0]);
      evidence.runs = rows.length;
      check(
        'Successful run linked to conversation',
        !!conversation &&
          rows.some(
            (r) => r.conversationId === conversation && r.status === 'success',
          ),
      );
      const saved = conversation ? await messages(conversation) : [];
      const replies = saved.filter((m) => !m.isCreatedByUser);
      if (
        scenario === 'schedule.execute' &&
        fault === 'missing-scheduled-answer'
      )
        replies.length = 0;
      evidence.answers = replies.length;
      check('Scheduled prompt reached provider', calls > 0);
      check(
        'Completed answer saved',
        replies.some(
          (m) => !m.error && !m.unfinished && textOf(m).trim() === answer,
        ),
      );
      if (pause) {
        check(
          'Manual run leaves schedule paused',
          (await stored())?.enabled === false,
        );
        const resumed = await api('PATCH', path, { enabled: true });
        const expected = { ...config, id };
        check(
          'Resume restores future eligibility',
          matchesSchedule(resumed, expected) &&
            matchesSchedule(await stored(), expected),
        );
      } else if (scenario === 'schedule.duplicate-execution') {
        check('One run recorded', rows.length === 1);
        check('One provider request', calls === 1);
        check('One saved answer', replies.length === 1);
      }
    }
    return { checks, evidence: { ...evidence, providerCalls: calls } };
  } finally {
    provider.setHandler(null);
    if (!deleted) await api('DELETE', path);
  }
}
