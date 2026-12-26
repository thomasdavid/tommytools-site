// Coordinates are square display pixels, after rotation. All t values are file
// timestamps in seconds. "factor" converts a slowed file back to capture time.
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);
const mid = (a,b) => ({x:(a.x+b.x)/2, y:(a.y+b.y)/2});
const good = (p, min=.45) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.v ?? 1) >= min;
export function quantile(values, q=.5) {
  const x = values.filter(Number.isFinite).sort((a,b)=>a-b);
  if (!x.length) return null;
  const i = (x.length-1)*q;
  return x[Math.floor(i)] + (x[Math.ceil(i)]-x[Math.floor(i)])*(i%1);
}
const mean = a => a.length ? a.reduce((x,y)=>x+y,0)/a.length : null;

function body(f) {
  const p = f.points;
  if (!p || ![11,12,23,24].every(i=>good(p[i]))) return null;
  const hip = mid(p[23],p[24]), shoulder = mid(p[11],p[12]);
  if (f.width && (hip.x<.012*f.width || hip.x>.988*f.width)) return null;
  const legs = [0,1].filter(s=>good(p[25+s],.38)&&good(p[27+s],.36))
    .map(s=>distance(p[23+s],p[25+s])+distance(p[25+s],p[27+s]));
  const ear = mid(p[7],p[8]);
  const torso = distance(hip,shoulder);
  // Approximate missing crown-to-ear and ankle-to-ground portions. A fixed
  // anthropometric assumption, never a measured standing height.
  const projected = legs.length && (good(p[7],.35)||good(p[8],.35))
    ? (distance(ear,shoulder)+torso+mean(legs))/.89 : null;
  const stature = projected>torso*2.35 && projected<torso*4.45 ? projected : null;
  return {...f, hip, shoulder, stature};
}

export function inspect(frames, referencePx=null) {
  const samples = frames.map(body).filter(Boolean);
  const lengths = samples.map(f=>f.stature).filter(Number.isFinite);
  const estimate = lengths.length>=6 ? quantile(lengths) : null;
  const px = referencePx || estimate;
  const spread = estimate ? (quantile(lengths,.9)-quantile(lengths,.1))/estimate : null;
  const cut = Math.max(1, Math.round(samples.length*.12));
  const displacement = samples.length ? quantile(samples.slice(-cut).map(f=>f.hip.x))-
    quantile(samples.slice(0,cut).map(f=>f.hip.x)) : 0;
  let travel=0;
  for (let i=cut; i<samples.length; i+=cut) {
    travel+=Math.abs(samples[i].hip.x-samples[i-cut].hip.x);
  }
  return {samples, px, estimate, spread, dir:Math.sign(displacement)||1,
    moves:!!px && Math.abs(displacement)>.48*px && Math.abs(displacement)>travel*.58};
}

// Estimate the ground from the low shoe positions in several parts of the
// image. A modest camera roll can exceed the shoe tolerance across a wide shot.
function floorSlope(feet,px){
  if(feet.length<16)return 0;
  const xs=feet.map(f=>f.x),left=Math.min(...xs),span=Math.max(...xs)-left;
  if(span<1.6*px)return 0;
  const bins=Array.from({length:Math.min(7,Math.max(3,Math.round(span/px)))},()=>[]);
  for(const f of feet)bins[Math.min(bins.length-1,Math.floor((f.x-left)*bins.length/span))].push(f);
  const edge=bins.filter(bin=>bin.length>=3).map(bin=>{
    const y=quantile(bin.map(f=>f.y),.90);
    return {x:quantile(bin.filter(f=>f.y>=y-.03*px).map(f=>f.x)),y};
  });
  if(edge.length<3)return 0;
  const slopes=edge.flatMap((a,i)=>edge.slice(i+1).filter(b=>b.x-a.x>.45*px).map(b=>(b.y-a.y)/(b.x-a.x)));
  const m=quantile(slopes);
  return m&&Math.abs(m)<.12&&Math.abs(m)*span>.04*px ? m : 0;
}

