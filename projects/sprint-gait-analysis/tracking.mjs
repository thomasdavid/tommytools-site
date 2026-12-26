// A tap is a spatial constraint, not a lane or an identity inferred from a face.
import {clamp} from './analysis.mjs';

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

// Compare several background patches, away from the runner. Look for agreement
// on camera translation over ~120 ms. Fail closed on obvious edits or zooms.
export class Scene {
  constructor() {
    this.tile=document.createElement('canvas');
    this.tile.width=144;this.tile.height=80;
    this.ctx=this.tile.getContext('2d',{willReadFrequently:true});
    this.changes=0;this.pans=0;this.windows=0;this.cuts=[];
  }
  read(image,t){
    this.ctx.drawImage(image,0,0,144,80);
    const d=this.ctx.getImageData(0,0,144,80).data;
    const gray=new Uint8Array(144*80);
    let diff=0,large=0;
    for(let i=0;i<gray.length;i++){
      gray[i]=(d[i*4]+2*d[i*4+1]+d[i*4+2])>>2;
      if(this.last){
        const delta=Math.abs(gray[i]-this.last[i]);
        diff+=delta;
        if(delta>25)large++;
      }
    }
    if(!this.last || diff/gray.length>.52)this.changes++;
    if(large>gray.length*.36 && diff/gray.length>19) this.cuts.push(t);
    this.last=gray;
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
    return {cuts:this.cuts,pan:this.pans>=2 && this.pans/this.windows>.12,changeRatio:this.changes/n};
  }
}
