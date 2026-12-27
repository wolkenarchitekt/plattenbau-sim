import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { createTextures } from './textures.js';
import { createMaterials } from './materials.js';
import { createEnvUniforms, Atmosphere, PRESETS } from './sky.js';
import { buildWorld } from './world.js';
import { Player } from './player.js';
import { Ambience } from './audio.js';
import { yieldFrame } from './util.js';

const params = new URLSearchParams(location.search);

async function setupEmulator() {
  // Dev-only: emulate a Quest 2 in a desktop browser (Meta's IWER).
  const { XRDevice, metaQuest2 } = await import('iwer');
  const device = new XRDevice(metaQuest2);
  device.installRuntime({ forceInstall: true });
  if (params.get('emulate') !== 'headless') {
    const { DevUI } = await import('@iwer/devui');
    new DevUI(device);
  }
  window.__xrDevice = device;
}

async function boot() {
  if (import.meta.env.DEV && params.has('emulate')) await setupEmulator();
  const status = document.getElementById('status');
  const setStatus = (t) => { if (status) status.textContent = t; };
  const toast = document.getElementById('toast');
  let toastTimer = 0;
  const showToast = (a, b) => {
    toast.innerHTML = `<b>${a}</b><span>${b}</span>`;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  };

  const isQuest = /OculusBrowser|Quest|Pico/i.test(navigator.userAgent);
  // phones and tablets: touch help, stick and look pad, and a sound button (index.html)
  const touch = matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0 && !isQuest;
  document.body.classList.toggle('touch', touch);
  const low = params.get('quality') === 'low' || (isQuest && params.get('quality') !== 'high');
  const quality = { low, shadowSize: low ? 2048 : 4096, shadowExtent: low ? 70 : 95, tufts: low ? 2600 : 5200, aniso: low ? 4 : 8 };

  // ---------------------------------------------------------------- renderer
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, low ? 1.25 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFoveation(1);
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 3500);
  const rig = new THREE.Group();
  rig.add(camera);
  scene.add(rig);

  // ---------------------------------------------------------------- world
  const T = await createTextures((s) => setStatus(s + ' …'), { aniso: quality.aniso });
  const M = createMaterials(T);
  const env = createEnvUniforms();
  const atmosphere = new Atmosphere({ renderer, scene, env, M, quality });
  setStatus('Plattenbauten montieren …');
  await yieldFrame();
  const world = buildWorld({ scene, T, M, env, quality, renderer, onProgress: (s) => setStatus(s + ' …') });
  const audio = new Ambience();

  const cycle = () => atmosphere.next();
  const toggleAudio = () => {
    audio.init();
    const muted = audio.toggle();
    document.body.classList.toggle('muted', muted);
    showToast(muted ? 'Ton aus' : 'Ton an', touch ? '' : 'M / B-Taste');
  };
  const flyBtn = document.getElementById('flybtn');
  const onFly = (on) => {
    document.body.classList.toggle('flying', on);
    flyBtn.textContent = on ? 'Landen' : 'Fliegen';
    if (renderer.xr.isPresenting) return;
    if (on) showToast('Fliegen', touch ? 'Blickrichtung steuert die Höhe' : 'Leertaste / C: steigen · sinken · Mausrad: Tempo · F: landen');
    else showToast('Landen', touch ? 'Fliegen: wieder abheben' : 'F: wieder abheben');
  };
  const onFlySpeed = (k) => showToast('Fluggeschwindigkeit', `×${k < 1 ? k.toFixed(2) : k.toFixed(1)}`);
  // trams and cars: today's (the default) or those of October 1984
  const linesBtn = document.getElementById('linesbtn');
  const showLines = (era) => { linesBtn.textContent = era === 'today' ? 'Verkehr: heute' : 'Verkehr: 1984'; };
  const toggleLines = () => {
    const era = world.setTramEra(world.tramEra === 'today' ? '1984' : 'today');
    showLines(era);
    showToast(era === 'today' ? 'Verkehr heute' : 'Verkehr 1984', era === 'today' ? 'BVG-Linien, Golf, Polo und Corsa · L' : 'BVB-Linien, Trabant, Wartburg und Lada · L');
  };
  showLines(world.setTramEra(params.get('lines') === '1984' ? '1984' : 'today'));
  // walking and hurrying speed in m/s (?walk=2.25&run=6.3); left out or not a number: the defaults
  const speed = (k) => { const v = Number(params.get(k)); return params.has(k) && v > 0 ? Math.min(v, 30) : undefined; };
  // the touch stick follows the left thumb, the look pad the right one
  const stickEl = document.getElementById('stick'), knobEl = document.getElementById('knob'), lookEl = document.getElementById('lookpad');
  const onTouch = ({ move, look, run }) => {
    stickEl.classList.toggle('active', !!move);
    stickEl.classList.toggle('hurry', !!run);
    stickEl.style.left = move ? `${move.x0 - 60}px` : '';
    stickEl.style.top = move ? `${move.y0 - 60}px` : '';
    const dx = move ? move.x - move.x0 : 0, dy = move ? move.y - move.y0 : 0, k = Math.min(1, 60 / (Math.hypot(dx, dy) || 1));
    knobEl.style.transform = move ? `translate(${dx * k}px, ${dy * k}px)` : '';
    lookEl.classList.toggle('active', !!look);
    lookEl.style.left = look ? `${look.x - 60}px` : '';
    lookEl.style.top = look ? `${look.y - 60}px` : '';
  };
  const player = new Player({ renderer, camera, rig, scene, world, dom: renderer.domElement, onCycle: cycle, onToggleAudio: toggleAudio, onFly, onFlySpeed, onLines: toggleLines, onTouch, walk: speed('walk'), run: speed('run') });
  world.onSwap = () => player.refreshWorld(); // the world rebuilds the detail around you as you move
  atmosphere.listeners.push((p) => showToast(p.name, p.sub));

  const sp = world.spawn;
  const pos = params.has('pos') ? params.get('pos').split(',').map(Number) : [sp.x, sp.z];
  const alt = params.has('fly') ? Number(params.get('fly') || 30) : 0;
  player.spawn(pos[0], pos[1], Number(params.get('yaw') ?? sp.yaw), Number(params.get('pitch') ?? (alt ? -20 : 6)), alt);
  atmosphere.setPreset(Number(params.get('tod') ?? 0), true);
  window.__setView = (x, z, yaw, pitch, alt = 0) => player.spawn(x, z, yaw, pitch, alt);
  window.__player = player;
  window.__tod = (i) => atmosphere.setPreset(i, true);
  window.__renderer = renderer;
  window.__scene = scene;
  window.__world = world;

  // ---------------------------------------------------------------- XR + UI
  const vrButton = VRButton.createButton(renderer);
  document.body.appendChild(vrButton);
  // a phone without VR doesn't need a button saying so (it would sit on the touch help)
  if (touch) navigator.xr?.isSessionSupported('immersive-vr').then((ok) => { if (!ok) vrButton.remove(); }).catch(() => vrButton.remove());
  if (touch && !navigator.xr) vrButton.remove();
  // Fullscreen, where there is no VR to enter and the browser can do it (Safari on the iPhone
  // can't). The whole page goes fullscreen, so the buttons and the touch sticks stay on it.
  const root = document.documentElement;
  const enterFullscreen = root.requestFullscreen ?? root.webkitRequestFullscreen;
  const setupFullscreen = () => {
    if (!enterFullscreen || !(document.fullscreenEnabled ?? document.webkitFullscreenEnabled)) return;
    const btn = document.getElementById('fsbtn');
    const current = () => document.fullscreenElement ?? document.webkitFullscreenElement;
    const toggle = async () => {
      try {
        await (current() ? (document.exitFullscreen ?? document.webkitExitFullscreen).call(document) : enterFullscreen.call(root));
      } catch { showToast('Vollbild', 'vom Browser abgelehnt'); }
    };
    const show = () => { btn.textContent = current() ? 'Vollbild beenden' : 'Vollbild'; };
    for (const e of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(e, show);
    btn.addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); toggle(); });
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyV' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) toggle(); });
    for (const el of [btn, ...document.querySelectorAll('.fs-help')]) el.hidden = false;
  };
  (navigator.xr?.isSessionSupported('immersive-vr') ?? Promise.resolve(false)).catch(() => false).then((vr) => { if (!vr) setupFullscreen(); });
  let enginesAttached = false;
  const startAudio = () => {
    audio.init();
    if (!enginesAttached && audio.ctx) {
      audio.attachEngines(world.traffic.cars);
      if (world.allTrams.length) {
        audio.setTram(world.tramVoice); // the rumble follows the nearest tram
        for (const tram of world.allTrams) tram.onBell = (p) => audio.tramBell(p);
      }
      enginesAttached = true;
    }
  };
  renderer.xr.addEventListener('sessionstart', () => {
    player.enterXR();
    document.body.classList.add('in-xr');
    startAudio();
  });
  renderer.xr.addEventListener('sessionend', () => {
    document.body.classList.remove('in-xr');
    player.exitXR();
    resize();
  });
  const overlay = document.getElementById('overlay');
  overlay.addEventListener('click', () => {
    startAudio();
    if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch-play');
    else renderer.domElement.requestPointerLock();
  });
  renderer.domElement.addEventListener('click', () => {
    if (!player.locked && !renderer.xr.isPresenting && !matchMedia('(pointer: coarse)').matches && document.body.classList.contains('ready')) renderer.domElement.requestPointerLock();
  });
  document.getElementById('todbtn').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); cycle(); });
  flyBtn.addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); player.toggleFly(); });
  linesBtn.addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); toggleLines(); });
  document.getElementById('soundbtn').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); toggleAudio(); });

  function resize() {
    if (renderer.xr.isPresenting) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', resize);

  // ---------------------------------------------------------------- loop
  setStatus('Shader kompilieren …');
  await yieldFrame();
  renderer.compile(scene, camera);
  const timer = new THREE.Timer();
  timer.connect(document);
  const fpsEl = document.getElementById('fps');
  const showFps = params.has('fps');
  let frames = 0, fpsT = 0, t = 0;
  const _v = new THREE.Vector3(), _dir = new THREE.Vector3(), _db = new THREE.Vector2();
  let readyFrames = 0;
  renderer.setAnimationLoop((time) => {
    timer.update(time);
    const dt = Math.min(timer.getDelta(), 0.05);
    t += dt;
    env.uTime.value = t;
    player.update(dt);
    const feet = player.feet(_v);
    world.update(dt, t, feet);
    const viewCam = renderer.xr.isPresenting ? renderer.xr.getCamera() : camera;
    viewCam.getWorldPosition(_v);
    viewCam.getWorldDirection(_dir);
    atmosphere.setShadowReach(player.altitude);
    atmosphere.update(dt, _v, _dir, player.altitude);
    const s = atmosphere.state;
    renderer.getDrawingBufferSize(_db);
    world.setLights(s.lamps, s.night, s.fog, _db.y / 2, player.altitude);
    if (player.moved > player.stride) { player.moved = 0; if (player.speed > 0.4) audio.step(); }
    const alt = player.altitude;
    audio.update(dt, viewCam, {
      day: 1 - s.night, carpetPos: world.carpetPos,
      wind: 1 + Math.min(2.6, alt / 30 + player.airSpeed / 12), leaves: Math.max(0.1, 1 - alt / 25),
    });
    renderer.render(scene, camera);
    frames++;
    fpsT += dt;
    if (fpsT > 0.5) {
      if (showFps) fpsEl.textContent = `${Math.round(frames / fpsT)} fps · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris`;
      frames = 0;
      fpsT = 0;
    }
    if (readyFrames < 3 && ++readyFrames === 3) {
      status.remove();
      document.body.classList.add('ready');
      window.__ready = true;
    }
  });
}

boot().catch((e) => {
  console.error(e);
  const s = document.getElementById('status');
  if (s) s.textContent = 'Fehler: ' + e.message;
});
