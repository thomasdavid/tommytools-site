import {poseAngles,clamp,shinAngle,nearest} from './analysis.mjs?v=8';

export function pointOnVideo(canvas,event) {
  const box=canvas.getBoundingClientRect();
  const scale=Math.min(box.width/canvas.width,box.height/canvas.height);
  const x=(event.clientX-box.left-box.width/2)/scale+canvas.width/2;
  const y=(event.clientY-box.top-box.height/2)/scale+canvas.height/2;
  return x>=0 && x<=canvas.width && y>=0 && y<=canvas.height ? {x,y}:null;
}

export function paint(canvas,{image,points,dir=1,show=true,mark,pin,targets,landing,step,atTouchdown,fullSupport,atToe,atPeak,groundSlope=0,touchdownOnly=false}){
  const c=canvas.getContext('2d'), w=canvas.width, h=canvas.height;
  const zoom=canvas.getBoundingClientRect().width/(canvas.clientWidth||1)||1;
  const k=Math.max(.65,w/Math.max(470,Math.min(canvas.clientWidth||730,860)),h/670)/Math.sqrt(zoom);
  c.clearRect(0,0,w,h);
  if(image)c.drawImage(image,0,0,w,h);
  c.lineCap=c.lineJoin='round';
  function line(a,b,color,width=2) {
    c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.strokeStyle=color;c.lineWidth=width*k;c.stroke();
  }
  function dot(p,r,color){
    c.fillStyle=color;c.beginPath();c.arc(p.x,p.y,r*k,0,Math.PI*2);c.fill();
    c.strokeStyle='#071d28';c.lineWidth=1*k;c.stroke();
  }
  const labels=[];
  function label(p,text,offset,color='#fff'){
    c.font='bold '+(12*k)+'px system-ui';
    const width=c.measureText(text).width+11*k, height=k*20;
    const x=clamp(p.x+offset*k-(offset<0?width:0),2,w-width-2);
    let y=clamp(p.y-height*.5,2,h-height-2);
    for(const o of labels)if(x<o.x+o.width && x+width>o.x && Math.abs(y-o.y)<height)y=clamp(o.y+(o.y+2*height<h?1:-1)*height,1,h-height-1);
    labels.push({x,y,width});
    line(p,{x:clamp(p.x,x,x+width),y:y+height*.5},color,.85);
    c.fillStyle='#0a1c26ed';c.fillRect(x,y,width,height-1);
    c.fillStyle=color;c.fillText(text,x+5*k,y+14*k);
  }
  targets?.forEach(({x,y},i)=>{
    const point={x:x*w,y:y*h};
    dot(point,3,'#ffb767');
    label(point,String(i+1),x>.5?-16:16);
  });
  const p=points;
  const angles=poseAngles(p,dir);
  if(show&&angles){
    const visible=i=>p[i]?.v>=.45;
    const links=[[11,12],[23,24],[11,23],[12,24],[11,13],[13,15],[12,14],[14,16],[23,25],[25,27],[24,26],[26,28],[27,29],[28,30],[29,31],[30,32],[27,31],[28,32],[7,11],[8,12]];
    for(const [a,b] of links)if(visible(a)&&visible(b)){
      line(p[a],p[b],'#062334b3',3.6);
      line(p[a],p[b],a%2===0?'#62f2ed':'#ffd36a',2);
    }
    for(const i of [7,8,11,12,13,14,15,16,23,24,25,26,27,28,29,30,31,32])if(visible(i)) dot(p[i],2.65,'#fff');
    const hip={x:(p[23].x+p[24].x)/2,y:(p[23].y+p[24].y)/2};
    const shoulder={x:(p[11].x+p[12].x)/2,y:(p[11].y+p[12].y)/2};
    c.setLineDash([3*k,3*k]);line(hip,{x:hip.x,y:hip.y-Math.hypot(hip.x-shoulder.x,hip.y-shoulder.y)},'#fff',1.25);c.setLineDash([]);
    if(atToe&&atToe.swing!=null){
      line(p[23],p[25],'#fff',1.8);line(p[24],p[26],'#fff',1.8);
      label(shoulder,'Split '+Math.round(Math.abs(atToe.swing-atToe.angle))+'°',-dir*27);
    }else if(!atTouchdown?.trunk&&!fullSupport&&!atPeak)label(shoulder,'Trunk '+Math.round(angles.lean)+'°',-dir*27);
    if(atPeak||fullSupport){
      const leg=atPeak?atPeak.leg:1-fullSupport.leg;
      const thigh=atPeak?atPeak.values.frontThighDeg:fullSupport.thigh;
      const a=p[23+leg],b=p[25+leg],down={x:a.x,y:a.y+Math.hypot(a.x-b.x,a.y-b.y)};
      c.setLineDash([3*k,3*k]);line(a,down,'#fff',1.25);c.setLineDash([]);
      line(a,b,'#fff',2);
      label(a,'Thigh '+Math.round(thigh)+'°',-dir*27);
    }
    for(const [s,value] of angles.knee.entries()){
      if(value==null)continue;
      const pivot=p[25+s],a=p[23+s],b=p[27+s];
      const u=Math.atan2(a.y-pivot.y,a.x-pivot.x),v=Math.atan2(b.y-pivot.y,b.x-pivot.x);
      c.beginPath();c.arc(pivot.x,pivot.y,Math.min(11*k,Math.hypot(a.x-pivot.x,a.y-pivot.y)*.45),u,v,Math.sin(v-u)<0);
      c.strokeStyle='#fff';c.lineWidth=1.6*k;c.stroke();
      label(pivot,Math.round(value)+'°',pivot.x>p[26-s].x?24:-24,s?'#62f2ed':'#ffd36a');
    }
    const foot=landing || (p[31].y>p[32].y?p[31]:p[32]);
    const shin=shinAngle({points:p},foot,dir,groundSlope);
    const gap=q=>Math.hypot(q.x-foot.x,q.y-foot.y);
    const ankle=gap(p[31])<gap(p[32])?27:28;
    if(!touchdownOnly&&!atPeak&&!atTouchdown&&shin!=null && visible(ankle)&&visible(ankle-2)){
      line(p[ankle],{x:p[ankle].x+dir*22*k,y:p[ankle].y+dir*22*k*groundSlope},'#fff',1);
      label(p[ankle],'Shin '+Math.round(shin)+'°',dir*29);
    }
  }
  if(atTouchdown&&show){
    for(const key of ['shin','trunk']){
      const m=atTouchdown[key];
      if(!m)continue;
      if(key==='shin'){
        const {a,b}=m,dx=dir*34*k;
        const base={x:a.x+dx,y:a.y+groundSlope*dx};
        line(a,base,'#142933',3.5);line(a,base,'#fff',1.8);
        c.beginPath();
        c.arc(a.x,a.y,Math.min(14*k,Math.hypot(a.x-b.x,a.y-b.y)*.45),
          Math.atan2(dir*groundSlope,dir),Math.atan2(b.y-a.y,b.x-a.x),dir>0);
        c.strokeStyle='#fff';c.lineWidth=1.6*k;c.stroke();
        line(a,b,'#182a36',4.6);line(a,b,'#b3ff7e',2.4);
        dot(a,3,'#b3ff7e');dot(b,3,'#b3ff7e');
        label(a,'Shin '+Math.round(m.angle)+'°',dir*38,'#b3ff7e');
        continue;
      }
      line(m.a,m.b,'#182a36',5);line(m.a,m.b,'#b3ff7e',3);
      dot(m.a,3.8,'#b3ff7e');dot(m.b,3.8,'#b3ff7e');
      label(m.b,'Trunk '+Math.round(m.angle)+'°',dir*33,'#b3ff7e');
    }
  }
  if(landing&&show){
    dot(landing,4,'#ff754c');
    if(step) label(landing,'#'+step,-dir*24,'#ffbc99');
  }
  if(pin){
    const size=pin.size;
    c.lineWidth=k*2;c.strokeStyle='#66f2e7';c.setLineDash([7*k,5*k]);
    c.strokeRect(pin.x-.56*size,pin.floor-size,size*1.12,size);c.setLineDash([]);
    dot(pin,5,'#66f2e7');
  }
  if(mark)dot(mark,5,'#ff7041');
  return angles;
}

