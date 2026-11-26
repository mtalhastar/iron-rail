import * as THREE from 'three';

/** Pooled sparks (Points) and bullet holes. */
export class Fx {
  private N = 200; private pos = new Float32Array(this.N * 3); private vel = new Float32Array(this.N * 3); private life = new Float32Array(this.N);
  private pts: THREE.Points;
  private holes: THREE.Mesh[] = []; private holeIdx = 0;
  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffc060, size: 0.06, sizeAttenuation: true, depthWrite: false }));
    this.pts.frustumCulled = false; scene.add(this.pts);
    this.pos.fill(9999);
    const geo = new THREE.CircleGeometry(0.04, 8), mat = new THREE.MeshBasicMaterial({ color: 0x111111, polygonOffset: true, polygonOffsetFactor: -4 });
    for (let i = 0; i < 80; i++) { const m = new THREE.Mesh(geo, mat); m.visible = false; scene.add(m); this.holes.push(m); }
  }
  sparks(at: THREE.Vector3, normal: THREE.Vector3, count = 8) {
    let n = 0;
    for (let i = 0; i < this.N && n < count; i++) if (this.life[i] <= 0) {
      this.life[i] = 0.25 + Math.random() * 0.2; n++;
      this.pos.set([at.x, at.y, at.z], i * 3);
      this.vel.set([normal.x * 3 + (Math.random() - .5) * 3, normal.y * 3 + Math.random() * 2, normal.z * 3 + (Math.random() - .5) * 3], i * 3);
    }
  }
  hole(at: THREE.Vector3, normal: THREE.Vector3) {
    const m = this.holes[this.holeIdx++ % this.holes.length];
    m.visible = true; m.position.copy(at).addScaledVector(normal, 0.005);
    m.lookAt(at.clone().add(normal));
  }
  update(dt: number) {
    for (let i = 0; i < this.N; i++) {
      if (this.life[i] <= 0) { this.pos[i * 3] = 9999; continue; }
      this.life[i] -= dt; this.vel[i * 3 + 1] -= 12 * dt;
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt;
    }
    (this.pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
}
