import * as THREE from 'three';
import { createNoise2D } from 'simplex-noise';

export const CH = 64;            // chunk size (m), 1 m grid
const SLOPE = 0.32, HALF = CH / 2, AHEAD = 4, BEHIND = 1;

export const SURFACE = { POWDER: 0, ICE: 1, KICKER: 2, PIPE: 3 };

const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = v => { v = clamp01(v); return v * v * (3 - 2 * v); };
function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// First output of mulberry32(a), without allocating a closure.
function hash01(a) {
  a = a + 0x6D2B79F5 | 0;
  let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}

export class Terrain {
  static createSample() {
    return { h: 0, height: 0, normal: new THREE.Vector3(0, 1, 0), ice: 0, surfaceType: 0, friction: 0 };
  }

  constructor(scene, material, seed = 1) {
    this.seed = seed;
    this.noise = createNoise2D(mulberry32(seed));
    this.chunks = [];
    const dummy = new THREE.Object3D();
    this.dummy = dummy;
    this.color = new THREE.Color();
    const pine = new THREE.ConeGeometry(1.4, 5, 6).translate(0, 2.5, 0);
    const rock = new THREE.IcosahedronGeometry(1, 0);
    const pole = new THREE.CylinderGeometry(0.16, 0.16, 3, 6).translate(0, 1.5, 0);
    const lambert = c => new THREE.MeshLambertMaterial({ color: c, flatShading: true });
    const mats = [lambert(0x1f4d3a), lambert(0x59606b), lambert(0xffffff)];

    const idx = [];
    for (let j = 0; j < CH; j++) for (let i = 0; i < CH; i++) {
      const a = j * (CH + 1) + i, b = a + 1, c = a + CH + 1, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    for (let k = 0; k < AHEAD + BEHIND + 1; k++) {
      const geo = new THREE.BufferGeometry();
      const n = (CH + 1) ** 2;
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('aIce', new THREE.BufferAttribute(new Float32Array(n), 1));
      geo.setIndex(idx);
      const mesh = new THREE.Mesh(geo, material);
      const props = [[pine, 70], [rock, 6], [pole, 12]].map(([g, max], t) => {
        const m = new THREE.InstancedMesh(g, mats[t], max);
        m.count = 0;
        if (t === 2) m.setColorAt(0, new THREE.Color());
        scene.add(m);
        return m;
      });
      scene.add(mesh);
      this.chunks.push({ id: null, mesh, props, colliders: [] });
    }
    this.grid = new Float32Array((CH + 3) ** 2);
  }

  rand(i, k) { return hash01((this.seed ^ Math.imul(i + 1, 73856093) ^ Math.imul(k + 1, 19349663)) | 0); }
  type(i) { return i < 1 ? 0 : Math.floor(this.rand(i, 0) * 4); } // 0 open, 1 kicker, 2 pipe, 3 slalom
  kickerX(i) { return Math.round(this.rand(i, 1) * 20 - 10); }

  // Internal analytic height. d = distance downhill = -z. Only + - * / floor: bit-deterministic.
  _analytic(x, d) {
    const i = Math.floor(d / CH), u = d - i * CH, type = this.type(i), ax = Math.abs(x);
    let feature = 0, h = 0;
    if (type === 1) {                       // kicker: lip at u=34, 2.2 m
      const side = smooth((7 - Math.abs(x - this.kickerX(i))) / 2);
      let p = 0;
      if (u > 22 && u <= 34) { const t = (u - 22) / 12; p = t * t; }
      else if (u > 34 && u < 35) p = 35 - u;
      h += 2.2 * p * side; feature = p * side;
    } else if (type === 2) {                // half-pipe: 5 m walls, ~59 deg max
      const env = smooth(u / 12) * smooth((CH - u) / 12);
      const q = clamp01((ax - 7) / 6);
      h += 5 * q * q * env; feature = env;
    }
    const e = Math.max(0, ax - 24);
    h += e * e * 0.08;
    h += (this.noise(x * 0.02, d * 0.02) * 1.6 + this.noise(x * 0.09, d * 0.09) * 0.25) * (1 - 0.85 * feature);
    return h - d * SLOPE;
  }

  _ice(x, d) { return smooth((this.noise(x * 0.035 + 91.7, d * 0.035) - 0.3) / 0.35); }

  // The only public terrain query. Reuses out (see createSample). Same triangles as the mesh.
  sample(x, z, out) {
    const e = 0.5, d = -z;
    const h = this._surface(x, z);
    out.normal.set(
      this._surface(x - e, z) - this._surface(x + e, z), 2 * e,
      this._surface(x, z - e) - this._surface(x, z + e)).normalize();
    // same steepness blend as the snow shader, so visible ice is physical ice
    const ice = Math.max(this._iceAt(x, z), 0.7 * smooth((0.65 - out.normal.y) / 0.25));
    const i = Math.floor(d / CH), u = d - i * CH, type = this.type(i), ax = Math.abs(x);
    let surface = ice >= 0.5 ? SURFACE.ICE : SURFACE.POWDER;
    if (type === 2 && ax > 7 && ax <= 13 && u > 6 && u < 58) surface = SURFACE.PIPE;
    else if (type === 1 && u > 22 && u <= 35 && Math.abs(x - this.kickerX(i)) < 6) surface = SURFACE.KICKER;
    out.h = out.height = h;
    out.ice = ice;
    out.surfaceType = surface;
    out.friction = 0.06 - 0.04 * ice;   // longitudinal glide mu, tuning value
    return out;
  }

  // Internal: built chunk whose grid cell starts at (x0, d0), or null.
  _chunk(x0, d0) {
    if (x0 < -HALF || x0 >= HALF) return null;
    const id = Math.floor(d0 / CH);
    for (let k = 0; k < this.chunks.length; k++) if (this.chunks[k].id === id) return this.chunks[k];
    return null;
  }

  // Internal: height on the mesh triangles. Reads the vertex buffer the GPU draws.
  _surface(x, z) {
    const d = -z, x0 = Math.floor(x), d0 = Math.floor(d), fx = x - x0, fd = d - d0;
    const c = this._chunk(x0, d0);
    let h00, h10, h01, h11;
    if (c !== null) {
      const p = c.mesh.geometry.attributes.position.array;
      const a = ((d0 - c.id * CH) * (CH + 1) + x0 + HALF) * 3 + 1, b = a + (CH + 1) * 3;
      h00 = p[a]; h10 = p[a + 3]; h01 = p[b]; h11 = p[b + 3];
    } else {                                  // not built or outside the corridor
      h00 = this._analytic(x0, d0); h10 = this._analytic(x0 + 1, d0);
      h01 = this._analytic(x0, d0 + 1); h11 = this._analytic(x0 + 1, d0 + 1);
    }
    return fx + fd <= 1
      ? h00 + (h10 - h00) * fx + (h01 - h00) * fd
      : h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fd);
  }

