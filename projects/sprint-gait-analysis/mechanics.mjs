import {nearest,poseAngles} from './analysis.mjs?v=2';
import {projectedMark,supportLeg,fullSupportAt} from './review.mjs?v=7';

// Only these numeric measurements leave the playback layer. Frames and points
// stay on the device. Time fields ending FileS are offsets into the original.
export const mechanicsFields=[
  'stanceSharePct','landingThighDeg','landingAnkleKneePct','supportKneeDeg','kneeBendDeg',
  'hipDropPct','supportTrunkDeg','toeOffFileS','toeKneeDeg','toeTrunkDeg','toeThighDeg',
  'toeSwingThighDeg','toeSplitDeg','toeRearAxisDeg','toeAnklePct','frontFileS',
  'frontThighDeg','frontAxisDeg','frontKneeHeightPct','frontKneeDeg','frontHeelPct',
  'frontReturnDeg','frontToLandingMs','frontFromToeMs'
];
const degrees=180/Math.PI;
const clear=p=>p&&p.v>=.55&&Number.isFinite(p.x)&&Number.isFinite(p.y);
const usable=run=>!!(run.usable&&!run.manual&&!run.changing&&!run.repeated&&run.info.px&&run.frames.length);
const separation=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const centre=(p,axis)=>(p[23][axis]+p[24][axis])/2;
const offset=(p,i,run)=>100*(p[i].x-centre(p,'x'))*run.info.dir/run.info.px;

function thigh(p,leg,run){
  const h=p[23+leg],k=p[25+leg];
  if(!clear(h)||!clear(k))return null;
  const length=separation(h,k)/run.info.px;
  if(length<.1||length>.39)return null;
  const angle=Math.atan2((k.x-h.x)*run.info.dir,k.y-h.y)*degrees;
  return angle>=-100&&angle<=125?angle:null;
}
function frameAt(run,t){
  if(t==null)return null;
  const frame=nearest(run.frames,t);
  return frame?.points&&Math.abs(frame.t-t)<=.75/run.fileHz?frame:null;
}
function stanceAt(run,mark,t){
  const frame=frameAt(run,t);
  if(!frame)return null;
  const shoe=projectedMark(run,mark,frame);
  const p=frame.points,side=shoe&&supportLeg(p,shoe,run.info.px);
  if(side==null)return null;
  const angle=thigh(p,side,run),angles=poseAngles(p,run.info.dir);
  if(angle==null||!angles)return null;
  const shin=separation(p[25+side],p[27+side])/run.info.px;
  if(shin<.09||shin>.39)return null;
  return {frame,side,angle,knee:angles.knee[side],lean:angles.lean,swing:thigh(p,1-side,run)};
}

// Search a complete landing-to-landing interval. The most forward thigh
// is identified geometrically in each frame, independent of limb IDs.
// A maximum at a boundary, a tracking gap or a clipped peak is inconclusive.
function frontPeak(run,mark,next){
  if(!next||run.approximateTimestamps||run.hz<24)return null;
  const dt=(next.t-mark.t)/run.factor;
  if(dt<.115||dt>.55)return null;
  const first=nearest(run.frames,mark.t),last=nearest(run.frames,next.t);
  if(!first||!last||Math.abs(last.t-next.t)>.75/run.fileHz||Math.abs(first.t-mark.t)>.75/run.fileHz)return null;
  const frames=run.frames.filter(f=>f.t>=first.t&&f.t<=last.t);
  if(frames.length<5)return null;
  const arc=[];
  for(const frame of frames){
    const p=frame.points;
    if(!p||![23,24,25,26].every(i=>clear(p[i])))return null;
    const a=thigh(p,0,run),b=thigh(p,1,run);
    if(a==null||b==null)return null;
    const angle=Math.max(a,b),leg=Number(b>a);
    const prev=arc.at(-1);
    if(prev){
      const seconds=(frame.t-prev.frame.t)/run.factor;
      if(seconds<=0||seconds>Math.min(.06,1.9/run.hz)||Math.abs(angle-prev.angle)>10+seconds*1200)return null;
    }
    arc.push({frame,angle,leg,gap:Math.abs(a-b)});
  }
  const peak=arc.reduce((best,x)=>x.angle>best.angle?x:best);
  if(peak===arc[0]||peak===arc.at(-1)||peak.angle<=0||peak.gap<8)return null;
  const j=arc.indexOf(peak);
  if(peak.angle-Math.min(...arc.slice(0,j).map(x=>x.angle))<3||peak.angle-arc.at(-1).angle<3)return null;
  const {frame,leg}=peak;
  const p=frame.points,angles=poseAngles(p,run.info.dir);
  const h=p[23+leg],k=p[25+leg],heel=p[29+leg],ankle=p[27+leg];
  const lean=clear(p[11])&&clear(p[12])?angles?.lean:null;
  const fold=clear(ankle)?angles?.knee[leg]:null;
  const landing=stanceAt(run,next,next.t);
  // Do not call a change between unrelated legs a return. Follow the
  // leading thigh through to the next shoe contact and reject identity flips.
  const continuous=landing&&landing.side===leg&&arc.slice(j).every((x,i,rest)=>{
    if(!i)return true;
    const before=rest[i-1].frame;
    const seconds=(x.frame.t-before.t)/run.factor;
    return separation(x.frame.points[25+leg],before.points[25+leg])/run.info.px<.045+seconds*12;
  });
  const elapsed=(last.t-frame.t)/run.factor;
  return {frame,leg,values:{
    frontFileS:frame.t,frontThighDeg:peak.angle,
    frontAxisDeg:lean==null?null:peak.angle+lean,
    frontKneeHeightPct:100*(h.y-k.y)/run.info.px,frontKneeDeg:fold,
    frontHeelPct:clear(heel)?offset(p,29+leg,run):null,
    frontReturnDeg:continuous?peak.angle-landing.angle:null,
    frontToLandingMs:continuous&&run.precise&&elapsed*run.hz>=1.95?elapsed*1000:null
  }};
}

