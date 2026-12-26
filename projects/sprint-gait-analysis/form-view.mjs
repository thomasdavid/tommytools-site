import {quantile} from './analysis.mjs?v=2';

const $=id=>document.getElementById(id);
const present=Number.isFinite;
const round=n=>Math.round(n);
const fmt=(n,unit='°')=>present(n)?round(n)+unit:'—';
const signed=(n,unit)=>present(n)?(round(n)>0?'+':'')+fmt(n,unit):'—';
const el=(tag,text)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  return node;
};

const groups=[
  ['Touchdown','touch',[
    ['Knee gap','kneeGapPct','%','+'],['Ankle from hips','ankleOffsetPct','%','+'],
    ['Ankle from knee','landingAnkleKneePct','%','+'],['Landing thigh','landingThighDeg','°','+'],
    ['Landing knee','landingKneeDeg'],['Shin from ground','shinDeg'],['Trunk lean','trunkDeg']]],
  ['Full support','support',[
    ['Stance knee','supportKneeDeg'],['Change in bend','kneeBendDeg','°','+'],
    ['Hip drop','hipDropPct','%','+'],['Trunk lean','supportTrunkDeg'],
    ['Swing thigh','swingThighDeg','°','+'],['Swing knee','supportSwingKneeDeg'],
    ['Heel from hips','swingHeelOffsetPct','%','+']]],
  ['Toe-off','toe',[
    ['Thigh split','toeSplitDeg'],['Swing thigh','toeSwingThighDeg','°','+'],
    ['Stance thigh','toeThighDeg','°','+'],['Stance thigh from trunk','toeRearAxisDeg','°','+'],
    ['Stance knee','toeKneeDeg'],['Ankle from hips','toeAnklePct','%','+'],['Trunk lean','toeTrunkDeg']]],
  ['Front-side peak','front',[
    ['Thigh from vertical','frontThighDeg'],['Thigh from trunk','frontAxisDeg'],
    ['Knee above hip','frontKneeHeightPct','%','+'],['Knee angle','frontKneeDeg'],
    ['Heel from hips','frontHeelPct','%','+'],['Thigh return','frontReturnDeg'],
    ['To next landing','frontToLandingMs',' ms'],['Peak vs toe-off','frontFromToeMs',' ms','+']]]
];

function svgNode(name,attrs){
  const n=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
  return n;
}

// Re-use the athlete's own landmarks at each sampled instant. Equal scale
// and pelvis alignment make the four positions comparable without photos.
function skeleton({frame,side,leg},px,kind){
  const p=frame.points,hip={x:(p[23].x+p[24].x)/2,y:(p[23].y+p[24].y)/2};
  const svg=svgNode('svg',{viewBox:'-52 -54 104 118','aria-hidden':'true'});
  const valid=i=>p[i]?.v>=.55&&present(p[i].x)&&present(p[i].y);
  const x=i=>100*(p[i].x-hip.x)/px,y=i=>100*(p[i].y-hip.y)/px;
  const line=(a,b,cls)=>{if(valid(a)&&valid(b))svg.append(svgNode('line',{x1:x(a),x2:x(b),y1:y(a),y2:y(b),class:cls}))};
  svg.append(svgNode('path',{d:'M0 -48V59',class:'plumb'}));
  for(let i=0;i<2;i++){
    for(const [a,b] of [[7,11],[11,13],[13,15]])line(a+i,b+i,'arm');
    line(11+i,23+i,'spine');
  }
  line(11,12,'spine');line(23,24,'spine');
  if(valid(7)&&valid(8)){
    const cx=(x(7)+x(8))/2,cy=(y(7)+y(8))/2;
    svg.append(svgNode('circle',{cx,cy,r:5.3,class:'spine'}));
  }
  const focus=kind==='front'?leg:kind==='support'?1-side:side;
  for(const i of [1-focus,focus]){
    const cls=i===focus?'focusLeg':'otherLeg';
    for(const [a,b] of [[23,25],[25,27],[27,29],[27,31],[29,31]])line(a+i,b+i,cls);
    for(const j of [23+i,25+i,27+i]){
      if(valid(j))svg.append(svgNode('circle',{cx:x(j),cy:y(j),r:2.55,class:cls}));
    }
  }
  return svg;
}

const readings=(rows,key)=>rows.map(r=>r[key]).filter(present);
function overview(rows,run){
  if(!rows.length)return 'No landings to compare. Open Steps to mark a touchdown.';
  const lines=[];
  const gaps=readings(rows,'kneeGapPct');
  if(gaps.length>=2){
    const behind=gaps.filter(v=>v<=-1).length;
    const ahead=gaps.filter(v=>v>=1).length;
    const [count,relation]=[[behind,'behind'],[ahead,'ahead of'],[gaps.length-behind-ahead,'nearly level with']]
      .sort(([a],[b])=>b-a)[0];
    if(count>gaps.length/2)lines.push('The swing knee was '+relation+' the stance knee at '+count+' of '+gaps.length+' clear landings.');
    else lines.push('Across '+gaps.length+' clear landings, the swing knee was behind at '+behind+' and ahead at '+ahead+'.');
  }
  const front=readings(rows,'frontThighDeg');
  if(front.length>=3)lines.push('Peak thigh lift ranged from '+fmt(Math.min(...front))+' to '+fmt(Math.max(...front))+' from vertical across '+front.length+' steps.');
  const lag=readings(rows,'frontFromToeMs');
  if(lag.length>=3){
    const t=round(quantile(lag));
    lines.push('The median peak occurred '+(t===0?'in the toe-off frame':Math.abs(t)+' ms '+(t<0?'before':'after')+' toe-off')+'.');
  }
  if(run.start.kind!=='fly')lines.push('Read the early steps as acceleration. Forward lean changes the angles relative to the trunk.');
  if(!lines.length)lines.push('Only the phases with a clear view of the joints are shown.');
  return lines.join(' ');
}

