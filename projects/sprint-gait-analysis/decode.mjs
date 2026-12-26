// Single-threaded WebAssembly runs only when native playback of HEVC fails.
// A dedicated worker releases the entire in-memory filesystem on termination.
import createCore from 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js';

self.onmessage=async ({data:file})=>{
  try{
    const core=await createCore();
    core.FS.writeFile('source.mov',new Uint8Array(await file.arrayBuffer()));
    core.setProgress(({progress})=>{if(progress>0&&progress<1)self.postMessage({progress})});
    // Preserve presentation times and rotation. No audio or metadata is needed for review.
    const status=core.exec('-protocol_whitelist','file','-f','mov','-i','source.mov',
      '-map','0:v:0','-an','-map_metadata','-1','-vsync','0','-enc_time_base','-1',
      '-vf',"scale=w='min(1440,iw)':h='min(1440,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v','libx264','-preset','ultrafast','-crf','15','-pix_fmt','yuv420p','-g','30','out.mp4');
    if(status!==0)throw Error('Conversion failed');
    const bytes=core.FS.readFile('out.mp4');
    self.postMessage({bytes},[bytes.buffer]);
  }catch{self.postMessage({error:true})}
};
