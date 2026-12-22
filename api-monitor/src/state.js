// Pure up/down logic, kept separate so it can be unit tested
function nextState(prev, ok, threshold) {
  if (ok) return { status: 'up', fails: 0, event: prev.status === 'down' ? 'recovered' : null };
  const fails = prev.fails + 1;
  if (prev.status !== 'down' && fails >= threshold) return { status: 'down', fails, event: 'down' };
  return { status: prev.status, fails, event: null };
}
module.exports = { nextState };
