import * as THREE from 'three';
import { SUN_DIR } from './atmosphere';

export type Conditions = 'dusk' | 'night' | 'rain' | 'storm';
export interface Look { night: boolean; rain: boolean; top: number; hor: number; sun: number; sunI: number; hemiSky: number; hemiGnd: number; hemiI: number; fill: number; fog: number; fogD: number; env: number; lamp: number; exposure: number; /** Guards: how far they see, how far they hear, and how lit open ground is. */ sight: number; hearing: number; ambient: number; }
/** `storm` = night and rain. Dusk keeps the physical sky; the others use the painted dome below. */
export const LOOKS: Record<Conditions, Look> = {
  dusk: { night: false, rain: false, top: 0, hor: 0, sun: 0xffa35c, sunI: 4.8, hemiSky: 0xb4bfdc, hemiGnd: 0x74604a, hemiI: 1.5, fill: 0.7, fog: 0x8a7f84, fogD: 0.0026, env: 0.96, lamp: 1, exposure: 0.84, sight: 1, hearing: 1, ambient: 1 },
  rain: { night: false, rain: true, top: 0x4d565f, hor: 0x8d9296, sun: 0xd8d6d2, sunI: 0.75, hemiSky: 0xb6c0cc, hemiGnd: 0x5c5850, hemiI: 1.7, fill: 0.3, fog: 0x747a80, fogD: 0.0062, env: 0.9, lamp: 1.3, exposure: 0.86, sight: 0.82, hearing: 0.6, ambient: 0.86 },
  night: { night: true, rain: false, top: 0x060b18, hor: 0x1b2740, sun: 0xa9c2f2, sunI: 2.3, hemiSky: 0x5f7cb8, hemiGnd: 0x3a3d48, hemiI: 2.3, fill: 0.3, fog: 0x101828, fogD: 0.0034, env: 1.5, lamp: 1.9, exposure: 1.02, sight: 0.74, hearing: 1.05, ambient: 0.48 },
  storm: { night: true, rain: true, top: 0x070a10, hor: 0x1a212c, sun: 0x9fb2d0, sunI: 1.2, hemiSky: 0x64789c, hemiGnd: 0x383c44, hemiI: 2.6, fill: 0.3, fog: 0x121820, fogD: 0.0068, env: 1.6, lamp: 2, exposure: 1.05, sight: 0.66, hearing: 0.55, ambient: 0.44 },
};
export const MOON_DIR = new THREE.Vector3(-0.62, 0.62, 0.48).normalize();

