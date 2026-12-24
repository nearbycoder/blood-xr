// The builds that people can follow, and the castle that is there on the first visit. Written out as text
// for plans.blood: node demos/brickyard/plans.mjs
//
// Each row is a step: the bricks that go on together. A brick is [kind, colour, turn, x, y, z].
import { writeFileSync } from 'node:fs';

const [CUBE, B21, B41, B22, B32, B42, DOT, P21, P22, P42, P44, TILE, SL1, SL2, LEAN, R1, R2, DOME, CONE, HORN, ARCH, WIN, AXLE, WHEEL, BIG, HINGE] = Array.from({ length: 26 }, (_, i) => i);
const [RED, DARK, ORANGE, YELLOW, LIME, GREEN, TEAL, SKY, BLUE, VIOLET, PINK, WHITE, GREY, BLACK, BROWN, SAND] = Array.from({ length: 16 }, (_, i) => i);
const b = (...v) => v;

const PLANS = {
  heart: { name: 'Heart', steps: [
    [b(P44, BLACK, 0, 14, 0, 8)],
    [b(B22, DARK, 0, 15, 1, 9)],
    [b(LEAN, RED, 1, 16, 4, 9), b(LEAN, RED, 3, 14, 4, 9)],
    [b(B22, RED, 0, 15, 7, 9), b(LEAN, RED, 1, 17, 7, 9), b(LEAN, RED, 3, 13, 7, 9)],
    [b(B42, RED, 0, 14, 10, 9), b(LEAN, RED, 1, 18, 10, 9), b(LEAN, RED, 3, 12, 10, 9)],
    [b(B42, RED, 0, 12, 13, 9), b(B42, RED, 0, 16, 13, 9)],
    [b(SL2, RED, 3, 12, 16, 9), b(SL2, RED, 1, 14, 16, 9)],
    [b(SL2, RED, 3, 16, 16, 9), b(SL2, RED, 1, 18, 16, 9)],
    [b(TILE, PINK, 0, 13, 19, 9), b(TILE, PINK, 0, 13, 19, 10), b(TILE, PINK, 0, 17, 19, 9), b(TILE, PINK, 0, 17, 19, 10)],
  ] },
  duck: { name: 'Duck', steps: [
    [b(P44, SKY, 0, 12, 0, 8), b(P44, BLUE, 0, 16, 0, 8)],
    [b(B42, YELLOW, 0, 13, 1, 8), b(B42, YELLOW, 0, 13, 1, 10), b(LEAN, YELLOW, 1, 17, 1, 9)],
    [b(B42, YELLOW, 1, 13, 4, 8), b(B42, YELLOW, 1, 15, 4, 8), b(B22, YELLOW, 0, 17, 4, 9)],
    [b(B22, YELLOW, 0, 13, 7, 9), b(SL2, ORANGE, 1, 15, 7, 9), b(SL2, YELLOW, 3, 17, 7, 9)],
    [b(B42, YELLOW, 0, 12, 10, 9)],
    [b(P42, ORANGE, 0, 10, 13, 9), b(P22, YELLOW, 0, 14, 13, 9)],
    [b(CUBE, BLACK, 0, 13, 14, 10), b(CUBE, BLACK, 0, 13, 14, 9), b(CUBE, YELLOW, 0, 12, 14, 9), b(CUBE, YELLOW, 0, 12, 14, 10), b(B22, YELLOW, 0, 14, 14, 9)],
    [b(SL2, YELLOW, 3, 12, 17, 9), b(SL2, YELLOW, 1, 14, 17, 9)],
    [b(HORN, ORANGE, 0, 13, 20, 9)],
  ] },
  rocket: { name: 'Rocket', steps: [
    [b(P44, GREY, 0, 14, 0, 8)],
    [b(R2, ORANGE, 0, 15, 1, 9)],
    [b(P44, WHITE, 0, 14, 4, 8)],
    [b(SL1, RED, 1, 17, 5, 9), b(SL1, RED, 1, 17, 5, 10), b(SL1, RED, 3, 13, 5, 9), b(SL1, RED, 3, 13, 5, 10)],
    [b(SL1, RED, 0, 15, 5, 11), b(SL1, RED, 0, 16, 5, 11), b(SL1, RED, 2, 15, 5, 7), b(SL1, RED, 2, 16, 5, 7)],
    [b(B22, WHITE, 0, 15, 5, 9), b(B22, WHITE, 0, 15, 8, 9)],
    [b(WIN, SKY, 0, 15, 11, 10), b(WIN, SKY, 0, 15, 11, 9)],
    [b(B22, WHITE, 0, 15, 17, 9)],
    [b(R2, RED, 0, 15, 20, 9)],
    [b(CONE, RED, 0, 15, 23, 9)],
  ] },
  car: { name: 'Car', steps: [
    [b(AXLE, GREY, 1, 11, 2, 9), b(AXLE, GREY, 1, 18, 2, 9)],
    [b(P42, BLACK, 0, 10, 4, 9), b(P42, BLACK, 0, 14, 4, 9), b(P42, BLACK, 0, 18, 4, 9)],
    [b(B42, RED, 0, 12, 5, 9), b(B42, RED, 0, 16, 5, 9)],
    [b(SL2, RED, 3, 10, 5, 9), b(SL2, RED, 1, 20, 5, 9)],
    [b(DOT, YELLOW, 0, 11, 8, 9), b(DOT, YELLOW, 0, 11, 8, 10), b(DOT, DARK, 0, 20, 8, 9), b(DOT, DARK, 0, 20, 8, 10)],
    [b(WIN, WHITE, 0, 14, 8, 10), b(WIN, WHITE, 0, 16, 8, 10), b(WIN, WHITE, 0, 14, 8, 9), b(WIN, WHITE, 0, 16, 8, 9)],
    [b(SL2, SKY, 3, 12, 8, 9), b(SL2, RED, 1, 18, 8, 9)],
    [b(P42, RED, 0, 14, 14, 9), b(TILE, WHITE, 0, 14, 15, 9), b(TILE, WHITE, 0, 16, 15, 10)],
    [b(WHEEL, YELLOW, 1, 11, 0, 11), b(WHEEL, YELLOW, 1, 18, 0, 11), b(WHEEL, YELLOW, 1, 11, 0, 8), b(WHEEL, YELLOW, 1, 18, 0, 8)],
  ] },
  bat: { name: 'Bat', steps: [
    [b(P44, GREY, 0, 14, 0, 8)],
    [b(R2, GREY, 0, 15, 1, 9), b(R2, GREY, 0, 15, 4, 9)],
    [b(B22, VIOLET, 0, 15, 7, 9)],
    [b(P42, BLACK, 0, 14, 10, 9)],
    [b(HINGE, BLACK, 1, 17, 11, 9), b(HINGE, BLACK, 3, 14, 11, 9)],
    [b(B22, VIOLET, 0, 15, 11, 9)],
    [b(CUBE, YELLOW, 0, 15, 14, 10), b(CUBE, YELLOW, 0, 16, 14, 10), b(B21, BLACK, 0, 15, 14, 9)],
    [b(P22, BLACK, 0, 15, 17, 9), b(HORN, VIOLET, 0, 15, 18, 9), b(HORN, VIOLET, 0, 16, 18, 9)],
  ], flaps: [
    { hinge: 0, angle: 350, bricks: [b(P44, VIOLET, 0, -1, 1, 0), b(P44, BLACK, 0, -1, 2, 3), b(SL2, VIOLET, 0, 0, 3, 5)] },
    { hinge: 1, angle: 350, bricks: [b(P44, VIOLET, 0, -1, 1, 0), b(P44, BLACK, 0, -1, 2, 3), b(SL2, VIOLET, 0, 0, 3, 5)] },
  ] },
  skull: { name: 'Skull', steps: [
    [b(B42, WHITE, 0, 14, 0, 9)],
    [b(P42, DARK, 0, 14, 3, 9)],
    [b(B41, WHITE, 0, 14, 4, 10), b(B41, WHITE, 0, 14, 4, 9)],
    [b(B42, WHITE, 0, 12, 7, 9), b(B42, WHITE, 0, 16, 7, 9)],
    [b(CUBE, WHITE, 0, 12, 10, 10), b(B21, BLACK, 0, 13, 10, 10), b(B21, WHITE, 0, 15, 10, 10), b(B21, BLACK, 0, 17, 10, 10), b(CUBE, WHITE, 0, 19, 10, 10)],
    [b(B41, WHITE, 0, 12, 10, 9), b(B41, WHITE, 0, 16, 10, 9)],
    [b(CUBE, WHITE, 0, 12, 13, 10), b(CUBE, RED, 0, 13, 13, 10), b(CUBE, BLACK, 0, 14, 13, 10), b(B21, WHITE, 0, 15, 13, 10), b(CUBE, BLACK, 0, 17, 13, 10), b(CUBE, RED, 0, 18, 13, 10), b(CUBE, WHITE, 0, 19, 13, 10)],
    [b(B41, WHITE, 0, 14, 13, 9), b(B21, WHITE, 0, 12, 13, 9), b(B21, WHITE, 0, 18, 13, 9)],
    [b(B22, WHITE, 0, 12, 16, 9), b(B42, WHITE, 0, 14, 16, 9), b(B22, WHITE, 0, 18, 16, 9)],
    [b(SL2, WHITE, 3, 12, 19, 9), b(B42, WHITE, 0, 14, 19, 9), b(SL2, WHITE, 1, 18, 19, 9)],
    [b(SL2, WHITE, 3, 13, 22, 9), b(B22, WHITE, 0, 15, 22, 9), b(SL2, WHITE, 1, 17, 22, 9)],
  ] },
  chapel: { name: 'Chapel', steps: [
    [b(P44, GREEN, 0, 12, 0, 7), b(P44, GREEN, 0, 16, 0, 7)],
    [b(ARCH, SAND, 0, 14, 1, 10), b(B21, WHITE, 0, 12, 1, 10), b(B21, WHITE, 0, 18, 1, 10)],
    [b(B21, WHITE, 0, 12, 1, 7), b(WIN, WHITE, 0, 14, 1, 7), b(WIN, WHITE, 0, 16, 1, 7), b(B21, WHITE, 0, 18, 1, 7)],
    [b(WIN, WHITE, 1, 12, 1, 8), b(WIN, WHITE, 1, 19, 1, 8)],
    [b(B21, WHITE, 0, 12, 4, 10), b(B21, WHITE, 0, 18, 4, 10), b(B21, WHITE, 0, 12, 4, 7), b(B21, WHITE, 0, 18, 4, 7)],
    [b(P44, DARK, 0, 12, 7, 7), b(P44, DARK, 0, 16, 7, 7)],
    [b(SL2, RED, 0, 12, 8, 9), b(SL2, RED, 0, 14, 8, 9), b(SL2, RED, 0, 16, 8, 9), b(SL2, RED, 0, 18, 8, 9)],
    [b(SL2, RED, 2, 12, 8, 7), b(SL2, RED, 2, 14, 8, 7), b(SL2, RED, 2, 16, 8, 7), b(SL2, RED, 2, 18, 8, 7)],
    [b(P22, DARK, 0, 12, 11, 8), b(P42, DARK, 0, 14, 11, 8), b(P22, DARK, 0, 18, 11, 8)],
    [b(B22, WHITE, 0, 15, 12, 8)],
    [b(B22, WHITE, 0, 15, 15, 8)],
    [b(CONE, RED, 0, 15, 18, 8)],
    [b(TILE, SAND, 1, 15, 0, 11), b(TILE, SAND, 1, 16, 0, 11), b(R1, BROWN, 0, 21, 0, 9), b(DOME, GREEN, 0, 20, 3, 8)],
  ] },
  dragon: { name: 'Dragon', steps: [
    [b(B21, DARK, 0, 12, 0, 8), b(B21, DARK, 0, 12, 0, 11), b(B21, DARK, 0, 18, 0, 8), b(B21, DARK, 0, 18, 0, 11)],
    [b(B21, RED, 0, 12, 3, 8), b(B21, RED, 0, 12, 3, 11), b(B21, RED, 0, 18, 3, 8), b(B21, RED, 0, 18, 3, 11)],
    [b(P44, ORANGE, 0, 11, 6, 8), b(P44, ORANGE, 0, 17, 6, 8)],
    [b(B42, RED, 1, 11, 7, 8), b(B42, RED, 0, 13, 7, 8), b(B42, RED, 0, 13, 7, 10)],
    [b(B42, RED, 0, 17, 7, 8), b(B42, RED, 0, 17, 7, 10)],
    [b(B42, RED, 0, 15, 10, 8), b(B42, RED, 0, 15, 10, 10)],
    [b(B42, RED, 0, 19, 10, 9), b(B42, RED, 0, 21, 13, 9)],
    [b(SL2, RED, 1, 23, 16, 9), b(HORN, ORANGE, 1, 23, 19, 9)],
    [b(B22, RED, 0, 12, 10, 9), b(B22, RED, 0, 11, 13, 9), b(B22, RED, 0, 11, 16, 9)],
    [b(P42, ORANGE, 0, 9, 19, 9), b(P22, DARK, 0, 11, 20, 9), b(B42, RED, 0, 8, 21, 9)],
    [b(SL2, RED, 3, 8, 24, 9), b(CUBE, LIME, 0, 10, 24, 10), b(CUBE, LIME, 0, 10, 24, 9), b(B21, RED, 1, 11, 24, 9)],
    [b(HORN, ORANGE, 1, 11, 27, 9), b(HORN, ORANGE, 1, 11, 27, 10)],
    [b(SL2, ORANGE, 1, 15, 13, 9), b(SL2, ORANGE, 1, 17, 13, 9)],
    [b(HINGE, DARK, 0, 15, 13, 11), b(HINGE, DARK, 2, 15, 13, 8)],
  ], flaps: [
    { hinge: 0, angle: 610, bricks: [b(P44, ORANGE, 0, -1, 1, 0), b(P44, RED, 0, -1, 2, 3), b(P42, ORANGE, 0, -1, 3, 5), b(HORN, RED, 0, 2, 4, 6)] },
    { hinge: 1, angle: 610, bricks: [b(P44, ORANGE, 0, -1, 1, 0), b(P44, RED, 0, -1, 2, 3), b(P42, ORANGE, 0, -1, 3, 5), b(HORN, RED, 0, -1, 4, 6)] },
  ] },
};

