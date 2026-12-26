// Run with node --test tools/sprint-gait-analysis.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {inspect,findContacts,classifyStart,poseAngles,shinAngle,summarise,motion,forecasts,displacement,startMetrics} from '../projects/sprint-gait-analysis/analysis.mjs';
import {prepare,calculate,measuredAngle} from '../projects/sprint-gait-analysis/report.mjs';
const near=(x,y,tol=1e-6)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<=tol,x+' should be within '+tol+' of '+y);
function body(x,t,kind='fly'){
  const p=Array.from({length:33},()=>({x,y:80,v:1}));
  for(const s of [0,1]){
    p[23+s]={x,y:100,v:1};
    p[11+s]={x,y:42,v:1};
    p[7+s]={x,y:20,v:1};
    p[25+s]={x,y:149,v:1};
    p[27+s]={x,y:198,v:1};
    p[29+s]=p[31+s]={x:x+2,y:200,v:1};
    if(kind==='blocks'||kind==='three'){
      p[11+s]={x:x+58,y:95,v:1};
      p[15+s]={x:x+58,y:(s===0||kind==='blocks')?199:75,v:1};
    }
  }
  return {t,points:p,width:4000,height:260};
}
function flying(rate=120,factor=1,dir=1){
  const frames=[],x0=dir===1?150:3500;
  for(let i=0;i<1.6*rate;i++){
    const t=i/rate,x=x0+dir*t*800,f=body(x,t*factor);
    for(const s of [0,1]){
      const phase=t-.2*s;
      const touchdown=Math.floor((phase+1e-7)/.4)*.4+.2*s;
      const planted=t-touchdown<.100001;
      f.points[31+s]=f.points[29+s]={x:planted?x0+dir*(touchdown*800+25):x,y:planted?200:150,v:1};
    }
    frames.push(f);
  }
  return frames;
}
for(const [fps,factor,dir] of [[60,1,1],[120,1,-1],[240,8,1]]){
  test('stationary feet, '+fps+' fps, '+factor+'× time correction, direction '+dir,()=>{
    const stage=inspect(flying(fps,factor,dir),200);
    const steps=findContacts(stage,factor);
    assert.equal(stage.dir,dir);assert.equal(steps.length,8);
    const data=summarise(stage,steps,200,factor);
    near(data.speed,8);near(data.step,1.6);near(data.cadence,5);
    near(data.stride,3.2);near(data.strideHz,2.5);
    near(data.contact,.1,.001);near(data.flight,.1,.001);
    near(summarise(stage,steps,180,factor).speed,7.2);
    near(motion(stage,.01,factor)[20].speed,8);
    assert.equal(classifyStart(stage,factor).kind,'fly');
  });
}
for(const kind of ['blocks','three','standing']){
  test('start posture and first movement for '+kind,()=>{
    const frames=Array.from({length:121},(_,i)=>body(150+480*Math.max(0,i/120-.33),i/120,kind));
    const info=inspect(frames,200),start=classifyStart(info);
    assert.equal(start.kind,kind);near(start.t,.33,.03);
    const launch=startMetrics(info,{...start,release:.52},1);
    near(launch.projection,0);
    near(launch.pushTime,.52-start.t);
  });
}
test('angles are in display pixels, relative to the correct axes',()=>{
  const f=body(150,0),p=f.points;
  near(poseAngles(p,1).lean,0);near(poseAngles(p,1).knee[0],180);
  near(shinAngle(f,{x:152},1),90);
  p[27]={x:101,y:198,v:1};p[31].x=100;
  near(shinAngle(f,{x:100},1),45);near(shinAngle(f,{x:100},-1),135);
  p[27].v=.1;assert.equal(shinAngle(f,{x:100},1),null);
});
test('ignore bad intervals, empty frames and missing scale',()=>{
  assert.equal(inspect([]).px,null);
  const a=summarise({px:null,samples:[]},[{t:0,x:2},{t:.2,x:166}],180);
  near(a.cadence,5);assert.equal(a.speed,null);
  const b=summarise({px:200,samples:[]},[{t:0,x:1},{t:.01,x:144},{t:.81,x:500}],180);
  assert.equal(b.speed,null);assert.equal(b.n,0);
});
test('fit recovers simulated 30 and 60 m and withholds projections on short or gappy tracks',()=>{
  const path=Array.from({length:361},(_,i)=>({time:i/120,x:displacement(i/120,10,1.1)}));
  const result=forecasts(path);
  near(result.fit.v,10);near(result.fit.tau,1.1);
  for(const s of result.entries)near(displacement(s.time,10,1.1),s.d,.001);
  assert.equal(result.entries.find(s=>s.d===5).observed,true);
  assert.equal(result.entries.find(s=>s.d===60).observed,false);
  assert.equal(forecasts(path.slice(0,125)).fit,null);
  near(forecasts(path.slice(0,125),10).fit.v,10);
  assert.equal(forecasts(path.filter(p=>p.time<1||p.time>1.3)).fit,null);
});
const options={fps:120,from:0,to:1.6,ref:200,height:200,factor:1,mode:'auto'};
test('broadcasts, camera cuts and pans withhold all spatial metrics even after manual edits',()=>{
  for(const extra of [{pan:true},{scene:{cuts:[.7]}},{scene:{pan:true}}]){
    const run=prepare(flying(),{...options,...extra});
    assert.equal(run.contacts.length,0);
    run.contacts=[{t:.1,x:50},{t:.3,x:150}];
    const report=calculate(run,9);
    near(report.data.cadenceHz,5);assert.equal(report.data.speedMps,null);
    assert.equal(report.split,null);assert.equal(report.path.length,0);assert.equal(report.rows[1].lengthM,null);
  }
});
test('low sampling and repeats withhold stance and flight times',()=>{
  for(const r of [prepare(flying(30),{...options,fps:30}),prepare(flying(),{...options,scene:{changeRatio:.4}})]){
    assert.equal(r.precise,false);
    assert(calculate(r,null).rows.every(a=>a.contactMs===null&&a.flightMs===null));
  }
});
test('manual calibration works without a pose model',()=>{
  const run=prepare([],{...options,manual:true});
  run.contacts=[{t:0,x:10},{t:.2,x:170},{t:.4,x:330}];
  const r=calculate(run,null);
  near(r.avg.speed,8);near(r.rows[1].lengthM,1.6);assert.equal(r.rows[1].trunkDeg,null);
});
test('manual angle corrections override the pose only on the chosen landing',()=>{
  const run=prepare(flying(),options);
  const a={x:70,y:140},b={x:120,y:90};
  near(measuredAngle(a,b,1,'shin'),45);
  near(measuredAngle(a,b,-1,'trunk'),-45);
  const first=calculate(run,null).rows;
  run.contacts[0].shin={a,b,angle:measuredAngle(a,b,1,'shin')};
  const second=calculate(run,null).rows;
  near(second[0].shinDeg,45);assert.deepEqual(first.slice(1),second.slice(1));
});
import {suggestRun,sweepTimes,activityWindows,planChecks} from '../projects/sprint-gait-analysis/prescan.mjs';
import {CameraMotion} from '../projects/sprint-gait-analysis/camera.mjs';
import {phoneMotion,motionSummary,groundSample,stableRange,bodyGuide} from '../projects/sprint-gait-analysis/capture.mjs';

