import {Focus,Scene} from './tracking.mjs';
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
export async function readClip(file,video) {
  const ready=waitVideo(video,'loadeddata',24000);
  video.src=URL.createObjectURL(file);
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
  await ready;
  const info=await meta;
  if(!Number.isFinite(video.duration)&&info.track) {
    await seek(video,Math.max(0,(await info.track.computeDuration())-.05));
    await seek(video,0);
  }
  if(!Number.isFinite(video.duration)||!video.videoWidth) throw Error('This video has no readable duration. Export a short MP4 and try again.');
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
        if(t<from-.5/info.fps || t>=to)continue;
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
export async function createPose(signal,focused=false){
    try{
      const {PoseLandmarker,FilesetResolver}=await import(MP+'/vision_bundle.mjs');
      const vision=await FilesetResolver.forVisionTasks(MP+'/wasm');
      signal.throwIfAborted();
      return await PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:MODEL,delegate:'CPU'},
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
    let prev=-1;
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
        const r=task.detectForVideo(canvas,stamp);
        points=r.landmarks[0]?.map(p=>({x:p.x*canvas.width,y:p.y*canvas.height,v:p.visibility}))??null;
      }
      frames.push({t,points,width:canvas.width,height:canvas.height});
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
