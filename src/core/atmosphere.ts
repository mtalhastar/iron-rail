import * as THREE from 'three';

/** Low golden-hour sun shared by the sky, the shadow light and the fog glow. */
export const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(82), THREE.MathUtils.degToRad(235));

/**
 * Replaces three's flat distance fog for every material: haze pools near the ground, thins with height,
 * and warms up toward the sun. Import before any material compiles (render.ts does).
 */
const f = (n: number) => n.toFixed(5);
THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogRay;
#endif`;
THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogRay = mvPosition.xyz * mat3( viewMatrix );
#endif`;
THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogRay;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float fogLen = length( vFogRay );
  #ifdef FOG_EXP2
    float fogK = 0.03 * vFogRay.y;
    float fogH = abs( fogK ) > 0.001 ? ( 1.0 - exp( - fogK ) ) / fogK : 1.0;
    float fogFactor = 1.0 - exp( - fogDensity * fogLen * exp( - 0.03 * max( 0.0, cameraPosition.y ) ) * clamp( fogH, 0.0, 4.0 ) );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float fogSun = max( 0.0, dot( vFogRay / max( 0.001, fogLen ), vec3( ${f(SUN_DIR.x)}, ${f(SUN_DIR.y)}, ${f(SUN_DIR.z)} ) ) );
  vec3 fogTint = fogColor + vec3( 0.5, 0.2, 0.03 ) * ( pow( fogSun, 4.0 ) * 0.45 + pow( fogSun, 24.0 ) * 0.4 ) * smoothstep( 0.05, 0.22, fogColor.r - fogColor.b * 0.55 );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, clamp( fogFactor, 0.0, 1.0 ) );
#endif`;

/** Caps the sky's HDR range. The raw sun is hundreds of times brighter than the scene, which bloomed over the gun and chromed every metal. */
export function tameSky(mat: THREE.ShaderMaterial, max: number) {
  mat.fragmentShader = mat.fragmentShader.replace(/gl_FragColor\s*=\s*vec4\(\s*texColor\s*,\s*1\.0\s*\);/, `float skyL = max( texColor.r, max( texColor.g, texColor.b ) );
    texColor *= ${f(max)} / max( skyL, ${f(max)} );
    texColor = mix( texColor, texColor * vec3( 1.16, 0.93, 0.78 ), 0.75 * smoothstep( 0.45, 0.0, normalize( vWorldPosition - cameraPosition ).y ) );
    gl_FragColor = vec4( texColor, 1.0 );`);
}

const NOISE = /* glsl */ `
varying vec2 vMacroP;
float mHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
float mNoise( vec2 p ) {
  vec2 i = floor( p ), u = fract( p ); u = u * u * ( 3.0 - 2.0 * u );
  return mix( mix( mHash( i ), mHash( i + vec2( 1, 0 ) ), u.x ), mix( mHash( i + vec2( 0, 1 ) ), mHash( i + vec2( 1, 1 ) ), u.x ), u.y );
}`;

/** Breaks up ground tiling: a second texture scale, large worn/dusty patches, and damp spots that catch the sky (`wet` 0..1).
 *  `ragged` patches (dirt, grass, gravel) get eroded borders; their geometry carries `aHalf`, the patch half-size. */
/** 0 dry .. 1 raining: fills the puddles and darkens the ground. */
export const WET = { value: 0 };
export function groundDetail(mat: THREE.MeshStandardMaterial, wet: number, ragged: boolean) {
  mat.onBeforeCompile = s => {
    s.uniforms.uRain = WET;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vMacroP;${ragged ? '\nattribute vec2 aHalf; varying vec2 vEdge;' : ''}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMacroP = ( modelMatrix * vec4( position, 1.0 ) ).xz;' + (ragged ? '\nvEdge = aHalf - abs( position.xz );' : ''));
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uRain;\n${NOISE}${ragged ? '\nvarying vec2 vEdge;' : ''}`)
      .replace('#include <map_fragment>', /* glsl */ `${ragged ? 'if ( min( vEdge.x, vEdge.y ) < 0.1 + 1.5 * mNoise( vMacroP * 0.8 ) + 0.5 * mNoise( vMacroP * 4.0 ) ) discard;' : ''}
        #include <map_fragment>
        float mBig = mNoise( vMacroP * 0.045 ) * 0.6 + mNoise( vMacroP * 0.17 ) * 0.3 + mNoise( vMacroP * 0.7 ) * 0.1;
        diffuseColor.rgb = mix( diffuseColor.rgb, texture2D( map, vMapUv * 0.27 + 0.31 ).rgb * diffuse, 0.42 );
        diffuseColor.rgb *= mix( vec3( 0.7, 0.72, 0.76 ), vec3( 1.2, 1.14, 1.04 ), smoothstep( 0.28, 0.74, mBig ) );
        float mWet = ${f(wet)} * smoothstep( 0.36, 0.25, mBig );
        float mPud = mNoise( vMacroP * 0.23 + 9.0 ) * 0.65 + mNoise( vMacroP * 0.9 ) * 0.35;
        mWet = max( mWet, uRain * ( 0.42 + 0.58 * smoothstep( 0.52, 0.62, mPud ) ) * ${f(wet > 0.5 ? 1 : wet > 0 ? 0.55 : 0.25)} );
        diffuseColor.rgb *= 1.0 - 0.45 * mWet;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.24, mWet );')
      .replace('#include <normal_fragment_maps>', 'vec3 mFlatN = normal;\n#include <normal_fragment_maps>\nnormal = normalize( mix( normal, mFlatN, mWet * 0.85 ) );');
  };
  mat.customProgramCacheKey = () => `ground${wet}${ragged}`;
}

