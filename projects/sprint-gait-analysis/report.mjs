import {inspect,findContacts,classifyStart,poseAngles,shinFromGround,groundReference,startMetrics,nearest,summarise,motion,forecasts,quantile} from './analysis.mjs?v=9';
import {reviewMetrics,kph} from './review.mjs?v=7';
import {contactMechanics} from './mechanics.mjs?v=7';
import {refineRate} from './screening.mjs?v=10';

export const types={blocks:'Blocks',three:'3-point',standing:'Standing',fly:'Flying',unclear:'Unclear'};
const ms=s=>Number.isFinite(s)?s*1000:null;

function translate(p,shift,sign){
  return {...p,x:p.x+sign*shift.x,y:p.y+sign*shift.y};
}
// Bridge only one missing camera sample between two nearly equal offsets.
// Never interpolate the runner, a cut, an edge frame or a long gap.
function fillShift(frames,f,i){
  if(f.shift?.valid)return f;
  const a=frames[i-1],b=frames[i+1];
  if(!a?.shift?.valid||!b?.shift?.valid||b.t-a.t>.085||b.t<=a.t||
    Math.hypot(a.shift.x-b.shift.x,a.shift.y-b.shift.y)>f.width*.008)return f;
  const u=(f.t-a.t)/(b.t-a.t);
  const lerp=k=>a.shift[k]+u*(b.shift[k]-a.shift[k]);
  return {...f,shift:{x:lerp('x'),y:lerp('y'),valid:true}};
}

export function prepare(frames,{ref,factor,mode,pan,scene,cameraMode='auto',suggested,motion,manual=false,from,to,fps,height,focused,approximateTimestamps=false,proposed,phase,timing}){
  const cut=scene?.cuts?.length>0;
  const broadcast=scene?.pan||pan||cut||cameraMode==='broadcast'||(cameraMode==='auto'&&suggested==='broadcast');
  const automatic=motion?.shake||suggested==='handheld'?'handheld':scene?.camera??suggested??'static';
  const camera=broadcast?'broadcast':cameraMode==='auto'?automatic:cameraMode;
  if(camera==='handheld'&&scene?.reliable)frames=frames.map((f,i)=>fillShift(frames,f,i));
  const corrected=camera==='handheld'&&!!scene?.reliable&&frames.length>0&&frames.every(f=>f.shift?.valid);
  const changing=broadcast||camera==='unknown'||(camera==='handheld'&&!corrected)||!!motion?.oblique;
  // Keep the original frames for playback, taps and AI stills. Only the
  // calculations use coordinates registered to the first background.
  const stable=corrected?frames.map(f=>({...f,points:f.points?.map(p=>translate(p,f.shift,-1))})):frames;
  if(timing&&!changing&&!manual){
    timing=refineRate(stable,timing);
    factor=timing.factor;
  }
  const info=inspect(stable,ref);
  const detected=classifyStart(info,factor);
  // Keep the pre-scan posture if tracking begins after the stable set.
  // Only a measured movement frame can start the clock.
  const preserve=!manual&&!focused&&['blocks','three','standing'].includes(proposed)&&detected.kind==='fly';
  const kind=mode==='auto'?(preserve?proposed:detected.kind):mode;
  if(mode!=='auto')phase=kind==='fly'?'upright':'acceleration';
  if(kind!=='fly'&&phase!=='transition')phase='acceleration';
  const start={kind,t:kind==='fly'?null:detected.t,auto:mode==='auto'};
  const issues=[];
  const samples=info.samples;
  const first=samples[0]?.t,last=samples.at(-1)?.t;
  // Ignore empty track before entry and after exit. All misses WITHIN the
  // visible run still count, including internal occlusions and tracking gaps.
  const visible=frames.filter(f=>f.t>=first&&f.t<=last);
  const coverage=visible.length?samples.length/visible.length:0;
  const jump=info.px && samples.some((p,i)=>{
    const a=samples[i-1];
    if(!a)return false;
    const dt=(p.t-a.t)/factor;
    return dt>.25 || (dt<.1&&Math.hypot(p.hip.x-a.hip.x,p.hip.y-a.hip.y)/info.px>.12+dt*8);
  });
  if(cut)issues.push('A camera cut or sudden motion was detected. Trim to a single shot.');
  if(corrected)issues.push('Small camera shifts corrected using the background.');
  if(changing)issues.push((broadcast?'Broadcast, zoom or sustained pan.':motion?.oblique?'The phone was tilted too far for a level side view.':'The background could not be tracked reliably.')+' Mark landings for cadence. Speed and distance are hidden.');
  if(!manual&&coverage<.65)issues.push('Too few frames with a clear pose. Trim to the visible section or reselect the athlete.');
  if(jump)issues.push('Tracking gap or position jump. Check the selection for a switch between athletes.');
  if(!info.px)issues.push('Mark an upright height reference to set the scale.');
  if(!manual&&!info.moves&&!changing)issues.push('No consistent horizontal movement. Check the camera angle and clip limits.');
  if(info.spread>.22&&!ref)issues.push('Body scale varies too much. Mark standing height in the setup.');
  const usable=!changing&&!jump && info.px && (manual||(coverage>=.65&&info.moves&&(ref||info.spread<=.22)));
  const lengths=samples.map(p=>p.stature).filter(Number.isFinite);
  const quarter=Math.ceil(lengths.length/4);
  const perspective=usable&&kind==='fly'&&lengths.length>=12&&
    Math.abs(quantile(lengths.slice(0,quarter))-quantile(lengths.slice(-quarter)))>.10*info.estimate;
  if(perspective)issues.push('The runner changes size across the frame. Speed is approximate and acceleration is hidden.');
  let contacts=manual||changing||jump?[]:findContacts(info,factor);
  if(start.t!=null)contacts=contacts.filter(c=>c.t>start.t+.145*factor);
  if(corrected)contacts=contacts.map(c=>translate(c,nearest(frames,c.t).shift,1));
  const intervals=frames.slice(1).map((f,i)=>f.t-frames[i].t);
  const actual=quantile(intervals);
  const fileHz=actual>0?1/actual:fps;
  const hz=fileHz*factor;
  const changeRatio=visible.length&&scene?.changes?scene.changes.filter(t=>t>=first&&t<=last).length/visible.length:scene?.changeRatio;
  const repeated=changeRatio<.62;
  const precise=!timing?.uncertain&&hz>=59&&!repeated&&!approximateTimestamps&&(!actual||quantile(intervals,.95)<1.9*actual);
  if(timing?.uncertain)issues.push('Playback speed is uncertain. Timing and speed are hidden. Confirm the file speed in Edit setup.');
  if(repeated)issues.push('Many nearly identical frames. Check for slow motion or a screen recording.');
  if(!precise&&!timing?.uncertain)issues.push('Limited time resolution. Contact and flight times are hidden.');
  return {frames,info,factor,from,to,height,ref,focused,manual,start,detected,coverage,contacts,issues,usable:!!usable,changing,camera,corrected,motion,perspective,precise,hz,fileHz,repeated,approximateTimestamps,phase,timing};
}