// A foot can be assigned to the opposite leg when the ankles cross. Search
// for stationary, low toe positions in space and time, across BOTH tracks.
export function findContacts(info, factor=1) {
  const {samples,px,dir,moves} = info;
  if (!moves || samples.length<5) return [];
  const feet=[];
  for(const f of samples){
    for(let s=0; s<=1; s++){
      const toe=f.points[31+s], heel=f.points[29+s], ankle=f.points[27+s];
      if(!good(toe,.36)||!good(ankle,.32)) continue;
      const y=good(heel,.4)? Math.max(toe.y,heel.y):toe.y;
      if(y-f.hip.y<.27*px || y-f.hip.y>.68*px || y>f.height*1.01 || toe.x<.09*px || toe.x>f.width-.09*px) continue;
      feet.push({s,t:f.t,x:toe.x,y,hip:f.hip.x,v:toe.v??1});
    }
  }
  const m=floorSlope(feet,px);
  const intercept=quantile(feet.map(a=>a.y-a.x*m),.93);
  if(intercept==null)return [];
  const floorAt=x=>intercept+x*m;
  const ground=feet.filter(o=>o.y>=floorAt(o.x)-.06*px && o.y<floorAt(o.x)+.065*px);
  const sparse=quantile(samples.slice(1).map((p,i)=>(p.t-samples[i].t)/factor))>.024;
  const options=[];
  for(let i=0;i<ground.length;i++){
    const a=ground[i], group=new Map();
    for(let j=i;j<ground.length && ground[j].t-a.t<=.225*factor;j++){
      const b=ground[j];
      if(Math.abs(b.x-a.x)>px*(sparse?.075:.051) || Math.abs(b.y-a.y)>.055*px) continue;
      const prev=group.get(b.t);
      if(!prev || Math.abs(b.x-a.x)<Math.abs(prev.x-a.x))group.set(b.t,b);
    }
    const cluster=[];
    let gap=false;
    for(const g of group.values()){
      if(cluster.length && (g.t-cluster.at(-1).t)/factor>.052){
        if(!sparse||gap||(g.t-cluster.at(-1).t)/factor>.085)break;
        gap=true;
      }
      cluster.push(g);
    }
    const b=cluster.at(-1), span=(b.t-a.t)/factor;
    if(cluster.length<(gap?3:2) || span<.032 || (b.hip-a.hip)*dir<px*.038) continue;
    const x=quantile(cluster.map(c=>c.x)),y=quantile(cluster.map(c=>c.y));
    // At high capture rates a descending shoe can spend several frames
    // inside the broad floor band. Keep the first settled frame when
    // the descent is clear and a sustained plant remains after it.
    let touch=a;
    if(!sparse&&cluster.length>=6&&y-a.y>.018*px){
      const settled=cluster.find((p,k)=>p.y>=y-.012*px&&
        Math.abs(p.x-x)<.025*px&&cluster[k+1]?.y>=y-.016*px);
      if(settled&&(b.t-settled.t)/factor>=.032)touch=settled;
    }
    const floor=floorAt(x);
    const start=(x-a.hip)*dir/px, end=(x-b.hip)*dir/px;
    if(start<-.18 || start>.46 || end>.19 || end<-.49 || y<floor-.037*px)continue;
    if(sparse&&(a.y<y-.038*px||start<-.025&&a.t-samples[0].t<.15*factor))continue;
    const jitter=mean(cluster.map(c=>Math.abs(c.x-x)))/px;
    const score=Math.min(.17,span)+.045*mean(cluster.map(c=>c.v))-jitter-
      .6*Math.abs(y-floor)/px-.065*Math.abs(start-.15)-.035*Math.abs(end+.2);
    options.push({t:touch.t,off:b.t,x,y,side:Math.round(mean(cluster.map(c=>c.s))),score});
  }
  const picked=[];
  for(const c of options.sort((a,b)=>b.score-a.score)){
    if (picked.some(p=>Math.abs(p.t-c.t)<.137*factor || Math.abs(p.x-c.x)<.275*px)) continue;
    picked.push(c);
  }
  picked.sort((a,b)=>a.t-b.t);
  for (const [i,c] of picked.entries()) {
    // At low frame rates jitter can split a plant. Include the previous
    // frame only if the toe is already low and ahead of the same hip.
    if(sparse){
      const prior=ground.find(p=>{
        const dt=(c.t-p.t)/factor,ahead=(c.x-p.hip)*dir/px;
        return dt>0&&dt<.046&&ahead>.1&&ahead<.34&&Math.abs(p.x-c.x)<.099*px&&
          Math.abs(p.y-c.y)<.035*px&&p.y>=floorAt(p.x)-.048*px;
      });
      if(prior&&(!i||prior.t-picked[i-1].t>=.137*factor))c.t=prior.t;
    }
    if (c.off >= (picked[i+1]?.t ?? Infinity) || c.off===samples.at(-1).t) c.off=null;
  }
  return picked;
}

