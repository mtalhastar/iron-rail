export type Difficulty = 'easy' | 'normal' | 'hard';
const q = new URLSearchParams(location.search).get('diff') ?? localStorage.ironRailDiff;
export let difficulty: Difficulty = q === 'easy' || q === 'hard' ? q : 'normal';
const TABLE = {
  easy:   { reaction: 1.0,  hit10: 0.35, hit40: 0.08, dmg: 6,  meter: 0.6 },
  normal: { reaction: 0.6,  hit10: 0.50, hit40: 0.15, dmg: 10, meter: 1 },
  hard:   { reaction: 0.35, hit10: 0.70, hit40: 0.25, dmg: 14, meter: 1.5 },
};
/** Live tuning values; guards read these every tick, so changing difficulty applies immediately. */
export const DIFF = { ...TABLE[difficulty] };
export function setDifficulty(d: Difficulty) { difficulty = d; Object.assign(DIFF, TABLE[d]); localStorage.ironRailDiff = d; }
export const VISION = { fov: 105, range: 40, sniperRange: 75, cameraFov: 60, cameraRange: 36 };
export const SOUND = { walk: 4, sprint: 12, crouch: 0, prone: 0, body: 10 };
