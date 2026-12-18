// Preloaded only in the disposable LibreChat server. Never log request bodies.
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { ServerResponse } from 'node:http';
import { trace } from './effect-store.mjs';
const ledger = process.env.STREAMTRUST_EFFECT_LEDGER;
const spawn = cp.spawn;
cp.spawn = function (cmd, args, ...opts) {
  const child = spawn.call(this, cmd, args, ...opts);
  if (!Array.isArray(args) || !args.includes(ledger) || !child.stdin)
    return child;
  const write = child.stdin.write;
  child.stdin.write = function (chunk, ...rest) {
    const ok = write.call(this, chunk, ...rest);
    for (const line of String(chunk).trim().split('\n')) {
      let rpc;
      try {
        rpc = JSON.parse(line);
      } catch {
        continue;
      }
      if (rpc.method === 'tools/call' && rpc.params?.name === 'ticket')
        trace(ledger, 'outbound', rpc.params.arguments.key);
    }
    return ok;
  };
  return child;
};
syncBuiltinESMExports();
const writeHead = ServerResponse.prototype.writeHead;
ServerResponse.prototype.writeHead = function (...args) {
  const result = writeHead.apply(this, args);
  const path = (this.req?.originalUrl || this.req?.url || '').split('?')[0];
  if (
    path.includes('/agents/chat/stream/') &&
    this.statusCode === 200 &&
    String(this.getHeader('Content-Type')).includes('text/event-stream')
  ) {
    trace(ledger, 'attached', path);
    this.once('close', () =>
      trace(ledger, this.writableEnded ? 'ended' : 'disconnected', path),
    );
  }
  return result;
};