function hipAt(samples,t,factor){
  const close=samples.filter(f=>Math.abs(f.t-t)<.045*factor);
  if(!close.length)return null;
  const a=close[0], b=close.at(-1);
  if(a.t===b.t)return a.hip.x;
  return a.hip.x+(b.hip.x-a.hip.x)*clamp((t-a.t)/(b.t-a.t),0,1);
}

export function summarise(info, contacts, cm, factor=1) {
  const {px, samples}=info;
  const scale=px>0 && cm>=80 && cm<=250 ? cm/100/px : null;
  const dir=contacts.length>=2 ? Math.sign(contacts.at(-1).x-contacts[0].x) : info.dir;
  const rows=contacts.map((c,i)=>{
    const next=contacts[i+1];
    const dt=next?(next.t-c.t)/factor:null;
    const length=next && scale ? (next.x-c.x)*dir*scale : null;
    const stance=c.off!=null ? (c.off-c.t)/factor : null;
    // Keep questionable clicks visible to edit. Exclude missing contacts,
    // implausible intervals and direction reversals from aggregate metrics.
    const valid=!!next && dt>=.115 && dt<=.55 && length>.22 && length<3.65 && length/dt<14.5;
    const contact=stance>.024 && stance<.32 && (dt===null || stance<dt) ? stance : null;
    const flight=contact && (valid||(!scale&&dt>=.115&&dt<=.55)) ? dt-contact : null;
    return {...c,dt,length,valid,contact,flight,speed:valid?length/dt:null,hz:valid?1/dt:null};
  });
  const steps=rows.filter(r=>r.valid);
  const timed=rows.filter(r=>r.dt>=.115 && r.dt<=.55 && (r.valid || scale===null));
  const cycles=rows.flatMap((r,i)=>r.valid&&rows[i+1]?.valid?[{len:r.length+rows[i+1].length,dt:r.dt+rows[i+1].dt}]:[]);
  const duration=steps.reduce((s,r)=>s+r.dt,0), metres=steps.reduce((s,r)=>s+r.length,0);
  const speed=duration?metres/duration:null;
  const a=steps[0], b=rows[rows.indexOf(steps.at(-1))+1];
  let hipSpeed=null;
  if(a&&b&&steps.length===rows.length-1){
    const from=hipAt(samples,a.t,factor), to=hipAt(samples,b.t,factor);
    if(from!=null && to!=null) hipSpeed=(to-from)*dir*scale/duration;
  }
  return {rows,dir,speed,hipSpeed,scale,duration,metres,n:steps.length,
    cadence:timed.length?timed.length/timed.reduce((s,r)=>s+r.dt,0):null,
    step:mean(steps.map(r=>r.length)), stride:mean(cycles.map(c=>c.len)),
    strideHz:cycles.length?1/mean(cycles.map(c=>c.dt)):null,
    contact:mean(rows.map(r=>r.contact).filter(Number.isFinite)),
    flight:mean(rows.map(r=>r.flight).filter(Number.isFinite))};
}

export function poseAngles(p,dir) {
  if(!p||![11,12,23,24].every(i=>good(p[i])))return null;
  const h=mid(p[23],p[24]), s=mid(p[11],p[12]);
  const degrees=angle=>angle*180/Math.PI;
  const knee=[0,1].map(side=>{
    const a=p[23+side],b=p[25+side],c=p[27+side];
    if(!good(b)||!good(c))return null;
    const u=distance(a,b)*distance(b,c);
    return u ? degrees(Math.acos(clamp(((a.x-b.x)*(c.x-b.x)+(a.y-b.y)*(c.y-b.y))/u,-1,1))) : null;
  });
  return {lean:degrees(Math.atan2(dir*(s.x-h.x),h.y-s.y)),knee};
}

export function nearest(items,t) {
  if(!items.length)return null;
  let lo=0, hi=items.length-1;
  while(lo<hi) {
    const m=(lo+hi)>>1;
    if(items[m].t<t)lo=m+1; else hi=m;
  }
  return lo && Math.abs(items[lo-1].t-t)<Math.abs(items[lo].t-t) ? items[lo-1] : items[lo];
}

const angleH=(a,b,d)=>Math.atan2(a.y-b.y,d*(b.x-a.x))*180/Math.PI;
// In display pixels y increases downwards. Rotate the ankle-to-knee
// vector into a ground-aligned frame whose positive x is forward.
export function shinFromGround(ankle,knee,dir,slope=0){
  if(!good(ankle,.35)||!good(knee,.35)||!Number.isFinite(slope))return null;
  const forward=(knee.x-ankle.x)*dir,up=ankle.y-knee.y;
  const grade=slope*dir;
  const normal=up+grade*forward;
  return normal>0?Math.atan2(normal,forward-grade*up)*180/Math.PI:null;
}

