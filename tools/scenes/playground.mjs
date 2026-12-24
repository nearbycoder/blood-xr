// A race on the kart track with its firs, walls and hills: six karts, four towers and a house beside it, all within sight. The
// rivals drive by themselves and whoever is measured watches from a kart that stays on the grid, so it is the same every time.
export default async (page, { ask, wait }) => {
  await ask('world', { remove: 'all' });
  await ask('track', { race: true, laps: 9 });
  await wait(1500);
  for (const at of [[-6, -14], [-10, -18], [4, -20], [10, -16]]) await ask('build', { from: 'tower', at });
  await ask('build', { from: 'house', at: [16, -26] });
  await wait(3500);
};
