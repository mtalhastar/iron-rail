export interface WeaponDef {
  id: 'pistol' | 'rifle' | 'smg' | 'shotgun'; name: string;
  damage: number; rpm: number; auto: boolean;
  mag: number; reserve: number; reloadTime: number;
  spread: number;      // radians, standing still hip fire
  adsSpread: number;   // multiplier when aiming
  recoil: number;      // radians of pitch kick per shot
  noise: number;       // metres, heard by guards
  range: number; adsFov: number; adsSens: number;
  pellets?: number;     // shotgun: rays per shot (damage is per pellet)
  len: number; sound: number; // viewmodel length, gunshot loudness
}
export const WEAPONS: Record<string, WeaponDef> = {
  pistol: { id: 'pistol', name: 'Suppressed pistol', damage: 34, rpm: 300, auto: false, mag: 12, reserve: 48, reloadTime: 1.6,
            spread: 0.012, adsSpread: 0.25, recoil: 0.012, noise: 8, range: 120, adsFov: 62, adsSens: 0.7, len: 0.3, sound: 0 },
  rifle:  { id: 'rifle', name: 'Assault rifle', damage: 28, rpm: 650, auto: true, mag: 30, reserve: 120, reloadTime: 2.2,
            spread: 0.022, adsSpread: 0.3, recoil: 0.016, noise: 80, range: 250, adsFov: 50, adsSens: 0.55, len: 0.85, sound: 1 },
  smg:    { id: 'smg', name: 'SMG', damage: 20, rpm: 850, auto: true, mag: 25, reserve: 0, reloadTime: 1.8,
            spread: 0.03, adsSpread: 0.4, recoil: 0.011, noise: 55, range: 150, adsFov: 58, adsSens: 0.7, len: 0.5, sound: 0.6 },
  shotgun:{ id: 'shotgun', name: 'Shotgun', damage: 14, rpm: 70, auto: false, mag: 6, reserve: 0, reloadTime: 2.8, pellets: 8,
            spread: 0.055, adsSpread: 0.7, recoil: 0.07, noise: 95, range: 45, adsFov: 62, adsSens: 0.75, len: 0.9, sound: 1.3 },
};
