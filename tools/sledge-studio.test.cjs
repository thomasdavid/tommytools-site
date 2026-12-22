// Run with node --test tools/sledge-studio.test.cjs. No network or hardware needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const studio = path.join(__dirname, '../projects/sledge-studio');
const {convert} = require(path.join(studio, 'sequence-midi.js'));
const scripts = [...fs.readFileSync(path.join(studio, 'index.html'), 'utf8')
  .matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const midi = { module: {} };
vm.runInNewContext(scripts[0], midi);
const {parseSMF, songParts, tickToMsFn, buildEvents} = midi.module.exports;

const float = value => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value);
  return [...b];
};
const field = (tag, data) => [tag, data.length, ...data];
const note = (pitch, time, instrument, volume = 1) =>
  field(18, [8, pitch, 21, ...float(time), 29, ...float(4), 32, instrument, 45, ...float(volume)]);
const source = new Uint8Array([
  ...field(10, [8, 120]),
  ...note(60, 0, 41), ...note(64, 4, 41, 2), ...note(65, 8, 41),
  ...note(32, 0, 2), ...note(70, 4, 41, 0),
  ...field(26, [13, ...float(4), 37, ...float(60)])
]);

test('real Studio parser receives pitches, velocities, tempo changes and a separate drum part', () => {
  const song = parseSMF(convert(source));
  assert.equal(song.format, 1);
  const [piano, drum] = songParts(song);
  assert.equal(piano.label, 'Grand piano');
  assert.equal(piano.count, 3);
  assert.equal(drum.ch, 9);
  assert.equal(drum.drum, true);
  const toMs = tickToMsFn(song);
  assert.equal(toMs(384), 500);
  assert.equal(toMs(768), 1500);
  const events = buildEvents(song, [piano, drum], {[piano.id]: {role:'on'}}, 7);
  assert.deepEqual(JSON.parse(JSON.stringify(events.map(([t, m]) => [t, ...m]))), [
    [0,151,60,50], [500,135,60,0], [500,151,64,100], [1500,135,64,0],
    [1500,151,65,50], [2500,135,65,0]
  ]);
});

test('rejects broken, silent and excessive input before import', () => {
  assert.throws(() => convert(new Uint8Array([18, 30, 8, 60])), /incomplete/);
  assert.throws(() => convert(new Uint8Array(note(62, 1, 0, 0))), /audible/);
  assert.throws(() => convert(new Uint8Array(note(62, NaN, 0))), /incomplete/);
  assert.throws(() => convert(new Uint8Array(5000001)), /5 MB/);
  assert.throws(() => parseSMF(convert(source).slice(0,-1)), /Incomplete/);
});

test('sequence patches precede tick-zero notes, and equal pitches stay separate in browser playback', () => {
  const song = parseSMF(convert(new Uint8Array([...note(60,0,5), ...note(60,0,11), ...note(36,0,2)])));
  const parts = songParts(song);
  assert.equal(parts[0].events[0].kind, 'prog');
  assert.equal(parts[0].prog, 33);
  assert.equal(parts[1].prog, 40);
  assert.equal(parts[2].ch, 9);
  assert.equal(parts[2].prog, undefined);
  const cfg = Object.fromEntries(parts.map(p=>[p.id, {role:'on'}]));
  const events = buildEvents(song, parts, {...cfg,__browser:true}, 7);
  assert.deepEqual(Array.from(events.slice(0,3), e=>[e[1][1],e[3],Math.round(e[4])]),
    [[60,33,545],[60,40,545],[36,0,545]]);
  const hardware = buildEvents(song, parts, cfg, 7);
  assert.equal(hardware[1][1][0], 135); // retrigger protection on the single Sledge channel
  assert.ok(hardware.every(e => e.length === 3 && [135,151].includes(e[1][0])));
});

