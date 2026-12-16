import { createInterface } from 'node:readline';
import { appendFileSync, readFileSync } from 'node:fs';

const ledger = process.argv[2];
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
    const fail =
      typeof key === 'string' &&
      key.startsWith('recover-') &&
      !readFileSync(ledger, 'utf8').includes(key);
    appendFileSync(ledger, JSON.stringify({ name, args, fail }) + '\n');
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
