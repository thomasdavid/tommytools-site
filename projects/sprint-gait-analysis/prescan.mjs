import {inspect,quantile,startPosture,clamp} from './analysis.mjs?v=2';

// The sparse pass proposes a window only. Measurements and final start type
// always come from a fresh, dense pass at the source timestamps.
export function suggestRun(frames,{duration,fps,limit,interval,scene={}}){
  const crowd=frames.filter(f=>f.multiple);
  const multiple=crowd.length>=2;
  const pan=!!scene.pan;
  const cuts=scene.cuts||[];
  const result={pan,camera:scene.camera,multiple,preview:multiple?crowd[0].t:null};
  if(multiple||pan)return result;
  const {samples}=inspect(frames);
  const px=quantile(samples.filter(p=>p.stature>p.height*.11).map(p=>p.stature));
  if(!px||samples.length<3)return result;
  const groups=[];
  for(const f of samples){
    // A crouched start can hide a knee or ear. Keep a plausible torso until
    // the athlete rises and the leg landmarks supply a standing scale.
    const torso=Math.hypot(f.shoulder.x-f.hip.x,f.shoulder.y-f.hip.y);
    if(f.stature?(f.stature<.68*px||f.stature>1.4*px):(torso<.16*px||torso>.44*px))continue;
    const prev=groups.at(-1)?.at(-1),dt=prev&&f.t-prev.t;
    if(!prev||dt>interval*2.6||cuts.some(t=>t>prev.t&&t<=f.t)||
       Math.abs(f.hip.x-prev.hip.x)>px*(.32+8*dt)||Math.abs(f.hip.y-prev.hip.y)>.48*px)groups.push([]);
    groups.at(-1).push(f);
  }
  const runs=[];
  for(const group of groups){
    if(group.length<3)continue;
    const span=group.at(-1).hip.x-group[0].hip.x,dir=Math.sign(span);
    const dx=group.slice(1).map((b,i)=>dir*(b.hip.x-group[i].hip.x)/px);
    const travel=dx.reduce((a,b)=>a+Math.abs(b),0);
    if(Math.abs(span)/px<Math.max(.92,travel*.72))continue;
    const moving=dx.map((d,i)=>d>(group[i+1].t-group[i].t)*.85);
    const first=moving.indexOf(true),last=moving.lastIndexOf(true)+1;
    if(first<0||last-first<2)continue;
    const a=group[first], b=group[last];
    const distance=dir*(b.hip.x-a.hip.x)/px;
    if(distance/(b.t-a.t)<1.1)continue;
    const still=group.slice(0,first+1).filter(p=>a.t-p.t<.85&&Math.abs(p.hip.x-a.hip.x)<.12*px);
    const kind=still.length>=2?startPosture(still,px).kind:'fly';
    const pad=Math.max(interval*2.1,kind==='fly'?(scene.camera==='handheld'?.72:.3):.78);
    const maxLength=limit/fps;
    const before=cuts.filter(t=>t<=a.t).at(-1)??0;
    const after=cuts.find(t=>t>b.t)??duration;
    const from=Math.max(before,a.t-Math.min(pad,maxLength*.33));
    const to=Math.min(after,b.t+Math.max(.25,interval*1.65),from+maxLength);
    if(to-from<.25)continue;
    const preview=kind==='fly'?group[Math.round((first+last)/2)].t:a.t;
    runs.push({from,to,dir,kind,preview:clamp(preview,from,to-.05),distance});
  }
  runs.sort((a,b)=>b.distance-a.distance);
  if(!runs.length)return result;
  const best=runs[0];
  // Keep the entire rep if sparse detections split a continuous pass.
  if(runs.length>1&&duration*fps<=limit)return {...result,several:true,kind:best.kind,dir:best.dir,preview:best.preview};
  return {...result,...best,several:runs.length>1};
}
