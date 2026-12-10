import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { clamp } from './util.js';
import { pointInPolygon } from './geo.js';

const EYE = 1.65;
const RADIUS = 0.28;
const BOUND = 420;
const STEP = 0.45; // highest ledge you step up onto
const LOW_TOP = 2.6; // height of colliders that don't say (fences, posts, parked cars, trunks)
// walking, metres per second: walk, and hurry (Shift or grip). The URL's walk= and run= replace
// them, in VR too.
const WALK = { walk: 2.25, run: 6.3, xrWalk: 2.4, xrRun: 4.8 };
// flying: metres per second, and how quickly the velocity follows the controls
const FLY = { speed: 9, fast: 32, xrSpeed: 6, xrFast: 20, accel: 2.6 };

/** Uniform grid over things with a bounding box so queries stay cheap. */
export class Grid {
  constructor(list, boxOf, cell = 8) {
    this.cell = cell;
    this.map = new Map();
    for (const c of list) {
      const [x0, z0, x1, z1] = boxOf(c);
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) {
        for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
          const k = gx * 73856093 ^ gz * 19349663;
          if (!this.map.has(k)) this.map.set(k, []);
          this.map.get(k).push(c);
        }
      }
    }
  }
  /** Everything in the cell under the point. */
  at(x, z) {
    return this.map.get(Math.floor(x / this.cell) * 73856093 ^ Math.floor(z / this.cell) * 19349663) ?? [];
  }
  /** Everything in the 3×3 cells around the point. */
  near(x, z) {
    const gx = Math.floor(x / this.cell), gz = Math.floor(z / this.cell);
    const out = new Set();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const l = this.map.get((gx + i) * 73856093 ^ (gz + j) * 19349663);
      if (l) for (const c of l) out.add(c);
    }
    return out;
  }
}

export function colliderBox(c) {
  if (c.seg) { const [ax, az, bx, bz] = c.seg; return [Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz)]; }
  if (c.r != null) return [c.x - c.r, c.z - c.r, c.x + c.r, c.z + c.r];
  return [c.x0, c.z0, c.x1, c.z1];
}

export function polyBox(s) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of s.poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  Object.assign(s, { x0, z0, x1, z1 });
  return [x0, z0, x1, z1];
}

