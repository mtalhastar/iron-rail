import * as THREE from 'three';

/** Pooled sparks, bullet holes, supersonic tracer streaks, impact dust/blood puffs, spinning brass casings,
 *  and physically dropped empty magazines during dry reloads. Exits in O(1) with zero GPU uploads when idle. */
export class Fx {
  private N = 220; private pos = new Float32Array(this.N * 3); private vel = new Float32Array(this.N * 3); private life = new Float32Array(this.N);
  private activeSparks = 0;
  private pts: THREE.Points;
  private holes: THREE.Mesh[] = []; private holeIdx = 0;
  private tracers: { line: THREE.Line; arr: Float32Array; t: number }[] = []; private trIdx = 0; private activeTracers = 0;
  private puffs: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; maxT: number; vy: number }[] = []; private pfIdx = 0; private activePuffs = 0;
  private casings: THREE.InstancedMesh;
  private cPos = new Float32Array(28 * 3); private cVel = new Float32Array(28 * 3); private cRot = new Float32Array(28 * 3); private cLife = new Float32Array(28);
  private cIdx = 0; private activeCasings = 0;

  // Dropped empty magazines on dry/speed reloads
  private mags: THREE.InstancedMesh;
  private mPos = new Float32Array(8 * 3); private mVel = new Float32Array(8 * 3); private mRot = new Float32Array(8 * 3); private mLife = new Float32Array(8);
  private mIdx = 0; private activeMags = 0;

  private lookTmp = new THREE.Vector3(); private cM = new THREE.Matrix4(); private cQ = new THREE.Quaternion(); private cE = new THREE.Euler(); private cV = new THREE.Vector3(); private cS = new THREE.Vector3(1, 1, 1);

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffc868, size: 0.065, sizeAttenuation: true, depthWrite: false }));
    this.pts.frustumCulled = false; scene.add(this.pts);
    this.pos.fill(9999);

    const geo = new THREE.CircleGeometry(0.04, 8), mat = new THREE.MeshBasicMaterial({ color: 0x111111, polygonOffset: true, polygonOffsetFactor: -4 });
    for (let i = 0; i < 90; i++) { const m = new THREE.Mesh(geo, mat); m.visible = false; scene.add(m); this.holes.push(m); }

    const trMat = new THREE.LineBasicMaterial({ color: 0xffe6a3, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 14; i++) {
      const arr = new Float32Array(6), tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const line = new THREE.Line(tg, trMat); line.visible = false; line.frustumCulled = false; scene.add(line);
      this.tracers.push({ line, arr, t: 0 });
    }

    const pfGeo = new THREE.SphereGeometry(0.12, 7, 5);
    for (let i = 0; i < 24; i++) {
      const pm = new THREE.MeshBasicMaterial({ color: 0xa89f92, transparent: true, opacity: 0, depthWrite: false });
      const mesh = new THREE.Mesh(pfGeo, pm); mesh.visible = false; scene.add(mesh);
      this.puffs.push({ mesh, mat: pm, t: 0, maxT: 0.35, vy: 0.4 });
    }

    const brassGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.024, 8).rotateZ(Math.PI / 2);
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xd8a848, metalness: 0.88, roughness: 0.25 });
    this.casings = new THREE.InstancedMesh(brassGeo, brassMat, 28);
    this.casings.frustumCulled = false;
    this.cM.makeScale(0, 0, 0);
    for (let i = 0; i < 28; i++) this.casings.setMatrixAt(i, this.cM);
    scene.add(this.casings);

    const magGeo = new THREE.BoxGeometry(0.026, 0.14, 0.058);
    const magMat = new THREE.MeshStandardMaterial({ color: 0x24272b, metalness: 0.8, roughness: 0.36 });
    this.mags = new THREE.InstancedMesh(magGeo, magMat, 8);
    this.mags.frustumCulled = false;
    for (let i = 0; i < 8; i++) this.mags.setMatrixAt(i, this.cM);
    scene.add(this.mags);
  }

  sparks(at: THREE.Vector3, normal: THREE.Vector3, count = 8) {
    let n = 0;
    for (let i = 0; i < this.N && n < count; i++) if (this.life[i] <= 0) {
      this.life[i] = 0.22 + Math.random() * 0.2; n++; this.activeSparks++;
      const j = i * 3;
      this.pos[j] = at.x; this.pos[j + 1] = at.y; this.pos[j + 2] = at.z;
      this.vel[j] = normal.x * 3.2 + (Math.random() - 0.5) * 3.4;
      this.vel[j + 1] = normal.y * 3.2 + Math.random() * 2.4;
      this.vel[j + 2] = normal.z * 3.2 + (Math.random() - 0.5) * 3.4;
    }
  }

  puff(at: THREE.Vector3, normal: THREE.Vector3, blood = false) {
    const p = this.puffs[this.pfIdx++ % this.puffs.length];
    if (p.t <= 0) this.activePuffs++;
    p.maxT = blood ? 0.3 : 0.42; p.t = p.maxT; p.vy = blood ? 0.14 : 0.55;
    p.mat.color.setHex(blood ? 0x881414 : 0x9c9284); p.mat.opacity = blood ? 0.62 : 0.34;
    p.mesh.position.copy(at).addScaledVector(normal, 0.05); p.mesh.scale.setScalar(blood ? 0.72 : 0.85); p.mesh.visible = true;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3, suppressed = false) {
    const tr = this.tracers[this.trIdx++ % this.tracers.length];
    if (tr.t <= 0) this.activeTracers++;
    const a = tr.arr;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, len = Math.hypot(dx, dy, dz) || 1;
    const s0 = Math.min(len * 0.2, 1.4) / len;
    a[0] = from.x + dx * s0; a[1] = from.y + dy * s0; a[2] = from.z + dz * s0;
    a[3] = to.x; a[4] = to.y; a[5] = to.z;
    (tr.line.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    tr.line.visible = true; tr.t = suppressed ? 0.028 : 0.055;
  }

  casing(at: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3) {
    const i = this.cIdx++ % 28, j = i * 3;
    if (this.cLife[i] <= 0) this.activeCasings++;
    this.cLife[i] = 0.65;
    this.cPos[j] = at.x; this.cPos[j + 1] = at.y; this.cPos[j + 2] = at.z;
    const rv = 1.7 + Math.random() * 0.9, uv = 1.4 + Math.random() * 0.8;
    this.cVel[j] = right.x * rv + up.x * uv; this.cVel[j + 1] = right.y * rv + up.y * uv; this.cVel[j + 2] = right.z * rv + up.z * uv;
    this.cRot[j] = Math.random() * 6; this.cRot[j + 1] = Math.random() * 6; this.cRot[j + 2] = Math.random() * 6;
  }

  /** Physically drop a tumbling empty magazine from the magwell toward the ground during empty reloads. */
  dropMag(at: THREE.Vector3, right: THREE.Vector3, floorY: number) {
    const i = this.mIdx++ % 8, j = i * 3;
    if (this.mLife[i] <= 0) this.activeMags++;
    this.mLife[i] = 2.8;
    this.mPos[j] = at.x; this.mPos[j + 1] = Math.max(floorY + 0.1, at.y); this.mPos[j + 2] = at.z;
    this.mVel[j] = right.x * (0.25 + Math.random() * 0.35);
    this.mVel[j + 1] = -0.7;
    this.mVel[j + 2] = right.z * (0.25 + Math.random() * 0.35);
    this.mRot[j] = Math.random() * 3; this.mRot[j + 1] = Math.random() * 6; this.mRot[j + 2] = floorY;
  }

  hole(at: THREE.Vector3, normal: THREE.Vector3) {
    const m = this.holes[this.holeIdx++ % this.holes.length];
    m.visible = true; m.position.copy(at).addScaledVector(normal, 0.005);
    this.lookTmp.copy(at).add(normal);
    m.lookAt(this.lookTmp);
  }

  reset() {
    for (const h of this.holes) h.visible = false;
    this.life.fill(0); this.pos.fill(9999); this.activeSparks = 0;
    (this.pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    for (const tr of this.tracers) { tr.t = 0; tr.line.visible = false; } this.activeTracers = 0;
    for (const p of this.puffs) { p.t = 0; p.mesh.visible = false; } this.activePuffs = 0;
    this.cLife.fill(0); this.activeCasings = 0;
    this.mLife.fill(0); this.activeMags = 0;
    this.cM.makeScale(0, 0, 0);
    for (let i = 0; i < 28; i++) this.casings.setMatrixAt(i, this.cM);
    this.casings.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 8; i++) this.mags.setMatrixAt(i, this.cM);
    this.mags.instanceMatrix.needsUpdate = true;
  }

  update(dt: number) {
    if (this.activeSparks > 0) {
      let alive = 0;
      for (let i = 0; i < this.N; i++) {
        if (this.life[i] <= 0) continue;
        this.life[i] -= dt;
        const j = i * 3;
        if (this.life[i] <= 0) { this.pos[j] = 9999; continue; }
        alive++;
        this.vel[j + 1] -= 12 * dt;
        this.pos[j] += this.vel[j] * dt; this.pos[j + 1] += this.vel[j + 1] * dt; this.pos[j + 2] += this.vel[j + 2] * dt;
      }
      this.activeSparks = alive;
      (this.pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    if (this.activeTracers > 0) {
      let alive = 0;
      for (const tr of this.tracers) if (tr.t > 0) { tr.t -= dt; if (tr.t <= 0) tr.line.visible = false; else alive++; }
      this.activeTracers = alive;
    }
    if (this.activePuffs > 0) {
      let alive = 0;
      for (const p of this.puffs) if (p.t > 0) {
        p.t -= dt;
        if (p.t <= 0) { p.mesh.visible = false; continue; }
        alive++;
        const k = 1 - p.t / p.maxT;
        p.mesh.position.y += p.vy * dt; p.mesh.scale.setScalar(0.75 + k * 2.1); p.mat.opacity = (1 - k) * 0.38;
      }
      this.activePuffs = alive;
    }
    if (this.activeCasings > 0) {
      let alive = 0;
      for (let i = 0; i < 28; i++) {
        if (this.cLife[i] <= 0) continue;
        this.cLife[i] -= dt;
        const j = i * 3;
        if (this.cLife[i] <= 0) { this.cM.makeScale(0, 0, 0); this.casings.setMatrixAt(i, this.cM); continue; }
        alive++;
        this.cVel[j + 1] -= 9.8 * dt;
        this.cPos[j] += this.cVel[j] * dt; this.cPos[j + 1] += this.cVel[j + 1] * dt; this.cPos[j + 2] += this.cVel[j + 2] * dt;
        this.cRot[j] += 18 * dt; this.cRot[j + 1] += 14 * dt;
        this.cQ.setFromEuler(this.cE.set(this.cRot[j], this.cRot[j + 1], this.cRot[j + 2]));
        this.cM.compose(this.cV.set(this.cPos[j], this.cPos[j + 1], this.cPos[j + 2]), this.cQ, this.cS);
        this.casings.setMatrixAt(i, this.cM);
      }
      this.activeCasings = alive;
      this.casings.instanceMatrix.needsUpdate = true;
    }
    if (this.activeMags > 0) {
      let alive = 0;
      for (let i = 0; i < 8; i++) {
        if (this.mLife[i] <= 0) continue;
        this.mLife[i] -= dt;
        const j = i * 3, floorY = this.mRot[j + 2] + 0.025;
        if (this.mLife[i] <= 0) { this.cM.makeScale(0, 0, 0); this.mags.setMatrixAt(i, this.cM); continue; }
        alive++;
        if (this.mPos[j + 1] > floorY || this.mVel[j + 1] > 0) {
          this.mVel[j + 1] -= 11.5 * dt;
          this.mPos[j] += this.mVel[j] * dt;
          this.mPos[j + 1] += this.mVel[j + 1] * dt;
          this.mPos[j + 2] += this.mVel[j + 2] * dt;
          this.mRot[j] += 9 * dt; this.mRot[j + 1] += 6 * dt;
          if (this.mPos[j + 1] <= floorY) {
            this.mPos[j + 1] = floorY;
            this.mVel[j + 1] = Math.abs(this.mVel[j + 1]) > 1.2 ? -this.mVel[j + 1] * 0.25 : 0;
            this.mVel[j] *= 0.4; this.mVel[j + 2] *= 0.4;
          }
        }
        this.cQ.setFromEuler(this.cE.set(Math.PI * 0.5 + Math.sin(this.mRot[j]) * 0.2, this.mRot[j + 1], 0));
        this.cM.compose(this.cV.set(this.mPos[j], this.mPos[j + 1], this.mPos[j + 2]), this.cQ, this.cS);
        this.mags.setMatrixAt(i, this.cM);
      }
      this.activeMags = alive;
      this.mags.instanceMatrix.needsUpdate = true;
    }
  }
}