test('cover the visible sprint, excluding empty track but rejecting internal gaps',()=>{
  const frames=flying(30,1,-1).map(f=>({...f,t:f.t+2}));
  const padded=Array.from({length:180},(_,i)=>frames[i-60]??{t:i/30,points:null});
  const run=prepare(padded,{...options,ref:null,fps:30,to:6});
  assert.equal(run.usable,true);near(run.coverage,1);
  assert.equal(run.contacts.length,8);near(calculate(run).avg.cadence,5);
  const gap=prepare(padded.map(f=>f.t>2.4&&f.t<2.8?{...f,points:null}:f),{...options,fps:30});
  assert.equal(gap.usable,false);
  const jump=prepare(frames.map(f=>f.t===2.4?body(200,2.4):f),options);
  assert.equal(jump.usable,false);
});
test('recover planted toes on a sloped ground line at 30 fps',()=>{
  for(const direction of [1,-1]){
    const frames=flying(30,1,direction);
    for(const f of frames)for(const p of new Set(f.points))p.y+=.05*(p.x-(direction>0?800:2900));
    const r=prepare(frames,{...options,fps:30});
    assert.equal(r.contacts.length,8);near(calculate(r).avg.speed,8);
  }
});
const scanOptions={duration:5,interval:.15,limit:780,fps:30};
for(const kind of ['blocks','three','standing','fly']){
  test('sparse scan recognises '+kind+' and retains the lead-in',()=>{
    const frames=Array.from({length:29},(_,i)=>{
      const t=i*.15;
      if(t<.6||t>3.1)return {t,points:null};
      return body(150+650*Math.max(0,t-(kind==='fly'?.6:1.35)),t,t<1.6?kind:'fly');
    });
    const suggestion=suggestRun(frames,scanOptions);
    assert.equal(suggestion.kind,kind);assert.equal(suggestion.dir,1);
    assert(suggestion.from<1.35&&suggestion.to>3&&suggestion.to<4);
    assert(suggestion.preview>=.6&&suggestion.preview<=3);
  });
}
test('sparse scan declines to choose among athletes or trim a stationary subject',()=>{
  const still=Array.from({length:14},(_,i)=>body(900,i*.15));
  assert.equal(suggestRun(still,scanOptions).from,undefined);
  const race=suggestRun(still.map(f=>({...f,multiple:true})),{...scanOptions,scene:{pan:true}});
  assert.equal(race.multiple,true);assert.equal(race.pan,true);assert.equal(race.kind,undefined);
});
test('thumbnail pass finds a late run beyond the initial frame limit and skips idle sections',()=>{
  for(const native of [true,false]){
    const duration=65,fps=60;
    const times=sweepTimes(duration,fps,native);
    assert(times.length<=(native?121:321));
    assert(times[0]===0&&times.at(-1)>duration-1/fps);
    const delta=times.slice(1).map((t,i)=>({from:times[i],to:t,level:t>49&&t<52?.025:.0002}));
    const windows=activityWindows(delta,{duration,native});
    assert.equal(windows.length,1);
    const {plan,times:checks}=planChecks(windows,fps,native);
    assert(plan[0].from<49&&plan[0].to>51.4);
    assert(checks.every((t,i)=>t>47&&t<53&&(!i||t>checks[i-1])));
    assert(checks.length<=2*(native?36:64));
    assert.deepEqual(activityWindows(delta.map(x=>({...x,level:0})),{duration,native}),[]);
  }
});
test('two motion bursts get disjoint checks and isolated flashes get none',()=>{
  const changes=Array.from({length:200},(_,i)=>({from:i/10,to:(i+1)/10,
    level:(i===1||i>=30&&i<50||i>=140&&i<160)?.027:.0003}));
  const windows=activityWindows(changes,{duration:20});
  assert.equal(windows.length,2);
  const {plan,times}=planChecks(windows,30,false);
  assert.equal(plan.length,2);
  assert(times.every(t=>(t>2&&t<6)||(t>13&&t<17)));
  assert(times.length<=128);
  assert.equal(plan[1].first,plan[0].n*2);
  assert.deepEqual(planChecks([],30,false).times,[]);
});
test('pose checks split out-and-back efforts, excluding waiting, walk-up and walk-off',()=>{
  let x=600;
  const frames=Array.from({length:131},(_,i)=>{
    const v=i>30&&i<=47?670:i>80&&i<=101?-730:i<20||i>110?120:0;
    x+=v*.1;
    return body(x,i*.1);
  });
  const {runs}=suggestRun(frames,{...scanOptions,interval:.1,duration:13});
  assert.equal(runs.length,2);
  assert.equal(runs[0].dir,1);assert.equal(runs[1].dir,-1);
  assert(runs[0].from>2&&runs[0].from<3&&runs[0].to>=4.7&&runs[0].to<5.2);
  assert(runs[1].from>7&&runs[1].from<8&&runs[1].to>=10.1&&runs[1].to<10.7);
  assert.equal(suggestRun(frames.slice(0,20),scanOptions).from,undefined);
});
test('two separate repetitions in the same direction are never replaced with the entire clip',()=>{
  const frames=Array.from({length:80},(_,i)=>body(300+Math.min(15,Math.max(0,i-12))*66+
    Math.min(16,Math.max(0,i-53))*72,i*.1));
  const scan=suggestRun(frames,{...scanOptions,interval:.1,duration:8});
  assert.equal(scan.runs.length,2);
  assert(scan.runs[0].to<3.2&&scan.runs[1].from>4.5);
  assert(scan.to-scan.from<2.5);
});
test('cut boundaries, slow motion and tracking budget constrain the selected timestamps',()=>{
  const frames=Array.from({length:35},(_,i)=>body(200+i*70,42+i*.15));
  const scan=suggestRun(frames,{...scanOptions,duration:60,scene:{cuts:[41.92,47.16]},fps:240});
  near(scan.from,41.92);near(scan.to-scan.from,780/240);
  assert(scan.limited&&scan.preview>=scan.from&&scan.preview<=scan.to);
  const slow=frames.map((x,i)=>({...x,t:10+i*.6}));
  const found=suggestRun(slow,{...scanOptions,duration:35,interval:.6,factor:4});
  assert(found.from<10&&found.to>30.4&&found.to<=35);
});
test('a following camera requires leg movement, and the scan never assigns an athlete',()=>{
  const frames=Array.from({length:60},(_,i)=>{
    const f=body(500,i*.1);
    f.multiple=true;
    if(i>15&&i<42){
      f.points[27]={x:500+(i%2?70:20),y:155,v:1};
      f.points[28]={x:500,y:192,v:1};
    }
    return f;
  });
  const scan=suggestRun(frames,{...scanOptions,duration:6,interval:.1,scene:{camera:'broadcast',pan:true}});
  assert(scan.from>.5&&scan.from<1.6&&scan.to>4.1&&scan.to<5.25);
  assert(scan.tentative&&scan.multiple&&scan.pan);
  assert.equal(scan.kind,undefined);assert.equal(scan.dir,undefined);
});
test('a brief pose dropout does not cut off the first or last part of the effort',()=>{
  const frames=Array.from({length:17},(_,i)=>i>=6&&i<9?{t:20+i*.1,points:null}:body(200+75*i,20+i*.1));
  const scan=suggestRun(frames,{...scanOptions,interval:.1,duration:30,
    window:{start:19.8,end:21.85,from:19.3,to:22.05}});
  assert.equal(scan.runs.length,1);
  assert(scan.from<=19.8&&scan.to>=21.85&&scan.from>=19.3&&scan.to<=22.05);
});
test('camera classification separates translation from sustained pan and cuts',()=>{
  const initial=new Uint8Array(144*80);
  let seed=5;
  for(let i=0;i<initial.length;i++){seed=(seed*16807)%2147483647;initial[i]=seed%256}
  const camera=new CameraMotion();
  for(let i=0;i<12;i++)camera.read(initial,1440,800);
  assert.equal(camera.result(false).camera,'static');
  for(let i=0;i<30;i++){
    const dx=Math.round(2*Math.sin(i*.4)),dy=Math.round(Math.sin(i*.35));
    const frame=initial.map((_,k)=>initial[k-dx-dy*144]??0);
    const shift=camera.read(frame,1440,800);
    assert(shift.valid);near(shift.x,10*dx,1.3);near(shift.y,10*dy,1.3);
  }
  assert.equal(camera.result(false).camera,'handheld');
  assert.equal(camera.result(true).camera,'broadcast');
  const pan=new CameraMotion();
  for(let dx=0;dx<8;dx++)pan.read(initial.map((_,k)=>initial[k-dx]??0),1440,800);
  assert.equal(pan.result(false).camera,'broadcast');
});
test('handheld measurements are corrected while the overlay stays in the source space',()=>{
  const frames=flying(60).map(f=>{
    const shift={x:22*Math.sin(20*f.t),y:15*Math.cos(21*f.t),valid:true};
    return {...f,shift,points:f.points.map(p=>({...p,x:p.x+shift.x,y:p.y+shift.y}))};
  });
  const scene={camera:'handheld',reliable:true};
  const run=prepare(frames,{...options,scene,fps:60});
  assert(run.corrected);assert.equal(run.contacts.length,8);
  const r=calculate(run);
  near(r.avg.speed,8);near(r.avg.step,1.6);near(r.avg.hipSpeed,8);
  near(run.contacts[0].y,215);near(r.rows[0].shinDeg,90);
  assert.equal(prepare(frames,{...options,scene:{...scene,reliable:false}}).usable,false);
  assert.equal(prepare(frames,{...options,scene,motion:{oblique:true}}).usable,false);
});
test('recording sensors respect orientation, missing data and the selected time window',()=>{
  const phone=phoneMotion({accelerationIncludingGravity:{x:-9.81,y:0,z:0},rotationRate:{alpha:0,beta:0,gamma:1}},true);
  near(phone.tilt,0);near(phone.roll,0);
  assert.equal(phoneMotion({},false),null);
  const levels=motionSummary([0,1,2,3].map(t=>({...phone,t,spin:t?1:120})),1,3);
  assert(!levels.shake);
  assert.equal(motionSummary([]),null);
  const f=body(500,0);
  for(const p of new Set(f.points))p.y+=20;
  const guide=bodyGuide(f.points,1000,260,186,levels);
  near(guide.ground,220);assert(guide.height>0);
  assert.equal(bodyGuide(null,1000,260,186,levels),null);
});
test('AR setup accepts a stable horizontal surface below the phone',()=>{
  const view={transform:{position:{x:3,y:1.15,z:4}}};
  const hit={transform:{position:{x:0,y:0,z:0},matrix:{5:1}}};
  const range=groundSample(view,hit);
  near(range.distance,5);near(range.height,1.15);
  assert.equal(stableRange([range]),null);
  assert.deepEqual(stableRange(Array(12).fill(range)),range);
  hit.transform.matrix[5]=.1;assert.equal(groundSample(view,hit),null);
});

