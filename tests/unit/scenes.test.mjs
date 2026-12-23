import test from 'node:test';
import assert from 'node:assert/strict';
import { changePlan, compilePlan, beginnings } from '../../tools/live/scenes.mjs';
import { roomPicture } from '../../host/assets/room.js';

test('a starting plan is plain data and additions do not mutate it', () => {
  const initial = changePlan(null, { preset: 'factory', parts: { rail: { box: [1,1,1] } } });
  const next = changePlan(initial, { size: [8,6,15], storage: false, pool: { at: [0,0,-6], size: [3,0.1,4] },
    lamps: [{ at: [0,3,-4], color: 'purple' }], parts: { rail: null } });
  const [light, model] = compilePlan(next);
  assert.equal(light.storage, false);
  assert.equal(light.plan.lamps[0].light[2], 4);
  assert.equal(light.plan.size[0], 8);
  assert.equal(model.parts.rail, undefined);
  assert.ok(model.looks.water.ripples > 0);
  assert.equal(beginnings.factory.storage, true);
  assert.deepEqual(initial.parts.rail.box, [1,1,1]);
});

test('a concave plan places eyes inside with light, steps and real openings', () => {
  const design = { outline: [[-5,3],[-5,-8],[4,-8],[4,-4],[-1,-4],[-1,3]], center:[0,0,0],
    openings:[[0,2,1,2.5]], stairs:[{at:[-2,0,-6],size:[2,1,3]}], vault:1.8, size:[10,4,11],
    fog:{color:'#101831',far:25}, lamps:[], effects:[{kind:'rain',count:600},{kind:'sparks',count:600}] };
  const [light, model]=compilePlan(design);
  const [x,y,z]=light.plan.entry;
  assert.ok((x< -1 || z< -4) && y===0);
  assert.equal(light.plan.far,25);
  assert.ok(light.plan.fog[2]<0.15);
  assert.ok(light.plan.lamps.length>0);
  assert.ok(light.plan.fields.reduce((n,f)=>n+f.count,0)<=1024);
  assert.ok(Object.keys(model.parts).some(k=>k.startsWith('step ')));
  assert.ok(Object.keys(model.parts).filter(k=>k.startsWith('wall ')).length>design.outline.length);
});

test('the reflection picture includes the nearer object and preserves the detail sheet', () => {
  const a=roomPicture('bxr-room:5,4,8,0,0,-7,3,4,5,1');
  const b=roomPicture('bxr-room:5,4,8,0,0,-7,3,4,5,1~0,0,-4,1,1,0.5,1,0,0');
  assert.deepEqual(a.levels[0].slice(0,2048),b.levels[0].slice(0,2048));
  assert.ok(a.levels[0].some((n,i)=>b.levels[0][i]!==n));
  assert.throws(()=>roomPicture('bxr-room:1,1,1~2,5'));
});
