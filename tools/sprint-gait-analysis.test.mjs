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
import {suggestRun} from '../projects/sprint-gait-analysis/prescan.mjs';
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
