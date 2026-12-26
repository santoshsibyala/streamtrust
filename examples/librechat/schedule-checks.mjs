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

export const deletedStatus = (status) => status === 200 || status === 204;

// Keep cleanup failures count-only. Always attempt the agent, even if a schedule cannot be removed.
export async function cleanupFixtures(request, paths, evidence) {
  for (const path of paths) {
    try {
      const response = await request('DELETE', path);
      if (!deletedStatus(response.status())) evidence.cleanup++;
    } catch {
      evidence.cleanup++;
    }
  }
}

export function singleSchedule(id, replayId, listed, records) {
  return (
    replayId === id &&
    [listed, records].every((rows) => rows.length === 1 && rows[0].id === id)
  );
}

export function evaluateRuns(id, responses, rows, answers, calls) {
  const accepted = responses.filter((r) => r.status === 200);
  const ids = accepted.map((r) => r.body.conversationId);
  const conflicts = responses.filter(
    (r) =>
      r.status === 409 &&
      (r.body.skipped === 'overlap' ||
        r.body.error === 'A run for this schedule is already in progress'),
  );
  const valid =
    responses.length === 2 &&
    accepted.length > 0 &&
    accepted.length + conflicts.length === 2 &&
    accepted.every(
      ({ body }) =>
        body.scheduleId === id &&
        body.status === 'started' &&
        typeof body.conversationId === 'string' &&
        body.conversationId.length > 0,
    ) &&
    new Set(ids).size === ids.length;
  // An overlap may leave a bookkeeping row. It is not a second execution.
  const executed = rows.filter((row) => row.status !== 'skipped_overlap');
  return {
    valid,
    linked:
      valid &&
      rows.length - executed.length <= conflicts.length &&
      executed.length === ids.length &&
      ids.every(
        (cid) =>
          executed.filter(
            (r) => r.status === 'success' && r.conversationId === cid,
          ).length === 1,
      ),
    saved:
      valid &&
      ids.every((cid) => {
        const replies = answers.get(cid);
        return replies?.length === 1 && replies[0] === true;
      }),
    delivered: valid && calls === ids.length,
    accepted: ids.length,
  };
}

export async function runSchedule({
  rc1,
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
  const pending = new Set();
  const evidence = { cleanup: 0 };
  try {
    const { id } = await api('POST', 'schedules', config);
    if (!id) throw new AgentSetupError('Missing schedule ID');
    const path = 'schedules/' + id;
    pending.add(path);
    const stored = () => db.collection('schedules').findOne({ id });
    const runs = () =>
      db.collection('scheduleruns').find({ scheduleId: id }).toArray();
    const answer = 'Result ' + randomUUID();
    let calls = 0;
    const checks = [];
    const check = (name, passed) =>
      checks.push({ name, passed: Boolean(passed) });
    const fault = process.env.STREAMTRUST_FIXTURE_FAULT;

    provider.setHandler((input, g, send) => {
      if (JSON.stringify(input.messages ?? []).includes(config.prompt)) calls++;
      send({ content: answer }, 'stop');
    });
    if (scenario === 'schedule.create-reload') {
      const page = await registration.newPage();
      try {
        await page.goto(baseUrl + '/c/new');
        async function visible() {
          await page.getByRole('textbox', { name: 'Message input' }).waitFor();
          if (rc1) {
            const schedule = page.getByText(config.name, { exact: true }).first();
            if (!(await schedule.isVisible()))
              await page.getByRole('button', { name: 'Automations', exact: true }).click();
            return observed(() => schedule.isVisible());
          }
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
        try {
          await page.close();
        } catch {
          evidence.cleanup++;
        }
      }
    } else if (scenario === 'schedule.duplicate-execution') {
      const replay = await request('POST', 'schedules', config);
      const second = replay.ok() ? await replay.json() : {};
      if (second.id) pending.add('schedules/' + second.id);
      const listed = (await api('GET', 'schedules')).schedules.filter(
        (s) => s.name === config.name || s.id === id,
      );
      const records = await db
        .collection('schedules')
        .find({ clientRequestId: config.clientRequestId })
        .toArray();
      evidence.listedSchedules = listed.length;
      evidence.storedSchedules = records.length;
      check(
        'One schedule for repeated create',
        singleSchedule(id, second.id, listed, records),
      );
      const trigger = async () => {
        const response = await request('POST', path + '/run');
        const status = response.status();
        if ([401, 403, 503].includes(status))
          throw new AgentSetupError(
            'Run Now unavailable (HTTP ' + status + ')',
          );
        return {
          status,
          body: [200, 409].includes(status) ? await response.json() : {},
        };
      };
      const responses = await Promise.all([trigger(), trigger()]);
      const ids = responses
        .filter((r) => r.status === 200 && r.body.conversationId)
        .map((r) => r.body.conversationId);
      if (ids.length)
        await observed(async () => {
          const rows = await runs();
          return ids.every((cid) =>
            rows.some(
              (r) => r.status === 'success' && r.conversationId === cid,
            ),
          );
        });
      await wait(1500);
      const rows = await runs();
      const successful = rows.find((r) => r.status === 'success');
      if (fault === 'duplicate-schedule-run' && successful)
        rows.push(successful);
      const answers = new Map();
      for (const cid of new Set(ids)) {
        const replies = (await messages(cid)).filter((m) => !m.isCreatedByUser);
        answers.set(
          cid,
          replies.map(
            (m) => !m.error && !m.unfinished && textOf(m).trim() === answer,
          ),
        );
      }
      const outcome = evaluateRuns(id, responses, rows, answers, calls);
      evidence.accepted = outcome.accepted;
      evidence.runs = rows.filter((r) => r.status !== 'skipped_overlap').length;
      evidence.answers = [...answers.values()].flat().length;
      check(
        'Distinct starts or one start and one overlap rejection',
        outcome.valid,
      );
      check('One run per accepted request', outcome.linked);
      check('One provider request per accepted request', outcome.delivered);
      check('One completed answer per accepted conversation', outcome.saved);
    } else if (scenario === 'schedule.delete') {
      const removal = await request('DELETE', path);
      const deleted = deletedStatus(removal.status());
      if (deleted) pending.delete(path);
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
      const rows = await runs();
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
      }
    }
    evidence.providerCalls = calls;
    return { checks, evidence };
  } finally {
    try {
      provider.setHandler(null);
    } catch {
      evidence.cleanup++;
    }
    await cleanupFixtures(
      request,
      [...pending, 'agents/' + agent.id],
      evidence,
    );
  }
}
