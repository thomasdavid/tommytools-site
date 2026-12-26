import {inspect,quantile,startPosture,clamp} from './analysis.mjs?v=9';

// Visit the entire recording, even when it is longer than the tracking budget.
// Count changed pixels on small thumbnails. No pose inference or full-size
// frame storage is needed to discard still footage.
export function sweepTimes(duration,fps,native){
  const n=Math.max(2,Math.min(native?120:320,Math.ceil(duration/(native?.25:.16))));
  const end=Math.max(0,duration-.55/fps);
  return Array.from({length:n+1},(_,i)=>end*i/n);
}

export function activityWindows(changes,{duration,native=false}){
  if(!changes.length)return [];
  const interval=duration/changes.length;
  const levels=changes.map(x=>x.level);
  // A low floor keeps distant runners. Raise it when a noisy scene has a
  // distinct burst above its usual background, e.g. people in the stands.
  const floor=quantile(levels,.25),peak=quantile(levels,.97);
  const threshold=Math.max(.0012,peak>floor*2.5?Math.min(.018,floor*1.65):0);
  const spans=[];
  for(const item of changes){
    if(item.level<threshold)continue;
    const prev=spans.at(-1);
    if(!prev||item.from-prev.end>Math.max(.42,interval*1.2)){
      spans.push({start:item.from,end:item.to,count:1,strength:item.level});
    }else{
      prev.end=item.to;prev.count++;prev.strength+=item.level;
    }
  }
  // Reject isolated flashes. For very long clips a whole pass may fall
  // between just two thumbnails, so retain those for pose verification.
  const candidates=spans.filter(s=>s.count>=2||interval>.45);
  return candidates.map((s,i)=>{
    const prior=candidates[i-1],next=candidates[i+1];
    const from=Math.max(0,s.start-Math.max(.56,interval),prior?(prior.end+s.start)/2:0);
    const to=Math.min(duration,s.end+Math.max(.2,interval*.6),next?(s.end+next.start)/2:duration);
    return {...s,from,to,score:Math.min(3,s.end-s.start)*Math.min(.04,s.strength/s.count)};
  }).sort((a,b)=>b.score-a.score).slice(0,native?4:6).sort((a,b)=>a.from-b.from);
}

// Spread the limited pose samples over promising sections, reserving a
// minimum for each. The two adjacent images at each time locate small runners.
export function planChecks(windows,fps,native){
  if(!windows.length)return {plan:[],times:[]};
  const budget=native?36:64;
  const plan=windows.map(w=>({...w,n:Math.min(7,Math.ceil((w.to-w.from)/.15))}));
  let left=budget-plan.reduce((sum,w)=>sum+w.n,0);
  while(left-->0){
    const longest=plan.reduce((a,b)=>(b.to-b.from)/b.n>(a.to-a.from)/a.n?b:a);
    if((longest.to-longest.from)/longest.n<=.16)break;
    longest.n++;
  }
  const times=[];
  for(const w of plan){
    w.interval=(w.to-w.from)/w.n;
    w.first=times.length;
    for(let i=0;i<w.n;i++){
      const t=w.from+i*w.interval;
      times.push(t,t+Math.min(w.interval*.75,Math.max(1.15/fps,.034)));
    }
  }
  return {plan,times};
}

// Work in body heights per second. Split pauses and reversals even if there
// was continuous background motion throughout the recording.
function passes(group,px,interval,factor){
  const legs=group.slice(1).map((b,i)=>{
    const a=group[i],dt=b.t-a.t;
    return dt>0?(b.hip.x-a.hip.x)/px*factor/dt:0;
  });
  const spans=[];
  for(let i=0;i<legs.length;i++){
    const v=legs[i];
    if(Math.abs(v)<1.25)continue;
    const last=spans.at(-1),dir=Math.sign(v);
    if(last&&dir===last.dir&&group[i].t-group[last.b].t<=Math.max(.23*factor,interval*1.1)){
      last.b=i+1;last.hits++;
    }else spans.push({a:i,b:i+1,dir,hits:1});
  }
  const found=[];
  for(const span of spans){
    let {a,b,dir,hits}=span;
    if(hits<2)continue;
    const distance=(group[b].hip.x-group[a].hip.x)*dir/px;
    if(distance<.92 || distance*factor/(group[b].t-group[a].t)<1.35)continue;
    // Include the first slower movement out of set, but not a long walk-in.
    while(a>0&&group[span.a].t-group[a-1].t<=.48*factor&&dir*legs[a-1]>.22)a--;
    const start=group[a],end=group[b];
    const still=group.slice(0,a+1).filter(p=>start.t-p.t<.8*factor&&Math.abs(p.hip.x-start.hip.x)<.12*px);
    const kind=still.length>=2?startPosture(still,px).kind:'fly';
    found.push({start:start.t,end:end.t,dir,kind,distance,preview:kind==='fly'?group[Math.round((a+b)/2)].t:start.t});
  }
  return found;
}

