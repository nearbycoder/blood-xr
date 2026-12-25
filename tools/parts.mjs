// Deals the suites out to several machines, each of which runs one part of them: see .github/workflows/ci.yml.

/**
 * Part `part` of `of` ("2/6" is the second of six). Every machine deals all of them out the same way, so each suite is in
 * exactly one part. The longest go first, each to whoever has least to do, by the seconds in `times`; one that isn't
 * there counts as a minute.
 */
export function partOf(suites, text, times = {}) {
  const [, part, of] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(text)?.map(Number) ?? [];
  if (!part || part > of) throw new Error(`"${text}" is no part. Write 2/6 for the second of six.`);
  const cost = (s) => (s.why ? 0 : times[s.name] ?? 60);
  const hands = Array.from({ length: of }, () => ({ seconds: 0, suites: new Set() }));
  for (const s of [...suites].sort((a, b) => cost(b) - cost(a) || (a.name < b.name ? -1 : 1))) {
    const least = hands.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    least.suites.add(s);
    least.seconds += cost(s);
  }
  return suites.filter((s) => hands[part - 1].suites.has(s));
}
