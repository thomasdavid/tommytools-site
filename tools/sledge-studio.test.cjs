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

test('real transport plays on request, releases notes and preserves the song after a failed load', () => {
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
    performance: {now:() => 100}, send:(m,t) => sent.push([m,t]), data:convert(source)
  };
  vm.createContext(context);
  vm.runInContext(scripts.join('\n'), context);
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
