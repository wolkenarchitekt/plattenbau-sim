import * as THREE from 'three';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { clamp } from './util.js';

const EYE = 1.65;
const RADIUS = 0.28;
const BOUND = 420;

/** Uniform grid over the colliders so collision queries stay cheap. */
class ColliderGrid {
  constructor(list, cell = 8) {
    this.cell = cell;
    this.map = new Map();
    for (const c of list) {
      let x0, x1, z0, z1;
      if (c.seg) { const [ax, az, bx, bz] = c.seg; x0 = Math.min(ax, bx); x1 = Math.max(ax, bx); z0 = Math.min(az, bz); z1 = Math.max(az, bz); }
      else if (c.r != null) { x0 = c.x - c.r; x1 = c.x + c.r; z0 = c.z - c.r; z1 = c.z + c.r; }
      else { x0 = c.x0; x1 = c.x1; z0 = c.z0; z1 = c.z1; }
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) {
        for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) {
          const k = gx * 73856093 ^ gz * 19349663;
          if (!this.map.has(k)) this.map.set(k, []);
          this.map.get(k).push(c);
        }
      }
    }
  }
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

export class Player {
  constructor({ renderer, camera, rig, scene, world, dom, onCycle, onToggleAudio }) {
    this.renderer = renderer;
    this.camera = camera;
    this.rig = rig;
    this.world = world;
    this.grid = new ColliderGrid(world.colliders);
    this.yaw = 0;
    this.pitch = 0;
    this.keys = new Set();
    this.locked = false;
    this.bob = 0;
    this.moved = 0; // metres walked, for footsteps
    this.onCycle = onCycle;
    this.onToggleAudio = onToggleAudio;
    this.touch = { move: null, look: null, mx: 0, my: 0 };
    this.groundY = 0;
    this.speed = 0;

    dom.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = clamp(this.pitch - e.movementY * 0.0022, -1.45, 1.45);
    });
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'KeyT') this.onCycle?.();
      if (e.code === 'KeyM') this.onToggleAudio?.();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === dom;
      document.body.classList.toggle('locked', this.locked);
    });

    // touch: left half = walk stick, right half = look
    dom.addEventListener('touchstart', (e) => {
      for (const t of e.changedTouches) {
        if (t.clientX < window.innerWidth / 2 && !this.touch.move) this.touch.move = { id: t.identifier, x: t.clientX, y: t.clientY };
        else if (!this.touch.look) this.touch.look = { id: t.identifier, x: t.clientX, y: t.clientY };
      }
      document.body.classList.add('touching');
      e.preventDefault();
    }, { passive: false });
    dom.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (this.touch.move?.id === t.identifier) {
          this.touch.mx = clamp((t.clientX - this.touch.move.x) / 60, -1, 1);
          this.touch.my = clamp((t.clientY - this.touch.move.y) / 60, -1, 1);
        } else if (this.touch.look?.id === t.identifier) {
          this.yaw -= (t.clientX - this.touch.look.x) * 0.005;
          this.pitch = clamp(this.pitch - (t.clientY - this.touch.look.y) * 0.005, -1.4, 1.4);
          this.touch.look.x = t.clientX;
          this.touch.look.y = t.clientY;
        }
      }
      e.preventDefault();
    }, { passive: false });
    const end = (e) => {
      for (const t of e.changedTouches) {
        if (this.touch.move?.id === t.identifier) { this.touch.move = null; this.touch.mx = this.touch.my = 0; }
        if (this.touch.look?.id === t.identifier) this.touch.look = null;
      }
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

  spawn(x, z, yawDeg = 0, pitchDeg = 0) {
    this.rig.position.set(x, this.world.groundHeight(x, z), z);
    this.groundY = this.rig.position.y;
    this.yaw = THREE.MathUtils.degToRad(yawDeg);
    this.pitch = THREE.MathUtils.degToRad(pitchDeg);
    this.rig.rotation.set(0, 0, 0);
    this.applyDesktopView();
  }

  applyDesktopView() {
    this.rig.rotation.y = this.yaw;
    this.camera.rotation.set(this.pitch, 0, 0, 'YXZ');
    this.camera.position.set(0, EYE + Math.sin(this.bob) * 0.022 * Math.min(1, this.speed / 1.4), 0);
  }

  collide(x, z) {
    const near = this.grid.near(x, z);
    for (let it = 0; it < 3; it++) {
      for (const c of near) {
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
    const r = Math.hypot(x, z), bound = this.world.walkRadius ?? BOUND;
    if (r > bound) { x *= bound / r; z *= bound / r; }
    return [x, z];
  }

  /** Smoothly follow the ground (kerbs, steps) under the given point. */
  followGround(x, z, dt) {
    const target = this.world.groundHeight(x, z);
    const k = target > this.groundY ? 14 : 9;
    this.groundY += (target - this.groundY) * Math.min(1, dt * k);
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
    const len = Math.hypot(fx, fz);
    const run = k.has('ShiftLeft') || k.has('ShiftRight');
    const target = len > 0.05 ? (run ? 4.2 : 1.5) : 0;
    this.speed += (target - this.speed) * Math.min(1, dt * 6);
    if (len > 1) { fx /= len; fz /= len; }
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const dx = (fx * c + fz * s) * this.speed * dt, dz = (-fx * s + fz * c) * this.speed * dt;
    const p = this.rig.position;
    const [nx, nz] = this.collide(p.x + dx, p.z + dz);
    const moved = Math.hypot(nx - p.x, nz - p.z);
    this.moved += moved;
    this.bob += moved * 4.2;
    p.x = nx; p.z = nz;
    p.y = this.followGround(nx, nz, dt);
    this.applyDesktopView();
  }

  updateXR(dt) {
    const xrCam = this.renderer.xr.getCamera();
    const head = new THREE.Vector3().setFromMatrixPosition(xrCam.matrixWorld);
    const fwd = new THREE.Vector3();
    xrCam.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    let moveX = 0, moveY = 0, turn = 0, run = false;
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
      }
      if (edge(4)) this.onCycle?.();
      if (edge(5)) this.onToggleAudio?.();
      c.prev = pressed;
    }
    const mag = Math.hypot(moveX, moveY);
    let moved = 0;
    if (mag > 0.15) {
      const sp = (run ? 3.2 : 1.6) * Math.min(1, (mag - 0.15) / 0.75);
      const d = new THREE.Vector3().addScaledVector(fwd, -moveY / mag).addScaledVector(right, moveX / mag).multiplyScalar(sp * dt);
      const [nx, nz] = this.collide(head.x + d.x, head.z + d.z);
      this.rig.position.x += nx - head.x;
      this.rig.position.z += nz - head.z;
      moved = Math.hypot(nx - head.x, nz - head.z);
    } else {
      // keep people from walking through walls in room scale
      const [nx, nz] = this.collide(head.x, head.z);
      this.rig.position.x += nx - head.x;
      this.rig.position.z += nz - head.z;
    }
    this.moved += moved;
    this.speed = moved / Math.max(dt, 1e-4);
    if (Math.abs(turn) > 0.7) {
      if (this.snapReady) {
        const a = -Math.sign(turn) * (Math.PI / 6);
        const pivot = head.clone();
        this.rig.position.sub(pivot).applyAxisAngle(new THREE.Vector3(0, 1, 0), a).add(pivot);
        this.rig.rotation.y += a;
        this.snapReady = false;
      }
    } else if (Math.abs(turn) < 0.3) this.snapReady = true;
    this.rig.position.y = this.followGround(head.x, head.z, dt);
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
