import * as THREE from 'three';

// Every sound is synthesised: wind, distant city hum, sparrows, two-stroke Trabant engines,
// the tram's rumble and bell, carpet beating from the courtyard and footsteps on concrete.

function noiseBuffer(ctx, seconds, brown = false) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return buf;
}

const _p = new THREE.Vector3(), _f = new THREE.Vector3(), _u = new THREE.Vector3();

/** Engine sound of a car type: lowpass in Hz, depth of the beat, loudness. */
const VOICES = { trabant: [1400, 0.5, 1], wartburg: [1000, 0.5, 1], lada: [700, 0.5, 1], modern: [360, 0.2, 0.7] };

export class Ambience {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.day = 1;
  }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const ctx = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    this.white = noiseBuffer(ctx, 4);
    this.brown = noiseBuffer(ctx, 6, true);

    // wind
    const wind = this.loop(this.white);
    const wf = ctx.createBiquadFilter();
    wf.type = 'bandpass'; wf.frequency.value = 380; wf.Q.value = 0.4;
    this.windFilter = wf;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.05;
    wind.connect(wf).connect(this.windGain).connect(this.master);
    // leaves rustle
    const leaves = this.loop(this.white);
    const lf = ctx.createBiquadFilter();
    lf.type = 'highpass'; lf.frequency.value = 3200;
    this.leafGain = ctx.createGain();
    this.leafGain.gain.value = 0.008;
    leaves.connect(lf).connect(this.leafGain).connect(this.master);
    // the city: a low rumble that never stops
    const hum = this.loop(this.brown);
    const hf = ctx.createBiquadFilter();
    hf.type = 'lowpass'; hf.frequency.value = 220;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0.18;
    hum.connect(hf).connect(this.humGain).connect(this.master);

    this.engines = [];
    this.nextBird = 1;
    this.nextBeat = 12;
    this.beatQueue = [];
    this.t = 0;
  }

  loop(buf) {
    const s = this.ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start();
    return s;
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.1);
    return this.muted;
  }

  panner(pos, ref = 6, roll = 1.4) {
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = roll;
    p.maxDistance = 400;
    this.setPos(p, pos);
    p.connect(this.master);
    return p;
  }

  setPos(p, v) {
    const t = this.ctx.currentTime;
    p.positionX.setTargetAtTime(v.x, t, 0.05);
    p.positionY.setTargetAtTime(v.y, t, 0.05);
    p.positionZ.setTargetAtTime(v.z, t, 0.05);
  }

  /**
   * Engine sounds for the moving cars: a few voices that always follow the nearest cars (there
   * are over a hundred across the map, most of them far away).
   */
  attachEngines(cars, voices = 12) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    this.allCars = cars;
    for (const car of cars.slice(0, voices)) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.5;
      const am = ctx.createGain();
      am.gain.value = 0.5;
      lfo.connect(lfoGain).connect(am.gain);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.Q.value = 3;
      const g = ctx.createGain();
      g.gain.value = 0.0;
      const pan = this.panner(new THREE.Vector3(car.x, 0.5, car.z), 4, 1.6);
      osc.connect(am).connect(f).connect(g).connect(pan);
      osc.start();
      lfo.start();
      this.engines.push({ car, osc, lfo, lfoGain, g, pan, f });
    }
  }

  tramBell(pos) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const pan = this.panner(pos, 10, 1);
    for (const delay of [0, 0.35]) {
      for (const [freq, amp] of [[1870, 0.35], [2810, 0.18], [4630, 0.07]]) {
        const o = ctx.createOscillator();
        o.frequency.value = freq;
        const g = ctx.createGain();
        const t0 = ctx.currentTime + delay;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(amp, t0 + 0.005);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + 1.2);
        o.connect(g).connect(pan);
        o.start(t0);
        o.stop(t0 + 1.3);
      }
    }
  }

  setTram(tram) {
    if (!this.ctx || this.tramVoice) return;
    const ctx = this.ctx;
    const src = this.loop(this.brown);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 260;
    const g = ctx.createGain();
    g.gain.value = 0;
    const whine = ctx.createOscillator();
    whine.type = 'triangle';
    const wg = ctx.createGain();
    wg.gain.value = 0;
    const pan = this.panner(tram.position, 8, 1.2);
    src.connect(f).connect(g).connect(pan);
    whine.connect(wg).connect(pan);
    whine.start();
    this.tramVoice = { tram, g, whine, wg, pan, clack: 0 };
  }

  thump(pos, gain = 0.5, freq = 900) {
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = freq;
    const g = ctx.createGain();
    const t0 = ctx.currentTime;
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
    const pan = this.panner(pos, 5, 1.2);
    s.connect(f).connect(g).connect(pan);
    s.start(t0, Math.random() * 3, 0.2);
  }

  chirp(pos) {
    const ctx = this.ctx;
    const pan = this.panner(pos, 6, 1);
    const n = 2 + Math.floor(Math.random() * 5);
    let t = ctx.currentTime;
    const base = 3200 + Math.random() * 1800;
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.setValueAtTime(base * (1 + Math.random() * 0.3), t);
      o.frequency.exponentialRampToValueAtTime(base * (0.7 + Math.random() * 0.2), t + 0.06);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.06, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      o.connect(g).connect(pan);
      o.start(t);
      o.stop(t + 0.1);
      t += 0.09 + Math.random() * 0.12;
    }
  }

  step() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const s = ctx.createBufferSource();
    s.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = 500 + Math.random() * 300; f.Q.value = 1.2;
    const g = ctx.createGain();
    const t0 = ctx.currentTime;
    g.gain.setValueAtTime(0.09, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.09);
    s.connect(f).connect(g).connect(this.master);
    s.start(t0, Math.random() * 3, 0.12);
  }

  /**
   * listener: camera (world matrix); day: 0..1 daylight for birds and beating;
   * carpetPos: where the carpet rack stands.
   */
  update(dt, listener, { day, wind = 1, leaves = 1, carpetPos }) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    this.t += dt;
    listener.matrixWorld.decompose(_p, new THREE.Quaternion(), new THREE.Vector3());
    _f.set(0, 0, -1).transformDirection(listener.matrixWorld);
    _u.set(0, 1, 0).transformDirection(listener.matrixWorld);
    const L = ctx.listener, t = ctx.currentTime;
    if (L.positionX) {
      L.positionX.setTargetAtTime(_p.x, t, 0.02); L.positionY.setTargetAtTime(_p.y, t, 0.02); L.positionZ.setTargetAtTime(_p.z, t, 0.02);
      L.forwardX.setTargetAtTime(_f.x, t, 0.02); L.forwardY.setTargetAtTime(_f.y, t, 0.02); L.forwardZ.setTargetAtTime(_f.z, t, 0.02);
      L.upX.setTargetAtTime(_u.x, t, 0.02); L.upY.setTargetAtTime(_u.y, t, 0.02); L.upZ.setTargetAtTime(_u.z, t, 0.02);
    } else {
      L.setPosition(_p.x, _p.y, _p.z);
      L.setOrientation(_f.x, _f.y, _f.z, _u.x, _u.y, _u.z);
    }
    // wind gusts, louder high up and in the open
    const gust = 0.04 + 0.03 * (Math.sin(this.t * 0.31) * 0.5 + 0.5) * (Math.sin(this.t * 0.07 + 1) * 0.5 + 0.5);
    this.windGain.gain.setTargetAtTime(gust * wind, t, 0.5);
    this.windFilter.frequency.setTargetAtTime(380 + (wind - 1) * 260, t, 0.4); // air rushing past when flying
    this.leafGain.gain.setTargetAtTime(gust * 0.22 * leaves, t, 0.5);
    this.humGain.gain.setTargetAtTime(0.12 + 0.08 * day, t, 1);

    // hand the engine voices to the nearest cars (a voice that changes car fades out first)
    if (this.allCars && this.engines.length) {
      this.nextAssign = (this.nextAssign ?? 0) - dt;
      if (this.nextAssign <= 0) {
        this.nextAssign = 0.5;
        const lp = listener.getWorldPosition(_p);
        const near = this.allCars.map((c) => [c, (c.x - lp.x) ** 2 + (c.z - lp.z) ** 2]).sort((a, b) => a[1] - b[1]).slice(0, this.engines.length).map(([c]) => c);
        const free = this.engines.filter((e) => !near.includes(e.car));
        for (const car of near) if (!this.engines.some((e) => e.car === car)) { const e = free.pop(); if (e) { e.car = car; e.g.gain.setValueAtTime(0, t); } }
      }
    }
    for (const e of this.engines) {
      const v = e.car.v ?? 0;
      const rpm = 40 + v * 4.5;
      e.osc.frequency.setTargetAtTime(rpm, t, 0.1);
      e.lfo.frequency.setTargetAtTime(rpm * 0.5, t, 0.1);
      // the Trabant and the Wartburg are two-strokes; today's cars purr
      const [tone, beat, loud] = VOICES[e.car.type] ?? VOICES.modern;
      e.f.frequency.setTargetAtTime(tone, t, 0.2);
      e.lfoGain.gain.setTargetAtTime(beat, t, 0.2);
      e.g.gain.setTargetAtTime((0.05 + Math.min(1, v / 10) * 0.12) * loud, t, 0.2);
      this.setPos(e.pan, _p.set(e.car.x, 0.5, e.car.z));
    }
    if (this.tramVoice) {
      const tv = this.tramVoice;
      const v = tv.tram.v;
      tv.g.gain.setTargetAtTime(Math.min(1, v / 8) * 0.7, t, 0.3);
      tv.whine.frequency.setTargetAtTime(180 + v * 38, t, 0.2);
      tv.wg.gain.setTargetAtTime(v > 0.5 ? 0.025 : 0, t, 0.3);
      this.setPos(tv.pan, tv.tram.position);
      tv.clack += v * dt;
      if (tv.clack > 15) {
        tv.clack = 0;
        const p = tv.tram.position;
        this.thump(new THREE.Vector3(p.x - 4, 0.3, p.z), 0.6, 500);
        setTimeout(() => this.thump(new THREE.Vector3(p.x + 4, 0.3, p.z), 0.6, 500), 140);
      }
    }
    // sparrows in the bushes during the day
    this.nextBird -= dt;
    if (this.nextBird < 0) {
      this.nextBird = 1.5 + Math.random() * 5;
      if (Math.random() < day) {
        const a = Math.random() * Math.PI * 2, r = 6 + Math.random() * 25;
        this.chirp(new THREE.Vector3(_p.x + Math.cos(a) * r, 2 + Math.random() * 6, _p.z + Math.sin(a) * r));
      }
    }
    // somebody beating a carpet in the courtyard
    if (carpetPos) {
      this.nextBeat -= dt;
      if (this.nextBeat < 0 && day > 0.5) {
        this.nextBeat = 35 + Math.random() * 40;
        const n = 6 + Math.floor(Math.random() * 8);
        for (let i = 0; i < n; i++) this.beatQueue.push(this.t + i * (0.55 + Math.random() * 0.15));
      }
      while (this.beatQueue.length && this.beatQueue[0] < this.t) {
        this.beatQueue.shift();
        this.thump(carpetPos, 0.9, 700);
      }
    }
  }
}