/** Overcast or starry sky, cheap enough to draw everywhere. */
export function skyDome() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color() }, hor: { value: new THREE.Color() }, night: { value: 0 }, cloud: { value: 0 }, moon: { value: MOON_DIR }, flash: { value: 0 }, t: { value: 0 } },
    vertexShader: 'varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4( mat3( viewMatrix ) ) * vec4( position * 700.0, 1.0 ); gl_Position = p.xyww; gl_Position.z = p.w * 0.99999; }',
    fragmentShader: /* glsl */ `
      uniform vec3 top, hor, moon; uniform float night, cloud, flash, t; varying vec3 vD;
      float h( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
      float n( vec2 p ) { vec2 i = floor( p ), u = fract( p ); u = u * u * ( 3.0 - 2.0 * u ); return mix( mix( h( i ), h( i + vec2( 1, 0 ) ), u.x ), mix( h( i + vec2( 0, 1 ) ), h( i + vec2( 1, 1 ) ), u.x ), u.y ); }
      void main() {
        vec3 d = normalize( vD ); float up = max( d.y, 0.0 );
        vec3 c = mix( hor, top, pow( up, 0.45 ) );
        vec2 q = d.xz / ( up + 0.16 ) * 1.4 + t * 0.006;
        float f = n( q ) * 0.5 + n( q * 2.1 ) * 0.27 + n( q * 4.3 ) * 0.15 + n( q * 8.7 ) * 0.08;
        float cl = smoothstep( mix( 0.56, 0.2, cloud ), 0.8, f ) * smoothstep( 0.0, 0.12, up );
        if ( night > 0.5 ) {
          vec2 g = vec2( atan( d.z, d.x ) * 90.0, asin( clamp( d.y, -1.0, 1.0 ) ) * 90.0 ), id = floor( g ), o = fract( g ) - 0.5 - ( vec2( h( id ), h( id + 7.0 ) ) - 0.5 ) * 0.7;
          c += vec3( 0.8, 0.88, 1.0 ) * step( 0.965, h( id + 3.0 ) ) * smoothstep( 0.16, 0.0, length( o ) ) * smoothstep( 0.03, 0.3, up ) * ( 1.0 - cl ) * ( 1.0 - cloud ) * 0.75;
          float m = dot( d, moon ); c += vec3( 0.55, 0.66, 0.9 ) * ( pow( max( m, 0.0 ), 400.0 ) * 0.35 + pow( max( m, 0.0 ), 12.0 ) * 0.05 ) * ( 1.0 - cloud * 0.8 ); c = mix( c, vec3( 1.7, 1.75, 1.8 ), smoothstep( 0.99962, 0.9998, m ) * ( 1.0 - cloud ) );
        }
        c = mix( c, mix( hor * 1.25, top * 1.1, f ), cl * mix( 0.55, 0.85, cloud ) ) + flash * vec3( 0.5, 0.56, 0.7 ) * ( 0.3 + f );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), mat); m.frustumCulled = false; m.renderOrder = -10; m.visible = false; return m;
}

/** Falling streaks and ground splashes that follow the camera. Everything moves in the vertex shader; drops under a roof are dropped there too. */
export class Rain {
  mesh: THREE.LineSegments; splash: THREE.Points; private u: Record<string, { value: any }>;
  constructor(scene: THREE.Scene, roofs: { x: number; z: number; w: number; d: number; h: number }[], n = 3200) {
    const boxes = Array.from({ length: 10 }, (_, i) => { const r = roofs[i]; return r ? new THREE.Vector4(r.x, r.z, r.w / 2 + 0.3, r.d / 2 + 0.3) : new THREE.Vector4(0, 0, -1, -1); }), tops = Array.from({ length: 10 }, (_, i) => roofs[i]?.h ?? 0);
    this.u = { t: { value: 0 }, cam: { value: new THREE.Vector3() }, box: { value: boxes }, topY: { value: tops }, col: { value: new THREE.Color(0.62, 0.68, 0.76) }, px: { value: 1 } };
    const head = 'uniform float t, px; uniform vec3 cam; uniform vec4 box[10]; uniform float topY[10]; attribute vec4 seed; varying float vA;\nbool roofed( vec3 p ) { for ( int i = 0; i < 10; i++ ) if ( p.y < topY[i] + 0.3 && abs( p.x - box[i].x ) < box[i].z && abs( p.z - box[i].y ) < box[i].w ) return true; return false; }\n';
    const geo = (k: number, count: number) => { const p = new Float32Array(count * k * 3), s = new Float32Array(count * k * 4); for (let i = 0; i < count; i++) { const r = [Math.random(), Math.random(), Math.random(), Math.random()]; for (let j = 0; j < k; j++) { p[(i * k + j) * 3] = j; s.set(r, (i * k + j) * 4); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('seed', new THREE.BufferAttribute(s, 4)); return g; };
    const mat = (v: string, f: string) => new THREE.ShaderMaterial({ uniforms: this.u, transparent: true, depthWrite: false, vertexShader: head + v, fragmentShader: 'uniform vec3 col; varying float vA; void main() { ' + f + '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' });
    this.mesh = new THREE.LineSegments(geo(2, n), mat(`void main() {
      vec3 R = vec3( 15.0, 9.0, 15.0 ), p; vec2 wind = vec2( 1.7, 0.7 ); float v = 15.0 + seed.w * 5.0;
      p.y = cam.y - 4.0 + mod( seed.y * 14.0 - t * v - ( cam.y - 4.0 ), 14.0 ); p.xz = seed.xz * 30.0 + wind * t; p.xz = cam.xz - 15.0 + mod( p.xz - cam.xz + 15.0, 30.0 );
      vA = 0.3 * smoothstep( 0.4, 2.0, distance( p.xz, cam.xz ) ) * smoothstep( 15.0, 9.0, distance( p.xz, cam.xz ) ); if ( roofed( p ) || p.y < 0.0 ) vA = 0.0;
      p -= position.x * vec3( wind.x, -v, wind.y ) * 0.026; gl_Position = projectionMatrix * viewMatrix * vec4( p, 1.0 ); }`, 'if ( vA < 0.01 ) discard; gl_FragColor = vec4( col, vA );'));
    this.splash = new THREE.Points(geo(1, Math.round(n * 0.3)), mat(`void main() {
      float c = t * 2.6 + seed.w * 7.0, k = fract( c ), i = floor( c ); vec2 r = fract( seed.xz + vec2( i * 0.618, i * 0.382 ) ); vec3 p = vec3( cam.x + ( r.x - 0.5 ) * 22.0, 0.05, cam.z + ( r.y - 0.5 ) * 22.0 );
      vA = 0.5 * ( 1.0 - k ); if ( roofed( p ) ) vA = 0.0; vec4 m = viewMatrix * vec4( p, 1.0 ); gl_Position = projectionMatrix * m; gl_PointSize = px * ( 0.03 + k * 0.1 ) / max( 0.5, - m.z ); }`,
      'vec2 q = gl_PointCoord - 0.5; q.y *= 2.2; float d = length( q ) * 2.0; if ( d > 1.0 || vA < 0.01 ) discard; gl_FragColor = vec4( col, vA * smoothstep( 0.45, 0.85, d ) );'));
    for (const m of [this.mesh, this.splash]) { m.frustumCulled = false; m.renderOrder = 40; m.visible = false; scene.add(m); }
  }
  set(on: boolean, night: boolean, amount: number) { this.mesh.visible = on; this.splash.visible = on; const n = this.mesh.geometry.attributes.position.count; this.mesh.geometry.setDrawRange(0, Math.floor(n * amount / 2) * 2); (this.u.col.value as THREE.Color).setRGB(...(night ? [0.16, 0.19, 0.25] : [0.6, 0.65, 0.72]) as [number, number, number]); }
  update(dt: number, cam: THREE.PerspectiveCamera, h: number) { if (!this.mesh.visible) return; this.u.t.value += dt; (this.u.cam.value as THREE.Vector3).copy(cam.position); this.u.px.value = h / Math.tan(cam.fov * Math.PI / 360); }
}
export const lightDir = (l: Look) => (l.night ? MOON_DIR : l.rain ? MOON_DIR : SUN_DIR);
