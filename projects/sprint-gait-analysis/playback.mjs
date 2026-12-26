// Some slow-motion exports have a normal video clock and one slowed audio
// edit covering the whole clip. Treat that as a clue only. Never infer the
// capture rate from the file's frame rate or from an athlete's pace.
function box(view,at,end){
  if(at+8>Math.min(end,view.byteLength))return;
  const type=String.fromCharCode(...new Uint8Array(view.buffer,view.byteOffset+at+4,4));
  let size=view.getUint32(at),start=at+8;
  if(size===1){
    if(at+16>Math.min(end,view.byteLength))return;
    size=Number(view.getBigUint64(start));start+=8;
  }else if(!size)size=end-at;
  if(!Number.isSafeInteger(size)||at+size<start||at+size>end)return;
  return {type,start,end:at+size};
}

function children(view,parent,type){
  const matches=[];
  if(!parent)return matches;
  let i=parent.start;
  for(let n=0;i<parent.end&&n<1024;n++){
    const b=box(view,i,parent.end);
    if(!b)return [];
    if(b.type===type)matches.push(b);
    i=b.end;
  }
  return i===parent.end?matches:[];
}

function singleEdit(view,track){
  const child=(parent,type)=>children(view,parent,type)[0];
  const handler=child(child(track,'mdia'),'hdlr');
  const edit=child(child(track,'edts'),'elst');
  if(!handler||handler.end-handler.start<12||!edit||edit.end-edit.start<20)return;
  const kind=view.getUint32(handler.start+8),p=edit.start,version=view.getUint8(p);
  const count=view.getUint32(p+4),step=version?20:12;
  if(version>1||!count||count>256||edit.end-p!==8+count*step)return;
  if(count>1){
    const rates=new Set();
    for(let i=p+8;i<edit.end;i+=step){
      const start=version?Number(view.getBigInt64(i+8)):view.getInt32(i+4);
      if(start>=0)rates.add(view.getInt32(i+step-4));
    }
    if(rates.size>1)return {kind,variable:true};
    return;
  }
  const duration=version?Number(view.getBigUint64(p+8)):view.getUint32(p+8);
  const offset=version?Number(view.getBigInt64(p+16)):view.getInt32(p+12);
  if(!duration||!Number.isSafeInteger(duration)||offset<0)return;
  return {kind,duration,rate:view.getInt32(edit.end-4)/65536};
}

export async function playbackInfo(file){
  try{
    // Skip media payloads, even for long .mov files with a trailing moov.
    for(let i=0,n=0;i+8<=file.size&&n<32;n++){
      const header=new DataView(await file.slice(i,i+16).arrayBuffer());
      const part=box(header,0,file.size-i);
      if(!part)return;
      if(part.type==='moov'){
        if(part.end>4*1024*1024)return;
        const view=new DataView(await file.slice(i,i+part.end).arrayBuffer());
        const edits=children(view,part,'trak').map(t=>singleEdit(view,t));
        const audio=edits.filter(t=>t?.kind===0x736f756e); // soun
        const video=edits.filter(t=>t?.kind===0x76696465); // vide
        if(video.some(e=>e.variable)||audio.some(e=>e.variable))return {variable:true};
        if(audio.length!==1||video.length!==1||video[0].rate!==1||
          Math.abs(audio[0].duration/video[0].duration-1)>.01)return;
        const factor=1/audio[0].rate;
        return [2,4,8].includes(factor)?{playbackHint:factor}:undefined;
      }
      i+=part.end;
    }
  }catch{ /* Optional hint. Playback remains available for other formats. */ }
}
export async function playbackHint(file){
  return (await playbackInfo(file))?.playbackHint;
}
