// Draws the comic scenes as SVG. Decorative: findings and fixes stay in HTML.
const NS='http://www.w3.org/2000/svg';
const INK='#141414', BLUE=['#22b7c9','#56cbd9','#8fdcea'], PINK=['#ff5fa8','#ff86bf','#ffb5d8'];
export function svg(tag,attrs={},...children) {
  const node=document.createElementNS(NS,tag);
  for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  node.append(...children);
  return node;
}
const unit=v=>{const d=Math.hypot(...v);return v.map(c=>c/d);};
const mid=(a,b)=>unit(a.map((c,i)=>(c+b[i])/2));
const center=face=>[0,1,2].map(i=>face.reduce((sum,v)=>sum+v[i],0)/3);

/** Front faces of a once-subdivided icosahedron, turned slightly for depth. */
export function frontFaces() {
  const t=(1+Math.sqrt(5))/2;
  const V=[[-1,t,0],[1,t,0],[-1,-t,0],[1,-t,0],[0,-1,t],[0,1,t],[0,-1,-t],[0,1,-t],[t,0,-1],[t,0,1],[-t,0,-1],[-t,0,1]].map(unit);
  const F=[[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],[5,11,4],[11,10,2],[10,7,6],[7,1,8],
    [3,9,4],[3,4,2],[3,2,6],[3,6,8],[3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]];
  const turn=([x,y,z])=>{
    const a=.42,b=-.3,u=x*Math.cos(a)+z*Math.sin(a),w=-x*Math.sin(a)+z*Math.cos(a);
    return [u,y*Math.cos(b)-w*Math.sin(b),y*Math.sin(b)+w*Math.cos(b)];
  };
  return F.flatMap(face=>{
    const [a,b,c]=face.map(i=>V[i]),ab=mid(a,b),bc=mid(b,c),ac=mid(a,c);
    return [[a,ab,ac],[b,ab,bc],[c,ac,bc],[ab,bc,ac]];
  }).map(face=>face.map(turn)).filter(face=>center(face)[2]>.06);
}
const FACES=frontFaces();
const spots=[[-.5,-.52],[.5,-.55],[-.72,.1],[.72,.08],[-.4,.66],[.42,.66]];
const nearest=(faces,[x,y])=>faces.reduce((best,face)=>{
  const c=center(face),d=Math.hypot(c[0]-x,c[1]-y);
  return !best||d<best.d?{face,d}:best;
},null).face;

