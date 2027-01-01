import * as THREE from 'three';
import { setMaxAnisotropy } from '../world/textures';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import {
  Effect,
  EffectAttribute,
  EffectComposer,
  RenderPass,
  EffectPass,
  BloomEffect,
  VignetteEffect,
  ToneMappingEffect,
  ToneMappingMode,
  BrightnessContrastEffect,
  HueSaturationEffect,
  SMAAEffect,
  SMAAPreset,
  BlendFunction,
} from 'postprocessing';
// @ts-expect-error n8ao ships no types
import { N8AOPostPass } from 'n8ao';
import { audio } from './audio';
import { feel } from './feel';
import { SUN_DIR, WET, tameSky } from './atmosphere';
import { LOOKS, Rain, lightDir, skyDome, type Conditions, type Look } from './weather';
import { dark, env } from '../world/lighting';

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type UpscaleMode = 'auto' | 'quality' | 'native';
export interface LampSource { x: number; y: number; z: number; color: number; intensity: number; dist: number; /** Outdoor lamp: matters more at night. */ pole?: boolean; }
export const isTouch = matchMedia('(pointer: coarse)').matches;
const reducedMotionMQ = matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotionCached = reducedMotionMQ.matches;
reducedMotionMQ.addEventListener?.('change', e => { reducedMotionCached = e.matches; });
/** Cached prefers-reduced-motion query (updated reactively via MediaQueryList change event; zero per-frame CSS engine queries). */
export function prefersReducedMotion(): boolean { return reducedMotionCached; }

const ZERO_V = new THREE.Vector3(), UP_V = new THREE.Vector3(0, 1, 0);

/**
 * Fused Single-Pass Depth-Aware GPU Shader Effect combining:
 * 1. Subtle Depth-Aware Camera Velocity + Sprint Radial Motion Blur:
 *    - Protects foreground viewmodel weapon & hands (dist < 1.35 m -> razor sharp!)
 *    - Progressively reduces blur on distant buildings/horizon (dist > 14..55 m -> stays sharp!)
 * 2. Continuous Edge-Aware Contrast-Adaptive Super-Resolution Sharpening (RCAS 5-tap reconstruction)
 * 3. IGI 2 FLIR Thermal Night-Vision Optic Post-Filter
 */
const TACTICAL_POST_FRAG = /* glsl */ `
uniform vec2 uMotion;
uniform float uRadial;
uniform float uSharpness;
uniform float uThermal;
uniform vec2 uTexel;

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  vec3 col = inputColor.rgb;

  // Linear world-space distance in meters from depth buffer (available via EffectAttribute.DEPTH)
  float viewZ = perspectiveDepthToViewZ(depth, cameraNear, cameraFar);
  float dist = max(0.0, -viewZ);

  // Protect our own foreground weapon/hands (< 1.35m) AND strongly reduce motion blur on far buildings/horizon (> 14m)
  float selfProtect = smoothstep(0.95, 1.55, dist);
  float farReduce = mix(1.0, 0.14, smoothstep(14.0, 52.0, dist)) * (1.0 - smoothstep(140.0, 210.0, dist));
  float depthBlurWeight = selfProtect * farReduce;

  // 1. Subtle Depth-Weighted Velocity + Peripheral Sprint Motion Blur (5-tap crisp kernel)
  vec2 centered = uv - 0.5;
  float r2 = dot(centered, centered);
  vec2 vel = (uMotion * (0.35 + r2 * 1.1) + centered * uRadial * (0.28 + r2 * 1.4)) * depthBlurWeight;
  float velLen2 = dot(vel, vel);
  if (velLen2 > 2.5e-7) {
    vec2 stepV = vel * 0.45;
    vec3 acc = col * 0.36;
    acc += texture2D(inputBuffer, clamp(uv - stepV, 0.001, 0.999)).rgb * 0.22;
    acc += texture2D(inputBuffer, clamp(uv + stepV, 0.001, 0.999)).rgb * 0.22;
    acc += texture2D(inputBuffer, clamp(uv - stepV * 2.0, 0.001, 0.999)).rgb * 0.10;
    acc += texture2D(inputBuffer, clamp(uv + stepV * 2.0, 0.001, 0.999)).rgb * 0.10;
    col = acc;
  }

  // 2. Continuous Contrast-Adaptive Sharpening (RCAS 5-tap cross kernel keeps textures & weapon edges sharp even while moving!)
  float sharpAmt = uSharpness * (1.0 - clamp(velLen2 * 4200.0, 0.0, 0.55));
  if (sharpAmt > 0.01) {
    vec3 n = texture2D(inputBuffer, uv + vec2(0.0, -uTexel.y)).rgb;
    vec3 s = texture2D(inputBuffer, uv + vec2(0.0,  uTexel.y)).rgb;
    vec3 e = texture2D(inputBuffer, uv + vec2( uTexel.x, 0.0)).rgb;
    vec3 w = texture2D(inputBuffer, uv + vec2(-uTexel.x, 0.0)).rgb;
    vec3 mn = min(col, min(min(n, s), min(e, w)));
    vec3 mx = max(col, max(max(n, s), max(e, w)));
    vec3 contrast = mx - mn;
    float edgeWeight = clamp(1.0 - max(contrast.r, max(contrast.g, contrast.b)) * 1.15, 0.18, 1.0);
    vec3 blurCross = (n + s + e + w) * 0.25;
    col = max(vec3(0.0), col + (col - blurCross) * (sharpAmt * edgeWeight));
  }

  // 3. IGI 2 FLIR Thermal Optic Mode (cold environment deep navy/teal, hot emissive bodies blaze amber -> white-hot)
  if (uThermal > 0.01) {
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    float warmExcess = max(0.0, col.r - max(col.g * 0.72, col.b * 1.05));
    float heat = clamp(warmExcess * 2.15 + max(0.0, col.r - 1.15) * 1.4, 0.0, 1.0);
    vec3 cold = mix(vec3(0.015, 0.045, 0.12), vec3(0.09, 0.28, 0.38), clamp(lum * 0.92, 0.0, 1.0));
    vec3 warm = mix(vec3(0.95, 0.38, 0.05), vec3(1.0, 0.98, 0.88), clamp((heat - 0.38) * 1.75, 0.0, 1.0));
    float scan = 0.965 + 0.035 * sin(uv.y * 540.0);
    vec3 flir = mix(cold, warm, smoothstep(0.18, 0.65, heat)) * scan;
    col = mix(col, flir, uThermal);
  }

  outputColor = vec4(col, inputColor.a);
}
`;