test('the AI measurement report preserves landing, flight, angle and stride definitions',()=>{
  const run=prepare(flying(120),{...options,scene:{camera:'static'}});
  const {data}=calculate(run);
  assert.equal(data.camera,'static');
  assert.equal(data.steps.length,8);assert.equal(data.validIntervals,7);
  near(data.intervalDistanceM,11.2);near(data.intervalDurationS,1.4);
  near(data.stepM,1.6);near(data.strideM,3.2);near(data.strideHz,2.5);
  near(data.contactMs,100);near(data.flightMs,100);
  near(data.steps[0].contactMs,100);near(data.steps[0].flightMs,100);
  assert.equal(data.steps[0].speedMps,null);
  near(data.steps[1].speedMps,8);near(data.steps[1].cadenceHz,5);
  near(data.steps[1].landingKneeDeg,180);near(data.steps[1].swingKneeDeg,180);
  near(data.steps[1].shinDeg,90);near(data.steps[1].trunkDeg,0);
  assert.equal(data.timingReliable,true);
  assert(!('frames' in data));assert(!('points' in data.steps[0]));
});

test('AI step rates exclude rejected intervals but preserve timing without distance scale',()=>{
  const run=prepare(flying(120),{...options,fps:120});
  run.contacts[1].x=run.contacts[0].x;
  const step=calculate(run).data.steps[1];
  assert.equal(step.cadenceHz,null);assert.equal(step.intervalMs,null);
  assert.equal(step.speedMps,null);assert.equal(step.lengthM,null);
  const timed=calculate({...run,usable:false}).data.steps[1];
  near(timed.cadenceHz,5);near(timed.intervalMs,200);
  assert.equal(timed.speedMps,null);assert.equal(timed.lengthM,null);
});
test('unsupported contact times stay absent at both summary and step level',()=>{
  for(const [rate,extra] of [[30,{}],[120,{scene:{changeRatio:.2}}],[120,{approximateTimestamps:true}]]){
    const {data}=calculate(prepare(flying(rate),{...options,fps:rate,...extra}));
    assert.equal(data.contactMs,null);assert.equal(data.flightMs,null);
    assert.equal(data.timingReliable,false);
    assert(data.steps.every(s=>s.contactMs===null&&s.flightMs===null));
  }
});
test('a change in visible size withholds acceleration without removing the speed cross-check',()=>{
  const frames=flying(60);
  for(const f of frames){
    for(const p of new Set(f.points))p.y=100+(p.y-100)*(1+f.t*.12);
  }
  const run=prepare(frames,{...options,fps:60});
  assert.equal(run.perspective,true);
  const {data}=calculate(run);
  assert.equal(data.perspective,true);assert(data.steps.length>=3);
  assert(data.steps.every(s=>s.accelerationMps2===null));
  assert(data.hipSpeedMps>0);
});
import {peakSpeed,kph,formAt,strideAt} from '../projects/sprint-gait-analysis/review.mjs';
test('top speed integrates half a second at capture time, including irregular frame times',()=>{
  const flags={usable:true,hz:60};
  const trace=Array.from({length:61},(_,i)=>{
    const time=(i+Math.sin(i*Math.PI/2)*.3)/60;
    return {time,t:10+time*4,speed:5+time*4};
  });
  const result=peakSpeed(trace,flags);
  near(result.speed,8);near(result.from,12);near(result.to,14);near(kph(result.speed),28.8);
  assert.equal(kph(null),null);
  const spike=trace.map((p,i)=>({...p,speed:i===29?14:7}));
  assert(peakSpeed(spike,flags).speed<7.4);
  assert.equal(peakSpeed(trace.slice(0,27),flags),null);
  for(const issue of ['repeated','approximateTimestamps','perspective','changing']){
    assert.equal(peakSpeed(trace,{...flags,[issue]:true}),null);
  }
  assert.equal(peakSpeed(trace,{...flags,usable:false}),null);
  assert.equal(peakSpeed(trace.filter((_,i)=>i<29||i>31),flags),null);
  trace[30].speed=null;
  assert.equal(peakSpeed(trace,flags),null);
});
test('a moving runner has the same clip peak at three frame rates and either heading',()=>{
  for(const [rate,dir,factor] of [[30,1,1],[120,-1,1],[240,1,8]]){
    const run=prepare(flying(rate,factor,dir),{fps:rate/factor,from:0,to:1.6*factor,ref:200,height:200,factor,mode:'fly'});
    const {data,peak}=calculate(run);
    near(peak.speed,8);near(data.peakHalfSecMps,8);near(data.peakHalfSecKph,28.8);
    near((peak.to-peak.from)/factor,.5);
    near(data.steps[2].strideM,3.2);
  }
});
test('a stride needs two complete intervals and cannot include a block push or missing step',()=>{
  const rows=[.8,1.3,1.6,null,1.8,1.9].map(lengthM=>({lengthM}));
  assert.equal(strideAt(rows,1),null);near(strideAt(rows,2),2.9);
  assert.equal(strideAt(rows,3),null);assert.equal(strideAt(rows,4),null);near(strideAt(rows,5),3.7);
});
function formSample(dir=1,factor=1){
  const frames=[];
  const point=(x,y)=>({x:300+x*dir,y,v:1});
  for(let i=-8;i<=12;i++){
    const f=body(300,i*.01*factor);
    const p=f.points;
    p[23]=p[24]=point((i-5)*2,100);
    p[25]=point(5,150);p[26]=point(5+(i-2)*5,130);
    p[27]=point(0,195);p[28]=point(-10,160);
    p[29]=point(-12,200);p[31]=point(12,200);
    p[30]=point(-15,160);p[32]=point(0,170);
    frames.push(f);
  }
  return {run:{frames,hz:100,fileHz:100/factor,info:{dir,px:200},usable:true,precise:true,factor},mark:{t:0,off:.1*factor,x:300+12*dir,y:200}};
}
test('knee order and support are independent of direction and file slow motion',()=>{
  for(const dir of [-1,1]){
    const {run,mark}=formSample(dir,4);
    const form=formAt(run,mark);
    near(form.kneeGapPct,-5);near(form.passMs,20);near(form.support.t,.2);near(form.anklePct,5);
    near(form.support.thigh,Math.atan2(20,30)*180/Math.PI);near(form.support.heel,-7.5);
    // At support the knee-to-hip and knee-to-ankle vectors are
    // (-20,-30) and (-30,30), mirrored horizontally for opposite travel.
    near(form.support.fold,Math.acos(-300/Math.sqrt(1300*1800))*180/Math.PI);
    const early=formAt(run,{...mark,t:.16});near(early.passMs,-20);
    const simultaneous=formAt(run,{...mark,t:.08});near(simultaneous.passMs,0);
  }
});
test('no grading from an obscured leg, missing toe-off or unreliable timing',()=>{
  const {run,mark}=formSample();
  assert.equal(formAt(run,{...mark,off:null}).support,null);
  assert.equal(formAt({...run,precise:false},mark).passMs,null);
  assert.equal(formAt({...run,changing:true},mark),null);
  assert.equal(formAt({...run,repeated:true},mark),null);
  assert.equal(formAt({...run,manual:true},mark),null);
  run.frames[8].points[26].v=.08;assert.equal(formAt(run,mark),null);
  run.frames[8].points[26].v=1;
  run.frames[8].points[32]=run.frames[8].points[31];assert.equal(formAt(run,mark),null);
});
import {contactMechanics,mechanicsFields} from '../projects/sprint-gait-analysis/mechanics.mjs';
function sequence(dir=1,factor=1,shift=false){
  const frames=[],px=200;
  for(let i=0;i<=20;i++){
    const dx=shift?i*3:0,dy=shift?i*.45:0;
    const pos=(x,y)=>({x:300+x*dir+dx,y:y+dy,v:1});
    const f=body(300,i*.01*factor),p=f.points;
    const x=(i-5)*4,hip=100+(i===5?4:0);
    p[23]=p[24]=pos(x,hip);
    p[11]=p[12]=pos(x+10,hip-50);
    const angleA=25-i*4;
    const angleB=i<=12?-25+7.5*i:65-(i-12)*5;
    const knee=angle=>pos(x+50*Math.sin(angle*Math.PI/180),hip+50*Math.cos(angle*Math.PI/180));
    p[25]=knee(angleA);p[26]=knee(angleB);
    p[27]=pos(0,194);p[29]=pos(-10,200);p[31]=pos(10,200);
    const swingX=i<=10?x-18:2+7.8*(i-10),swingY=i<=10?161:161+3.3*(i-10);
    p[28]=pos(swingX,swingY);p[30]=pos(swingX-10,swingY+6);p[32]=pos(swingX+10,swingY+6);
    f.shift={x:dx,y:dy,valid:true};frames.push(f);
  }
  const run={frames,info:{dir,px},hz:100,fileHz:100/factor,factor,precise:true,usable:true,corrected:shift};
  const mark={...frames[0].points[31],t:0,off:.1*factor};
  const next={...frames[20].points[32],t:.2*factor};
  const analyse=(incoming=200)=>contactMechanics(run,mark,next,null,{contactMs:100,flightMs:100,intervalMs:325},{intervalMs:incoming});
  return {run,mark,next,analyse};
}
test('phase positions, trunk-referenced thigh angle and contact times survive mirroring, slowed files and camera shifts',()=>{
  for(const [dir,factor,shift] of [[1,1,false],[-1,1,false],[-1,4,true],[1,8,true]]){
    const {analyse}=sequence(dir,factor,shift);
    const a=analyse(),v=a.values;
    near(v.landingThighDeg,25);near(v.hipDropPct,2);
    near(v.stanceSharePct,50);near(v.toeSplitDeg,65);
    near(v.toeThighDeg,-15);near(v.toeSwingThighDeg,50);near(v.toeAnklePct,-10);
    near(v.frontThighDeg,65);near(v.frontAxisDeg,65+Math.atan(.2)*180/Math.PI);
    near(v.frontReturnDeg,40);near(v.frontToLandingMs,80);near(v.frontFromToeMs,20);
    near(v.frontKneeHeightPct,-25*Math.cos(65*Math.PI/180));
    near(v.kneeBendDeg,a.touch.knee-a.support.knee);
    near(a.support.frame.t,.05*factor);near(v.toeOffFileS,.1*factor);near(v.frontFileS,.12*factor);
  }
});
test('an incomplete interval, missing frames, or a peak cut off at the boundary withholds recovery without losing toe-off',()=>{
  const {run,analyse}=sequence();
  assert.equal(analyse(null).front,null);
  const old=run.frames[12].points;
  run.frames[12].points=null;
  assert.equal(analyse().front,null);near(analyse().values.toeSplitDeg,65);
  run.frames[12].points=old;
  run.frames[12].points[26].v=.3;
  assert.equal(analyse().front,null);
  run.frames[12].points[26].v=1;
  run.frames[20].points[26]={x:409,y:110,v:1};
  assert.equal(analyse().front,null);
});
test('leg identity errors and missing toe-off cannot be papered over by a nearby position',()=>{
  const {run,mark,analyse}=sequence();
  const p=run.frames.at(-1).points;
  [p[31],p[32]]=[p[32],p[31]];
  assert.equal(analyse().values.frontReturnDeg,null);
  mark.off=null;
  const {values}=analyse();
  assert.equal(values.toeThighDeg,null);assert.equal(values.supportKneeDeg,null);
  near(values.frontThighDeg,65);assert.equal(values.frontFromToeMs,null);
});
test('imprecise recordings suppress times and gaps or changes of perspective prevent spatial comparisons',()=>{
  const {run,analyse}=sequence();
  run.precise=false;
  const {values}=analyse();
  near(values.frontThighDeg,65);near(values.toeSplitDeg,65);
  for(const field of ['frontFromToeMs','frontToLandingMs','stanceSharePct'])assert.equal(values[field],null);
  run.perspective=true;
  assert.equal(analyse().values.hipDropPct,null);assert.equal(analyse().front,null);
  run.perspective=false;
  for(const flag of ['changing','manual','repeated']){
    run[flag]=true;
    const check=analyse().values;
    for(const field of mechanicsFields)assert.equal(check[field],null);
    run[flag]=false;
  }
});
import {groundReference,shinFromGround} from '../projects/sprint-gait-analysis/analysis.mjs';
import {shinVector} from '../projects/sprint-gait-analysis/draw.mjs';

