// Instrument data adapted from g200kg / WebAudio TinySynth.
// https://github.com/g200kg/webaudio-tinysynth (Apache-2.0, see tinysynth-LICENSE.txt).
// Extracted high-quality patches, merged fallback drums, omitted player and UI.
const MidiBank = {
  programs: [
    [{w:"sine",v:0.4,d:0.7,r:0.1},{w:"triangle",v:3,d:0.7,s:0.1,g:1,a:0.01,k:-1.2}], // 0 Acoustic Grand Piano
    [{w:"triangle",v:0.4,d:0.7,r:0.1},{w:"triangle",v:4,t:3,d:0.4,s:0.1,g:1,k:-1,a:0.01}], // 1 Bright Acoustic Piano
    [{w:"sine",d:0.7,r:0.1},{w:"triangle",v:4,f:2,d:0.5,s:0.5,g:1,k:-1}], // 2 Electric Grand Piano
    [{w:"sine",d:0.7,v:0.2},{w:"triangle",v:4,t:3,f:2,d:0.3,g:1,k:-1,a:0.01,s:0.5}], // 3 Honky-tonk Piano
    [{w:"sine",v:0.35,d:0.7},{w:"sine",v:3,t:7,f:1,d:1,s:1,g:1,k:-0.7}], // 4 Electric Piano 1
    [{w:"sine",v:0.35,d:0.7},{w:"sine",v:8,t:7,f:1,d:0.5,s:1,g:1,k:-0.7}], // 5 Electric Piano 2
    [{w:"sawtooth",v:0.34,d:2},{w:"sine",v:8,f:0.1,d:2,s:1,r:2,g:1}], // 6 Harpsichord
    [{w:"triangle",v:0.34,d:1.5},{w:"square",v:6,f:0.1,d:1.5,s:0.5,r:2,g:1}], // 7 Clavi
    [{w:"sine",d:0.3,r:0.3},{w:"sine",v:7,t:11,d:0.03,g:1}], // 8 Celesta
    [{w:"sine",d:0.3,r:0.3},{w:"sine",v:11,t:6,d:0.2,s:0.4,g:1}], // 9 Glockenspiel
    [{w:"sine",v:0.2,d:0.3,r:0.3},{w:"sine",v:11,t:5,d:0.1,s:0.4,g:1}], // 10 Music Box
    [{w:"sine",v:0.2,d:0.6,r:0.6},{w:"triangle",v:11,t:5,f:1,s:0.5,g:1}], // 11 Vibraphone
    [{w:"sine",v:0.3,d:0.2,r:0.2},{w:"sine",v:6,t:5,d:0.02,g:1}], // 12 Marimba
    [{w:"sine",v:0.3,d:0.2,r:0.2},{w:"sine",v:7,t:11,d:0.03,g:1}], // 13 Xylophone
    [{w:"sine",v:0.2,d:1,r:1},{w:"sine",v:11,t:3.5,d:1,r:1,g:1}], // 14 Tubular Bells
    [{w:"triangle",v:0.2,d:0.5,r:0.2},{w:"sine",v:6,t:2.5,d:0.2,s:0.1,r:0.2,g:1}], // 15 Dulcimer
    [{w:"w9999",v:0.22,s:0.9},{w:"w9999",v:0.22,t:2,f:2,s:0.9}], // 16 Drawbar Organ
    [{w:"w9999",v:0.2,s:1},{w:"sine",v:11,t:6,f:2,s:0.1,g:1,h:0.006,r:0.002,d:0.002},{w:"w9999",v:0.2,t:2,f:1,h:0,s:1}], // 17 Percussive Organ
    [{w:"w9999",v:0.2,d:0.1,s:0.9},{w:"w9999",v:0.25,t:4,f:2,s:0.5}], // 18 Rock Organ
    [{w:"w9999",v:0.3,a:0.04,s:0.9},{w:"w9999",v:0.2,t:8,f:2,a:0.04,s:0.9}], // 19 Church Organ
    [{w:"sine",v:0.2,a:0.02,d:0.05,s:1},{w:"sine",v:6,t:3,f:1,a:0.02,d:0.05,s:1,g:1}], // 20 Reed Organ
    [{w:"triangle",v:0.2,a:0.02,d:0.05,s:0.8},{w:"square",v:7,t:3,f:1,d:0.05,s:1.5,g:1}], // 21 Accordion
    [{w:"square",v:0.2,a:0.02,d:0.2,s:0.5},{w:"square",v:1,d:0.03,s:2,g:1}], // 22 Harmonica
    [{w:"square",v:0.2,a:0.02,d:0.1,s:0.8},{w:"square",v:1,a:0.3,d:0.1,s:2,g:1}], // 23 Tango Accordion
    [{w:"sine",v:0.3,d:0.5,f:1},{w:"triangle",v:5,t:3,f:-1,d:1,s:0.1,g:1}], // 24 Acoustic Guitar (nylon)
    [{w:"sine",v:0.4,d:0.6,f:1},{w:"triangle",v:12,t:3,d:0.6,s:0.1,g:1,f:-1}], // 25 Acoustic Guitar (steel)
    [{w:"triangle",v:0.3,d:1,f:1},{w:"triangle",v:6,f:-1,d:0.4,s:0.5,g:1,t:3}], // 26 Electric Guitar (jazz)
    [{w:"sine",v:0.3,d:1,f:-1},{w:"triangle",v:11,f:1,d:0.4,s:0.5,g:1,t:3}], // 27 Electric Guitar (clean)
    [{w:"sine",v:0.4,d:0.1,r:0.01},{w:"sine",v:7,g:1}], // 28 Electric Guitar (muted)
    [{w:"triangle",v:0.4,d:1,f:1},{w:"square",v:4,f:-1,d:1,s:0.7,g:1}], // 29 Overdriven Guitar
    [{w:"triangle",v:0.35,d:1,f:1},{w:"square",v:7,f:-1,d:0.3,s:0.5,g:1}], // 30 Distortion Guitar
    [{w:"sine",v:0.2,t:1.5,a:0.005,h:0.2,d:0.6},{w:"sine",v:11,t:5,f:2,d:1,s:0.5,g:1}], // 31 Guitar harmonics
    [{w:"sine",d:0.3},{w:"sine",v:4,t:3,d:1,s:1,g:1}], // 32 Acoustic Bass
    [{w:"sine",d:0.3},{w:"sine",v:4,t:3,d:1,s:1,g:1}], // 33 Electric Bass (finger)
    [{w:"w9999",d:0.3,v:0.7,s:0.5},{w:"sawtooth",v:1.2,d:0.02,s:0.5,g:1,h:0,r:0.02}], // 34 Electric Bass (pick)
    [{w:"sine",d:0.3},{w:"sine",v:4,t:3,d:1,s:1,g:1}], // 35 Fretless Bass
    [{w:"triangle",v:0.3,t:2,d:1},{w:"triangle",v:15,t:2.5,d:0.04,s:0.1,g:1}], // 36 Slap Bass 1
    [{w:"triangle",v:0.3,t:2,d:1},{w:"triangle",v:15,t:2.5,d:0.04,s:0.1,g:1}], // 37 Slap Bass 2
    [{w:"triangle",d:0.7},{w:"square",v:0.4,t:0.5,f:1,d:0.2,s:10,g:1}], // 38 Synth Bass 1
    [{w:"triangle",d:0.7},{w:"square",v:0.4,t:0.5,f:1,d:0.2,s:10,g:1}], // 39 Synth Bass 2
    [{w:"sawtooth",v:0.4,a:0.1,d:11},{w:"sine",v:5,d:11,s:0.2,g:1}], // 40 Violin
    [{w:"sawtooth",v:0.4,a:0.1,d:11},{w:"sine",v:5,d:11,s:0.2,g:1}], // 41 Viola
    [{w:"sawtooth",v:0.4,a:0.1,d:11},{w:"sine",v:5,t:0.5,d:11,s:0.2,g:1}], // 42 Cello
    [{w:"sawtooth",v:0.4,a:0.1,d:11},{w:"sine",v:5,t:0.5,d:11,s:0.2,g:1}], // 43 Contrabass
    [{w:"sine",v:0.4,a:0.1,d:11},{w:"sine",v:6,f:2.5,d:0.05,s:1.1,g:1}], // 44 Tremolo Strings
    [{w:"sine",v:0.3,d:0.1,r:0.1},{w:"square",v:4,t:3,d:1,s:0.2,g:1}], // 45 Pizzicato Strings
    [{w:"sine",v:0.3,d:0.5,r:0.5},{w:"sine",v:7,t:2,f:2,d:1,r:1,g:1}], // 46 Orchestral Harp
    [{w:"triangle",v:0.6,h:0.03,d:0.3,r:0.3,t:0.5},{w:"n0",v:8,t:1.5,d:0.08,r:0.08,g:1}], // 47 Timpani
    [{w:"sawtooth",v:0.3,a:0.03,s:0.5},{w:"sawtooth",v:0.2,t:2,f:2,d:1,s:2}], // 48 String Ensemble 1
    [{w:"sawtooth",v:0.3,f:-2,a:0.03,s:0.5},{w:"sawtooth",v:0.2,t:2,f:2,d:1,s:2}], // 49 String Ensemble 2
    [{w:"sawtooth",v:0.2,a:0.02,s:1},{w:"sawtooth",v:0.2,t:2,f:2,a:1,d:1,s:1}], // 50 SynthStrings 1
    [{w:"sawtooth",v:0.2,a:0.02,s:1},{w:"sawtooth",v:0.2,f:2,a:0.02,d:1,s:1}], // 51 SynthStrings 2
    [{w:"triangle",v:0.3,a:0.03,s:1},{w:"sine",v:3,t:5,f:1,d:1,s:1,g:1}], // 52 Choir Aahs
    [{w:"sine",v:0.4,a:0.03,s:0.9},{w:"sine",v:1,t:2,f:3,d:0.03,s:0.2,g:1}], // 53 Voice Oohs
    [{w:"triangle",v:0.6,a:0.05,s:0.5},{w:"sine",v:1,f:0.8,d:0.2,s:0.2,g:1}], // 54 Synth Voice
    [{w:"square",v:0.15,a:0.01,d:0.2,r:0.2,t:0.5,h:0.03},{w:"square",v:4,f:0.5,d:0.2,r:11,a:0.01,g:1,h:0.02},{w:"square",v:0.15,t:4,f:1,a:0.02,d:0.15,r:0.15,h:0.03},{g:3,w:"square",v:4,f:-0.5,a:0.01,h:0.02,d:0.15,r:11}], // 55 Orchestra Hit
    [{w:"square",v:0.2,a:0.01,d:1,s:0.6,r:0.04},{w:"sine",v:1,d:0.1,s:4,g:1}], // 56 Trumpet
    [{w:"square",v:0.2,a:0.02,d:1,s:0.5,r:0.08},{w:"sine",v:1,d:0.1,s:4,g:1}], // 57 Trombone
    [{w:"square",v:0.2,a:0.04,d:1,s:0.4,r:0.08},{w:"sine",v:1,d:0.1,s:4,g:1}], // 58 Tuba
    [{w:"square",v:0.15,a:0.04,s:1},{w:"sine",v:2,d:0.1,g:1}], // 59 Muted Trumpet
    [{w:"square",v:0.2,a:0.02,d:1,s:0.5,r:0.08},{w:"sine",v:1,d:0.1,s:4,g:1}], // 60 French Horn
    [{w:"square",v:0.2,a:0.02,d:1,s:0.6,r:0.08},{w:"sine",v:1,f:0.2,d:0.1,s:4,g:1}], // 61 Brass Section
    [{w:"square",v:0.2,a:0.02,d:0.5,s:0.7,r:0.08},{w:"sine",v:1,d:0.1,s:4,g:1}], // 62 SynthBrass 1
    [{w:"square",v:0.2,a:0.02,d:1,s:0.5,r:0.08},{w:"sine",v:1,d:0.1,s:4,g:1}], // 63 SynthBrass 2
    [{w:"square",v:0.2,a:0.02,d:2,s:0.6},{w:"sine",v:2,d:1,g:1}], // 64 Soprano Sax
    [{w:"square",v:0.2,a:0.02,d:2,s:0.6},{w:"sine",v:2,d:1,g:1}], // 65 Alto Sax
    [{w:"square",v:0.2,a:0.02,d:1,s:0.6},{w:"sine",v:2,d:1,g:1}], // 66 Tenor Sax
    [{w:"square",v:0.2,a:0.02,d:1,s:0.6},{w:"sine",v:2,d:1,g:1}], // 67 Baritone Sax
    [{w:"sine",v:0.4,a:0.02,d:0.7,s:0.5},{w:"square",v:5,t:2,d:0.2,s:0.5,g:1}], // 68 Oboe
    [{w:"sine",v:0.3,a:0.05,d:0.2,s:0.8},{w:"sawtooth",v:6,f:0.1,d:0.1,s:0.3,g:1}], // 69 English Horn
    [{w:"sine",v:0.3,a:0.03,d:0.2,s:0.4},{w:"square",v:7,f:0.2,d:1,s:0.1,g:1}], // 70 Bassoon
    [{w:"square",v:0.2,a:0.05,d:0.1,s:0.8},{w:"square",v:4,d:0.1,s:1.1,g:1}], // 71 Clarinet
    [{w:"sine",a:0.02,d:2},{w:"sine",v:6,t:2,d:0.04,g:1}], // 72 Piccolo
    [{w:"sine",v:0.7,a:0.03,d:0.4,s:0.4},{w:"sine",v:4,t:2,f:0.2,d:0.4,g:1}], // 73 Flute
    [{w:"sine",v:0.7,a:0.02,d:0.4,s:0.6},{w:"sine",v:3,t:2,d:0,s:1,g:1}], // 74 Recorder
    [{w:"sine",v:0.4,a:0.06,d:0.3,s:0.3},{w:"sine",v:7,t:2,d:0.2,s:0.2,g:1}], // 75 Pan Flute
    [{w:"sine",a:0.02,d:0.3,s:0.3},{w:"sawtooth",v:3,t:2,d:0.3,g:1}], // 76 Blown Bottle
    [{w:"sine",v:0.4,a:0.02,d:2,s:0.1},{w:"sawtooth",v:8,t:2,f:1,d:0.5,g:1}], // 77 Shakuhachi
    [{w:"sine",v:0.7,a:0.03,d:0.5,s:0.3},{w:"sine",v:0.003,t:0,f:4,d:0.1,s:0.002,g:1}], // 78 Whistle
    [{w:"sine",v:0.7,a:0.02,d:2},{w:"sine",v:1,t:2,f:1,d:0.02,g:1}], // 79 Ocarina
    [{w:"square",v:0.3,d:1,s:0.5},{w:"square",v:1,f:0.2,d:1,s:0.5,g:1}], // 80 Lead 1 (square)
    [{w:"sawtooth",v:0.3,d:2,s:0.5},{w:"square",v:2,f:0.1,s:0.5,g:1}], // 81 Lead 2 (sawtooth)
    [{w:"triangle",v:0.5,a:0.05,d:2,s:0.6},{w:"sine",v:4,t:2,g:1}], // 82 Lead 3 (calliope)
    [{w:"triangle",v:0.3,a:0.01,d:2,s:0.3},{w:"sine",v:22,t:2,f:1,d:0.03,s:0.2,g:1}], // 83 Lead 4 (chiff)
    [{w:"sawtooth",v:0.3,d:1,s:0.5},{w:"sine",v:11,t:11,a:0.2,d:0.05,s:0.3,g:1}], // 84 Lead 5 (charang)
    [{w:"sine",v:0.3,a:0.06,d:1,s:0.5},{w:"sine",v:7,f:1,d:1,s:0.2,g:1}], // 85 Lead 6 (voice)
    [{w:"sawtooth",v:0.3,a:0.03,d:0.7,s:0.3,r:0.2},{w:"sawtooth",v:0.3,t:0.75,d:0.7,a:0.1,s:0.3,r:0.2}], // 86 Lead 7 (fifths)
    [{w:"triangle",v:0.3,a:0.01,d:0.7,s:0.5},{w:"square",v:5,t:0.5,d:0.7,s:0.5,g:1}], // 87 Lead 8 (bass + lead)
    [{w:"triangle",v:0.3,a:0.02,d:0.3,s:0.3,r:0.3},{w:"square",v:3,t:4,f:1,a:0.02,d:0.1,s:1,g:1},{w:"triangle",v:0.08,t:0.5,a:0.1,h:0,d:0.1,s:0.5,r:0.1,b:0,c:0}], // 88 Pad 1 (new age)
    [{w:"sine",v:0.3,a:0.05,d:1,s:0.7,r:0.3},{w:"sine",v:2,f:1,d:0.3,s:1,g:1}], // 89 Pad 2 (warm)
    [{w:"square",v:0.3,a:0.03,d:0.5,s:0.3,r:0.1},{w:"square",v:4,f:1,a:0.03,d:0.1,g:1}], // 90 Pad 3 (polysynth)
    [{w:"triangle",v:0.3,a:0.08,d:1,s:0.3,r:0.1},{w:"square",v:2,f:1,d:0.3,s:0.3,g:1,t:4,a:0.08}], // 91 Pad 4 (choir)
    [{w:"sine",v:0.3,a:0.05,d:1,s:0.3,r:0.1},{w:"sine",v:0.1,t:2.001,f:1,d:1,s:50,g:1}], // 92 Pad 5 (bowed)
    [{w:"triangle",v:0.3,a:0.03,d:0.7,s:0.3,r:0.2},{w:"sine",v:12,t:7,f:1,d:0.5,s:1.7,g:1}], // 93 Pad 6 (metallic)
    [{w:"sine",v:0.3,a:0.05,d:1,s:0.3,r:0.1},{w:"sawtooth",v:22,t:6,d:0.06,s:0.3,g:1}], // 94 Pad 7 (halo)
    [{w:"triangle",v:0.3,a:0.05,d:11,r:0.3},{w:"triangle",v:1,d:1,s:8,g:1}], // 95 Pad 8 (sweep)
    [{w:"sawtooth",v:0.3,d:4,s:0.8,r:0.1},{w:"square",v:1,t:2,f:8,a:1,d:1,s:1,r:0.1,g:1}], // 96 FX 1 (rain)
    [{w:"triangle",v:0.3,d:1,s:0.5,t:0.8,a:0.2,p:1.25,q:0.2},{w:"sawtooth",v:0.2,a:0.2,d:0.3,s:1,t:1.2,p:1.25,q:0.2}], // 97 FX 2 (soundtrack)
    [{w:"sine",v:0.3,d:1,s:0.3},{w:"square",v:22,t:11,d:0.5,s:0.1,g:1}], // 98 FX 3 (crystal)
    [{w:"sawtooth",v:0.3,a:0.04,d:1,s:0.8,r:0.1},{w:"square",v:1,t:0.5,d:1,s:2,g:1}], // 99 FX 4 (atmosphere)
    [{w:"triangle",v:0.3,d:1,s:0.3},{w:"sine",v:22,t:6,d:0.6,s:0.05,g:1}], // 100 FX 5 (brightness)
    [{w:"sine",v:0.6,a:0.1,d:0.05,s:0.4},{w:"sine",v:5,t:5,f:1,d:0.05,s:0.3,g:1}], // 101 FX 6 (goblins)
    [{w:"sine",a:0.1,d:0.05,s:0.4,v:0.8},{w:"sine",v:5,t:5,f:1,d:0.05,s:0.3,g:1}], // 102 FX 7 (echoes)
    [{w:"square",v:0.3,a:0.1,d:0.1,s:0.4},{w:"square",v:1,f:1,d:0.3,s:0.1,g:1}], // 103 FX 8 (sci-fi)
    [{w:"sawtooth",v:0.3,d:0.5,r:0.5},{w:"sawtooth",v:11,t:5,d:0.05,g:1}], // 104 Sitar
    [{w:"square",v:0.3,d:0.2,r:0.2},{w:"square",v:7,t:3,d:0.05,g:1}], // 105 Banjo
    [{w:"triangle",d:0.2,r:0.2},{w:"square",v:9,t:3,d:0.1,r:0.1,g:1}], // 106 Shamisen
    [{w:"triangle",d:0.3,r:0.3},{w:"square",v:6,t:3,d:1,r:1,g:1}], // 107 Koto
    [{w:"triangle",v:0.4,d:0.2,r:0.2},{w:"square",v:22,t:12,d:0.1,r:0.1,g:1}], // 108 Kalimba
    [{w:"sine",v:0.25,a:0.02,d:0.05,s:0.8},{w:"square",v:1,t:2,d:0.03,s:11,g:1}], // 109 Bag pipe
    [{w:"sine",v:0.3,a:0.05,d:11},{w:"square",v:7,t:3,f:1,s:0.7,g:1}], // 110 Fiddle
    [{w:"square",v:0.3,a:0.05,d:0.1,s:0.8},{w:"square",v:4,d:0.1,s:1.1,g:1}], // 111 Shanai
    [{w:"sine",v:0.4,d:0.3,r:0.3},{w:"sine",v:7,t:9,d:0.1,r:0.1,g:1}], // 112 Tinkle Bell
    [{w:"sine",v:0.7,d:0.1,r:0.1},{w:"sine",v:22,t:7,d:0.05,g:1}], // 113 Agogo
    [{w:"sine",v:0.6,d:0.15,r:0.15},{w:"square",v:11,t:3.2,d:0.1,r:0.1,g:1}], // 114 Steel Drums
    [{w:"sine",v:0.8,d:0.07,r:0.07},{w:"square",v:11,t:7,r:0.01,g:1}], // 115 Woodblock
    [{w:"triangle",v:0.7,t:0.5,d:0.2,r:0.2,p:0.95},{w:"n0",v:9,g:1,d:0.2,r:0.2}], // 116 Taiko Drum
    [{w:"sine",v:0.7,d:0.1,r:0.1,p:0.9},{w:"square",v:14,t:2,d:0.005,r:0.005,g:1}], // 117 Melodic Tom
    [{w:"square",d:0.15,r:0.15,p:0.5},{w:"square",v:4,t:5,d:0.001,r:0.001,g:1}], // 118 Synth Drum
    [{w:"n1",v:0.3,a:1,s:1,d:0.15,r:0,t:0.5}], // 119 Reverse Cymbal
    [{w:"sine",t:12.5,d:0,r:0,p:0.5,v:0.3,h:0.2,q:0.5},{g:1,w:"sine",v:1,t:2,d:0,r:0,s:1},{g:1,w:"n0",v:0.2,t:2,a:0.6,h:0,d:0.1,r:0.1,b:0,c:0}], // 120 Guitar Fret Noise
    [{w:"n0",v:0.2,a:0.05,h:0.02,d:0.02,r:0.02}], // 121 Breath Noise
    [{w:"n0",v:0.4,a:1,d:1,t:0.25}], // 122 Seashore
    [{w:"sine",v:0.3,a:0.1,d:1,s:0.5},{w:"sine",v:4,t:0,f:1.5,d:1,s:1,r:0.1,g:1},{g:1,w:"sine",v:4,t:0,f:2,a:0.6,h:0,d:0.1,s:1,r:0.1,b:0,c:0}], // 123 Bird Tweet
    [{w:"square",v:0.3,t:0.25,d:11,s:1},{w:"square",v:12,t:0,f:8,d:1,s:1,r:11,g:1}], // 124 Telephone Ring
    [{w:"n0",v:0.4,t:0.5,a:1,d:11,s:1,r:0.5},{w:"square",v:1,t:0,f:14,d:1,s:1,r:11,g:1}], // 125 Helicopter
    [{w:"sine",t:0,f:1221,a:0.2,d:1,r:0.25,s:1},{g:1,w:"n0",v:3,t:0.5,d:1,s:1,r:1}], // 126 Applause
    [{w:"sine",d:0.4,r:0.4,p:0.1,t:2.5,v:1},{w:"n0",v:12,t:2,d:1,r:1,g:1}], // 127 Gunshot
  ],
  drums: [
    [{w:"triangle",t:0,f:70,v:1,d:0.05,h:0.03,p:0.9,q:0.1},{w:"n0",g:1,t:6,v:17,r:0.01,h:0,p:0}], // 35
    [{w:"triangle",t:0,f:88,v:1,d:0.05,h:0.03,p:0.5,q:0.1},{w:"n0",g:1,t:5,v:42,r:0.01,h:0,p:0}], // 36
    [{w:"n0",f:222,p:0,t:0,r:0.01,h:0}], // 37
    [{w:"triangle",v:0.3,f:180,d:0.05,t:0,h:0.03,p:0.9,q:0.1},{w:"n0",v:0.6,t:0,f:70,h:0.02,r:0.01,p:0},{g:1,w:"square",v:2,t:0,f:360,r:0.01,b:0,c:0}], // 38
    [{w:"square",f:1150,v:0.34,t:0,r:0.03,h:0.025,d:0.03},{g:1,w:"n0",t:0,f:13,h:0.025,d:0.1,s:1,r:0.1,v:1}], // 39
    [{w:"triangle",f:200,v:1,d:0.06,t:0,r:0.06},{w:"n0",g:1,t:0,f:400,v:12,r:0.02,d:0.02}], // 40
    [{w:"triangle",f:100,v:0.9,d:0.12,h:0.02,p:0.5,t:0,r:0.12},{g:1,w:"n0",v:5,t:0.4,h:0.015,d:0.005,r:0.005}], // 41
    [{w:"n1",f:390,v:0.25,r:0.01,t:0}], // 42
    [{w:"triangle",f:120,v:0.9,d:0.12,h:0.02,p:0.5,t:0,r:0.12},{g:1,w:"n0",v:5,t:0.5,h:0.015,d:0.005,r:0.005}], // 43
    [{w:"n1",v:0.25,f:390,r:0.03,t:0,h:0.005,d:0.03}], // 44
    [{w:"triangle",f:140,v:0.9,d:0.12,h:0.02,p:0.5,t:0,r:0.12},{g:1,w:"n0",v:5,t:0.3,h:0.015,d:0.005,r:0.005}], // 45
    [{w:"n1",v:0.25,f:390,t:0,d:0.2,r:0.2},{w:"n0",v:0.3,t:0,c:0,f:440,h:0.005,d:0.05}], // 46
    [{w:"triangle",f:155,v:0.9,d:0.12,h:0.02,p:0.5,t:0,r:0.12},{g:1,w:"n0",v:5,t:0.3,h:0.015,d:0.005,r:0.005}], // 47
    [{w:"triangle",f:180,v:0.9,d:0.12,h:0.02,p:0.5,t:0,r:0.12},{g:1,w:"n0",v:5,t:0.3,h:0.015,d:0.005,r:0.005}], // 48
    [{w:"n1",v:0.3,f:1200,d:0.2,r:0.2,h:0.05,t:0},{w:"n1",t:0,v:1,d:0.1,r:0.1,p:1.2,f:440}], // 49
    [{w:"triangle",f:220,v:0.9,d:0.12,h:0.02,p:0.5,t:0,r:0.12},{g:1,w:"n0",v:5,t:0.3,h:0.015,d:0.005,r:0.005}], // 50
    [{w:"n1",f:500,v:0.15,d:0.4,r:0.4,h:0,t:0},{w:"n0",v:0.1,t:0,r:0.01,f:440}], // 51
    [{w:"n1",v:0.3,f:800,d:0.2,r:0.2,h:0.05,t:0},{w:"square",t:0,v:1,d:0.1,r:0.1,p:0.1,f:220,g:1}], // 52
    [{w:"sine",f:1651,v:0.15,d:0.2,r:0.2,h:0,t:0},{w:"sawtooth",g:1,t:1.21,v:7.2,d:0.1,r:11,h:1},{g:1,w:"n0",v:3.1,t:0.152,d:0.002,r:0.002}], // 53
    [{w:"n0",f:200,v:0.2,d:0.05,p:0.9,t:0}], // 54
    [{w:"n1",v:0.3,f:1200,d:0.2,r:0.2,h:0.05,t:0},{w:"n1",t:0,v:1,d:0.1,r:0.1,p:1.2,f:440}], // 55
    [{w:"sine",f:800,v:0.4,d:0.06,t:0}], // 56
    [{w:"n1",v:0.3,f:555,d:0.25,r:0.25,h:0.05,t:0},{w:"n1",t:0,v:1,d:0.1,r:0.1,f:440,a:0.005,h:0.02}], // 57
    [{w:"sawtooth",f:776,v:0.2,d:0.3,t:0,r:0.3},{g:1,w:"n0",v:2,t:0,f:776,a:0.005,h:0.02,d:0.1,s:1,r:0.1,c:0},{g:11,w:"sine",v:0.1,t:0,f:22,d:0.3,r:0.3,b:0,c:0}], // 58
    [{w:"n1",f:440,v:0.15,d:0.4,r:0.4,h:0,t:0},{w:"n0",v:0.4,t:0,r:0.01,f:440}], // 59
    [{w:"sine",f:200,d:0.06,t:0}], // 60
    [{w:"sine",f:150,d:0.06,t:0}], // 61
    [{w:"sine",f:300,t:0}], // 62
    [{w:"sine",f:300,d:0.06,t:0}], // 63
    [{w:"sine",f:250,d:0.06,t:0}], // 64
    [{w:"square",f:300,v:0.3,d:0.06,p:0.8,t:0}], // 65
    [{w:"square",f:260,v:0.3,d:0.06,p:0.8,t:0}], // 66
    [{w:"sine",f:850,v:0.5,d:0.07,t:0}], // 67
    [{w:"sine",f:790,v:0.5,d:0.07,t:0}], // 68
    [{w:"n0",f:440,v:0.3,a:0.05,t:0}], // 69
    [{w:"n0",f:440,v:0.3,a:0.05,t:0}], // 70
    [{w:"triangle",f:1800,v:0.4,p:0.9,t:0,h:0.03}], // 71
    [{w:"triangle",f:1800,v:0.3,p:0.9,t:0,h:0.13}], // 72
    [{w:"n0",f:330,v:0.3,a:0.02,t:0,r:0.01}], // 73
    [{w:"n0",f:330,v:0.3,a:0.02,t:0,h:0.04,r:0.01}], // 74
    [{w:"n0",f:440,v:0.3,t:0}], // 75
    [{w:"sine",f:800,t:0}], // 76
    [{w:"sine",f:700,t:0}], // 77
    [{w:"n0",f:330,v:0.3,t:0}], // 78
    [{w:"n0",f:330,v:0.3,t:0,h:0.1,r:0.01,p:0.7}], // 79
    [{w:"sine",f:1720,v:0.3,d:0.02,t:0,r:0.02},{w:"square",g:1,t:0,f:2876,v:6,d:0.2,s:1,r:0.2}], // 80
    [{w:"sine",f:1720,v:0.3,d:0.25,t:0,r:0.25},{w:"square",g:1,t:0,f:2876,v:6,d:0.2,s:1,r:0.2}], // 81
  ]
};
