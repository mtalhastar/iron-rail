import * as THREE from 'three';
import { setMaxAnisotropy } from '../world/textures';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, SMAAEffect, VignetteEffect, ToneMappingEffect, ToneMappingMode, BlendFunction } from 'postprocessing';

export type Quality = 'low' | 'medium' | 'high';
export const isTouch = matchMedia('(pointer: coarse)').matches;
export class Renderer {
  gl: THREE.WebGLRenderer; composer?: EffectComposer; quality: Quality = isTouch ? 'low' : 'high';
  sun!: THREE.DirectionalLight; private scene!: THREE.Scene; private camera!: THREE.PerspectiveCamera; private sunOffset = new THREE.Vector3();
  constructor() {
    // Logarithmic depth keeps the stacked ground layers (asphalt, concrete, dirt a few mm apart) from z-fighting at range.
    // Mobile GPUs pay a lot for it (no early-z), so touch devices use polygon offsets on the ground instead.
    this.gl = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false, depth: true, logarithmicDepthBuffer: !isTouch });
    this.gl.setPixelRatio(Math.min(devicePixelRatio, 2)); this.gl.setSize(innerWidth, innerHeight);
    setMaxAnisotropy(this.gl.capabilities.getMaxAnisotropy());
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.toneMapping = THREE.NoToneMapping; // tone mapping happens in the composer on medium/high
    document.body.prepend(this.gl.domElement);
  }
  setup(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.scene = scene; this.camera = camera;
    // dusk sky + image-based lighting generated from it
    const sky = new Sky(); sky.scale.setScalar(3000); scene.add(sky);
    const u = sky.material.uniforms; u.turbidity.value = 7; u.rayleigh.value = 2.2; u.mieCoefficient.value = 0.012; u.mieDirectionalG.value = 0.85;
    const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(86), THREE.MathUtils.degToRad(235)); u.sunPosition.value.copy(sunDir);
    const pm = new THREE.PMREMGenerator(this.gl), envScene = new THREE.Scene(); envScene.add(sky.clone()); 
    scene.environment = pm.fromScene(sky as any, 0, 0.1, 4000).texture; scene.environmentIntensity = 1.6;
    scene.fog = new THREE.FogExp2(0xb98c6a, 0.0042); scene.background = null;
    scene.add(new THREE.HemisphereLight(0xd8b8a0, 0x5a5868, 6));
    this.sun = new THREE.DirectionalLight(0xffa860, 2.6); this.sunOffset.copy(sunDir).multiplyScalar(120); this.sun.castShadow = true;
    Object.assign(this.sun.shadow.camera, { left: -55, right: 55, top: 55, bottom: -55, near: 1, far: 300 }); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.05;
    scene.add(this.sun, this.sun.target);
    this.applyQuality();
    addEventListener('resize', () => { this.gl.setSize(innerWidth, innerHeight); this.composer?.setSize(innerWidth, innerHeight); });
  }
  applyQuality() {
    const q = this.quality; this.sun.shadow.mapSize.set(q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024, q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024);
    this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null;
    this.gl.setPixelRatio(q === 'low' ? 1 : Math.min(devicePixelRatio, 2));
    this.gl.toneMapping = q === 'low' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping; this.gl.toneMappingExposure = 0.9;
    this.composer?.dispose(); this.composer = undefined;
    if (q !== 'low') {
      this.composer = new EffectComposer(this.gl, { frameBufferType: THREE.HalfFloatType });
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      const fx: any[] = [new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })];
      if (q === 'high') fx.unshift(new BloomEffect({ intensity: 0.9, luminanceThreshold: 0.75, luminanceSmoothing: 0.2, mipmapBlur: true }));
      fx.push(new VignetteEffect({ offset: 0.3, darkness: 0.55 }));
      this.composer.addPass(new EffectPass(this.camera, ...fx));
      if (q === 'high') this.composer.addPass(new EffectPass(this.camera, new SMAAEffect()));
    }
    this.composer?.setSize(innerWidth, innerHeight);
  }
  cycleQuality() { this.quality = this.quality === 'high' ? 'medium' : this.quality === 'medium' ? 'low' : 'high'; this.applyQuality(); return this.quality; }
  private lightRot = new THREE.Matrix4(); private lightInv = new THREE.Matrix4(); private snap = new THREE.Vector3();
  render(dt: number, focus: THREE.Vector3) {
    // snap the shadow frustum to whole shadow-map texels in light space, so shadow edges stay put instead of crawling while you move
    const cam = this.sun.shadow.camera, texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
    this.lightRot.lookAt(this.sunOffset, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)); this.lightInv.copy(this.lightRot).invert();
    this.snap.copy(focus).applyMatrix4(this.lightInv); this.snap.x = Math.round(this.snap.x / texel) * texel; this.snap.y = Math.round(this.snap.y / texel) * texel; this.snap.applyMatrix4(this.lightRot);
    this.sun.position.copy(this.snap).add(this.sunOffset); this.sun.target.position.copy(this.snap);
    if (this.composer) this.composer.render(dt); else this.gl.render(this.scene, this.camera);
  }
}
void BlendFunction;
