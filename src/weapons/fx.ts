import * as THREE from 'three';

export type Surf = 'hard' | 'metal' | 'wood' | 'dirt';
const canvas = (n: number, draw: (g: CanvasRenderingContext2D) => void) => { const c = document.createElement('canvas'); c.width = c.height = n; draw(c.getContext('2d')!); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
const blob = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => { g.beginPath(); for (let i = 0; i <= 18; i++) { const a = i / 18 * 6.283, q = r * (0.8 + Math.random() * 0.36); g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.fill(); };
/** Blood on a surface: a core, droplets flung outwards, and thin streaks. */
const splatTex = () => canvas(128, g => { g.fillStyle = '#fff'; blob(g, 64, 64, 13 + Math.random() * 6); for (let i = 0; i < 34; i++) { const a = Math.random() * 6.283, d = 14 + Math.random() ** 1.6 * 46; blob(g, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, (1 - d / 66) * 5 + 0.7); } g.strokeStyle = '#fff'; for (let i = 0; i < 9; i++) { const a = Math.random() * 6.283, d = 20 + Math.random() * 30; g.lineWidth = 0.8 + Math.random() * 1.6; g.beginPath(); g.moveTo(64 + Math.cos(a) * 10, 64 + Math.sin(a) * 10); g.lineTo(64 + Math.cos(a) * d, 64 + Math.sin(a) * d); g.stroke(); } });
const poolTex = () => canvas(128, g => { g.fillStyle = '#fff'; g.filter = 'blur(1.5px)'; blob(g, 64, 64, 34); for (let i = 0; i < 7; i++) { const a = Math.random() * 6.283; blob(g, 64 + Math.cos(a) * 28, 64 + Math.sin(a) * 28, 10 + Math.random() * 13); } });
const smokeTex = () => canvas(64, g => { for (let i = 0; i < 26; i++) { const a = Math.random() * 6.283, d = Math.random() * 16, r = 8 + Math.random() * 10, x = 32 + Math.cos(a) * d, y = 32 + Math.sin(a) * d, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); } });
const holeTex = (s: Surf) => canvas(64, g => {
  const ring = s === 'metal' ? '150,150,150' : s === 'wood' ? '172,132,86' : '176,168,156', R = s === 'metal' ? 17 : 26, gr = g.createRadialGradient(32, 32, 3, 32, 32, R); gr.addColorStop(0, `rgba(${ring},.95)`); gr.addColorStop(0.55, `rgba(${ring},.5)`); gr.addColorStop(1, `rgba(${ring},0)`); g.fillStyle = gr; blob(g, 32, 32, R);
  if (s === 'hard') { g.strokeStyle = 'rgba(40,36,32,.75)'; g.lineWidth = 1; for (let i = 0; i < 6; i++) { const a = Math.random() * 6.283; g.beginPath(); g.moveTo(32, 32); g.lineTo(32 + Math.cos(a) * 15 + Math.random() * 5, 32 + Math.sin(a) * 15); g.lineTo(32 + Math.cos(a + 0.2) * 24, 32 + Math.sin(a + 0.2) * 24); g.stroke(); } }
  if (s === 'wood') { g.strokeStyle = 'rgba(70,46,24,.8)'; for (let i = 0; i < 9; i++) { g.lineWidth = 1; g.beginPath(); g.moveTo(26 + i * 1.5, 32); g.lineTo(26 + i * 1.5 + (Math.random() - 0.5) * 3, 12 + Math.random() * 14); g.moveTo(26 + i * 1.5, 32); g.lineTo(26 + i * 1.5, 40 + Math.random() * 14); g.stroke(); } }
  g.fillStyle = 'rgba(12,10,9,1)'; blob(g, 32, 32, s === 'dirt' ? 11 : 6.5);
});
const DUST: Record<Surf, number> = { hard: 0xb0a89c, metal: 0x8f9296, wood: 0xa98a62, dirt: 0x6e5a44 };

/** Pooled sparks, bullet holes, supersonic tracer streaks, impact dust/blood puffs, spinning brass casings,
 *  and physically dropped empty magazines during dry reloads. Exits in O(1) with zero GPU uploads when idle. */
export class Fx {
  private N = 220; private pos = new Float32Array(this.N * 3); private vel = new Float32Array(this.N * 3); private life = new Float32Array(this.N);
  private activeSparks = 0;
  private pts: THREE.Points;
  private holes: Record<Surf, { m: THREE.InstancedMesh; i: number }>;
  private stains: THREE.InstancedMesh[] = []; private stainI = 0; private pools: { m: THREE.InstancedMesh; at: THREE.Matrix4[]; t: number[]; i: number };
  private DN = 140; private dPos = new Float32Array(this.DN * 3).fill(9999); private dVel = new Float32Array(this.DN * 3); private dLife = new Float32Array(this.DN); private dI = 0; private drops!: THREE.Points; private activeDrops = 0;
  private tracers: { line: THREE.Line; arr: Float32Array; t: number }[] = []; private trIdx = 0; private activeTracers = 0;
  private puffs: { mesh: THREE.Sprite; mat: THREE.SpriteMaterial; t: number; maxT: number; vy: number; s0: number; s1: number; a: number; vel: THREE.Vector3 }[] = []; private pfIdx = 0; private activePuffs = 0;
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

    const decal = (tex: THREE.Texture, n: number, size: number, o: THREE.MeshStandardMaterialParameters) => {
      const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, ...o }), n);
      m.count = 0; m.frustumCulled = false; m.receiveShadow = true; m.renderOrder = 2; scene.add(m); return m;
    };
    this.holes = Object.fromEntries((['hard', 'metal', 'wood', 'dirt'] as Surf[]).map(k => [k, { m: decal(holeTex(k), 40, k === 'dirt' ? 0.16 : 0.12, { roughness: 0.9 }), i: 0 }])) as unknown as typeof this.holes;
    for (let i = 0; i < 3; i++) this.stains.push(decal(splatTex(), 26, 1, { color: 0x4a0504, roughness: 0.38 }));
    this.pools = { m: decal(poolTex(), 18, 1, { color: 0x3a0403, roughness: 0.16 }), at: Array.from({ length: 18 }, () => new THREE.Matrix4()), t: new Array(18).fill(99), i: 0 };
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(this.dPos, 3));
    this.drops = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0x5c0806, size: 0.026, sizeAttenuation: true, depthWrite: false, transparent: true, opacity: 0.9 })); this.drops.frustumCulled = false; scene.add(this.drops);

    const trMat = new THREE.LineBasicMaterial({ color: 0xffe6a3, transparent: true, opacity: 0.72, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 14; i++) {
      const arr = new Float32Array(6), tg = new THREE.BufferGeometry();
      tg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const line = new THREE.Line(tg, trMat); line.visible = false; line.frustumCulled = false; scene.add(line);
      this.tracers.push({ line, arr, t: 0 });
    }

    const pf = smokeTex();
    for (let i = 0; i < 34; i++) {
      const pm = new THREE.SpriteMaterial({ map: pf, color: 0xa89f92, transparent: true, opacity: 0, depthWrite: false, rotation: Math.random() * 6.28 });
      const mesh = new THREE.Sprite(pm); mesh.visible = false; scene.add(mesh);
      this.puffs.push({ mesh, mat: pm, t: 0, maxT: 0.35, vy: 0.4, s0: 0.2, s1: 0.6, a: 0.4, vel: new THREE.Vector3() });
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

  private cloud(at: THREE.Vector3, vel: THREE.Vector3, color: number, a: number, s0: number, s1: number, T: number, vy: number) {
    const p = this.puffs[this.pfIdx++ % this.puffs.length]; if (p.t <= 0) this.activePuffs++;
    p.t = p.maxT = T; p.vy = vy; p.s0 = s0; p.s1 = s1; p.a = a; p.vel.copy(vel); p.mat.color.setHex(color); p.mat.opacity = a; p.mesh.position.copy(at); p.mesh.scale.setScalar(s0); p.mesh.visible = true;
  }
  /** Bullet strike on the world: dust in the surface's colour, a matching hole, and sparks only where there is something to spark. */
  impact(at: THREE.Vector3, n: THREE.Vector3, s: Surf) {
    const v = this.lookTmp.copy(n).multiplyScalar(s === 'dirt' ? 1.4 : 0.9);
    if (s !== 'metal') { this.cloud(at, v, DUST[s], s === 'dirt' ? 0.7 : 0.55, 0.12, s === 'dirt' ? 0.95 : 0.7, 0.55 + Math.random() * 0.25, s === 'dirt' ? 0.8 : 0.25); this.sparks(at, n, 1); } else { this.sparks(at, n, 9); this.cloud(at, v, DUST[s], 0.25, 0.08, 0.35, 0.35, 0.3); }
    this.hole(at, n, s);
  }
  /** Big distant explosion for the ending: fire that turns to black smoke. */
  fireball(at: THREE.Vector3) { for (let i = 0; i < 9; i++) { this.lookTmp.set((Math.random() - 0.5) * 16, 6 + Math.random() * 12, (Math.random() - 0.5) * 16); this.cloud(at, this.lookTmp, i < 5 ? 0xffa040 : 0x2a2624, 0.95, 2, i < 5 ? 11 : 16, 1.2 + Math.random() * 1.6, 3); } }
  /** A little smoke off the muzzle, drifting forward and up. */
  smoke(at: THREE.Vector3, dir: THREE.Vector3, k = 1) { this.lookTmp.copy(dir).multiplyScalar(1.3); this.cloud(at, this.lookTmp, 0xb9b6b0, 0.16 * k, 0.07, 0.55 * k, 0.8 + Math.random() * 0.4, 0.32); }

  /** Entry mist and droplets. `dir` is the way the round (or blade) travels; most of it leaves the far side. */
  blood(at: THREE.Vector3, dir: THREE.Vector3, k = 1) {
    this.lookTmp.copy(dir).multiplyScalar(0.7); this.cloud(at, this.lookTmp, 0x6a0c08, 0.5, 0.08, 0.34 * k, 0.3, -0.1);
    for (let q = 0, n = Math.round(9 * k); q < n; q++) {
      const i = this.dI++ % this.DN, j = i * 3, back = q % 4 === 0 ? -0.6 : 1; if (this.dLife[i] <= 0) this.activeDrops++; this.dLife[i] = 0.4 + Math.random() * 0.35;
      this.dPos[j] = at.x; this.dPos[j + 1] = at.y; this.dPos[j + 2] = at.z; const s = (0.8 + Math.random() * 2.4) * back;
      this.dVel[j] = dir.x * s + (Math.random() - 0.5) * 1.3; this.dVel[j + 1] = dir.y * s + Math.random() * 1.3; this.dVel[j + 2] = dir.z * s + (Math.random() - 0.5) * 1.3;
    }
  }
  private decalAt(out: THREE.Matrix4, at: THREE.Vector3, n: THREE.Vector3, size: number, off: number) { this.cQ.setFromUnitVectors(this.cV.set(0, 0, 1), n).multiply(new THREE.Quaternion().setFromAxisAngle(this.cV, Math.random() * 6.283)); return out.compose(this.cV.copy(at).addScaledVector(n, off), this.cQ, new THREE.Vector3(size, size, size)); }
  splat(at: THREE.Vector3, n: THREE.Vector3, size = 0.4) { const i = this.stainI++, m = this.stains[i % 3], q = Math.floor(i / 3) % 26; m.setMatrixAt(q, this.decalAt(this.cM, at, n, size, (n.y > 0.7 ? 0.026 : 0.008) + (i % 7) * 0.0008)); m.count = Math.min(26, Math.max(m.count, q + 1)); m.instanceMatrix.needsUpdate = true; }
  /** Slowly spreading pool under a body. */
  pool(at: THREE.Vector3) { const p = this.pools, i = p.i++ % 18; this.decalAt(p.at[i], at, new THREE.Vector3(0, 1, 0), 1, 0.046); p.t[i] = 0; p.m.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); p.m.count = Math.max(p.m.count, i + 1); }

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

  hole(at: THREE.Vector3, normal: THREE.Vector3, s: Surf = 'hard') { const h = this.holes[s], i = h.i++ % 40; h.m.setMatrixAt(i, this.decalAt(this.cM, at, normal, 0.8 + Math.random() * 0.5, normal.y > 0.7 ? 0.022 : 0.006)); h.m.count = Math.min(40, Math.max(h.m.count, i + 1)); h.m.instanceMatrix.needsUpdate = true; }

  reset() {
    for (const h of Object.values(this.holes)) { h.m.count = 0; h.i = 0; } for (const m of this.stains) m.count = 0; this.stainI = 0; this.pools.m.count = 0; this.pools.i = 0; this.pools.t.fill(99);
    this.dLife.fill(0); this.dPos.fill(9999); this.activeDrops = 0; (this.drops.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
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
    if (this.activeDrops > 0) {
      let alive = 0;
      for (let i = 0; i < this.DN; i++) { if (this.dLife[i] <= 0) continue; this.dLife[i] -= dt; const j = i * 3; if (this.dLife[i] <= 0) { this.dPos[j] = 9999; continue; } alive++; this.dVel[j + 1] -= 9.8 * dt; this.dPos[j] += this.dVel[j] * dt; this.dPos[j + 1] += this.dVel[j + 1] * dt; this.dPos[j + 2] += this.dVel[j + 2] * dt; }
      this.activeDrops = alive; (this.drops.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    for (let i = 0; i < 18; i++) { const p = this.pools; if (p.t[i] >= 9) continue; p.t[i] += dt; const k = 0.95 * (1 - Math.exp(-p.t[i] / 2.6)); this.cM.copy(p.at[i]).scale(this.cV.set(k, k, k)); p.m.setMatrixAt(i, this.cM); p.m.instanceMatrix.needsUpdate = true; }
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
        p.mesh.position.addScaledVector(p.vel, dt); p.vel.multiplyScalar(Math.max(0, 1 - dt * 5)); p.mesh.position.y += p.vy * dt; p.mesh.scale.setScalar(p.s0 + (p.s1 - p.s0) * (1 - (1 - k) ** 2.4)); p.mat.opacity = (1 - k) * p.a;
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
