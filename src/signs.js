import * as THREE from 'three';
import { font } from './textures.js';
import { Rng } from './util.js';

// Everything with lettering is painted into one atlas so it renders in a single draw call.

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, x, y, maxW, px, weight = 'bold', family) {
  let size = px;
  ctx.font = font(size, weight, family);
  while (ctx.measureText(text).width > maxW && size > 6) {
    size -= 1;
    ctx.font = font(size, weight, family);
  }
  ctx.fillText(text, x, y);
}

const POSTERS = [
  { bg: '#d8402c', fg: '#fff', a: 'KINO', b: 'Filmtheater Sojus', c: '„Die Legende von Paul und Paula“' },
  { bg: '#f1e6c8', fg: '#1d3b7a', a: 'Sportfest', b: 'Stadion Marzahn', c: 'Sonnabend 10 Uhr' },
  { bg: '#1d4f8a', fg: '#ffe680', a: 'KONZERT', b: 'Puhdys', c: 'Werner-Seelenbinder-Halle' },
  { bg: '#3e7a3c', fg: '#fff', a: 'SERO', b: 'Altstoffe sammeln', c: 'Flaschen · Gläser · Papier' },
  { bg: '#f3d23a', fg: '#222', a: 'Volkspolizei', b: 'Achtung Kinder!', c: 'Fahr vorsichtig' },
  { bg: '#e8e2d2', fg: '#a31f1a', a: 'Theater', b: 'Volksbühne', c: 'Spielplan Oktober' },
];

export class Signs {
  constructor(atlas) {
    this.atlas = atlas;
    const A = atlas;
    A.add('telefon', 256, 48, (c, w, h) => {
      c.fillStyle = '#f2e2a0'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#1b1b1b'; c.textAlign = 'center'; c.textBaseline = 'middle';
      fitText(c, 'FERNSPRECHER', w / 2, h / 2 + 1, w - 16, 30);
    });
    A.add('hstop', 160, 160, (c, w) => {
      c.fillStyle = '#e8c21e'; c.beginPath(); c.arc(w / 2, w / 2, w / 2 - 3, 0, 6.28); c.fill();
      c.strokeStyle = '#2a6a32'; c.lineWidth = 6; c.stroke();
      c.fillStyle = '#2a6a32'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = font(108); c.fillText('H', w / 2, w / 2 + 6);
    });
    A.add('fahrplan', 96, 128, (c, w, h) => {
      c.fillStyle = '#f4f1e6'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#333'; c.lineWidth = 3; c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = '#222'; c.font = font(14); c.fillText('17  18', 10, 22);
      for (let i = 0; i < 9; i++) c.fillRect(10, 34 + i * 9, 30 + ((i * 37) % 40), 3);
    });
    A.add('kaufhalle', 1024, 150, (c, w, h) => {
      c.fillStyle = '#c4251c'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = font(128, '900', '"DejaVu Sans", Arial, sans-serif');
      c.save(); c.translate(w / 2, h / 2 + 6); c.scale(1.05, 1); c.fillText('KAUFHALLE', 0, 0); c.restore();
    });
    A.add('konsum', 300, 120, (c, w, h) => {
      c.fillStyle = '#f4f2ea'; roundRect(c, 4, 4, w - 8, h - 8, 14); c.fill();
      c.strokeStyle = '#1c5b9c'; c.lineWidth = 6; c.stroke();
      c.fillStyle = '#1c5b9c'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.font = font(64, '900'); c.fillText('HO', w / 2, h / 2 + 4);
    });
    A.add('shopsign', 512, 90, (c, w, h) => {
      c.fillStyle = '#f2efe4'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#2a2a2a'; c.textAlign = 'center'; c.textBaseline = 'middle';
      fitText(c, 'Öffnungszeiten  Mo–Fr 8–19  Sa 8–12', w / 2, h / 2, w - 20, 30, 'bold');
    });
    A.add('banner', 1024, 120, (c, w, h) => {
      c.fillStyle = '#b3201a'; c.fillRect(0, 0, w, h);
      c.fillStyle = 'rgba(0,0,0,0.12)';
      for (let x = 0; x < w; x += 46) c.fillRect(x, 0, 10, h);
      c.fillStyle = '#f6e9c8'; c.textAlign = 'center'; c.textBaseline = 'middle';
      fitText(c, '35 JAHRE DDR  ·  1949 – 1984', w / 2, h / 2 + 3, w - 60, 70, 'bold');
    });
    A.add('litfass', 1024, 512, (c, w, h) => {
      c.fillStyle = '#e7e0cc'; c.fillRect(0, 0, w, h);
      const rng = new Rng(9);
      const pw = w / 6;
      POSTERS.forEach((p, i) => {
        const x = i * pw + 6, y = 14 + rng.next() * 20, ph = h - 40 - rng.next() * 30;
        c.fillStyle = p.bg; c.fillRect(x, y, pw - 12, ph);
        c.fillStyle = p.fg; c.textAlign = 'center'; c.textBaseline = 'middle';
        fitText(c, p.a, x + pw / 2 - 6, y + ph * 0.25, pw - 30, 46, 'bold');
        fitText(c, p.b, x + pw / 2 - 6, y + ph * 0.55, pw - 30, 22, 'bold');
        fitText(c, p.c, x + pw / 2 - 6, y + ph * 0.72, pw - 30, 18, 'normal');
        c.fillStyle = 'rgba(255,255,255,0.12)'; c.fillRect(x, y + ph * 0.4, pw - 12, 3);
      });
    });
  }

