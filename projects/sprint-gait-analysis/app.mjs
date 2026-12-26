import {clamp,nearest,poseAngles} from './analysis.mjs?v=9';
import {frameLimit,readClip,scanVideo,analyseClip,contactSheet,seek,createPose,waitVideo} from './video.mjs?v=10';
import {cameras} from './camera.mjs';
import {cameraSettings,cameraLabel,phoneMotion,motionSummary,levelLabel,bodyGuide,rangeLabel,measureLane} from './capture.mjs';
import {prepare,calculate,types,measuredAngle,gateComparison} from './report.mjs?v=10';
import {pointOnVideo,paint,plot,drawShinStep} from './draw.mjs?v=10';
import {kph} from './review.mjs?v=7';
import {mechanicsFields} from './mechanics.mjs?v=7';
import {prepareView,showForm,markPhase} from './form-view.mjs?v=7';

const $=id=>document.getElementById(id);
const show=(id,yes=true)=>$(id).hidden=!yes;
const say=(id,text)=>$(id).textContent=text;
const on=(id,fn)=>$(id).onclick=fn;
const num=id=>Number($(id).value);
const fmt=(n,d=2,unit='')=>Number.isFinite(n)?n.toFixed(d)+unit:'—';
const note=message=>{say('notice',message||'');show('notice',!!message)};
const video=$('video'),canvas=$('canvas');
const goViewer=()=>$('player').scrollIntoView({block:'nearest'});
const metric=()=>$('speedUnit').value==='mps';
const speedNumber=v=>metric()?v:kph(v);
const speedLabel=()=>metric()?'m/s':'km/h';
const formatSpeed=v=>fmt(speedNumber(v),1,' '+speedLabel());
let shownStep=-1;
$('examplePoints').onchange=()=>{
  const active=$('examplePoints').checked;
  $('examplePose').src='sprint.svg?v=6'+(active?'#overlay':'');
  $('examplePose').alt='Side view of a sprinter'+(active?' showing the trunk and knee angles':'');
};
let clip=null, reference=null, pins=[], run=null, result=null;
let action=null, mark=null, pending=null, live=null, history=[],selected=null;
let generation=0,review=null,zoom=1,centre=null;
let analysisKey=null,reviewTimer=null;
const analysisCache=new Map();
let reading=null,finder=null,previewTo=null;
let lane=null;
const phases={acceleration:'Acceleration',transition:'Acceleration to upright',upright:'Upright running'};
const driving=()=>run.start.kind!=='fly'||run.start.auto&&['acceleration','transition'].includes(run.phase);
$('autoReview').onchange=()=>{
  if(!$('autoReview').checked)$('shareFrames').checked=false;
  $('shareFrames').disabled=!$('autoReview').checked;
  show('framePrivacy',$('autoReview').checked);
};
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
function setZoom(value){
  zoom=value;
  const next=zoom===3?1:zoom+1;
  say('zoom',value+'×');
  $('zoom').setAttribute('aria-label','Zoom '+value+'×. Change to '+next+'×');
  $('zoom').title='Change to '+next+'×';
  // Keep the entire tracked body and angle labels in wide, short crops.
  const ratio=run?.info.px/canvas.width;
  $('screen').style.setProperty('--fit',zoom>1&&ratio?Math.min(86,ratio*zoom*156)+'cqw':'0px');
  refresh();
}
on('zoom',()=>setZoom(zoom===3?1:zoom+1));
window.addEventListener('resize',()=>{if(clip&&zoom!==1)refresh()});
function mode(state){
  const has=state!=='home', done=state==='result', cam=state==='live', busy=state==='busy';
  document.body.classList.toggle('review',has);
  document.body.classList.toggle('analysed',done);
  show('intro',!has);show('traces',done);
  show('gates',done);
  if(!done){$('gates').open=false;resetGates()}
  if(!done)$('screen').style.removeProperty('--fit');
  $('seek').min=done?run.from:0;
  $('seek').max=done?run.to:clip?.duration||1;
  if(done)show('scanBand',false);
  show('poster',!has);show('player',has);show('homeNotes',!has);
  show('setup',!done);show('empty',!has);show('summary',done);show('results',done);
  show('automation',!busy&&!cam);
  show('shareChoice',!has);show('framePrivacy',!has&&$('autoReview').checked);
  show('loaded',has&&!cam);show('change',state==='setup');show('clipName',has);
  show('zoom',done);show('transport',has&&!cam&&!busy);show('busy',busy);show('liveBtns',cam);
  $('setup').inert=busy;
  say('setupTitle',cam?'Live camera':has?'Run setup':'Analyse a sprint');
}
function clear(){
  reading?.abort();reading=null;finder?.abort();finder=null;setScanning(false);
  zoom=1;say('zoom','2×');magnify();generation++;stopReview();analysisCache.clear();pending?.abort();closeCamera();video.pause();
  clip?.input?.dispose();clip=null;reference=null;pins=[];run=result=selected=null;
  stopAction();history=[];
  const old=video.getAttribute('src');
  video.removeAttribute('src');video.load();
  if(old?.startsWith('blob:'))URL.revokeObjectURL(old);
  $('visualOption').open=false;$('cameraMode').value='auto';show('scanBand',false);
  show('devicePanel',false);show('rangeStatus',false);
  $('mode').value='auto';$('factor').value='1';$('known').value='';
  $('more').open=false;$('bones').checked=true;$('playback').value='1';video.playbackRate=1;
  $('scaleCheck').open=false;
  $('ticks').replaceChildren();say('readout','');say('badge','');say('feedback','');
  $('analysisReport').open=false;
  note('');mode('home');
}
function setTime(t,pause=true){
  if(!clip||pending)return;
  if(pause)video.pause();
  video.currentTime=clamp(t,run?.from??0,Math.max(0,(run?.to??clip.duration)-.001));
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
  $('seek').setAttribute('aria-valuetext',fmt(t,3)+' seconds in video');
  const f=atFrame(t), path=result?.path||[],mv=nearest(path,t);
  const a=action?mark:null;
  const pin=!run&&nearest(pins,t);
  let landing=null,step=0;
  if(result) {
    step=result.after.findIndex(o=>t>=o.t-.5/run.fileHz&&t<=(o.off??o.t+.05*run.factor)+.5/run.fileHz)+1;
    if(step)landing=result.after[step-1];
    syncTimeline(t,mv);
  }
  const track=f?.points;
  $('readout').style.right=track&&zoom===1&&track[23].x>.7*canvas.width?'44%':'';
  magnify(track?{x:(track[23].x+track[24].x)/2,y:(track[23].y+track[24].y)/2}:landing&&run?.info?.px?{x:landing.x,y:landing.y-.41*run.info.px}:null);
  const sequence=result?.phases[shownStep];
  const support=step?result.phases[step-1]?.support?.full??result.forms[step-1]?.support:null;
  const atToe=!!f&&f===sequence?.toe?.frame;
  const atPeak=!!f&&f===sequence?.front?.frame;
  const fullSupport=support&&f&&Math.abs(f.t-support.t)<.45/run.fileHz?support:null;
  const atTouchdown=landing&&Math.abs(t-landing.t)<.5/run.fileHz?{...landing,shin:result.shins[step-1]}:null;
  paint(canvas,{points:f?.points,dir:result?.shinDir??run?.info.dir,show:$('bones').checked,landing,step,atTouchdown,fullSupport,
    groundSlope:result?.ground.slope,touchdownOnly:!!run&&driving(),
    targets:visibleTargets(t),
    atToe:atToe?sequence.toe:null,atPeak:atPeak?sequence.front:null,mark:a,pin:pin&&Math.abs(pin.t-t)<.1?pin:null});
  const inRange=run&&t>=run.from-.001&&t<=run.to+.002;
  const phase=fullSupport?' · Support':atTouchdown?' · Landing':atToe?' · Toe-off':atPeak?' · Front peak':'';
  say('badge',action?'Tap frame':!run?pins.length?'Athlete selected':'':!inRange?'Outside trim':step?'Step '+step+phase:atPeak?'Step '+(shownStep+1)+' · Front peak':run.manual?'Manual':!f?.points?'Pose unclear':types[run.start.kind]);
  say('readout',mv&&Math.abs(mv.t-t)<.06*run.factor&&mv.speed!=null?formatSpeed(mv.speed)+(mv.acc!=null?'\n'+fmt(mv.acc,1,' m/s²'):''):'');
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
  if(video.paused)previewTo=null;
  const previewing=previewTo!=null;
  $('previewRun').querySelector('use').setAttribute('href',previewing?'#pauseIcon':'#playIcon');
  say('previewLabel',previewing?'Pause':'Preview');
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
  if(previewTo!=null&&!video.seeking&&t>=previewTo){
    setTime(previewTo-.5/clip.fps);return;
  }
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
on('previewRun',()=>{
  if(!clip||finder||pending||run)return;
  if(previewTo!=null&&!video.paused){video.pause();return}
  stopAction();setTime(num('from'));
  previewTo=Math.min(num('to'),clip.duration);
  goViewer();
  video.play().catch(()=>{previewTo=null;updatePlay();note('Preview unavailable. Use the timeline to review the selection.')});
});
$('seek').oninput=()=>setTime(num('seek'));
$('seek').onkeydown=e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
    e.preventDefault();stepBy(e.key==='ArrowRight'?1:-1);
  }
};
$('playback').onchange=()=>video.playbackRate=num('playback');
$('bones').onchange=()=>refresh();
window.addEventListener('keydown',e=>{
  if(e.defaultPrevented)return;
  if(e.key==='Escape')stopAction();
  if(!clip||pending||document.querySelector('dialog[open]')||e.target.closest('input,select,button,summary,textarea,.scroll'))return;
  if([' ','ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault();if(e.key===' ')togglePlay();else stepBy(e.key==='ArrowRight'?1:-1);
  }
});
on('guideBtn',()=>$('guide').showModal());
on('methodBtn',()=>$('method').showModal());
for(const id of ['pick','change'])on(id,()=>$('file').click());
on('reset',()=>{clear();$('height').focus()});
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
async function openFile(file,capture=null){
  const shareFrames=$('shareFrames').checked&&$('autoReview').checked;
  $('shareFrames').checked=false;
  clear();
  lane=null;
  const id=generation;
  const job=reading=new AbortController();
  // Start loading the local detector as soon as the user picks a video.
  // Opening the file and any necessary HEVC conversion run in parallel.
  const prepared=createPose(job.signal,true).catch(()=>null);
  let scanning=false;
  note('Reading video…');
  try{
    const info=await readClip(file,video,msg=>{if(id===generation)note(msg)},job.signal);
    if(id!==generation){info.input?.dispose();return}
    reading=null;
    clip=info;
    clip.capture=capture;
    if(capture){
      show('devicePanel');say('deviceHeading','Recording checks');
      say('deviceInfo',cameraLabel(capture.settings));say('groundInfo','');
      say('levelInfo',levelLabel(motionSummary(capture.motion))||'No phone motion data. Using the video background.');
      say('rangeInfo',rangeLabel(capture.range));
    }
    canvas.width=clip.width;canvas.height=clip.height;
    $('seek').max=clip.duration;
    setWindow(0,clip.duration);
    $('from').max=$('to').max=clip.duration;
    $('fps').value=+clip.fps.toFixed(2);show('fpsField',clip.unknown);
    say('clipName',file.name+' · '+fmt(clip.duration,2,' s')+' · '+(clip.unknown?'Check file fps':fmt(clip.fps,1,' fps')));
    clip.broadcast=/screen.?record|broadcast/i.test(file.name);
    mode('setup');updateSetup();refresh(0);updatePlay();goViewer();
    note(clip.unknown?'Check the frame rate before analysing.':'');
    scanning=true;
    await findRun(job,prepared,shareFrames);
  }catch(e){if(id===generation){clear();note(e.message)}}
  finally{if(!scanning)prepared.then(model=>model?.close())}
}
function setScanning(active){
  show('autoProgress',active);
  $('autoReview').disabled=active;
  if(active)show('runnerChoices',false);
  for(const id of ['scan','manual','choose'])$(id).disabled=active;
  $('more').inert=active;
  $('slowTiming').inert=active;
  if(active){
    for(const id of ['windowTools','confirmWindow','runPick','scanBand'])show(id,false);
  }
}
function setWindow(a,b){
  $('from').value=a.toFixed(3);
  $('to').value=Math.min(b,a+frameLimit/clip.fps).toFixed(3);
}
const rangeText=(a,b)=>fmt(a)+' – '+fmt(b)+' s';
const runName=kind=>kind==='blocks'?'Block start':types[kind]+(kind==='fly'?' sprint':' start');
function selectRun(index){
  const found=clip.runs[index];
  stopAction();
  clip.finding=found;clip.needsTrim=false;clip.edited=false;
  $('runPick').value=index;
  setWindow(found.from,found.to);
  updateSetup();
  setTime(found.preview);
}
$('runPick').onchange=()=>{selectRun(num('runPick'));autoAnalyse()};
function autoAnalyse(){
  if(!clip||run||finder||pending||clip.needsTrim||clip.unknown||!$('autoTrack').checked||
      !clip.finding||clip.finding.multiple&&!pins.length)return;
  if(!$('height').validity.valid){
    clip.waiting=true;note('Enter athlete height to start tracking.');return;
  }
  clip.waiting=false;
  analyse(false);
}
$('height').onchange=()=>{if(clip?.waiting)autoAnalyse()};
function finishScan(found,message){
  finder=null;setScanning(false);
  clip.runs=found?.runs||[];
  $('runPick').replaceChildren(...clip.runs.map((r,i)=>new Option('Run '+(i+1)+' of '+clip.runs.length+' · '+rangeText(r.from,r.to),i)));
  if(clip.runs.length){
    selectRun(found.index);return;
  }
  clip.finding=found;clip.needsTrim=true;clip.edited=false;
  clip.reason=message||(found?.still?'No sustained movement found.':'No clear sprint found.');
  updateSetup();
  if(found?.preview!=null)setTime(found.preview);
}
async function findRun(job=new AbortController(),prepared=null,shareFrames=false){
  if(!clip||run||pins.length||finder||pending)return;
  video.pause();stopAction();
  finder=job;
  setScanning(true);
  say('autoTitle','Looking for movement…');say('scanAction','Skip');
  say('autoNote','Sampling the recording on this device');
  $('autoProgress').removeAttribute('value');
  // Seeking paired frames in the native player can take longer on phones.
  // Allow one extension only for a scan making progress past halfway.
  let latest=0,lastProgress=0;
  const timeout=()=>{if(finder===job){job.abort();finishScan(null,'Scan timed out.')}};
  let timer=setTimeout(()=>{
    if(latest>.5&&performance.now()-lastProgress<4000)timer=setTimeout(timeout,20000);
    else timeout();
  },30000);
  try{
    const found=await scanVideo(clip,video,(f,label)=>{
      if(job!==finder)return;
      latest=f;lastProgress=performance.now();
      if(f>=.92){
        clearTimeout(timer);timer=setTimeout(timeout,21000);
        say('autoNote',shareFrames?'Checking small video frames with OpenAI':'Checking timed poses with OpenAI');
      }
      $('autoProgress').value=f;
      if($('autoTitle').textContent!==label)say('autoTitle',label);
    },job.signal,prepared,clip.rateChosen?num('factor'):1,{ai:$('autoReview').checked,shareFrames});
    if(job===finder){
      finishScan(found);
      if(prepared)autoAnalyse();
    }
  }catch{
    if(job===finder)finishScan(null,'Preview unavailable.');
  }finally{clearTimeout(timer)}
}
on('scanAction',()=>{
  if(finder){finder.abort();finishScan(null,'Scan skipped.');return}
  if(clip.edited&&clip.runs?.length){selectRun(num('runPick'));return}
  if(!clip.runs?.length){findRun();return}
  $('more').open=true;$('from').focus();
});
const speedName=factor=>$('factor').querySelector('option[value="'+factor+'"]').textContent;
function timingLabel(timing){
  if(timing?.uncertain)return timing.source==='variable'?'Variable speed':'Speed uncertain';
  const source={motion:'motion estimate',ai:'AI and motion estimate',edit:'file edit estimate',manual:'set by you',recorded:'recorded'};
  const label=source[timing?.source];
  return speedName(timing?.factor||1)+(label?' ('+label+')':'');
}
function rateInfo(){
  if(clip.rateChosen)return {factor:num('factor'),source:'manual'};
  return clip.finding?.timing??{factor:clip.playbackHint||1,source:clip.variable?'variable':clip.playbackHint?'uncertain':'normal',uncertain:!!(clip.variable||clip.playbackHint)};
}
function setupTiming(found){
  const timing=rateInfo(),slow=!!(timing.uncertain||timing.factor>1||found?.timing?.uncertain);
  const container=$(slow?'slowTiming':'timingFields');
  if($('rateField').parentElement!==container)container.append($('rateField'));
  show('slowTiming',slow);
  if(!clip.rateChosen)$('factor').value=timing.uncertain?'':String(timing.factor);
  if(slow){
    say('rateNote',timing.uncertain?(timing.source==='variable'?'Speed changes in this file. Trim to one speed and set it below.':
      'File speed uncertain. Positions are available. Confirm playback speed for timing.'):timingLabel(timing));
    $('factor').setAttribute('aria-describedby','rateNote');
  }else $('factor').removeAttribute('aria-describedby');
  say('scan',timing.uncertain?'Analyse positions':timing.factor>1?'Analyse at '+speedName(timing.factor):'Analyse run');
  $('scan').disabled=!!(finder||clip.needsTrim||found?.multiple&&!pins.length);
  $('manual').disabled=!!finder;
}
function runnerChoices(found){
  const area=$('runnerChoices');
  area.replaceChildren();
  const visible=!!(found?.targets?.length&&!pins.length&&!clip.edited&&!clip.needsTrim);
  show('runnerChoices',visible);
  if(!visible)return;
  const label=document.createElement('p');
  label.textContent='Choose your runner from left to right at '+fmt(found.preview,2,' s')+'.';
  area.append(label);
  found.targets.forEach(({x,y,floor,size,upright},i)=>{
    const b=document.createElement('button');b.className='minor';b.textContent='Runner '+(i+1);
    b.onclick=()=>{
      setTime(found.preview);
      pins=[{t:found.preview,x:x*clip.width,y:y*clip.height,floor:floor*clip.height,size:size*clip.height,upright}];
      $('from').value=found.preview.toFixed(3);
      changeWindow();refresh();autoAnalyse();
    };
    area.append(b);
  });
}
function visibleTargets(t){
  if(run||action||$('runnerChoices').hidden||Math.abs(t-clip.finding?.preview)>.6/clip.fps)return;
  return clip.finding?.targets;
}
function updateSetup(){
  show('clearScale',!!reference);show('clearTarget',pins.length>0);
  show('scanAction',!pins.length);
  const a=num('from'),b=Math.min(clip.duration,num('to'));
  const fps=clip.unknown?num('fps'):clip.fps;
  const valid=a>=0&&b-a>=.18;
  const full=a<.001&&b>=clip.duration-.001;
  const found=clip.finding,choices=clip.runs?.length||0;
  const camera=clip.broadcast?'broadcast':found?.camera;
  const tag=clip.edited?'Selected section':clip.needsTrim?'Choose a section':
    found?.multiple?'Multiple athletes':found?.kind?runName(found.kind):'Possible sprint';
  say('autoTitle',tag);
  const parts=[clip.needsTrim?clip.reason+' Adjust the times or confirm the section below.':null,
    choices&&!clip.edited?(found.ai?'AI scan':'On-device scan'):null,
    choices?(found.multiple?'Group':'Single runner'):null,
    choices&&found.multiple&&found.kind?runName(found.kind):null,
    !clip.edited?phases[found?.phase]:null,
    choices&&rateInfo().factor===1&&!rateInfo().uncertain?timingLabel(rateInfo()):null,
    cameras[camera],!clip.edited&&found?.dir?(found.dir>0?'Left to right':'Right to left'):null,
    !clip.edited&&found?.limited?'Limited to '+frameLimit+' frames':null,clip.converted?'HEVC converted locally':null];
  if(camera==='broadcast')parts.push('Angles and timing only');
  say('autoNote',parts.filter(Boolean).join(' · '));
  say('scanAction',!choices?'Scan again':clip.edited?'Restore trim':'Adjust');
  show('runPick',choices>1&&!pins.length);
  show('windowTools',valid);
  say('windowTime',rangeText(a,b));
  const n=Math.round((b-a)*fps),total=Math.max(n,Math.round(clip.duration*fps));
  const skipped=Math.min(99,Math.round(100*(1-n/total)));
  say('frameEstimate',skipped>0?'Track ≈'+n+' of '+total.toLocaleString('en-IE')+' frames · '+skipped+'% skipped':'Track about '+n+' frames');
  show('confirmWindow',!!clip.needsTrim&&valid);
  say('confirmWindow',full?'Use full clip':'Use '+rangeText(a,b));
  show('expandWindow',!full&&!pins.length&&clip.duration*fps<=frameLimit);
  setupTiming(found);
  runnerChoices(found);
  show('scanBand',valid&&!full);
  $('scanBand').style.left=100*a/clip.duration+'%';
  $('scanBand').style.width=100*Math.max(0,b-a)/clip.duration+'%';
  say('choose',pins.length?'Re-select at this frame':'Select athlete');
  say('targetNote',pins.length?pins.length+' selection'+(pins.length>1?'s':'')+' · '+pins.map(p=>fmt(p.t,2,' s')).join(', ')+'. Add a selection if the track drifts.':found?.multiple?'Pause just before the start and select your runner.':'Optional for a single runner.');
  say('scaleNote',reference?'Standing height marked at '+fmt(reference.t,2,' s')+' · '+fmt(reference.px,0,' px')+'.':'Automatic scale uses body proportions. For a better reference, pause on the athlete standing upright at the same distance.');
}
function changeWindow(){
  video.pause();clip.edited=true;clip.needsTrim=false;updateSetup();
}
for(const id of ['from','to'])$(id).onchange=changeWindow;
on('confirmWindow',changeWindow);
on('expandWindow',()=>{setWindow(0,clip.duration);changeWindow()});
on('setIn',()=>{$('from').value=video.currentTime.toFixed(3);changeWindow()});
on('setOut',()=>{$('to').value=video.currentTime.toFixed(3);changeWindow()});
$('factor').onchange=()=>{
  clip.rateChosen=true;
  updateSetup();
};
$('fps').onchange=()=>{if(!finder)updateSetup()};
on('clearScale',()=>{reference=null;updateSetup()});
on('clearTarget',()=>{pins=[];if(clip.runs?.length)selectRun(num('runPick'));else updateSetup();refresh()});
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
  if(action){action(p);return}
  const choices=visibleTargets(video.currentTime);
  if(choices?.length){
    const distances=choices.map(({x,y})=>Math.hypot(x*clip.width-p.x,y*clip.height-p.y));
    const idx=distances.indexOf(Math.min(...distances));
    if(distances[idx]<.4*choices[idx].size*clip.height){
      $('runnerChoices').querySelectorAll('button')[idx].click();return;
    }
  }
  togglePlay();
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
  if(num('to')<=t ||num('to')-pins[0].t>frameLimit/clip.fps)$('to').value=Math.min(clip.duration,pins[0].t+(frameLimit-1)/clip.fps).toFixed(3);
  changeWindow();
  note('Tracking starts at the first selection. Check the end before any camera cut.');
  if(clip.finding?.multiple)queueMicrotask(()=>autoAnalyse());
}));

