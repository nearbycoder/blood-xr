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

test('a night plan stays dark after a haze edit and keeps the light on the model', () => {
  const design = changePlan(null,{night:true,focus:[-2,0,-7],lamps:[]});
  const [room] = compilePlan(changePlan(design,{fog:{color:'#ffeedd',far:32},exposure:6}));
  const { lamps, fog, exposure, far } = room.plan;
  assert.equal(far,32);
  assert.ok(fog[0] <= 0.057 && fog[0] > fog[2]);
  assert.equal(exposure,1);
  assert.deepEqual(lamps[0].at,[-3.6,3.15,-5.25]);
  const [day] = compilePlan(changePlan(design,{dark:false,fog:'white',key:false}));
  assert.deepEqual(day.plan.fog,[1,1,1]);
  assert.equal(day.plan.lamps.length,2);
  const [unknown] = compilePlan({fog:{far:18}});
  assert.deepEqual(unknown.plan.fog,[0.009,0.017,0.032]);
});

test('windows have depth, and panel runs stop at openings', () => {
  const [,shell] = compilePlan({size:[9,6,14],windows:true,panels:1.7,openings:[[1,4.5,2,2.1]]});
  const parts = name => Object.entries(shell.parts).filter(([n])=>n.startsWith(name+' ')).map(([,p])=>p);
  assert.ok(parts('jamb').length >= 2);
  assert.ok(parts('pane').length > 0);
  assert.ok(parts('pane')[0].at[0] > parts('interior')[0].at[0]+0.24);
  assert.ok(parts('panel').some(p=>p.copies[0]>1));
  for (const p of parts('panel')) {
    if (p.turn[1]!==0 || p.at[1]-p.box[1]/2>=2.1) continue;
    for(let i=0;i<p.copies[0];i++) assert.ok(Math.abs(p.at[0]+p.copies[1]*i)-p.box[0]/2>=1);
  }
});

test('a relief wall defaults to an unbroken floor and lights without a fitting', () => {
  const [,shell] = compilePlan({relief:0.65,lamps:[{at:[0,2,-3],color:'amber'}]});
  assert.equal(shell.looks.pavement.wear.plates,0);
  assert.ok(Object.keys(shell.parts).some(n=>n.startsWith('relief ')));
  assert.ok(!Object.keys(shell.parts).some(n=>n.startsWith('fitting ')));
});
