// The per-view uniform block, and the one place where the contract's OpenGL depth becomes reverse-Z.
import * as abi from '../abi.js';

/** Floats between two views in the uniform buffer: a multiple of 256 bytes, WebGPU's default alignment. */
export const VIEW_FLOATS = 192;
/** Bytes of it that the shader reads. */
export const VIEW_BYTES = 132 * 4;

const LIGHT_FLOATS = 28;
const LIGHT = 20;
const RAY = LIGHT + LIGHT_FLOATS;
const LAMP = RAY + 12;

/**
 * Writes the environment at float `at` of `out`, in the layout of `View` in shaders.js. `blend` is
 * one of `BLEND_*`. Where the room shows, distance fades things into it: there is no sky for them to
 * take on.
 */
export function writeLight(out, at, env, blend, time) {
  const o = at + LIGHT;
  const start = env[abi.ENV_FOG_START];
  const length = env[abi.ENV_FOG_END] - start;
  for (let i = 0; i < 3; i++) {
    const top = env[abi.ENV_SKY_TOP + i];
    const horizon = env[abi.ENV_SKY_HORIZON + i];
    const ground = env[abi.ENV_SKY_GROUND + i];
    out[o + i] = -env[abi.ENV_SUN_DIR + i];
    out[o + 4 + i] = env[abi.ENV_SUN_COLOR + i];
    out[o + 8 + i] = top;
    out[o + 12 + i] = horizon;
    out[o + 16 + i] = ground;
    // The sky fades from horizon to top quickly, so its average leans towards the top.
    out[o + 20 + i] = top * 0.65 + horizon * 0.35;
    out[o + 24 + i] = ground * 0.8 + horizon * 0.2;
  }
  out[o + 3] = env[abi.ENV_EXPOSURE];
  out[o + 7] = start;
  out[o + 15] = blend === abi.BLEND_OPAQUE ? 0 : 1;
  out[o + 11] = start > 0 && length > 0 ? 1 / Math.max(length, 1e-3) : 0;
  const l = at + LAMP;
  const reach = env[abi.ENV_LAMP_REACH];
  for (let i = 0; i < 3; i++) {
    out[l + i] = env[abi.ENV_LAMP + i];
    out[l + 4 + i] = reach > 0 ? env[abi.ENV_LAMP_COLOR + i] : 0;
  }
  // Off, the lamp reaches a hundredth of a millimetre.
  out[l + 3] = reach > 0 ? 1 / (reach * reach) : 1e10;
  out[l + 7] = time;
  for (let i = 0; i < abi.MAX_ROOMS * abi.ROOM_STRIDE; i++) out[l + 8 + i] = env[abi.ENV_ROOMS + i];
}

/**
 * True if a perspective matrix maps depth to 0..1 rather than OpenGL's -1..1.
 *
 * The contract asks for OpenGL depth, but `XRView.projectionMatrix` is 0..1 in a WebGPU session, so a
 * host that copies it through hands us the other kind. Read as the wrong kind, the near plane is out
 * by a factor of two, so the session's own `depthNear` tells them apart.
 */
export function isZeroToOne(m, at, near) {
  const zz = m[at + 10];
  const wz = m[at + 14];
  return Math.abs(Math.log(wz / zz / near)) < Math.abs(Math.log(wz / (zz - 1) / near));
}

/**
 * Writes view `view` of `input` at float `at` of `out`, in the layout of `View` in shaders.js.
 * Depth runs from 1 at the near plane to 0 at the far one, which spreads a float depth buffer's
 * precision evenly.
 */
export function writeView(out, at, input, view, zeroToOne) {
  const v = abi.IN_VIEWS + view * abi.VIEW_STRIDE;
  const p = v + 16;
  for (let c = 0; c < 4; c++) {
    const x = input[v + c * 4];
    const y = input[v + c * 4 + 1];
    const z = input[v + c * 4 + 2];
    const w = input[v + c * 4 + 3];
    const o = at + c * 4;
    const depth = input[p + 2] * x + input[p + 6] * y + input[p + 10] * z + input[p + 14] * w;
    const clipW = input[p + 3] * x + input[p + 7] * y + input[p + 11] * z + input[p + 15] * w;
    out[o] = input[p] * x + input[p + 4] * y + input[p + 8] * z + input[p + 12] * w;
    out[o + 1] = input[p + 1] * x + input[p + 5] * y + input[p + 9] * z + input[p + 13] * w;
    out[o + 2] = zeroToOne ? clipW - depth : 0.5 * (clipW - depth);
    out[o + 3] = clipW;
  }
  const tx = input[v + 12];
  const ty = input[v + 13];
  const tz = input[v + 14];
  const px = 1 / input[p];
  const py = 1 / input[p + 5];
  const ox = input[p + 8] * px;
  const oy = input[p + 9] * py;
  // Rows of the view rotation are the camera's axes in the world.
  for (let i = 0; i < 3; i++) {
    const right = input[v + i * 4];
    const up = input[v + i * 4 + 1];
    const back = input[v + i * 4 + 2];
    out[at + 16 + i] = -(right * tx + up * ty + back * tz);
    out[at + RAY + i] = right * ox + up * oy - back;
    out[at + RAY + 4 + i] = right * px;
    out[at + RAY + 8 + i] = up * py;
  }
}
