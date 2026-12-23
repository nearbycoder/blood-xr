// What an agent is told about making detailed models: a little with every turn, because all of that is
// waiting time, and the rest when it asks for it.
import { existsSync, readFileSync } from 'node:fs';

const STOCK = new URL('../../engine/model/stock.blood', import.meta.url);

/** The names of the library in the engine. */
export function readyParts() {
  return existsSync(STOCK) ? [...readFileSync(STOCK, 'utf8').matchAll(/^ {4}Ready \{ kind: "[^"]*", name: "([^"]*)"/gm)].map((m) => m[1]) : [];
}

/** The part of `world_edit`'s description about models. `docs/MODELS.md` has the whole language. */
export const MODEL_HELP = `- model: a detailed object made of parts: any car, animal, building, piece of furniture or machine, instead of spawning plain shapes. name, position (of its floor point), parts by name. They are waiting, so begin with two calls in one message: a rough first model of 3 to 5 parts with few numbers, and model_help with "quality" and the nearest example. Then the same name again with better parts in place of the rough ones and all the details, which make it look real, about a dozen parts in each call. Also change ({"part": {fields}}), remove (["part"]), looks ({"paint": "blue car paint"} recolours all that has that look), rotation, scale. Its front faces +z
  Each part is one shape: box [x,y,z] · ball d or [x,y,z] · rod [r,h] or [r,r top,h] · ring [R,r] · lathe [[r,y],…] around y · tube [[x,y,z,r],[x,y,z],…] · plate [[x,y],…] with deep · body {top: [[z,y],…], low: [[z,y],…], half: [[z,x],…]} a hull along z · skin [[[x,y,z,r],…],…] limbs that melt together, with both for limbs on both sides · parts {…} a group · use "ready part" with its parameters
  and has look ("dark red car paint", "worn brass", "clear glass", "oak"), at, turn, scale, axis "x"/"z" (rods, rings, lathes and wheels lie along y), mirror true (also at -x), copies [n,dx,dy,dz], around n, moves true (separate entity only, no animation)
  cut: drawings on its surface from side [z,y], front [x,y] or top [x,z]: {"path": [[a,b],…], "wide": 0.007} a gap around a door, {"box": [a,b,w,h,round], "deep": 0.1, "look": "grille"} a recess, {"circle": [a,b,r], "deep": 0.3} a wheel arch, {"line": …, "wide": 0.005} a groove
  Make it work. On a named top-level part or group give moves an object. Use "moves":{"axis":"y","spin":30} degrees/sec, "moves":{"axis":"z","swing":18,"period":2} degrees and seconds, or "moves":{"axis":"x","grip":true,"min":0,"max":100} to drag or tap, omit limits for a free dial. The axis is in model space, pivot is relative to the part centre. Put everything that turns together in that part. Add motion to an existing part with change.
  Attach motion to a model with top-level "tear":["part name",…] for dentable parts that the person can grip, drag free then drop (left mouse drag or squeeze). Use separate named parts. For a hand-driven mechanism top-level "rig":{"links":["upper","lower","tool"],"base":[0,1,0],"lengths":[1.2,1.1,0],"bend":[1,0,0],"hand":"right","gain":3} drives named upper and lower links (long axis y, centered) and the tool with springy two-bone IK.
  Worn finishes go on a look, e.g. {"stuff":"yellow paint","wear":{"chips":0.6,"rust":0.4,"grime":0.5,"scratches":0.6}}. Use wet from 0 to 1, stripes or plates in metres.
  Ready parts: ${readyParts().join(', ')}. model_help has their parameters, the rest of the language and whole examples`;

export const MODEL_EXAMPLE = `Example of a rough first call: {"op":"model","name":"green coupe","position":[0,0,-4],"looks":{"paint":"dark green car paint"},"parts":{"hull":{"body":{"top":[[-2.1,0.72],[-1.1,0.92],[0.9,0.84],[2.1,0.5]],"low":[[-2.1,0.35],[-1.6,0.2],[1.7,0.18],[2.1,0.24]],"half":[[-2.1,0.75],[-1.2,0.92],[1.3,0.9],[2.1,0.58]],"section":0.5,"ends":0.1},"look":"paint","cut":{"circle":[1.3,0.34,0.4],"deep":0.3,"look":"black plastic","copies":[2,-2.6,0]}},"cabin":{"body":{"top":[[-1.5,0.85],[-0.6,1.2],[0.1,1.2],[1,0.78]],"low":0.7,"half":[[-1.5,0.5],[-0.2,0.7],[1,0.6]],"section":0.5},"look":"tinted glass"},"wheel":{"use":"wheel","axis":"x","at":[0.8,0.34,1.3],"copies":[2,0,0,-2.6],"mirror":true,"moves":"spin"}}}`;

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
