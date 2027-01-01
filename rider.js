import * as THREE from 'three';

// Low-poly articulated rider. Physics owns root transform; this rig only poses the mesh.
export class SnowboarderRig {
  constructor(scene) {
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.root.add(this.body);
    scene.add(this.root);

    const mat = (color, roughness = 0.82, metalness = 0) =>
      new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const red = mat(0xb51f25), redDark = mat(0x74151b), black = mat(0x151b26);
    const pants = mat(0x202a3a), boot = mat(0x292d35), white = mat(0xe7edf2);
    const glass = mat(0x172b3b, 0.22, 0.55), yellow = mat(0xf2c21b, 0.38, 0.12);
    const dark = mat(0x18202b, 0.45, 0.25);

    const sphere = (parent, x, y, z, sx, sy, sz, material) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), material);
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); parent.add(m); return m;
    };
    const segment = (parent, length, radius, material, y = -length / 2) => {
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, Math.max(0.02, length - radius * 2), 3, 7), material);
      m.position.y = y; parent.add(m); return m;
    };
    const joint = (parent, y, radius, material) => {
      const g = new THREE.Group(); g.position.y = y; parent.add(g);
      sphere(g, 0, 0, 0, radius, radius, radius, material); return g;
    };

    // Board is a separate visual object: its transform can be tuned independently of the torso.
    this.board = new THREE.Group(); this.board.position.y = 0.075; this.root.add(this.board);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.255, 0.045, 1.72), yellow);
    this.board.add(deck);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.018, 1.66), dark);
    base.position.y = -0.031; this.board.add(base);
    for (const z of [-0.43, 0.43]) {
      const binding = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.055, 0.22), black);
      binding.position.set(0, 0.045, z); this.board.add(binding);
    }
    for (const z of [-0.82, 0.82]) {
      const tip = sphere(this.board, 0, 0, z, 0.12, 0.025, 0.12, yellow);
    }

    this.pelvis = new THREE.Group(); this.pelvis.position.y = 0.88; this.body.add(this.pelvis);
    sphere(this.pelvis, 0, 0, 0, 0.24, 0.17, 0.31, pants);

    this.torso = new THREE.Group(); this.torso.position.y = 0.12; this.pelvis.add(this.torso);
    const jacket = new THREE.Mesh(new THREE.CapsuleGeometry(0.235, 0.34, 4, 10), red);
    jacket.scale.set(1, 1.05, 0.82); jacket.position.y = 0.28; this.torso.add(jacket);
    sphere(this.torso, 0, 0.42, -0.015, 0.245, 0.12, 0.29, redDark);

    this.head = new THREE.Group(); this.head.position.set(0, 0.66, -0.015); this.torso.add(this.head);
    sphere(this.head, 0, 0.04, 0, 0.17, 0.2, 0.17, mat(0xc89c82));
    sphere(this.head, 0, 0.16, 0, 0.19, 0.18, 0.19, white);
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.085, 0.055), glass);
    goggles.position.set(0, 0.075, -0.15); this.head.add(goggles);
    sphere(this.head, 0, -0.015, -0.14, 0.06, 0.035, 0.035, black);

    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.27, 0.48, 0); this.torso.add(shoulder);
      sphere(shoulder, 0, 0, 0, 0.13, 0.14, 0.14, red);
      segment(shoulder, 0.39, 0.095, red);
      const elbow = joint(shoulder, -0.36, 0.085, redDark);
      segment(elbow, 0.34, 0.072, red);
      const hand = joint(elbow, -0.32, 0.075, black);
      sphere(hand, 0, -0.035, -0.035, 0.09, 0.065, 0.11, black);
      this.arms.push({ shoulder, elbow, hand, side });
    }

    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(0, -0.08, side * 0.27); this.pelvis.add(hip);
      segment(hip, 0.37, 0.105, pants);
      const knee = joint(hip, -0.34, 0.09, pants);
      segment(knee, 0.34, 0.075, pants);
      const ankle = joint(knee, -0.32, 0.065, boot);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.13, 0.29), boot);
      shoe.position.set(0, -0.07, -0.045); ankle.add(shoe);
      this.legs.push({ hip, knee, ankle, side });
    }
  }

  update({ heading = 0, edge = 0, air = false, spin = 0, flip = 0, grab = 0, charge = 0, crash = 0 }) {
    const tuck = air ? 1 : charge;
    this.body.rotation.y = -(heading + spin);
    this.board.rotation.y = -(heading + spin);
    const bank = THREE.MathUtils.clamp(edge, -1, 1);
    this.pelvis.rotation.z = -bank * 0.28 + (crash > 0 ? 0.45 : 0);
    this.torso.rotation.z = -bank * 0.18 + (air ? -0.08 : 0);
    this.torso.rotation.x = air ? THREE.MathUtils.clamp(flip * 0.12, -0.65, 0.65) : -tuck * 0.18;
    this.head.rotation.x = -this.torso.rotation.x * 0.35;
    this.board.rotation.z = -bank * 0.12;
    this.board.rotation.x = air ? THREE.MathUtils.clamp(flip * 0.08, -0.5, 0.5) : 0;

    for (const arm of this.arms) {
      const s = arm.side;
      arm.shoulder.rotation.z = s * (-0.18 - bank * 0.18) + (air ? s * 0.25 : 0);
      arm.shoulder.rotation.x = air ? -0.45 - Math.min(grab, 0.6) * 0.3 : -0.12;
      arm.elbow.rotation.z = s * (0.12 + (air ? 0.28 : 0));
      arm.hand.rotation.x = grab > 0.12 ? -0.4 : 0;
    }
    for (const leg of this.legs) {
      leg.hip.rotation.x = -0.12 - tuck * 0.55 + (air ? 0.12 : 0);
      leg.knee.rotation.x = 0.18 + tuck * 0.72;
      leg.ankle.rotation.x = -leg.knee.rotation.x * 0.35;
    }
    if (crash > 0) {
      this.torso.rotation.z += 0.25;
      this.head.rotation.z = -0.2;
    } else this.head.rotation.z = 0;
  }
}