// Use registered ground-contact positions across the run, never the
// orientation of the toe relative to the heel. Reject short or noisy fits.
export function groundReference(run,contacts){
  if(Number.isFinite(run.markedSlope))return {source:'marked',slope:run.markedSlope};
  const level={source:'level',slope:0},px=run.info.px;
  if(!px||run.changing||run.perspective||contacts.length<3)return level;
  const points=contacts.filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y));
  const span=Math.max(...points.map(p=>p.x))-Math.min(...points.map(p=>p.x));
  if(span<1.25*px)return level;
  const slopes=points.flatMap((p,i)=>points.slice(i+1)
    .filter(q=>Math.abs(p.x-q.x)>.45*px)
    .map(q=>(q.y-p.y)/(q.x-p.x)));
  const m=quantile(slopes);
  if(slopes.length<3||Math.abs(m)>.15)return level;
  const heights=points.map(p=>p.y-m*p.x),middle=quantile(heights);
  const inliers=heights.filter(y=>Math.abs(y-middle)<.03*px).length;
  if(inliers<Math.max(3,Math.ceil(.75*points.length)))return level;
  return {source:'contacts',slope:m};
}

export function shinAngle(f,c,dir,slope=0){
  if (!f?.points || !c) return null;
  const p=f.points;
  const gap=toe=>Number.isFinite(c.y)?distance(toe,c):Math.abs(toe.x-c.x);
  const i=gap(p[31])<gap(p[32])?0:1;
  return shinFromGround(p[27+i],p[25+i],dir,slope);
}

function slope(pairs){
  if(pairs.length<2)return null;
  const mx=mean(pairs.map(p=>p[0])), my=mean(pairs.map(p=>p[1]));
  const den=pairs.reduce((s,[x])=>s+(x-mx)**2,0);
  return den>1e-10? pairs.reduce((s,[x,y])=>s+(x-mx)*(y-my),0)/den : null;
}

export function startPosture(before,px){
  const pose=before.map(({points:p,hip,shoulder})=>{
    const ground=Math.max(p[31].y,p[32].y,p[29].y,p[30].y);
    const hands=[15,16].filter(s=>good(p[s],.28)&&p[s].y>ground-.136*px).length;
    return {hands,crouch:hip.y-shoulder.y<.145*px && ground-hip.y<.505*px};
  });
  const hands=quantile(pose.map(a=>a.hands));
  const crouch=pose.filter(a=>a.crouch).length>=pose.length/2;
  const kind=crouch && hands>=1.5?'blocks':(crouch||hands>=1?'three':'standing');
  return {kind,tentative:crouch||hands>0};
}

// A set position must precede sustained forward motion. A crouch with both
// hands down can also be a four-point start without hardware.
export function classifyStart({samples,dir,px,moves},factor=1) {
  const fly={kind:'fly',t:null};
  if(!px||!moves||samples.length<6)return fly;
  for(let i=1;i<samples.length-2;i++){
    const f=samples[i], t=f.t;
    const before=samples.slice(0,i+1).filter(o=>t-o.t<=.16*factor);
    if(before.length<3||t-before[0].t<.082*factor)continue;
    const xs=before.map(o=>o.hip.x), base=quantile(xs);
    if(Math.max(...xs)-Math.min(...xs)>px*.041)continue;
    const g=nearest(samples,t+.16*factor), h=nearest(samples,t+.31*factor);
    if((g.hip.x-base)*dir<.058*px||(h.hip.x-base)*dir<.21*px)continue;
    const onward=samples.slice(i).find(a=>(a.hip.x-base)*dir>.022*px&&a.t<t+.19*factor);
    return {...startPosture(before,px),t:Math.max(t,(onward?.t??t)-(samples[i+1].t-t))};
  }
  return fly;
}