test('shin inclination and rendered line follow the forward ground through roll and mirroring',()=>{
  const ankle={x:54,y:115};
  for(const dir of [1,-1])for(const tilt of [-6,0,4])for(const angle of [42,60,90,112]){
    const rad=tilt*Math.PI/180;
    const theta=angle*Math.PI/180;
    const x=dir*Math.cos(theta),y=-Math.sin(theta);
    const knee={x:ankle.x+60*(x*Math.cos(rad)-y*Math.sin(rad)),y:ankle.y+60*(x*Math.sin(rad)+y*Math.cos(rad))};
    const measured=shinFromGround(ankle,knee,dir,Math.tan(rad));
    near(measured,angle);near(measuredAngle(ankle,knee,dir,'shin',Math.tan(rad)),angle);
    const line=shinVector(measured,dir);near(line.x,x);near(line.y,y);near(Math.hypot(line.x,line.y),1);
  }
  assert.equal(shinVector(null,1),null);
  assert.equal(shinFromGround(ankle,ankle,1),null);
  assert.equal(shinFromGround(ankle,{x:60,y:127},1),null);
});
test('each step uses the initial touchdown sample, independently of foot pitch and subsequent frames',()=>{
  const run=prepare(flying(),{...options,mode:'standing'});
  const [c]=run.contacts,frame=run.frames.find(f=>f.t===c.t);
  const p=frame.points,side=c.side;
  const ankle=p[27+side];
  p[25+side]={x:ankle.x+40,y:ankle.y-40,v:1};
  const first=calculate(run);
  near(first.rows[0].shinDeg,45);near(first.shins[0].angle,45);
  p[29+side]={x:ankle.x-10,y:ankle.y-20,v:1};
  p[31+side]={x:c.x+4,y:c.y+5,v:1};
  const later=run.frames[run.frames.indexOf(frame)+1];
  later.points[25+side]={x:ankle.x-35,y:ankle.y-40,v:1};
  near(calculate(run).rows[0].shinDeg,45);
  p[25+side].v=.01;
  assert.equal(calculate(run).rows[0].shinDeg,null);
  p[25+side].v=1;
  p[32-side]={...p[31+side]};
  assert.equal(calculate(run).rows[0].shinDeg,null);
});
test('registered landings estimate track slope with a labelled level fallback and manual override',()=>{
  const run={info:{px:200}};
  const line=[0,170,340,510,680].map(x=>({x,y:200+.06*x}));
  assert.equal(groundReference(run,line.slice(0,2)).source,'level');
  near(groundReference(run,line).slope,.06);
  line[2].y+=35;near(groundReference(run,line).slope,.06);
  assert.equal(groundReference({...run,changing:true},line).source,'level');
  assert.equal(groundReference({...run,markedSlope:0},line).source,'marked');
  assert.equal(groundReference(run,[]).source,'level');
  const manual=prepare([],{...options,manual:true,mode:'blocks'});
  manual.contacts=[{t:.1,x:500,y:160,shin:{a:{x:500,y:150},b:{x:455,y:105}}},{t:.3,x:360,y:160}];
  const initial=calculate(manual);near(initial.rows[0].shinDeg,45);assert.equal(initial.shinDir,-1);
  manual.markedSlope=.1;
  const edited=calculate(manual);near(edited.rows[0].shinDeg,45-Math.atan(.1)*180/Math.PI);
  assert.equal(edited.data.shinReference,'marked');
  assert.equal(edited.shins[0].angle,edited.rows[0].shinDeg);
  assert.equal(edited.rows[1].shinDeg,null);
});
import {shinBars} from '../projects/sprint-gait-analysis/draw.mjs';