  /**
   * The world is rebuilt as you move (world.js); each build is a generation. Street name and
   * house number plates are made on demand, and when the atlas is full, a plate that neither
   * the area on show nor the one being built uses is painted over for the new one.
   */
  beginArea() { this.generation = (this.generation ?? 0) + 1; return this.generation; }
  /** A plate is in use again (by a building kept from the previous build). */
  touch(name) { if (this.used?.has(name)) this.used.set(name, this.generation ?? 0); }

  onDemand(name, w, h, draw) {
    this.used ??= new Map();
    const gen = this.generation ?? 0;
    if (!this.atlas.items.has(name) && !this.atlas.hasRoom(w, h)) {
      // free the plates longest unused (by neither the area on show nor the one being built)
      const old = [...this.used].filter(([n, g]) => g <= gen - 2 && this.atlas.items.has(n)).sort((a, b) => a[1] - b[1]);
      for (const [n] of old) {
        this.atlas.free(n);
        this.used.delete(n);
        if (this.atlas.hasRoom(w, h)) break;
      }
    }
    this.used.set(name, gen);
    return this.atlas.add(name, w, h, draw);
  }

  /** Street name plate (white, black letters and border), created on demand. */
  street(s) {
    return this.onDemand('street:' + s, 384, 72, (c, w, h) => {
      c.fillStyle = '#f5f3ea'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#111'; c.lineWidth = 5; c.strokeRect(4, 4, w - 8, h - 8);
      c.fillStyle = '#111'; c.textAlign = 'center'; c.textBaseline = 'middle';
      fitText(c, s, w / 2, h / 2 + 2, w - 28, 40, 'bold');
    });
  }

  /**
   * Tram destination sign: line number and destination. 1984: the BVB roller blind, cream
   * letters on black; today: the BVG's amber LED matrix.
   */
  tramDest(era, ref, dest) {
    return this.atlas.add(`tram:${era}:${ref}:${dest}`, 512, 88, (c, w, h) => {
      c.fillStyle = era === 'today' ? '#0b0a09' : '#151515';
      c.fillRect(0, 0, w, h);
      c.fillStyle = era === 'today' ? '#ffa31a' : '#f2e6b8';
      c.textBaseline = 'middle';
      fitText(c, ref, 16, h / 2 + 3, 104, 64, 'bold');
      fitText(c, dest, 130, h / 2 + 3, w - 142, dest.length > 22 ? 40 : 50, 'bold');
      if (era === 'today') {
        // the LED matrix: dark gaps between the dots
        c.fillStyle = 'rgba(11, 10, 9, 0.6)';
        for (let x = 0; x < w; x += 4) c.fillRect(x, 0, 1.4, h);
        for (let y = 0; y < h; y += 4) c.fillRect(0, y, w, 1.4);
      }
    });
  }

