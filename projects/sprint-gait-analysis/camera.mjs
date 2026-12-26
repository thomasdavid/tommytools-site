import {clamp,quantile} from './analysis.mjs?v=2';

export const cameras={static:'Fixed camera',handheld:'Handheld',broadcast:'Broadcast / pan',unknown:'Camera uncertain'};

// Align patches to a common 144 × 80 reference. Pairwise integration would
// accumulate drift. The median rejects limbs moving across the background.
function patches(image){
  const out=[];
  for(const y of [10,22,34,46,58,69])for(const x of [15,31,48,64,80,96,113,129]){
    const i=y*144+x;
    let xx=0,yy=0,xy=0;
    for(let v=-4;v<=4;v+=2)for(let u=-6;u<=6;u+=2){
      const k=i+v*144+u;
      const gx=image[k+1]-image[k-1],gy=image[k+144]-image[k-144];
      xx+=gx*gx;yy+=gy*gy;xy+=gx*gy;
    }
    if((xx*yy-xy*xy)/(xx+yy)>850)out.push({x,y,i});
  }
  return out;
}
function match(base,gray,{x,y,i}){
  function cost(dx,dy){
    const shift=dy*144+dx;
    let sum=0;
    for(let v=-4;v<=4;v+=2)for(let u=-6;u<=6;u+=2){
      const k=i+v*144+u;
      sum+=Math.abs(base[k]-gray[k+shift]);
    }
    return sum/35;
  }
  let best=cost(0,0),dx=0,dy=0;
  if(best<1.6)return {x,y,dx,dy};
  for(let v=-5;v<=5;v++)for(let u=-8;u<=8;u++){
    const c=cost(u,v);
    if(c<best){best=c;dx=u;dy=v}
  }
  if(best>16)return null;
  const fine=(l,r)=>clamp(.5*(l-r)/Math.max(.01,l+r-2*best),-.5,.5);
  dx+=fine(cost(dx-1,dy),cost(dx+1,dy));
  dy+=fine(cost(Math.round(dx),dy-1),cost(Math.round(dx),dy+1));
  return {x,y,dx,dy};
}
function centre(matches){
  return [quantile(matches.map(a=>a.dx)),quantile(matches.map(a=>a.dy))];
}
function diverges(matches,axis,mid){
  const a=matches.filter(p=>p[axis]<mid),b=matches.filter(p=>p[axis]>=mid);
  if(a.length<3||b.length<3)return false;
  const [x,y]=centre(a),[u,v]=centre(b);
  return Math.hypot(u-x,v-y)>.82;
}
export class CameraMotion {
  constructor(){this.offsets=[];this.divergent=0;this.unmatched=0}
  read(gray,width,height){
    if(!this.base){
      this.base=gray;this.regions=patches(gray);
    }
    const matches=this.regions.map(r=>match(this.base,gray,r)).filter(Boolean);
    const [x,y]=centre(matches);
    let agree=matches.filter(r=>Math.hypot(r.dx-x,r.dy-y)<.78);
    if(agree.length<.6*matches.length){
      for(const m of matches){
        const group=matches.filter(r=>Math.hypot(r.dx-m.dx,r.dy-m.dy)<.78);
        if(group.length>agree.length)agree=group;
      }
    }
    const spread=agree.length&&Math.max(...agree.map(r=>r.x))-Math.min(...agree.map(r=>r.x));
    const valid=agree.length>=4&&agree.length>=matches.length*.5&&spread>=40;
    const consistent=valid?agree:matches;
    const different=diverges(consistent,'x',72)||diverges(consistent,'y',40);
    if(different)this.divergent++;
    if(!valid)this.unmatched++;
    const [dx,dy]=valid?centre(agree):[0,0];
    this.offsets.push({dx,dy,valid});
    return {x:dx*width/144,y:dy*height/80,valid};
  }
  result(cut,pan=false){
    const n=this.offsets.length;
    const hits=this.offsets.filter(r=>r.valid);
    const xs=hits.map(p=>p.dx),ys=hits.map(p=>p.dy);
    const swing=Math.hypot(quantile(xs,.95)-quantile(xs,.05),quantile(ys,.95)-quantile(ys,.05));
    const drift=Math.hypot(quantile(xs.slice(-Math.ceil(n/5))),quantile(ys.slice(-Math.ceil(n/5))));
    const zoom=this.divergent>Math.max(1,.16*n);
    const lost=this.regions?.length>=6&&this.unmatched>.42*n;
    const sweep=drift>2.8&&drift>.78*swing;
    const broadcast=cut||zoom||lost||sweep||swing>8||(pan&&hits.length<n*.85);
    const reliable=!!n&&hits.length>=n*.94&&!broadcast;
    const camera=broadcast?'broadcast':hits.length<n*.65?'unknown':swing>.48||drift>.38?'handheld':'static';
    return {camera,reliable,zoom};
  }
}
