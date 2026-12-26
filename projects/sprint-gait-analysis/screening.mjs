import {inspect,quantile,poseAngles,clamp} from './analysis.mjs?v=9';

const starts=['blocks','three','standing'];
const rates=[1,2,4,8];
const span=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const usable=p=>p&&p.v>=.38&&Number.isFinite(p.x)&&Number.isFinite(p.y);

// Ignore duplicate pose boxes, distant spectators and faces. Keep the whole
// field in view when counting people even if the runner crop is tighter.
export function runners(poses,height){
  const keep=[];
  for(const p of poses){
    if(![11,12,23,24].every(i=>usable(p[i])))continue;
    const torso=span(p[11],p[23]);
    if(torso<.036*height||keep.some(q=>{
      const other=span(q[11],q[23]),size=Math.max(torso,other);
      return span(p[23],q[23])<.6*Math.min(torso,other)||
        Math.abs(p[23].x-q[23].x)<.5*size&&Math.abs(p[23].y-q[23].y)<1.25*size;
    }))continue;
    keep.push(p);
  }
  return keep.slice(0,4);
}

function marker(p,frame){
  const x=(p[23].x+p[24].x)/2,y=(p[23].y+p[24].y)/2;
  const foot=p.slice(27,33).filter(usable);
  if(!foot.length)return null;
  const floor=Math.max(...foot.map(f=>f.y));
  const size=2.08*(floor-y);
  const torso=span(p[11],p[23]);
  if(size<frame.height*.08||size>frame.height*1.35||size<torso*1.9||size>torso*5||
    floor>frame.height*1.01||Math.min(x,frame.width-x)<size*.18)return null;
  return {x:x/frame.width,y:y/frame.height,floor:floor/frame.height,size:size/frame.height,upright:y-p[11].y>size*.15};
}

// Estimate file time between alternating leg extensions. Use separation,
// not left/right identity, since the pose model can swap the legs.
export function movementClues(frames){
  const info=inspect(frames);
  const px=info.estimate??quantile(info.samples.map(s=>s.stature));
  if(!px)return {};
  const samples=info.samples.filter(f=>!f.stature||f.stature>.68*px&&f.stature<1.38*px);
  if(samples.length<4)return {};
  const first=samples[0],last=samples.at(-1),d=info.dir;
  const travel=Math.abs(last.hip.x-first.hip.x)/px;
  const speed=travel/(last.t-first.t);
  const lean=samples.filter(f=>f.stature).map(f=>poseAngles(f.points,d)?.lean).filter(v=>v>=-30&&v<85);
  const n=Math.max(2,Math.ceil(lean.length/4));
  const early=quantile(lean.slice(0,n)),late=quantile(lean.slice(-n));
  let set=null,cross=null,lowHands=0,highFeet=0;
  const peaks=[];
  let wide=null;
  for(const f of samples){
    const p=f.points,shoes=p.slice(29,33).filter(usable);
    const floor=shoes.length?Math.max(...shoes.map(q=>q.y)):null;
    const hands=floor==null?0:p.slice(15,17).filter(q=>usable(q)&&q.y>floor-.12*px).length;
    if(hands&&f.stature&&floor-f.hip.y>.25*px&&f.hip.y-f.shoulder.y<.15*px&&Math.abs(f.hip.x-first.hip.x)<.16*px){
      set=f;lowHands++;
    }
    if(set&&!cross&&(f.hip.x-set.hip.x)*d>=px*.75)cross=f;
    const [a,b]=p.slice(27,29);
    if(!usable(a)||!usable(b))continue;
    if(Math.abs(a.y-b.y)>.09*px)highFeet++;
    const gap=Math.abs(a.x-b.x)/px;
    if(gap<.15)wide=null;
    if(gap<.21)continue;
    if(!wide){wide={gap,t:f.t};peaks.push(wide)}
    else if(gap>wide.gap){wide.gap=gap;wide.t=f.t}
  }
  const intervals=peaks.slice(1).map((u,i)=>u.t-peaks[i].t).filter(t=>t>.115&&t<3.6);
  const cycle=quantile(intervals),launch=lowHands>=2&&cross&&cross.t>set.t?cross.t-set.t:null;
  const period=quantile(samples.slice(1).map((f,i)=>f.t-samples[i].t));
  const consistent=cycle>period*2.35&&intervals.filter(t=>Math.abs(t-cycle)<.28*cycle).length>=Math.max(2,intervals.length*.7);
  const phase=early>30&&late<19&&lean.length>=5?'transition':lowHands>=2||early>30&&late>19?'acceleration':'upright';
  return {cycle,launch,consistent,cycles:intervals.length,highFeet,travel,speed,phase,low:lowHands>=2,px};
}

function rateVote(duration,typical){
  if(!(duration>0))return null;
  const ratio=duration/typical;
  const best=rates.reduce((a,b)=>Math.abs(Math.log(ratio/a))<Math.abs(Math.log(ratio/b))?a:b);
  return ratio/best>.69&&ratio/best<1.36?best:null;
}

// A sparse scan can miss every other exchange. Recheck the selected
// athlete's existing tracking points, without decoding another frame.
export function refineRate(frames,timing){
  if(!timing||['manual','variable','recorded'].includes(timing.source)||frames.length<15)return timing;
  const clues=movementClues(frames);
  if(!clues.consistent||clues.cycles<3||clues.highFeet<3)return timing;
  const factor=rateVote(clues.cycle,.246);
  if(!factor||clues.speed*factor<2.6||clues.speed*factor>6.25)return timing;
  if(timing.factor===factor&&!timing.uncertain)return timing;
  if(timing.source==='edit'||timing.factor>1&&factor>1&&factor!==timing.factor)
    return {...timing,source:'uncertain',uncertain:true};
  return {factor,source:factor>1?'motion':'normal',uncertain:false};
}

