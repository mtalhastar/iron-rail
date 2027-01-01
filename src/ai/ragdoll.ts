import * as THREE from 'three';

/** Points: 0 hipL 1 hipR 2 shoulderL 3 shoulderR 4 head 5 elbowL 6 handL 7 elbowR 8 handR 9 kneeL 10 footL 11 kneeR 12 footR */
const FROM = ['LeftUpLeg', 'RightUpLeg', 'LeftArm', 'RightArm', 'Head', 'LeftForeArm', 'LeftHand', 'RightForeArm', 'RightHand', 'LeftLeg', 'LeftFoot', 'RightLeg', 'RightFoot'];
const RAD = [0.12, 0.12, 0.12, 0.12, 0.11, 0.06, 0.05, 0.06, 0.05, 0.075, 0.07, 0.075, 0.07];
const LINKS = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2], [4, 2], [4, 3], [2, 5], [5, 6], [3, 7], [7, 8], [0, 9], [9, 10], [1, 11], [11, 12]];
/** Limbs may fold, but never past these fractions of full length, and the head never sinks into the chest. */
const MIN = [[0, 10, 0.62], [1, 12, 0.62], [2, 6, 0.55], [3, 8, 0.55], [4, 0, 0.94], [4, 1, 0.94], [9, 11, 0.5], [9, 2, 0.74], [11, 3, 0.74]];
const LIMBS: [string, number, number, boolean][] = [['LeftArm', 2, 5, true], ['LeftForeArm', 5, 6, true], ['RightArm', 3, 7, true], ['RightForeArm', 7, 8, true], ['LeftUpLeg', 0, 9, false], ['LeftLeg', 9, 10, false], ['RightUpLeg', 1, 11, false], ['RightLeg', 11, 12, false]];
const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), Q = new THREE.Quaternion(), P = new THREE.Quaternion(), M = new THREE.Matrix4();

