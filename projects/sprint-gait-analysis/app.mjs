import {clamp,nearest,poseAngles} from './analysis.mjs';
import {frameLimit,readClip,analyseClip,contactSheet,seek,createPose,waitVideo} from './video.mjs';
import {prepare,calculate,types,measuredAngle} from './report.mjs';
import {pointOnVideo,paint,plot} from './draw.mjs';

const $=id=>document.getElementById(id);
const show=(id,yes=true)=>$(id).hidden=!yes;
const say=(id,text)=>$(id).textContent=text;
const on=(id,fn)=>$(id).onclick=fn;
const num=id=>Number($(id).value);
const fmt=(n,d=2,unit='')=>Number.isFinite(n)?n.toFixed(d)+unit:'—';
const note=message=>{say('notice',message||'');show('notice',!!message)};
const video=$('video'),canvas=$('canvas');
const goViewer=()=>$('viewer').scrollIntoView({block:'nearest'});
let clip=null, reference=null, pins=[], run=null, result=null;
let action=null, mark=null, pending=null, live=null, history=[],selected=null;
let generation=0,review=null,zoom=1,centre=null;
function magnify(point){
  if(zoom===1){
    video.style.transform=canvas.style.transform='';centre=null;return;
  }
  if(point&&!action)centre=point;
  if(!centre)centre={x:canvas.width/2,y:canvas.height/2};
  const rect=$('screen').getBoundingClientRect();
  const scale=Math.min(rect.width/canvas.width,rect.height/canvas.height);
  const x=clamp((canvas.width/2-centre.x)*scale*zoom,-rect.width*(zoom-1)/2,rect.width*(zoom-1)/2);
  const y=clamp((canvas.height/2-centre.y)*scale*zoom,-rect.height*(zoom-1)/2,rect.height*(zoom-1)/2);
  video.style.transform=canvas.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
}
on('zoom',()=>{
  zoom=zoom===1?2:zoom===2?3:1;
  say('zoom',zoom===1?'2×':zoom===2?'3×':'1×');refresh();
});
window.addEventListener('resize',()=>{if(clip&&zoom!==1)refresh()});
function mode(state){
  const has=state!=='home', done=state==='result', cam=state==='live', busy=state==='busy';
  document.body.classList.toggle('review',has);
  show('poster',!has);show('player',has);show('homeNotes',!has);
  show('setup',!done);show('empty',!has);show('summary',done);show('results',done);
  show('loaded',has&&!cam);show('change',state==='setup');show('clipName',has);
  show('zoom',done);show('transport',has&&!cam&&!busy);show('busy',busy);show('liveBtns',cam);
  $('setup').inert=busy;
  say('setupTitle',cam?'Live camera':has?'Run setup':'New run');
}
function clear(){
  zoom=1;say('zoom','2×');magnify();generation++;review?.abort();pending?.abort();closeCamera();video.pause();
  clip?.input?.dispose();clip=null;reference=null;pins=[];run=result=selected=null;
  stopAction();history=[];
  const old=video.getAttribute('src');
  video.removeAttribute('src');video.load();
  if(old?.startsWith('blob:'))URL.revokeObjectURL(old);
  for(const id of ['pan','include'])$(id).checked=false;
  $('mode').value='auto';$('factor').value='1';$('known').value='';
  $('more').open=false;$('bones').checked=true;$('playback').value='1';video.playbackRate=1;
  $('ticks').replaceChildren();say('readout','');say('badge','');say('feedback','');
  note('');mode('home');
}
function setTime(t,pause=true){
  if(!clip||pending)return;
  if(pause)video.pause();
  video.currentTime=clamp(t,0,Math.max(0,clip.duration-.001));
  refresh(video.currentTime);
}
function atFrame(t){
  if(!run?.frames?.length||t<run.from-.001||t>run.to+.001)return null;
  const f=nearest(run.frames,t);
  return f && Math.abs(f.t-t)<1.4/run.fileHz?f:null;
}
function currentTime(){
  const t=video.currentTime;
  return atFrame(t)?.t??t;
}
function refresh(t=video.currentTime){
  if(!clip||pending||live)return;

  $('seek').value=t;
  say('clock',fmt(t,3)+' s');
  const f=atFrame(t), path=result?.path||[],mv=nearest(path,t);
  const a=action?mark:null;
  const pin=!run&&nearest(pins,t);
  let landing=null,step=0;
  if(result) {
    step=result.after.findIndex(o=>t>=o.t-.5/run.fileHz&&t<=(o.off??o.t+.05*run.factor)+.5/run.fileHz)+1;
    if(step)landing=result.after[step-1];
    if($('cursor')&&path.length>1)$('cursor').setAttribute('transform','translate('+clamp(526*(t-path[0].t)/(path.at(-1).t-path[0].t),0,526)+' 0)');
  }
  const track=f?.points;
  magnify(track?{x:(track[23].x+track[24].x)/2,y:(track[23].y+track[24].y)/2}:landing&&run?.info?.px?{x:landing.x,y:landing.y-.41*run.info.px}:null);
  paint(canvas,{points:f?.points,dir:run?.info.dir,show:$('bones').checked,landing,step,atTouchdown:landing&&Math.abs(t-landing.t)<.7/run.fileHz?landing:null,mark:a,pin:pin&&Math.abs(pin.t-t)<.1?pin:null});
  const inRange=run&&t>=run.from-.001&&t<=run.to+.002;
  say('badge',action?'Tap frame':!run?pins.length?'Athlete selected':'':!inRange?'Outside trim':step?'Step '+step:run.manual?'Manual':!f?.points?'Pose unclear':types[run.start.kind]);
  say('readout',mv&&Math.abs(mv.t-t)<.06*run.factor&&mv.speed!=null?fmt(mv.speed,1,' m/s')+(mv.acc!=null?'\n'+fmt(mv.acc,1,' m/s²'):''):'');
}
function stepBy(sign){
  if(!clip||pending)return;
  let t=video.currentTime;
  if(run?.frames.length&&t>=run.from-.002&&t<=run.to+.002){
    const i=run.frames.indexOf(nearest(run.frames,t)),f=run.frames[i+sign];
    if(f){setTime(f.t+.05/run.fileHz);return}
  }
  setTime(t+sign/(clip.unknown?num('fps')||30:clip.fps));
}
function updatePlay(){
  $('play').querySelector('use').setAttribute('href',video.paused?'#playIcon':'#pauseIcon');
  $('play').setAttribute('aria-label',video.paused?'Play':'Pause');
}
function togglePlay(){
  if(!clip||pending)return;
  stopAction();
  if(video.paused){
    if(run&&(video.currentTime>=run.to-.01||video.currentTime<run.from))setTime(run.from);
    video.play().catch(()=>note('Playback failed. Try another format.'));
  }else video.pause();
}
video.onpause=updatePlay;video.onplay=updatePlay;
function videoFrame(t){
  if(live||pending||!clip||video.paused)return;
  if(run&&t>run.to){setTime(run.to-.5/run.fileHz);return}
  refresh(t);
}
if(video.requestVideoFrameCallback){
  const next=(_,meta)=>{videoFrame(meta.mediaTime);video.requestVideoFrameCallback(next)};
  video.requestVideoFrameCallback(next);
}else{
  const next=()=>{videoFrame(video.currentTime);requestAnimationFrame(next)};requestAnimationFrame(next);
}
video.addEventListener('seeked',()=>refresh());
video.addEventListener('ended',()=>refresh());
on('prev',()=>stepBy(-1));on('next',()=>stepBy(1));on('play',togglePlay);
$('seek').oninput=()=>setTime(num('seek'));
$('playback').onchange=()=>video.playbackRate=num('playback');
$('bones').onchange=()=>refresh();
window.addEventListener('keydown',e=>{
  if(e.key==='Escape')stopAction();
  if(!clip||pending||document.querySelector('dialog[open]')||e.target.matches('input,select,button,summary,textarea'))return;
  if([' ','ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();if(e.key===' ')togglePlay();else stepBy(e.key==='ArrowRight'?1:-1);
  }
});
on('guideBtn',()=>$('guide').showModal());
for(const id of ['methodBtn','sample'])on(id,()=>$('method').showModal());
for(const id of ['pick','change'])on(id,()=>$('file').click());
on('reset',clear);
for(const id of ['file','camera'])$(id).onchange=e=>{
  const file=e.target.files[0];e.target.value='';if(file)openFile(file);
};
$('viewer').ondragover=e=>{e.preventDefault();$('viewer').classList.add('over')};
$('viewer').ondragleave=()=>$('viewer').classList.remove('over');
$('viewer').ondrop=e=>{
  e.preventDefault();$('viewer').classList.remove('over');
  const file=e.dataTransfer.files[0];
  if(file&&!pending&&!live)openFile(file);
};
async function openFile(file){
  clear();
  const id=generation;
  note('Reading video…');
  try{
    const info=await readClip(file,video);
    if(id!==generation){info.input?.dispose();return}
    clip=info;
    canvas.width=clip.width;canvas.height=clip.height;
    $('seek').max=clip.duration;
    $('from').value='0';$('to').value=Math.min(clip.duration,Math.floor(frameLimit/clip.fps*1000)/1000).toFixed(3);
    $('from').max=$('to').max=clip.duration;
    $('fps').value=+clip.fps.toFixed(2);show('fpsField',clip.unknown);
    say('clipName',file.name+' · '+fmt(clip.duration,2,' s')+' · '+(clip.unknown?'Check file fps':fmt(clip.fps,1,' fps')));
    $('pan').checked=/screen.?record|broadcast/i.test(file.name);
    mode('setup');updateSetup();refresh(0);goViewer();
    if(num('to')<clip.duration-.01)$('more').open=true;
    note(clip.unknown?'Check the frame rate before analysing.':num('to')<clip.duration-.01?'This run is trimmed to the first '+fmt(num('to'))+' seconds. Adjust the limits around the action.':'');
  }catch(e){if(id===generation){clear();note(e.message)}}
}
function updateSetup(){
  show('clearScale',!!reference);show('clearTarget',pins.length>0);
  say('choose',pins.length?'Re-select at this frame':'Select athlete');
  say('targetNote',pins.length?pins.length+' selection'+(pins.length>1?'s':'')+' · '+pins.map(p=>fmt(p.t,2,' s')).join(', ')+'. Add a selection if the track drifts.':'Multiple runners? Pause just before the start and select one.');
  say('scaleNote',reference?'Standing height marked at '+fmt(reference.t,2,' s')+' · '+fmt(reference.px,0,' px')+'.':'Automatic scale uses body proportions. For a better reference, pause on the athlete standing upright at the same distance.');
  say('timingLabel','Trim & scale · '+fmt(num('from'))+' – '+fmt(num('to'))+' s');
}
for(const id of ['from','to'])$(id).onchange=updateSetup;
on('setIn',()=>{$('from').value=video.currentTime.toFixed(3);updateSetup()});
on('setOut',()=>{$('to').value=video.currentTime.toFixed(3);updateSetup()});
on('clearScale',()=>{reference=null;updateSetup()});
on('clearTarget',()=>{pins=[];updateSetup();refresh()});
function startAction(text,fn){
  video.pause();action=fn;say('tip',text);show('action');goViewer();
  document.body.classList.add('marking');refresh();
}
function stopAction(){
  action=null;mark=null;show('action',false);document.body.classList.remove('marking');refresh();
}
on('stopAction',stopAction);
canvas.onclick=e=>{
  if(!clip||pending)return;
  const p=pointOnVideo(canvas,e);
  if(!p)return;
  if(action)action(p);else togglePlay();
};
function twoPoints(first,second,callback){
  stopAction();note('');
  startAction(first,p=>{
    mark={...p,t:video.currentTime};
    startAction(second,q=>{
      if(Math.abs(mark.t-video.currentTime)>.5/clip.fps){note('Keep both points on the same frame. Try again.');stopAction();return}
      if(q.y-mark.y<clip.height*.035){say('tip','Tap lower down. '+second);return}
      callback(mark,q);stopAction();updateSetup();
    });
  });
}
on('calibrate',()=>twoPoints('Tap the top of the head while the athlete stands upright.','Tap the ground directly below the feet.',(a,b)=>{reference={px:b.y-a.y,t:a.t}}));
on('choose',()=>twoPoints('Tap the centre of your athlete’s hips.','Tap the track under that athlete’s shoes to set the search area.',(a,b)=>{
  const t=a.t;
  pins=pins.filter(o=>Math.abs(o.t-t)>.5/clip.fps);
  pins.push({...a,size:2.08*(b.y-a.y),floor:b.y});pins.sort((u,v)=>u.t-v.t);
  $('from').value=pins[0].t.toFixed(3);
  if(num('to')<=t+.25 ||num('to')>=frameLimit/clip.fps-.01)$('to').value=Math.min(clip.duration,pins[0].t+(frameLimit-1)/clip.fps).toFixed(3);
  if(pins.length===1)$('pan').checked=true;
  note('Tracking starts at the first selection. Set the end before a camera cut. For a fixed side view, untick broadcast mode to enable distance estimates.');
}));

async function analyse(manual){
  if(!clip||pending||!$('height').reportValidity())return;
  stopAction();
  const from=num('from'),to=Math.min(clip.duration,num('to')),fps=clip.unknown?num('fps'):clip.fps;
  if(fps<10||fps>1000||from<0||to-from<.18||(!manual&&(to-from)*fps>frameLimit+1)){
    $('more').open=true;note('Check the frame rate and choose between 0.18 and '+fmt(frameLimit/fps,2)+' file seconds for automatic tracking.');return;
  }
  if(pins.length&&Math.abs(from-pins[0].t)>1/fps){
    note('Start at your first selection ('+fmt(pins[0].t,3,' s')+') or clear the selection.');return;
  }
  video.pause();mode('busy');note('');goViewer();
  const abort=new AbortController();pending=abort;
  const settings={from,to,manual,fps,ref:reference?.px,height:num('height'),factor:num('factor'),mode:$('mode').value,pan:$('pan').checked,focused:!!pins.length};
  say('progressMsg','Loading pose model…');say('badge','Analysing');say('readout','');$('progress').value=0;
  clip.fps=fps;clip.pins=pins.map(p=>({...p,upright:['standing','fly'].includes(settings.mode)}));
  try{
    const frames=manual?[]:await analyseClip(clip,video,from,to,(frac,n,image,points)=>{
      say('progressMsg',n+' frames · '+fmt(frac*100,0,'%'));
      $('progress').value=frac;
      paint(canvas,{image,points,show:true});
    },abort.signal);
    if(abort.signal.aborted)return;
    const analysis=prepare(frames,{...settings,scene:manual?null:clip.scene});
    if(!manual&&!analysis.info.samples.length)throw Error('No clear pose found. Check the trim, reselect the runner or mark steps manually.');
    run=analysis;history=[];selected=null;pending=null;
    mode('result');tab(manual?'steps':'overview');render();
    const t=run.start.t??run.info.samples[0]?.t??from;
    setTime(t+.05/run.fileHz);
    goViewer();
  }catch(e){
    if(!abort.signal.aborted)note(e.message||'Analysis stopped. Try a shorter clip or mark steps manually.');
  }finally{if(pending===abort){pending=null;mode('setup');refresh()}}
}
on('scan',()=>analyse(false));on('manual',()=>analyse(true));
on('cancel',()=>{pending?.abort();say('progressMsg','Stopping…')});
on('edit',()=>{
  zoom=1;say('zoom','2×');magnify();review?.abort();stopAction();video.pause();run=result=null;history=[];selected=null;
  $('ticks').replaceChildren();mode('setup');note('');refresh();goViewer();
});
function tab(name){
  for(const btn of document.querySelectorAll('[data-tab]')){
    const yes=btn.dataset.tab===name;
    btn.classList.toggle('active',yes);btn.setAttribute('aria-pressed',String(yes));
    show(btn.dataset.tab,yes);
  }
  if(name!=='steps')stopAction();
}
for(const btn of document.querySelectorAll('[data-tab]'))btn.onclick=()=>tab(btn.dataset.tab);
on('jump',()=>{tab('steps');$('results').scrollIntoView({block:'start'})});
function list(id,rows){
  const grid=$(id).tagName==='DL'?$(id):document.createElement('dl');
  grid.replaceChildren();
  for(const [name,value] of rows){
    const box=document.createElement('div'), label=document.createElement('dt'),data=document.createElement('dd');
    label.textContent=name;data.textContent=value;box.append(label,data);grid.append(box);
  }
  if(grid!==$(id))$(id).replaceChildren(grid);
}
function formatWarnings(){
  const {avg,rows}=result;
  const warnings=[...run.issues];
  if(run.focused)warnings.push('Check for overlap. Re-select in Edit setup if the pose drifts.');
  if(!run.manual&&clip.fallback)warnings.push('Browser seek mode. File frame times are approximate.');
  if(!rows.length)warnings.push('Open Steps to mark a touchdown.');
  if(avg.n<rows.length-1&&run.usable)warnings.push('Check the highlighted intervals. Implausible steps were excluded.');
  if(avg.speed&&avg.hipSpeed&&Math.abs(avg.hipSpeed-avg.speed)>.14*avg.speed)warnings.push('Shoe and hip speeds disagree by over 14%. Check step positions.');
  if(run.start.t!=null&&result.after.length!==run.contacts.length)warnings.push('Marks before first movement are hidden. Change the start or choose Flying to review them.');
  note(warnings.join(' '));
}
function render(){
  review?.abort();say('feedback','');$('ask').disabled=false;
  result=calculate(run,num('known')||null);
  const {data,avg,rows,launch,split,path,after}=result;
  const kind=run.start.kind,fly=kind==='fly';
  const unit=run.usable?'m/s':'Hz';
  say('meanSpeed',fmt(run.usable?avg.speed:avg.cadence));say('unit',unit);
  say('scoreLabel',run.usable?'Estimated average step speed':'Step frequency');
  if(!run.usable&&!avg.cadence){
    say('meanSpeed',rows.length);say('unit',rows.length===1?'landing':'landings');
    say('scoreLabel','Mark two landings in Steps to calculate cadence');
  }
  say('resultTitle',types[kind]+(fly?' sprint':' start'));
  say('resultMeta',fmt(run.height,1,' cm')+' · '+(run.manual?'Manual':fmt(run.hz,1,' fps'))+' · '+(run.usable?(reference?'Standing scale':'Estimated scale'):'Timing & angles'));
  const stats=[['Landings',rows.length],['Step rate',fmt(avg.cadence,2,' Hz')],['Mean step',fmt(avg.step,2,' m')],['Mean stride',fmt(avg.stride,2,' m')],['Stride rate',fmt(avg.strideHz,2,' Hz')],['Contact',run.precise&&avg.contact?fmt(avg.contact*1000,0,' ms'):'—']];
  if(!run.usable)stats.splice(1,5,['Interval span',rows.length>1?fmt(rows.at(-1).timeS-rows[0].timeS,2,' s'):'—'],['Front shin',fmt(launch?.setShin,0,'°')],['Pose coverage',run.manual?'—':fmt(run.coverage*100,0,'%')]);
  if(!run.usable&&!avg.cadence)stats.shift();
  list('numbers',stats);
  $('startKind').value=kind;
  const explain=run.start.auto?(fly?'No clear stationary start detected. ':'Suggested from early movement and hand positions. Check the start type. '):'';
  say('startNote',explain+(fly?'Landing times start at the first contact. Select a start type to mark first movement.':run.start.t==null?'Pause on the first frame of movement, then set it below.':('First movement at '+fmt(run.start.t,3,' s')+' in the file. '+(launch?.release!=null?'Review push-off at '+fmt(launch.release,3,' s')+'.':'Mark the final frame with the front shoe planted.')+(run.changing?'':' Projection uses hip travel '+(launch?.release!=null?'around push-off.':'early in the drive.')))));
  show('startTools',!fly);show('startData',!fly&&!!launch);
  $('goStart').disabled=run.start.t==null;$('pushHere').disabled=!launch;
  if(launch)list('startData',[['Projection',fmt(data.projectionDeg,0,'°')],['Front shin at set',fmt(data.frontShinDeg,0,'°')],['Push angle',fmt(data.pushAngleDeg,0,'°')],['Push time',fmt(data.pushMs,0,' ms')],['Trunk at set',fmt(poseAngles(launch.set.points,run.info.dir)?.lean,0,'°')],['First landing',fmt(rows[0]?.timeS,3,' s')]]);
  drawPlot();
  list('splits',[5,10,20,30,40,60].map(dist=>{
    const f=split?.entries.find(a=>a.d===dist);
    return [dist+' m'+(f?.time?(f.observed?' · video':' · model'):''),fmt(f?.time,2,' s')];
  }));
  show('maxField',!fly&&!!path.length);
  say('fitText',fly?'Split estimates need a visible stationary start.':!path.length?'Splits need a clear hip track and a fixed, side-on camera.':(split?.fit?'Modelled top speed '+fmt(split.fit.v,2,' m/s')+' over a '+fmt(split.span,1,' m')+' sample. The model assumes a plateau.':'For projections, aim for a clean start covering at least 8 m and 1.55 s, or supply a top speed with at least 3 m and 0.85 s. Poor fits are withheld.')+' Times start at movement and exclude reaction time. Modelled splits are scenarios.');
  const q=[run.manual?'Manual touchdown timing':fmt(run.coverage*100,0,'%')+' pose coverage',fmt(1000/run.hz,1,' ms')+' per file frame at capture speed'];
  if(run.usable){
    q.push(fmt(run.info.px,0,' px')+' per athlete height',fmt(100/run.height,2,'%')+' speed change per cm entered');
    if(!reference)q.push('Automatic height uses body proportions. Mark an upright reference to improve scale.');
    if(avg.hipSpeed)q.push('Hip displacement check '+fmt(avg.hipSpeed,2,' m/s')+' over the same contacts.');
  }
  q.push('Experimental measurements. Check against timing gates or radar.');
  say('quality',q.join(' · '));
  $('ticks').replaceChildren();
  for(const c of after){const el=document.createElement('i');el.style.left=c.t/clip.duration*100+'%';$('ticks').append(el)}
  table();formatWarnings();refresh();
  $('include').disabled=!run.info.samples.length||!run.info.px;
  if($('include').disabled)$('include').checked=false;
  frameNotice();
}
function drawPlot(){
  const {path}=result;
  plot($('chart'),path,$('curve').value,t=>{setTime(t);goViewer()});
  say('profileText',path.length?'Estimated hip motion over time in seconds. Tap the curve to inspect a frame. Acceleration is sensitive to small tracking errors.':'A speed profile needs clear hip positions, a stable camera and a consistent scale. You can still review individual steps.');
}
$('curve').onchange=drawPlot;
$('known').onchange=()=>{if(!$('known').reportValidity())$('known').value='';render()};
$('startKind').onchange=()=>{
  const kind=$('startKind').value;
  run.start={kind,t:kind==='fly'?null:run.start.t??run.detected.t,auto:false};
  render();
};
function inTrim(t){
  if(t>=run.from-.5/run.fileHz&&t<=run.to+.001)return true;
  note('Choose a frame within the analysed section.');return false;
}
on('goStart',()=>{setTime(run.start.t);goViewer()});
on('setStart',()=>{
  video.pause();const t=currentTime();if(!inTrim(t))return;
  run.start={kind:run.start.kind,t,auto:false};render();
});
on('pushHere',()=>{
  video.pause();const t=currentTime();if(!inTrim(t))return;
  if(t<=run.start.t||t>run.start.t+.8*run.factor){note('Choose a push-off within 0.8 seconds after first movement.');return}
  run.start.release=t;render();
});

function checkpoint(){
  history.push(structuredClone(run.contacts));if(history.length>60)history.shift();
}
function markContact(existing=null){
  startAction('Find the first frame of ground contact. Tap the tip of the landing shoe.',p=>{
    const t=currentTime();if(!inTrim(t))return;
    if(run.start.t!=null&&t<=run.start.t){note('Choose a landing after first movement.');return}
    if(run.contacts.some(c=>c!==existing&&Math.abs(c.t-t)/run.factor<.08)){note('A landing is already marked near this time. Select its step to edit it.');return}
    checkpoint();
    const c=existing??{};delete c.shin;delete c.trunk;Object.assign(c,p,{t,manual:true});
    if(c.off<=t)c.off=null;
    if(!existing)run.contacts.push(c);
    run.contacts.sort((a,b)=>a.t-b.t);selected=c;
    stopAction();render();
  });
}
function markAngle(kind){
  const c=selected;
  stopAction();setTime(c.t+.05/run.fileHz);$('bones').checked=true;
  const shin=kind==='shin';
  startAction(shin?'Tap the centre of the landing ankle.':'Tap the centre of the hips.',a=>{
    mark=a;
    startAction(shin?'Tap the centre of the knee on the same leg.':'Tap the centre of the shoulders.',b=>{
      if(Math.abs(video.currentTime-c.t)>.65/run.fileHz){
        stopAction();note('Keep both points on the touchdown frame. Choose the angle again.');return;
      }
      if(Math.hypot(a.x-b.x,a.y-b.y)<.02*canvas.height){say('tip','Points too close. Tap the second joint again.');return}
      checkpoint();c[kind]={a,b,angle:measuredAngle(a,b,run.info.dir,kind)};c.manual=true;
      stopAction();render();
    });
  });
}
function table(){
  const {after,rows}=result;
  const ledger=$('ledger');ledger.replaceChildren();
  const index=after.indexOf(selected);
  $('undo').disabled=!history.length;
  say('stepNote',(!rows.length?'Pause at a landing and choose Add touchdown. ':'Choose a step to jump to its frame or correct it. ')+(run.start.t!=null?'Time starts at first movement. Step 1 length uses the front toe in the set position when visible.':'The first visible landing sets time zero.')+' Intervals use capture time. An asterisk marks a manual edit.');
  for(const [i,r] of rows.entries()){
    const row=document.createElement('tr');
    if(i===index)row.classList.add('active');
    if(i>0&&run.usable&&!result.avg.rows[i-1].valid)row.classList.add('warning');
    const td=document.createElement('td'),b=document.createElement('button');
    b.textContent='Step '+(i+1)+(after[i].manual?' *':'');td.append(b);row.append(td);
    for(const [value,d] of [[r.timeS,3],[r.lengthM,2],[r.intervalMs,0],[r.contactMs,0],[r.flightMs,0],[r.cadenceHz,2],[r.speedMps,2],[r.accelerationMps2,1],[r.shinDeg,0],[r.trunkDeg,0]]){
      const cell=document.createElement('td');cell.textContent=fmt(value,d);row.append(cell);
    }
    row.onclick=()=>{stopAction();selected=after[i];setTime(selected.t+.05/run.fileHz);table();goViewer()};
    ledger.append(row);
  }
  const editor=$('stepEditor');editor.replaceChildren();
  function button(label,fn){
    const b=document.createElement('button');b.textContent=label;b.className='minor';b.onclick=fn;editor.append(b);
  }
  if(index>=0){
    const tag=document.createElement('strong');tag.textContent='Step '+(index+1);editor.append(tag);
    button('Move touchdown',()=>markContact(selected));
    button('Mark shin',()=>markAngle('shin'));
    button('Mark trunk',()=>markAngle('trunk'));
    if(selected.off!=null)button('View toe-off',()=>{setTime(selected.off+.05/run.fileHz);goViewer()});
    button('Set toe-off here',()=>{
      video.pause();const t=currentTime();
      if(t<=selected.t || t>selected.t+.32*run.factor || t>=(after[index+1]?.t??run.to)){
        note('Pause on the last grounded frame after this touchdown and before the next landing.');goViewer();return;
      }
      checkpoint();selected.off=t;selected.manual=true;render();
    });
    button('Remove',()=>{checkpoint();run.contacts=run.contacts.filter(c=>c!==selected);selected=null;stopAction();render()});
  }
}
on('add',()=>markContact());
on('undo',()=>{if(history.length){stopAction();run.contacts=history.pop();selected=null;render()}});
function round(k,v){return typeof v==='number'?+v.toFixed(4):v}
on('export',()=>{
  const keys=['step','timeS','lengthM','intervalMs','contactMs','flightMs','cadenceHz','speedMps','hipSpeedMps','accelerationMps2','shinDeg','trunkDeg'];
  const {steps,splits,...meta}=result.data;
  const rows=[['metric','value'],...Object.entries(meta),['distanceEnabled',run.usable],['timingReliable',run.precise],[],[...keys,'fileTimeS','toeOffFileS','edited','shinEdited','trunkEdited']];
  steps.forEach((s,i)=>rows.push([...keys.map(k=>s[k]),result.after[i].t,result.after[i].off,!!result.after[i].manual,!!result.after[i].shin,!!result.after[i].trunk]));
  rows.push([],['metres','seconds','source'],...splits.map(s=>[s.metres,s.seconds,s.source]),[],['fileTimeS','elapsedS','hipDistanceM','hipSpeedMps','accelerationMps2'],...result.path.map(p=>[p.t,p.time,p.x,p.speed,p.acc]));
  const csv=rows.map(row=>row.map(v=>round('',v)??'').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
  const link=document.createElement('a');link.href=url;link.download='sprint-analysis.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
});
function frameNotice(){
  say('framePrivacy',$('include').checked?'The crops may show nearby athletes or spectators. Only share images you have permission to send.':'Only measurements and the selected start type will be sent. Your name, filename and video are excluded.');
}
$('include').onchange=frameNotice;
on('copy',async()=>{
  const text=JSON.stringify(result.data,round,2);
  try{await navigator.clipboard.writeText(text);say('copy','Copied');setTimeout(()=>say('copy','Copy measurements for a coach'),2400)}
  catch{const box=document.createElement('textarea');box.value=text;$('feedback').replaceChildren(box);box.select()}
});
on('ask',async()=>{
  if(!result.rows.length){say('feedback','Add a landing under Steps before requesting a review.');return}
  if(result.rows.length>45){say('feedback','Trim to 45 landings or fewer.');return}
  const job=review=new AbortController(),report=result.data;
  $('ask').disabled=true;say('feedback','Preparing your review…');
  try{
    let still;
    if($('include').checked){
      video.pause();
      const times=[run.start.t??run.info.samples[0].t,...result.after.slice(0,2).map(c=>c.t)];
      const frames=times.map(t=>nearest(run.info.samples,t));
      if(frames.some((f,i)=>!f||Math.abs(f.t-times[i])>.08*run.factor))throw Error('Missing athlete at a selected frame. Untick the images or reselect the athlete.');
      still=await contactSheet(video,clip,times,frames,run.info.px);
    }
    job.signal.throwIfAborted();say('feedback','Reviewing the recorded steps…');
    const response=await fetch('https://chart.tommytools.dev/api/sprint-coach',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({report,still},round),signal:job.signal,credentials:'omit'});
    const answer=await response.json();
    if(!response.ok)throw Error(answer.error||'Review unavailable. Please try again later.');
    if(job.signal.aborted)return;
    const out=$('feedback'),f=answer.feedback;out.replaceChildren();
    function section(name,value){const h=document.createElement('h3'),p=document.createElement('p');h.textContent=name;p.textContent=value;out.append(h,p)}
    if(still)section('Visual start check',types[f.visualStart]);
    for(const [key,title] of Object.entries({assessment:'What the clip shows',priority:'One priority',cue:'Cue',practice:'Try this',retest:'How to check',limitations:'Limits'}))section(title,f[key]);
    section('AI review',answer.model+' · Check these suggestions against the video.');
  }catch(e){if(!job.signal.aborted)say('feedback',e.message||'AI review unavailable. Your local results are unchanged.')}
  finally{if(review===job)$('ask').disabled=false}
});

function closeCamera(){
  if(!live)return;
  const camera=live;live=null;camera.abort.abort();clearTimeout(camera.limit);
  if(camera.recorder?.state==='recording')camera.recorder.stop();
  camera.stream?.getTracks().forEach(t=>t.stop());camera.task?.close();
  video.srcObject=null;
}
on('record',async()=>{
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){$('camera').click();return}
  clear();
  const camera=live={abort:new AbortController()};
  mode('live');show('liveStart');show('liveStop',false);$('liveStart').disabled=true;
  say('clipName','Allow camera access to preview your pose. Capture a side view, then review the saved frames.');say('badge','Live preview');
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:60}},audio:false});
    if(camera!==live){stream.getTracks().forEach(t=>t.stop());return}
    camera.stream=stream;video.srcObject=stream;
    if(video.readyState<2)await waitVideo(video,'loadeddata');
    await video.play();
    if(camera!==live)return;
    canvas.width=video.videoWidth;canvas.height=video.videoHeight;
    $('liveStart').disabled=false;say('clipName','Loading live body points… Recording stops after 20 seconds.');
    const task=await createPose(camera.abort.signal);
    if(camera!==live){task.close();return}
    camera.task=task;say('clipName','Live angles are a preview. Record up to 20 seconds, then select an athlete and analyse the frames.');
    let last=-1,firstX;
    function frame(){
      if(live!==camera)return;
      if(last!==video.currentTime&&video.readyState>=2){
        last=video.currentTime;
        const p=task.detectForVideo(video,performance.now()).landmarks[0]?.map(o=>({x:o.x*canvas.width,y:o.y*canvas.height,v:o.visibility}));
        if(p&&firstX==null)firstX=p[23].x;
        paint(canvas,{points:p,dir:p&&p[23].x<firstX-.03*canvas.width?-1:1});
      }
      requestAnimationFrame(frame);
    }
    frame();
  }catch(e){
    if(camera!==live)return;
    if(camera.stream&&!$('liveStart').disabled){say('clipName','Live points unavailable. You can still record and review the video.');return}
    clear();note('Camera unavailable. Allow camera access or choose a saved video.');
  }
});
on('liveClose',clear);
on('liveStart',()=>{
  const camera=live,chunks=[];
  if(!camera?.stream)return;
  try{
    const mimeType=['video/mp4;codecs=avc1.42E01E','video/mp4','video/webm;codecs=vp8','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
    const rec=camera.recorder=new MediaRecorder(camera.stream,mimeType?{mimeType}:undefined);
    rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    rec.onstop=()=>{
      if(camera!==live)return;
      const name=rec.mimeType.includes('mp4')?'sprint.mp4':'sprint.webm';
      openFile(new File(chunks,name,{type:rec.mimeType}));
    };
    rec.onerror=()=>{clear();note('Recording failed. Choose an existing clip instead.')};
    rec.start();say('badge','● Recording');show('liveStart',false);show('liveStop');
    camera.limit=setTimeout(()=>{if(rec.state==='recording')rec.stop()},20000);
  }catch{clear();note('Recording is unavailable in this browser. Choose a saved video.') }
});
on('liveStop',()=>{if(live?.recorder?.state==='recording')live.recorder.stop()});
window.addEventListener('pagehide',()=>{if(live)clear()});
mode('home');