  /** The timetable plate at a tram stop: the lines that call there, repainted per network. */
  stopPlate(station, refs = []) {
    const name = 'plate:' + station;
    const draw = (c, w, h) => {
      c.fillStyle = '#f4f1e6'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#333'; c.lineWidth = 3; c.strokeRect(2, 2, w - 4, h - 4);
      c.fillStyle = '#222'; c.textBaseline = 'alphabetic';
      fitText(c, refs.join('  '), 10, 24, w - 20, 16, 'bold');
      for (let i = 0; i < 9; i++) c.fillRect(10, 34 + i * 9, 30 + ((i * 37) % 40), 3);
    };
    if (this.atlas.items.has(name)) this.atlas.repaint(name, draw);
    return this.atlas.add(name, 96, 128, draw);
  }

  /** House number plates are created on demand. */
  get(name) {
    if (name.startsWith('street:')) return this.street(name.slice(7));
    if (name.startsWith('nr')) {
      const n = name.slice(2);
      return this.onDemand(name, 96, 72, (c, w, h) => {
        c.fillStyle = '#1f3f7a'; roundRect(c, 3, 3, w - 6, h - 6, 8); c.fill();
        c.strokeStyle = '#f4f1e8'; c.lineWidth = 4; roundRect(c, 9, 9, w - 18, h - 18, 5); c.stroke();
        c.fillStyle = '#f4f1e8'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = font(n.length > 3 ? 26 : n.length > 2 ? 34 : 44); c.fillText(n, w / 2, h / 2 + 3);
      });
    }
    const r = this.atlas.items.get(name);
    if (!r) throw new Error('unknown sign ' + name);
    return r;
  }
}

/** Ampelmännchen lens faces for the pedestrian lights (separate small textures, emissive). */
export function pedestrianLensTextures() {
  const make = (walking) => {
    const S = 128;
    const c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, S, S);
    g.fillStyle = '#fff';
    g.save();
    g.translate(S / 2, S / 2 + 4);
    // hat and head
    g.beginPath(); g.arc(0, -36, 9, 0, 6.28); g.fill();
    g.fillRect(-14, -48, 28, 5);
    g.beginPath(); g.ellipse(0, -48, 9, 7, 0, Math.PI, 0); g.fill();
    // nose
    g.beginPath(); g.arc(8, -36, 3, 0, 6.28); g.fill();
    // body
    g.beginPath(); g.ellipse(0, -10, 10, 18, 0, 0, 6.28); g.fill();
    g.lineCap = 'round'; g.strokeStyle = '#fff'; g.lineWidth = 8;
    if (walking) {
      g.beginPath(); g.moveTo(0, -18); g.lineTo(20, -2); g.moveTo(0, -18); g.lineTo(-16, -6); g.stroke();
      g.beginPath(); g.moveTo(0, 4); g.lineTo(18, 38); g.moveTo(0, 4); g.lineTo(-16, 38); g.stroke();
    } else {
      g.beginPath(); g.moveTo(-6, -18); g.lineTo(-30, -26); g.moveTo(6, -18); g.lineTo(30, -26); g.stroke();
      g.beginPath(); g.moveTo(-5, 6); g.lineTo(-7, 40); g.moveTo(5, 6); g.lineTo(7, 40); g.stroke();
    }
    g.restore();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { stand: make(false), walk: make(true) };
}
