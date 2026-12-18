import { createInterface } from 'node:readline';
import { appendFileSync, readFileSync } from 'node:fs';

const ledger = process.argv[2];
const fault = process.argv[3] ?? process.env.STREAMTRUST_FIXTURE_FAULT;
const tools = ['lookup', 'quote', 'ticket'].map((name) => ({
  name,
  description: 'Synthetic ' + name,
  inputSchema: {
    type: 'object',
    properties: { key: { type: 'string' } },
    required: ['key'],
  },
}));
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === 'initialize')
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'fixture', version: '1.0.0' },
    };
  if (method === 'ping') result = {};
  if (method === 'tools/list') result = { tools };
  if (method === 'tools/call') {
    const { name, arguments: args } = params;
    const key = args?.key;
    if (name === 'ticket' && key?.startsWith('mcp.')) {
      const { executeTicket } = await import('./effect-store.mjs');
      const ticket = await executeTicket(ledger, key, fault);
      if (ticket) console.log(JSON.stringify({ jsonrpc: '2.0', id, result: ticket }));
      continue;
    }
    // includes(key) relies on unique UUID-based keys for each scenario run.
    const fail =
      typeof key === 'string' &&
      key.startsWith('recover-') &&
      !readFileSync(ledger, 'utf8').includes(key);
    const record = JSON.stringify({ name, args, fail }) + '\n';
    appendFileSync(ledger, fault === 'duplicate-ticket' && name === 'ticket' ? record.repeat(2) : record);
    result = {
      isError: !!fail,
      content: [
        { type: 'text', text: (fail ? 'unavailable' : name) + ':' + key },
      ],
    };
  }
  const reply = result
    ? { result }
    : { error: { code: -32601, message: 'Method not found' } };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
}
