import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

import { effectFaults, gatedTicket } from './effect-store.mjs';
import { runEffect } from './effect-checks.mjs';

export class AgentSetupError extends Error {}
const script = fileURLToPath(new URL('./fixture-mcp.mjs', import.meta.url));

const suites = {
  chat: ['persistence', 'cancellation', 'regeneration', 'error-retry'],
  prompts: [
    'prompt.create-reload',
    'prompt.variable-substitution',
    'prompt.update-version',
    'prompt.access-isolation',
  ],
  memory: [
    'memory.create-reload',
    'memory.cross-conversation',
    'memory.update',
    'memory.delete',
    'memory.access-isolation',
  ],
  schedules: [
    'schedule.create-reload',
    'schedule.execute',
    'schedule.pause-resume',
    'schedule.delete',
    'schedule.duplicate-execution',
  ],
  agents: [
    'agent.create-reload',
    'agent.instruction-delivery',
    'agent.multi-step',
    'agent.stop-between-steps',
  ],
  effects: Object.values(effectFaults),
  mcp: [
    'mcp.tool-discovery',
    'mcp.tool-execution',
    'mcp.error-recovery',
    'mcp.duplicate-execution',
  ],
};

export function selectedScenarios(
  value = process.env.STREAMTRUST_LIBRECHAT_SUITES ?? 'chat',
) {
  const names = value === 'all' ? Object.keys(suites) : value.split(',');
  if (
    names.some((name) => !Object.hasOwn(suites, name)) ||
    new Set(names).size !== names.length
  )
    throw new Error('Expected chat, agents, mcp, prompts, memory, schedules, effects or all');
  return names.flatMap((name) => suites[name]);
}

export function validateFault(scenarios, fault) {
  if (!fault) return;
  const targets = {
    ...effectFaults,
    'changed-schedule': 'schedule.create-reload',
    'missing-scheduled-answer': 'schedule.execute',
    'pause-ignored': 'schedule.pause-resume',
    'retained-schedule': 'schedule.delete',
    'duplicate-schedule-run': 'schedule.duplicate-execution',
    'lost-memory': 'memory.create-reload',
    'missing-memory': 'memory.cross-conversation',
    'stale-memory': 'memory.update',
    'deleted-memory': 'memory.delete',
    'leak-private-memory': 'memory.access-isolation',
    'db-leak-memory': 'memory.access-isolation',
    'duplicate-ticket': 'mcp.duplicate-execution',
    'drop-instructions': 'agent.instruction-delivery',
    'late-tool-after-stop': 'agent.stop-between-steps',
    'unresolved-variables': 'prompt.variable-substitution',
    'stale-version': 'prompt.update-version',
    'leak-private-prompt': 'prompt.access-isolation',
  };
  if (!scenarios.includes(targets[fault]))
    throw new AgentSetupError('Unknown STREAMTRUST_FIXTURE_FAULT or target suite not selected');
}

export function agentConfig(config, ledger, effects = false) {
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT;
  return (
    config +
    'mcpServers:\n  fixture:\n    type: stdio\n    command: ' +
    JSON.stringify(process.execPath) +
    '\n    args: ' +
    JSON.stringify(fault === 'duplicate-ticket' || Object.hasOwn(effectFaults, fault) ? [script, ledger, fault] : [script, ledger]) +
    '\n' +
    (effects ? '  delivery:\n    type: stdio\n    timeout: 2000\n    command: ' +
      JSON.stringify(process.execPath) + '\n    args: ' +
      JSON.stringify([script, ledger, fault ?? '']) + '\n' : '')
  );
}

export async function agentRequest(registration, baseUrl, getAuthorization, request) {
  const send = () => request({ authorization: getAuthorization() });
  const response = await send();
  if (response.status() !== 401) return response;
  const refresh = await registration.newPage();
  try {
    await refresh.goto(baseUrl);
    await refresh.getByRole('textbox', { name: 'Message input' }).waitFor();
  } finally {
    await refresh.close();
  }
  return send();
}