export function contactMechanics(run,mark,next,form,row,nextRow){
  const values=Object.fromEntries(mechanicsFields.map(k=>[k,null]));
  const phase={values,touch:null,support:null,toe:null,front:null};
  // Ground time is for the phase FOLLOWING this landing. The incoming
  // interval in the same row belongs to the previous step.
  if(run.precise&&row.contactMs>0&&row.flightMs>0){
    values.stanceSharePct=100*row.contactMs/(row.contactMs+row.flightMs);
  }
  if(!usable(run))return phase;
  const {px,dir}=run.info;
  const touch=stanceAt(run,mark,mark.t);
  if(touch){
    phase.touch=touch;
    const p=touch.frame.points,i=touch.side;
    values.landingThighDeg=touch.angle;
    values.landingAnkleKneePct=100*(p[27+i].x-p[25+i].x)*dir/px;
  }
  const stance=(mark.off-mark.t)/run.factor;
  const valid=mark.off!=null&&stance>.024&&stance<.32&&(!next||mark.off<next.t);
  if(valid&&!run.approximateTimestamps&&run.hz>=24){
    const full=form?.support??fullSupportAt(run,mark,next);
    const support=full&&stanceAt(run,mark,full.t);
    if(support){
      phase.support={...support,full};
      values.supportKneeDeg=support.knee;
      values.supportTrunkDeg=support.lean;
      if(touch&&touch.knee!=null&&support.knee!=null){
        values.kneeBendDeg=touch.knee-support.knee;
        if(!run.perspective){
          const height=f=>centre(f.points,'y')-(run.corrected?f.shift.y:0);
          values.hipDropPct=100*(height(support.frame)-height(touch.frame))/px;
        }
      }
    }
    const toe=stanceAt(run,mark,mark.off);
    if(toe){
      phase.toe=toe;
      Object.assign(values,{toeOffFileS:toe.frame.t,toeKneeDeg:toe.knee,toeTrunkDeg:toe.lean,
        toeThighDeg:toe.angle,toeSwingThighDeg:toe.swing,
        toeSplitDeg:toe.swing==null?null:Math.abs(toe.swing-toe.angle),
        toeRearAxisDeg:toe.angle+toe.lean,toeAnklePct:offset(toe.frame.points,27+toe.side,run)});
    }
  }
  // An excluded interval can contain a missing step. Its maximum would
  // mix different cycles, even if the two individual landings were clear.
  if(nextRow?.intervalMs!=null&&!run.perspective){
    phase.front=frontPeak(run,mark,next);
    if(phase.front){
      Object.assign(values,phase.front.values);
      if(phase.toe&&run.precise)values.frontFromToeMs=(phase.front.frame.t-phase.toe.frame.t)*1000/run.factor;
    }
  }
  return phase;
}
