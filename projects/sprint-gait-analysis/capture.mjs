import {quantile,poseAngles,inspect} from './analysis.mjs?v=2';

const degrees=angle=>angle*180/Math.PI;
const numbers=arr=>arr.every(Number.isFinite);
const format=(v,unit,d=1)=>Number.isFinite(v)?v.toFixed(d)+unit:'';

// Use magnitudes so iOS and Android conventions for gravity signs agree.
// Phone acceleration is never treated as motion of the runner.
export function phoneMotion(event,landscape){
  const g=event.accelerationIncludingGravity||{},r=event.rotationRate||{};
  const spin=numbers([r.alpha,r.beta,r.gamma])?Math.hypot(r.alpha,r.beta,r.gamma):null;
  if(!numbers([g.x,g.y,g.z])||Math.abs(Math.hypot(g.x,g.y,g.z)-9.81)>1.65)
    return Number.isFinite(spin)?{spin}:null;
  const [x,y]=landscape?[g.y,g.x]:[g.x,g.y];
  return {roll:degrees(Math.atan2(Math.abs(x),Math.abs(y))),
    tilt:degrees(Math.atan2(Math.abs(g.z),Math.hypot(x,y))),spin};
}

export function motionSummary(samples,from=-Infinity,to=Infinity){
  const window=samples.filter(s=>s.t>=from&&s.t<=to);
  if(window.length<3)return null;
  const pct=(name,q)=>quantile(window.map(p=>p[name]),q);
  const roll=pct('roll',.5),tilt=pct('tilt',.5),spin=pct('spin',.9);
  const shake=spin>3||pct('roll',.9)-pct('roll',.1)>2||pct('tilt',.9)-pct('tilt',.1)>2;
  return {roll,tilt,spin,shake,oblique:roll>8||tilt>18};
}

export function cameraSettings(track){
  const s=track.getSettings?.()||{};
  const {width,height,frameRate,zoom,facingMode}=s;
  return {width,height,frameRate,zoom,facingMode};
}
export function cameraLabel(s){
  return [s.facingMode==='environment'?'Rear camera':s.facingMode==='user'?'Front camera':'Camera',
    s.width&&s.height?s.width+' × '+s.height:'',format(s.frameRate,' fps',0),
    s.zoom>0?format(s.zoom,'× zoom'):''].filter(Boolean).join(' · ');
}
export function levelLabel(m){
  if(!m)return '';
  return [format(m.roll,'° roll'),format(m.tilt,'° tilt'),m.shake?'Steady the phone':m.roll>3?'Level the phone':
    m.tilt>10?'Aim closer to horizontal':m.spin!=null?'Steady':''].filter(Boolean).join(' · ');
}
export function rangeLabel(range){
  return range?'AR estimate · '+format(range.distance,' m to lane')+' · '+format(range.height,' m camera height',2):'';
}
export function bodyGuide(p,w,h,cm,level){
  const f=p&&inspect([{points:p,width:w,height:h,t:0}]).samples[0];
  const angles=poseAngles(p,1);
  if(!f?.stature||!angles||![7,8,27,28,31,32].every(i=>p[i].v>.45))return null;
  const ground=Math.max(...[29,30,31,32].map(i=>p[i].y));
  if(ground>h*.985||f.hip.x<f.stature*.14||f.hip.x>w-f.stature*.14)return null;
  const upright=angles.knee.every(k=>k>=158)&&Math.abs(angles.lean)<12&&ground-f.stature>0;
  let height=null;
  if(upright&&cm>=80&&cm<=250&&Number.isFinite(level?.roll)&&level.roll<2&&level.tilt<2&&!level.shake){
    const value=(ground-h/2)/f.stature*cm/100;
    if(value>.2&&value<2.8)height=value;
  }
  return {ground,upright,height,size:f.stature/h};
}

// A horizontal AR plane at the foot of the athlete gives the ground range
// and camera elevation. A browser may implement this without a depth sensor.
export function groundSample(view,hit){
  if(!view||!hit||hit.transform.matrix[5]<.95)return null;
  const a=view.transform.position,b=hit.transform.position;
  const height=a.y-b.y,distance=Math.hypot(a.x-b.x,a.z-b.z);
  return height>.18&&height<3.2&&distance>.4&&distance<=20?{height,distance}:null;
}
export function stableRange(samples){
  if(samples.length<10)return null;
  const values=key=>samples.map(s=>s[key]);
  for(const key of ['height','distance']){
    const xs=values(key);
    if(quantile(xs,.9)-quantile(xs,.1)>(key==='height'?.08:.2))return null;
  }
  return {height:quantile(values('height')),distance:quantile(values('distance'))};
}
export async function measureLane(root){
  const label=root.querySelector('p'),save=root.querySelector('button'),cancel=root.querySelector('button:last-child');
  const session=await navigator.xr.requestSession('immersive-ar',{
    requiredFeatures:['hit-test','dom-overlay'],domOverlay:{root}
  });
  let value=null,source,closed=false;
  const ended=new Promise(resolve=>session.addEventListener('end',()=>{closed=true;resolve()},{once:true}));
  try{
    root.hidden=false;
    label.textContent='Aim at the ground where the athlete will pass. Move the phone slowly to find the surface.';
    save.disabled=true;
    cancel.onclick=()=>session.end();
    const gl=document.createElement('canvas').getContext('webgl',{xrCompatible:true,alpha:true});
    await gl.makeXRCompatible();
    session.updateRenderState({baseLayer:new XRWebGLLayer(session,gl)});
    const local=await session.requestReferenceSpace('local');
    source=await session.requestHitTestSource({space:await session.requestReferenceSpace('viewer')});
    const samples=[];
    let candidate=null;
    save.onclick=()=>{if(candidate){value=candidate;session.end()}};
    function tick(_,frame){
      if(closed)return;
      gl.bindFramebuffer(gl.FRAMEBUFFER,session.renderState.baseLayer.framebuffer);
      gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      const view=frame.getViewerPose(local);
      const hit=frame.getHitTestResults(source)[0]?.getPose(local);
      const sample=groundSample(view,hit);
      if(sample){samples.push(sample);if(samples.length>18)samples.shift()}else samples.length=0;
      candidate=stableRange(samples);save.disabled=!candidate;
      label.textContent=rangeLabel(candidate)||'Aim at the lane surface and hold steady.';
      session.requestAnimationFrame(tick);
    }
    session.requestAnimationFrame(tick);
    await ended;return value;
  }finally{
    root.hidden=true;save.onclick=cancel.onclick=null;
    if(!closed)await session.end().catch(()=>{});
  }
}