  // Internal: same interpolation as the shader applies to aIce.
  _iceAt(x, z) {
    const d = -z, x0 = Math.floor(x), d0 = Math.floor(d), fx = x - x0, fd = d - d0;
    const c = this._chunk(x0, d0);
    if (c === null) return this._ice(x, d);
    const q = c.mesh.geometry.attributes.aIce.array;
    const a = (d0 - c.id * CH) * (CH + 1) + x0 + HALF, b = a + CH + 1;
    return fx + fd <= 1
      ? q[a] + (q[a + 1] - q[a]) * fx + (q[b] - q[a]) * fd
      : q[b + 1] + (q[b] - q[b + 1]) * (1 - fx) + (q[a + 1] - q[b + 1]) * (1 - fd);
  }

  // Render-only helper (trail, props, decals). Physics uses sample().
  renderHeight(x, z) { return this._surface(x, z); }

  // Writes colliders within reach (m) of z into out, across chunk borders. Returns the count.
  collidersAt(z, out, reach = 2) {
    const d = -z, lo = Math.floor((d - reach - 1) / CH), hi = Math.floor((d + reach + 1) / CH);
    let n = 0;
    for (let k = 0; k < this.chunks.length; k++) {
      const c = this.chunks[k];
      if (c.id === null || c.id < lo || c.id > hi) continue;
      for (let m = 0; m < c.colliders.length; m++) {
        const o = c.colliders[m];
        if (Math.abs(o.z - z) <= reach + o.r) {
          if (n >= out.length) throw new RangeError('collidersAt output buffer overflow');
          out[n++] = o;
        }
      }
    }
    // clear stale refs from the last call. No out.length = n: truncate-then-regrow can reallocate.
    for (let k = n; k < out.length && out[k] !== null; k++) out[k] = null;
    return n;
  }