// A following camera can keep the hips almost still in the image. Look for
// repeated foot lift and changes in leg separation, never for camera motion
// alone. This fallback only proposes a section, not contact times or speed.
function legPasses(group,px,pan,interval,factor){
  const bouts=[];
  for(const f of group){
    const [l,r]=f.points.slice(27,29);
    if(Math.min(l.v,r.v)<.45||Math.abs(l.y-r.y)<px*.105)continue;
    if(!bouts.length||f.t-bouts.at(-1).at(-1).t>Math.max(pan?.7:1.2,interval*2.5)*factor)bouts.push([]);
    bouts.at(-1).push({t:f.t,x:f.hip.x,spread:Math.abs(l.x-r.x)/px});
  }
  const found=[];
  for(const bout of bouts){
    const a=bout[0],b=bout.at(-1),travel=(b.x-a.x)/px;
    if(bout.length<4||b.t-a.t<.4*factor||(!pan&&Math.abs(travel)<.9))continue;
    const wide=bout.filter(f=>f.spread>.24);
    if(wide.length<2||!bout.some(f=>f.spread<.18))continue;
    const pad=(pan?.25:.55)*factor;
    found.push({start:Math.max(group[0].t,a.t-pad),end:Math.min(group.at(-1).t,b.t+pad),
      distance:Math.abs(travel),preview:bout[Math.floor(bout.length/2)].t,dir:Math.sign(travel),tentative:true});
  }
  return found;
}

// A slowed, low start may never reach the normal speed threshold before
// the athlete leaves a portrait shot. Require a still set, hands lifting
// and sustained travel. These cues locate a launch, not its playback rate.
function slowLaunch(group,px,interval){
  const ground=f=>Math.max(...f.points.slice(29,33).filter(p=>p.v>.35).map(p=>p.y));
  const planted=(f,floor)=>Number.isFinite(floor)&&f.hip.y-f.shoulder.y<.15*px&&
    f.points.slice(15,17).some(p=>p.v>.4&&p.y>floor-.12*px);
  for(let i=2;i<group.length-4;i++){
    const set=group[i],before=group.slice(i-2,i+1);
    if(!before.every(f=>planted(f,ground(f)))||set.t-before[0].t>Math.max(.7,interval*2.6))continue;
    const xs=before.map(f=>f.hip.x);
    if(Math.max(...xs)-Math.min(...xs)>.055*px)continue;
    const next=group.slice(i+1).find(f=>Math.abs(f.hip.x-set.hip.x)>.12*px);
    if(!next||next.t-set.t>Math.max(1.05,interval*3))continue;
    const dir=Math.sign(next.hip.x-set.hip.x);
    let lifted=0,hits=0,end=set;
    for(const f of group.slice(i+1)){
      const step=dir*(f.hip.x-end.hip.x)/px;
      if(step<-.056||step>.7||f.t-set.t>6.5)break;
      if(step>.026)hits++;
      const floor=ground(f);
      if(Number.isFinite(floor)&&!planted(f,floor)&&f.points.slice(15,17).some(p=>p.v>.4&&p.y<floor-.25*px))lifted++;
      end=f;
      // Stop at the outgoing edge. A last fragment of a leg can be
      // mistaken for a new pose after the runner has already left.
      if((dir>0?f.width-f.hip.x:f.hip.x)<.14*px)break;
    }
    const distance=dir*(end.hip.x-set.hip.x)/px,dt=end.t-set.t;
    if(hits<4||lifted<2||distance<.72||dt<1.1||distance/dt>1.15)continue;
    return {start:set.t,end:end.t,dir,kind:startPosture(before,px).kind,
      distance,preview:set.t,slowStart:true};
  }
}

