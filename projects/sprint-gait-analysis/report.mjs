import {inspect,findContacts,classifyStart,poseAngles,shinAngle,startMetrics,nearest,summarise,motion,forecasts,quantile} from './analysis.mjs';

export const types={blocks:'Blocks',three:'3-point',standing:'Standing',fly:'Flying',unclear:'Unclear'};
const ms=s=>Number.isFinite(s)?s*1000:null;

export function prepare(frames,{ref,factor,mode,pan,scene,manual=false,from,to,fps,height,focused}){
  const info=inspect(frames,ref);
  const detected=classifyStart(info,factor);
  const kind=mode==='auto'?detected.kind:mode;
  const start={kind,t:kind==='fly'?null:detected.t,auto:mode==='auto'};
  const coverage=frames.length?info.samples.length/frames.length:0;
  const issues=[];
  const samples=info.samples;
  const cut=scene?.cuts?.length>0;
  const jump=info.px && samples.some((p,i)=>{
    const a=samples[i-1];
    if(!a)return false;
    const dt=(p.t-a.t)/factor;
    return dt<.1&&Math.hypot(p.hip.x-a.hip.x,p.hip.y-a.hip.y)/info.px>.12+dt*8;
  });
  const changing=scene?.pan||pan||cut;
  if(cut)issues.push('A camera cut or sudden motion was detected. Trim to a single shot.');
  if(changing)issues.push('Moving camera or broadcast. Mark landings by hand for cadence. Angles are screen projections only.');
  if(!manual&&coverage<.65)issues.push('Too few frames with a clear pose. Trim to the visible section or reselect the athlete.');
  if(jump)issues.push('Large position jump. Check the selection for a switch between athletes.');
  if(!info.px)issues.push('Mark an upright height reference to set the scale.');
  if(!manual&&!info.moves&&!changing)issues.push('No consistent horizontal movement. Check the camera angle and clip limits.');
  if(info.spread>.22&&!ref)issues.push('Body scale varies too much. Mark standing height in the setup.');
  const usable=!changing&&!jump && info.px && (manual||(coverage>=.65&&info.moves&&(ref||info.spread<=.22)));
  let contacts=manual||changing||jump?[]:findContacts(info,factor);
  if(start.t!=null)contacts=contacts.filter(c=>c.t>start.t+.145*factor);
  const intervals=frames.slice(1).map((f,i)=>f.t-frames[i].t);
  const actual=quantile(intervals);
  const fileHz=actual>0?1/actual:fps;
  const hz=fileHz*factor;
  const repeated=scene?.changeRatio<.62;
  const precise=hz>=59&&!repeated&&(!actual||quantile(intervals,.95)<1.9*actual);
  if(repeated)issues.push('Many nearly identical frames. Check for slow motion or a screen recording.');
  if(!precise)issues.push('Limited time resolution. Contact and flight times are hidden.');
  return {frames,info,factor,from,to,height,ref,focused,manual,start,detected,coverage,contacts,issues,usable:!!usable,changing,precise,hz,fileHz};
}

export function measuredAngle(a,b,dir,kind){
  const dy=a.y-b.y,dx=(b.x-a.x)*dir;
  return (kind==='shin'?Math.atan2(dy,dx):Math.atan2(dx,dy))*180/Math.PI;
}

export function calculate(run,known){
  const {info,start,factor,contacts,ref,coverage,height,precise,hz,usable,changing}=run;
  const launch=startMetrics(info,start,factor);
  const after=start.t==null?contacts:contacts.filter(c=>c.t>start.t);
  const avg=summarise(usable?info:{...info,px:null},after,height,factor);
  const path=usable&&info.moves?motion(info,avg.scale,factor,launch):[];
  const split=launch?forecasts(path,known):null;
  const zero=start.t??after[0]?.t??run.from;
  const rows=avg.rows.map((r,i)=>{
    const prev=avg.rows[i-1];
    const startDistance=launch&&avg.scale?(r.x-launch.lead.x)*info.dir*avg.scale:null;
    const initial=!i&&start.t!=null&&(r.t-start.t)/factor<.85;
    const lengthM=prev?.valid?prev.length:initial&&startDistance>.1&&startDistance<2.8?startDistance:null;
    const frame=nearest(run.frames,r.t),point=nearest(path,r.t);
    const nearby=frame?.points&&Math.abs(frame.t-r.t)/factor<=.75/hz;
    const matches=nearby&&[31,32].some(j=>{
      const toe=frame.points[j];
      return toe.v>=.35&&Math.hypot(toe.x-r.x,toe.y-r.y)<info.px*.13;
    });
    const timed=prev&&prev.dt>=.115&&prev.dt<=.55;
    const close=point&&Math.abs(point.t-r.t)/factor<.06;
    return {step:i+1,timeS:(r.t-zero)/factor,lengthM,
      intervalMs:timed?ms(prev.dt):initial?ms((r.t-start.t)/factor):null,
      contactMs:precise?ms(r.contact):null,flightMs:precise?ms(r.flight):null,
      cadenceHz:timed?1/prev.dt:null,speedMps:prev?.speed??null,
      hipSpeedMps:close?point.speed:null,accelerationMps2:close?point.acc:null,
      shinDeg:r.shin?.angle??(matches?shinAngle(frame,r,info.dir):null),
      trunkDeg:r.trunk?.angle??(nearby?poseAngles(frame.points,info.dir)?.lean??null:null)};
  });
  const data={start:start.kind,scale:ref?'standing':'pose',heightCm:height,fps:hz,
    speedMps:avg.speed,hipSpeedMps:avg.hipSpeed,stepM:avg.step,cadenceHz:avg.cadence,strideM:avg.stride,
    projectionDeg:!changing?launch?.projection??null:null,frontShinDeg:launch?.setShin??null,
    pushAngleDeg:launch?.pushAngle??null,pushMs:launch?ms(launch.pushTime):null,
    coverage,knownMaxMps:known,steps:rows,splits:(split?.entries||[]).filter(f=>f.time!=null)
    .map(f=>({metres:f.d,seconds:f.time,source:f.observed?'video':'model'}))};
  return {data,rows,path,avg,split,launch,after,zero};
}
