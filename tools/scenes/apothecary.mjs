// Six wonders at once, all of them ones that go on for longer than the measurement, begun again half way through.
export default async (page, { ask, wait }) => {
  for (let k = 0; k < 2; k++) {
    for (const number of [6, 35, 27, 18, 28, 3, 20, 12]) await ask('wonder', { number });
    await wait(5500);
  }
};
