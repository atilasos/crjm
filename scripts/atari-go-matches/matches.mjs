export function schedule(config, accessException = false) {
  const matches = [];
  for (let level = 2; level <= 6; level += 1) {
    matches.push({ id: `adjacent-${level}`, subject: `c${level}`, opponent: `c${level - 1}`, gate: 'superiority' });
  }
  for (let level = 1; level <= 6; level += 1) {
    const historical = config.historical?.[level];
    let gate = historical?.route ?? (level === 6 && config.preserveHistoricalNetwork ? 'non-inferiority' : 'superiority');
    if (level === 1 && accessException) gate = 'replaced-by-accessibility';
    if (!['superiority', 'pedagogical', 'non-inferiority', 'replaced-by-accessibility'].includes(gate) ||
        (gate === 'non-inferiority' && !(level === 6 && config.preserveHistoricalNetwork)) ||
        (gate === 'replaced-by-accessibility' && !(level === 1 && accessException)) ||
        (gate === 'pedagogical' && typeof historical?.motif !== 'string')) {
      throw new Error(`Invalid historical route for N${level}`);
    }
    matches.push({ id: `historical-${level}`, subject: `c${level}`, opponent: `h${level}`, gate, motif: historical?.motif });
  }
  if (config.preserveHistoricalNetwork) {
    if (config.candidateN6 !== 'server') throw new Error('Historical network exception requires remote candidate N6');
    matches.push({ id: 'public-fallback-6', subject: 'c6', opponent: 'h5', gate: 'superiority' });
  }
  matches.push({ id: 'access-candidate', subject: 'beginner', opponent: 'c1', gate: accessException ? 'accessibility-gain' : 'accessibility' });
  matches.push({ id: 'access-historical', subject: 'beginner', opponent: 'h1', gate: 'reference' });
  for (let level = 2; level <= (config.candidateN6 === 'local' ? 6 : 5); level += 1) {
    matches.push({ id: `slow-${level}`, subject: `c${level}`, opponent: `c${level - 1}`, gate: 'slow' });
  }
  return matches;
}