// An audio edit is corroboration, not proof. Frame rate is deliberately not
// a timing vote. A phone may store slow motion as ordinary 30 fps footage.
export function chooseRate(clues,{slow=false,edit,capture=false,ai,variable=false}={}){
  const {launch,cycle,consistent,highFeet,speed}=clues;
  const start=rateVote(launch,.5);
  const stride=rateVote(cycle,.246);
  const aiRate=Number(ai?.playback);
  const estimate=(factor,source,uncertain=false)=>({factor,source,uncertain});
  if(capture)return estimate(1,'recorded');
  if(variable)return estimate(1,'variable',true);
  const fast=speed>2.65;
  const repeated=consistent&&highFeet>=2&&stride&&(!speed||speed*stride<7);
  const agrees=start&&start===stride;
  const supported=start||repeated&&stride;
  if(ai?.playback==='variable'&&ai.evidence==='strong')return estimate(supported||1,'variable',true);
  if(rates.includes(edit)&&edit!==1&&(edit===start||edit===stride||slow&&!supported||edit===aiRate&&!fast))
    return estimate(edit,'edit');
  if(fast)return estimate(1,'normal');
  if(ai?.evidence==='strong'&&rates.includes(aiRate)&&supported&&aiRate!==supported)
    return estimate(supported,'uncertain',true);
  if(agrees&&(slow||clues.low))return estimate(start,'motion');
  if(start&&stride&&start!==stride&&consistent)return estimate(start,'uncertain',true);
  if(repeated&&stride>1&&!start&&speed*stride>=2.6&&speed*stride<6.2&&clues.cycles>=3)return estimate(stride,'motion');
  if(ai?.evidence==='strong'&&rates.includes(aiRate)&&
      (aiRate===start||aiRate===stride&&highFeet>=2&&(!speed||speed*aiRate<6.4)||aiRate===edit))return estimate(aiRate,'ai');
  if(slow||edit>1||start>1||aiRate>1&&ai?.evidence==='strong')
    return estimate(supported||stride||edit||aiRate||1,'uncertain',true);
  return estimate(1,'normal');
}

function poseSample(frame){
  const ids=[11,12,13,14,15,16,23,24,25,26,27,28,31,32];
  const unit=(x,n)=>clamp(Math.round(1000*x/n),0,1000);
  return (frame.people??(frame.points?[frame.points]:[])).map(p=>ids.flatMap(i=>usable(p[i])?
    [unit(p[i].x,frame.width),unit(p[i].y,frame.height)]:[-1,-1]));
}

export function evidenceFor(frames,run,info){
  const visible=frames.filter((f,i)=>f.t>=run.from&&f.t<run.to&&(!i||Math.round(f.t*1000)>Math.round(frames[i-1].t*1000)));
  const clues=movementClues(visible);
  const count=Math.min(12,visible.length);
  const selected=Array.from({length:count},(_,i)=>visible[Math.round(i*(visible.length-1)/Math.max(count-1,1))]);
  const first=selected[0];
  const samples=selected.map(f=>({ms:Math.round((f.t-first.t)*1000),people:poseSample(f)}));
  const body={samples,aspect:first?first.width/first.height:1,fps:info.fps,camera:run.camera||'unknown',
    launchMs:clues.launch?Math.round(clues.launch*1000):null,cycleMs:clues.cycle?Math.round(clues.cycle*1000):null,
    travel:clues.travel,edit:info.playbackHint};
  const choices=visible.map(f=>({t:f.t,targets:(f.people??[]).map(p=>marker(p,f)).filter(Boolean).sort((a,b)=>a.x-b.x)}))
    .filter(f=>f.targets.length>=2).sort((a,b)=>b.targets.length-a.targets.length||a.t-b.t);
  const group=choices.length>=2||run.multiple?choices[0]??null:null;
  return {clues,body,group,selected};
}

// Preserve measured cuts and unsafe camera motion. A classifier may withhold
// measurements but cannot make an unstable or zoomed shot safe to scale.
export function decide(run,context,info,ai){
  const {clues,group}=context;
  const multiple=!!(run.multiple||group||ai?.runners==='group');
  const camera=run.pan||info.broadcast||run.camera==='broadcast'||ai?.camera==='broadcast'?'broadcast':
    run.camera==='handheld'||ai?.camera==='handheld'?'handheld':run.camera??'unknown';
  const low=clues.low||run.slowStart;
  let kind=run.kind;
  if(starts.includes(ai?.start)&&(!kind||kind==='fly'||low&&['three','blocks'].includes(ai.start))){
    if(ai.start==='standing'?!low:low||multiple)kind=ai.start;
  }
  if(!kind&&low)kind='three';
  if(!kind&&(ai?.start==='fly'||clues.phase==='upright'&&!multiple))kind='fly';
  let phase=clues.phase||'unclear';
  if(ai&&['transition','acceleration','upright'].includes(ai.phase))phase=ai.phase;
  if(starts.includes(kind)&&phase!=='transition')phase='acceleration';
  const timing=chooseRate(clues,{slow:!!run.slowStart,edit:info.playbackHint,capture:!!info.capture,variable:info.variable,ai});
  return {...run,kind,multiple,phase,camera,timing,ai:!!ai,
    preview:group?.t??run.preview,targets:group?.targets??[]};
}

