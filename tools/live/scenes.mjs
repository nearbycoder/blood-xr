// A plan turns into ordinary model parts. The light and moving effects stay with the world.
// All dimensions are metres. A polygon follows the floor clockwise when seen from above.
const round = x => Math.round(x * 10000) / 10000;
const count = (x, max) => Math.max(1, Math.min(max, Math.round(Number(x) || 1)));
const triples = (v, fallback) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v : fallback;
const hues = { white: [1, 1, 1], blue: [0.04, 0.22, 1], cyan: [0.035, 0.73, 1], red: [1, 0.018, 0.006], orange: [1, 0.215, 0.02], amber: [1, 0.39, 0.05], yellow: [1, 0.74, 0.08], green: [0.03, 1, 0.17], purple: [0.46, 0.08, 1], pink: [1, 0.04, 0.38] };
function rgb(c) {
  if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) return c.slice(1).match(/../g).map(x => (parseInt(x, 16) / 255) ** 2.2);
  return triples(c, Object.hasOwn(hues, c) ? hues[c] : hues.white);
}
function hex(c) { return '#' + c.map(x => Math.round(Math.min(1, Math.max(0, x)) ** (1 / 2.2) * 255).toString(16).padStart(2, '0')).join(''); }

export const beginnings = {
  factory: { size: [13.6, 6.8, 18], center: [0, 0, -4.5], elevation: -0.85, wall: 'dark steel', floor: 'black steel', wet: 1, plates: 1.25, ribs: 6, trim: 'yellow paint', cables: 7, storage: true, exposure: 0.7,
    lamps: [{ at: [-5.9, 2.4, -11], color: 'cyan', shape: 'strip', repeat: [5, 0, 0, 3.1], mirror: true }, { at: [-5.9, 0.45, -10], color: 'orange', repeat: [5, 0, 0, 3.1], mirror: true }, { at: [-2.8, 5.2, -10], color: 'white', power: 9, shaft: true, repeat: [3, 0, 0, 3.3], mirror: true }] },
  chapel: { size: [8.2, 7, 18], wall: 'grey stone', floor: 'slate', trim: 'sandstone', ribs: 7, vault: 3.2, plates: 0.84, wet: 0.33, window: true, pews: 6,
    lamps: [{ at: [0, 3.9, -13.2], color: '#799dff', power: 12, radius: 1.5, shaft: true, shape: 'hidden' }, { at: [-2.65, 1.25, -1.7], color: 'amber', power: 2, shape: 'candle', repeat: [6, 0, 0, -2.1], mirror: true }] },
};

export function changePlan(was, edit) {
  const { op, preset, replace, ...fields } = edit;
  if (preset && !Object.hasOwn(beginnings, preset)) throw new Error('Choose factory, chapel, or omit preset and describe the plan directly.');
  const before = preset ? beginnings[preset] : replace ? {} : was ?? {};
  const next = { ...before, ...fields };
  for (const k of ['parts', 'looks', 'rigs']) {
    if (fields[k]) next[k] = Object.fromEntries(Object.entries({ ...before[k], ...fields[k] }).filter(([,v]) => v != null));
  }
  return next;
}