export function measuredAngle(a,b,dir,kind,slope=0){
  const dy=a.y-b.y,dx=(b.x-a.x)*dir;
  return kind==='shin'?shinFromGround(a,b,dir,slope):Math.atan2(dx,dy)*180/Math.PI;
}

// These compare estimates within one recording. Neither the spread of
// poses nor agreement between two height-scaled speeds measures accuracy.
export function scaleChecks(run,avg){
  const {info,ref,height,usable}=run;
  const sizes=info.samples.map(f=>f.stature).filter(Number.isFinite);
  const estimated=usable&&info.estimate>0;
  return {
    scaleHeightPx:usable?info.px:null,
    poseHeightFrames:sizes.length,
    poseHeightP10Px:estimated?quantile(sizes,.1):null,
    poseHeightP90Px:estimated?quantile(sizes,.9):null,
    scaleChangePerCmPct:usable&&height>0?100/height:null,
    // At fixed pixels and times, auto / marked = marked height / pose height.
    switchToPoseScalePct:ref&&estimated?100*(ref/info.estimate-1):null,
    hipStepDifferencePct:usable&&avg.speed>0&&Number.isFinite(avg.hipSpeed)?
      100*Math.abs(avg.hipSpeed/avg.speed-1):null
  };
}

// Two independent observations of the same interval. Never use gate distance
// to set the video scale, or gate time to set the video's playback factor.
export function gateComparison(run,{entry,exit,metres,seconds,trial}){
  if(run.timing?.uncertain)return {error:'Confirm the file speed in Edit setup before comparing times.'};
  if(!run.usable||run.changing||run.manual||!run.info.moves||!run.info.px)
    return {error:'A stable side view and a continuous hip track are needed.'};
  if(![entry,exit,metres,seconds].every(Number.isFinite)||metres<=0||seconds<=0)
    return {error:'Enter the gate spacing and time, then mark both crossings.'};
  if(exit<=entry)return {error:'Mark the exit after the entry.'};
  const {samples,dir,px}=run.info;
  const a=nearest(samples,entry),b=nearest(samples,exit);
  if(a?.t!==entry||b?.t!==exit)return {error:'Choose two frames where the hips are visible.'};
  const travel=(b.hip.x-a.hip.x)*dir;
  if(!(travel>0))return {error:'Check the direction and the two crossing frames.'};
  const time=(exit-entry)/run.factor;
  const distance=travel*run.height/100/px;
  const video=distance/time,gates=metres/seconds;
  const warning=run.perspective?'Athlete size changes across the frame.':
    run.approximateTimestamps||run.repeated?'The file has approximate timestamps or repeated frames.':
    Math.abs(time-seconds)>2/run.hz?'The times differ by more than two frames. Check the crossings, beam trigger and file speed.':'';
  return {warning,metrics:{
    gateEntryFileS:entry,gateExitFileS:exit,gateSpacingM:metres,gateTimeS:seconds,gateSpeedMps:gates,
    gateVideoTravelPx:travel,gateVideoDistanceM:distance,gateVideoTimeS:time,gateVideoSpeedMps:video,
    gateDistanceDeltaPct:100*(distance/metres-1),gateTimeDeltaMs:1000*(time-seconds),
    gateSpeedDeltaPct:100*(video/gates-1),
    // Candidate scale correction for a separate, held-out rep only.
    gateScaleMultiplier:warning?null:metres/distance,
    ...(!warning&&Number.isFinite(trial)&&trial>0?{
      trialMultiplier:trial,trialDistanceM:distance*trial,trialSpeedMps:video*trial,
      trialDistanceDeltaPct:100*(distance*trial/metres-1),trialSpeedDeltaPct:100*(video*trial/gates-1)
    }:{})
  }};
}

