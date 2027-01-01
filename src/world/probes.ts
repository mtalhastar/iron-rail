import * as THREE from 'three';
import { RAPIER } from '../core/physics';

/**
 * Baked interior light. Every square metre inside a building gets a probe: how much sky it can see through doors, windows and
 * skylights, and how much of the ceiling lamp reaches it. Shaders read both from one small texture, so rooms fall off into real
 * darkness instead of taking full daylight through the roof. R = sky, G = lamp (scaled by west/east power).
 */
const N = 256, X0 = -128, Z0 = -128;
const data = new Uint8Array(N * N * 4).fill(255), map = new THREE.DataTexture(data, N, N);
map.magFilter = map.minFilter = THREE.LinearFilter;
export const PROBE = { map: { value: map as THREE.Texture }, lamp: { value: new THREE.Vector2(1, 1) }, box: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -1, -1)) }, top: { value: new Array(8).fill(0) } };

export function bakeProbes(world: RAPIER.World, rooms: { x: number; z: number; w: number; d: number; h: number; lamp: number; skylight: boolean }[]) {
  for (let i = 0; i < N * N; i++) { data[i * 4] = 255; data[i * 4 + 1] = 0; data[i * 4 + 2] = 0; }
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }), dirs: THREE.Vector3[] = [];
  for (let e = 0; e < 3; e++) for (let a = 0; a < 16; a++) { const el = [0.04, 0.2, 0.46][e], az = (a + e * 0.5) / 16 * Math.PI * 2; dirs.push(new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el))); }
  const free = (x: number, y: number, z: number, d: { x: number; y: number; z: number }, len: number) => { Object.assign(ray.origin, { x, y, z }); Object.assign(ray.dir, d); return !world.castRay(ray, len, true, undefined, undefined, undefined, undefined, c => !c.isSensor()); };
  rooms.slice(0, 8).forEach((r, i) => { PROBE.box.value[i].set(r.x, r.z, r.w / 2, r.d / 2); PROBE.top.value[i] = r.h; });
  for (const r of rooms) {
    const x0 = Math.ceil(r.x - r.w / 2 - X0), x1 = Math.floor(r.x + r.w / 2 - X0), z0 = Math.ceil(r.z - r.d / 2 - Z0), z1 = Math.floor(r.z + r.d / 2 - Z0), W = x1 - x0 + 1, D = z1 - z0 + 1;
    let sky = new Float32Array(W * D), lamp = new Float32Array(W * D);
    for (let k = 0; k < D; k++) for (let i = 0; i < W; i++) {
      const x = X0 + x0 + i, z = Z0 + z0 + k; let s = 0; for (const d of dirs) if (free(x, 1.45, z, d, 26)) s++;
      const ly = Math.min(r.h - 0.6, 5.2), v = new THREE.Vector3(r.x - x, ly - 1.2, r.z - z), L = v.length(); v.divideScalar(L);
      sky[k * W + i] = Math.min(1, s / dirs.length * 2.6 + (r.skylight && Math.abs(z - r.z) < r.d * 0.32 ? 0.2 : 0)); lamp[k * W + i] = r.lamp ? (free(x, 1.2, z, v, L - 0.4) ? 1 : 0.22) / (1 + L * L / 40) : 0;
    }
    for (let pass = 0; pass < 3; pass++) for (const src of [sky, lamp]) { // light bounces: neighbours share
      const o = src.slice(); for (let k = 0; k < D; k++) for (let i = 0; i < W; i++) { let t = 0, n = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const p = i + a, q = k + b; if (p >= 0 && q >= 0 && p < W && q < D) { t += o[q * W + p]; n++; } } src[k * W + i] = o[k * W + i] * 0.45 + t / n * 0.55; }
    }
    for (let k = -1; k <= D; k++) for (let i = -1; i <= W; i++) { // one texel of border so the wall itself does not blend with daylight
      const c = Math.min(W - 1, Math.max(0, i)), e = Math.min(D - 1, Math.max(0, k)), j = ((z0 + k) * N + x0 + i) * 4; data[j] = 255 * Math.min(1, sky[e * W + c]); data[j + 1] = 255 * Math.min(1, lamp[e * W + c]);
    }
  }
  map.needsUpdate = true;
}

const done = new WeakSet<THREE.Material>();
/** Make a lit material read the probes. Safe to call twice; keeps an existing onBeforeCompile. */
export function useProbes(m: THREE.Material) {
  if (done.has(m) || !((m as any).isMeshStandardMaterial || (m as any).isMeshLambertMaterial) || !(m as any).fog) return; done.add(m);
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m), k0 = key();
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r); s.uniforms.probeMap = PROBE.map; s.uniforms.probeLamp = PROBE.lamp; s.uniforms.probeBox = PROBE.box; s.uniforms.probeTop = PROBE.top;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D probeMap; uniform vec2 probeLamp; uniform vec4 probeBox[8]; uniform float probeTop[8];').replace('#include <aomap_fragment>', /* glsl */ `#include <aomap_fragment>
      #ifdef USE_FOG
      { vec3 pw = cameraPosition + vFogRay + inverseTransformDirection( normal, viewMatrix ) * 0.3; bool pIn = false;
        for ( int i = 0; i < 8; i++ ) if ( pw.y < probeTop[i] && abs( pw.x - probeBox[i].x ) < probeBox[i].z && abs( pw.z - probeBox[i].y ) < probeBox[i].w ) pIn = true;
        if ( pIn ) { vec4 pb = texture2D( probeMap, ( pw.xz + 128.5 ) / 256.0 );
          float sk = 0.26 + 0.74 * pb.r; reflectedLight.indirectDiffuse *= sk;
          #ifdef STANDARD
            reflectedLight.indirectSpecular *= sk * sk;
          #endif
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3( 1.0, 0.8, 0.52 ) * pb.g * mix( probeLamp.x, probeLamp.y, step( 0.0, pw.x ) ) * 1.25;
        } }
      #endif`);
  };
  m.customProgramCacheKey = () => k0 + '|probe'; m.needsUpdate = true;
}
export function probeScene(root: THREE.Object3D) { root.traverse(o => { const m = (o as THREE.Mesh).material; if (m) for (const x of Array.isArray(m) ? m : [m]) useProbes(x); }); }