  // Call once per frame. Builds at most one chunk unless force = true.
  update(z, force = false) {
    const cur = Math.floor(-z / CH), lo = cur - BEHIND, hi = cur + AHEAD;
    for (let i = lo; i <= hi; i++) {
      let have = false, free = null;
      for (let k = 0; k < this.chunks.length; k++) {
        const c = this.chunks[k];
        if (c.id === i) have = true;
        else if (c.id === null || c.id < lo || c.id > hi) free = c;
      }
      if (have) continue;
      if (!free) return;
      this.build(free, i);
      if (!force) return;
    }
  }

  build(c, id) {
    const W = CH + 3, g = this.grid, d0 = id * CH, geo = c.mesh.geometry;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++)
      g[j * W + i] = this._analytic(i - 1 - HALF, d0 + j - 1);
    const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, ice = geo.attributes.aIce.array;
    let v = 0;
    for (let j = 0; j <= CH; j++) for (let i = 0; i <= CH; i++, v++) {
      const k = (j + 1) * W + i + 1, x = i - HALF, d = d0 + j;
      const nx = (g[k - 1] - g[k + 1]) / 2, nz = (g[k + W] - g[k - W]) / 2;
      const len = Math.sqrt(nx * nx + 1 + nz * nz);
      pos.set([x, g[k], -d], v * 3);
      nor.set([nx / len, 1 / len, nz / len], v * 3);
      ice[v] = this._ice(x, d);
    }
    for (const n in geo.attributes) geo.attributes[n].needsUpdate = true;
    geo.computeBoundingSphere();
    c.id = id;
    this.scatter(c, id);
  }

  scatter(c, id) {
    const r = mulberry32((this.seed ^ Math.imul(id + 7, 83492791)) | 0);
    const type = this.type(id), [pines, rocks, poles] = c.props, o = this.dummy, col = this.color;
    c.colliders.length = 0;
    const put = (mesh, n, x, d, s, radius) => {
      o.position.set(x, this.renderHeight(x, -d) - 0.15, -d);
      o.rotation.set(0, r() * 6.28, 0);
      o.scale.setScalar(s);
      o.updateMatrix();
      mesh.setMatrixAt(n, o.matrix);
      if (radius) c.colliders.push({ x, z: -d, r: radius * s });
    };
    pines.count = 70;
    for (let n = 0; n < pines.count; n++)
      put(pines, n, (n % 2 ? 1 : -1) * (22 + r() * 9), id * CH + r() * CH, 0.7 + r() * 0.8, 0.5);
    rocks.count = type === 0 && id > 0 ? 6 : 0;
    for (let n = 0; n < rocks.count; n++)
      put(rocks, n, r() * 32 - 16, id * CH + 6 + r() * 52, 0.5 + r() * 0.6, 0.9);
    poles.count = type === 3 ? 12 : type === 1 ? 2 : 0;
    if (type === 1) for (let n = 0; n < 2; n++) {    // orange kicker lip markers
      put(poles, n, this.kickerX(id) + (n ? 6 : -6), id * CH + 34, 1, 0.1);
      poles.setColorAt(n, col.set(0xff7a00));
    }
    for (let n = 0; type === 3 && n < 12; n++) {     // 6 gates, 2 poles each
      const gate = n >> 1, x = (gate % 2 ? 7 : -7) + (n % 2 ? 2 : -2);
      put(poles, n, x, id * CH + 7 + gate * 10, 1, 0.1);
      poles.setColorAt(n, col.set(gate % 2 ? 0x1565ff : 0xff2a2a));
    }
    for (const m of c.props) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();               // per-chunk frustum culling
    }
  }
}