export function suggestRun(frames,{duration,fps,limit,interval,scene={},window:win,factor=1}){
  const crowd=frames.filter(f=>f.multiple);
  const multiple=crowd.length>=2;
  const pan=!!scene.pan;
  const cuts=scene.cuts||[];
  const result={pan,camera:scene.camera,multiple,preview:multiple?crowd[0].t:null};
  const {samples}=inspect(frames);
  const px=quantile(samples.filter(p=>p.stature>p.height*.11).map(p=>p.stature));
  if(!px||samples.length<3)return result;
  const groups=[];
  for(const f of samples){
    const torso=Math.hypot(f.shoulder.x-f.hip.x,f.shoulder.y-f.hip.y);
    if(f.stature?(f.stature<.68*px||f.stature>1.4*px):(torso<.16*px||torso>.44*px))continue;
    const prev=groups.at(-1)?.at(-1),dt=prev&&f.t-prev.t;
    if(!prev||dt>Math.max(.55*factor,interval*2.8)||cuts.some(t=>t>prev.t&&t<=f.t)||
       Math.abs(f.hip.x-prev.hip.x)>px*(.32+8*dt/factor)||Math.abs(f.hip.y-prev.hip.y)>.48*px)groups.push([]);
    groups.at(-1).push(f);
  }
  const bursts=[];
  for(const group of pan?[]:groups){
    for(const pass of passes(group,px,interval,factor)){
      const prev=bursts.at(-1);
      // A missed pose can split one pass. Never bridge a cut, direction
      // change, idle gap, or separate thumbnail window.
      if(prev&&prev.dir===pass.dir&&pass.start-prev.end<=Math.max(.55*factor,interval*2.5)&&
          !cuts.some(t=>t>prev.end&&t<=pass.start)){
        prev.end=pass.end;prev.distance+=pass.distance;
      }else bursts.push(pass);
    }
  }
  if(!bursts.length&&!pan&&!multiple&&factor===1){
    for(const group of groups){
      const launch=slowLaunch(group,px,interval);
      if(launch)bursts.push(launch);
    }
  }
  if(!bursts.length)bursts.push(...groups.flatMap(g=>legPasses(g,px,pan,interval,factor)));
  const runs=[];
  for(const [i,p] of bursts.entries()){
    const before=cuts.filter(t=>t<=p.start).at(-1)??0,after=cuts.find(t=>t>p.end)??duration;
    const lower=Math.max(before,win?.from??0,i?(bursts[i-1].end+p.start)/2:0);
    const upper=Math.min(after,win?.to??duration,bursts[i+1]?(p.end+bursts[i+1].start)/2:duration);
    // Recover entry/exit when small or crouched runners temporarily disappear
    // from the pose pass. Keep the start posture and the final toe-off.
    const short=!p.slowStart&&win&&bursts.length===1&&win.end-win.start<=3.3*factor;
    const start=short?Math.min(win.start,p.start):p.start;
    const end=short?Math.max(win.end,p.end):p.end;
    const lead=Math.max(interval*1.35,(p.kind==='fly'?.18:.44)*factor);
    const tail=p.slowStart?1/fps:Math.max(.14*factor,interval);
    const from=Math.max(lower,Math.floor((start-Math.min(lead,limit/fps*.22))*fps)/fps);
    const tailEnd=Math.ceil((end+tail)*fps)/fps;
    const wanted=upper===duration&&duration-tailEnd<1/fps?duration:Math.min(upper,tailEnd);
    const to=Math.min(wanted,from+limit/fps);
    if(to-from<.25)continue;
    runs.push({...result,from,to,limited:wanted-to>.5/fps,distance:p.distance,tentative:p.tentative,slowStart:p.slowStart,
      kind:multiple||pan?undefined:p.kind,dir:multiple||pan?undefined:p.dir,
      preview:clamp(result.preview??p.preview,from,to-.05)});
  }
  if(!runs.length)return result;
  return {...runs.reduce((a,b)=>a.distance>=b.distance?a:b),runs,several:runs.length>1};
}