class TacticalPostEffect extends Effect {
  motion: THREE.Vector2;
  texel: THREE.Vector2;
  private uRadial: THREE.Uniform<number>;
  private uSharpness: THREE.Uniform<number>;
  private uThermal: THREE.Uniform<number>;
  constructor() {
    const motion = new THREE.Vector2(0, 0);
    const texel = new THREE.Vector2(1 / Math.max(1, innerWidth), 1 / Math.max(1, innerHeight));
    const uRadial = new THREE.Uniform(0);
    const uSharpness = new THREE.Uniform(0.62);
    const uThermal = new THREE.Uniform(0);
    super('TacticalPostEffect', TACTICAL_POST_FRAG, {
      blendFunction: BlendFunction.NORMAL,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform<any>>([
        ['uMotion', new THREE.Uniform(motion)],
        ['uRadial', uRadial],
        ['uSharpness', uSharpness],
        ['uThermal', uThermal],
        ['uTexel', new THREE.Uniform(texel)],
      ]),
    });
    this.motion = motion;
    this.texel = texel;
    this.uRadial = uRadial;
    this.uSharpness = uSharpness;
    this.uThermal = uThermal;
  }
  setParams(mx: number, my: number, radial: number, sharpness: number, thermal: number, w: number, h: number) {
    this.motion.set(mx, my);
    this.uRadial.value = radial;
    this.uSharpness.value = sharpness;
    this.uThermal.value = thermal;
    this.texel.set(1 / Math.max(1, w), 1 / Math.max(1, h));
  }
}

export class Renderer {
  gl: THREE.WebGLRenderer;
  composer?: EffectComposer;
  private postFx?: TacticalPostEffect;
  quality: Quality = isTouch ? 'low' : 'high';
  auto = (localStorage.ironRailQuality ?? 'auto') === 'auto';
  motionBlur = localStorage.ironRailBlur !== 'off';
  upscaleMode: UpscaleMode = (localStorage.ironRailSR as UpscaleMode) || 'auto';
  gpuVendor = 'GPU';
  isNvidia = false;

  // IGI 2 Thermal Vision Goggles (`KeyN`) state & battery (0..1)
  thermal = false;
  thermalBattery = 1;
  private thermalBlend = 0;
  onThermalChange?: (active: boolean) => void;