test('time bars keep the true angle, direction and touchdown despite missing contacts or a different trim',()=>{
  const samples=[{t:2,value:40},{t:2.2,value:null},{t:2.45,value:90},{t:2.7,value:113},{t:3,value:76}];
  for(const dir of [1,-1]){
    for(const [from,to] of [[2,3],[1,8]]){
      const bars=shinBars(samples,from,to,dir);
      assert.deepEqual(bars.map(b=>b.index),[0,2,3,4]);
      for(const b of bars){
        const {t,value}=samples[b.index];
        near(b.pos*(to-from)+from,t);
        near(Math.atan2(-Math.sin(b.rotation),dir*Math.cos(b.rotation))*180/Math.PI,value);
        assert(b.span>0&&b.edge>=0);
      }
    }
  }
  assert.deepEqual(shinBars(samples,2,2,1),[]);
  assert.deepEqual(shinBars(samples,2.1,2.3,1),[]);
});

test('one centimetre at 186 cm changes only spatial quantities and their derivatives for fixed contacts',()=>{
  const run=prepare(flying(),{...options,height:186,ref:null});
  const first=calculate(run);
  near(first.checks.scaleChangePerCmPct,100/186);
  near(first.checks.scaleHeightPx,200);
  near(first.checks.poseHeightP10Px,200);near(first.checks.poseHeightP90Px,200);
  assert.equal(first.checks.switchToPoseScalePct,null);
  run.height=187;
  const second=calculate(run);
  for(const key of ['stepM','strideM','intervalDistanceM','speedMps','hipSpeedMps','peakHalfSecMps']){
    near(second.data[key]/first.data[key],187/186);
  }
  for(const key of ['cadenceHz','contactMs','flightMs','intervalDurationS']){
    near(second.data[key],first.data[key]);
  }
});

