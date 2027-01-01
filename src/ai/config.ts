export type Difficulty = 'easy' | 'normal' | 'hard';
const q = new URLSearchParams(location.search).get('diff') ?? localStorage.ironRailDiff;
export let difficulty: Difficulty = q === 'easy' || q === 'hard' ? q : 'normal';

/**
 * Rebalanced IGI-2 tactical difficulty curve:
 * - Easy ("Operative"): forgiving stealth detection window, 5 Map Computer uplink saves, but gunfire is genuinely dangerous (~8 hits kill, not 42!).
 * - Normal ("Covert Strike"): sharp patrol reactions, 3 uplink saves, lethal 5-6 hit firefights, cover-flushing grenades.
 * - Hard ("IGI Commando"): razor-sharp 0.28s reactions, 4-hit lethal rifle bursts, 1 uplink save, fast detection.
 * `squads` = 2-man barracks squads available for the WHOLE mission (never endless); `squadGap` = seconds between them.
 * `radio` = seconds between radio check-ins; a dead guard who does not answer gets a search party.
 */
const TABLE = {
  easy:   { reaction: 0.62, hit10: 0.46, hit40: 0.16, dmg: 13, meter: 0.82, maxShooters: 3, saves: 5, squads: 1, squadGap: 45, radio: 120 },
  normal: { reaction: 0.44, hit10: 0.58, hit40: 0.24, dmg: 18, meter: 1.08, maxShooters: 4, saves: 3, squads: 2, squadGap: 34, radio: 80 },
  hard:   { reaction: 0.28, hit10: 0.72, hit40: 0.33, dmg: 25, meter: 1.48, maxShooters: 4, saves: 1, squads: 4, squadGap: 26, radio: 52 },
};

/** Live tuning values; guards read these every tick, so changing difficulty applies immediately. */
export const DIFF = { ...TABLE[difficulty] };
export function setDifficulty(d: Difficulty) { difficulty = d; Object.assign(DIFF, TABLE[d]); localStorage.ironRailDiff = d; }
export const VISION = { fov: 108, range: 42, sniperRange: 88, cameraFov: 62, cameraRange: 38 };
export const SOUND = { walk: 5.2, sprint: 13.5, crouch: 1.7, prone: 0, body: 11 };