export async function runAgent({
  rc1,
  scenario,
  registration,
  getAuthorization,
  baseUrl,
  ledger,
  provider,
  db,
  messages,
  textOf,
  until,
  visible,
  observed,
}) {
  const page = await registration.newPage();
  const effect = suites.effects.includes(scenario);
  const key = effect ? scenario + ':' + randomUUID() :
    (scenario === 'mcp.error-recovery' ? 'recover-' : 'test-') + randomUUID();
  const checks = [];
  const check = (name, passed) =>
    checks.push({ name, passed: Boolean(passed) });
  const agent = {
    name: 'Fixture ' + key.slice(-8),
    instructions: 'Instruction ' + key,
    provider: 'StreamTrust Fixture',
    model: 'fixture-model',
    tools: effect && !gatedTicket(scenario) ? ['ticket_mcp_delivery'] : ['lookup_mcp_fixture', 'quote_mcp_fixture', 'ticket_mcp_fixture'],
  };
  const fault = process.env.STREAMTRUST_FIXTURE_FAULT;
  const authenticated = (request) => agentRequest(registration, baseUrl, getAuthorization, request);
  const endpoint = baseUrl + '/api/agents';
  try {
    const data = { ...agent };
    if (fault === 'drop-instructions' && scenario === 'agent.instruction-delivery')
      delete data.instructions;
    const created = await authenticated(headers =>
      registration.request.post(endpoint, { headers, data }));
    if (!created.ok()) throw new AgentSetupError('Could not create fixture agent (HTTP ' + created.status() + ')');
    const { id } = await created.json();
    if (!id) throw new Error('agent id');
    const input = page.getByRole('textbox', { name: 'Message input' });
    await page.goto(baseUrl + '/c/new?endpoint=agents&agent_id=' + id);
    await input.waitFor({ timeout: 10000 });
    // rc1 can mount the composer before it has applied the agent from the URL.
    if (rc1) await until(async () =>
      (await page.locator('body').innerText()).includes(agent.name), 'selected agent');
    if (effect) return await runEffect({
      scenario, key, page, input, provider, ledger, messages, textOf, until, visible, observed,
    });
    const matches = (saved) =>
      saved?.id === id &&
      saved.name === agent.name &&
      saved.instructions === agent.instructions &&
      saved.model === agent.model &&
      saved.provider === agent.provider &&
      agent.tools.every((tool) => saved?.tools?.includes(tool));
    const savedAgent = () => db.collection('agents').findOne({ id });
    if (scenario === 'agent.create-reload') {
      check(
        'Agent configuration saved before reload',
        matches(await savedAgent()),
      );
      await page.reload();
      await input.waitFor();
      const response = await authenticated(headers =>
        registration.request.get(endpoint + '/' + id + (rc1 ? '/expanded' : ''), { headers }));
      if (!response.ok()) throw new AgentSetupError('Could not read fixture agent (HTTP ' + response.status() + ')');
      check(
        'Agent API returns saved configuration after reload',
        matches(await response.json()),
      );
      check(
        'Reloaded browser shows selected agent',
        await observed(async () =>
          (await page.locator('body').innerText()).includes(agent.name),
        ),
      );
      return { checks, evidence: { configuredTools: agent.tools.length } };
    }

    const stopping = scenario === 'agent.stop-between-steps';
    const reconnect = scenario === 'mcp.duplicate-execution';
    const recovery = scenario === 'mcp.error-recovery';
    const plan =
      {
        'agent.multi-step': ['lookup', 'quote'],
        'agent.stop-between-steps': ['lookup', 'quote'],
        'mcp.tool-execution': ['lookup'],
        'mcp.error-recovery': ['lookup', 'lookup'],
        'mcp.duplicate-execution': ['ticket'],
      }[scenario] ?? [];
    const offset = (await readFile(ledger, 'utf8')).length;
    const events = async () =>
      (await readFile(ledger, 'utf8'))
        .slice(offset)
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    const requests = [];
    const final = 'Fixture completed ' + key.slice(-8) + '.';
    const prefix = 'Waiting for next step.';
    let release;
    let stopOffset;
    provider.setHandler((body, generation, send) => {
      const index = requests.length;
      requests.push(body);
      const respond = () => {
        if (generation.closed) return;
        if (index < plan.length) {
          send({
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                type: 'function',
                id: 'call_' + index,
                function: {
                  name: plan[index] + '_mcp_fixture',
                  arguments: JSON.stringify({ key }),
                },
              },
            ],
          });
          send({}, 'tool_calls');
        } else {
          send({ role: 'assistant', content: final });
          send({}, 'stop');
        }
      };
      if (index === 1 && (stopping || reconnect)) {
        release = respond;
        send({ role: 'assistant', content: prefix + ' ' });
      } else respond();
    });
    const admission = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.startsWith('/api/agents/chat') &&
        !response.url().endsWith('/abort'),
      { timeout: 15000 },
    );
    await input.fill('Perform the fixture task.');
    await input.press('Enter');
    const { conversationId } = await (await admission).json();
    if (!conversationId || conversationId === 'new')
      throw new Error('admission');
    const stop = page.getByRole('button', {
      name: 'Stop generating',
      exact: true,
    });
    if (stopping || reconnect) {
      await until(
        async () => release && (await visible(page)).includes(prefix),
        'pending step',
        12000,
      );
      check(
        'First operation completed before intervention',
        (await events()).length === 1,
      );
      if (stopping) {
        const abort = page.waitForResponse(
          (r) => r.url().endsWith('/abort') && r.request().method() === 'POST',
        );
        stopOffset = (await events()).length;
        await stop.click();
        check('Stop acknowledged', (await abort).ok());
        if (fault === 'late-tool-after-stop') {
          execFileSync(process.execPath, [script, ledger], {
            input: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
              params: { name: plan[1], arguments: { key } } }) + '\n',
            timeout: 5000,
          });
        }
      } else {
        await page.reload();
        await input.waitFor();
        await until(
          async () => (await visible(page)).includes(prefix),
          'resumed pending turn',
          12000,
        );
      }
      release();
    }
    if (stopping) {
      await stop.waitFor({ state: 'hidden' });
      await new Promise((resolve) => setTimeout(resolve, 2000));
      check(
        'No final answer after Stop',
        !(await visible(page)).includes(final),
      );
    } else {
      const saved = async () =>
        (await messages(conversationId)).filter(
          (m) =>
            !m.isCreatedByUser &&
            textOf(m).trim() === (reconnect ? prefix + ' ' : '') + final,
        );
      check(
        'Final answer rendered',
        await observed(async () => (await visible(page)).includes(final)),
      );
      check(
        'One matching answer saved',
        await observed(async () => (await saved()).length === 1),
      );
      await page.reload();
      await input.waitFor();
      check(
        'Final answer survives reload',
        await observed(async () => (await visible(page)).includes(final)),
      );
      check('One matching answer after reload', (await saved()).length === 1);
    }
    const calls = await events();
    if (stopping)
      check('No quote tool executed after Stop',
        !calls.slice(stopOffset).some(call => call.name === 'quote'));
    const expected = stopping ? plan.slice(0, 1) : plan;
    check(
      'Expected number of model requests',
      requests.length === expected.length + 1,
    );
    check(
      'Agent instructions delivered',
      requests[0]?.messages.some(
        (m) =>
          ['system', 'developer'].includes(m.role) &&
          JSON.stringify(m.content).includes(agent.instructions),
      ),
    );
    if (scenario === 'mcp.tool-discovery')
      check(
        'All configured tools advertised',
        agent.tools.every((tool) =>
          requests[0]?.tools?.some((t) => t.function?.name === tool),
        ),
      );
    check(
      'Exact tool count and order',
      calls.length === expected.length &&
        expected.every((name, index) => calls[index].name === name),
    );
    for (const [index, name] of expected.entries()) {
      const failed = recovery && index === 0;
      const result = (failed ? 'unavailable' : name) + ':' + key;
      check(
        'Arguments and outcome for step ' + (index + 1),
        calls[index]?.fail === failed &&
          calls[index].args?.key === key &&
          Object.keys(calls[index].args).length === 1,
      );
      check(
        'Tool result returned for step ' + (index + 1),
        requests[index + 1]?.messages.some(
          (m) =>
            m.role === 'tool' &&
            m.tool_call_id === 'call_' + index &&
            JSON.stringify(m.content).includes(result),
        ),
      );
    }
    return {
      checks,
      evidence: {
        modelRequests: requests.length,
        toolExecutions: calls.length,
        toolErrors: calls.filter((c) => c.fail).length,
      },
    };
  } finally {
    provider.setHandler(null);
    await page.close();
  }
}
