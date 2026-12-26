// A tap is a spatial constraint, not a lane or an identity inferred from a face.
import {clamp} from './analysis.mjs?v=2';
import {CameraMotion} from './camera.mjs';

export class Focus {
  constructor(pins,fps) {
    this.pins=pins;
    this.fps=fps;
    this.tile=document.createElement('canvas');
    this.tile.width=this.tile.height=384;
    this.ctx=this.tile.getContext('2d',{alpha:false});
    this.next=0;
  }
  crop(image,t) {
    let reset=false;
    while(this.next<this.pins.length && (this.next===0 || this.pins[this.next].t<=t+.49/this.fps)){
      const pin=this.pins[this.next++];
      Object.assign(this,{x:pin.x,y:pin.y,size:pin.size,floor:pin.floor,rise:this.next>1||pin.upright?.99:.625,anchor:pin.x,vx:0,vy:0,last:t,miss:0,locked:false});
      reset=true;
    }
    const dt=clamp(t-this.last,0,.12);
    this.cx=this.x+this.vx*dt;this.cy=this.y+this.vy*dt;
    this.side=this.size*1.37;
    const c=this.ctx,zoom=this.tile.width/this.side;
    this.left=this.cx-this.side*.5;this.top=this.cy-this.side*.5;
    c.fillStyle='#484848';c.fillRect(0,0,this.tile.width,this.tile.height);
    c.drawImage(image,-this.left*zoom,-this.top*zoom,image.width*zoom,image.height*zoom);
    if(this.floor){
      this.rise=Math.max(this.rise,Math.min(.99,.625+Math.abs(this.cx-this.anchor)/this.size*.77));
      const above=(this.floor-this.size*this.rise-this.top)*zoom;
      c.fillRect(0,0,this.tile.width,Math.max(0,above));
      const below=(this.floor+this.size*.07-this.top)*zoom;
      c.fillRect(0,below,this.tile.width,this.tile.height);
    }
    return {image:this.tile,reset};
  }
  choose(poses,t){
    const choices=[];
    for(const raw of poses){
      const p=raw.map(k=>({x:this.left+k.x*this.side,y:this.top+k.y*this.side,v:k.visibility}));
      const x=(p[23].x+p[24].x)/2,y=(p[23].y+p[24].y)/2;
      const torso=Math.hypot((p[11].x+p[12].x)/2-x,(p[11].y+p[12].y)/2-y)/this.size;
      const d=Math.hypot(x-this.cx,1.35*(y-this.cy))/this.size;
      if(d>(this.locked?.205:.19) || torso<.14 || torso>.48 || Math.min(p[23].v,p[24].v)<.45) continue;
      const ground=Math.max(p[31].y,p[32].y);
      if(ground<this.floor-.31*this.size || ground>this.floor+.14*this.size)continue;
      choices.push({p,x,y,cost:d+.22*Math.abs(torso-.28)+.36*Math.abs(ground-this.floor)/this.size});
    }
    choices.sort((a,b)=>a.cost-b.cost);
    const a=choices[0];
    const rival=a&&choices.find(b=>Math.hypot(a.x-b.x,a.y-b.y)>this.size*.13);
    if(!a || this.miss>Math.max(4,this.fps*.17) ||
      (rival&&rival.cost-a.cost<.02&&a.cost>.07)){
      this.miss++;return null;
    }
    const dt=t-this.last;
    if(dt>.0001){
      this.vx=clamp(.65*this.vx+.35*(a.x-this.x)/dt,-7*this.size,7*this.size);
      this.vy=clamp(.85*this.vy+.15*(a.y-this.y)/dt,-3*this.size,3*this.size);
    }
    this.x=a.x;this.y=a.y;this.last=t;this.locked=true;this.miss=0;
    return a.p;
  }
}