/** Faces for n holes. The first six keep their designed places. */
export function holeFaces(n) {
  const chosen=[];
  for(const spot of spots.slice(0,n)) chosen.push(nearest(FACES.filter(f=>!chosen.includes(f)),spot));
  const rest=FACES.filter(f=>!chosen.includes(f)).map(face=>{const c=center(face);return {face,d:Math.hypot(c[0],c[1])};})
    .filter(x=>x.d>.46).sort((a,b)=>a.d-b.d);
  while(chosen.length<n && rest.length) chosen.push(rest.shift().face);
  return chosen;
}
export function drawEye(x,y,scale) {
  return svg('g',{class:'eye',transform:`translate(${x} ${y}) scale(${scale})`},
    svg('path',{d:'M-30 0Q0 -28 30 0Q0 28 -30 0Z',fill:'#fff',stroke:INK,'stroke-width':5}),
    svg('g',{class:'pupil'},svg('circle',{r:10,fill:'#e4242b'}),svg('circle',{r:4,fill:INK})));
}
function drawKey(x,y,scale,happy) {
  return svg('g',{transform:`translate(${x} ${y}) scale(${scale})`,stroke:INK,'stroke-width':5,'stroke-linecap':'round','stroke-linejoin':'round'},
    svg('path',{d:'M30 -9H112V28H96V11H80V22H64V9H30Z',fill:'#ffd21f'}),svg('circle',{r:38,fill:'#ffd21f'}),
    svg('circle',{cx:-12,cy:-8,r:3.5,fill:INK}),svg('circle',{cx:12,cy:-8,r:3.5,fill:INK}),
    svg('path',{d:happy?'M-12 8Q0 20 12 8':'M-11 15Q0 3 11 15',fill:'none'}));
}
const CELL='M51 0C51 11 47 22 42 31C36 40 27 50 17 54C6 58-9 60-19 56C-29 52-38 42-45 32C-51 23-56 10-56 0C-56-10-51-20-44-30C-37-40-27-54-17-58C-7-62 6-57 16-53C27-50 41-44 47-35C52-26 52-11 51 0Z';
function drawAgent(x,y,scale,happy=false) {
  return svg('g',{transform:`translate(${x} ${y}) scale(${scale})`,stroke:INK,'stroke-width':5,'stroke-linecap':'round'},
    svg('path',{d:CELL,fill:'#22b7c9'}),svg('circle',{cx:-16,cy:-6,r:3.5,fill:INK}),svg('circle',{cx:16,cy:-6,r:3.5,fill:INK}),
    svg('path',{d:happy?'M-13 12Q0 24 13 12':'M-13 16H13',fill:'none'}));
}
function bandage(x,y,turn,scale) {
  return svg('g',{transform:`translate(${x} ${y}) rotate(${turn}) scale(${scale})`,stroke:INK,'stroke-width':4,'stroke-linecap':'round'},
    svg('rect',{x:-38,y:-13,width:76,height:26,rx:13,fill:'#fff'}),svg('rect',{x:-13,y:-13,width:26,height:26,fill:'#ffb3a8'}),
    svg('path',{d:'M-5 -4h.1M5 -4h.1M-5 5h.1M5 5h.1'}));
}
/** Returns the drawing and the centre and size of each hole. */
function drawGlobe(cx,cy,r,colors,holes=[],{stroke=7,patched=()=>false,lines=false}={}) {
  const group=svg('g',{stroke:INK,'stroke-linejoin':'round'});
  group.append(svg('circle',{cx,cy,r,fill:lines?'none':colors[0],'stroke-width':stroke+4}));
  const points=face=>face.map(([x,y])=>`${(cx+x*r).toFixed(1)},${(cy+y*r).toFixed(1)}`).join(' ');
  for(const face of FACES) {
    const [x,y]=center(face),shade=colors[Math.floor(Math.max(0,Math.min(2,1-x*.9-y*1.2)))];
    const hole=holes.indexOf(face);
    group.append(svg('polygon',{points:points(face),fill:lines?'none':hole<0||patched(hole)?shade:INK,'stroke-width':stroke}));
  }
  return {group,spots:holes.map(face=>{
    const [x,y]=center(face);
    return {x:cx+x*r,y:cy+y*r,scale:Math.max(.55,1.05-Math.max(0,Math.hypot(x,y)-.6))};
  })};
}