/** A castle to knock down: two towers, a wall with a gate, and a heart on the keep. */
function castle() {
  const out = [];
  const put = (...v) => out.push(v);
  // Towers of two by two, four courses of alternating bricks, and battlements.
  for (const x of [5, 23]) {
    for (let i = 0; i < 7; i++) {
      const y = i * 3, c = i % 3 === 2 ? DARK : RED;
      if (i % 2) { put(B42, c, 0, x, y, 8); put(B42, c, 0, x, y, 10); } else { put(B42, c, 1, x, y, 8); put(B42, c, 1, x + 2, y, 8); }
    }
    put(P44, SAND, 0, x, 21, 8);
    for (const [dx, dz] of [[0, 0], [3, 0], [0, 3], [3, 3]]) put(CUBE, SAND, 0, x + dx, 22, 8 + dz);
    put(R2, WHITE, 0, x + 1, 22, 9);
    put(CONE, BLUE, 0, x + 1, 25, 9);
  }
  // The wall between, with the gate in the middle.
  put(ARCH, SAND, 0, 14, 0, 9); put(ARCH, SAND, 0, 14, 0, 10);
  put(B42, YELLOW, 0, 10, 0, 9); put(B42, YELLOW, 0, 18, 0, 9);
  put(CUBE, ORANGE, 0, 9, 0, 9); put(CUBE, ORANGE, 0, 9, 0, 10); put(CUBE, ORANGE, 0, 22, 0, 9); put(CUBE, ORANGE, 0, 22, 0, 10);
  put(B32, ORANGE, 0, 9, 3, 9); put(B22, YELLOW, 0, 12, 3, 9); put(B22, YELLOW, 0, 18, 3, 9); put(B32, ORANGE, 0, 20, 3, 9);
  put(B42, YELLOW, 0, 9, 6, 9); put(B42, ORANGE, 0, 13, 6, 9); put(B32, YELLOW, 0, 17, 6, 9); put(B32, ORANGE, 0, 20, 6, 9);
  put(B32, ORANGE, 0, 9, 9, 9); put(B42, YELLOW, 0, 12, 9, 9); put(B42, ORANGE, 0, 16, 9, 9); put(B32, YELLOW, 0, 20, 9, 9);
  for (const x of [9, 12, 19, 22]) { put(CUBE, SAND, 0, x, 12, 10); put(CUBE, SAND, 0, x, 12, 9); }
  // The heart over the gate.
  put(B22, WHITE, 0, 15, 12, 9);
  put(LEAN, RED, 1, 16, 15, 9); put(LEAN, RED, 3, 14, 15, 9);
  put(LEAN, RED, 1, 17, 18, 9); put(B22, RED, 0, 15, 18, 9); put(LEAN, RED, 3, 13, 18, 9);
  put(B32, RED, 0, 13, 21, 9); put(B32, RED, 0, 16, 21, 9);
  put(SL1, RED, 3, 13, 24, 9); put(SL1, RED, 3, 13, 24, 10); put(SL1, RED, 1, 17, 24, 9); put(SL1, RED, 1, 17, 24, 10);
  // A few trees and flowers in front, and a duck pond.
  for (const [x, z] of [[2, 14], [11, 15], [28, 14], [20, 3], [11, 3]]) { put(R1, BROWN, 0, x, 0, z); put(R1, BROWN, 0, x, 3, z); put(P22, GREEN, 0, x, 6, z - 1); put(DOME, x % 2 ? GREEN : LIME, 0, x, 7, z - 1); }
  put(P44, SKY, 0, 21, 0, 14); put(P42, SKY, 0, 25, 0, 15); put(TILE, SAND, 1, 15, 0, 12); put(TILE, SAND, 1, 16, 0, 12); put(TILE, SAND, 1, 15, 0, 14); put(TILE, SAND, 1, 16, 0, 14); put(TILE, SAND, 1, 15, 0, 16); put(TILE, SAND, 1, 16, 0, 16);
  for (const [x, z, c] of [[7, 16, PINK], [9, 14, YELLOW], [5, 14, WHITE], [18, 16, PINK], [30, 17, YELLOW], [13, 17, WHITE]]) { put(DOT, GREEN, 0, x, 0, z); put(DOT, c, 0, x, 1, z); }
  return out;
}