// All steps use the same leg length and a square coordinate system. The
// slope in the video is removed from the diagram, by design.
export function shinVector(angle,dir){
  if(!Number.isFinite(angle))return null;
  const radians=angle*Math.PI/180;
  return {x:dir*Math.cos(radians),y:-Math.sin(radians)};
}

export function drawShinStep(button,angle,dir,step){
  const vector=shinVector(angle,dir);
  const value=document.createElement('strong'),name=document.createElement('span');
  value.textContent=vector?Math.round(angle)+'°':'—';
  name.textContent='Step '+step;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 80 46');svg.setAttribute('aria-hidden','true');
  function add(tag,attrs){
    const n=document.createElementNS(svg.namespaceURI,tag);
    for(const [key,val] of Object.entries(attrs))n.setAttribute(key,val);
    svg.append(n);
  }
  if(vector){
    const x=40+36*vector.x,y=40+36*vector.y;
    add('path',{d:'M40 40V4',class:'perpendicular'});
    add('path',{d:'M'+(40+dir*13)+' 40 A13 13 0 0 '+(dir>0?0:1)+' '+(40+13*vector.x)+' '+(40+13*vector.y),class:'sweep'});
    add('line',{x1:40,y1:40,x2:x,y2:y});
    add('circle',{cx:40,cy:40,r:3});
  }
  button.append(value,svg,name);
}