  sun!: THREE.DirectionalLight;
  frustum = new THREE.Frustum();
  private projScreen = new THREE.Matrix4();
  private scene!: THREE.Scene; private camera!: THREE.PerspectiveCamera; private sunOffset = new THREE.Vector3();
  private lampSources: LampSource[] = []; private spotLights: THREE.SpotLight[] = [];
  private lightPool: THREE.PointLight[] = [];
  private flashLight?: THREE.PointLight; private flashTimer = 0; private flashDur = 0.05; private flashPeak = 0;
  private dust?: THREE.Points; private dustArr?: Float32Array; private readonly DUST_N = 120;
  private resScale = 1.0; private emaMs = 16.7; private drsAcc = 0; private drsGrace = 2.5; private drsCalm = 0; private drsHold = 10;
  private frameCount = 0; private lastShadowPos = new THREE.Vector3(1e9, 0, 1e9);

  // Camera velocity tracking for smooth shutter-normalized Motion Blur
  private prevCamQ = new THREE.Quaternion();
  private prevCamPos = new THREE.Vector3();
  private hasPrevCam = false;
  private blurAtten = 1; // Set near 0 when scoped/ADS so sniper reticles never blur
  private velVec = new THREE.Vector3();
  private fwdVec = new THREE.Vector3();
  private rightVec = new THREE.Vector3();
  private upVec = new THREE.Vector3();

  get resolutionScale() { return this.resScale; }
  get avgFrameMs() { return this.emaMs; }

