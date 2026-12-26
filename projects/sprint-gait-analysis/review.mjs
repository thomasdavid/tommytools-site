import {nearest} from './analysis.mjs?v=2';

export const kph=mps=>Number.isFinite(mps)?mps*3.6:null;

// Integrate the smoothed hip-velocity trace over complete half-seconds of
// capture time. File time may be slowed, and frames need not be evenly spaced.
// Split the trace at missing speeds and gaps. Never fill them with zeros.
export function peakSpeed(path,run){
  if(!run.usable||run.changing||run.perspective||run.repeated||run.approximateTimestamps||run.hz<20)return null;
  let best=null,lo=0,area=0;
  const maxGap=Math.min(.06,1.9/run.hz);
  for(let i=1;i<path.length;i++){
    const a=path[i-1],b=path[i],dt=b.time-a.time;
    if(!Number.isFinite(a.speed)||!Number.isFinite(b.speed)||dt<=0||dt>maxGap){
      lo=i;area=0;continue;
    }
    const integrate=(p,q)=>(p.speed+q.speed)*.5*(q.time-p.time);
    area+=integrate(a,b);
    const start=b.time-.5;
    while(lo<i&&path[lo+1].time<=start){
      area-=integrate(path[lo],path[lo+1]);lo++;
    }
    const edge=path[lo],next=path[lo+1];
    if(start<edge.time-1e-8||i-lo<9)continue;
    const u=Math.max(0,(start-edge.time)/(next.time-edge.time));
    const atStart={time:start,speed:edge.speed+u*(next.speed-edge.speed)};
    const speed=2*(area-integrate(edge,atStart));
    if(speed>0&&(!best||speed>best.speed+1e-8)){
      best={speed,from:edge.t+u*(next.t-edge.t),to:b.t};
    }
  }
  return best;
}

export function strideAt(rows,i){
  const first=rows[i-1]?.lengthM,last=rows[i]?.lengthM;
  return i>=2&&Number.isFinite(first)&&Number.isFinite(last)?first+last:null;
}

const visible=p=>p&&p.v>=.55&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const middle=(a,b)=>(a.x+b.x)/2;

// Identify support from the marked shoe in original image coordinates.
// A pose model's left/right tracks may swap at the crossing.
export function supportLeg(points,mark,px){
  if(!points||![23,24,25,26,31,32].every(i=>visible(points[i])))return null;
  const left=distance(points[31],mark),right=distance(points[32],mark);
  if(Math.min(left,right)>.12*px||Math.abs(left-right)<.055*px)return null;
  const side=left<right?0:1;
  if(!visible(points[27+side]))return null;
  return side;
}
function kneeGap(p,side,dir,px){
  return (p[26-side].x-p[25+side].x)*dir/px;
}
function crossing(frames,side,mark,run){
  if(!run.precise)return null;
  // Look for a single forward change of order on contiguous frames. The
  // reported time is the nearer frame, with no sub-frame interpolation.
  let previous=null;
  const passes=[];
  for(const f of frames){
    const p=f.points;
    if(!p||![25,26,27,28,31,32].every(i=>visible(p[i]))){previous=null;continue}
    const gap=kneeGap(p,side,run.info.dir,run.info.px);
    if(previous&&previous.gap<=0&&gap>0){
      const dt=(f.t-previous.f.t)/run.factor;
      const continuous=[25,26,27,28,31,32].every(i=>distance(p[i],previous.f.points[i])<=run.info.px*(.035+dt*13));
      if(continuous&&dt<1.6/run.hz&&gap-previous.gap<.04+dt*10){
        const t=-previous.gap<gap?previous.f.t:f.t;
        passes.push((t-mark.t)/run.factor*1000);
      }
    }
    previous={f,gap};
  }
  return passes.length===1?passes[0]:null;
}

export function formAt(run,mark,next){
  const {info:{dir,px},frames,factor,hz,fileHz}=run;
  if(!run.usable||run.changing||run.manual||!px||!frames.length||run.repeated)return null;
  const frame=nearest(frames,mark.t);
  if(!frame||Math.abs(frame.t-mark.t)>.75/fileHz)return null;
  const p=frame.points,side=supportLeg(p,mark,px);
  if(side==null)return null;
  const stance=mark.off!=null?(mark.off-mark.t)/factor:null;
  const valid=stance>.024&&stance<.32&&(!next||mark.off<next.t);
  const local=frames.filter(f=>f.t>=mark.t-.08*factor&&f.t<=mark.t+Math.min(.08,valid?stance:.08)*factor);
  const form={
    kneeGapPct:kneeGap(p,side,dir,px)*100,
    anklePct:(p[27+side].x-middle(p[23],p[24]))*dir/px*100,
    passMs:crossing(local,side,mark,run),support:null
  };
  form.support=fullSupportAt(run,mark,next);
  return form;
}

export function projectedMark(run,mark,frame){
  if(!run.corrected)return mark;
  const start=nearest(run.frames,mark.t)?.shift,end=frame?.shift;
  if(!start?.valid||!end?.valid)return null;
  return {x:mark.x-start.x+end.x,y:mark.y-start.y+end.y};
}

export function fullSupportAt(run,mark,next){
  const {info:{dir,px},frames,factor,hz}=run;
  const dt=(mark.off-mark.t)/factor;
  if(mark.off==null||dt<=.024||dt>=.32||(next&&mark.off>=next.t)||hz<24||run.approximateTimestamps)return null;
  // Approximate full support with the *interior* stance frame where
  // the planted heel-to-toe midpoint is most nearly under the pelvis.
  let best=Infinity,support=null;
  for(const f of frames){
    if(f.t<=mark.t+1e-6||f.t>=mark.off-1e-6)continue;
    const q=f.points,at=projectedMark(run,mark,f);
    const leg=at&&supportLeg(q,at,px);
    if(leg==null||![29+leg,30-leg,28-leg].every(i=>visible(q[i])))continue;
    const hip=middle(q[23],q[24]);
    const residual=Math.abs(middle(q[29+leg],q[31+leg])-hip)/px;
    if(residual>.075||residual>=best)continue;
    const h=q[24-leg],k=q[26-leg],a=q[28-leg],heel=q[30-leg];
    const thigh=distance(h,k),shin=distance(k,a);
    if(Math.min(thigh,shin)<.105*px||Math.max(thigh,shin)>.39*px)continue;
    const cos=((h.x-k.x)*(a.x-k.x)+(h.y-k.y)*(a.y-k.y))/(thigh*shin);
    best=residual;
    support={t:f.t,leg,thigh:Math.atan2((k.x-h.x)*dir,k.y-h.y)*180/Math.PI,
      fold:Math.acos(Math.max(-1,Math.min(1,cos)))*180/Math.PI,
      heel:(heel.x-hip)*dir/px*100};
  }
  return support;
}

export function reviewMetrics(run,{path,rows,after}){
  const peak=peakSpeed(path,run);
  const forms=after.map((mark,i)=>formAt(run,mark,after[i+1]));
  return {peak,forms,strides:rows.map((_,i)=>strideAt(rows,i))};
}
