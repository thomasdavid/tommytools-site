// Online Sequencer's public .sequence format is a protobuf, not a MIDI file.
// Convert it to format 1 SMF so imports, downloads and the piano roll agree.
const SequenceMidi = (() => {
  const names = [
    'Electric piano','Acoustic guitar','Drum kit','Smooth synth','Electric guitar','Bass guitar','Synth pluck','Sci-fi',
    'Grand piano','French horn','Trombone','Violin','Cello','Sine','Square','Sawtooth','Triangle','Harpsichord',
    'Harp','Xylophone','Pizzicato','Steel pans','Sitar','Flute','Saxophone','Ragtime piano','Music box','Synth bass',
    'Organ','Slap bass','Pop synth','Electric drums','Jazz guitar','Koto','Vibraphone','Muted guitar','808 drums',
    '808 bass','Distorted guitar','8-bit drums','2013 drums','Grand piano','909 drums','Electric piano','Distorted guitar',
    'Cello','Violin','Strings','Bass','Clean guitar','French horn','Trombone','Smooth synth','2023 drums','Bass guitar',
    'Synthesizer','Synth bass','Pop synth','Acoustic guitar','Choir','EDM drums','Brass','Rhodes','Organ','Rock drums',
    'Piano','Choir','Alto sax','Synth pluck','Upright piano','Flute'
  ];
  const drums = new Set([2,31,36,39,40,42,53,60,64]);
  // General MIDI program numbers (1–128) by Online Sequencer instrument ID.
  const programs = [
    5,26,1,91,28,34,85,104,1,61,58,41,43,81,81,82,81,7,47,14,46,115,105,74,
    67,4,11,39,20,37,89,119,27,108,12,29,1,39,31,1,1,1,1,6,31,43,41,49,33,
    28,61,58,91,1,34,91,40,91,25,53,1,62,3,20,1,1,53,67,85,1,74
  ];
  // The non-standard kits place their sounds on adjacent keys.
  const kits = {
    36: [27,35,36,35,39,39,38,38,37,42,46,51,41,43,48,50,56,80,32],
    39: [31,35,40,42,38,38,52],
    40: [31,35,36,40,38,40,40,41,42,42,46,41,52,43,45,49,47,59,57,53,54,55,56,57,59,53,38,57,38],
    42: [27,35,36,35,38,38,38,41,43,45,47,48,50,37,39,42,42,46,46,49,59]
  };
  const invalid = () => { throw new Error('Unsupported or incomplete Online Sequencer file.'); };

  // Read only the protobuf wire types used by Sequence, Notes, Settings and Markers.
  function* fields(data) {
    if (!(data instanceof Uint8Array)) invalid();
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let pos = 0;
    function integer() {
      let n = 0;
      for (let i = 0; i < 10 && pos < data.length; i++) {
        const b = data[pos++];
        if (i < 5) n |= (b & 127) << (7 * i);
        if (b < 128) return n >>> 0;
      }
      invalid();
    }
    while (pos < data.length) {
      const key = integer(), number = key >>> 3;
      if (!number) invalid();
      switch (key & 7) {
        case 0: yield [number, integer()]; break;
        case 1: pos += 8; if (pos > data.length) invalid(); break;
        case 2: {
          const end = integer() + pos;
          if (end > data.length) invalid();
          yield [number, data.subarray(pos, end)];
          pos = end;
          break;
        }
        case 5:
          if (pos + 4 > data.length) invalid();
          yield [number, view.getFloat32(pos, true)];
          pos += 4;
          break;
        default: invalid();
      }
    }
  }
  const unpack = data => Object.fromEntries(fields(data));
  const bytes = n => [n >>> 8 & 255, n & 255];
  const ascii = s => Array.from(s, c => c.charCodeAt(0));
  function delta(n) {
    const result = [n & 127];
    while ((n >>>= 7)) result.unshift((n & 127) | 128);
    return result;
  }
  function track(events, body = []) {
    events.sort((a,b) => a[0] - b[0] || a[1] - b[1]);
    let prev = 0;
    for (const [tick, ...event] of events) {
      body.push(...delta(tick - prev), ...event);
      prev = tick;
    }
    body.push(0,255,47,0);
    return new Uint8Array([...ascii('MTrk'), ...bytes(body.length >>> 16), ...bytes(body.length), ...body]);
  }

  function convert(data) {
    if (data.length > 5000000) throw new Error('This sequence exceeds 5 MB.');
    const settings = new Map(), voices = new Map(), tempos = new Map();
    let bpm = 110, beats = 4, notes = 0, channel = 0;
    const validBpm = n => Number.isFinite(n) && n >= 10 && n <= 999;
    // One Online Sequencer grid unit is a sixteenth note, or 96 ticks at 384 PPQ.
    const tick = n => {
      if (!Number.isFinite(n) || n < 0 || n > 1000000) invalid();
      return Math.round(n * 96);
    };
    for (const [tag, record] of fields(data)) {
      if (tag === 1) {
        for (const [key, val] of fields(record)) {
          if (key === 1 && validBpm(val)) bpm = val;
          if (key === 2 && Number.isInteger(val) && val > 0 && val < 128) beats = val;
          if (key === 3) {
            const entry = unpack(val);
            if (entry[2]) settings.set(entry[1] ?? 0, unpack(entry[2]));
          }
        }
      } else if (tag === 3) {
        const m = unpack(record);
        if (!m[2] && validBpm(m[4])) tempos.set(tick(m[1] ?? 0), m[4]);
        if (tempos.size > 4096) throw new Error('Too many tempo changes in this sequence.');
      }
    }
    if (!tempos.has(0)) tempos.set(0, bpm);
    for (const [tag, record] of fields(data)) {
      if (tag !== 2) continue;
      if (++notes > 100000) throw new Error('This sequence exceeds 100,000 notes.');
      const n = unpack(record);
      if (n[7] !== undefined) continue; // text annotations
      const id = n[4] ?? 0, base = id % 10000, drum = drums.has(base);
      const opt = settings.get(id) || {}, time = n[2] ?? 0, length = n[3] ?? 0;
      const volume = (n[5] ?? 0) * (opt[1] ?? 1);
      if (!Number.isInteger(id) || !Number.isFinite(volume) || !Number.isFinite(length)) invalid();
      if (volume <= 0 || length < 0) continue;
      const start = tick(time), end = Math.max(start + 1, tick(time + length));
      const pitch = n[1] ?? 0, kit = kits[base];
      let key = pitch;
      if (kit && pitch >= kit[0]) key = kit[1 + pitch - kit[0]] ?? pitch;
      if (!drum) key += Math.round((opt[9] ?? 0) / 100);
      if (!Number.isInteger(key) || key < 0 || key > 127) continue;
      if (!voices.has(id)) {
        if (voices.size >= 128) throw new Error('This sequence exceeds 128 parts.');
        let ch = drum ? 9 : channel++ % 15;
        if (!drum && ch >= 9) ch++;
        const custom = opt[15] instanceof Uint8Array ? new TextDecoder().decode(opt[15].subarray(0,120)) : '';
        const label = custom.replace(/[^\x20-\x7e]/g,'').trim() || (names[base] || 'Instrument ' + base) +
          (id >= 10000 ? ' ' + (1 + Math.floor(id / 10000)) : '');
        // Write the patch before any tick-zero notes, even in a saved .mid.
        const header = [0,255,3,label.length,...ascii(label)];
        if (!drum) header.push(0, 0xC0 | ch, (programs[base] || 1) - 1);
        voices.set(id, {ch, header, events:[]});
      }
      const {ch, events} = voices.get(id);
      events.push([start,144 | ch,key,Math.max(1,Math.min(127,Math.round(volume * 50)))], [end,128 | ch,key,0]);
    }
    if (!voices.size) throw new Error('This sequence has no audible notes.');
    const timing = [[0,255,88,4,beats,2,24,8]];
    for (const [at, tempo] of tempos) {
      const us = Math.round(60000000 / tempo);
      timing.push([at,255,81,3,us >>> 16,...bytes(us)]);
    }
    const chunks = [
      new Uint8Array([...ascii('MThd'),0,0,0,6,0,1,...bytes(voices.size + 1),...bytes(384)]),
      track(timing), ...Array.from(voices.values(), v => track(v.events, v.header))
    ];
    const result = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
    return result;
  }
  return {convert};
})();
if (typeof module !== 'undefined') module.exports = SequenceMidi;