test('a shared scale error is invisible to the foot and hip comparison even with perfectly stable poses',()=>{
  const auto=calculate(prepare(flying(),{...options,ref:null}));
  const marked=calculate(prepare(flying(),{...options,ref:210}));
  near(marked.checks.switchToPoseScalePct,5);
  near(marked.checks.hipStepDifferencePct,0);
  near(auto.checks.hipStepDifferencePct,0);
  near(auto.data.speedMps/marked.data.speedMps,1.05);
  near(auto.data.stepM/marked.data.stepM,1.05);
  near(auto.data.intervalDistanceM/marked.data.intervalDistanceM,1.05);
  near(auto.data.peakHalfSecMps/marked.data.peakHalfSecMps,1.05);
});

test('scale checks omit unsupported comparisons for manual, incomplete or moving views',()=>{
  const manual=prepare([],{...options,manual:true});
  manual.contacts=[{t:.1,x:50,y:200},{t:.3,x:210,y:200}];
  const check=calculate(manual).checks;
  near(check.scaleHeightPx,200);
  assert.equal(check.poseHeightP10Px,null);
  assert.equal(check.poseHeightP90Px,null);
  assert.equal(check.switchToPoseScalePct,null);
  assert.equal(check.hipStepDifferencePct,null);
  const pan=calculate(prepare(flying(),{...options,pan:true})).checks;
  assert.equal(pan.scaleHeightPx,null);assert.equal(pan.scaleChangePerCmPct,null);
  assert.equal(pan.hipStepDifferencePct,null);assert.equal(pan.switchToPoseScalePct,null);
  const run=prepare(flying(),options);
  run.contacts.splice(3,3);
  assert.equal(calculate(run).checks.hipStepDifferencePct,null);
});
import {stepAtPoint} from '../projects/sprint-gait-analysis/draw.mjs';

test('a tap on an inclined shin near a neighbouring landing follows that shin, with timeline fallback',()=>{
  const points=[{t:.3,value:45},{t:.5,value:90}];
  const bars=shinBars(points,0,1,1).map(bar=>({...bar,length:24}));
  assert.equal(stepAtPoint(bars,100,46,-16,1),0);
  assert.equal(stepAtPoint(bars,100,50,-16,0),1);
  assert.equal(stepAtPoint(bars,100,30,-1,1),0);
  assert.equal(stepAtPoint(bars,100,90,-28,1),1);
  const left=shinBars(points,0,1,-1).map(bar=>({...bar,length:24}));
  assert.equal(stepAtPoint(left,100,14,-16,1),0);
  assert.equal(stepAtPoint([],100,14,-16,1),1);
});

