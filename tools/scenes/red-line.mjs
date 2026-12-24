// The cathedral in full light, with everybody bowing and the choir in the air: the same ten metres over and over, lantern in hand.
export default async (page, { ask, wait }) => {
  const left = (at, squeeze) => page.evaluate(([at, squeeze]) => {
    const c = window.headset.controllers.left;
    c.position.set(...at);
    c.updateButtonValue('squeeze', squeeze);
  }, [at, squeeze]);
  await left([-0.47, 1.38, -0.62], 0);
  await wait(200);
  await left([-0.47, 1.38, -0.62], 1);
  await wait(200);
  await left([-0.26, 1.3, -0.42], 1);
  await ask('ride');
  await ask('scene', { name: 'cathedral' });
  await wait(8000);
  for (let k = 0; k < 2; k++) {
    await ask('scene', { metres: 344 });
    await ask('ride');
    await wait(4000);
  }
};