export function startMetrics(info,start,factor,groundSlope=0) {
  const {samples,dir,px}=info;
  if(start.t==null || start.kind==='fly' || !samples.length||!px)return null;
  const set=nearest(samples,start.t);
  if(Math.abs(set.t-start.t)>.09*factor)return null;
  const foot=dir*(set.points[31].x-set.points[32].x)>0?0:1;
  const toe=set.points[31+foot];
  const lead={t:set.t,x:toe.x,y:toe.y};
  let last=set;
  for(const s of samples){
    if(s.t<=set.t)continue;
    if(s.t>set.t+.55*factor)break;
    const planted=[s.points[31],s.points[32]].some(p=>good(p,.26)&&distance(p,toe)<.074*px);
    if(!planted)break;
    last=s;
  }
  const rel=start.release??(last.t>set.t+.04*factor && last.t<set.t+.54*factor ? last.t:null);
  const push=rel!=null?nearest(samples,rel):null;
  const centre=rel??set.t+.14*factor;
  const around=samples.filter(a=>Math.abs(a.t-centre)<=.08*factor && a.t>=set.t);
  const vx=slope(around.map(a=>[a.t,a.hip.x*dir])), vy=slope(around.map(a=>[a.t,-a.hip.y]));
  const support=push && (Math.abs(push.points[31].x-toe.x)<Math.abs(push.points[32].x-toe.x)?0:1);
  return {set,lead,release:rel,push,
    projection:vx>0 && vy!=null?Math.atan2(vy,vx)*180/Math.PI:null,
    pushAngle:push?angleH(push.points[27+support],push.hip,dir):null,
    setShin:shinAngle(set,lead,dir,groundSlope),
    pushTime:rel!=null?(rel-set.t)/factor:null};
}

// Local linear regression reduces velocity noise from hip landmark jitter.
export function motion(info,scale,factor,start) {
  const {samples,dir}=info;
  if(!scale||!samples.length)return [];
  const first=start?.set||samples[0], path=[];
  for(const f of samples){
    if(f.t<first.t)continue;
    const t=(f.t-first.t)/factor, x=(f.hip.x-first.hip.x)*dir*scale;
    const group=samples.filter(b=>Math.abs(f.t-b.t)<.109*factor && b.t>=first.t);
    const nearEdge=info.px&&Math.min(f.hip.x,f.width-f.hip.x)<.36*info.px;
    const velocity=slope(group.map(b=>[(b.t-f.t)/factor,(b.hip.x-f.hip.x)*scale*dir]));
    const speed=!nearEdge&&velocity>=-.4&&velocity<=14.5?velocity:null;
    path.push({t:f.t,time:t,x,speed});
  }
  for(const f of path){
    const group=path.filter(b=>b.speed!=null&&Math.abs(f.time-b.time)<.155);
    const stable=group.length>=4&&group.at(-1).time-group[0].time>=.20&&f.speed!=null;
    f.acc=stable?slope(group.map(b=>[b.time,b.speed])):null;
  }
  return path;
}

// Single exponential acceleration model. No race reaction time or fatigue term.
export const displacement=(t,v,tau)=>v*(t+tau*Math.expm1(-t/tau));
function splitAt(d,v,tau){
  let a=0, b=60;
  for(let i=0;i<42;i++){
    const mid=(a+b)/2;
    if(displacement(mid,v,tau)<d)a=mid; else b=mid;
  }
  return (a+b)/2;
}
export function forecasts(path,knownMax=null) {
  const last=path.at(-1), distances=[5,10,20,30,40,60];
  if(!last||last.time<.38||last.x<1)return null;
  const span=last.x, t=last.time;
  const observed=d=>{
    const i=path.findIndex(p=>p.x>=d);
    if(i<1)return null;
    const a=path[i-1],b=path[i];
    return b.time-a.time<.10?a.time+(d-a.x)*(b.time-a.time)/(b.x-a.x):null;
  };
  let best=null, allowed=true;
  const short=knownMax!=null;
  if (short && !(knownMax>=3 && knownMax<=14))allowed=false;
  if (span<(short?3:8) || t<(short?.85:1.55) || path.length<12 || span/t>13)allowed=false;
  if(path.some((p,i)=>i && (p.time-path[i-1].time>.12 || p.x<path[i-1].x-.22)))allowed=false;
  if(allowed){
    for(let i=35;i<=240;i++){
      const tau=i/100;
      let ab=0,bb=0;
      for(const p of path){
        const basis=displacement(p.time,1,tau);
        ab+=p.x*basis;bb+=basis*basis;
      }
      const v=knownMax??(ab/bb);
      const rms=Math.sqrt(mean(path.map(p=>(p.x-displacement(p.time,v,tau))**2)));
      if(!best||rms<best.rms)best={v,tau,rms};
    }
    if(best.v<3||best.v>14||best.rms>Math.max(.15,.024*span)||best.tau<=.35||best.tau>=2.4||best.v/best.tau>18)best=null;
  }
  return {span,fit:best,entries:distances.map(d=>{
    const time=observed(d);
    return {d,observed:time!=null,time:time??(best&&d>span?splitAt(d,best.v,best.tau):null)};
  })};
}
