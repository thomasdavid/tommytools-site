import {Focus,Scene,MovingCrop} from './tracking.mjs?v=5';
import {suggestRun,sweepTimes,activityWindows,planChecks} from './prescan.mjs?v=9';
import {playbackInfo} from './playback.mjs?v=10';
import {runners,evidenceFor,decide,chooseRate,movementClues} from './screening.mjs?v=10';
// Files are decoded locally. Only the pinned decoder, model and WASM are downloaded.
const MP='https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304';
const MODEL='https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const BUNNY='https://cdn.jsdelivr.net/npm/mediabunny@1.66.8/dist/bundles/mediabunny.min.mjs';

export const frameLimit=780;
export function waitVideo(video,event,timeout=14000) {
  return new Promise((resolve,reject)=>{
    const done=()=>{clearTimeout(timer);video.removeEventListener(event,on);video.removeEventListener('error',fail)};
    const on=()=>{done();resolve()};
    const fail=()=>{done();reject(Error('Video could not be decoded. Try the original video in Safari or an H.264 MP4.'))};
    const timer=setTimeout(fail,timeout);
    video.addEventListener(event,on);video.addEventListener('error',fail);
  });
}
export async function seek(v,t) {
  if(Math.abs(v.currentTime-t)<.00001 && v.readyState>=2 && !v.seeking)return;
  const waiting=waitVideo(v,'seeked');
  v.currentTime=Math.max(0,Math.min(v.duration-.00001,t));
  await waiting;
}
function convertHevc(file,notify,signal){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./decode.mjs',import.meta.url),{type:'module'});
    const stop=()=>{clearTimeout(timer);worker.terminate();signal?.removeEventListener('abort',cancel)};
    const cancel=()=>{stop();reject(signal.reason)};
    const fail=()=>{stop();reject(Error('Could not convert HEVC here. Open the original in Safari or export an H.264 MP4.'))};
    const timer=setTimeout(fail,150000);
    signal?.addEventListener('abort',cancel,{once:true});
    worker.onerror=fail;
    worker.onmessage=({data})=>{
      if(data.error)return fail();
      if(data.bytes){stop();resolve(new Blob([data.bytes],{type:'video/mp4'}));return}
      notify('Converting HEVC on this device… '+Math.round(data.progress*100)+'%');
    };
    notify('Loading the HEVC converter for this browser (32 MB)…');
    worker.postMessage(file);
  });
}
export async function readClip(file,video,notify=()=>{},signal,converted=false) {
  const hint=converted?undefined:playbackInfo(file);
  const ready=waitVideo(video,'loadeddata',24000).catch(e=>e);
  const src=URL.createObjectURL(file);
  video.src=src;
  video.load();
  let input;
  const meta=import(BUNNY).then(async m=>{
    input=new m.Input({source:new m.BlobSource(file),formats:m.ALL_FORMATS});
    const track=await input.getPrimaryVideoTrack();
    if(!track)throw Error('Missing video track');
    const stats=await track.computePacketStats(240);
    const fps=stats.averagePacketRate, offset=Math.max(0,await track.getFirstTimestamp());
    let can=false;
    try{can=await track.canDecode()}catch{}
    return {input,m,track,offset,fps,can};
  }).catch(()=>{input?.dispose();return {}});
  const error=await ready;
  const info=await meta;
  try{
    signal?.throwIfAborted();
    // Audio-only playback can still fire loadeddata on phones and desktops.
    if(error||!video.videoWidth){
      if(!converted && await info.track?.getCodec()==='hevc'){
        const duration=await info.track.computeDuration();
        if(file.size>96*1024*1024||duration>35||duration*info.fps>1800)
          throw Error('This browser needs a shorter HEVC clip. Trim around the sprint or export an H.264 MP4.');
        signal?.throwIfAborted();
        const copy=await convertHevc(file,notify,signal);
        signal?.throwIfAborted();
        const decoded=await readClip(copy,video,notify,signal,true);
        Object.assign(decoded,await hint);
        if(Math.abs(decoded.duration-duration)>.6/info.fps || Math.abs(decoded.fps-info.fps)>.01*info.fps){
          decoded.input?.dispose();
          throw Error('Could not preserve the frame timing. Try the original video in Safari.');
        }
        return decoded;
      }
      throw error||Error('This browser could only read audio. Try the original video in Safari or an H.264 MP4.');
    }
    if(!Number.isFinite(video.duration)&&info.track) {
      await seek(video,Math.max(0,(await info.track.computeDuration())-.05));
      await seek(video,0);
    }
    if(!Number.isFinite(video.duration))throw Error('This video has no readable duration. Export a short MP4 and try again.');
  }finally{
    if(error||!video.videoWidth||!Number.isFinite(video.duration)||video.getAttribute('src')!==src||signal?.aborted){
      info.input?.dispose();URL.revokeObjectURL(src);
    }
  }
  info.converted=converted;
  Object.assign(info,await hint);
  info.unknown=!(info.fps>5 && info.fps<1001);
  if(info.unknown)info.fps=30;
  info.duration=video.duration;
  info.w=video.videoWidth;info.h=video.videoHeight;
  const size=Math.min(1,1440/Math.max(info.w,info.h));
  info.width=Math.round(info.w*size);info.height=Math.round(info.h*size);
  return info;
}

