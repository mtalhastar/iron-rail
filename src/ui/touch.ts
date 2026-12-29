import type { Input } from '../core/input';

/** Derive a concise, high-visibility contextual action label from `#prompt` / `#prompt2` text. */
function deriveAction(raw: string): { label: string; tone: 'green' | 'amber'; locked: boolean; busy: boolean } {
  const clean = raw.trim();
  const s = clean.toLowerCase();
  if (s.startsWith('locked')) return { label: 'LOCKED', tone: 'amber', locked: true, busy: false };
  if (clean.endsWith('…') || clean.endsWith('...')) return { label: 'WORKING…', tone: 'amber', locked: false, busy: true };
  if (s.includes('takedown')) return { label: 'TAKEDOWN', tone: 'green', locked: false, busy: false };
  if (s.includes('zipline')) return { label: 'ZIPLINE', tone: 'green', locked: false, busy: false };
  if (s.includes('hide body')) return { label: 'HIDE BODY', tone: 'green', locked: false, busy: false };
  if (s.includes('crate')) return { label: 'OPEN CRATE', tone: 'green', locked: false, busy: false };
  if (s.includes('hack')) return { label: 'HACK', tone: 'amber', locked: false, busy: false };
  if (s.includes('sabotage')) return { label: 'SABOTAGE', tone: 'amber', locked: false, busy: false };
  if (s.includes('door') || s.includes('gate')) return { label: s.includes('close') ? 'CLOSE DOOR' : 'DOOR', tone: 'green', locked: false, busy: false };
  if (s.includes('deactivate') || s.includes('disable') || s.includes('camera')) return { label: 'DEACTIVATE', tone: 'amber', locked: false, busy: false };
  if (s.includes('code')) return { label: 'TAKE CODES', tone: 'amber', locked: false, busy: false };
  if (s.includes('truck') || s.includes('extract')) return { label: 'START TRUCK', tone: 'green', locked: false, busy: false };
  const stripped = clean
    .replace(/^(tap use[^:]*:|press f:|hold f:|click or f:|f:)\s*/i, '')
    .replace(/\s*\([^)]*\)\s*/g, '')
    .trim()
    .toUpperCase();
  return {
    label: stripped.length > 0 && stripped.length <= 14 ? stripped : 'USE',
    tone: 'green',
    locked: false,
    busy: false,
  };
}

/**
 * Streamlined on-screen tactical controls for phones and tablets (landscape & portrait).
 * Feeds the same Input object as keyboard/mouse:
 * - Left-thumb floating analog stick (push past outer ring to sprint)
 * - Clean 4-button right-thumb arc: FIRE (drag-to-aim while firing), AIM (+ contextual STEADY),
 *   STANCE (tap crouch/stand, hold prone), and JUMP
 * - Zero-polling MutationObserver contextual pills (ACTION, STEADY, RELOAD, +MED, ZOOM, NADE)
 * - Direct HUD-tap shortcuts on `#hudr` (reload, slots 1–4, fire mode) and `#radarWrap` (tactical map)
 */
