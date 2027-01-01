import * as THREE from 'three';

export const SKY = 0xbcd9f2;
export const SUN = new THREE.Vector3(-0.5, 0.55, -0.3).normalize();

export function snowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSun: { value: SUN }, uFog: { value: new THREE.Color(SKY) },
      uPowder: { value: new THREE.Color(0xe4edfb) }, uIce: { value: new THREE.Color(0x8fc3e8) },
      uShade: { value: new THREE.Color(0x3f5c9c) }
    },
    vertexShader: /* glsl */`
      attribute float aIce;
      varying vec3 vW, vN; varying float vIce;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz; vN = normal; vIce = aIce;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun, uFog, uPowder, uIce, uShade;
      varying vec3 vW, vN; varying float vIce;
      vec3 hash3(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yxz + 33.33);
        return fract((q.xxy + q.yzz) * q.zyx);
      }
      void main() {
        vec3 N = normalize(vN), V = normalize(cameraPosition - vW), H = normalize(uSun + V);
        float steep = smoothstep(0.35, 0.6, 1.0 - N.y);
        float ice = max(vIce, steep * 0.7);
        float diff = clamp(dot(N, uSun) * 0.8 + 0.2, 0.0, 1.0);
        vec3 col = mix(uPowder, uIce, ice);
        col *= mix(uShade, vec3(1.0), diff);
        col += pow(max(dot(N, H), 0.0), 60.0) * ice * 0.6;
        col *= 0.9 + 0.1 * hash3(mod(floor(vW.xz * vec2(1.6, 0.6)), 289.0)).x; // ground motion cue
        float dist = length(cameraPosition - vW);
        vec3 r = hash3(mod(floor(vW.xz * 14.0), 289.0));
        vec3 facet = normalize(N + (r - 0.5) * 0.9);
        float glint = pow(max(dot(facet, H), 0.0), 220.0) * step(0.82, r.x);
        col += glint * 2.0 * (1.0 - ice) * (1.0 - smoothstep(12.0, 45.0, dist));
        col += pow(1.0 - max(dot(N, V), 0.0), 3.0) * vec3(0.18, 0.28, 0.45);
        col = mix(col, uFog, smoothstep(90.0, 245.0, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`
  });
}

export class Spray {
  constructor(scene, max = 600) {
    this.max = max; this.head = 0;
    const geo = new THREE.BufferGeometry();
    const attr = (name, size) => {
      const a = new THREE.BufferAttribute(new Float32Array(max * size), size).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, a);
      return a;
    };
    this.p = attr('position', 3); this.v = attr('aVel', 3); this.b = attr('aBirth', 1);
    this.b.array.fill(-10);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
      vertexShader: /* glsl */`
        attribute vec3 aVel; attribute float aBirth;
        uniform float uTime, uScale; varying float vA;
        void main() {
          float t = uTime - aBirth, life = 0.8;
          vec3 p = position + aVel * t + vec3(0.0, -4.5 * t * t, 0.0);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          vA = (t >= 0.0 && t < life) ? 1.0 - t / life : 0.0;
          gl_PointSize = vA > 0.0 ? min(13.0, (0.035 + t * 0.09) * uScale / -mv.z) : 0.0;
        }`,
      fragmentShader: /* glsl */`
        varying float vA;
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float a = smoothstep(0.5, 0.12, length(vec2(q.x * 1.25, q.y * 0.72))) * vA * 0.72;
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.72, 0.83, 1.0, a);
        }`
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  emit(pos, vel, count, time) {
    const p = this.p.array, v = this.v.array;
    for (let n = 0; n < count; n++) {
      const i = this.head, o = i * 3;
      p[o] = pos.x + (Math.random() - 0.5) * 0.3;
      p[o + 1] = pos.y + 0.05;
      p[o + 2] = pos.z + (Math.random() - 0.5) * 0.3;
      v[o] = vel.x + (Math.random() - 0.5) * 3;
      v[o + 1] = vel.y + Math.random() * 2;
      v[o + 2] = vel.z + (Math.random() - 0.5) * 3;
      this.b.array[i] = time;
      this.head = (i + 1) % this.max;
    }
    // full upload (17 KB): addUpdateRange would allocate an object per call
    if (count > 0) this.p.needsUpdate = this.v.needsUpdate = this.b.needsUpdate = true;
  }
}

export class Trail {
  constructor(scene, terrain, max = 400) {
    this.terrain = terrain; this.max = max; this.head = 0;
    this.live = false; this.px = 0; this.pz = 0;
    this.edge = new Float32Array(6);
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 12), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    const idx = [];
    for (let s = 0; s < max; s++) { const a = s * 4; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0x6f95c9, transparent: true, opacity: 0.38, depthWrite: false,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    }));
    this.mesh.frustumCulled = false;
    this.segments = 0;
    geo.setDrawRange(0, 0);
    scene.add(this.mesh);
  }

  lift() { this.live = false; }   // call while airborne

  // heading: radians, 0 = downhill (-z). width in metres (grows with edge angle).
  push(x, z, heading, width) {
    const dx = x - this.px, dz = z - this.pz;
    if (this.live && dx * dx + dz * dz < 0.16) return;
    const rx = Math.cos(heading) * width / 2, rz = Math.sin(heading) * width / 2;
    const a = this.pos.array, e = this.edge, o = this.head * 12;
    if (this.live) for (let k = 0; k < 6; k++) a[o + k] = e[k];
    e[0] = x - rx; e[2] = z - rz; e[3] = x + rx; e[5] = z + rz;
    e[1] = this.terrain.renderHeight(e[0], e[2]) + 0.04;
    e[4] = this.terrain.renderHeight(e[3], e[5]) + 0.04;
    if (this.live) {
      for (let k = 0; k < 6; k++) a[o + 6 + k] = e[k];
      this.pos.needsUpdate = true;
      this.head = (this.head + 1) % this.max;
      this.segments = Math.min(this.max, this.segments + 1);
      this.mesh.geometry.setDrawRange(0, this.segments * 6);
    }
    this.live = true; this.px = x; this.pz = z;
  }
}