/**
 * Forts to bring down with as few balls as one can. `raiders` are the studs they stand on, `balls` how many there
 * are, and `stars` the most shots for three stars and for two.
 */
const course = (kind, colour, turn, spots, y) => spots.map(([x, z]) => b(kind, colour, turn, x, y, z));
const column = (x, z, high, colours = [SAND, GREY], from = 0) => Array.from({ length: high }, (_, i) => b(B22, colours[i % colours.length], 0, x, from + i * 3, z));
const FORTS = [
  { name: 'Gate', balls: 4, stars: [1, 2], raiders: [[16, 9]], bricks: [
    ...column(13, 9, 4, [GREY, WHITE]), ...column(17, 9, 4, [GREY, WHITE]), b(P42, BROWN, 0, 14, 12, 9), b(B42, RED, 0, 14, 13, 9),
  ] },
  { name: 'Twins', balls: 5, stars: [2, 3], raiders: [[8, 9], [23, 9]], bricks: [
    ...column(8, 9, 6, [ORANGE, YELLOW]), ...column(23, 9, 6, [YELLOW, ORANGE]), b(P44, SAND, 0, 7, 18, 8), b(P44, SAND, 0, 22, 18, 8),
  ] },
  { name: 'Bridge', balls: 5, stars: [2, 3], raiders: [[12, 9], [16, 9], [20, 9]], bricks: [
    ...[7, 15, 23].flatMap((x) => column(x, 9, 5, [TEAL, WHITE])),
    b(P44, BROWN, 0, 6, 15, 8), b(P44, BROWN, 0, 10, 15, 8), b(P44, BROWN, 0, 14, 15, 8), b(P44, BROWN, 0, 18, 15, 8), b(P44, BROWN, 0, 22, 15, 8),
    ...[8, 12, 16, 20].map((x) => b(P42, SAND, 0, x, 16, 9)),
  ] },
  { name: 'Needle', balls: 5, stars: [1, 3], raiders: [[16, 9], [16, 5]], bricks: [
    b(P44, BLACK, 0, 14, 0, 8), ...column(15, 9, 11, [VIOLET, BLACK], 1), b(P44, BLACK, 0, 14, 34, 8),
    b(B42, GREY, 0, 14, 0, 4), b(B42, GREY, 0, 14, 0, 6), b(P44, VIOLET, 0, 14, 3, 4),
  ] },
  { name: 'Wall', balls: 6, stars: [3, 4], raiders: [[11, 10], [16, 10], [21, 10], [16, 5]], bricks: [
    ...Array.from({ length: 6 }, (_, i) => (i % 2 ? [[8, B22], [10, B42], [14, B42], [18, B42], [22, B22]] : [[8, B42], [12, B42], [16, B42], [20, B42]]).map(([x, k]) => b(k, i % 3 ? GREY : BLUE, 0, x, i * 3, 9))).flat(),
    ...course(CUBE, WHITE, 0, [[8, 9], [8, 10], [23, 9], [23, 10], [13, 9], [13, 10], [18, 9], [18, 10]], 18),
    ...column(15, 5, 2, [BLUE, GREY]),
  ] },
  { name: 'Keep', balls: 8, stars: [4, 6], raiders: [[9, 7], [22, 7], [9, 13], [22, 13], [16, 10]], bricks: [
    ...[[9, 7], [21, 7], [9, 12], [21, 12]].flatMap(([x, z]) => [...column(x, z, 5, [DARK, RED]), b(P44, SAND, 0, x - 1, 15, z - 1)]),
    ...[7, 12].flatMap((z) => [b(B42, SAND, 0, 11, 0, z), b(B42, SAND, 0, 17, 0, z), b(B42, SAND, 0, 13, 3, z), b(B42, SAND, 0, 15, 6, z), b(B22, SAND, 0, 17, 3, z), b(B22, SAND, 0, 15, 0, z), b(B22, SAND, 0, 11, 3, z), b(B22, SAND, 0, 19, 3, z)]),
    ...column(15, 9, 8, [RED, DARK]), ...column(15, 10 + 1, 1, [RED]), b(P44, WHITE, 0, 14, 24, 8),
  ] },
];