/** Wind-blown grass tufts as one instanced draw. `ok(x, z)` says where grass may grow. */
export function buildGrass(count: number, hx: number, hz: number, ok: (x: number, z: number) => boolean, yAt: (x: number, z: number) => number): { mesh: THREE.InstancedMesh; time: { value: number } } {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  // A fan of blades growing out of one clump, dark at the root so it sits in the soil instead of ending in a cut edge
  for (let i = 0; i < 60; i++) {
    const f = Math.random() * 2 - 1, x = 64 + f * 26, h = (30 + Math.random() * 32) * (1 - Math.abs(f) * 0.35), tip = x + f * (14 + Math.random() * 24) + (Math.random() - 0.5) * 10, w = 1 + Math.random() * 1.1;
    const l = 24 + Math.random() * 16, dry = Math.random() < 0.3, hue = dry ? 48 : 70 + Math.random() * 18, sat = dry ? 30 : 26, y0 = 64 + Math.abs(f) * 3 - Math.random() * 3;
    const gr = g.createLinearGradient(0, 64, 0, 64 - h);
    gr.addColorStop(0, `hsl(${hue - 10},20%,${l * 0.5}%)`); gr.addColorStop(0.45, `hsl(${hue},${sat}%,${l}%)`); gr.addColorStop(1, `hsl(${hue - 6},${sat + 4}%,${l + 16}%)`);
    g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, y0); g.quadraticCurveTo(x - w * 0.6 + (tip - x) * 0.2, 64 - h * 0.65, tip, 64 - h); g.quadraticCurveTo(x + w + (tip - x) * 0.35, 64 - h * 0.55, x + w, y0); g.fill();
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  // Two crossed quads; normals point up so tufts take the same light as the ground
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI / 2, dx = Math.cos(a) * 0.5, dz = Math.sin(a) * 0.5, b = k * 4;
    pos.push(-dx, 0, -dz, dx, 0, dz, dx, 0.5, dz, -dx, 0.5, -dz); uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    for (let i = 0; i < 4; i++) nor.push(0, 1, 0);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); geo.setIndex(idx);
  const mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide }), time = { value: 0 };
  mat.onBeforeCompile = s => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec2 gp = instanceMatrix[3].xz;
        transformed.x += position.y * 0.34 * ( sin( uTime * 1.7 + gp.x * 0.21 + gp.y * 0.13 ) + 0.4 * sin( uTime * 4.1 + gp.x ) );`);
    // Double-sided flips the up-normal on back faces; keep both sides lit
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;');
  };
  const mesh = new THREE.InstancedMesh(geo, mat, count), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  let n = 0;
  for (let t = 0; t < count * 6 && n < count; t++) {
    const x = (Math.random() * 2 - 1) * hx, z = (Math.random() * 2 - 1) * hz;
    if (!ok(x, z) || Math.sin(x * 0.13) + Math.sin(z * 0.17 + x * 0.05) < -0.5 + Math.random() * 0.7) continue;
    const s = 0.65 + Math.random() * 0.75;
    m.compose(p.set(x, yAt(x, z) - 0.06, z), q.setFromEuler(e.set(0, Math.random() * 6.28, 0)), sc.set(s, s * 0.95, s));
    mesh.setMatrixAt(n, m); mesh.setColorAt(n, col.setHSL(0.19 + Math.random() * 0.06, 0.25, 0.4 + Math.random() * 0.25)); n++;
  }
  mesh.count = n; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
  return { mesh, time };
}

/** Far hills: forest, scree and grass broken up by world-space noise, with faked relief so they do not read as smooth clay. */
export function hillDetail(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHill;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHill = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${NOISE.replace('varying vec2 vMacroP;', 'varying vec3 vHill;')}
      float hFbm( vec2 p ) { return mNoise( p ) * 0.5 + mNoise( p * 2.1 + 7.0 ) * 0.27 + mNoise( p * 4.3 + 3.0 ) * 0.15 + mNoise( p * 9.1 ) * 0.08; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 hp = vHill.xz * 0.02 + vHill.y * 0.013;
        float hN = hFbm( hp * 1.6 ), hTree = smoothstep( 0.44, 0.56, hN + 0.16 - vHill.y * 0.0026 ), hSpeck = mNoise( vHill.xz * 0.23 + vHill.y * 0.31 ) * 0.6 + mNoise( vHill.xz * 0.55 - vHill.y * 0.4 ) * 0.4;
        diffuseColor.rgb *= 0.7 + 0.7 * hFbm( hp * 7.0 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.028, 0.045, 0.022 ) * ( 0.45 + 1.3 * hSpeck ), hTree * 0.92 );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float hB = hFbm( hp * 7.0 ) * 5.0 + hTree * hSpeck * 7.0; vec3 hX = dFdx( - vViewPosition ), hY = dFdy( - vViewPosition );
        vec3 hR1 = cross( hY, normal ), hR2 = cross( normal, hX ); float hD = dot( hX, hR1 );
        normal = normalize( abs( hD ) * normal - sign( hD ) * ( dFdx( hB ) * hR1 + dFdy( hB ) * hR2 ) );`);
  };
}