/** Small Verlet ragdoll: 13 points and 16 sticks, one floor and one wall plane. Cheap enough for a dozen at once; stops itself when it settles. */
export class Ragdoll {
  private p: THREE.Vector3[]; private o: THREE.Vector3[]; private len: number[]; private min: number[];
  private rest = new Map<string, { q: THREE.Quaternion; dir: THREE.Vector3 }>(); private hip0 = new THREE.Matrix4(); private sh0 = new THREE.Matrix4(); private rootOff = new THREE.Vector3();
  private tip = new THREE.Vector3(); private t = 0; private acc = 0; done = false;
  constructor(private bones: Record<string, THREE.Bone>, private floorY: number, push: THREE.Vector3, hitY: number, private wall?: { n: THREE.Vector3; d: number }) {
    this.p = FROM.map(n => new THREE.Vector3().setFromMatrixPosition(bones[n].matrixWorld)); this.p[4].y += 0.09;
    this.len = LINKS.map(([a, b]) => this.p[a].distanceTo(this.p[b]));
    const full = (a: number, b: number) => { const m = LINKS.findIndex(l => l[1] === b); return m >= 0 ? this.len[m] + this.p[LINKS[m][0]].distanceTo(this.p[a]) : this.p[a].distanceTo(this.p[b]); };
    this.min = MIN.map(([a, b, f]) => (a === 9 && b === 11 ? 0.16 : full(a, b) * f));
    // The push lands where the bullet did and fades with height difference, so a leg shot sweeps the legs and a head shot snaps the head back
    this.o = this.p.map((v, i) => { const k = Math.exp(-(((v.y - hitY) / 0.38) ** 2)); return v.clone().addScaledVector(push, -(0.25 + k) / 60).add(A.set((Math.random() - 0.5) * 0.006, i === 9 || i === 11 ? 0.004 : 0, (Math.random() - 0.5) * 0.006)); });
    for (const n in bones) { const q = bones[n].getWorldQuaternion(new THREE.Quaternion()), l = LIMBS.find(x => x[0] === n); this.rest.set(n, { q, dir: l ? this.p[l[2]].clone().sub(this.p[l[1]]).normalize() : new THREE.Vector3() }); }
    this.frame(this.hip0, 0, 1); this.frame(this.sh0, 2, 3); this.hip0.invert(); this.sh0.invert();
    this.tip.copy(push).setY(0).normalize().add(A.subVectors(this.p[1], this.p[0]).normalize().multiplyScalar(Math.random() < 0.5 ? 0.8 : -0.8)).normalize();
    this.rootOff.setFromMatrixPosition(bones.Hips.matrixWorld).sub(this.mid(0, 1, A));
  }
  /** Random sprawl this body relaxes into: [thigh out, knee bend, upper arm angle, elbow bend] per side. Angles in the plane of the floor. */
  private sprawl = [0, 1].map(() => [0.08 + Math.random() * 0.3, Math.random() < 0.4 ? 0.5 + Math.random() * 0.5 : Math.random() * 0.2, -1.1 + Math.random() * 1.7, 0.2 + Math.random() * 0.9]);
  private up = new THREE.Vector3(); private side = new THREE.Vector3(); private nrm = new THREE.Vector3(); private aim3 = new THREE.Vector3();
  /** Ease point `i` toward `from` + `len` along the floor direction (along * cos + out * sin), resting at its own radius. */
  private lay(i: number, from: number, len: number, ang: number, out: number, k: number) {
    const t = this.aim3.copy(this.p[from]).addScaledVector(this.up, -Math.cos(ang) * len).addScaledVector(this.side, out * Math.sin(ang) * len); t.y = this.floorY + RAD[i];
    t.sub(this.p[i]).multiplyScalar(k); this.p[i].add(t); this.o[i].addScaledVector(t, 0.85); // mostly moved, not thrown
  }
  /** Muscles and joints the sticks do not model: the trunk goes flat on its back or front, then the limbs uncurl along the floor. */
  private relax() {
    const hipY = (this.p[0].y + this.p[1].y) / 2 - this.floorY, chestY = (this.p[2].y + this.p[3].y) / 2 - this.floorY;
    this.mid(2, 3, this.up).sub(this.mid(0, 1, B)); this.side.subVectors(this.p[0], this.p[1]); this.nrm.crossVectors(this.side, this.up).normalize();
    // Sitting up: carry the chest on over in the direction it already leans
    if (hipY < 0.4 && chestY > 0.26) { A.set(this.up.x, 0, this.up.z); if (A.lengthSq() < 0.01) A.copy(this.tip).setY(0); A.normalize(); for (const i of [2, 3, 4]) { this.p[i].addScaledVector(A, 0.0016); this.p[i].y -= 0.0012; } }
    if (hipY > 0.45 || chestY > 0.5) return;
    // Balanced on one side: roll onto whichever face is already lower
    const roll = Math.abs(this.side.y) / (this.side.length() || 1);
    if (roll > 0.3) { A.set(this.nrm.x, 0, this.nrm.z).normalize().multiplyScalar((this.nrm.y >= 0 ? -1 : 1) * Math.sign(this.side.y) * 0.0011); this.p[0].add(A); this.p[2].add(A); this.p[1].sub(A); this.p[3].sub(A); }
    this.up.y = 0; this.side.y = 0; if (this.up.lengthSq() < 0.02 || this.side.lengthSq() < 0.002) return;
    this.up.normalize(); this.side.addScaledVector(this.up, -this.side.dot(this.up)).normalize();
    const k = 0.07 * Math.min(1, this.calm += 1 / 40) * (1 - Math.min(1, roll * 1.1)), L = this.len;
    for (const [s, hip, knee, foot, sh, el, hand, l1, l2, a1, a2] of [[1, 0, 9, 10, 2, 5, 6, 12, 13, 8, 9], [-1, 1, 11, 12, 3, 7, 8, 14, 15, 10, 11]]) {
      const [thigh, bend, arm, elbow] = this.sprawl[s > 0 ? 0 : 1];
      this.lay(knee, hip, L[l1], thigh + bend * 0.6, s, k); this.lay(foot, knee, L[l2], thigh - bend * 0.7, s, k);
      this.lay(el, sh, L[a1], 1.5 + arm * 0.9, s, k * 0.8); this.lay(hand, el, L[a2], 1.5 + arm * 0.9 + (arm > -0.2 ? elbow : -elbow * 0.6), s, k * 0.8);
    }
  }
  private calm = 0;
  private mid(a: number, b: number, out: THREE.Vector3) { return out.addVectors(this.p[a], this.p[b]).multiplyScalar(0.5); }
  private frame(m: THREE.Matrix4, l: number, r: number) {
    const x = new THREE.Vector3().subVectors(this.p[r], this.p[l]).normalize(), y = this.mid(2, 3, new THREE.Vector3()).sub(this.mid(0, 1, B)); y.addScaledVector(x, -y.dot(x)).normalize();
    m.makeBasis(x, y, new THREE.Vector3().crossVectors(x, y));
  }
  private step() {
    const g = 9.8 / 3600;
    // Nobody balances on folded legs: tip the hips over until they are down, and let the legs slide out
    const high = this.p[0].y + this.p[1].y > (this.floorY + 0.21) * 2 && this.t > 0.12;
    if (high) { for (const i of [0, 1, 2, 3, 4]) this.p[i].addScaledVector(this.tip, i > 1 ? 0.0006 : 0.0009); for (const i of [9, 10, 11, 12]) this.p[i].addScaledVector(this.tip, -0.0009); this.p[0].y -= 0.0012; this.p[1].y -= 0.0012; }
    for (let i = 0; i < 13; i++) { const p = this.p[i], o = this.o[i], ground = p.y < this.floorY + RAD[i] + 0.01, f = ground ? (high ? 0.96 : 0.72) : 0.988; A.subVectors(p, o); o.copy(p); p.x += A.x * f; p.z += A.z * f; p.y += A.y * 0.988 - g; }
    if (this.t > 0.3) this.relax();
    for (let it = 0; it < 7; it++) {
      LINKS.forEach(([a, b], k) => this.pull(a, b, this.len[k], false)); MIN.forEach(([a, b], k) => this.pull(a, b, this.min[k], true));
      for (let i = 0; i < 13; i++) { const p = this.p[i], y = this.floorY + RAD[i]; if (p.y < y) p.y = y; if (this.wall) { const d = p.dot(this.wall.n) - this.wall.d - RAD[i]; if (d < 0) p.addScaledVector(this.wall.n, -d); } }
    }
  }
  private pull(a: number, b: number, l: number, minOnly: boolean) { A.subVectors(this.p[b], this.p[a]); const d = A.length() || 1e-4; if (minOnly && d >= l) return; A.multiplyScalar((d - l) / d * 0.5); this.p[a].add(A); this.p[b].sub(A); }
  private set(n: string, world: THREE.Quaternion) { const b = this.bones[n]; b.parent!.getWorldQuaternion(P); b.quaternion.copy(P.invert()).multiply(world); b.updateMatrixWorld(true); }

