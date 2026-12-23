// Replay the edits saved by time-agent --keep. Use a fresh page for each directory.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadavg } from 'node:os';
import { open } from '../../tests/e2e/browser.mjs';
import { OUT_MATERIAL_COUNT, OUT_BUILDING, TEX_FONT } from '../../host/abi.js';

for (const dir of process.argv.slice(2).filter(x => !x.startsWith('--'))) {
  const edits = readdirSync(dir).filter(x => /^said-\d+-\d+\.json$/.test(x))
    .sort((a,b) => a.localeCompare(b, 'en', { numeric: true }))
    .map(name => JSON.parse(readFileSync(join(dir, name))).request);
  if (!edits.length) throw Error('No edits in ' + dir);
  const load = loadavg()[0];
  const { page, close, errors } = await open('/demos/playground/', { viewport: { width: 1280, height: 720 } });
  try {
    await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 24 && !app.renderer.stats.compiling);
    const result = await page.evaluate(async ({ edits, materialCount, building, font }) => {
      const stats = [], failed = [];
      let lamps = 0, steps = 0, longest = 0, editMs = 0, frame = 0, batch = 0, operation = '';
      let previous = 0, work = 0, trianglesPeak = 0, drawsPeak = 0;
      const command = app.x.command.bind(app.x);

      // Keep the host's own scheduling. Measure all the work calls, including those between frames.
      app.x.command = text => {
        const start = performance.now();
        const result = command(text);
        const dt = performance.now() - start;
        if (text.startsWith('{"op":"work"')) {
          steps++;
          work += dt;
          if (dt > longest) { longest = dt; operation = JSON.parse(result).doing ?? 'done'; }
        } else editMs = Math.max(editMs, dt);
        return result;
      };
      const tick = async () => {
        await new Promise(requestAnimationFrame);
        const time = performance.now();
        if (previous) frame = Math.max(frame, time - previous);
        previous = time;
        batch = Math.max(batch, work);
        work = 0;
        const { draws, triangles } = app.renderer.stats;
        drawsPeak = Math.max(drawsPeak, draws);
        trianglesPeak = Math.max(trianglesPeak, triangles);

      };
      for (const edit of edits) {
        for (const op of [].concat(edit)) {
          if (op.plan?.lamps) lamps = op.plan.lamps.length;
          else if (op.op === 'workshop' && op.room === 'factory') lamps = 21;
        }
        await tick();
        const reply = JSON.parse(app.x.command(JSON.stringify(edit)));
        if ([].concat(edit).some(r=>r.op==='workshop' && (r.car || r.arms))) {
          app.controls.fov=1.45;
          app.controls.lookAt(0,0.15,-5);
        }
        // The host sees OUT_BUILDING on the next frame, and advances the build in its edit loop.
        await tick();
        for (let i=0; app.x.out[building]; i++) {
          if (i>3000) throw Error('The build has not completed in 3000 frames');
          await tick();
        }
        await tick();
        if (!reply.ok) failed.push(reply.error);
        const { draws, triangles } = app.renderer.stats;
        stats.push([draws, triangles]);
      }
      app.x.command = command;
      await new Promise(resolve => setTimeout(resolve, 400));
      const { draws, triangles } = app.renderer.stats, tex = app.renderer.textures;
      // RGBA8 white pixel and noise, supplied room mips, four R8 font mips, other RGBA8 images.
      let bytes = 4 + (tex.noise ? 349524 : 0);
      for (const [id,t] of tex.sources.entries()) if (t) {
        if (t.levels) bytes += t.levels.reduce((sum,b) => sum + b.byteLength,0);
        else for (let w=t.width,h=t.height,m=0; (w||h) && (id!==font || m<4); w>>=1,h>>=1,m++) {
          bytes += Math.max(w,1) * Math.max(h,1) * (id === font ? 1 : 4);
        }
      }
      const ms = x => +x.toFixed(2);
      return { draws, triangles, drawsPeak, trianglesPeak, lamps, materials: app.x.out[materialCount], bytes,
        steps, batch: ms(batch), operation, longest: ms(longest), editMs: ms(editMs), frame: ms(frame), stats, failed };
    }, { edits, materialCount: OUT_MATERIAL_COUNT, building: OUT_BUILDING, font: TEX_FONT });
    console.log(JSON.stringify({ dir, load, ...result, errors: errors.slice(0,2) }));
    if (result.failed.length || errors.length) process.exitCode = 1;
    if (process.argv.includes('--shots')) await page.screenshot({ path: join(dir, 'replay.jpg') });
  } finally { await close(); }
}