export function setupTouch(input: Input, actions: { cycleWeapon(): void }) {
  if (!input.touch) return null;

  const css = document.createElement('style');
  css.textContent = `
#touch{position:fixed;inset:0;z-index:5;display:none;touch-action:none;pointer-events:none;font-family:var(--mono,ui-monospace,monospace);user-select:none;-webkit-user-select:none}
#touch .look{position:absolute;inset:0;pointer-events:auto;touch-action:none}
#touch .stick{position:absolute;left:0;bottom:0;width:44%;height:66%;pointer-events:auto;touch-action:none}
@media (max-width:559px){#touch .stick{width:48%;height:56%}}
#touch .ring{position:absolute;width:116px;height:116px;margin:-58px 0 0 -58px;border:2px solid rgba(255,255,255,.26);background:radial-gradient(circle,rgba(255,255,255,.05) 0%,transparent 70%);border-radius:50%;display:none;pointer-events:none;transition:border-color .14s,box-shadow .14s}
#touch .ring.sprinting{border-color:rgba(255,194,74,.85);box-shadow:0 0 18px rgba(255,194,74,.28)}
#touch .knob{position:absolute;left:50%;top:50%;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;background:rgba(238,240,234,.36);border:1.5px solid rgba(255,255,255,.55);box-shadow:0 2px 10px rgba(0,0,0,.4)}
#touch .ring.sprinting .knob{background:rgba(255,194,74,.48);border-color:#ffc24a}
#touch .sprint-tag{position:absolute;left:50%;top:-22px;transform:translateX(-50%);padding:2px 7px;border-radius:999px;background:rgba(12,14,10,.86);border:1px solid #ffc24a;color:#ffc24a;font:800 9px var(--mono,monospace);letter-spacing:.16em;white-space:nowrap;opacity:0;transition:opacity .12s}
#touch .ring.sprinting .sprint-tag{opacity:1}

#touch button.tbtn{position:absolute;padding:0;margin:0;border-radius:50%;background:rgba(8,12,10,.58);border:1.5px solid rgba(255,255,255,.32);box-shadow:0 3px 12px rgba(0,0,0,.4);color:#eef0ea;font:700 10.5px/1.1 var(--mono,system-ui);letter-spacing:.08em;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;pointer-events:auto;touch-action:none;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .08s,background .12s,border-color .12s}
#touch button.tbtn:active{transform:scale(.94)}
#touch button.tbtn small{font-size:7.5px;font-weight:600;letter-spacing:.06em;color:rgba(238,240,234,.68);margin-top:2px}
#touch button.tbtn.on{background:rgba(255,194,74,.32);border-color:#ffc24a;color:#fff7df;box-shadow:0 0 14px rgba(255,194,74,.3)}
#touch button.tbtn.on.prone{background:rgba(93,214,106,.28);border-color:#5dd66a;color:#e0ffe5;box-shadow:0 0 14px rgba(93,214,106,.28)}

/* 4-Button Right-Thumb Arc (ergonomic sweep, >=48px targets, safe-area aware) */
#touch .btn-fire{width:78px;height:78px;right:calc(16px + var(--sar,0px));bottom:calc(20px + var(--sab,0px));background:radial-gradient(circle,rgba(196,46,36,.66) 0%,rgba(116,22,16,.56) 100%);border:2px solid rgba(255,142,126,.85);font-size:12.5px;font-weight:800;letter-spacing:.14em;box-shadow:0 4px 16px rgba(0,0,0,.48),inset 0 0 0 3px rgba(255,142,126,.16)}
#touch .btn-fire.on{background:radial-gradient(circle,rgba(235,68,52,.82) 0%,rgba(155,30,22,.72) 100%);border-color:#ffb3a7;transform:scale(.95)}
#touch .btn-aim{width:54px;height:54px;right:calc(14px + var(--sar,0px));bottom:calc(112px + var(--sab,0px))}
#touch .btn-jump{width:48px;height:48px;right:calc(96px + var(--sar,0px));bottom:calc(104px + var(--sab,0px));font-size:9.5px}
#touch .btn-stance{width:52px;height:52px;right:calc(112px + var(--sar,0px));bottom:calc(18px + var(--sab,0px));font-size:9.5px}

/* Contextual pills (STEADY, ACTION, RELOAD, +MED) */
#touch button.pill{position:relative;min-block-size:44px;min-inline-size:56px;padding:0 13px;border-radius:999px;background:rgba(8,13,11,.74);border:1.5px solid rgba(255,255,255,.32);box-shadow:0 3px 12px rgba(0,0,0,.42);color:#eef0ea;font:800 10px/1 var(--mono,system-ui);letter-spacing:.11em;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap;pointer-events:auto;touch-action:none;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .08s,background .14s,border-color .14s,opacity .14s}
#touch button.pill:active{transform:scale(.95)}
#touch button.pill[hidden]{display:none!important}

#touch button.btn-steady{position:absolute;right:calc(12px + var(--sar,0px));bottom:calc(172px + var(--sab,0px));min-inline-size:64px;border-color:rgba(93,214,106,.58);color:#c9f7d0}
#touch button.btn-steady.on{background:rgba(93,214,106,.34);border-color:#5dd66a;color:#fff;box-shadow:0 0 14px rgba(93,214,106,.36)}

#touch button.btn-action{position:absolute;right:calc(82px + var(--sar,0px));bottom:calc(162px + var(--sab,0px));min-block-size:46px;min-inline-size:108px;padding:0 16px;font-size:11px;letter-spacing:.13em;background:rgba(14,40,22,.86);border:2px solid #5dd66a;color:#eaffed;box-shadow:0 0 18px rgba(93,214,106,.38)}
#touch button.btn-action::before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor;flex:none}
#touch button.btn-action.amber{background:rgba(44,30,8,.88);border-color:#ffc24a;color:#fff1cf;box-shadow:0 0 18px rgba(255,194,74,.36)}
#touch button.btn-action.locked{background:rgba(20,18,14,.76);border-color:rgba(255,194,74,.35);color:rgba(255,225,170,.65);box-shadow:none}
@media (prefers-reduced-motion: no-preference){
  #touch .btn-action:not(.locked):not(.busy){animation:actpulse 1.35s ease-in-out infinite}
  #touch .pill.urgent{animation:urgpulse 1.1s ease-in-out infinite}
}
@keyframes actpulse{50%{transform:scale(1.045)}}
@keyframes urgpulse{50%{box-shadow:0 0 16px rgba(255,194,74,.55);border-color:#ffc24a}}

/* Contextual RELOAD + MED tray */
#touch .supp-tray{position:absolute;right:calc(170px + var(--sar,0px));bottom:calc(18px + var(--sab,0px));display:flex;flex-direction:column-reverse;align-items:flex-end;gap:8px;pointer-events:none}
#touch .btn-reload{border-color:rgba(255,194,74,.55);color:#ffe7b3}
#touch .btn-reload.urgent{background:rgba(130,28,20,.78);border-color:#ff6a5a;color:#fff}
#touch .btn-med{border-color:rgba(93,214,106,.62);background:rgba(14,42,22,.74);color:#caffd2}

/* Compact Top Utility Bar + Pause */
#touch .pause-btn{position:absolute;top:calc(6px + var(--sat,0px));right:calc(8px + var(--sar,0px));width:44px;height:44px;border-radius:10px;font-size:11px;font-weight:800;letter-spacing:.14em}
#touch .util-bar{position:absolute;top:calc(6px + var(--sat,0px));right:calc(58px + var(--sar,0px));display:flex;align-items:center;justify-content:flex-end;gap:6px;pointer-events:none}
#touch .util-bar button.pill{min-block-size:44px;min-inline-size:48px;padding:0 11px;border-radius:10px;font-size:9.5px}
#touch .util-bar button.pill.on{background:rgba(255,194,74,.32);border-color:#ffc24a;color:#fff8e4}
#touch .util-bar button.pill.cd{opacity:.48}
#touch .util-bar .btn-zoom{border-color:rgba(140,255,175,.65);color:#afffc6;background:rgba(8,28,16,.8)}

/* Portrait adaptation for contextual & utility trays */
@media (max-width:559px){
  #touch button.btn-action{right:calc(12px + var(--sar,0px));bottom:calc(222px + var(--sab,0px))}
  #touch .supp-tray{right:calc(12px + var(--sar,0px));bottom:calc(276px + var(--sab,0px));flex-direction:row;justify-content:flex-end}
  #touch .util-bar{top:calc(140px + var(--sat,0px));right:calc(8px + var(--sar,0px));gap:4px;flex-wrap:wrap;max-width:162px}
  #touch .util-bar button.pill{min-inline-size:46px;padding:0 9px}
  body.touch:has(#radarWrap.off) #touch .util-bar{top:calc(56px + var(--sat,0px))}
}

/* Direct HUD-tap badges on #radarWrap & #hudr */
.touch .radar-map-badge{position:absolute;bottom:3px;left:50%;transform:translateX(-50%);padding:1px 5px;border-radius:4px;background:rgba(8,12,10,.84);border:1px solid rgba(255,194,74,.48);font:800 7.5px/1.2 var(--mono,monospace);letter-spacing:.14em;color:#ffc24a;z-index:3;pointer-events:none}
.touch .hudr-bar{display:flex;align-items:center;justify-content:flex-end;gap:5px;margin-top:4px}
.touch .hudr-fmode{position:relative;padding:2px 7px;min-height:22px;border-radius:4px;border:1px solid rgba(255,194,74,.45);background:rgba(255,194,74,.12);color:#ffc24a;font:800 8.5px/1 var(--mono,monospace);letter-spacing:.12em;cursor:pointer;touch-action:manipulation}
.touch .hudr-fmode::after{content:'';position:absolute;inset:-4px -8px -10px -8px}
.touch .hudr-fmode[hidden]{display:none!important}
.touch .hudr-rl{font:700 8px/1 var(--mono,monospace);letter-spacing:.1em;color:rgba(255,194,74,.82)}
.touch .hudr-rl[hidden]{display:none!important}
body.won #touch{display:none!important}`;
  document.head.appendChild(css);

  const root = document.createElement('div');
  root.id = 'touch';
  root.innerHTML = `
    <div class="look"></div>
    <div class="stick"><div class="ring"><span class="sprint-tag" aria-hidden="true">▲ SPRINT</span><div class="knob"></div></div></div>
    <button type="button" class="tbtn btn-fire" aria-label="Fire weapon">FIRE</button>
    <button type="button" class="tbtn btn-aim" aria-label="Aim down sights" aria-pressed="false">AIM</button>
    <button type="button" class="tbtn btn-jump" aria-label="Jump">JUMP</button>
    <button type="button" class="tbtn btn-stance" aria-label="Tap to crouch or stand, hold for prone"><span>STAND</span><small>HOLD·PRONE</small></button>
    <button type="button" class="pill btn-steady" aria-label="Steady aim breath" hidden>STEADY</button>
    <button type="button" class="pill btn-action" aria-label="Context action" hidden>USE</button>
    <div class="supp-tray">
      <button type="button" class="pill btn-reload" aria-label="Reload weapon" hidden>RELOAD</button>
      <button type="button" class="pill btn-med" aria-label="Use field medkit" hidden>+MED</button>
    </div>
    <div class="util-bar">
      <button type="button" class="pill btn-zoom" aria-label="Toggle scope or binocular zoom" hidden>ZOOM</button>
      <button type="button" class="pill btn-therm" aria-label="Toggle thermal vision">THERM</button>
      <button type="button" class="pill btn-bino" aria-label="Toggle binoculars">BINO</button>
      <button type="button" class="pill btn-lure" aria-label="Toss distraction lure">LURE</button>
      <button type="button" class="pill btn-nade" aria-label="Hold to aim grenade, release to throw" hidden>NADE</button>
      <button type="button" class="pill btn-map" aria-label="Open tactical map" hidden>MAP</button>
    </div>
    <button type="button" class="tbtn pause-btn" aria-label="Pause game">II</button>
  `;
  document.body.appendChild(root);

  const q = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const look = q<HTMLElement>('.look');
  const stick = q<HTMLElement>('.stick');
  const ring = q<HTMLElement>('.ring');
  const knob = q<HTMLElement>('.knob');
  const fireBtn = q<HTMLButtonElement>('.btn-fire');
  const aimBtn = q<HTMLButtonElement>('.btn-aim');
  const jumpBtn = q<HTMLButtonElement>('.btn-jump');
  const stanceBtn = q<HTMLButtonElement>('.btn-stance');
  const stanceMain = stanceBtn.querySelector('span')!;
  const stanceSub = stanceBtn.querySelector('small')!;
  const steadyBtn = q<HTMLButtonElement>('.btn-steady');
  const actionBtn = q<HTMLButtonElement>('.btn-action');
  const reloadBtn = q<HTMLButtonElement>('.btn-reload');
  const medBtn = q<HTMLButtonElement>('.btn-med');
  const zoomBtn = q<HTMLButtonElement>('.btn-zoom');
  const thermBtn = q<HTMLButtonElement>('.btn-therm');
  const binoBtn = q<HTMLButtonElement>('.btn-bino');
  const lureBtn = q<HTMLButtonElement>('.btn-lure');
  const nadeBtn = q<HTMLButtonElement>('.btn-nade');
  const mapBtn = q<HTMLButtonElement>('.btn-map');
  const pauseBtn = q<HTMLButtonElement>('.pause-btn');

  const key = (code: string, down: boolean) => dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const tap = (code: string) => { key(code, true); setTimeout(() => key(code, false), 60); };
  const LOOK = 2.4;
  const addLook = (dx: number, dy: number) => { input.dx += dx * LOOK; input.dy += dy * LOOK; };

  // ---- Shared ShiftLeft coordinator (stick outer-ring sprint + STEADY hold-breath never clobber each other)
  let stickSprint = false, steadyHeld = false, steadyLatched = false, shiftDown = false;
  let steadyTimer = 0;
  const syncShift = () => {
    const want = stickSprint || steadyHeld || steadyLatched;
    if (want !== shiftDown) { shiftDown = want; key('ShiftLeft', want); }
    steadyBtn.classList.toggle('on', steadyHeld || steadyLatched);
  };
  const clearSteady = () => {
    steadyHeld = false;
    steadyLatched = false;
    clearTimeout(steadyTimer);
    syncShift();
  };

  // ---- Camera look drag helper with safe pointer capture cleanup
  const drags = new Map<number, { x: number; y: number }>();
  const startDrag = (e: PointerEvent) => drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const moveDrag = (e: PointerEvent) => {
    const d = drags.get(e.pointerId);
    if (!d) return;
    addLook(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX; d.y = e.clientY;
  };
  const endDrag = (e: PointerEvent) => drags.delete(e.pointerId);
  const capture = (
    el: HTMLElement,
    down: (e: PointerEvent) => void,
    move: (e: PointerEvent) => void,
    up: (e: PointerEvent) => void,
  ) => {
    const active = new Set<number>();
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      active.add(e.pointerId);
      try { el.setPointerCapture(e.pointerId); } catch {}
      down(e);
    });
    el.addEventListener('pointermove', e => {
      if (!active.has(e.pointerId)) return;
      e.preventDefault();
      move(e);
    });
    const finish = (e: Event) => {
      const pe = e as PointerEvent;
      if (!active.has(pe.pointerId)) return;
      active.delete(pe.pointerId);
      up(pe);
    };
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(t, finish);
  };

  capture(look, startDrag, moveDrag, endDrag);

  // ---- Left-thumb floating analog stick (push past ring ny < -1.08 to sprint)
  let stickId = -1, ox = 0, oy = 0;
  const moveHeld = new Set<string>();
  const setMoveKeys = (want: Set<string>) => {
    for (const k of moveHeld) if (!want.has(k)) { key(k, false); moveHeld.delete(k); }
    for (const k of want) if (!moveHeld.has(k)) { key(k, true); moveHeld.add(k); }
  };
  capture(
    stick,
    e => {
      if (stickId !== -1) return;
      stickId = e.pointerId; ox = e.clientX; oy = e.clientY;
      ring.style.display = 'block';
      ring.style.left = ox + 'px';
      ring.style.top = oy + 'px';
      ring.classList.remove('sprinting');
      knob.style.transform = '';
    },
    e => {
      if (e.pointerId !== stickId) return;
      const R = 52, dx = e.clientX - ox, dy = e.clientY - oy, len = Math.hypot(dx, dy);
      const k = Math.min(1, (R * 1.22) / (len || 1));
      knob.style.transform = `translate(${(dx * k).toFixed(1)}px,${(dy * k).toFixed(1)}px)`;
      const nx = dx / R, ny = dy / R, want = new Set<string>();
      if (ny < -0.32) want.add('KeyW');
      if (ny > 0.32) want.add('KeyS');
      if (nx < -0.32) want.add('KeyA');
      if (nx > 0.32) want.add('KeyD');
      if (want.size > 0 && steadyLatched) { steadyLatched = false; clearTimeout(steadyTimer); }
      stickSprint = ny < -1.08;
      ring.classList.toggle('sprinting', stickSprint);
      setMoveKeys(want);
      syncShift();
    },
    e => {
      if (e.pointerId !== stickId) return;
      stickId = -1;
      ring.style.display = 'none';
      ring.classList.remove('sprinting');
      stickSprint = false;
      setMoveKeys(new Set());
      syncShift();
    },
  );

  // ---- Right-Thumb Arc: FIRE (drag-to-aim while firing), AIM (+ contextual STEADY), STANCE, JUMP
  capture(
    fireBtn,
    e => { input.buttons.add(0); input.btnPressed.add(0); fireBtn.classList.add('on'); startDrag(e); },
    moveDrag,
    e => { input.buttons.delete(0); fireBtn.classList.remove('on'); endDrag(e); },
  );

  let aiming = false, binoOpen = false;
  const syncAim = (on: boolean) => {
    aiming = on;
    aiming ? input.buttons.add(2) : input.buttons.delete(2);
    aimBtn.classList.toggle('on', aiming);
    aimBtn.setAttribute('aria-pressed', String(aiming));
    steadyBtn.hidden = !(aiming && !binoOpen);
    if (!aiming || binoOpen) clearSteady();
  };
  capture(
    aimBtn,
    e => { syncAim(!aiming); startDrag(e); },
    moveDrag,
    endDrag,
  );

  let steadyDownAt = 0;
  capture(
    steadyBtn,
    () => {
      if (steadyLatched) { clearSteady(); steadyDownAt = 0; return; }
      steadyDownAt = performance.now();
      steadyHeld = true;
      syncShift();
    },
    () => {},
    e => {
      if (!steadyDownAt) return;
      const dur = performance.now() - steadyDownAt;
      steadyDownAt = 0;
      steadyHeld = false;
      if (e.type === 'pointerup' && dur < 250 && aiming && !binoOpen) {
        steadyLatched = true;
        clearTimeout(steadyTimer);
        steadyTimer = window.setTimeout(() => { steadyLatched = false; syncShift(); }, 4100);
      }
      syncShift();
    },
  );

  jumpBtn.addEventListener('pointerdown', e => { e.preventDefault(); tap('Space'); });

  // Smart STANCE button: short tap (<280ms) -> KeyC (Crouch/Stand); hold (>=280ms) -> KeyZ (Prone) + light haptic
  let stanceTimer = 0, proneTriggered = false;
  capture(
    stanceBtn,
    () => {
      proneTriggered = false;
      clearTimeout(stanceTimer);
      stanceTimer = window.setTimeout(() => {
        proneTriggered = true;
        tap('KeyZ');
        try { navigator.vibrate?.(18); } catch {}
      }, 280);
    },
    () => {},
    e => {
      clearTimeout(stanceTimer);
      if (!proneTriggered && e.type === 'pointerup') tap('KeyC');
    },
  );

  // ---- Contextual ACTION pill (KeyF)
  let actionLocked = false;
  actionBtn.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!actionLocked) tap('KeyF');
  });

  // ---- Contextual RELOAD (KeyR) & +MED (KeyH)
  reloadBtn.addEventListener('pointerdown', e => { e.preventDefault(); tap('KeyR'); });
  medBtn.addEventListener('pointerdown', e => { e.preventDefault(); tap('KeyH'); });

  // ---- Top Utility Bar: ZOOM, THERM, BINO, LURE, NADE (hold-and-drag to aim arc, release to throw), MAP fallback, II Pause
  zoomBtn.addEventListener('pointerdown', e => { e.preventDefault(); input.wheel = 1; });
  thermBtn.addEventListener('pointerdown', e => { e.preventDefault(); tap('KeyN'); });
  binoBtn.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (aiming) syncAim(false);
    tap('KeyB');
  });
  lureBtn.addEventListener('pointerdown', e => { e.preventDefault(); tap('KeyT'); });

  let nadeHeld = false;
  capture(
    nadeBtn,
    e => {
      if (aiming) syncAim(false);
      nadeHeld = true;
      key('KeyG', true);
      nadeBtn.classList.add('on');
      startDrag(e);
    },
    moveDrag,
    e => {
      if (nadeHeld) { nadeHeld = false; key('KeyG', false); }
      nadeBtn.classList.remove('on');
      endDrag(e);
    },
  );

  mapBtn.addEventListener('pointerdown', e => { e.preventDefault(); tap('KeyM'); });

  const resetAll = () => {
    clearTimeout(stanceTimer);
    stickId = -1;
    ring.style.display = 'none';
    ring.classList.remove('sprinting');
    stickSprint = false;
    setMoveKeys(new Set());
    clearSteady();
    drags.clear();
    input.buttons.delete(0);
    fireBtn.classList.remove('on');
    if (nadeHeld) { nadeHeld = false; key('KeyG', false); nadeBtn.classList.remove('on'); }
    if (aiming) syncAim(false);
  };

  pauseBtn.addEventListener('pointerdown', e => {
    e.preventDefault();
    resetAll();
    input.unlock();
  });
  addEventListener('blur', resetAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetAll(); });

  // ---- Direct HUD-Tap Shortcuts: #radarWrap -> Tactical Map (KeyM), #hudr -> Reload / Slots 1-4 / Fire Mode (KeyX)
  const radarWrap = document.getElementById('radarWrap')!;
  const mapBadge = document.createElement('span');
  mapBadge.className = 'radar-map-badge';
  mapBadge.setAttribute('aria-hidden', 'true');
  mapBadge.textContent = 'MAP';
  radarWrap.appendChild(mapBadge);
  radarWrap.setAttribute('role', 'button');
  radarWrap.setAttribute('aria-label', 'Open tactical map');
  radarWrap.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    tap('KeyM');
  });

  // Full-screen map canvas: tap anywhere outside UPLINK SAVE button to close
  document.getElementById('map')!.addEventListener('pointerdown', e => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    tap('KeyM');
  });

  const hudr = document.getElementById('hudr')!;
  const weaponEl = document.getElementById('weapon')!;
  const ammoEl = document.getElementById('ammo')!;
  const reloadHudEl = document.getElementById('reload')!;
  const nadesEl = document.getElementById('nades')!;
  const medsEl = document.getElementById('meds')!;
  const hpnumEl = document.getElementById('hpnum')!;
  const stanceEl = document.getElementById('stance')!;
  const binosEl = document.getElementById('binos')!;
  const binoInfoEl = document.getElementById('binoInfo')!;
  const prompt1 = document.getElementById('prompt')!;
  const prompt2 = document.getElementById('prompt2')!;

  const hudrBar = document.createElement('div');
  hudrBar.className = 'hudr-bar';
  hudrBar.innerHTML = `<span class="hudr-rl" hidden>↻ RELOAD</span><button type="button" class="hudr-fmode" aria-label="Toggle semi or auto fire mode" hidden>AUTO</button>`;
  hudr.appendChild(hudrBar);
  const rlHint = hudrBar.querySelector('.hudr-rl') as HTMLElement;
  const fmodeBtn = hudrBar.querySelector('.hudr-fmode') as HTMLButtonElement;
  let localSemi = false;

  hudr.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    const t = e.target as HTMLElement;
    if (t.closest('.hudr-fmode')) {
      localSemi = !localSemi;
      tap('KeyX');
      syncWeaponHud();
      return;
    }
    const slot = t.closest('#slots span');
    if (slot) {
      const n = slot.textContent?.trim();
      if (n && /^[1-7]$/.test(n)) tap('Digit' + n);
      return;
    }
    if (t.closest('#ammo, #weapon, .hudr-rl')) {
      tap('KeyR');
      return;
    }
    actions.cycleWeapon();
  });

  // Portrait orientation hint dismiss button in #menu
  document.querySelector('.orient-dismiss')?.addEventListener('click', e => {
    e.stopPropagation();
    const tip = (e.currentTarget as HTMLElement).closest('.orient-tip') as HTMLElement | null;
    if (tip) tip.hidden = true;
  });

  // ---- Zero-polling MutationObservers syncing contextual mobile UI directly from HUD state
  const syncPrompts = () => {
    const p1On = prompt1.style.display === 'block' && (prompt1.textContent?.trim().length ?? 0) > 0;
    const p2On = prompt2.style.display === 'block' && (prompt2.textContent?.trim().length ?? 0) > 0;
    if (!p1On && !p2On) {
      actionBtn.hidden = true;
      return;
    }
    const raw = (p1On ? prompt1.textContent : prompt2.textContent) ?? '';
    const info = deriveAction(raw);
    actionLocked = info.locked;
    actionBtn.textContent = info.label;
    actionBtn.classList.toggle('amber', info.tone === 'amber');
    actionBtn.classList.toggle('locked', info.locked);
    actionBtn.classList.toggle('busy', info.busy);
    actionBtn.hidden = false;
  };
  const promptObs = new MutationObserver(syncPrompts);
  for (const p of [prompt1, prompt2]) {
    promptObs.observe(p, { attributes: true, attributeFilter: ['style'], childList: true, characterData: true, subtree: true });
  }

  const syncStance = () => {
    const s = (stanceEl.textContent ?? '').toLowerCase();
    const mode = s.includes('prone') ? 'prone' : s.includes('crouch') ? 'crouch' : 'stand';
    stanceMain.textContent = mode.toUpperCase();
    stanceSub.textContent = mode === 'prone' ? 'TAP·CROUCH' : 'HOLD·PRONE';
    stanceBtn.classList.toggle('on', mode !== 'stand');
    stanceBtn.classList.toggle('prone', mode === 'prone');
  };
  new MutationObserver(syncStance).observe(stanceEl, { childList: true, characterData: true, subtree: true });

  const maxMags: Record<string, number> = { knife: 0, pistol: 12, deagle: 7, smg: 30, rifle: 30, shotgun: 8, sniper: 10 };
  let lastWeaponKey = '';
  const syncWeaponHud = () => {
    const wTxt = (weaponEl.textContent ?? '').trim();
    const wLow = wTxt.toLowerCase();
    const wKey = wLow.includes('knife') ? 'knife'
      : wLow.includes('dragunov') || wLow.includes('sniper') ? 'sniper'
      : wLow.includes('eagle') ? 'deagle'
      : wLow.includes('akm') || wLow.includes('rifle') ? 'rifle'
      : wLow.includes('mp5') || wLow.includes('smg') ? 'smg'
      : wLow.includes('spas') || wLow.includes('shotgun') ? 'shotgun'
      : 'pistol';
    if (wKey !== lastWeaponKey) { lastWeaponKey = wKey; localSemi = false; }

    // Fire-mode pill on #hudr only when rifle/smg is equipped
    const hasSelectFire = wKey === 'rifle' || wKey === 'smg';
    fmodeBtn.hidden = !hasSelectFire;
    if (hasSelectFire) {
      const explicitSemi = /\bsemi\b/i.test(wTxt);
      const explicitAuto = /\bauto\b/i.test(wTxt);
      fmodeBtn.textContent = explicitSemi ? 'SEMI' : explicitAuto ? 'AUTO' : localSemi ? 'SEMI' : 'AUTO';
    }

    // Parse "mag / reserve" from #ammo
    const m = (ammoEl.textContent ?? '').match(/(\d+)\s*\/\s*(\d+)/);
    const isReloading = reloadHudEl.style.display === 'block';
    if (!m || isReloading) {
      reloadBtn.hidden = true;
      rlHint.hidden = true;
      return;
    }
    const mag = Number(m[1]), reserve = Number(m[2]);
    if (mag > (maxMags[wKey] ?? 0)) maxMags[wKey] = mag;
    const cap = maxMags[wKey] ?? 12;
    const canReload = reserve > 0 && mag < cap;
    const low = mag === 0 || mag <= Math.max(2, Math.ceil(cap * 0.25));
    rlHint.hidden = !canReload;
    reloadBtn.hidden = !canReload;
    if (canReload) {
      reloadBtn.textContent = mag === 0 ? 'EMPTY · R' : 'RELOAD';
      reloadBtn.classList.toggle('urgent', low);
    }
  };
  const weapObs = new MutationObserver(syncWeaponHud);
  weapObs.observe(weaponEl, { childList: true, characterData: true, subtree: true });
  weapObs.observe(ammoEl, { childList: true, characterData: true, subtree: true });
  weapObs.observe(reloadHudEl, { attributes: true, attributeFilter: ['style'] });

  const syncMeds = () => {
    const empty = medsEl.classList.contains('empty');
    const hp = parseInt(hpnumEl.textContent ?? '100', 10);
    const txt = medsEl.textContent ?? '';
    const healing = /healing/i.test(txt);
    const show = !empty && (hp < 100 || healing);
    medBtn.hidden = !show;
    if (show) {
      const cnt = txt.match(/(\d+)/)?.[1];
      medBtn.textContent = healing ? 'HEALING…' : cnt ? `+MED · ${cnt}` : '+MED';
      medBtn.classList.toggle('urgent', !healing && hp < 50);
    }
  };
  const medObs = new MutationObserver(syncMeds);
  medObs.observe(medsEl, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
  medObs.observe(hpnumEl, { childList: true, characterData: true, subtree: true });

  const syncGadgets = () => {
    const txt = nadesEl.textContent ?? '';
    const n = Number(txt.match(/GRENADES\s+(\d+)/i)?.[1] ?? '0');
    nadeBtn.hidden = n <= 0;
    if (n > 0) nadeBtn.textContent = `NADE · ${n}`;
    lureBtn.classList.toggle('cd', txt.includes('…'));
  };
  new MutationObserver(syncGadgets).observe(nadesEl, { childList: true, characterData: true, subtree: true });

  const syncBinos = () => {
    const scopeEl = document.getElementById('sniperScope');
    const scopeInfoEl = document.getElementById('sniperScopeInfo');
    const scopeOpen = scopeEl?.style.display === 'block';
    binoOpen = binosEl.style.display === 'block';
    binoBtn.classList.toggle('on', binoOpen);
    zoomBtn.hidden = !(binoOpen || scopeOpen);
    if (binoOpen) {
      const z = (binoInfoEl.textContent ?? '').includes('8.0') ? '8× › 4×' : '4× › 8×';
      zoomBtn.textContent = `ZOOM ${z}`;
      steadyBtn.hidden = true;
      clearSteady();
    } else if (scopeOpen) {
      const z = (scopeInfoEl?.textContent ?? '').includes('10.0') ? '10× › 4.5×' : '4.5× › 10×';
      zoomBtn.textContent = `ZOOM ${z}`;
      steadyBtn.hidden = !aiming;
    } else {
      steadyBtn.hidden = !aiming;
    }
  };
  const binoObs = new MutationObserver(syncBinos);
  binoObs.observe(binosEl, { attributes: true, attributeFilter: ['style'] });
  binoObs.observe(binoInfoEl, { childList: true, characterData: true, subtree: true });
  // Observe dynamically attached #sniperScope and #thermBadge once present
  queueMicrotask(() => {
    const sc = document.getElementById('sniperScope'), sci = document.getElementById('sniperScopeInfo');
    if (sc) binoObs.observe(sc, { attributes: true, attributeFilter: ['style'] });
    if (sci) binoObs.observe(sci, { childList: true, characterData: true, subtree: true });
    const tb = document.getElementById('thermBadge');
    if (tb) {
      const syncTherm = () => thermBtn.classList.toggle('on', tb.style.display === 'block' && (tb.textContent ?? '').includes('ACTIVE'));
      new MutationObserver(syncTherm).observe(tb, { attributes: true, attributeFilter: ['style'], childList: true, characterData: true, subtree: true });
    }
  });

  const syncRadar = () => { mapBtn.hidden = !radarWrap.classList.contains('off'); };
  new MutationObserver(syncRadar).observe(radarWrap, { attributes: true, attributeFilter: ['class'] });

  // Initial state sync
  syncPrompts();
  syncStance();
  syncWeaponHud();
  syncMeds();
  syncGadgets();
  syncBinos();
  syncRadar();

  return {
    show(on: boolean) {
      root.style.display = on ? 'block' : 'none';
      if (!on) resetAll();
    },
  };
}
