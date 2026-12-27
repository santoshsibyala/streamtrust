import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const database = home => join(home, 'profile/Data/cherrystudio.sqlite');
function sql(home, query) {
  return execFileSync('/usr/bin/sqlite3', ['-batch', '-bail', '-json', '-cmd', '.timeout 3000', database(home)],
    { input: query, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
}

// Only called on a newly initialized, closed, disposable profile.
export function configure(home, port) {
  sql(home, `BEGIN;
update user_provider set is_enabled=0;
update user_provider set is_enabled=1,endpoint_configs='{"openai-chat-completions":{"baseUrl":"http://127.0.0.1:${port}/v1"}}',default_chat_endpoint='openai-chat-completions' where provider_id='lmstudio';
insert into user_model(id,provider_id,model_id,name,capabilities,supports_streaming,order_key,created_at,updated_at) values('lmstudio::mock','lmstudio','mock','Mock','[]',1,'a1',1,1);
update assistant set model_id='lmstudio::mock';
insert into assistant(id,name,emoji,model_id,settings,order_key,created_at,updated_at) select 'a693a91c-c13c-4cb4-b5ce-902bd76fda72','Bravo',emoji,model_id,settings,'a2',created_at,updated_at from assistant limit 1;
update preference set value='"lmstudio::mock"' where key='chat.default_model_id';
COMMIT;`);
  const rows = JSON.parse(sql(home, "select provider_id from user_provider where is_enabled=1;"));
  if (rows.length !== 1 || rows[0].provider_id !== 'lmstudio') throw Error('Unexpected fixture');
}

export function turns(home) {
  const rows = JSON.parse(sql(home, "pragma query_only=on; select id,topic_id,status,data from message where role='assistant' and deleted_at is null;") || '[]');
  return rows.map(readTurn);
}

function readTurn({ id, topic_id, status, data }) {
  const { parts } = JSON.parse(data);
  return {
    id, topic_id, status,
    text: parts.filter(p => p.type === 'text').map(p => p.text).join('').trim(),
    interrupted: parts.some(p => p.type === 'data-error' && p.data?.i18nKey === 'turn.orphaned_by_restart'),
  };
}

export function state(home, original) {
  const rows = turns(home);
  if (rows.length !== 1) return null;
  const [row] = rows;
  return { ...row, same: original?.id === row.id && original.topic_id === row.topic_id };
}

function* chunks(trial) {
  // Whitespace deltas let the renderer display a short word without adding visible text.
  if (trial.early) {
    yield* [trial.marker, ' ', ' ', ' ', ' ', ' '];
    return;
  }
  yield* [trial.marker, ' ', 'sample ', 'text. ', 'more ', 'words. '];
  if (trial.live) {
    for (let n = 1; ; n++) yield 'delta' + n + ' ';
  }
}

export async function provider() {
  let trials = [];
  const server = createServer(async (req, res) => {
    try {
      let body = '';
      for await (const part of req) body += part;
      const trial = trials.find(t => body.includes(t.prompt));
      if (!trial || req.url !== '/v1/chat/completions')
        return res.writeHead(404).end();
      trial.requests++;
      trial.active++;
      res.on('close', () => trial.active--);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const content of chunks(trial)) {
        await delay(trial.early ? 100 : 120);
        if (res.destroyed) return;
        trial.sent += content;
        res.write('data: ' + JSON.stringify({
          id: 'chatcmpl-test', object: 'chat.completion.chunk', model: 'mock',
          created: Math.floor(Date.now()/1000),
          choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
        }) + '\n\n');
      }
      // No finish event. Only the desktop intervention can end this stream.
    } catch { res.destroy(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    port: server.address().port,
    begin(token, live = false, early = false) {
      const trial = makeTrial(token, live);
      if (early) Object.assign(trial, { early, marker: 'Zqx.' });
      trials = [trial];
      return trials[0];
    },
    second(token) {
      const next = makeTrial(token, false);
      trials.push(next);
      return next;
    },
    close() { server.close(); server.closeAllConnections(); },
  };
}

function makeTrial(token, live) {
  return { token, prompt: 'AUDIT ' + token, marker: 'FIRST-CHUNK-' + token, requests: 0, active: 0, sent: '', live };
}
