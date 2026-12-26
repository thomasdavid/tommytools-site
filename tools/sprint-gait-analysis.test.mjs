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