test('built-in notes retain sustain length and instrument changes in ordinary MIDI files', () => {
  const track = [
    0,0x90,60,90, 0,0xb0,64,127, 48,0x80,60,0, 48,0xb0,64,0,
    0,0xc0,40, 0,0x90,61,80, 48,0x80,61,0, 0,255,47,0
  ];
  const song = parseSMF(new Uint8Array([
    ...Buffer.from('MThd'),0,0,0,6,0,0,0,1,0,96,...Buffer.from('MTrk'),0,0,0,track.length,...track
  ]));
  const parts = songParts(song);
  const cfg = {[parts[0].id]:{role:'on'},__browser:true,__sustain:true};
  const events = buildEvents(song, parts, cfg, 7);
  assert.deepEqual(Array.from(events.filter(e=>e.length===5),e=>[e[0], e[3], e[4]]),
    [[0,0,500],[500,40,250]]);
  assert.equal(buildEvents(song, parts, {...cfg,__sustain:false}, 7)[0][4],250);
});

function player() {
  const noop = () => {};
  const element = () => ({
    style:{}, classList:{add:noop, remove:noop, toggle:noop}, clientWidth:0,
    append:noop, addEventListener:noop, removeAttribute:noop, querySelector:element
  });
  const nodes = {}, sent = [];
  const context = {
    document: {createElement:element, getElementById:id => nodes[id] ??= element(), addEventListener:noop},
    library:{collapse:noop}, window:{addEventListener:noop}, navigator:{}, Blob, URL,
    setInterval:noop, clearInterval:noop, requestAnimationFrame:noop, cancelAnimationFrame:noop,
    performance: {now:() => 100}, send:(m,t) => sent.push([m,t]), data:convert(source),
    setTimeout:noop, clearTimeout:noop
  };
  vm.createContext(context);
  vm.runInContext(scripts.join('\n'), context);
  nodes.volume.value = '70';
  return {context,nodes,sent};
}

test('real transport plays on request, releases notes and preserves the song after a failed load', () => {
  const {context,nodes,sent} = player();
  vm.runInContext("out = {send}; loadSong(data, 'Test.mid', {id:'123'})", context);
  assert.equal(sent.length, 0);
  assert.equal(nodes.btnPlay.disabled, false);
  nodes.btnPlay.onclick();
  assert.ok(sent.some(([m,t]) => m[0] === 151 && m[1] === 60 && t === 350));
  assert.throws(() => vm.runInContext("loadSong([], 'Broken.mid')", context));
  assert.match(nodes.songInfo.textContent, /Test\.mid/);
  assert.equal(nodes.btnStop.disabled, false);
  nodes.btnStop.onclick();
  assert.ok(sent.some(([m]) => m[0] === 135 && m[1] === 60));
  assert.equal(nodes.btnStop.disabled, true);
  URL.revokeObjectURL(nodes.saveMidi.href);
});