function story(r,next,rows){
  const parts=[];
  const delta=r.kneeBendDeg;
  if(present(delta))parts.push('From landing to full support, the stance knee '+(Math.abs(delta)<3?'changed by less than 3°':delta>0?'bent a further '+fmt(delta):'opened by '+fmt(-delta))+'.');
  if(present(r.toeSplitDeg)){
    const splits=readings(rows,'toeSplitDeg');
    const typical=splits.length>=3?', against a run median of '+fmt(quantile(splits)):'';
    parts.push('The thighs were '+fmt(r.toeSplitDeg)+' apart at toe-off'+typical+'.');
  }
  if(present(r.frontThighDeg)){
    const peak='The forward thigh reached '+fmt(r.frontThighDeg)+' from vertical';
    const end=present(r.frontReturnDeg)&&next?' and came back to '+fmt(next.landingThighDeg)+' by step '+next.step:
      present(r.frontAxisDeg)?', or '+fmt(r.frontAxisDeg)+' from the trunk line':'';
    parts.push(peak+end+'.');
  }else if(!next)parts.push('The clip needs another landing to show a front-side peak for this step.');
  else parts.push('No clear front-side peak between these landings.');
  return parts.join(' ');
}

function measurementGroup([title,,fields],rows,i){
  const block=el('section'),table=el('table'),head=table.createTHead().insertRow();
  table.setAttribute('aria-label',title+' estimates for step '+(i+1));
  for(const label of [title,'Step '+(i+1),'Median']){
    const th=el('th',label);th.scope='col';head.append(th);
  }
  const body=table.createTBody();
  for(const [name,field,unit='°',sign] of fields){
    const row=body.insertRow(),th=el('th',name);th.scope='row';row.append(th);
    const format=v=>sign?signed(v,unit):fmt(v,unit);
    row.insertCell().textContent=format(rows[i][field]);
    const valid=readings(rows,field),cell=row.insertCell();
    cell.textContent=valid.length>=3?format(quantile(valid)):'—';
    cell.title=valid.length+' usable readings';
  }
  block.append(table);
  return block;
}

export function prepareView(result,run){
  const rows=result.rows;
  $('stepNav').hidden=!rows.length;
  $('formDetails').hidden=!rows.length;
  $('detailStep').replaceChildren(...rows.map((r,i)=>new Option('Step '+r.step,i)));
  $('formOverview').textContent=overview(rows,run);
  $('reviewForm').hidden=!rows.length;
}

export function showForm(result,run,i,open,speed){
  const {rows,phases}=result,r=rows[i],next=rows[i+1];
  if(!r)return;
  const phase=phases[i];
  $('priorContact').disabled=i===0;
  $('nextContact').disabled=!next;
  $('detailStep').value=i;
  const facts=['Step '+r.step+(next?' to '+next.step:'')];
  if(present(next?.intervalMs))facts.push(fmt(next.intervalMs,' ms')+' between landings');
  if(present(next?.lengthM))facts.push(next.lengthM.toFixed(2)+' m');
  if(present(next?.speedMps))facts.push(speed(next.speedMps));
  if(present(r.contactMs))facts.push(fmt(r.contactMs,' ms')+' contact');
  if(present(r.flightMs))facts.push(fmt(r.flightMs,' ms')+' flight');
  if(present(r.stanceSharePct))facts.push(fmt(r.stanceSharePct,'%')+' on the ground');
  if(present(r.kneePassMs))facts.push('Knees passed '+(Math.abs(r.kneePassMs)<.5?'at touchdown':fmt(Math.abs(r.kneePassMs),' ms')+(r.kneePassMs<0?' before touchdown':' after touchdown')));
  $('stepContext').textContent=facts.join(' · ').replace(/(\d) (m\b|ms\b|km\b)/g,'$1\u00a0$2');
  const poses=$('poses'),measures=$('mechanics');
  poses.replaceChildren();measures.replaceChildren();
  const available=groups.some(([,key])=>phase[key]);
  $('poseHelp').hidden=poses.hidden=!available;
  const labels={touch:'Touchdown',support:'Support',toe:'Toe-off',front:'Front peak'};
  for(const group of groups){
    const [,key,fields]=group;
    const point=phase[key];
    if(available){
      const button=el('button');button.type='button';button.dataset.phase=key;
      button.append(el('span',labels[key]));
      if(point){
        const timestamp=point.frame.t.toFixed(3)+' s';
        button.append(skeleton(point,run.info.px,key),el('span',timestamp));
        button.setAttribute('aria-label','View '+group[0].toLowerCase()+' at '+timestamp+' in video');
        button.onclick=()=>open(i,key);
      }else{
        button.disabled=true;button.append(el('span','—'),el('span','No frame'));
      }
      poses.append(button);
    }
    if(available||fields.some(([,field])=>present(r[field])))measures.append(measurementGroup(group,rows,i));
  }
  $('phaseStory').textContent=available?story(r,next,rows):
    run.manual?'Manual review uses the landings, toe-offs and angles you mark. Automatic pose tracking is needed for the movement sequence.':
    'The pose or foot contact is unclear here. Only supported measurements are shown.';
}

export function markPhase(phase,t,fileHz){
  for(const button of $('poses').children){
    const frame=phase?.[button.dataset.phase]?.frame;
    const current=!!frame&&Math.abs(frame.t-t)<.5/fileHz;
    if(button.getAttribute('aria-current')!==String(current))button.setAttribute('aria-current',String(current));
  }
}