import {playbackHint} from '../projects/sprint-gait-analysis/playback.mjs';
import {gateComparison} from '../projects/sprint-gait-analysis/report.mjs';

function slowCrouch(dir=1,kind='blocks'){
  return Array.from({length:34},(_,i)=>{
    const x=110+Math.max(0,i-8)*13;
    if(i>26)return {t:i*.16,points:null};
    const f=body(dir>0?x:350-x,i*.16,i<11?kind:'fly');
    f.width=350;
    return f;
  });
}
test('a slowed crouching start is found before a portrait exit without assuming a rate',()=>{
  for(const kind of ['blocks','three'])for(const dir of [1,-1]){
    const f=slowCrouch(dir,kind);
    const scan=suggestRun(f,{...scanOptions,duration:5.5,interval:.16});
    assert.equal(scan.runs?.length,1);assert.equal(scan.kind,kind);
    assert.equal(scan.slowStart,true);assert.equal(scan.dir,dir);
    assert(scan.from<1.28&&scan.to>3.5&&scan.to<4.2);
    assert(scan.preview>scan.from&&scan.preview<=1.28);
    assert.equal(scan.factor,undefined);
  }
});
test('a walk, crouch alone, missing hands, cut, crowd or pan cannot confirm a slow launch',()=>{
  const clip=slowCrouch();
  const missing=slowCrouch();
  for(const f of missing)if(f.points)for(const j of [15,16])f.points[j].v=.05;
  for(const [frames,scene] of [
    [slowCrouch(1,'standing')],[clip.slice(0,12)],[missing],[clip,{cuts:[1.86]}],
    [clip.map(f=>({...f,multiple:true}))],[clip,{pan:true}]
  ])assert.equal(suggestRun(frames,{...scanOptions,scene}).from,undefined);
});

function editedFile(audioRate,videoRate=1,version=0,audioDuration=600){
  const u32=x=>{const b=Buffer.alloc(4);b.writeUInt32BE(x);return b};
  const box=(name,...data)=>{
    const b=Buffer.concat(data);
    return Buffer.concat([u32(b.length+8),Buffer.from(name),b]);
  };
  const time=x=>version?Buffer.concat([u32(0),u32(x)]):u32(x);
  const track=(name,rate,duration)=>box('trak',
    box('edts',box('elst',u32(version<<24),u32(1),time(duration),time(0),u32(rate*65536))),
    box('mdia',box('hdlr',u32(0),u32(0),Buffer.from(name))));
  return new Blob([box('ftyp',Buffer.from('qt  ')),box('mdat',Buffer.alloc(32)),
    box('moov',track('vide',videoRate,600),track('soun',audioRate,audioDuration))]);
}
test('a single matching audio edit is a hint, independent of file fps or decoder',async()=>{
  for(const v of [0,1])for(const rate of [2,4,8]){
    assert.equal(await playbackHint(editedFile(1/rate,1,v)),rate);
  }
  for(const file of [editedFile(1),editedFile(0),editedFile(.25,.25),editedFile(.25,1,1,300),
    new Blob([Buffer.from('000000006d6f6f76','hex')]),editedFile(.25).slice(0,110)])
    assert.equal(await playbackHint(file),undefined);
});

test('visible descent before a stable forefoot plant is excluded at high frame rates',()=>{
  const frames=flying(120,4);
  for(const f of frames){
    const t=f.t/4;
    if(t>=.175&&t<.2)f.points[32]=f.points[30]={x:335,y:192+240*(t-.175),v:1};
  }
  const contacts=findContacts(inspect(frames,200),4);
  assert.equal(contacts.length,8);
  assert(contacts[1].t/4>=.2-1/120&&contacts[1].t/4<=.2);
});

test('compare identical gate and video windows, including reversal and slow playback',()=>{
  for(const [dir,factor] of [[1,1],[-1,4]]){
    const run=prepare(flying(120,factor,dir),{...options,fps:120/factor,factor,to:1.6*factor,height:210});
    const old=calculate(run).data;
    const {metrics:m}=gateComparison(run,{metres:8,seconds:1,entry:.25*factor,exit:1.25*factor,trial:1/1.05});
    near(m.gateVideoTravelPx,800);near(m.gateVideoTimeS,1);near(m.gateTimeDeltaMs,0);
    near(m.gateVideoDistanceM,8.4);near(m.gateDistanceDeltaPct,5);
    near(m.gateSpeedMps,8);near(m.gateVideoSpeedMps,8.4);near(m.gateSpeedDeltaPct,5);
    near(m.gateScaleMultiplier,1/1.05);near(m.trialDistanceM,8);near(m.trialSpeedDeltaPct,0);
    assert.deepEqual(calculate(run).data,old);
  }
});
test('gate checks refuse hidden endpoints, unsafe scales and implausible timing for calibration',()=>{
  const run=prepare(flying(),options),pair={metres:8,seconds:1,entry:.25,exit:1.25,trial:1.05};
  for(const fields of [{entry:.251},{exit:.2},{seconds:0},{metres:NaN}])
    assert.equal(gateComparison(run,{...pair,...fields}).metrics,undefined);
  for(const fields of [{changing:true},{manual:true},{usable:false}])
    assert.equal(gateComparison({...run,...fields},pair).metrics,undefined);
  for(const fields of [{approximateTimestamps:true},{repeated:true},{perspective:true}]){
    const {metrics,warning}=gateComparison({...run,...fields},pair);
    assert(warning);assert.equal(metrics.gateScaleMultiplier,null);assert.equal(metrics.trialSpeedMps,undefined);
  }
  const {metrics,warning}=gateComparison(run,{...pair,seconds:1.1});
  assert(warning);near(metrics.gateTimeDeltaMs,-100);
  near(metrics.gateDistanceDeltaPct,0);near(metrics.gateSpeedDeltaPct,10);
  assert.equal(metrics.gateScaleMultiplier,null);
});

import {movementClues,chooseRate,decide,runners,evidenceFor,refineRate} from '../projects/sprint-gait-analysis/screening.mjs';
import {playbackInfo} from '../projects/sprint-gait-analysis/playback.mjs';

test('a set and matching leg exchanges support quarter speed without edit metadata',()=>{
  const frames=slowCrouch().filter(f=>f.points);
  for(const [i,f] of frames.entries()){
    if(i<11)for(const ear of [7,8])f.points[ear]={x:f.points[11].x+12,y:81,v:1};
    if(i>10)f.points[27].x+=i%6<3?55:0;
  }
  const clues=movementClues(frames);
  assert(clues.low);assert(clues.launch>1.5&&clues.launch<2.6);
  near(clues.cycle,.96);
  assert.deepEqual(chooseRate(clues,{slow:true}),{factor:4,source:'motion',uncertain:false});
  assert.equal(chooseRate(clues,{edit:4}).source,'edit');
  assert.equal(chooseRate(clues,{capture:true}).factor,1);
});

