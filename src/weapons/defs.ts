export type WeaponId = 'knife' | 'pistol' | 'deagle' | 'smg' | 'rifle' | 'shotgun' | 'sniper';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  shortName: string;
  damage: number;
  rpm: number;
  auto: boolean;
  melee?: boolean;
  /** Guaranteed 1-shot lethal kill on any body part (SVD Dragunov sniper & backstab knife). */
  oneShotBody?: boolean;
  /** Max body-shot damage cap per round (default 34 so standard guns need 3 body hits; Deagle = 55 for 2-shot; Sniper = 150 for 1-shot!). */
  bodyCap?: number;
  /** Whether the shooter can toggle Semi / Auto fire modes (`[X]`). */
  selectiveFire?: boolean;
  mag: number;
  /** Supports +1 round in the chamber on tactical reloads. */
  plusOne?: boolean;
  reserve: number;
  reloadTime: number;
  /** Tactical reload speed multiplier when a round is still chambered (< 1 = faster). */
  tacReloadMul?: number;
  spread: number;      // radians, standing still hip fire
  adsSpread: number;   // multiplier when aiming
  recoil: number;      // radians of pitch kick per shot
  noise: number;       // metres, heard by guards
  range: number;
  adsFov: number;
  adsSens: number;
  pellets?: number;    // shotgun: rays per shot (damage is per pellet)
  /** Thin-barrier penetration power (0 = none, >=1 = punches through wooden doors/crates/glass with damage falloff). */
  penetration?: number;
  /** IGI 2 equipment weight movement multiplier (1.07 = knife sprint, 1.0 = sidearm, 0.87 = heavy sniper). */
  moveMul: number;
  /** True for magnified optical sniper scope (opens illuminated PSO-1 reticle with variable 4.5x / 10x zoom). */
  scoped?: boolean;
  /** Integral suppressor: thwip report, tiny flash, quiet impacts. `noise` still sets how far guards hear it. */
  suppressed?: boolean;
  len: number;
  sound: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  knife: {
    id: 'knife', name: 'M9 Combat Knife', shortName: 'KNIFE', damage: 55, rpm: 135, auto: false, melee: true,
    mag: 0, reserve: 0, reloadTime: 0, spread: 0, adsSpread: 1, recoil: 0, noise: 2.2, range: 2.35,
    adsFov: 72, adsSens: 1, penetration: 0, moveMul: 1.07, len: 0.25, sound: 0,
  },
  pistol: {
    id: 'pistol', name: 'Glock 17 SD (Suppressed)', shortName: 'G17 SD', damage: 34, bodyCap: 34, rpm: 320, auto: false,
    mag: 12, plusOne: true, reserve: 48, reloadTime: 1.7, tacReloadMul: 0.76,
    spread: 0.01, adsSpread: 0.22, recoil: 0.011, noise: 7.5, range: 125, suppressed: true,
    adsFov: 56, adsSens: 0.7, penetration: 0, moveMul: 1.0, len: 0.32, sound: 0,
  },
  deagle: {
    id: 'deagle', name: 'Desert Eagle .50 AE', shortName: 'DEAGLE .50', damage: 58, bodyCap: 58, rpm: 175, auto: false,
    mag: 7, plusOne: true, reserve: 28, reloadTime: 1.95, tacReloadMul: 0.78,
    spread: 0.014, adsSpread: 0.2, recoil: 0.044, noise: 86, range: 170,
    adsFov: 54, adsSens: 0.65, penetration: 1, moveMul: 0.98, len: 0.34, sound: 1.15,
  },
  smg: {
    id: 'smg', name: 'MP5SD6 Suppressed SMG', shortName: 'MP5SD6', damage: 28, bodyCap: 28, rpm: 820, auto: true, selectiveFire: true,
    mag: 30, plusOne: true, reserve: 90, reloadTime: 1.9, tacReloadMul: 0.76,
    spread: 0.024, adsSpread: 0.32, recoil: 0.0095, noise: 15, range: 155, suppressed: true,
    adsFov: 50, adsSens: 0.68, penetration: 0.4, moveMul: 0.97, len: 0.54, sound: 0.25,
  },
  rifle: {
    id: 'rifle', name: 'AKM 7.62 Assault Rifle', shortName: 'AKM', damage: 36, bodyCap: 36, rpm: 620, auto: true, selectiveFire: true,
    mag: 30, plusOne: true, reserve: 120, reloadTime: 2.3, tacReloadMul: 0.78,
    spread: 0.02, adsSpread: 0.26, recoil: 0.016, noise: 82, range: 265,
    adsFov: 42, adsSens: 0.5, penetration: 1, moveMul: 0.92, len: 0.88, sound: 1,
  },
  shotgun: {
    id: 'shotgun', name: 'SPAS-12 Combat Shotgun', shortName: 'SPAS-12', damage: 13.5, bodyCap: 85, rpm: 76, auto: false,
    mag: 8, plusOne: false, reserve: 24, reloadTime: 2.8, tacReloadMul: 1, pellets: 8,
    spread: 0.052, adsSpread: 0.66, recoil: 0.066, noise: 96, range: 46,
    adsFov: 58, adsSens: 0.72, penetration: 0, moveMul: 0.9, len: 0.92, sound: 1.3,
  },
  sniper: {
    id: 'sniper', name: 'Dragunov SD (Suppressed)', shortName: 'DRAGUNOV SD', damage: 150, bodyCap: 150, oneShotBody: true, rpm: 96, auto: false,
    mag: 10, plusOne: true, reserve: 30, reloadTime: 2.55, tacReloadMul: 0.78,
    spread: 0.036, adsSpread: 0.004, recoil: 0.052, noise: 18, range: 360, suppressed: true,
    adsFov: 16, adsSens: 0.2, penetration: 1.6, moveMul: 0.87, scoped: true, len: 1.12, sound: 0,
  },
};