  constructor() {
    this.gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: true, logarithmicDepthBuffer: false });
    this.detectGpu();
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.gl.setSize(innerWidth, innerHeight);
    setMaxAnisotropy(this.gl.capabilities.getMaxAnisotropy());
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.gl.shadowMap.autoUpdate = false;
    this.gl.shadowMap.needsUpdate = true;
    this.gl.toneMapping = THREE.NoToneMapping;
    document.body.prepend(this.gl.domElement);
  }

  private detectGpu() {
    try {
      const ctx = this.gl.getContext();
      const ext = ctx.getExtension('WEBGL_debug_renderer_info');
      const raw = ext ? String(ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
      this.isNvidia = /nvidia|geforce|rtx|gtx|quadro/i.test(raw);
      if (this.isNvidia) {
        const m = raw.match(/(RTX|GTX)\s*\d+\s*(Ti|SUPER)?/i);
        this.gpuVendor = m ? `NVIDIA ${m[0].toUpperCase()}` : 'NVIDIA RTX/GPU';
        if (!localStorage.ironRailQuality && !isTouch) this.quality = 'ultra';
      } else if (/apple/i.test(raw)) {
        this.gpuVendor = 'Apple Metal';
      } else if (/radeon|amd/i.test(raw)) {
        this.gpuVendor = 'AMD Radeon';
      }
    } catch {}
  }

  setMotionBlur(on: boolean) {
    this.motionBlur = on;
    localStorage.ironRailBlur = on ? 'on' : 'off';
  }
  setAimBlurAttenuation(adsAmount: number) {
    this.blurAtten = adsAmount >= 0.72 ? 0 : Math.max(0, 1 - adsAmount * 1.2);
  }
  toggleThermal(): boolean {
    if (!this.thermal && this.thermalBattery < 0.08) return false;
    this.thermal = !this.thermal;
    audio.thermalToggle(this.thermal);
    this.onThermalChange?.(this.thermal);
    return this.thermal;
  }
  cycleUpscale(): string {
    this.upscaleMode = this.upscaleMode === 'auto' ? 'quality' : this.upscaleMode === 'quality' ? 'native' : 'auto';
    localStorage.ironRailSR = this.upscaleMode;
    this.resScale = this.upscaleMode === 'quality' ? 0.85 : 1.0;
    this.applyResolution();
    return this.upscaleLabel;
  }
  get upscaleLabel(): string {
    if (this.upscaleMode === 'quality') return 'SR-CAS Quality (85%→100%)';
    if (this.upscaleMode === 'native') return 'SR-CAS Native + RCAS';
    return `SR-CAS Auto (${Math.round(this.resScale * 100)}%)`;
  }

  setup(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.scene = scene; this.camera = camera;
    const sky = new Sky(); sky.scale.setScalar(750); scene.add(sky);
    tameSky(sky.material, 5.5);
    const u = sky.material.uniforms;
    u.turbidity.value = 3.6; u.rayleigh.value = 2.5; u.mieCoefficient.value = 0.0032; u.mieDirectionalG.value = 0.8;
    const sunDir = SUN_DIR;
    u.sunPosition.value.copy(sunDir);

    const pm = new THREE.PMREMGenerator(this.gl), envScene = new THREE.Scene(), envSky = new Sky();
    envSky.scale.setScalar(750);
    Object.assign(envSky.material.uniforms.turbidity, { value: 3.6 });
    Object.assign(envSky.material.uniforms.rayleigh, { value: 2.5 });
    Object.assign(envSky.material.uniforms.mieCoefficient, { value: 0.0032 });
    Object.assign(envSky.material.uniforms.mieDirectionalG, { value: 0.8 });
    envSky.material.uniforms.sunPosition.value.copy(sunDir);
    tameSky(envSky.material, 2.6);
    envScene.add(envSky);
    scene.environment = pm.fromScene(envScene, 0, 0.1, 1000).texture;
    scene.environmentIntensity = 0.96; this.envs.dusk = scene.environment; this.sky = sky; scene.add(this.dome);
    pm.dispose(); envSky.geometry.dispose(); envSky.material.dispose();

    scene.fog = new THREE.FogExp2(0x8a7f84, 0.0026);
    scene.background = null;
    this.hemi = new THREE.HemisphereLight(0xb4bfdc, 0x74604a, 1.5); scene.add(this.hemi);
    // Cool sky bounce from opposite the sun: keeps shaded walls readable instead of black
    const fill = new THREE.DirectionalLight(0x9aaede, 0.7); fill.position.set(-sunDir.x, 0.55, -sunDir.z); scene.add(fill); this.fill = fill;
    this.sun = new THREE.DirectionalLight(0xffa35c, 4.8);
    this.sunOffset.copy(sunDir).multiplyScalar(120);
    this.sun.castShadow = true;
    Object.assign(this.sun.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, near: 1, far: 280 });
    this.sun.shadow.bias = -0.00038;
    this.sun.shadow.normalBias = 0.045;
    scene.add(this.sun, this.sun.target);

    // Atmospheric dusk dust motes wrapped around the player
    {
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const g = c.getContext('2d')!, gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,224,185,0.9)');
      gr.addColorStop(0.5, 'rgba(255,210,160,0.35)');
      gr.addColorStop(1, 'rgba(255,200,140,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
      this.dustArr = new Float32Array(this.DUST_N * 3);
      for (let i = 0; i < this.DUST_N; i++) {
        this.dustArr[i * 3] = (Math.random() - 0.5) * 34;
        this.dustArr[i * 3 + 1] = Math.random() * 12;
        this.dustArr[i * 3 + 2] = (Math.random() - 0.5) * 34;
      }
      const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(this.dustArr, 3));
      const dm = new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.13, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false, color: 0xffd7a8 });
      this.dust = new THREE.Points(dg, dm); this.dust.frustumCulled = false; scene.add(this.dust);
    }

    const saved = localStorage.ironRailQuality;
    if (saved === 'low' || saved === 'medium' || saved === 'high' || saved === 'ultra') this.quality = saved;
    this.applyQuality();
    addEventListener('resize', () => {
      this.gl.setSize(innerWidth, innerHeight);
      this.composer?.setSize(innerWidth, innerHeight);
    });
  }

  private sky!: THREE.Object3D; private dome = skyDome(); private envs: Partial<Record<Conditions, THREE.Texture>> = {}; private hemi!: THREE.HemisphereLight; private fill!: THREE.DirectionalLight; private rain?: Rain;
  conditions: Conditions = 'dusk'; look: Look = LOOKS.dusk; private boltT = 14; private flashT = 0; private skyT = 0;
  /** Roof boxes keep the rain outside. */
  setRoofs(roofs: { x: number; z: number; w: number; d: number; h: number }[]) { this.rain = new Rain(this.scene, roofs); }
  /** Switch time of day and weather: sky, reflections, lights, fog and rain, plus what guards can see and hear. */
  setConditions(c: Conditions) {
    this.conditions = c; const l = this.look = LOOKS[c], painted = c !== 'dusk', u = this.dome.material.uniforms;
    this.sky.visible = !painted; this.dome.visible = painted; u.top.value.setHex(l.top); u.hor.value.setHex(l.hor); u.night.value = l.night ? 1 : 0; u.cloud.value = l.rain ? 1 : 0;
    if (!this.envs[c]) { const pm = new THREE.PMREMGenerator(this.gl), s = new THREE.Scene(), d = skyDome(); d.visible = true; for (const k in u) d.material.uniforms[k].value = u[k].value; d.material.vertexShader = 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4( position * 100.0, 1.0 ); }'; s.add(d); this.envs[c] = pm.fromScene(s, 0.02, 0.1, 1000).texture; pm.dispose(); d.material.dispose(); d.geometry.dispose(); }
    const was = this.scene.environment, now = this.envs[c]!; this.scene.environment = now; this.scene.environmentIntensity = l.env;
    this.scene.traverse(o => { const m = (o as THREE.Mesh).material; for (const x of (Array.isArray(m) ? m : m ? [m] : []) as THREE.MeshStandardMaterial[]) if (x.envMap && x.envMap === was) x.envMap = now; });
    this.hemi.color.setHex(l.hemiSky); this.hemi.groundColor.setHex(l.hemiGnd); this.hemi.intensity = l.hemiI; this.fill.intensity = l.fill; this.sun.color.setHex(l.sun); this.sun.intensity = l.sunI; this.sunOffset.copy(lightDir(l)).multiplyScalar(120);
    const fog = this.scene.fog as THREE.FogExp2; fog.color.setHex(l.fog); fog.density = l.fogD; WET.value = l.rain ? 1 : 0; Object.assign(env, { ambient: l.ambient, sight: l.sight, hearing: l.hearing, night: l.night }); this.gl.toneMappingExposure = l.exposure;
    this.rain?.set(l.rain, l.night, this.quality === 'low' ? 0.35 : this.quality === 'medium' ? 0.6 : 1); if (this.dust) (this.dust.material as THREE.PointsMaterial).opacity = c === 'dusk' ? 0.34 : 0; this.lastShadowPos.set(1e9, 0, 1e9);
  }
  private weather(dt: number) {
    if (!this.dome.visible) return; const u = this.dome.material.uniforms; u.t.value = this.skyT += dt; this.rain?.update(dt, this.camera, innerHeight * this.gl.getPixelRatio());
    if (this.look.rain) { if ((this.boltT -= dt) <= 0) { this.boltT = 16 + Math.random() * 26; this.flashT = 0.42; audio.thunder(); } }
    this.flashT = Math.max(0, this.flashT - dt); const k = this.flashT > 0 ? Math.max(0, Math.sin(this.flashT * 30)) * this.flashT * 1.7 * (feel.reduceFlash ? 0.25 : 1) : 0; u.flash.value = k; this.hemi.intensity = this.look.hemiI * (1 + k * 3);
  }

  /** Objects the game only creates mid-action (grenade, dropped gun...). Kept alive so their shaders are never thrown away. */
  warmExtras: THREE.Object3D[] = [];
  /** Draw every hidden thing once through the real pipeline, so no shader, texture or mesh is first prepared in the middle of a fight.
   *  `gl.compile` is not enough: it builds shaders for the screen, not for the post-processing buffers, and uploads nothing. */
  warm() {
    const hidden: THREE.Object3D[] = [], culled: THREE.Object3D[] = [], empty: THREE.InstancedMesh[] = [], lit = (o: THREE.Object3D) => { let l = false; o.traverse(c => { l ||= (c as THREE.Light).isLight; }); return l; };
    for (const o of this.warmExtras) this.scene.add(o);
    this.scene.traverse(o => {
      if (!o.visible && !lit(o)) { hidden.push(o); o.visible = true; } // never touch lights: their number is part of every shader
      if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
      const im = o as THREE.InstancedMesh; if (im.isInstancedMesh && im.count === 0) { empty.push(im); im.count = 1; }
    });
    this.gl.shadowMap.needsUpdate = true;
    if (this.composer) this.composer.render(0.016); else this.gl.render(this.scene, this.camera);
    for (const o of hidden) o.visible = false; for (const o of culled) o.frustumCulled = true; for (const o of empty) o.count = 0;
    for (const o of this.warmExtras) this.scene.remove(o);
    this.gl.shadowMap.needsUpdate = true;
  }

  setLamps(lamps: LampSource[], spots: THREE.SpotLight[]) {
    this.lampSources = lamps; this.spotLights = spots;
    this.rebuildLightPool();
  }

  flash(pos: THREE.Vector3, color: number, intensity: number, dist: number, dur = 0.055) {
    if (!this.flashLight) return;
    if (this.flashTimer > 0 && intensity < this.flashLight.intensity) return;
    this.flashLight.position.copy(pos); this.flashLight.color.setHex(color);
    this.flashLight.intensity = intensity; this.flashLight.distance = dist;
    this.flashPeak = intensity; this.flashDur = dur; this.flashTimer = dur;
  }

  private rebuildLightPool() {
    if (!this.scene) return;
    for (const l of this.lightPool) this.scene.remove(l);
    this.lightPool.length = 0;
    if (this.flashLight) { this.scene.remove(this.flashLight); this.flashLight = undefined; }
    const q = this.quality, count = q === 'ultra' ? 4 : q === 'high' ? 3 : q === 'medium' ? 2 : 0;
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight(0xffd9a0, 0, 18, 1.6);
      this.scene.add(l); this.lightPool.push(l);
    }
    if (q !== 'low') {
      this.flashLight = new THREE.PointLight(0xffaa55, 0, 14, 1.8);
      this.scene.add(this.flashLight);
    }
    for (const s of this.spotLights) s.visible = q !== 'low';
  }

  private basePixelRatio() {
    const q = this.quality;
    return q === 'ultra' ? Math.min(devicePixelRatio, 2.0) : q === 'high' ? Math.min(devicePixelRatio, 1.5) : q === 'medium' ? 1.0 : 0.85;
  }
  private applyResolution() {
    const modeScale = this.upscaleMode === 'quality' ? 0.85 : this.upscaleMode === 'native' ? 1.0 : this.resScale;
    const pr = Math.max(0.65, Math.min(devicePixelRatio, this.basePixelRatio()) * modeScale);
    this.gl.setPixelRatio(pr);
    this.composer?.setSize(innerWidth, innerHeight);
  }

  applyQuality() {
    const q = this.quality;
    this.resScale = this.upscaleMode === 'quality' ? 0.85 : 1.0;
    this.drsAcc = 0; this.drsGrace = 2.5;
    const mapSz = q === 'ultra' ? 3072 : q === 'high' ? 2048 : q === 'medium' ? 1024 : 512;
    const span = q === 'ultra' ? 72 : q === 'high' ? 62 : q === 'medium' ? 46 : 38;
    this.sun.shadow.mapSize.set(mapSz, mapSz);
    Object.assign(this.sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null;
    this.gl.shadowMap.needsUpdate = true;
    if (this.dust) this.dust.visible = q !== 'low';
    this.gl.toneMapping = q === 'low' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.gl.toneMappingExposure = this.look.exposure; this.rain?.set(this.look.rain, this.look.night, q === 'low' ? 0.35 : q === 'medium' ? 0.6 : 1);
    this.rebuildLightPool();
    this.composer?.dispose(); this.composer = undefined;
    this.postFx = undefined;

    if (q !== 'low') {
      // Use SMAA + Edge-Aware RCAS Super-Resolution Sharpening (faster & crisper on fine fences/rails than heavy MSAA resolve!)
      this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      // Ambient occlusion grounds props, crates and guards; half-res on High keeps it cheap
      if ((q === 'ultra' || q === 'high') && !isTouch) {
        const ao = new N8AOPostPass(this.scene, this.camera, innerWidth, innerHeight);
        Object.assign(ao.configuration, { aoRadius: 1.6, distanceFalloff: 0.7, intensity: 2.4, halfRes: q === 'high', depthAwareUpsampling: true, gammaCorrection: false });
        ao.setQualityMode(q === 'ultra' ? 'Medium' : 'Performance');
        this.composer.addPass(ao);
      }
      if ((q === 'ultra' || q === 'high') && !isTouch) {
        const smaa = new SMAAEffect({ preset: q === 'ultra' ? SMAAPreset.ULTRA : SMAAPreset.HIGH });
        this.composer.addPass(new EffectPass(this.camera, smaa));
      }

      this.postFx = new TacticalPostEffect();
      const fx: any[] = [this.postFx];
      if (q === 'ultra' || q === 'high') {
        fx.push(new BloomEffect({
          intensity: q === 'ultra' ? 0.42 : 0.34,
          luminanceThreshold: 1.35,
          luminanceSmoothing: 0.25,
          mipmapBlur: true,
          resolutionScale: 0.5,
        }));
      }
      fx.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }));
      if (q === 'ultra') {
        fx.push(new BrightnessContrastEffect({ brightness: 0.0, contrast: 0.085 }));
        fx.push(new HueSaturationEffect({ saturation: 0.04 }));
      } else if (q === 'high') {
        fx.push(new BrightnessContrastEffect({ brightness: 0.0, contrast: 0.06 }));
      }
      fx.push(new VignetteEffect({ offset: 0.28, darkness: 0.5 }));
      this.composer.addPass(new EffectPass(this.camera, ...fx));
    }
    this.applyResolution();
  }

  setQuality(q: Quality | 'auto') {
    localStorage.ironRailQuality = q; this.auto = q === 'auto';
    const next: Quality = q === 'auto' ? (isTouch ? 'low' : this.isNvidia ? 'ultra' : 'high') : q;
    if (next !== this.quality) { this.quality = next; this.applyQuality(); }
    this.fpsAcc = 0; this.fpsFrames = 0;
    this.drsHold = 10; this.warm(); // a new preset means new shaders: build them now, not in the next fight
  }
  private fpsAcc = 0; private fpsFrames = 0; private grace = 3;
  autoTune(dt: number): Quality | null {
    if (!this.auto || this.quality === 'low') return null;
    if ((this.grace -= dt) > 0) return null;
    this.fpsAcc += dt; this.fpsFrames++;
    if (this.fpsAcc < 4) return null;
    const fps = this.fpsFrames / this.fpsAcc; this.fpsAcc = 0; this.fpsFrames = 0;
    if (fps >= 42) return null;
    this.quality = this.quality === 'ultra' ? 'high' : this.quality === 'high' ? 'medium' : 'low';
    this.applyQuality(); this.grace = 3;
    return this.quality;
  }
  cycleQuality() {
    this.setQuality(this.quality === 'low' ? 'medium' : this.quality === 'medium' ? 'high' : this.quality === 'high' ? 'ultra' : 'low');
    return this.quality;
  }

  private bestIdx: number[] = [-1, -1, -1, -1, -1, -1];
  private bestD2: number[] = [1e18, 1e18, 1e18, 1e18, 1e18, 1e18];
  private updateLights(dt: number, focus: THREE.Vector3) {
    if (this.flashLight) {
      if (this.flashTimer > 0) {
        this.flashTimer = Math.max(0, this.flashTimer - dt);
        this.flashLight.intensity = this.flashPeak * (this.flashTimer / this.flashDur);
      } else this.flashLight.intensity = 0;
    }
    const n = this.lightPool.length; if (!n || !this.lampSources.length) return;
    for (let k = 0; k < n; k++) { this.bestIdx[k] = -1; this.bestD2[k] = 75 * 75; }
    for (let i = 0; i < this.lampSources.length; i++) {
      const s = this.lampSources[i]; if (dark(s.x)) continue; const dx = s.x - focus.x, dz = s.z - focus.z, d2 = dx * dx + dz * dz;
      if (d2 >= this.bestD2[n - 1]) continue;
      let pos = n - 1;
      while (pos > 0 && d2 < this.bestD2[pos - 1]) {
        this.bestD2[pos] = this.bestD2[pos - 1]; this.bestIdx[pos] = this.bestIdx[pos - 1]; pos--;
      }
      this.bestD2[pos] = d2; this.bestIdx[pos] = i;
    }
    for (let k = 0; k < n; k++) {
      const pl = this.lightPool[k], idx = this.bestIdx[k];
      if (idx < 0) { pl.intensity = 0; continue; }
      const s = this.lampSources[idx], fade = Math.max(0, 1 - this.bestD2[k] / (75 * 75));
      pl.position.set(s.x, s.y, s.z); pl.color.setHex(s.color); pl.distance = s.dist;
      pl.intensity = s.intensity * Math.min(1, fade * 2.5) * (s.pole ? this.look.lamp : 1);
    }
  }

  private lightRot = new THREE.Matrix4(); private lightInv = new THREE.Matrix4(); private snap = new THREE.Vector3();
  private dustT = 0;
  render(dt: number, focus: THREE.Vector3) {
    this.frameCount++;

    // Thermal battery drain / recharge
    if (this.thermal) {
      this.thermalBattery = Math.max(0, this.thermalBattery - dt / 28);
      if (this.thermalBattery <= 0) {
        this.thermal = false;
        audio.thermalToggle(false);
        this.onThermalChange?.(false);
      }
    } else {
      this.thermalBattery = Math.min(1, this.thermalBattery + dt / 16);
    }
    this.thermalBlend += ((this.thermal ? 1 : 0) - this.thermalBlend) * Math.min(1, dt * 12);

    // Closed-loop Dynamic Super-Resolution Scaling (keeps 60fps smooth while RCAS sharpening preserves crisp edges!)
    const ms = Math.min(100, dt * 1000);
    this.emaMs = this.emaMs * 0.9 + ms * 0.1;
    if (this.upscaleMode === 'auto') {
      if (this.drsGrace > 0) this.drsGrace -= dt;
      else {
        this.drsAcc += dt;
        if (this.drsAcc >= 0.8) {
          this.drsAcc = 0;
          // Every change reallocates all buffers (a hitch), so after stepping down stay there: creep back up only after a long calm spell
          this.drsCalm = this.emaMs < 17.5 ? this.drsCalm + 0.8 : 0;
          if (this.emaMs > 24.5 && this.resScale > 0.62) {
            this.resScale = Math.max(0.62, this.resScale - 0.1); this.drsHold = Math.min(240, this.drsHold * 2); this.drsCalm = 0;
            this.applyResolution();
          } else if (this.drsCalm > this.drsHold && this.resScale < 1.0) {
            this.resScale = Math.min(1.0, this.resScale + 0.1); this.drsCalm = 0;
            this.applyResolution();
          }
        }
      }
    }

    this.camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);

    // Compute frame-rate-independent camera angular & forward radial velocity for Motion Blur + RCAS Super-Res uniforms
    if (this.postFx) {
      let mx = 0, my = 0, radial = 0;
      const reduceMotion = prefersReducedMotion();
      if (this.hasPrevCam && this.motionBlur && !reduceMotion && dt > 1e-4 && this.blurAtten > 0.01 && this.prevCamPos.distanceToSquared(this.camera.position) < 9) {
        this.fwdVec.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        const prevFwd = this.velVec.set(0, 0, -1).applyQuaternion(this.prevCamQ);
        this.rightVec.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        this.upVec.set(0, 1, 0).applyQuaternion(this.camera.quaternion);

        // Subtle shutter-normalized angular turn velocity (~65% lighter than before; depth-attenuated in shader!)
        const shutter = (0.0055 / Math.max(0.006, dt)) * this.blurAtten;
        const dYaw = (this.fwdVec.dot(this.rightVec) - prevFwd.dot(this.rightVec)) * 22 * shutter;
        const dPitch = (this.fwdVec.dot(this.upVec) - prevFwd.dot(this.upVec)) * 22 * shutter;
        mx = THREE.MathUtils.clamp(dYaw, -0.0085, 0.0085);
        my = THREE.MathUtils.clamp(-dPitch, -0.007, 0.007);

        // Gentle forward sprint / zipline peripheral radial blur
        const moveFwd = this.velVec.copy(this.camera.position).sub(this.prevCamPos).dot(this.fwdVec) / dt;
        if (moveFwd > 4.8) {
          radial = THREE.MathUtils.clamp((moveFwd - 4.8) * 0.00085 * this.blurAtten, 0, 0.0055);
        }
      }
      this.prevCamQ.copy(this.camera.quaternion);
      this.prevCamPos.copy(this.camera.position);
      this.hasPrevCam = true;

      const effScale = this.upscaleMode === 'quality' ? 0.85 : this.resScale;
      const sharp = this.quality === 'ultra' ? (effScale < 0.98 ? 0.6 : 0.34) : (effScale < 0.98 ? 0.55 : 0.3);
      const pr = this.gl.getPixelRatio();
      this.postFx.setParams(mx, my, radial, sharp, this.thermalBlend, innerWidth * pr, innerHeight * pr);
    }

    this.updateLights(dt, focus); this.weather(dt);
    if (this.dust && this.dust.visible && this.dustArr && (this.frameCount & 1) === 0) {
      const ddt = dt * 2;
      this.dustT += ddt;
      const a = this.dustArr, fx = focus.x, fy = Math.max(0, focus.y), fz = focus.z;
      const wx = 0.38 * ddt, wz = 0.14 * ddt, wy = -0.06 * ddt;
      for (let i = 0; i < this.DUST_N; i++) {
        const j = i * 3;
        let x = a[j] + wx, y = a[j + 1] + wy + Math.sin(this.dustT * 0.7 + i) * 0.04 * ddt, z = a[j + 2] + wz;
        if (x - fx > 17) x -= 34; else if (fx - x > 17) x += 34;
        if (z - fz > 17) z -= 34; else if (fz - z > 17) z += 34;
        if (y - fy > 10) y -= 12; else if (fy - y > 2) y += 12;
        a[j] = x; a[j + 1] = y; a[j + 2] = z;
      }
      (this.dust.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    const cam = this.sun.shadow.camera, texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
    this.lightRot.lookAt(this.sunOffset, ZERO_V, UP_V); this.lightInv.copy(this.lightRot).invert();
    this.snap.copy(focus).applyMatrix4(this.lightInv);
    this.snap.x = Math.round(this.snap.x / texel) * texel;
    this.snap.y = Math.round(this.snap.y / texel) * texel;
    this.snap.applyMatrix4(this.lightRot);
    this.sun.position.copy(this.snap).add(this.sunOffset);
    this.sun.target.position.copy(this.snap);
    // Alternating cheap and dear frames reads as judder, so the better presets redraw shadows every frame
    if (this.quality === 'high' || this.quality === 'ultra' || (this.frameCount & 1) === 0 || this.lastShadowPos.distanceToSquared(focus) > 1 || this.frameCount < 4) {
      this.gl.shadowMap.needsUpdate = true;
      this.lastShadowPos.copy(focus);
    }
    if (this.composer) this.composer.render(dt); else this.gl.render(this.scene, this.camera);
  }
}