  update(dt: number) {
    if (this.done) return;
    this.t += dt; this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= 1 / 60) { this.step(); this.acc -= 1 / 60; }
    if (this.t > 3.2) this.done = true;
    const hq = new THREE.Quaternion(), sq = new THREE.Quaternion();
    this.frame(M, 0, 1); hq.setFromRotationMatrix(M.multiply(this.hip0)); this.frame(M, 2, 3); sq.setFromRotationMatrix(M.multiply(this.sh0));
    const hips = this.bones.Hips; C.copy(this.rootOff).applyQuaternion(hq).add(this.mid(0, 1, A)); hips.parent!.worldToLocal(C); hips.position.copy(C);
    const spin = (n: string, k: number) => { if (this.bones[n]) this.set(n, Q.copy(hq).slerp(sq, k).multiply(this.rest.get(n)!.q)); };
    spin('Hips', 0); spin('Pelvis', 0); spin('Spine0', 0.25); spin('Spine1', 0.6); spin('Spine2', 1); spin('Neck', 1); spin('LeftShoulder', 1); spin('RightShoulder', 1);
    A.copy(this.p[4]).sub(this.mid(2, 3, B)).normalize(); B.set(0, 1, 0).applyQuaternion(sq); this.set('Head', Q.setFromUnitVectors(B, A).multiply(sq).multiply(this.rest.get('Head')!.q));
    for (const [n, a, b, up] of LIMBS) { const r = this.rest.get(n)!, t = up ? sq : hq; B.copy(r.dir).applyQuaternion(t); A.subVectors(this.p[b], this.p[a]).normalize(); this.set(n, Q.setFromUnitVectors(B, A).multiply(t).multiply(r.q)); }
  }
}