export function compilePlan(design) {
  const { wall = 'dark concrete', floor = 'dark stone', trim = 'steel', roof = true, open = [], wet = 0.25, plates = 1.2, vault = 0 } = design;
  const size = triples(design.size, [12, 6, 18]).map(x => Math.min(120, Math.max(2, x)));
  size[1]=Math.max(size[1],3.2);
  const [w, h, d] = size;
  // Props and people stand at y=0 by default. Give raised and sunken rooms an explicit elevation.
  const anchor = triples(design.center, [0, 0, -d*0.28]);
  const center = [anchor[0], (design.elevation ?? 0)+h/2, anchor[2]];
  const [cx, cy, cz] = center, y = cy-h/2, near = cz+d/2, far = cz-d/2, r = Math.min(w/2, h-2.25, Number(vault) || 0);
  const polygon = design.outline ?? [[cx-w/2,near], [cx-w/2,far], [cx+w/2,far], [cx+w/2,near]];
  if (!Array.isArray(polygon) || polygon.length < 3 || polygon.length > 32 || polygon.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) throw new Error('outline takes 3 to 32 [x,z] points');
  // Find a place on the floor inside even a concave footprint, away from its walls.
  const inside = (x,z) => {
    let odd=false, gap=Infinity;
    for(let i=0;i<polygon.length;i++) {
      const [a,b]=polygon[i],[u,v]=polygon[(i+1)%polygon.length], dx=u-a,dz=v-b;
      if ((b>z)!==(v>z) && x<a+dx*(z-b)/dz) odd=!odd;
      const t=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz||1)));
      gap=Math.min(gap,Math.hypot(x-a-t*dx,z-b-t*dz));
    }
    return odd ? gap : -1;
  };
  const origin=triples(design.entry,[cx,y,Math.min(near-1.4,Math.max(0,cz+d*0.19))]);
  let entry=[origin[0],y,origin[2]], best=Infinity;
  if(inside(entry[0],entry[2])<0.76) {
    const xs=polygon.map(p=>p[0]),zs=polygon.map(p=>p[1]);
    for(let j=0;j<20;j++) for(let k=0;k<20;k++) {
      const x=Math.min(...xs)+(j+0.5)*(Math.max(...xs)-Math.min(...xs))/20;
      const z=Math.min(...zs)+(k+0.5)*(Math.max(...zs)-Math.min(...zs))/20;
      const gap=inside(x,z),score=Math.hypot(x-origin[0],z-origin[2])+Math.max(0,0.9-gap)*100;
      if(gap>0 && score<best){best=score;entry=[x,y,z];}
    }
  }
  const parts = {}, lamps = [], fields = [];
  const finish = (stuff, wear) => typeof stuff === 'object' ? stuff : { stuff, wear: { chips: 0.12, rust: 0.04, grime: 0.48, ...design.wear, ...wear } };
  const looks = { masonry: finish(wall, {}), pavement: finish(floor, { plates, wet }), frame: finish(trim, { chips: 0.53 }), inset: finish('black steel', {}), ...design.looks };
  let seq = 0;
  function add(name, part) { parts[name + ' ' + ++seq] = part; }
  function box(name, at, dims, look, edge = 0, turn = [0,0,0], more = {}) {
    if (dims.every(x => x > 0)) add(name, { box: dims, at, round: edge, turn, look, ...more });
  }
  function deck(name, top, look) {
    if (design.outline) add(name, { plate: polygon, view:'top', deep:0.16, at:[0,top-0.08,0], look });
    else {
      const nx = Math.min(20, Math.ceil(w/1.5)), nz = Math.ceil(d/1.5);
      for (let i=0;i<Math.min(nx,20);i++) box(name,[cx-w/2+(i+0.5)*w/nx,top-0.084,far+d/nz/2],[w/nx,0.168,d/nz],look,0,[0,0,0],{copies:[nz,0,0,d/nz]});
    }
  }
  deck('ground',y,'pavement');
  const rough = Math.max(0, Math.min(Number(design.relief)||0, Math.min(w,h)*0.23));
  const setback = Math.max(0, Math.min(Number(design.setbacks)||0, w*0.22));
  const random = i => { const x=Math.sin(78.233*i)*43758.55; return x-Math.floor(x); };
  if (roof && !r) deck('roof',y+h+0.16,'masonry');
  if (rough && roof) {
    for (let row=0;row<6;row++) {
      const position=[cx+(random(row+142)-0.5)*w*0.85,y+h-0.09,near-(row+0.6)*d/6];
      add('overhang',{ball:[w*0.79,rough*1.39,d/2.3],at:position,turn:[-9,15,12],look:'masonry',bumps:[rough*0.22,0.8]});
    }
  }
  if(design.windows) {
    looks.lit={stuff:'lamp',color:typeof design.windows==='string'?design.windows:'#ffb870',glow:1.65};
    looks.dim={stuff:'dark blue glass',color:'#13233a',glow:0.45};
  }
  for (let i=0;i<polygon.length;i++) {
    if (open.includes(i) || open.includes(['left','back','right','front'][i]) || (i===1 && design.window)) continue;
    const [x,z]=polygon[i], [x2,z2]=polygon[(i+1)%polygon.length];
    const length=Math.hypot(x2-x,z2-z), angle=-Math.atan2(z2-z,x2-x)*180/Math.PI;
    const high=design.heights?.[i] ?? (i%2===0 ? h-r : h);
    const panel=(a,b,lo,hi) => {
      const t=(a+b)/(2*length);
      box('wall',[x+(x2-x)*t,y+(lo+hi)/2,z+(z2-z)*t],[b-a,hi-lo,0.19],'masonry',0.015,[0,angle,0]);
    };
    const yaw=[0,angle,0], axis=[(x2-x)/length,(z2-z)/length];
    const point=(t,up,inset)=>[x+t*axis[0]-inset*axis[1],y+up,z+t*axis[1]+inset*axis[0]];
    const bays=count(length/(rough?3.5:4.2),9);
    const span=length/bays;
    if (rough || setback || design.windows) for (let j=0;j<bays;j++) {
      if ((design.openings??[]).some(c=>c[0]===i && Math.abs(c[1]-(j+0.5)*span)<(span+c[2])/2)) continue;
      const t=(j+0.5)*span, k=j+23*i;
      if (rough) {
        const depth=rough*(0.6+1.7*random(k+2));
        for(const up of [0.24,0.78]) add('relief',{ball:[span*1.68,high*(0.76+random(k)*0.46),depth*1.9],at:point(t,high*up,0),turn:[random(k+3)*27-12,angle,random(k+2)*31-15],bumps:[rough*0.19,0.7],look:'masonry'});
      }
      if (!setback && !design.windows) continue;
      const extent=0.1+setback*random(k+12), top=high*(0.7+0.7*random(k+3)), offset=extent+0.07;
      box('bay',point(t,top/2,extent/2),[span-0.04,top,extent],'masonry',0.023,yaw);
      box('coping',point(t,top-0.065,extent),[span,0.23,0.27],'frame',0.02,yaw);
      if (!design.windows) continue;
      const floors=count((top-1.75)/2.6,5);
      for(let a=0;a<floors;a++) {
        const sill=2.64+a*2.58;
        if(sill+1.37>top) continue;
        const shade=random(k*7+a)<0.44?'lit':'dim';
        box('surround',point(t,sill+0.6,offset),[span*0.81,1.37,0.19],'inset',0.021,yaw);
        box('pane',point(t,sill+0.6,offset+0.1),[span*0.72,1.17,0.055],shade,0,yaw);
        box('mullion',point(t,sill+0.6,offset+0.17),[0.069,1.21,0.054],'frame',0,yaw);
        box('sill',point(t,sill-0.02,offset+0.15),[span*0.85,0.13,0.29],'frame',0.02,yaw);
      }
    }
    let cursor=0;
    for (const cut of (design.openings??[]).filter(a=>a[0]===i).sort((a,b)=>a[1]-b[1])) {
      const [,middle,width,height,sill=0]=cut;
      const a=Math.max(cursor,middle-width/2), b=Math.min(length,middle+width/2);
      panel(cursor,a,0,high); panel(a,b,0,sill); panel(a,b,sill+height,high); cursor=b;
    }
    panel(cursor,length,0,high);
  }
  if (design.window) {
    looks.pane={stuff:'blue glass',color:'#6f9bd5',glow:1.22};
    const z=far+0.08;
    box('window',[cx,y+h*0.5,z],[w,h,0.11],'pane');
    for (const side of [-1,1]) box('reveal',[cx+side*w*0.394,y+h/2,z+0.12],[w*0.22,h,0.28],'masonry',0.025);
    for (const base of [0.06,0.94]) box('spandrel',[cx,y+h*base,z+0.14],[w,0.17*h,0.3],'masonry');
    box('lead',[cx-0.29*w,y+h/2,z+0.19],[0.04,h,0.07],'inset',0,[0,0,0],{copies:[23,0.58*w/22,0,0]});
    box('bars',[cx,y+h*0.12,z+0.2],[w*0.6,0.034,0.08],'inset',0,[0,0,0],{copies:[16,0,h*0.05,0]});
    for (let j=-1;j<=1;j++) for (let i=0;i<=6;i++) {
      const a=i*Math.PI/3;
      add('rose',{ring:[w*(i===6?0.09:0.025),i===6?0.074:0.025],axis:'z',at:[cx+j*w*0.19+(i===6?0:0.051*w*Math.sin(a)),y+h*0.69+(i===6?0:0.051*w*Math.cos(a)),z+0.25],look:'inset'});
    }
  }
  const ribs=count(design.ribs??(r?5:1),15), pitch=d/ribs;
  if (design.ribs || r) {
    for (const side of [-1,1]) {
      const at=cx+side*(w/2-0.32);
      const line={copies:[ribs,0,0,pitch]};
      box('pilaster',[at,y+(h-r)/2,far+0.32],[0.45,h-r,0.48],'frame',0.044,[0,0,0],line);
      for(const k of [0.17,0.36,h-r-0.34]) box('band',[at,y+k,far+0.32],[0.57,0.139,0.65],'inset',0.018,[0,0,0],line);
    }
    if (!r) box('lintel',[cx,y+h-0.23,far+0.32],[w,0.32,0.38],'frame',0.025,[0,0,0],{copies:[ribs,0,0,pitch]});
  }
  if (r) {
    const arch = (rad,thickness,z)=>Array.from({length:25},(_,i)=>[cx+(w/2-thickness)*Math.cos(i*Math.PI/24),y+h-r+rad*Math.sin(i*Math.PI/24),z,thickness]);
    add('vault ribs',{tube:arch(r-0.25,0.23,far+0.32),look:'frame',copies:[ribs,0,0,pitch]});
    if (roof) for(let i=0;i<22;i++) {
      const a=Math.PI*(i+0.5)/22;
      box('vault',[cx+w/2*Math.cos(a),y+h-r+r*Math.sin(a),cz],[Math.hypot(w/2*Math.sin(a),r*Math.cos(a))*0.15,0.2,d],'masonry',0.01,[0,0,Math.atan2(r*Math.cos(a),-w/2*Math.sin(a))*180/Math.PI]);
    }
  }
  for(const side of [-1,1]) {
    if(design.cables) for(let j=0;j<count(design.cables,9);j++) add('cable',{tube:Array.from({length:27},(_,i)=>[cx+side*(w*0.29+0.093*j),y+h-0.44-(0.41+j*0.09)*Math.abs(Math.sin(i*Math.PI*3/26)),near-d*i/26,0.034]),look:'inset'});
    if(design.pews) {
      for (const [a,b,c] of [[0.42,0.12,0.52],[0.76,0.61,0.087]]) box('bench',[cx+side*w*0.255,y+a,-2.1+(c<0.1?0.21:0)],[w*0.255,b,c],'dark oak',0.025,[0,0,0],{copies:[count(design.pews,12),0,0,-1.37]});
      for(const dx of [-0.1,0.1]) box('foot',[cx+side*w*(0.255+dx),y+0.23,-2.1],[0.09,0.46,0.53],'oak',0.013,[0,0,0],{copies:[count(design.pews,12),0,0,-1.37]});
    }
  }
  if (design.water || design.pool) {
    const pool=design.pool??{};
    looks.water={stuff:'metal',color:pool.color??'#123242',ripples:pool.ripples??0.055};
    box('water',pool.at??[cx,y+(Number(design.water)||0.07),cz],pool.size??[w,0.04,d],'water');
  }
  for(const a of design.levels??[]) box('landing',a.at,a.size,a.look??'pavement',0.014);
  for(const a of design.stairs??[]) {
    const [x,b,z]=a.at, [width,height,length]=a.size,n=count(a.steps??height*6,40);
    box('step',[x,b+height/n/2,z],[width,height/n,length/n],a.look??'frame',0.009,[0,0,0],{copies:[n,0,height/n,-length/n]});
  }
  const lights=design.lamps??[{at:[cx,y+h-0.5,cz],power:8,radius:0.72,shaft:true}];
  for(const [idx,a] of lights.entries()) {
    const c=rgb(a.color??a.light),power=a.power??(a.light?1:4),radius=a.radius??0.3;
    const [n,dx,dy,dz]=a.repeat??[1,0,0,0], look='bulb'+idx;
    looks[look]={stuff:'lamp',color:hex(c),glow:Math.min(18,power*2)};
    for(let j=0;j<count(n,32);j++) for(const side of a.mirror?[-1,1]:[1]) {
      const [u,v,b]=a.at??center, at=[cx+side*(u+j*dx-cx),v+j*dy,b+j*dz], [x,ay,z]=at;
      const light=c.map(t=>t*power);
      lamps.push({at,light,radius,reach:a.reach??6});
      if(a.shape==='candle') {
        add('stand',{rod:[0.035,ay-y],at:[x,(y+ay)/2,z],look:'brass'});
        add('plate',{rod:[0.22,0.07],at:[x,ay-0.25,z],look:'brass'});
        for(let i=0;i<5;i++) {
          const px=x+0.12*Math.sin(i*2.4),pz=z+0.12*Math.cos(i*2.4),height=0.12+i*0.034;
          add('wax',{rod:[0.034,height],at:[px,ay-0.23+height/2,pz],look:'ivory'});
          add('flame',{ball:[0.033,0.098,0.033],at:[px,ay-0.19+height,pz],look});
        }
      } else if (a.shape==='ball') add('bulb',{ball:radius,at,look});
      else if(a.shape!=='hidden') {
        const dims=a.size??(a.shape==='strip'?[0.085,0.079,1.79]:[radius*1.54,radius*0.54,radius*0.95]);
        box('fitting',[x,ay+0.048,z],dims.map(t=>t+0.066),'inset',0.027,a.turn);
        box('light',at,dims,look,0.015,a.turn);
      }
      if (a.glow!==false) fields.push({kind:'glow',at,size:a.glow||radius*2.7,color:c.map(t=>t*0.53)});
      if (a.shaft) fields.push({kind:'shaft',at,size:[radius*2.6,ay-y,radius*6],turn:a.beamTurn??[0,0,170],color:c});
    }
  }
  // Diffuse fill keeps a single low lamp from leaving the rest of the room black.
  if (lamps.length<62) {
    const k=lamps.length<4?1:0.38;
    for(const side of [-1,1]) lamps.push({at:[entry[0]+w*side*0.24,y+Math.min(h*0.8,3.8),entry[2]-2.2],light:[1.4*k,2.1*k,3.1*k],radius:1.1,reach:8});
  }
  if(design.rain) fields.push({kind:'rain',at:center,size,count:390,speed:1.45,color:[0.42,0.68,0.9]});
  for(const a of design.effects??[]) {
    const spec={rain:[320,1.2],spray:[68,1.4],sparks:[42,1.35],fire:[36,1.7],smoke:[17,0.53]}[a.kind]??[1,1];
    fields.push({count:spec[0],speed:spec[1],...a,color:rgb(a.color)});
  }
  for(const a of design.labels??[]) fields.push({kind:'label',...a,color:rgb(a.color),size:a.size??0.24});
  Object.assign(parts,design.parts);
  // Divide the particle pool between all the emitters. Leave solid fittings and words intact.
  const moving=fields.filter(f=>['rain','spray','fire','smoke','sparks'].includes(f.kind));
  const budget=1000-fields.filter(f=>!moving.includes(f)).reduce((sum,f)=>sum+(f.text?.length??1),0);
  const total=moving.reduce((sum,f)=>sum+count(f.count,600),0);
  if (total>budget) for (const f of moving) f.count=Math.max(1,Math.floor(count(f.count,600)*budget/total));
  for (const field of fields) if (Number.isFinite(field.turn)) field.turn=[0,field.turn,0];
  const plan=JSON.parse(JSON.stringify({design,center,size,entry,waterline:design.water?y+Number(design.water)+0.02:-500,lamps,fields,fog:rgb(design.fog?.color??design.fog??[0.009,0.017,0.032]),far:design.far??design.fog?.far??d*1.45,exposure:design.exposure??0.8},(_,v)=>typeof v==='number'?round(v):v));
  const shell={op:'model',name:'architecture',replace:true,position:[0,0,0],detail:design.detail??0.56,parts,looks};
  return [{op:'workshop' ,room:'plan',plan,car:!!design.car,arms:!!design.arms,mill:!!design.mill,wet,storage:!!design.storage},JSON.parse(JSON.stringify(shell,(_,v)=>typeof v==='number'?round(v):v))];
}