test('Play works without Web MIDI, handles failed connection and restores built-in audio after unplugging', async () => {
  const {context,nodes,sent} = player();
  const notes = [];
  let stopped = 0, volume = 0;
  context.MidiBank = {};
  context.window.AudioContext = class {state='running';currentTime=1};
  context.BrowserMidi = class {
    constructor(ctx) { this.ctx = ctx; }
    note(...args) { notes.push(args); }
    stop() { stopped++; }
    setVolume(value) { volume = value; }
  };
  vm.runInContext("loadSong(data,'Local.mid')",context);
  assert.equal(nodes.btnPlay.disabled,false);
  assert.equal(notes.length,0);
  nodes.btnPlay.onclick();
  assert.equal(notes[0][0],60);
  assert.equal(notes[0][2],0);
  assert.equal(notes[0][4],1.07);
  assert.equal(notes[0][5],0.5);
  assert.ok(notes.some(n=>n[3]));
  vm.runInContext('stop(); start(250)', context);
  assert.ok(notes.some(n=>n[0]===60 && n[5]===0.25));
  assert.equal(volume,0.7);
  nodes.volume.value='35';
  nodes.volume.oninput();
  assert.equal(volume,0.35);
  context.navigator.requestMIDIAccess=async()=>{throw Error('MIDI unavailable')};
  await nodes.btnConnect.onclick();
  assert.equal(nodes.btnStop.disabled,false);
  assert.equal(stopped,1);
  const input={name:'Sledge',open(){}};
  const output={...input,send:context.send,clear(){}};
  const access={outputs:[output],inputs:[input],sysexEnabled:false};
  context.navigator.requestMIDIAccess=async()=>access;
  await nodes.btnConnect.onclick();
  assert.equal(stopped,2);
  assert.equal(nodes.hardwareOutput.hidden,false);
  assert.equal(nodes.btnStop.disabled,true);
  notes.length=0;
  nodes.btnPlay.onclick();
  assert.ok(sent.some(([m])=>m[0]===151 && m[1]===60));
  assert.ok(!sent.some(([m])=>m[0]===151 && m[1]===32));
  assert.equal(notes.length,0);
  output.state='disconnected';
  access.onstatechange({port:output});
  assert.equal(nodes.connText.textContent,'Built-in MIDI');
  assert.equal(nodes.btnSelect.disabled,true);
  assert.equal(nodes.btnPlay.disabled,false);
  assert.equal(nodes.btnStop.disabled,true);
  const sentCount=sent.length;
  nodes.btnPlay.onclick();
  assert.ok(notes.length>0);
  assert.ok(notes.some(n=>n[3]));
  nodes.btnPanic.onclick();
  assert.equal(nodes.btnStop.disabled,true);
  assert.equal(sent.length,sentCount);
});

test('public search renders inline, imports on row click and keeps failures in the Song panel', async () => {
  const el = () => ({
    value:'', children:[], classList:{toggle(){}}, setAttribute(){}, focus(){},
    get childElementCount() { return this.children.length; },
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); }
  });
  const nodes = {}, calls = [], loaded = [];
  const $ = id => nodes[id] ??= el();
  const api = fs.readFileSync(path.join(studio,'index.html'),'utf8')
    .match(/name="sequence-api" content="([^"]+)"/)[1];
  assert.match(api, /^https:\/\//);
  $('libOrder').value = 'popular';
  const context = {
    $, document:{querySelector:()=>({content:api}), createElement:el},
    location:{origin:'https://tommytools.dev',hash:''},
    URLSearchParams, AbortController, setTimeout, clearTimeout, Uint8Array, TypeError, songRequest:0,
    loadSong:(...args)=>loaded.push(args), SequenceMidi:{convert},
    fetch:async url => {
      calls.push(url);
      if (url.includes('offline')) throw new TypeError('offline');
      if (url.includes('/sequence/')) return new Response(source);
      return Response.json({items:[{id:'123',title:'Example',author:'Piano',notes:'4',duration:'0:03'}],more:true});
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(studio,'library.js'),'utf8'),context);
  const tick = () => new Promise(resolve=>setImmediate(resolve));
  const submit = async q => {
    $('libQuery').value = q;
    $('libQuery').oninput();
    $('libForm').onsubmit({preventDefault(){}});
    await tick();
  };
  await submit('last christmas');
  assert.equal(calls[0], api+'/search?q=last+christmas&order=popular&page=1');
  assert.equal($('libResults').childElementCount, 1);
  assert.equal($('libResults').children[0].children[0].children[0].textContent,'Example');
  $('libNext').onclick();
  await tick();
  assert.match(calls[1], /page=2$/);
  $('libResults').children[0].onclick();
  await tick();
  assert.equal(calls[2],api+'/sequence/123');
  assert.equal(loaded[0][1],'Example.mid');
  assert.equal(parseSMF(loaded[0][0]).format,1);
  await submit('offline');
  assert.equal($('libRetry').hidden,false);
  assert.match($('libMessage').textContent,/connect/);
  assert.equal(loaded.length,1);
  assert.equal(calls.length,4);
});
