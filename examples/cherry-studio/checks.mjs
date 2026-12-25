export const scenarios = {
  stop: 'desktop.stop-restart',
  quit: 'desktop.quit-streaming',
  kill: 'desktop.crash-recovery',
  swap: 'desktop.assistant-switch',
};

export const controls = {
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
  const { before, stopped, closed, after, expected, screen, requests, away } = observation;
  const checks = [];
  const check = (name, value) => checks.push({ name, passed: Boolean(value) });
  const saved = row => row?.status === 'paused' && row.text === expected;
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
