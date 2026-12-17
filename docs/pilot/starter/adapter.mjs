// Save next to the streamtrust/ folder created by "streamtrust init".
// Replace the fixture import with your own app driver once this passes.
import { startDemo } from './streamtrust/demo-app.mjs';

export default async function createAdapter({ signal }) {
  const app = await startDemo();
  const request = async (route, method = 'GET') => {
    const res = await fetch(new URL(route, app.baseUrl), { method, signal });
    if (!res.ok || !res.body) throw new Error('Test request failed: ' + res.status);
    return res;
  };
  return {
    name: 'Saved partial example',
    scenarios: ['cancellation.saved-partial'],
    async metadata() { return { target: 'local teaching fixture' }; },
    async run() {
      // 1. Start a synthetic turn. Keep its identity private.
      const { id } = await (await request('/runs', 'POST')).json();
      const path = '/runs/' + encodeURIComponent(id);
      // 2. Observe the first complete SSE frame. This fixture uses one data line.
      const response = await request(path + '/events');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        let buffer = '';
        while (!buffer.includes('\n\n')) {
          const { done, value } = await reader.read();
          if (done) throw new Error('Stream ended before the first event');
          buffer += value;
        }
        const first = JSON.parse(buffer.split('\n\n')[0].replace(/^data: /, ''));
        if (typeof first.content !== 'string' || !first.content.trim())
          throw new Error('No partial text to compare');
        // 3. Use the app's Stop operation, then read independently stored state.
        const stop = await (await request(path + '/cancel', 'POST')).json();
        const saved = await (await request(path)).json();
        return {
          checks: [
            { name: 'Stop accepted', passed: stop.accepted === true },
            { name: 'Saved cancellation', passed: saved.status === 'cancelled' },
            { name: 'Saved partial matches', passed: first.content === saved.content }
          ],
          evidence: { partialMatches: first.content === saved.content }
        };
      } finally { await reader.cancel(); }
    },
    async close() { await app.close(); }
  };
}