// Position by file time, rotate in screen pixels. Stretching the main SVG
// along the time axis would otherwise change the apparent shin angle.
export function shinBars(samples,from,to,dir){
  if(!(to>from))return [];
  const bars=[];
  for(const [index,{t,value}] of samples.entries()){
    const vector=shinVector(value,dir);
    if(!vector||!Number.isFinite(t)||t<from||t>to)continue;
    const pos=(t-from)/(to-from);
    bars.push({index,pos,rotation:Math.atan2(vector.y,vector.x),dx:vector.x});
  }
  // Allow for neighbours that lean towards each other. Shorten at a
  // trim boundary instead of shifting the base away from touchdown.
  let span=1;
  for(let i=1;i<bars.length;i++){
    const a=bars[i-1],b=bars[i];
    const reach=Math.max(a.dx,0)+Math.max(-b.dx,0);
    span=Math.min(span,.8*(b.pos-a.pos)/Math.max(reach,.45));
  }
  return bars.map(({index,pos,rotation,dx})=>({
    index,pos,rotation,span,edge:(dx>0?1-pos:pos)/Math.max(.001,Math.abs(dx))
  }));
}

// One target for the whole trace. In a crowded timeline a bar's tip
// can be closer in time to its neighbour than to its own touchdown.
export function stepAtPoint(bars,width,x,y,fallback){
  let index=fallback,best=9;
  for(const {pos,rotation,length,index:i} of bars){
    const dx=x-pos*width,c=Math.cos(rotation),s=Math.sin(rotation);
    const along=clamp(dx*c+y*s,0,length);
    const distance=Math.hypot(dx-along*c,y-along*s);
    if(distance<best){best=distance;index=i}
  }
  return index;
}

