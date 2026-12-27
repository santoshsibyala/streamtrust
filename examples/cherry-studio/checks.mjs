export const scenarios = {
  stop: 'desktop.stop-restart',
  quit: 'desktop.quit-streaming',
  kill: 'desktop.crash-recovery',
  swap: 'desktop.assistant-switch',
  live: 'desktop.quit-active-stream',
  pair: 'desktop.quit-two-topics',
  early: 'desktop.quit-first-visible-text',
};

export const controls = {
  'lost-first-save': ['early', 'First visible text saved before restart'],
  'lost-first-display': ['early', 'First visible text restored on screen'],
  'truncated-live-prefix': ['live', 'Quit saved the visible prefix before restart'],
  'lost-second-topic': ['pair', 'Quit saved both topic replies before restart'],
  'lost-stopped-text': ['stop', 'Stopped partial survives restart'],
  'lost-quit-text': ['quit', 'In-flight partial survives orderly quit'],
  'missing-interruption': ['kill', 'Restart shows the interruption notice'],
  'wrong-topic': ['swap', 'Original message and topic remain active'],
};

export function select(fault) {
  if (!fault) return Object.values(scenarios);
  if (!Object.hasOwn(controls, fault)) throw Error('Unknown Cherry Studio fixture fault');
  return [scenarios[controls[fault][0]]];
}

export function evaluate(kind, observation) {
  if (kind === 'live' || kind === 'pair') return evaluateQuit(kind, observation);
  const { before, stopped, closed, after, expected, screen, requests, away } = observation;
  const checks = [];
  const check = (name, value) => checks.push({ name, passed: Boolean(value) });
  const saved = row => row?.status === 'paused' && row.text === expected;
  if (kind === 'early') {
    const { pending, visible, active } = observation;
    if (!visible || !active || before?.status !== 'pending' || !pending?.same ||
        pending.status !== 'pending' || before.text !== '' || pending.text !== '') {
      return { checks: [], unsupported: 'Could not observe an active, visible reply with empty saved text before quit confirmation.' };
    }
    check('One generation request', requests === 1);
    check('First visible text saved before restart', closed?.same && saved(closed));
    check('First visible text restored on disk', after?.same && saved(after));
    check('First visible text restored on screen', screen.split('\n').some(line => line.trim() === expected));
    return { checks, evidence: { requests, visibleCharacters: expected.length, savedBeforeConfirmation: false } };
  }
  check('One generation request', requests === 1);
  check('Streaming turn is pending before intervention', before?.status === 'pending');
  check('Original message and topic remain active', after && after.id === before.id && after.topic_id === before.topic_id);
  if (kind === 'stop' || kind === 'swap')
    check('Pause saved the partial reply', stopped?.same && saved(stopped));
  if (kind === 'kill') {
    check('Restart reconciles the interrupted message', after?.status === 'error' && after.interrupted);
    check('Restart shows the interruption notice', screen.includes('This turn was interrupted when the app restarted.'));
  } else {
    if (kind === 'swap') check('Other assistant did not display the partial', away);
    else check('Orderly shutdown saved the same partial', closed?.same && saved(closed));
    check({
      stop: 'Stopped partial survives restart',
      quit: 'In-flight partial survives orderly quit',
      swap: 'Partial survives assistant switching',
    }[kind], saved(after) && screen.split('\n').some(line => line.trim() === expected));
  }
  const evidence = { requests, savedAfter: saved(after), interrupted: Boolean(after?.interrupted) };
  if (kind === 'kill') {
    // A checkpoint can survive a crash. Keep retention independent of the verdict.
    const marker = expected.split(' ')[0];
    evidence.partialInStorage = Boolean(after?.text?.includes(marker));
    evidence.partialOnScreen = screen.includes(marker);
  }
  return { checks, evidence };
}

// The pre-launch snapshot and the restored UI are independent observations.
function evaluateQuit(kind, { entries, closed, after }) {
  const live = kind === 'live';
  const checks = [];
  const check = (name, value) => checks.push({ name, passed: Boolean(value) });
  const count = live ? 1 : 2;
  const all = predicate => entries.length === count && entries.every(predicate);
  const distinct = key => new Set(entries.map(e => e.before[key])).size === count;
  check('One generation per topic', all(e => e.requests === 1));
  check('Distinct pending turns active together at quit', distinct('id') && distinct('topic_id') &&
    all(e => e.active && e.before.status === 'pending'));
  if (live) check('Text advanced while quit confirmation was open', all(e => e.advanced));
  function matches(rows, screen) {
    return rows.length === count && all(e => {
      const row = rows.find(r => r.id === e.before.id && r.topic_id === e.before.topic_id);
      if (row?.status !== 'paused' || !e.prefix || !row.text.startsWith(e.prefix)) return false;
      if (live ? !e.sent.startsWith(row.text) : row.text !== e.prefix) return false;
      return !screen || (row.text === e.restored && e.screen.split('\n').some(line => line.trim() === row.text)
        && !entries.some(other => other !== e && e.screen.includes(other.prefix)));
    });
  }
  check(live ? 'Quit saved the visible prefix before restart' : 'Quit saved both topic replies before restart',
    matches(closed, false));
  check('Restart restores the same saved replies on screen and disk', matches(after, true));
  return { checks, evidence: {
    requests: entries.reduce((n, e) => n + e.requests, 0),
    activeTopics: entries.filter(e => e.active).length,
    savedTopics: closed.length,
    restoredTopics: after.length,
  } };
}