async function analyse(manual){
  if(!clip||pending||finder||(!manual&&clip.needsTrim)||!$('height').reportValidity())return;
  clip.waiting=false;
  stopAction();
  // Keep the source timestamps when the suggested window is unchanged.
  // Rounding an edit boundary to milliseconds can include a frame after a cut.
  const auto=!clip.edited&&clip.finding?.from!=null?clip.finding:null;
  const from=auto?.from??num('from'),to=auto?.to??Math.min(clip.duration,num('to')),fps=clip.unknown?num('fps'):clip.fps;
  if(fps<10||fps>1000||from<0||to-from<.18||(!manual&&(to-from)*fps>frameLimit+1)){
    $('more').open=true;note('Check the frame rate and choose between 0.18 and '+fmt(frameLimit/fps,2)+' file seconds for automatic tracking.');return;
  }
  if(pins.length&&Math.abs(from-pins[0].t)>1/fps){
    note('Start at your first selection ('+fmt(pins[0].t,3,' s')+') or clear the selection.');return;
  }
  video.pause();mode('busy');note('');goViewer();
  const abort=new AbortController();pending=abort;
  const suggested=clip.broadcast?'broadcast':clip.finding?.camera;
  const timing=rateInfo();
  const settings={from,to,manual,fps,ref:reference?.px,height:num('height'),factor:timing.factor,timing,
    proposed:auto?.kind,phase:auto?.phase,mode:$('mode').value,cameraMode:$('cameraMode').value,suggested,focused:!!pins.length};
  say('progressMsg','Loading pose model…');say('badge','Analysing');say('readout','');$('progress').value=0;
  const posture=settings.mode==='auto'?clip.finding?.kind:settings.mode;
  clip.fps=fps;clip.pins=pins.map(p=>({...p,upright:settings.mode==='auto'&&p.upright!=null?p.upright:['standing','fly'].includes(posture)}));
  try{
    let firstFrame;
    const frames=manual?[]:await analyseClip(clip,video,from,to,(frac,n,image,points)=>{
      firstFrame??=performance.now();
      const left=(performance.now()-firstFrame)/1000/(n-1)*Math.max(0,(to-from)*fps-n);
      say('progressMsg',n+' frames · '+fmt(frac*100,0,'%')+(n>=8&&left>1?' · About '+Math.ceil(left)+' s left':''));
      $('progress').value=frac;
      paint(canvas,{image,points,show:true});
    },abort.signal);
    if(abort.signal.aborted)return;
    const motion=clip.capture?motionSummary(clip.capture.motion,from,to):null;
    const analysis=prepare(frames,{...settings,scene:manual?null:clip.scene,motion,
      approximateTimestamps:!!(clip.unknown||(!manual&&clip.fallback))});
    if(!manual&&!analysis.info.samples.length)throw Error('No clear pose found. Check the trim, reselect the runner or mark steps manually.');
    if(clip.finding&&!clip.rateChosen)clip.finding.timing=analysis.timing;
    run=analysis;run.markedSlope=clip.markedSlope;history=[];selected=null;pending=null;
    $('angleCurve').value=driving()?'shinDeg':'trunkDeg';
    mode('result');tab(manual||!run.contacts.length?'steps':driving()?'overview':'form');render();
    const complete=result.phases.findIndex((p,i)=>p.touch&&p.support&&p.toe&&p.front&&result.rows[i].strideM!=null);
    const formIndex=complete>=0?complete:result.forms.findIndex((f,i)=>f?.support&&result.rows[i].strideM!=null);
    const clearIndex=formIndex>=0?formIndex:result.forms.findIndex(Boolean);
    const landing=driving()?result.after[result.shins.findIndex(Boolean)]?.t:null;
    const t=landing??run.start.t??result.after[clearIndex]?.t??run.contacts[0]?.t??run.info.samples[0]?.t??from;
    setZoom(!manual&&run.info.px&&run.info.px<canvas.width*.21&&canvas.width>canvas.height*2.15?2:1);
    setTime(t+.05/run.fileHz);
    goViewer();
  }catch(e){
    if(!abort.signal.aborted)note(e.message||'Analysis stopped. Try a shorter clip or mark steps manually.');
  }finally{if(pending===abort){pending=null;mode('setup');refresh()}}
}
on('scan',()=>analyse(false));on('manual',()=>analyse(true));
on('cancel',()=>{pending?.abort();say('progressMsg','Stopping…')});
on('edit',()=>{
  zoom=1;say('zoom','2×');magnify();stopReview();stopAction();video.pause();run=result=null;history=[];selected=null;
  $('ticks').replaceChildren();mode('setup');updateSetup();note('');refresh();goViewer();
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
on('jump',()=>{tab('steps');document.querySelector('[data-tab="steps"]').focus();$('results').scrollIntoView({block:'start'})});
on('reviewForm',()=>{tab('form');document.querySelector('[data-tab="form"]').focus();$('results').scrollIntoView({block:'start'})});
function list(id,rows){
  const grid=$(id).tagName==='DL'?$(id):document.createElement('dl');
  grid.replaceChildren();
  for(const [name,value] of rows){
    const box=document.createElement('div'), label=document.createElement('dt'),data=document.createElement('dd');
    label.textContent=name;data.textContent=value;box.append(label,data);grid.append(box);
  }
  if(grid!==$(id))$(id).replaceChildren(grid);
}
function resetGates(){
  for(const key of ['gateSpacing','gateSeconds','multiplier'])$(key).value='';
  for(const key of ['seeEntry','seeExit','gateResults'])show(key,false);
  say('gateNote','');
}
function showGates(){
  const marks=run.gateMarks??{};
  const valid=id=>$(id).validity.valid&&num(id)>0?num(id):null;
  const values={...marks,metres:valid('gateSpacing'),seconds:valid('gateSeconds'),trial:valid('multiplier')};
  const {metrics:m,error,warning}=gateComparison(run,values);
  const available=!!(run.usable&&run.info.moves&&!run.manual&&!run.timing.uncertain);
  const started=marks.entry!=null||marks.exit!=null||$('gateSpacing').value||$('gateSeconds').value;
  for(const id of ['markEntry','markExit','gateSpacing','gateSeconds'])$(id).disabled=!available;
  show('clearGates',!!started);
  show('gateResults',!!m);
  say('gateNote',!available||started?error||warning||'':'');
  run.gateMetrics=m;
  if(!m)return;
  const signed=(n,d=1,unit='%')=>(n>0?'+':'')+fmt(n,d,unit);
  const speed=v=>fmt(speedNumber(v),2);
  const rows=[
    ['Distance (m)',fmt(m.gateSpacingM),fmt(m.gateVideoDistanceM),signed(m.gateDistanceDeltaPct)],
    ['Time (s)',fmt(m.gateTimeS,3),fmt(m.gateVideoTimeS,3),signed(m.gateTimeDeltaMs,0,' ms')],
    ['Mean ('+speedLabel()+')',speed(m.gateSpeedMps),speed(m.gateVideoSpeedMps),signed(m.gateSpeedDeltaPct)]
  ];
  $('gateRows').replaceChildren(...rows.map(values=>{
    const row=document.createElement('tr');
    values.forEach((v,i)=>{
      const cell=document.createElement(i?'td':'th');
      if(!i)cell.scope='row';
      cell.textContent=v;row.append(cell);
    });
    return row;
  }));
  say('gateScale',warning?'Scale correction withheld.':'Distance multiplier for this run is '+
    fmt(m.gateScaleMultiplier,4)+'×. Check it on a separate run with the same camera setup.');
  show('gateTrial',!warning);
  say('trialResult',m.trialMultiplier?'Adjusted distance '+fmt(m.trialDistanceM,2,' m')+
    ' ('+signed(m.trialDistanceDeltaPct)+') · Mean speed '+speed(m.trialSpeedMps)+' '+speedLabel()+
    ' ('+signed(m.trialSpeedDeltaPct)+')':'');
}
for(const name of ['Entry','Exit']){
  const key=name.toLowerCase(),button='see'+name;
  on('mark'+name,()=>{
    video.pause();stopAction();
    const f=atFrame(video.currentTime);
    if(!f||!run.info.samples.some(p=>p.t===f.t)){
      say('gateNote','Move to a frame with a visible hip track. The marks are unchanged.');return;
    }
    run.gateMarks={...run.gateMarks,[key]:f.t};
    show(button);say(button,fmt(f.t,3,' s'));$(button).setAttribute('aria-label','View '+key+' at '+fmt(f.t,3,' s'));
    setTime(f.t+.05/run.fileHz);showGates();
  });
  on(button,()=>{setTime(run.gateMarks[key]+.05/run.fileHz);goViewer()});
}
for(const id of ['gateSpacing','gateSeconds','multiplier'])$(id).oninput=showGates;
on('clearGates',()=>{run.gateMarks={};resetGates();showGates();$('markEntry').focus()});
function formatWarnings(){
  const {avg,rows}=result;
  const warnings=[...run.issues];
  if(run.focused)warnings.push('Check for overlap. Re-select in Edit setup if the pose drifts.');
  if(!run.manual&&clip.fallback)warnings.push('Browser seek mode. File frame times are approximate.');
  if(!rows.length)warnings.push('Open Steps to mark a touchdown.');
  if(rows.length===1)warnings.push('Mark a second landing in Steps to measure the interval.');
  if(avg.n===1)warnings.push('Only one step interval. Speed and distance are rough estimates.');
  if(avg.n>=1&&avg.duration>0&&avg.duration*run.hz<40)warnings.push('A one-frame timing change is about '+Math.round(100/(avg.duration*run.hz))+'% of the measured interval.');
  if(avg.n<rows.length-1&&run.usable)warnings.push('Check the highlighted intervals. Implausible steps were excluded.');
  if(avg.speed&&avg.hipSpeed&&Math.abs(avg.hipSpeed-avg.speed)>.14*avg.speed)warnings.push('Shoe and hip speeds disagree by over 14%. Check step positions.');
  if(run.start.t!=null&&result.after.length!==run.contacts.length)warnings.push('Marks before first movement are hidden. Change the start or choose Flying to review them.');
  note(warnings.join(' '));
}
function showScaleCheck(){
  const {checks:c,avg}=result;
  if(!run.usable){
    say('scaleTitle','Speed and distance unavailable');
    say('scaleSource',run.changing?'Camera movement or perspective prevents a stable distance scale.':
      !run.info.px?'Mark standing height in Edit setup to establish the distance scale.':
      'Tracking or the estimated height is too inconsistent for a distance scale. Check the trim and athlete selection.');
    say('scaleComparison','');
    say('scaleLimit','Step timing can still be reviewed from the landing frames.');
    return;
  }
  say('scaleTitle','Scale check · '+(run.ref?'Marked standing height':'Estimated from pose'));
  let source=+run.height.toFixed(1)+' cm corresponds to '+fmt(c.scaleHeightPx,0,' px')+'. ';
  if(c.switchToPoseScalePct!=null){
    source+='Using the pose estimate instead would shift speed and distance by '+
      (c.switchToPoseScalePct>0?'+':'')+fmt(c.switchToPoseScalePct,1,'%')+' for the same frames.';
  }else if(c.poseHeightP10Px!=null){
    source+='Across '+c.poseHeightFrames+' frames, the middle 80% of height estimates span '+
      fmt(c.poseHeightP10Px,0)+'–'+fmt(c.poseHeightP90Px,0,' px')+'.';
  }
  say('scaleSource',source);
  const comparison=c.hipStepDifferencePct==null?'':('Foot and hip speeds differ by '+
    fmt(c.hipStepDifferencePct,1,'%')+' over '+(avg.n===1?'one interval':avg.n+' intervals')+'. Both use the same scale. ');
  const timing=run.repeated||run.approximateTimestamps?'Check for repeated frames and the correct recording speed. ':
    run.perspective?'The runner changes size across the frame. ':'';
  say('scaleComparison',comparison+timing+'Changing the entered height by 1 cm shifts speed and distance by '+
    fmt(c.scaleChangePerCmPct,2,'%')+' for the same frames.');
  say('scaleLimit','These checks show consistency. Absolute accuracy is unverified. '+
    (run.ref?'Check that the standing reference is at the same distance from the camera as the run.':
    'For a better scale, use Edit setup to mark standing height on the running path.'));
}
function render(){
  result=calculate(run,num('known')||null);
  const {data,avg,rows,launch,split,path,after}=result;
  const kind=run.start.kind,fly=kind==='fly';
  say('resultTitle',fly&&driving()?phases[run.phase]:runName(kind));
  const scene=clip.finding;
  say('resultMeta',[
    run.manual?'Manual':scene?.ai?'AI scan':'On-device scan',
    clip.runs?.length>1?'Run '+(num('runPick')+1)+' of '+clip.runs.length:null,
    scene?.multiple?'Group':scene?.kind?'Single runner':null,
    fly&&driving()?null:phases[run.phase],cameras[run.camera],+run.height.toFixed(1)+' cm',
    +run.fileHz.toFixed(1)+' fps file',timingLabel(run.timing)
  ].filter(Boolean).join(' · '));
  list('numbers',[
    ['Landings',rows.length],
    ['Step rate',fmt(avg.cadence,2,' Hz')],
    ['Ground contact',fmt(data.contactMs,0,' ms')],
    ['Flight',fmt(data.flightMs,0,' ms')]
  ]);
  showSpeeds();
  list('distances',[
    ['Mean step',fmt(avg.step,2,' m')],
    ['Mean stride',fmt(avg.stride,2,' m')],
    ['Stride rate',fmt(avg.strideHz,2,' Hz')],
    ['Hip average',formatSpeed(avg.hipSpeed)]
  ]);
  const {peak}=result;
  show('goPeak',!!peak);
  if(peak)say('goPeak','View fastest section · '+rangeText(peak.from,peak.to));
  say('peakNote',!run.usable?'Distance and speed unavailable. Check the camera and height reference.':
    !peak?'Top speed needs 0.5 s of continuous hip tracking, stable scale and reliable timestamps.':
    'Fastest half-second of hip movement.');
  showScaleCheck();showGates();
  $('formStep').replaceChildren(...rows.map((r,i)=>new Option('Step '+(i+1),i)));
  show('formStep',!!rows.length);
  prepareView(result,run);
  shownStep=-2;
  const count=result.forms.filter(Boolean).length;
  say('formNote',count?(fly?'':'Start mechanics differ from upright sprinting. ')+
    'Knees visible at '+count+' of '+rows.length+' landings. Offsets use standing height.'+(run.precise?'':' Frame timing is approximate.'):
    !rows.length?'Mark a landing to review it.':'No reliable view of both legs at touchdown. Check the side view and selected athlete.');
  show('touchCheck',!!count);show('supportCheck',!!count||result.phases.some(p=>p.support));
  $('startKind').value=kind;
  const explain=run.start.auto?(fly?'No clear stationary start detected. ':'Suggested from early movement and hand positions. Check the start type. '):'';
  say('startNote',explain+(fly?'Landing times start at the first contact. Select a start type to mark first movement.':run.start.t==null?'Pause on the first frame of movement, then set it below.':('First movement at '+fmt(run.start.t,3,' s')+' in the file. '+(launch?.release!=null?'Review push-off at '+fmt(launch.release,3,' s')+'.':'Mark the final frame with the front shoe planted.')+(run.changing?'':' Projection uses hip travel '+(launch?.release!=null?'around push-off.':'early in the drive.')))));
  show('startTools',!fly);show('startData',!fly&&!!launch);
  $('goStart').disabled=run.start.t==null;$('pushHere').disabled=!launch;
  if(launch)list('startData',[['Projection',fmt(data.projectionDeg,0,'°')],['Front shin at set',fmt(data.frontShinDeg,0,'°')],['Push angle',fmt(data.pushAngleDeg,0,'°')],['Push time',fmt(data.pushMs,0,' ms')],['Trunk at set',fmt(poseAngles(launch.set.points,run.info.dir)?.lean,0,'°')],['First landing',fmt(rows[0]?.timeS,3,' s')]]);
  list('splits',[5,10,20,30,40,60].map(dist=>{
    const f=split?.entries.find(a=>a.d===dist);
    return [dist+' m'+(f?.time?(f.observed?' · video':' · model'):''),fmt(f?.time,2,' s')];
  }));
  show('splits',!fly&&!!path.length);show('maxField',!fly&&!!path.length);
  say('fitText',fly?'Split estimates need a visible stationary start.':!path.length?'Splits need a clear hip track and a fixed, side-on camera.':(split?.fit?'Modelled top speed '+fmt(split.fit.v,1,' m/s')+' over a '+fmt(split.span,1,' m')+' sample. The model assumes a plateau.':'For projections, aim for a clean start covering at least 8 m and 1.55 s, or supply a top speed with at least 3 m and 0.85 s. Poor fits are withheld.')+' Times start at movement and exclude reaction time. Modelled splits are scenarios.');
  const q=[run.manual?'Manual touchdown timing':fmt(run.coverage*100,0,'%')+' pose coverage between first and last detection'];
  if(!run.timing.uncertain)q.push(fmt(1000/run.hz,1,' ms')+' per file frame at capture speed');
  if(clip.capture)q.push(...[cameraLabel(clip.capture.settings),levelLabel(run.motion),rangeLabel(clip.capture.range)].filter(Boolean));
  if(run.usable){
    q.push(fmt(run.info.px,0,' px')+' per athlete height'+(reference?' (marked)':' (estimated)'));
  }
  q.push('Experimental measurements. Check against timing gates or radar.');
  say('quality',q.join(' · '));
  $('ticks').replaceChildren();$('contacts').replaceChildren();
  const lines=driving()&&after.length>0;
  $('landingStrip').classList.toggle('shinChart',lines);
  show('shinHeader',lines);show('groundNote',lines);show('landingsTitle',!lines);
  show('autoGround',lines&&result.ground.source==='marked');
  $('contacts').setAttribute('aria-label',lines?'Shin angles at first touchdown. Choose a step to open its frame.':'Go to landing');
  if(lines){
    const source={contacts:'Ground estimated from landings',level:'Assumes a level video',marked:'Ground marked by hand'};
    const direction=result.shinDir===1?'Running right':'Running left';
    const count=after.length===1?'1 step':after.length+' steps';
    say('groundNote',count+' · '+direction+' · '+source[result.ground.source]+' · 90° is upright.'+
      (rows.some(r=>r.shinDeg==null)?' Use Mark shin in Steps to fill a gap.':''));
  }
  for(const [i,c] of after.entries()){
    const el=document.createElement('i');
    el.style.left=100*(c.t-run.from)/(run.to-run.from)+'%';$('ticks').append(el);
    const button=document.createElement('button');
    if(lines)drawShinStep(button,rows[i].shinDeg,result.shinDir,i+1);
    else button.textContent=i+1;
    const reading=lines?(rows[i].shinDeg==null?', shin angle unavailable':', shin '+fmt(rows[i].shinDeg,0,' degrees')):'';
    button.setAttribute('aria-label','Landing '+(i+1)+' at '+fmt(c.t,3,' s')+reading);
    button.onclick=()=>{if(lines)$('bones').checked=true;goContact(i)};$('contacts').append(button);
  }
  show('traces',!!after.length||!!path.length);
  show('landingStrip',!!after.length);
  show('chart',!!path.length||rows.some(r=>[r.shinDeg,r.trunkDeg,r.landingKneeDeg,r.lengthM].some(Number.isFinite)));
  drawPlot();table();formatWarnings();refresh();
  scheduleAnalysis();
}
function showSpeeds(){
  for(const [id,value] of [['meanSpeed',result.avg.speed],['topSpeed',result.peak?.speed]]){
    const valueNode=document.createElement('strong'),other=document.createElement('span');
    valueNode.textContent=formatSpeed(value);
    if(Number.isFinite(value))other.textContent=metric()?fmt(kph(value),1,' km/h'):fmt(value,1,' m/s');
    $(id).replaceChildren(valueNode,other);
  }
  say('columnUnit',speedLabel());
}
$('speedUnit').onchange=()=>{
  showGates();
  showSpeeds();$('distances').lastChild.querySelector('dd').textContent=formatSpeed(result.avg.hipSpeed);
  drawPlot();table();refresh();
  showForm(result,run,Math.max(0,shownStep),openPhase,formatSpeed);
  markPhase(result.phases[shownStep],video.currentTime,run.fileHz);
};
function openPhase(i,key){
  const at=result.phases[i]?.[key]?.frame.t;
  if(at==null)return;
  stopAction();selected=result.after[i];$('bones').checked=true;
  setTime(at+.05/run.fileHz);table();goViewer();
}
function browseStep(i){
  if(!result?.after[i])return;
  stopAction();selected=result.after[i];setTime(selected.t+.05/run.fileHz);table();
}
$('detailStep').onchange=()=>browseStep(num('detailStep'));
on('priorContact',()=>browseStep(num('detailStep')-1));
on('nextContact',()=>browseStep(num('detailStep')+1));
function goContact(i,support=false){
  stopAction();selected=result.after[i];
  const t=(support?result.rows[i].fullSupportFileS:null)??selected.t;
  setTime(t+.05/run.fileHz);table();goViewer();
}
$('formStep').onchange=()=>goContact(num('formStep'));
on('goTouch',()=>goContact(num('formStep')));
on('goSupport',()=>goContact(num('formStep'),true));
on('goPeak',()=>{
  const {from,to}=result.peak;
  stopAction();$('curve').value='speed';drawPlot();setTime((from+to)/2);goViewer();
});
function offset(value,reference){
  return Math.abs(value)<1?'within 1% of '+reference:Math.abs(Math.round(value))+'% '+(value>0?'ahead of ':'behind ')+reference;
}
function formReading(i){
  if(i<0)return;
  $('formStep').value=i;
  const f=result.forms[i];
  const m=result.phases[i]?.support?.full??f?.support;
  $('goSupport').disabled=!m;
  const pass=f?.passMs;
  const timing=pass==null?'':pass===0?' Knees passed on this frame.':
    ' Knees passed about '+Math.round(Math.abs(pass))+' ms '+(pass<0?'before':'after')+' contact.';
  say('touchText',f?'Swing knee '+offset(f.kneeGapPct,'the stance knee')+'.'+timing+
    ' Landing ankle '+offset(f.anklePct,'the hips')+'.':'The legs or landing foot are unclear on this frame.');
  say('supportText',m?'Swing thigh '+fmt(Math.abs(m.thigh),0,'°')+(m.thigh<0?' back':' forward')+
    ' from vertical, knee '+fmt(m.fold,0,'°')+'. Heel '+offset(m.heel,'the hips')+'.':
    'No clear frame with the planted foot under the hips.');
}
function highlight(index){
  highlightShin(index);
  for(const [i,button] of Array.from($('contacts').children).entries()){
    button.setAttribute('aria-current',i===index?'true':'false');
    $('ledger').children[i]?.classList.toggle('current',i===index);
    $('ticks').children[i]?.classList.toggle('current',i===index);
  }
}
function highlightShin(index){
  const plot=$('anglePlot');
  if(plot.getAttribute('role')!=='slider')return;
  const i=Math.max(0,index),angle=result.rows[i].shinDeg;
  plot.setAttribute('aria-valuenow',i+1);
  plot.setAttribute('aria-valuetext','Step '+(i+1)+', '+(angle==null?'angle unavailable':fmt(angle,0,' degrees')));
  for(const bar of plot.querySelectorAll('.shinBar'))bar.classList.toggle('current',+bar.dataset.step===index);
}
function syncTimeline(t,mv){
  const {rows,after}=result;
  const u=clamp((t-run.from)/(run.to-run.from),0,1);
  $('chart').style.setProperty('--pos',(u*100)+'%');
  const index=after.findLastIndex(c=>c.t<=t+.5/run.fileHz);
  if(shownStep!==index){
    shownStep=index;highlight(index);formReading(Math.max(0,index));
    showForm(result,run,Math.max(0,index),openPhase,formatSpeed);
    const button=$('contacts').children[index],rail=$('contacts');
    if(button&&rail.scrollWidth>rail.clientWidth){
      const offset=button.offsetLeft-rail.scrollLeft;
      if(offset<0||offset+button.offsetWidth>rail.clientWidth)rail.scrollLeft=button.offsetLeft-rail.clientWidth/2;
    }
  }
  markPhase(result.phases[index],t,run.fileHz);
  const point=mv&&Math.abs(mv.t-t)<.06*run.factor?mv:null;
  say('motionReading',$('curve').value==='acc'?fmt(point?.acc,1,' m/s²'):formatSpeed(point?.speed));
  const row=rows[index];
  say('lengthReading',fmt($('lengthCurve').value==='stride'?row?.strideM:row?.lengthM,2,' m'));
  say('angleReading',fmt(row?.[$('angleCurve').value],0,'°'));
}
const angleTimes={supportKneeDeg:'fullSupportFileS',toeSplitDeg:'toeOffFileS',frontThighDeg:'frontFileS',frontAxisDeg:'frontFileS'};
function drawPlot(){
  const {path,after,rows,peak}=result;
  const acc=$('curve').value==='acc';
  const base={from:run.from,to:run.to,factor:run.factor,contacts:after,onSeek:t=>{
    stopAction();setTime(t);goViewer();
  }};
  const series=path.map(p=>({t:p.t,value:acc?p.acc:speedNumber(p.speed)}));
  const byStep=field=>rows.map((r,i)=>({t:angleTimes[field]?r[angleTimes[field]]:after[i].t,value:r[field]})).filter(p=>Number.isFinite(p.t));
  plot($('motionPlot'),{...base,samples:series,continuous:true,peak:acc?null:peak,
    unit:acc?'m/s²':speedLabel(),name:acc?'Hip acceleration':'Hip speed'});
  const length=$('lengthCurve').value;
  const angle=$('angleCurve').value;
  plot($('lengthPlot'),{...base,samples:byStep(length==='stride'?'strideM':'lengthM'),
    unit:'m',name:length==='stride'?'Stride length':'Step length'});
  const shin=angle==='shinDeg';
  plot($('anglePlot'),{...base,samples:byStep(angle),unit:'degrees',
    name:$('angleCurve').selectedOptions[0].text+(angleTimes[angle]?'':' at landing'),
    shinDir:shin?result.shinDir:null,onStep:i=>{$('bones').checked=true;goContact(i)}});
  highlightShin(shownStep);
  $('axis').replaceChildren();
  for(let i=0;i<=2;i++){
    const span=document.createElement('span');
    span.textContent=fmt(base.from+(base.to-base.from)*i/2,2,' s');
    $('axis').append(span);
  }
  const hint=$('chart').hidden?'Choose a landing to inspect its frame.':
    (shin?'File time. Each shin bar starts at touchdown.':'File time. Dots mark the measured frames.')+(!acc&&peak?' Shading marks the fastest 0.5 s.':'')+
    (acc?' Acceleration is sensitive to small tracking errors.':'');
  say('profileText',hint);
}
for(const id of ['curve','lengthCurve','angleCurve'])$(id).onchange=()=>{drawPlot();refresh()};
$('known').onchange=()=>{if(!$('known').reportValidity())$('known').value='';render()};
$('startKind').onchange=()=>{
  const kind=$('startKind').value;
  if(run.start.kind==='fly'&&kind!=='fly')$('angleCurve').value='shinDeg';
  if(kind==='fly'&&$('angleCurve').value==='shinDeg')$('angleCurve').value='trunkDeg';
  run.start={kind,t:kind==='fly'?null:run.start.t??run.detected.t,auto:false};
  run.phase=kind==='fly'?'upright':'acceleration';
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
    // Closing tap mode refreshes the old plot. Do that while the old
    // contacts and rows still have matching indices.
    stopAction();
    checkpoint();
    const c=existing??{};delete c.shin;delete c.trunk;Object.assign(c,p,{t,manual:true});
    if(c.off<=t)c.off=null;
    if(!existing)run.contacts.push(c);
    run.contacts.sort((a,b)=>a.t-b.t);selected=c;
    render();
  });
}
function setGround(slope){
  stopAction();
  run.markedSlope=clip.markedSlope=slope;
  render();
}
on('autoGround',()=>setGround(null));
on('markGround',()=>{
  stopAction();
  startAction('Tap the track near one end of the running path.',a=>{
    const time=video.currentTime;
    mark=a;
    startAction('Tap a second point farther along the same ground line.',b=>{
      if(Math.abs(video.currentTime-time)>.5/run.fileHz){
        stopAction();note('Mark both points on the same frame.');return;
      }
      const slope=(b.y-a.y)/(b.x-a.x);
      if(Math.abs(a.x-b.x)<.14*canvas.width||Math.abs(slope)>.5){
        say('tip','Choose a point farther across the frame on the same ground line.');return;
      }
      setGround(slope);
    });
  });
});
function markAngle(kind){
  const c=selected;
  stopAction();setTime(c.t+.05/run.fileHz);$('bones').checked=true;
  const shin=kind==='shin';
  startAction(shin?'Tap the centre of the landing ankle.':'Tap the centre of the hips.',a=>{
    if(Math.abs(video.currentTime-c.t)>.5/run.fileHz){
      stopAction();note('Choose the angle again to return to the touchdown frame.');return;
    }
    mark=a;
    startAction(shin?'Tap the centre of the knee on the same leg.':'Tap the centre of the shoulders.',b=>{
      if(Math.abs(video.currentTime-c.t)>.5/run.fileHz){
        stopAction();note('Keep both points on the touchdown frame. Choose the angle again.');return;
      }
      if(Math.hypot(a.x-b.x,a.y-b.y)<.02*canvas.height){say('tip','Points too close. Tap the second joint again.');return}
      const angle=measuredAngle(a,b,shin?result.shinDir:run.info.dir,kind,result.ground.slope);
      if(angle==null){say('tip','Tap the knee above the landing ankle.');return}
      checkpoint();c[kind]={a,b,angle};c.manual=true;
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
    for(const [value,d] of [[r.timeS,3],[r.lengthM,2],[r.intervalMs,0],[r.contactMs,0],[r.flightMs,0],[r.cadenceHz,2],[speedNumber(r.speedMps),1],[r.accelerationMps2,1],[r.shinDeg,0],[r.trunkDeg,0]]){
      const cell=document.createElement('td');cell.textContent=fmt(value,d);row.append(cell);
    }
    row.onclick=()=>goContact(i);
    ledger.append(row);
  }
  highlight(shownStep);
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
  const keys=['step','timeS','lengthM','intervalMs','contactMs','flightMs','cadenceHz','speedMps','hipSpeedMps','accelerationMps2','shinDeg','trunkDeg','landingKneeDeg','swingKneeDeg',
    'strideM','speedKph','kneeGapPct','kneePassMs','ankleOffsetPct','fullSupportFileS','swingThighDeg','supportSwingKneeDeg','swingHeelOffsetPct',
    ...mechanicsFields.filter(key=>key!=='toeOffFileS')];
  const {steps,splits,...meta}=result.data;
  const capture=clip.capture;
  const cameraData={sourceWidth:clip.w,sourceHeight:clip.h,
    zoom:capture?.settings.zoom,rollDeg:run.motion?.roll,tiltDeg:run.motion?.tilt,
    phoneRotationP90DegS:run.motion?.spin,arLaneDistanceM:capture?.range?.distance,arCameraHeightM:capture?.range?.height};
  const timing={fileFps:run.fileHz,playbackFactor:run.timing.uncertain?null:run.factor,
    playbackSource:run.timing.source,phase:run.phase,group:clip.finding?.multiple,aiPrescan:!!clip.finding?.ai};
  const rows=[['metric','value'],...Object.entries(meta),...Object.entries(timing),...Object.entries(result.checks),...Object.entries(run.gateMetrics??{}),...Object.entries(cameraData).filter(([,v])=>v!=null),[],[...keys,'fileTimeS','toeOffFileS','edited','shinEdited','trunkEdited']];
  steps.forEach((s,i)=>rows.push([...keys.map(k=>s[k]),result.after[i].t,result.after[i].off,!!result.after[i].manual,!!result.after[i].shin,!!result.after[i].trunk]));
  rows.push([],['metres','seconds','source'],...splits.map(s=>[s.metres,s.seconds,s.source]),[],['fileTimeS','elapsedS','hipDistanceM','hipSpeedMps','accelerationMps2'],...result.path.map(p=>[p.t,p.time,p.x,p.speed,p.acc]));
  const csv=rows.map(row=>row.map(v=>round('',v)??'').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
  const link=document.createElement('a');link.href=url;link.download='sprint-analysis.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
});
function stopReview(){
  clearTimeout(reviewTimer);reviewTimer=null;
  review?.abort();review=null;analysisKey=null;
  $('visualOption').open=false;
  $('copyData').value='';show('copyData',false);
  say('copy','Copy measurements');
}
function analysisStatus(text,link,retry=false){
  say('aiStatus',text);show('aiStatus',!!text);
  show('analysisJump',!!link);say('analysisJump',link||'');
  show('ask',retry);$('visualCheck').disabled=!!review;
}
on('analysisJump',()=>{
  $('analysisReport').open=true;$('analysisReport').querySelector('summary').focus();
  $('analysisReport').scrollIntoView({block:'start'});
});
on('copy',async()=>{
  const text=JSON.stringify(result.data,round,2);
  try{await navigator.clipboard.writeText(text);say('copy','Copied');setTimeout(()=>say('copy','Copy measurements'),2400)}
  catch{$('copyData').value=text;show('copyData');$('copyData').select()}
});

function presentAnalysis(answer,withFrames=false){
  const out=$('feedback'),f=answer.feedback;
  out.replaceChildren();
  function section(title,value){
    if(!value)return;
    const block=document.createElement('div'),p=document.createElement('p');
    if(title){
      const h=document.createElement('h3');h.textContent=title;block.append(h);
    }else block.className='finding';
    p.textContent=value;block.append(p);out.append(block);
  }
  section(null,f.assessment);
  for(const [key,title] of Object.entries({mechanics:'Contact and posture',frontSide:'Front-side mechanics',rhythm:'Contact and stride',speed:'Speed and acceleration',limitations:'Measurement limits'}))section(title,f[key]);
  if(withFrames)section('Start in the images',types[f.visualStart]||types.unclear);
  say('aiModel',answer.model.replace(/^gpt-/,'GPT‑').replace(/-terra$/,' Terra'));
  analysisStatus('','Read AI analysis');
}

function scheduleAnalysis(){
  const data=result.data;
  const key=JSON.stringify(data,round);
  if(key===analysisKey)return;
  const changed=analysisKey!==null;
  stopReview();analysisKey=key;
  say('feedback','');say('aiModel','');
  show('visualOption',false);
  if(!$('autoReview').checked){
    analysisStatus('Automatic AI analysis is off.','');
    return;
  }
  if(run.timing.uncertain){
    analysisStatus('Confirm file speed in Edit setup for AI analysis of timings.','');
    return;
  }
  const launch=[data.frontShinDeg,data.setTrunkDeg,data.pushAngleDeg,data.projectionDeg,data.pushMs].some(Number.isFinite);
  const timed=data.steps.some((s,i)=>i>0&&Number.isFinite(s.intervalMs));
  if(!launch&&!timed){
    analysisStatus('Analysis starts once there are two timed landings or a measurable start.','');
    return;
  }
  if(data.steps.length>45){
    analysisStatus('AI analysis supports up to 45 landings. Your full measurements are available in the CSV.','');
    return;
  }
  show('visualOption',!!(run.info.samples.length&&run.info.px&&data.steps.length));
  if(analysisCache.has(key)){
    presentAnalysis(analysisCache.get(key));return;
  }
  analysisStatus(changed?'Updating analysis after your edits…':'Analysing the measurements…','Analysis in progress');
  // Group successive corrections. Scrubbing, zooming and changing tabs are free.
  reviewTimer=setTimeout(()=>analyseMeasurements(false),changed?3500:300);
}

async function analyseMeasurements(withFrames){
  if(!run||!result||!analysisKey||review||!$('autoReview').checked)return;
  clearTimeout(reviewTimer);reviewTimer=null;
  const job=review=new AbortController(),key=analysisKey;
  const timeout=setTimeout(()=>job.abort(),65000);
  analysisStatus(withFrames?'Preparing the selected frames…':'Analysing the measurements…','Analysis in progress');
  try{
    let still;
    if(withFrames){
      video.pause();
      const times=[run.start.t??run.info.samples[0].t,...result.after.slice(0,2).map(c=>c.t)];
      const frames=times.map(t=>nearest(run.frames,t));
      if(frames.some((f,i)=>!f?.points||Math.abs(f.t-times[i])>.08*run.factor))throw Error('The runner is unclear in the selected frames. The measurements are unchanged.');
      still=await contactSheet(video,clip,times,frames,run.info.px);
      job.signal.throwIfAborted();say('aiStatus','Checking the frames alongside the measurements…');
    }
    const response=await fetch('https://chart.tommytools.dev/api/sprint-coach',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({report:JSON.parse(key),still}),
      signal:job.signal,credentials:'omit'});
    const answer=await response.json().catch(()=>({}));
    if(job!==review||job.signal.aborted)return;
    if(!response.ok)throw Error(answer.error||'AI analysis unavailable. The measurements are still available.');
    if(answer.analysisOnly!==true||!answer.feedback?.assessment||typeof answer.model!=='string')throw Error('No analysis returned. Your measurements are unchanged.');
    if(!withFrames){
      if(analysisCache.size>=12)analysisCache.delete(analysisCache.keys().next().value);
      analysisCache.set(key,answer);
    }
    presentAnalysis(answer,withFrames);
  }catch(e){
    if(job!==review)return;
    const message=job.signal.aborted?'Analysis timed out. Your measurements are still available.':
      e instanceof TypeError?'Could not reach the analysis service. The measurements are still available.':e.message;
    analysisStatus(message,withFrames?'View analysis':'Analysis unavailable',!withFrames);
  }finally{
    clearTimeout(timeout);
    if(job===review){review=null;$('visualCheck').disabled=false}
  }
}
on('ask',()=>analyseMeasurements(false));
on('visualCheck',()=>analyseMeasurements(true));


if(navigator.xr?.isSessionSupported){
  navigator.xr.isSessionSupported('immersive-ar').then(ok=>show('range',ok)).catch(()=>{});
}
on('range',async()=>{
  $('range').disabled=true;
  try{
    lane=await measureLane($('arOverlay'));
    say('rangeStatus',lane?rangeLabel(lane)+'. Record from the same position.':'Measurement cancelled.');
  }catch{lane=null;say('rangeStatus','AR measurement is unavailable. You can still record.')}
  finally{show('rangeStatus');$('range').disabled=false}
});
async function listenMotion(camera){
  const api=window.DeviceMotionEvent;
  const unavailable='Motion unavailable. The scan will check the background.';
  try{
    if(!api||(api.requestPermission&&await api.requestPermission()!=='granted'))throw Error();
    if(camera!==live)return;
    let last=-Infinity;
    window.addEventListener('devicemotion',e=>{
      const now=performance.now();
      if(now-last<30)return;
      const orientation=screen.orientation?.angle??window.orientation;
      const wide=Number.isFinite(orientation)?Math.abs(orientation)%180===90:video.videoWidth>video.videoHeight;
      const m=phoneMotion(e,wide);
      if(!m)return;
      last=now;
      camera.recent.push({...m,t:now/1000});if(camera.recent.length>10)camera.recent.shift();
      if(camera.started!=null)camera.motion.push({...m,t:(now-camera.started)/1000});
      camera.level=motionSummary(camera.recent);
      if(camera.level)say('levelInfo',levelLabel(camera.level));
    },{signal:camera.abort.signal});
    setTimeout(()=>{if(camera===live&&!camera.level)say('levelInfo',unavailable)},2500);
  }catch{if(camera===live)say('levelInfo',unavailable)}
}
function previewGuide(camera,points){
  const w=canvas.width,h=canvas.height;
  const g=bodyGuide(points,w,h,num('height'),camera.level);
  if(!g){say('groundInfo','Keep the head and both shoes in view.');return}
  const c=canvas.getContext('2d');
  c.save();c.lineWidth=Math.max(2,w/550);c.strokeStyle='#ffae71';c.setLineDash([w/70,w/120]);
  c.beginPath();c.moveTo(0,g.ground);c.lineTo(w,g.ground);c.stroke();c.restore();
  say('groundInfo',g.size>.82?'Move back to leave room for the stride.':g.size<.2?'Move closer for clearer foot tracking.':
    g.height?'Estimated camera height '+fmt(g.height,1,' m')+' from the standing pose.':'Shoe guide · keep space above and below the runner.');
}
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
  const camera=live={abort:new AbortController(),range:lane,motion:[],recent:[]};
  lane=null;
  mode('live');show('liveStart');show('liveStop',false);$('liveStart').disabled=true;
  show('devicePanel');say('deviceHeading','Camera check');say('deviceInfo','Connecting…');
  say('levelInfo','Checking phone motion…');say('groundInfo','');say('rangeInfo',rangeLabel(camera.range)||'No depth measurement. Athlete height sets the scale.');
  listenMotion(camera);
  say('clipName','Allow camera access to preview your pose. Capture a side view, then review the saved frames.');say('badge','Live preview');
  try{
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080},frameRate:{ideal:60}},audio:false});
    if(camera!==live){stream.getTracks().forEach(t=>t.stop());return}
    camera.stream=stream;video.srcObject=stream;
    camera.settings=cameraSettings(stream.getVideoTracks()[0]);say('deviceInfo',cameraLabel(camera.settings));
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
      if(video.currentTime-last>=(camera.started==null?.05:.10)&&video.readyState>=2){
        last=video.currentTime;
        if(canvas.width!==video.videoWidth||canvas.height!==video.videoHeight){
          canvas.width=video.videoWidth;canvas.height=video.videoHeight;
        }
        const p=task.detectForVideo(video,performance.now()).landmarks[0]?.map(o=>({x:o.x*canvas.width,y:o.y*canvas.height,v:o.visibility}));
        if(p&&firstX==null)firstX=p[23].x;
        paint(canvas,{points:p,dir:p&&p[23].x<firstX-.03*canvas.width?-1:1});
        previewGuide(camera,p);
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
      const {settings,range,motion}=camera;
      openFile(new File(chunks,name,{type:rec.mimeType}),{settings,range,motion});
    };
    rec.onerror=()=>{clear();note('Recording failed. Choose an existing clip instead.')};
    rec.start();camera.started=performance.now();
    camera.settings=cameraSettings(camera.stream.getVideoTracks()[0]);
    say('badge','Recording');show('liveStart',false);show('liveStop');
    camera.limit=setTimeout(()=>{if(rec.state==='recording')rec.stop()},20000);
  }catch{clear();note('Recording is unavailable in this browser. Choose a saved video.') }
});
on('liveStop',()=>{if(live?.recorder?.state==='recording')live.recorder.stop()});
window.addEventListener('pagehide',()=>{if(live)clear()});
mode('home');
