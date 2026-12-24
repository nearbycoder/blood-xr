// Pictures of the guns as the engine draws them: node demos/dry-fire/guns/look.mjs <folder> '<json>'
//
// The JSON is a list of what show() in look.html takes, each with a `name` for its file and, if wanted, a `size`.
// With `gpu` as a third argument WebGPU draws them.
import { mkdirSync } from 'node:fs';
import { open } from '../../../tests/e2e/browser.mjs';

const [folder, list, gpu] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
const { page, errors, close } = await open(`/demos/dry-fire/guns/look.html?still${gpu ? '&gpu' : ''}`, { viewport: { width: 1000, height: 620 } });
try {
  await page.waitForFunction(() => window.ready);
  for (const { name, size, ...change } of JSON.parse(list)) {
    if (size) {
      await page.setViewportSize({ width: size[0], height: size[1] });
    }
    const said = await page.evaluate((c) => window.show(c), change);
    await page.screenshot({ path: `${folder}/${name}.png` });
    console.log(name, said.draws, 'draws', said.triangles, 'triangles', ...said.problems.map((p) => p.slice(0, 300)));
  }
} finally {
  if (errors.length) console.log(errors);
  await close();
}