function drawShinBars(target,{samples,from,to,dir,onStep}){
  target.setAttribute('role','slider');
  target.tabIndex=0;
  target.setAttribute('aria-label','Shin angle at touchdown. Running '+(dir>0?'right.':'left.')+' Choose a step.');
  target.setAttribute('aria-valuemin','1');
  target.setAttribute('aria-valuemax',samples.length);
  const bars=shinBars(samples,from,to,dir);
  for(const bar of bars){
    const {index,pos,rotation,span,edge}=bar;
    const el=document.createElement('div');
    el.className='shinBar';
    el.dataset.step=index;
    el.style.left=pos*100+'%';
    el.style.width='min(44px, max(12px, '+span*100+'%), calc('+edge*100+'% + 8px))';
    el.style.transform='translateY(-50%) rotate('+rotation+'rad)';
    el.title='Step '+(index+1)+' · '+Math.round(samples[index].value)+'° at touchdown';
    target.append(el);
    bar.el=el;
  }
  target.onclick=e=>{
    const rect=target.getBoundingClientRect();
    const x=e.clientX-rect.left,y=e.clientY-rect.top-53;
    const t=from+clamp(x/rect.width,0,1)*(to-from);
    for(const bar of bars)bar.length=bar.el.offsetWidth;
    onStep(stepAtPoint(bars,rect.width,x,y,samples.indexOf(nearest(samples,t))));
  };
  target.onkeydown=e=>{
    const i=+target.getAttribute('aria-valuenow')-1;
    const key={ArrowLeft:i-1,ArrowDown:i-1,ArrowRight:i+1,ArrowUp:i+1,Home:0,End:samples.length-1,Enter:i};
    if(!Number.isInteger(key[e.key]))return;
    e.preventDefault();onStep(clamp(key[e.key],0,samples.length-1));
  };
}

// Each trace covers exactly the analysed range in file time, including
// untracked sections. Use vector strokes and HTML labels at phone widths.
export function plot(target,{samples,from,to,factor,contacts,continuous,peak,unit,name,onSeek,shinDir,onStep}){
  target.replaceChildren();target.onclick=target.onkeydown=null;
  for(const attr of ['role','aria-label','tabindex','aria-valuemin','aria-valuemax','aria-valuenow','aria-valuetext']){
    target.removeAttribute(attr);
  }
  const valid=samples.filter(p=>Number.isFinite(p.value));
  if(!valid.length){
    target.textContent='Unavailable';
    target.classList.add('missing');
    return;
  }
  target.classList.remove('missing');
  const values=valid.map(p=>p.value);
  const low=Math.min(Math.floor(Math.min(...values)),0);
  const high=Math.max(1,Math.ceil(Math.max(...values)));
  const x=t=>1000*clamp((t-from)/(to-from),0,1);
  const y=v=>53-(v-low)/(high-low)*45;
  const parts=['<svg viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true">'];
  if(peak)parts.push('<rect x="'+x(peak.from)+'" width="'+(x(peak.to)-x(peak.from))+'" height="60" class="peak"/>');
  for(const c of contacts)parts.push('<path d="M'+x(c.t)+' 0v60" class="grid"/>');
  parts.push('<path d="M0 '+y(0)+'H1000" class="base"/>');
  if(shinDir){
    target.innerHTML=parts.join('')+'</svg>';
    drawShinBars(target,{samples,from,to,dir:shinDir,onStep});
    return;
  }
  let d='',prev;
  for(const point of samples){
    if(!Number.isFinite(point.value)){prev=null;continue}
    const connect=prev&&continuous&&(point.t-prev.t)/factor<.085;
    const pos=x(point.t).toFixed(2),level=y(point.value).toFixed(2);
    if(continuous)d+=(connect?'L':'M')+pos+' '+level;
    else d+='M'+pos+' '+y(0)+'V'+level;
    prev=point;
  }
  parts.push('<path class="series" d="'+d+'"/></svg>');
  target.innerHTML=parts.join('');
  if(!continuous||valid.length===1){
    for(const point of valid){
      const dot=document.createElement('i');
      dot.style.left=x(point.t)/10+'%';dot.style.top=y(point.value)/.6+'%';
      target.append(dot);
    }
  }
  for(const v of [high,low]){
    const label=document.createElement('span');
    label.textContent=v;target.append(label);
  }
  target.setAttribute('role','img');
  target.setAttribute('aria-label',name+' from '+Number(Math.min(...values).toFixed(1))+' to '+Number(Math.max(...values).toFixed(1))+' '+unit+'. Use the video timeline to inspect values.');
  target.onclick=e=>{
    const rect=target.getBoundingClientRect();
    const t=from+clamp((e.clientX-rect.left)/rect.width,0,1)*(to-from);
    if(continuous)onSeek(t);
    else onSeek(valid.reduce((a,b)=>Math.abs(a.t-t)<=Math.abs(b.t-t)?a:b).t);
  };
}
