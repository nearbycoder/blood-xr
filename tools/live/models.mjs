// What an agent is told about making detailed models: a little with every turn, because all of that is
// waiting time, and the rest when it asks for it.
import { existsSync, readFileSync } from 'node:fs';

const STOCK = new URL('../../engine/model/stock.blood', import.meta.url);

/** The names of the library in the engine. */
export function readyParts() {
  return existsSync(STOCK) ? [...readFileSync(STOCK, 'utf8').matchAll(/^ {4}Ready \{ kind: "[^"]*", name: "([^"]*)"/gm)].map((m) => m[1]) : [];
}

/** The part of `world_edit`'s description about models. `docs/MODELS.md` has the whole language. */
export const MODEL_HELP = `- model: a detailed object made of parts: any car, animal, building, piece of furniture or machine, instead of spawning plain shapes. name, position (of its floor point), parts by name. The same name again adds parts to it, so make it in two or three calls: first the main shape in 5 to 10 lines, so that they see it at once, then the details, which make it look real. Also change ({"part": {fields}}), remove (["part"]), looks ({"paint": "blue car paint"} recolours all that has that look), rotation, scale. Its front faces +z
  Each part is one shape: box [x,y,z] · ball d or [x,y,z] · rod [r,h] or [r,r top,h] · ring [R,r] · lathe [[r,y],…] around y · tube [[x,y,z,r],[x,y,z],…] · plate [[x,y],…] with deep · body {top: [[z,y],…], low: [[z,y],…], half: [[z,x],…]} a hull along z · skin [[[x,y,z,r],…],…] limbs that melt together, with both for limbs on both sides · parts {…} a group · use "ready part" with its parameters
  and has look ("dark red car paint", "worn brass", "clear glass", "oak"), at, turn, scale, axis "x"/"z" (rods, rings, lathes and wheels lie along y), mirror true (also at -x), copies [n,dx,dy,dz], around n, moves true or "spin" (a thing of its own, "car/wheel front left")
  cut: drawings on its surface from side [z,y], front [x,y] or top [x,z]: {"path": [[a,b],…], "wide": 0.007} a gap around a door, {"box": [a,b,w,h,round], "deep": 0.1, "look": "grille"} a recess, {"circle": [a,b,r], "deep": 0.3} a wheel arch, {"line": …, "wide": 0.005} a groove
  Ready parts: ${readyParts().join(', ')}. model_help has their parameters, the rest of the language and whole examples; one call to it is worth its time before anything big`;

export const MODEL_EXAMPLE = `Example of a first model call: {"op":"model","name":"roadster","position":[0,0,-4],"looks":{"paint":"dark green car paint"},"parts":{"hull":{"body":{"top":[[-2,0.7],[-1.2,0.92],[-0.3,0.88],[0.8,0.86],[1.6,0.78],[2,0.6]],"low":[[-2,0.4],[-1.5,0.22],[1.6,0.2],[2,0.36]],"half":[[-2,0.7],[-1.2,0.88],[0.6,0.86],[1.3,0.85],[2,0.6]],"section":0.6,"ends":0.08},"look":"paint","cut":[{"circle":[1.25,0.33,0.4],"deep":0.3,"look":"black plastic","lip":0.015},{"circle":[-1.25,0.33,0.4],"deep":0.3,"look":"black plastic","lip":0.015},{"from":"top","box":[0,-0.35,1.15,1.1,0.25],"deep":0.5,"look":"brown leather","trim":[0.02,"chrome"]}]},"wheel":{"use":"wheel","axis":"x","at":[0.74,0.33,1.25],"copies":[2,0,0,-2.5],"mirror":true,"moves":"spin"},"windscreen":{"use":"windscreen","at":[0,0.84,0.35]},"headlight":{"on":"hull","from":"front","at":[0.42,0.58,0.03],"use":"headlight","mirror":true}}}`;

const GUIDE = new URL('../../docs/MODELS.md', import.meta.url);
/** Sections of the guide by the word that asks for them. */
const SECTIONS = { format: 'Format', quality: 'How to make it good', car: 'Car', creature: 'Creature', building: 'Building', furniture: 'Furniture' };
export const TOPICS = Object.keys(SECTIONS);

export function guide(topic) {
  const text = readFileSync(GUIDE, 'utf8');
  const at = text.indexOf(`\n## ${SECTIONS[topic]}\n`) + 1;
  const end = text.indexOf('\n## ', at);
  return text.slice(at, end < 0 ? undefined : end).trim();
}