// A compact motion region gives a distant runner more pixels in the detector.
// Ignore scattered changes in the outer 3.5% of each histogram.
function extent(counts,total){
  let a=0,b=counts.length-1,lo=Math.floor(total*.035),hi=lo;
  while(counts[a]<=lo)lo-=counts[a++];
  while(counts[b]<=hi)hi-=counts[b--];
  return [(a+b+1)/2/counts.length,(b-a+1)/counts.length];
}
function foreground(gray,base,shift,w,h){
  const sx=shift.x*144/w,sy=shift.y*80/h;
  const xs=new Uint16Array(144),ys=new Uint16Array(80);
  let total=0;
  for(let y=0;y<80;y++)for(let x=0;x<144;x++){
    const u=x-sx,v=y-sy;
    if(u<0||v<0||u>=143||v>=79)continue;
    const i=Math.floor(v)*144+Math.floor(u),a=u%1,b=v%1;
    const ref=(1-b)*((1-a)*base[i]+a*base[i+1])+b*((1-a)*base[i+144]+a*base[i+145]);
    if(Math.abs(gray[y*144+x]-ref)>33){total++;xs[x]++;ys[y]++}
  }
  if(total<26||total>144*80*.16)return null;
  const [x,width]=extent(xs,total),[y,height]=extent(ys,total);
  return {x:x*w,y:y*h,width:width*w,height:height*h};
}
export class MovingCrop {
  constructor(){
    this.tile=document.createElement('canvas');
    this.tile.width=this.tile.height=448;
    this.ctx=this.tile.getContext('2d',{alpha:false});
  }
  read(image,box,t){
    if(!this.side){
      this.side=box.height*1.9;
      this.left=box.x-this.side/2;this.top=box.y-this.side/2;
    }
    const side=this.side;
    if(box&&box.width<side*.7&&box.height<side*.8&&Math.hypot(box.x-this.left-side/2,box.y-this.top-side/2)<side*.55){
      this.left+=.65*(box.x-side/2-this.left);
      this.top+=.22*(box.y-side/2-this.top);
    }else if(this.hip&&t-this.hip.t<.15){
      // Camera shake can obscure the motion box. Predict a search area
      // from recent detections, never a measurement or a missing landmark.
      this.left=this.hip.x+this.hip.v*(t-this.hip.t)-side/2;
      this.top+=.22*(this.hip.y-side/2-this.top);
    }
    const ctx=this.ctx;
    ctx.fillStyle='#494949';ctx.fillRect(0,0,448,448);
    ctx.drawImage(image,this.left,this.top,side,side,0,0,448,448);
    return this.tile;
  }
  points(raw,t){
    if(!raw)return null;
    const points=raw.map(p=>({x:this.left+p.x*this.side,y:this.top+p.y*this.side,v:p.visibility}));
    if(t!=null&&points[23].v>.45&&points[24].v>.45){
      const x=(points[23].x+points[24].x)/2,y=(points[23].y+points[24].y)/2;
      const v=this.hip&&t>this.hip.t?clamp(.45*this.hip.v+.55*(x-this.hip.x)/(t-this.hip.t),-4*this.side,4*this.side):0;
      this.hip={x,y,t,v};
    }
    return points;
  }
}

// Compare several background patches, away from the runner. Look for agreement
// on camera translation over ~120 ms. Fail closed on obvious edits or zooms.
export class Scene {
  constructor() {
    this.tile=document.createElement('canvas');
    this.tile.width=144;this.tile.height=80;
    this.ctx=this.tile.getContext('2d',{willReadFrequently:true});
    this.changes=[];this.pans=0;this.windows=0;this.cuts=[];
    this.motion=new CameraMotion();
    this.background=document.createElement('canvas');
    this.background.width=144;this.background.height=80;
    this.align=this.background.getContext('2d',{willReadFrequently:true});
    this.align.imageSmoothingQuality='high';
  }
  read(image,t,splitAtCut=false){
    this.ctx.drawImage(image,0,0,144,80);
    const d=this.ctx.getImageData(0,0,144,80).data;
    const gray=new Uint8Array(144*80);
    let diff=0,large=0;
    const xs=new Uint16Array(144),ys=new Uint16Array(80);
    for(let i=0;i<gray.length;i++){
      gray[i]=(d[i*4]+2*d[i*4+1]+d[i*4+2])>>2;
      if(this.last){
        const delta=Math.abs(gray[i]-this.last[i]);
        diff+=delta;
        if(delta>25){large++;xs[i%144]++;ys[Math.floor(i/144)]++}
      }
    }
    this.box=null;
    if(large>25&&large<gray.length*.16){
      const [x,w]=extent(xs,large),[y,h]=extent(ys,large);
      this.box={x:x*image.width,y:y*image.height,width:w*image.width,height:h*image.height};
    }
    if(large>gray.length*.36 && diff/gray.length>19){
      if(splitAtCut)return true;
      this.cuts.push(t);
    }
    if(!this.last || diff/gray.length>.52)this.changes.push(t);
    this.last=gray;
    this.align.drawImage(image,0,0,144,80);
    const rgb=this.align.getImageData(0,0,144,80).data;
    const blurred=new Uint8Array(gray.length);
    for(let i=0;i<blurred.length;i++)blurred[i]=(rgb[i*4]+2*rgb[i*4+1]+rgb[i*4+2])>>2;
    this.shift=this.motion.read(blurred,image.width,image.height);
    if(this.shift.valid&&Math.hypot(this.shift.x,this.shift.y)>image.width/550){
      const box=foreground(blurred,this.motion.base,this.shift,image.width,image.height);
      if(box&&box.width<1.6*box.height&&box.height<image.height*.65)this.box=box;
    }
    if(this.base && t-this.time<.115)return;
    if(this.base){
      let votes={};
      for(const y of [10,23,56,69])for(const x of [22,55,88,121]){
        let min=Infinity, shift=0, still;
        for(let dy=-2;dy<=2;dy++)for(let dx=-9;dx<=9;dx++){
          let err=0;
          for(let j=-4;j<=4;j+=2)for(let i=-8;i<=8;i+=2){
            const k=(y+j)*144+x+i;
            err+=Math.abs(this.base[k]-gray[k+144*dy+dx]);
          }
          if(!dx&&!dy)still=err;
          if(err<min){min=err;shift=dx}
        }
        if(shift && min<.62*still && still>230){
          const sign=Math.sign(shift);votes[sign]=(votes[sign]||0)+1;
        }
      }
      if(Math.max(0,...Object.values(votes))>=5)this.pans++;
      this.windows++;
    }
    this.base=gray;this.time=t;
  }
  result(n){
    const pan=this.pans>=2 && this.pans/this.windows>.12;
    const type=this.motion.result(this.cuts.length>0,pan);
    return {...type,cuts:this.cuts,pan:type.camera==='broadcast',changeRatio:this.changes.length/n,changes:this.changes};
  }
}