async function* getFrames(info,video,from,to,signal) {
  if(info.can && !info.override){
    let delivered=0;
    try{
      const sink=new info.m.CanvasSink(info.track,{width:info.width,height:info.height,fit:'fill',poolSize:2});
      for await(const frame of sink.canvases(from+info.offset,to+info.offset)){
        signal.throwIfAborted();
        const t=frame.timestamp-info.offset;
        if(t<from-.000001 || t>=to-.000001)continue;
        yield {t,canvas:frame.canvas};delivered++;
      }
      if(delivered)return;
    } catch(e) {if(signal.aborted||delivered)throw e}
  }
  // Native video fallback for browsers with playback but no WebCodecs decoder.
  info.fallback=true;
  const canvas=document.createElement('canvas');
  canvas.width=info.width;canvas.height=info.height;
  const ctx=canvas.getContext('2d',{alpha:false});
  for(let i=0;from+i/info.fps<to-.00001;i++){
    signal.throwIfAborted();
    const t=from+i/info.fps;
    await seek(video,Math.min(to-.00001,t+.3/info.fps));
    ctx.drawImage(video,0,0,canvas.width,canvas.height);
    yield {t,canvas};
  }
}
// Fetch the weights alongside the runtime and reuse them between the sparse
// and dense passes. The detector may take ownership of the supplied buffer.
let weights;
function modelBytes(){
  return weights??=fetch(MODEL).then(async response=>{
    if(!response.ok)throw Error('Pose model unavailable');
    return new Uint8Array(await response.arrayBuffer());
  }).catch(e=>{weights=null;throw e});
}
export async function createPose(signal,focused=false){
    try{
      const [{PoseLandmarker,FilesetResolver},bytes]=await Promise.all([import(MP+'/vision_bundle.mjs'),modelBytes()]);
      const vision=await FilesetResolver.forVisionTasks(MP+'/wasm');
      signal.throwIfAborted();
      return await PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetBuffer:bytes.slice(),delegate:'CPU'},
        runningMode:focused?'IMAGE':'VIDEO',numPoses:focused?4:1,minPoseDetectionConfidence:focused?.22:.35,minPosePresenceConfidence:.4,minTrackingConfidence:.4});
    }catch(e){
      if(signal.aborted)throw e;
      console.warn('Pose engine',e.message);
      throw Error('Could not load the pose model. Check your connection, WebGL and content blockers, or use manual tracking.');
    }
}
export async function analyseClip(info,video,from,to,progress,signal){
  let task;
  const frames=[];
  info.fallback=false;
  try {
    const focus=info.pins?.length?new Focus(info.pins,info.fps):null, scene=new Scene();
    task=await createPose(signal,!!focus);
    let prev=-1,crop=null,seen=false;
    for await(const {t,canvas} of getFrames(info,video,from,to,signal)){
      signal.throwIfAborted();
      if(frames.length>=frameLimit+5)throw Error('Too many frames. Select a shorter section and retry.');
      const stamp=Math.max(prev+1,Math.round(t*1000));prev=stamp;
      scene.read(canvas,t);
      let points;
      if(focus){
        const {image}=focus.crop(canvas,t);
        points=focus.choose(task.detect(image).landmarks,t);
      }else{
        const box=scene.box;
        if(!seen&&!crop&&box&&box.height>canvas.height*.2&&box.height<canvas.height*.53&&
           box.width>box.height*(Math.abs(scene.shift.x)>canvas.width*.003?.45:.52)&&box.width<box.height*1.6&&
           Math.min(box.x,canvas.width-box.x)<box.height*.8)crop=new MovingCrop();
        const raw=task.detectForVideo(crop?crop.read(canvas,box,t):canvas,stamp).landmarks[0];
        points=crop?crop.points(raw,t):raw?.map(p=>({x:p.x*canvas.width,y:p.y*canvas.height,v:p.visibility}))??null;
        if(points)seen=true;
      }
      frames.push({t,points,shift:scene.shift,width:canvas.width,height:canvas.height});
      if(frames.length%4===0||frames.length===1){
        progress((t-from)/(to-from),frames.length,canvas,points);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
    }
    if(!frames.length) throw Error('No frames decoded. Try another section.');
    info.scene=scene.result(frames.length);
    return frames;
  }finally{task?.close()}
}

export async function contactSheet(video,info,times,frames,px) {
  const canvas=document.createElement('canvas'), start=video.currentTime;
  canvas.width=times.length*384;canvas.height=384;
  const ctx=canvas.getContext('2d');ctx.fillStyle='#18242d';ctx.fillRect(0,0,canvas.width,canvas.height);
  try{
    for(const [i,t] of times.entries()){
      await seek(video,t+.2/info.fps);
      const p=frames[i]?.points;
      const size=Math.min(info.w,info.h,1.66*px*info.h/info.height);
      const x=p?Math.max(0,Math.min(info.w-size,(p[23].x+p[24].x)*.5*info.w/info.width-size*.5)):0;
      const y=p?Math.max(0,Math.min(info.h-size,(p[23].y+p[24].y)*.5*info.h/info.height-size*.48)):0;
      if(p)ctx.drawImage(video,x,y,size,size,384*i,0,384,384);
      else {
        const k=384/Math.max(info.w,info.h);ctx.drawImage(video,0,0,info.w,info.h,384*i,192-info.h*k/2,info.w*k,info.h*k);
      }
    }
    return canvas.toDataURL('image/jpeg',.78);
  }finally{await seek(video,start)}
}
// Sample neighbouring frames so we can centre a small runner before asking
// the pose detector. Never seek the visible player during background work.
async function* previews(info,video,times,signal,size=768){
  const k=Math.min(1,size/Math.max(info.width,info.height));
  const width=Math.round(info.width*k),height=Math.round(info.height*k);
  if(info.can&&!info.override){
    const sink=new info.m.CanvasSink(info.track,{width,height,fit:'fill',poolSize:2});
    const requests=times.map(t=>t+info.offset);
    let i=0;
    for await(const frame of sink.canvasesAtTimestamps(requests)){
      signal.throwIfAborted();
      if(frame)yield {i,t:frame.timestamp-info.offset,canvas:frame.canvas};
      i++;
    }
    return;
  }
  const temp=document.createElement('video'),canvas=document.createElement('canvas');
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d',{alpha:false});
  temp.preload='auto';temp.muted=true;temp.playsInline=true;
  const ready=waitVideo(temp,'loadeddata');
  temp.src=video.src;
  try{
    await ready;
    for(const [i,t] of times.entries()){
      signal.throwIfAborted();
      await seek(temp,t);
      ctx.drawImage(temp,0,0,width,height);
      yield {i,t,canvas};
    }
  }finally{temp.removeAttribute('src');temp.load()}
}

async function scanMovement(info,video,progress,signal,native){
  const times=sweepTimes(info.duration,info.fps,native);
  const tile=document.createElement('canvas');
  tile.width=192;tile.height=108;
  const ctx=tile.getContext('2d',{alpha:false,willReadFrequently:true});
  const changes=[];
  let base,last;
  for await(const {i,t,canvas} of previews(info,video,times,signal,224)){
    if(t<=last)continue;
    ctx.drawImage(canvas,0,0,tile.width,tile.height);
    const d=ctx.getImageData(0,0,tile.width,tile.height).data;
    if(base){
      let n=0;
      for(let j=0;j<d.length;j+=4){
        if(Math.abs(d[j]-base[j]+2*(d[j+1]-base[j+1])+d[j+2]-base[j+2])>88)n++;
      }
      changes.push({from:last,to:t,level:n/(tile.width*tile.height)});
    }
    base=d;last=t;
    progress(.35*(i+1)/times.length,'Looking for movement…');
    if(i%12===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(!changes.length)throw Error('No preview frames');
  return activityWindows(changes,{duration:info.duration,native});
}

function thumbnail(frame){
  const canvas=document.createElement('canvas');
  canvas.width=288;canvas.height=240;
  const k=Math.min(288/frame.width,240/frame.height),w=k*frame.width,h=k*frame.height;
  canvas.getContext('2d').drawImage(frame,(288-w)/2,(240-h)/2,w,h);
  return canvas;
}

async function classify(context,signal,share){
  const request=new AbortController();
  const abort=()=>request.abort();
  const timer=setTimeout(abort,18000);
  signal.addEventListener('abort',abort,{once:true});
  try{
    const body={...context.body};
    if(share){
      const sheet=document.createElement('canvas');
      sheet.width=1152;sheet.height=720;
      const ctx=sheet.getContext('2d');
      context.selected.forEach(({thumb},i)=>ctx.drawImage(thumb,i%4*288,Math.floor(i/4)*240));
      body.sheet=sheet.toDataURL('image/jpeg',.77);
      body.shareFrames=true;
    }
    const response=await fetch('https://chart.tommytools.dev/api/sprint-coach/prescan',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:request.signal
    });
    if(response.ok)return (await response.json()).result;
  }catch{ /* Keep the on-device decision on timeout or network failure. */ }
  finally{clearTimeout(timer);signal.removeEventListener('abort',abort)}
}

export async function scanVideo(info,video,progress,signal,prepared,factor=1,options={}){
  const {duration,fps}=info,native=!info.can||!!info.override;
  const share=options.ai&&options.shareFrames;
  let model;
  try{
    const windows=await scanMovement(info,video,progress,signal,native);
    signal.throwIfAborted();
    if(!windows.length)return {still:true,runs:[]};
    const {plan,times}=planChecks(windows,fps,native);
    progress(.35,'Checking sprint starts and ends…');
    model=await (prepared??createPose(signal,true));
    if(!model)throw Error('Preview unavailable');
    signal.throwIfAborted();
    const makeShot=window=>({window,scene:new Scene(),frames:[]});
    const checks=plan.map(w=>[makeShot(w)]);
    let at=0;
    for await(const {i,t,canvas} of previews(info,video,times,signal)){
      while(at+1<plan.length&&i>=plan[at+1].first)at++;
      const shots=checks[at];
      let shot=shots.at(-1);
      // Motion outside the selected shot must not disable measurements on
      // a fixed track. Start a fresh background reference after each edit.
      if(shot.scene.read(canvas,t,true)){
        shot.window={...shot.window,to:t};
        shot=makeShot({...plan[at],from:t});
        shots.push(shot);
        shot.scene.read(canvas,t);
      }
      if(i%2===0){shot.previous=shot.scene.box;continue}
      const {width,height}=canvas;
      // The short pair may be a repeated image in a retimed export.
      // In a wide shot the preceding gap can still locate a small runner.
      const wide=width>1.8*height;
      const box=shot.scene.box??(wide?shot.previous:null);
      const crop=box&&box.height>height*.16&&box.height<height*(wide?.91:.57)&&box.width<1.6*box.height&&box.width>.22*box.height
        ?new MovingCrop():null;
      const raw=model.detect(crop?crop.read(canvas,box):canvas).landmarks;
      const poses=raw.map(p=>crop?crop.points(p):p.map(a=>({x:a.x*width,y:a.y*height,v:a.visibility})))
        .filter(p=>Math.min(p[23].v,p[24].v)>.45)
        .sort((a,b)=>Math.hypot(b[11].x-b[23].x,b[11].y-b[23].y)-Math.hypot(a[11].x-a[23].x,a[11].y-a[23].y));
      const points=poses[0]??null;
      const all=crop&&i%8===1?model.detect(canvas).landmarks.map(p=>
        p.map(a=>({x:a.x*width,y:a.y*height,v:a.visibility}))):[];
      const people=runners([...poses,...all],height);
      shot.frames.push({t,width,height,points,multiple:people.length>1,people,thumb:share?thumbnail(canvas):null});
      progress(.35+.54*(i+1)/times.length,'Checking sprint starts and ends…');
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    model.close();model=null;prepared=null;
    const candidates=[],backups=[];
    for(const {window,scene,frames} of checks.flat()){
      const settings={window,duration,fps,limit:frameLimit,interval:window.interval,scene:scene.result(frames.length*2),factor};
      let found=suggestRun(frames,settings);
      let inner;
      if(factor===1&&!found.slowStart&&(found.runs?.length??0)<2){
        const clues=found.runs?.length?evidenceFor(frames,found,info).clues:movementClues(frames);
        const timing=chooseRate(clues,{capture:!!info.capture,edit:info.playbackHint,variable:info.variable});
        const rate=timing.uncertain?info.playbackHint:timing.factor;
        if(rate>1){
          const slower=suggestRun(frames,{...settings,factor:rate});
          if(slower.runs?.length&&(!found.runs?.length||slower.from<=found.from&&slower.to>=found.to)){
            // Adding the lead-in may insert partial steps. Keep the timing
            // evidence from the original uninterrupted leg cycles.
            if(found.runs?.length&&slower.runs.length===1&&clues.consistent)inner=clues;
            found=slower;
          }
        }
      }
      if(found.runs?.length){
        for(const run of found.runs){
          const context=evidenceFor(frames,run,info);
          if(inner&&!context.clues.consistent){
            context.clues=inner;
            context.body.cycleMs=Math.round(inner.cycle*1000);
          }
          candidates.push({run,context});
        }
      }else if(frames.length>=3){
        // A start or slow pan can fail the horizontal velocity check. Still
        // let the classifier see this shot before declaring there is no run.
        const from=window.from,to=Math.min(window.to,from+frameLimit/fps);
        const run={...found,from,to,preview:found.preview??from,tentative:true};
        const context=evidenceFor(frames,run,info);
        backups.push({run,context,settings,frames,score:context.body.samples.filter(s=>s.people.length).length});
      }
    }
    const best=candidates.sort((a,b)=>a.run.from-b.run.from).reduce((a,b)=>!a||a.run.distance<b.run.distance?b:a,null)
      ??backups.sort((a,b)=>b.score-a.score)[0];
    if(!best)return {runs:[]};
    let ai;
    if(options.ai&&best.context.body.samples.filter(s=>s.people.length).length>=2&&best.context.selected.length>=3){
      progress(.92,'AI is checking runners, camera and file speed…');
      ai=await classify(best.context,signal,share);
      signal.throwIfAborted();
    }
    const choice=decide(best.run,best.context,info,ai);
    if(!candidates.length){
      const {clues}=best.context;
      if(choice.timing.factor>1){
        const again=suggestRun(best.frames,{...best.settings,factor:choice.timing.factor});
        if(again.runs?.length){
          const picked=again.runs.find(r=>r.from===again.from);
          const runs=again.runs.map(r=>decide(r,evidenceFor(best.frames,r,info),info,r===picked?ai:null));
          return {...runs[again.runs.indexOf(picked)],runs,index:again.runs.indexOf(picked)};
        }
      }
      if(choice.multiple&&choice.targets.length>1||ai&&ai.phase!=='unclear'&&clues.highFeet>=3&&
        (clues.travel>1||clues.consistent)&&best.run.to-best.run.from>=.25)
        return {...choice,runs:[choice],index:0};
      return {...choice,runs:[]};
    }
    const runs=candidates.map(c=>c===best?choice:decide(c.run,c.context,info));
    return {...choice,index:candidates.indexOf(best),runs,several:runs.length>1};
  }finally{
    if(model)model.close();
    else prepared?.then(task=>task?.close());
  }
}