const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _want = new THREE.Vector3(), _head = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class Player {
  /**
   * walk, run: walking and hurrying speed in m/s, instead of the defaults (WALK).
   * onTouch(touch): the touch stick or look pad changed (to draw them).
   */
  constructor({ renderer, camera, rig, scene, world, dom, onCycle, onToggleAudio, onFly, onFlySpeed, onLines, onTouch, walk, run }) {
    this.speeds = { walk: walk ?? WALK.walk, run: run ?? WALK.run, xrWalk: walk ?? WALK.xrWalk, xrRun: run ?? WALK.xrRun };
    this.renderer = renderer;
    this.camera = camera;
    this.rig = rig;
    this.world = world;
    this.refreshWorld();
    this.yaw = 0;
    this.pitch = 0;
    this.keys = new Set();
    this.locked = false;
    this.bob = 0;
    this.moved = 0; // metres walked, for footsteps
    this.onCycle = onCycle;
    this.onToggleAudio = onToggleAudio;
    this.onLines = onLines;
    this.onFly = onFly;
    this.onFlySpeed = onFlySpeed;
    // touch: move and look are the two thumbs ({ id, x, y }: where it is now; move also has
    // x0, y0, where it came down); mx, my: the stick, -1..1; run: pushed past the ring
    this.touch = { move: null, look: null, mx: 0, my: 0, run: false };
    this.onTouch = onTouch;
    this.groundY = 0; // feet height: on the ground, on a roof, or in the air when flying
    this.speed = 0; // walking speed (head bob, footsteps)
    this.flying = false;
    this.flyScale = 1; // mouse wheel
    this.vel = new THREE.Vector3(); // flying velocity
    this.airSpeed = 0;
    this.altitude = 0; // feet above the ground below (roofs count as height)

    dom.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = clamp(this.pitch - e.movementY * 0.0022, -1.45, 1.45);
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') e.preventDefault(); // don't press a focused button
      this.keys.add(e.code);
      if (e.repeat) return;
      if (e.code === 'KeyT') this.onCycle?.();
      if (e.code === 'KeyM') this.onToggleAudio?.();
      if (e.code === 'KeyF') this.toggleFly();
      if (e.code === 'KeyL') this.onLines?.();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    dom.addEventListener('wheel', (e) => {
      if (!this.flying) return;
      this.flyScale = clamp(this.flyScale * (e.deltaY < 0 ? 1.25 : 0.8), 0.25, 4);
      this.onFlySpeed?.(this.flyScale);
    }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === dom;
      document.body.classList.toggle('locked', this.locked);
    });

    // touch: left half = walk stick (centred where the thumb comes down, full speed 60 px out,
    // hurry past STICK_RUN), right half = look
    const STICK = 60, STICK_RUN = 85;
    dom.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) {
        if (t.clientX < window.innerWidth / 2 && !this.touch.move) this.touch.move = { id: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY };
        else if (!this.touch.look) this.touch.look = { id: t.identifier, x: t.clientX, y: t.clientY };
      }
      this.onTouch?.(this.touch);
      e.preventDefault();
    }, { passive: false });
    dom.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        const m = this.touch.move;
        if (m?.id === t.identifier) {
          m.x = t.clientX;
          m.y = t.clientY;
          this.touch.mx = clamp((m.x - m.x0) / STICK, -1, 1);
          this.touch.my = clamp((m.y - m.y0) / STICK, -1, 1);
          this.touch.run = Math.hypot(m.x - m.x0, m.y - m.y0) > STICK_RUN;
        } else if (this.touch.look?.id === t.identifier) {
          this.yaw -= (t.clientX - this.touch.look.x) * 0.005;
          this.pitch = clamp(this.pitch - (t.clientY - this.touch.look.y) * 0.005, -1.4, 1.4);
          this.touch.look.x = t.clientX;
          this.touch.look.y = t.clientY;
        }
      }
      this.onTouch?.(this.touch);
      e.preventDefault();
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (this.touch.move?.id === t.identifier) { this.touch.move = null; this.touch.mx = this.touch.my = 0; this.touch.run = false; }
        if (this.touch.look?.id === t.identifier) this.touch.look = null;
      }
      this.onTouch?.(this.touch);
    };
    dom.addEventListener('touchend', end);
    dom.addEventListener('touchcancel', end);

    // XR controllers
    this.controllers = [];
    const factory = new XRControllerModelFactory();
    for (let i = 0; i < 2; i++) {
      const grip = renderer.xr.getControllerGrip(i);
      grip.add(factory.createControllerModel(grip));
      rig.add(grip);
      const ctl = renderer.xr.getController(i);
      rig.add(ctl);
      const c = { grip, ctl, gamepad: null, handedness: null, prev: [] };
      ctl.addEventListener('connected', (e) => { c.gamepad = e.data.gamepad; c.handedness = e.data.handedness; });
      ctl.addEventListener('disconnected', () => { c.gamepad = null; });
      this.controllers.push(c);
    }
    this.snapReady = true;
  }

  /** Collision grids for what the world has built around you (it rebuilds as you move). */
  refreshWorld() {
    const g = this.world.grids; // built by the world along with the area, if it did
    this.grid = g?.colliders ?? new Grid(this.world.colliders, colliderBox);
    this.roofs = g?.roofs ?? new Grid(this.world.solids ?? [], polyBox, 16);
  }

  spawn(x, z, yawDeg = 0, pitchDeg = 0, alt = 0) {
    const g = this.world.groundHeight(x, z);
    this.rig.position.set(x, g + Math.max(0, alt), z);
    this.groundY = this.rig.position.y;
    this.yaw = THREE.MathUtils.degToRad(yawDeg);
    this.pitch = THREE.MathUtils.degToRad(pitchDeg);
    this.rig.rotation.set(0, 0, 0);
    this.altitude = Math.max(0, alt);
    if (alt > 0 !== this.flying) this.toggleFly();
    this.vel.set(0, 0, 0);
    this.applyDesktopView();
  }

  /** Take off from wherever you stand, or glide back down to the roof or street below. */
  toggleFly() {
    this.flying = !this.flying;
    this.vel.set(0, 0, 0);
    this.speed = 0;
    if (this.flying && this.altitude < 0.5) this.vel.y = 2.5; // a little lift-off
    for (const c of this.controllers) c.gamepad?.hapticActuators?.[0]?.pulse?.(0.5, 60);
    this.onFly?.(this.flying);
  }

  applyDesktopView() {
    this.rig.rotation.y = this.yaw;
    this.camera.rotation.set(this.pitch, 0, 0, 'YXZ');
    const bob = this.flying ? 0 : Math.sin(this.bob) * 0.022 * Math.min(1, this.speed / 1.4);
    this.camera.position.set(0, EYE + bob, 0);
  }

  /**
   * Push a point out of walls and posts. feetY: colliders that end below the feet (plus a
   * step) are ignored, so you fly over them. from: where the move started, so the boundary
   * only stops you going further out.
   */
  collide(x, z, feetY = 0, from = null) {
    const near = this.grid.near(x, z);
    const reach = feetY + STEP;
    for (let it = 0; it < 3; it++) {
      for (const c of near) {
        if ((c.top ?? LOW_TOP) <= reach) continue;
        if (c.seg) {
          // walls: push out of the segment along its normal
          const [ax, az, bx, bz] = c.seg;
          const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
          const px = ax + dx * t, pz = az + dz * t;
          const ex = x - px, ez = z - pz, d = Math.hypot(ex, ez);
          if (d < RADIUS && d > 1e-6) { x = px + (ex / d) * RADIUS; z = pz + (ez / d) * RADIUS; }
        } else if (c.r != null) {
          const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + RADIUS;
          if (d < m && d > 1e-6) { x = c.x + (dx / d) * m; z = c.z + (dz / d) * m; }
        } else if (x > c.x0 - RADIUS && x < c.x1 + RADIUS && z > c.z0 - RADIUS && z < c.z1 + RADIUS) {
          const pl = x - (c.x0 - RADIUS), pr = c.x1 + RADIUS - x, pt = z - (c.z0 - RADIUS), pb = c.z1 + RADIUS - z;
          const mn = Math.min(pl, pr, pt, pb);
          if (mn === pl) x = c.x0 - RADIUS; else if (mn === pr) x = c.x1 + RADIUS; else if (mn === pt) z = c.z0 - RADIUS; else z = c.z1 + RADIUS;
        }
      }
    }
    let bound = (this.flying ? this.world.flyRadius : this.world.walkRadius) ?? BOUND;
    if (from) bound = Math.max(bound, Math.hypot(from[0], from[1])); // landed further out: may walk back in
    const r = Math.hypot(x, z);
    if (r > bound) { x *= bound / r; z *= bound / r; }
    return [x, z];
  }

  /** Highest surface under the point that you can stand on from feetY: street, kerb or roof. */
  floorAt(x, z, feetY) {
    let y = this.world.groundHeight(x, z);
    const reach = feetY + STEP;
    for (const s of this.roofs.at(x, z)) {
      if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
      const ry = s.at ? s.at(x, z) : s.y;
      if (ry > y && ry <= reach && pointInPolygon(x, z, s.poly)) y = ry;
    }
    return y;
  }

  /** Follow the floor (kerbs, steps); after flying, glide down to it. */
  followGround(x, z, dt) {
    const target = this.floorAt(x, z, this.groundY);
    if (target > this.groundY) this.groundY += (target - this.groundY) * Math.min(1, dt * 14);
    else {
      // glide: at most 18 m/s, easing into the landing
      const drop = this.groundY - target;
      const k = 2.2 + 6.8 * clamp(1 - (drop - 0.5) / 3, 0, 1);
      const v = clamp(drop * k, drop > 0.05 ? 1.2 : 0, 18);
      this.groundY -= Math.min(drop, v * dt);
    }
    this.altitude = this.groundY - this.world.groundHeight(x, z);
    return this.groundY;
  }

  /** Feet position of the viewer in world space. */
  feet(out = new THREE.Vector3()) {
    if (this.renderer.xr.isPresenting) {
      this.camera.getWorldPosition(out);
      out.y = this.groundY;
      return out;
    }
    return out.set(this.rig.position.x, this.groundY, this.rig.position.z);
  }

  update(dt) {
    if (this.renderer.xr.isPresenting) this.updateXR(dt);
    else this.updateDesktop(dt);
  }

  updateDesktop(dt) {
    const k = this.keys;
    let fx = 0, fz = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) fz -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) fz += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) fx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) fx += 1;
    fx += this.touch.mx;
    fz += this.touch.my;
    const run = k.has('ShiftLeft') || k.has('ShiftRight') || this.touch.run;
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const p = this.rig.position;

    if (this.flying) {
      // forward follows the view, so looking down and pressing W dives
      const cp = Math.cos(this.pitch);
      _fwd.set(-s * cp, Math.sin(this.pitch), -c * cp);
      _right.set(c, 0, -s);
      let up = 0;
      if (k.has('Space') || k.has('KeyE')) up += 1;
      if (k.has('KeyC') || k.has('KeyQ')) up -= 1;
      _want.set(0, 0, 0).addScaledVector(_fwd, -fz).addScaledVector(_right, fx).addScaledVector(_up, up);
      if (_want.lengthSq() > 1) _want.normalize();
      _want.multiplyScalar((run ? FLY.fast : FLY.speed) * this.flyScale);
      this.fly(dt, p, p.x, p.z);
    } else {
      const len = Math.hypot(fx, fz);
      const target = len > 0.05 ? (run ? this.speeds.run : this.speeds.walk) : 0;
      this.speed += (target - this.speed) * Math.min(1, dt * 6);
      if (len > 1) { fx /= len; fz /= len; }
      const dx = (fx * c + fz * s) * this.speed * dt, dz = (-fx * s + fz * c) * this.speed * dt;
      const [nx, nz] = this.walkBy(p.x, p.z, dx, dz);
      const moved = Math.hypot(nx - p.x, nz - p.z);
      // the head dips once a step
      if (this.groundY - this.floorAt(nx, nz, this.groundY) < 0.3) { this.moved += moved; this.bob += (moved / this.stride) * Math.PI; }
      p.x = nx; p.z = nz;
      p.y = this.followGround(nx, nz, dt);
      this.airSpeed = 0;
    }
    this.applyDesktopView();
  }

  /**
   * One flying step towards the velocity in _want. (hx, hz) is where the body is (the head
   * in VR); the rig moves by the same amount.
   */
  /** Walk from x, z by dx, dz, in substeps short enough not to pass through a wall at any speed. */
  walkBy(x, z, dx, dz) {
    const n = Math.max(1, Math.min(48, Math.ceil(Math.hypot(dx, dz) / (RADIUS * 0.7))));
    let nx = x, nz = z;
    for (let i = 0; i < n; i++) [nx, nz] = this.collide(nx + dx / n, nz + dz / n, this.groundY, [x, z]);
    return [nx, nz];
  }

  /**
   * Length of a step at the current speed, for footsteps and head bob: longer strides when
   * hurrying, about two steps a second walking and three running.
   */
  get stride() {
    const v = Math.max(1, this.speed);
    return v / (1.75 + 0.2 * v);
  }

  fly(dt, rigPos, hx, hz) {
    const brake = _want.lengthSq() < this.vel.lengthSq();
    this.vel.lerp(_want, Math.min(1, dt * (brake ? FLY.accel * 1.6 : FLY.accel)));
    const y0 = this.groundY;
    let y = y0 + this.vel.y * dt;
    // short substeps, or a fast flier would pass through a wall between two frames
    const dx = this.vel.x * dt, dz = this.vel.z * dt;
    const n = Math.min(48, Math.ceil(Math.hypot(dx, dz) / (RADIUS * 0.7)));
    let nx = hx, nz = hz;
    for (let i = 0; i < n; i++) [nx, nz] = this.collide(nx + dx / n, nz + dz / n, Math.min(y0, y), [hx, hz]);
    const floor = this.floorAt(nx, nz, Math.max(y0, y));
    if (y < floor) { y = floor; this.vel.y = Math.max(0, this.vel.y); }
    const ceil = this.world.flyCeiling ?? 160;
    if (y > ceil) { y = ceil; this.vel.y = Math.min(0, this.vel.y); }
    this.airSpeed = Math.hypot(nx - hx, y - y0, nz - hz) / Math.max(dt, 1e-4);
    rigPos.x += nx - hx;
    rigPos.z += nz - hz;
    this.groundY = y;
    rigPos.y = y;
    this.altitude = y - this.world.groundHeight(nx, nz);
  }

  updateXR(dt) {
    const xrCam = this.renderer.xr.getCamera();
    const head = _head.setFromMatrixPosition(xrCam.matrixWorld);
    const gaze = new THREE.Vector3();
    xrCam.getWorldDirection(gaze);
    const fwd = new THREE.Vector3(gaze.x, 0, gaze.z).normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let moveX = 0, moveY = 0, turn = 0, rise = 0, run = false;
    for (const c of this.controllers) {
      const gp = c.gamepad;
      if (!gp) continue;
      const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
      const pressed = gp.buttons.map((b) => b.pressed);
      const edge = (i) => pressed[i] && !c.prev[i];
      if (c.handedness === 'left') {
        moveX = ax; moveY = ay;
        run = pressed[1] || pressed[3];
      } else {
        turn = ax;
        rise = -ay;
        if (pressed[1]) run = true;
        if (edge(3)) this.toggleFly(); // right stick click
      }
      if (edge(4)) this.onCycle?.();
      if (edge(5)) this.onToggleAudio?.();
      c.prev = pressed;
    }
    const mag = Math.hypot(moveX, moveY);
    const gain = mag > 0.15 ? Math.min(1, (mag - 0.15) / 0.75) : 0;
    let moved = 0;
    if (this.flying) {
      // left stick flies where you look, right stick up/down climbs and sinks
      _want.set(0, 0, 0);
      if (gain > 0) _want.addScaledVector(gaze, (-moveY / mag) * gain).addScaledVector(right, (moveX / mag) * gain);
      if (Math.abs(rise) > 0.2) _want.y += Math.sign(rise) * Math.min(1, (Math.abs(rise) - 0.2) / 0.7);
      if (_want.lengthSq() > 1) _want.normalize();
      _want.multiplyScalar(run ? FLY.xrFast : FLY.xrSpeed);
      this.fly(dt, this.rig.position, head.x, head.z);
      this.speed = 0;
    } else {
      if (gain > 0) {
        const sp = (run ? this.speeds.xrRun : this.speeds.xrWalk) * gain;
        const d = new THREE.Vector3().addScaledVector(fwd, -moveY / mag).addScaledVector(right, moveX / mag).multiplyScalar(sp * dt);
        const [nx, nz] = this.walkBy(head.x, head.z, d.x, d.z);
        this.rig.position.x += nx - head.x;
        this.rig.position.z += nz - head.z;
        moved = Math.hypot(nx - head.x, nz - head.z);
      } else {
        // keep people from walking through walls in room scale
        const [nx, nz] = this.collide(head.x, head.z, this.groundY, [head.x, head.z]);
        this.rig.position.x += nx - head.x;
        this.rig.position.z += nz - head.z;
      }
      this.moved += moved;
      this.speed = moved / Math.max(dt, 1e-4);
      this.airSpeed = 0;
      this.rig.position.y = this.followGround(head.x, head.z, dt);
    }
    if (Math.abs(turn) > 0.7) {
      if (this.snapReady) {
        const a = -Math.sign(turn) * (Math.PI / 6);
        const pivot = new THREE.Vector3().setFromMatrixPosition(xrCam.matrixWorld);
        pivot.y = this.rig.position.y;
        this.rig.position.sub(pivot).applyAxisAngle(_up, a).add(pivot);
        this.rig.rotation.y += a;
        this.snapReady = false;
      }
    } else if (Math.abs(turn) < 0.3) this.snapReady = true;
  }

  /** Called when entering VR: keep the desktop yaw, let the headset own the camera. */
  enterXR() {
    this.camera.position.set(0, 0, 0);
    this.camera.rotation.set(0, 0, 0);
    this.rig.rotation.set(0, this.yaw, 0);
  }

  exitXR() {
    this.applyDesktopView();
  }
}