test('file fps and isolated slow movement cannot set a confident playback rate',()=>{
  const ai={playback:'4',evidence:'strong'};
  assert.equal(chooseRate({fps:240}).factor,1);
  assert.equal(chooseRate({launch:2.1},{slow:true}).uncertain,true);
  assert.equal(chooseRate({speed:1},{ai}).uncertain,true);
  assert.equal(chooseRate({speed:4,cycle:.5,consistent:true,highFeet:8,cycles:4},{ai}).factor,1);
  assert.equal(chooseRate({launch:2.1,cycle:.5,consistent:true},{slow:true}).uncertain,true);
  assert.equal(chooseRate({launch:2.1,cycle:1,low:true},{variable:true}).uncertain,true);
  assert.equal(chooseRate({cycle:.48,consistent:false,highFeet:4,speed:2.1},{ai:{playback:'2',evidence:'strong'}}).factor,2);
});

function legCycles(factor){
  const frames=flying(120,factor);
  for(const [i,f] of frames.entries()){
    const s=Math.floor(i/24)%2;
    if(i%24<11)f.points[27+s]={x:f.points[23].x+55,y:165,v:1};
  }
  return frames;
}

test('repeated upright leg changes recover half, quarter and eighth speed and check sparse estimates',()=>{
  for(const factor of [1,2,4,8]){
    const frames=legCycles(factor),clues=movementClues(frames);
    near(clues.cycle,.2*factor);
    assert.equal(chooseRate(clues).factor,factor);
    assert.equal(refineRate(frames,{source:'normal',factor:1}).factor,factor);
    assert.equal(refineRate(frames,{source:'manual',factor:2}).factor,2);
    assert.equal(refineRate(frames,{source:'variable',factor:1,uncertain:true}).uncertain,true);
  }
  assert.equal(refineRate(legCycles(1),{source:'motion',factor:2}).factor,1);
});

test('group choices are ordered across the preview and the default payload excludes images and names',()=>{
  const frames=Array.from({length:20},(_,i)=>{
    const f=body(500+i*10,i*.15);
    const people=runners([f.points,f.points,body(180+i*10,i*.15).points],260);
    assert.equal(people.length,2);
    return {...f,people,thumb:'private_pixels',multiple:true};
  });
  const run={kind:'blocks',from:0,to:3,preview:.2,multiple:true,camera:'static'};
  const scan=evidenceFor(frames,run,{fps:30,file:'private_filename'});
  assert.equal(scan.body.samples.length,12);
  assert(!JSON.stringify(scan.body).includes('private'));
  assert(scan.body.samples.every((s,i)=>s.people.length===2&&s.people.every(p=>p.length===28&&p.every(Number.isInteger))&&(!i||s.ms>scan.body.samples[i-1].ms)));
  const result=decide(run,scan,{}, {runners:'single',camera:'handheld',phase:'transition',start:'fly'});
  assert(result.multiple);assert.equal(result.camera,'handheld');assert.equal(result.phase,'transition');
  assert.equal(result.targets.length,2);assert(result.targets[0].x<result.targets[1].x);
  assert(!JSON.stringify(result).includes('private'));
});

test('the AI pre-scan distinguishes a crouched start, upright running and a moving camera',()=>{
  const run={kind:'fly',camera:'static'},context={clues:{low:true}};
  for(const start of ['blocks','three']){
    const result=decide(run,context,{}, {runners:'single',camera:'static',phase:'acceleration',start});
    assert.equal(result.kind,start);assert.equal(result.phase,'acceleration');
  }
  const standing=decide(run,{clues:{}},{},{start:'standing',camera:'handheld'});
  assert.equal(standing.kind,'standing');assert.equal(standing.camera,'handheld');
  const fly=decide({...run,pan:true},{clues:{}},{},{phase:'upright',start:'fly',camera:'static'});
  assert.equal(fly.camera,'broadcast');assert.equal(fly.phase,'upright');
  const unsafe=prepare(flying(),{...options,suggested:fly.camera});
  assert(!unsafe.usable);assert.equal(calculate(unsafe).data.speedMps,null);
});

test('a detected start survives a missing set frame without inventing movement time, and can be overridden',()=>{
  const frames=flying(),settings={...options,proposed:'blocks'};
  const auto=prepare(frames,settings);
  assert.equal(auto.start.kind,'blocks');assert.equal(auto.start.t,null);
  assert.equal(auto.phase,'acceleration');assert.equal(calculate(auto).split,null);
  assert.equal(prepare(frames,{...settings,mode:'fly'}).start.kind,'fly');
  assert.equal(prepare(frames,{...settings,focused:true}).start.kind,'fly');
});

test('variable playback retains positions, hides times, and prevents speed and gate estimates',()=>{
  const timing={factor:1,source:'variable',uncertain:true};
  const run=prepare(flying(),{...options,timing});
  const result=calculate(run);
  assert.equal(result.rows.length,8);assert(result.rows.some(r=>r.shinDeg!=null));
  assert.equal(result.data.fps,null);assert.equal(result.data.speedMps,null);
  assert.equal(result.data.cadenceHz,null);assert.equal(result.path.length,0);
  assert.equal(result.data.intervalDurationS,null);assert.equal(result.peak,null);
  for(const r of result.rows)for(const key of ['timeS','speedMps','cadenceHz','intervalMs','contactMs','flightMs','kneePassMs'])
    assert.equal(r[key],null,key);
  assert.match(gateComparison(run,{}).error,/file speed/);
});

test('multiple playback rates on a media track are flagged before tracking',async()=>{
  const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b};
  const box=(name,...parts)=>{
    const content=Buffer.concat(parts);
    return Buffer.concat([u32(8+content.length),Buffer.from(name),content]);
  };
  const make=rate=>new Blob([box('moov',box('trak',box('mdia',box('hdlr',u32(0),u32(0),Buffer.from('vide'))),
    box('edts',box('elst',u32(0),u32(2),u32(600),u32(0),u32(65536),u32(400),u32(600),u32(rate*65536)))))]);
  assert.equal((await playbackInfo(make(.25))).variable,true);
  assert.equal(await playbackInfo(make(1)),undefined);
});