export function calculate(run,known){
  const {info,start,factor,contacts,ref,coverage,height,precise,hz,usable,changing}=run;
  const after=contacts.filter(c=>start.t==null||c.t>start.t);
  const measured=run.corrected?after.map(c=>translate(c,nearest(run.frames,c.t).shift,-1)):after;
  const ground=groundReference(run,measured);
  const launch=startMetrics(info,start,factor,ground.slope);
  const avg=summarise(usable?info:{...info,px:null},measured,height,factor);
  const shinDir=run.manual?(avg.dir||info.dir):info.dir;
  const shins=[];
  const clock=!run.timing?.uncertain;
  if(!clock)Object.assign(avg,{speed:null,hipSpeed:null,cadence:null,strideHz:null,duration:null,flight:null,contact:null});
  const path=clock&&usable&&info.moves?motion(info,avg.scale,factor,launch):[];
  if(run.perspective)for(const p of path)p.acc=null;
  const split=clock&&launch?forecasts(path,known):null;
  const zero=start.t??after[0]?.t??run.from;
  const rows=avg.rows.map((r,i)=>{
    const prev=avg.rows[i-1];
    const startDistance=launch&&avg.scale?(r.x-launch.lead.x)*info.dir*avg.scale:null;
    const initial=!i&&start.t!=null&&(r.t-start.t)/factor<.85;
    const lengthM=prev?.valid?prev.length:initial&&startDistance>.1&&startDistance<2.8?startDistance:null;
    const frame=nearest(run.frames,r.t),point=nearest(path,r.t);
    const nearby=frame?.points&&Math.abs(frame.t-r.t)/factor<=.75/hz;
    const angles=nearby?poseAngles(frame.points,info.dir):null;
    const toes=nearby?[31,32].map(j=>{
      const toe=frame.points[j];
      return toe.v>=.35?Math.hypot(toe.x-after[i].x,toe.y-after[i].y):Infinity;
    }):[Infinity,Infinity];
    const matches=Math.min(...toes)<info.px*.13;
    // At crossings the supporting knee is ambiguous. Withhold the pair
    // rather than assigning a left or right limb from the pose index.
    const support=matches&&Math.abs(toes[0]-toes[1])>info.px*.045?Number(toes[1]<toes[0]):null;
    // Measure the selected landing frame only. The shoe identifies the
    // contacting leg, while the actual angle uses only ankle, knee and ground.
    const atContact=nearby&&Math.abs(frame.t-r.t)<=.5/run.fileHz;
    const joints=r.shin??(atContact&&support!=null?
      {a:frame.points[27+support],b:frame.points[25+support]}:null);
    const shinDeg=joints?shinFromGround(joints.a,joints.b,shinDir,ground.slope):null;
    shins.push(shinDeg==null?null:{...joints,angle:shinDeg,manual:!!r.shin});
    const timed=prev&&prev.dt>=.115&&prev.dt<=.55&&(prev.valid||avg.scale===null);
    const close=point&&Math.abs(point.t-r.t)/factor<.06;
    return {step:i+1,timeS:clock?(r.t-zero)/factor:null,lengthM,edited:!!r.manual,
      intervalMs:!clock?null:timed?ms(prev.dt):initial?ms((r.t-start.t)/factor):null,
      contactMs:precise?ms(r.contact):null,flightMs:precise?ms(r.flight):null,
      cadenceHz:clock&&timed?1/prev.dt:null,speedMps:clock?prev?.speed??null:null,
      hipSpeedMps:close?point.speed:null,accelerationMps2:close?point.acc:null,
      shinDeg,
      trunkDeg:r.trunk?.angle??angles?.lean??null,
      landingKneeDeg:support==null?null:angles?.knee[support]??null,
      swingKneeDeg:support==null?null:angles?.knee[1-support]??null};
  });
  const data={start:start.kind,scale:ref?'standing':'pose',heightCm:height,fps:clock?hz:null,
    shinReference:ground.source,groundTiltDeg:Math.atan(ground.slope)*180/Math.PI,
    camera:run.camera,stabilised:run.corrected,perspective:!!run.perspective,repeated:run.repeated,manual:run.manual,
    distanceEnabled:usable,timingReliable:precise,approximateTimestamps:run.approximateTimestamps,
    speedMps:avg.speed,hipSpeedMps:avg.hipSpeed,stepM:avg.step,cadenceHz:avg.cadence,strideM:avg.stride,
    strideHz:avg.strideHz,contactMs:precise?ms(avg.contact):null,flightMs:precise?ms(avg.flight):null,
    validIntervals:usable?avg.n:null,intervalDistanceM:avg.n?avg.metres:null,intervalDurationS:avg.n?avg.duration:null,
    setTrunkDeg:launch?poseAngles(launch.set.points,info.dir)?.lean??null:null,
    projectionDeg:!changing?launch?.projection??null:null,frontShinDeg:launch?.setShin??null,
    pushAngleDeg:launch?.pushAngle??null,pushMs:clock&&launch?ms(launch.pushTime):null,
    coverage,knownMaxMps:known,steps:rows,splits:(split?.entries||[]).filter(f=>f.time!=null)
    .map(f=>({metres:f.d,seconds:f.time,source:f.observed?'video':'model'}))};
  const review=reviewMetrics(run,{path,rows,after});
  const {peak}=review;
  Object.assign(data,{speedKph:kph(avg.speed),peakHalfSecMps:peak?.speed??null,peakHalfSecKph:kph(peak?.speed),
    peakFromFileS:peak?.from??null,peakToFileS:peak?.to??null});
  const phases=rows.map((row,i)=>contactMechanics(run,after[i],after[i+1],review.forms[i],row,rows[i+1]));
  rows.forEach((row,i)=>{
    const form=review.forms[i],support=phases[i].support?.full??form?.support;
    Object.assign(row,phases[i].values);
    Object.assign(row,{strideM:review.strides[i],speedKph:kph(row.speedMps),kneeGapPct:form?.kneeGapPct??null,
      kneePassMs:form?.passMs??null,ankleOffsetPct:form?.anklePct??null,fullSupportFileS:support?.t??null,
      swingThighDeg:support?.thigh??null,supportSwingKneeDeg:support?.fold??null,swingHeelOffsetPct:support?.heel??null});
  });
  return {data,rows,path,avg,split,launch,after,zero,phases,ground,shins,shinDir,
    checks:scaleChecks(run,avg),...review};
}