export function drawOrbit(target) {
  const ring=(sweep,color,width)=>svg('path',{d:`M92 330A508 150 -8 0 ${sweep} 1108 250`,fill:'none',stroke:color,'stroke-width':width});
  const globe=drawGlobe(600,290,262,PINK,holeFaces(6),{stroke:6});
  const label=(x,y,name,job)=>svg('text',{x,y,class:'orbit-label','text-anchor':'middle'},
    svg('tspan',{x,class:'name'},name),svg('tspan',{x,dy:24},job));
  const stars=Array.from({length:60},(_,i)=>svg('circle',{cx:(i*397)%1200,cy:(i*211)%580,r:2+i%3,fill:'#fff'}));
  target.replaceChildren(...stars,ring(1,INK,16),ring(1,'#ffd21f',7),globe.group,
    ...globe.spots.map(s=>drawEye(s.x,s.y,s.scale*.78)),
    svg('circle',{cx:600,cy:290,r:98,fill:'#fff',stroke:INK,'stroke-width':7}),drawKey(572,292,.82,false),
    ring(0,INK,16),ring(0,'#ffd21f',7),drawAgent(110,336,1),drawAgent(1096,244,1),drawAgent(730,434,.9),
    label(108,234,'Coordinator','splits the work'),label(1096,334,'Evidence','finds the holes'),label(862,494,'Guidance','picks the patch'));
}
export function drawPatchGlobe(target,count,isPatched,speech) {
  const globe=drawGlobe(360,360,340,BLUE,holeFaces(count),{patched:isPatched});
  const closed=Array.from({length:count},(_,i)=>isPatched(i));
  const done=closed.every(Boolean);
  target.replaceChildren(globe.group,...globe.spots.map((s,i)=>closed[i]
    ?bandage(s.x,s.y,[-24,28,70,-66,30,-28][i%6],s.scale):drawEye(s.x,s.y,s.scale)),
    svg('circle',{cx:360,cy:360,r:134,fill:'#fff',stroke:INK,'stroke-width':8}),drawKey(326,388,1.02,done),
    svg('text',{x:360,y:288,'text-anchor':'middle',class:'speech'},...speech.map((line,i)=>svg('tspan',{x:360,dy:i?27:0},line))));
  return globe.spots;
}
export function drawCloseUp(target) {
  const globe=drawGlobe(180,470,1050,BLUE,[nearest(FACES,[.2,-.02])],{stroke:15});
  const [spot]=globe.spots;
  target.replaceChildren(globe.group,drawEye(spot.x-8,spot.y-6,4.9));
}
export function drawRoad(target) {
  const bush=(x,scale)=>svg('g',{transform:`translate(${x} 330) scale(${scale})`},
    svg('path',{d:'M-110 0C-130 -60 -70 -90 -50 -70C-40 -130 40 -130 50 -72C90 -92 130 -50 110 0Z',fill:'#2f9e58',stroke:INK,'stroke-width':7}),
    drawEye(-34,-38,.72),drawEye(40,-38,.72));
  const server=svg('g',{stroke:INK,'stroke-width':8},svg('rect',{x:1000,y:16,width:190,height:310,rx:8,fill:'#fff'}),
    svg('path',{d:'M1000 119H1190M1000 222H1190M1070 68H1156M1070 171H1156M1070 274H1156','stroke-linecap':'round'}),
    ...[68,171,274].map(cy=>svg('circle',{cx:1034,cy,r:11,fill:'#2f9e58','stroke-width':4})));
  target.replaceChildren(bush(250,1.1),bush(880,.92),server,
    svg('rect',{x:-600,y:328,width:2480,height:130,fill:'#ffd21f',stroke:INK,'stroke-width':8}),
    svg('path',{d:'M-600 386H1880',stroke:INK,'stroke-width':8,'stroke-dasharray':'46 30'}),
    svg('circle',{cx:580,cy:164,r:158,fill:'#ffe3d6'}),
    svg('path',{d:'M548 214L530 274H508M574 214L604 270H626',fill:'none',stroke:INK,'stroke-width':9,'stroke-linecap':'round','stroke-linejoin':'round'}),
    drawKey(546,170,1.1,true),drawGlobe(580,164,158,BLUE,[],{stroke:3,lines:true}).group,
    svg('path',{d:'M372 100H414M346 160H404M372 220H414',stroke:'#fff','stroke-width':10,'stroke-linecap':'round'}));
}
/** Pupils follow the pointer inside a scene. */
export function followPointer(area) {
  if(matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  area.addEventListener('pointermove',event=>{
    for(const eye of area.querySelectorAll('.eye')) {
      const box=eye.getBoundingClientRect();
      if(!box.width) continue;
      const x=event.clientX-box.left-box.width/2,y=event.clientY-box.top-box.height/2,d=Math.hypot(x,y)||1;
      const pull=Math.min(1,d/120);
      eye.querySelector('.pupil').setAttribute('transform',`translate(${(x/d*10*pull).toFixed(1)} ${(y/d*4*pull).toFixed(1)})`);
    }
  });
}