/** What the king stands on when he is to be guarded. */
const MOUND = [b(B42, DARK, 0, 14, 0, 7), b(B42, DARK, 0, 14, 0, 9), b(B42, RED, 1, 14, 3, 7), b(B42, RED, 1, 16, 3, 7), b(P44, YELLOW, 0, 14, 6, 7)];

const brick = (v) => v.join(',');
let text = `/// Written by plans.mjs: what people can build step by step, and the castle of the first visit.
namespace brickyard

/// How many bricks go on in each step comes with each plan, in the order of its text.
pub struct Plan { pub name: str, pub text: str, pub steps: Vec<u32> }

pub const PLANS: u64 = ${Object.keys(PLANS).length}

pub fn plan(i: u64) -> Plan {
    match i {
`;
Object.values(PLANS).forEach(({ name, steps, flaps = [] }, i, all) => {
  // A flap says which brick of the whole text is its hinge.
  const hinges = steps.flat().flatMap((v, at) => (v[0] === HINGE ? [at] : []));
  const says = [`board ${steps.flat().map(brick).join(' ')}`, ...flaps.map((f) => `flap ${hinges[f.hinge]} ${f.angle} ${f.bricks.map(brick).join(' ')}`)].join('; ');
  const counts = [...steps.map((s) => s.length), ...flaps.flatMap((f) => f.bricks.map(() => 1))];
  text += `        ${i === all.length - 1 ? '_' : i} => Plan {\n            name: "${name}"\n            text: "${says}"\n            steps: [${counts.map((c, k) => (k ? c : `${c}u32`)).join(', ')}]\n        }\n`;
  console.log(name, counts.reduce((a, c) => a + c, 0), 'bricks in', counts.length, 'steps');
});
text += `    }\n}\n\npub const CASTLE: str = "board ${castle().map(brick).join(' ')}"\n`;
text += `
/// A fort with raiders on it, each on a stud. \`balls\` is how many shots there are, and the two in \`stars\` are the
/// most for three stars and for two.
pub struct Fort { pub name: str, pub text: str, pub raiders: Vec<(i32, i32)>, pub balls: u32, pub stars: (u32, u32) }

pub const FORTS: u64 = ${FORTS.length}

pub fn fort(i: u64) -> Fort {
    match i {
${FORTS.map(({ name, balls, stars, raiders, bricks }, i, all) => `        ${i === all.length - 1 ? '_' : i} => Fort { name: "${name}", text: "board ${bricks.map(brick).join(' ')}", raiders: [${raiders.map(([x, z]) => `(${x}, ${z})`).join(', ')}], balls: ${balls}, stars: (${stars.join(', ')}) }`).join('\n')}
    }
}

/// What the king stands on when he is to be guarded.
pub const MOUND: str = "board ${MOUND.map(brick).join(' ')}"
`;
console.log('castle', castle().length, 'forts', FORTS.map((f) => f.bricks.length).join(' '));
writeFileSync(new URL('./plans.blood', import.meta.url), text);
