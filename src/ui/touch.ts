import type { Input } from '../core/input';

/**
 * On-screen controls for phones and tablets. They feed the same Input object the keyboard and mouse use:
 * buttons send key codes (so every existing key handler works), the left stick holds WASD, and dragging
 * anywhere else (or on FIRE) turns the camera.
 */
export function setupTouch(input: Input, actions: { cycleWeapon(): void }) {
  if (!input.touch) return null;
  const css = document.createElement('style');
  css.textContent = `
#touch{position:fixed;inset:0;z-index:5;display:none;touch-action:none}
#touch .look{position:absolute;inset:0}
#touch .stick{position:absolute;left:0;bottom:0;width:42%;height:62%}
#touch .ring{position:absolute;width:120px;height:120px;margin:-60px 0 0 -60px;border:2px solid #fff4;border-radius:50%;display:none;pointer-events:none}
#touch .knob{position:absolute;left:50%;top:50%;width:52px;height:52px;margin:-26px 0 0 -26px;border-radius:50%;background:#fff5}
#touch .btn{position:absolute;width:58px;height:58px;border-radius:50%;background:#0006;border:1.5px solid #fff6;color:#fff;font:600 11px system-ui;letter-spacing:.06em;display:flex;align-items:center;justify-content:center;text-align:center;user-select:none;-webkit-user-select:none}
#touch .btn.on{background:#ffd23f88;border-color:#ffd23f}
#touch .btn.ready{border-color:#5dd66a;background:#5dd66a55;animation:usepulse 1s infinite}@keyframes usepulse{50%{transform:scale(1.08)}}
#touch .btn.big{width:84px;height:84px;font-size:13px;background:#a0201c66;border-color:#ff8a7a}
#touch .btn.sm{width:46px;height:40px;border-radius:10px;font-size:10px}
body.won #touch{display:none!important}`;
  document.head.appendChild(css);

  const root = document.createElement('div'); root.id = 'touch';
  root.innerHTML = `<div class="look"></div><div class="stick"><div class="ring"><div class="knob"></div></div></div>`;
  document.body.appendChild(root);
  const look = root.querySelector('.look') as HTMLElement, stick = root.querySelector('.stick') as HTMLElement;
  const ring = root.querySelector('.ring') as HTMLElement, knob = root.querySelector('.knob') as HTMLElement;

  const key = (code: string, down: boolean) => dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
  const tap = (code: string) => { key(code, true); setTimeout(() => key(code, false), 60); };
  const LOOK = 2.4; // touch pixels are coarse compared to a mouse
  const addLook = (dx: number, dy: number) => { input.dx += dx * LOOK; input.dy += dy * LOOK; };

  // ---- camera: drag on empty screen
  const drags = new Map<number, { x: number; y: number }>();
  const startDrag = (e: PointerEvent) => drags.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const moveDrag = (e: PointerEvent) => { const d = drags.get(e.pointerId); if (!d) return; addLook(e.clientX - d.x, e.clientY - d.y); d.x = e.clientX; d.y = e.clientY; };
  const endDrag = (e: PointerEvent) => drags.delete(e.pointerId);
  const capture = (el: HTMLElement, down: (e: PointerEvent) => void, move: (e: PointerEvent) => void, up: (e: PointerEvent) => void) => {
    el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); down(e); });
    el.addEventListener('pointermove', e => { e.preventDefault(); move(e); });
    for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, e => up(e as PointerEvent));
  };
  capture(look, startDrag, moveDrag, endDrag);

  // ---- movement stick (appears where the thumb lands)
  let stickId = -1, ox = 0, oy = 0; const held = new Set<string>();
  const setKeys = (want: Set<string>) => { for (const k of held) if (!want.has(k)) { key(k, false); held.delete(k); } for (const k of want) if (!held.has(k)) { key(k, true); held.add(k); } };
  capture(stick, e => { if (stickId !== -1) return; stickId = e.pointerId; ox = e.clientX; oy = e.clientY; ring.style.display = 'block'; ring.style.left = ox + 'px'; ring.style.top = oy + 'px'; knob.style.transform = ''; },
    e => {
      if (e.pointerId !== stickId) return;
      const R = 55, dx = e.clientX - ox, dy = e.clientY - oy, len = Math.hypot(dx, dy), k = Math.min(1, R / (len || 1));
      knob.style.transform = `translate(${dx * k}px,${dy * k}px)`;
      const nx = dx / R, ny = dy / R, want = new Set<string>();
      if (ny < -0.35) want.add('KeyW'); if (ny > 0.35) want.add('KeyS'); if (nx < -0.35) want.add('KeyA'); if (nx > 0.35) want.add('KeyD');
      if (ny < -1.15) want.add('ShiftLeft'); // push past the ring to sprint
      setKeys(want);
    },
    e => { if (e.pointerId !== stickId) return; stickId = -1; ring.style.display = 'none'; setKeys(new Set()); });

  // ---- buttons. Positions are from the bottom-right corner (right, bottom) in px.
  const btn = (label: string, r: number, b: number, cls = '') => { const el = document.createElement('div'); el.className = 'btn ' + cls; el.textContent = label; el.style.right = r + 'px'; el.style.bottom = b + 'px'; root.appendChild(el); return el; };
  const fire = btn('FIRE', 24, 30, 'big');
  capture(fire, e => { input.buttons.add(0); input.btnPressed.add(0); startDrag(e); }, moveDrag, e => { input.buttons.delete(0); endDrag(e); });
  const aim = btn('AIM', 130, 24); let aiming = false;
  aim.addEventListener('pointerdown', e => { e.preventDefault(); aiming = !aiming; aiming ? input.buttons.add(2) : input.buttons.delete(2); aim.classList.toggle('on', aiming); });
  const hold = (label: string, code: string, r: number, b: number, cls = '') => { const el = btn(label, r, b, cls); el.addEventListener('pointerdown', e => { e.preventDefault(); key(code, true); el.classList.add('on'); }); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(t, () => { key(code, false); el.classList.remove('on'); }); return el; };
  const press = (label: string, code: string, r: number, b: number, cls = '') => { const el = btn(label, r, b, cls); el.addEventListener('pointerdown', e => { e.preventDefault(); tap(code); }); return el; };
  press('JUMP', 'Space', 30, 136);
  press('CROUCH', 'KeyC', 104, 118);
  press('PRONE', 'KeyZ', 170, 104);
  press('RELOAD', 'KeyR', 200, 24);
  const use = press('USE', 'KeyF', 236, 96); // one tap: crates open, terminals/truck run to completion on their own
  const prompts = [document.getElementById('prompt')!, document.getElementById('prompt2')!];
  setInterval(() => use.classList.toggle('ready', prompts.some(p => p.style.display === 'block')), 200);
  hold('NADE', 'KeyG', 270, 24);
  const swap = btn('SWAP', 20, 212, 'sm'); swap.addEventListener('pointerdown', e => { e.preventDefault(); actions.cycleWeapon(); });
  press('BINO', 'KeyB', 76, 212, 'sm');
  press('MAP', 'KeyM', 132, 212, 'sm');
  const pause = btn('II', 20, 0, 'sm'); pause.style.bottom = ''; pause.style.top = '12px'; pause.style.right = '12px';
  pause.addEventListener('pointerdown', e => { e.preventDefault(); setKeys(new Set()); input.unlock(); });

  // the map is a full-screen canvas above the controls: tap it to close
  document.getElementById('map')!.addEventListener('pointerdown', () => tap('KeyM'));

  return {
    show(on: boolean) {
      root.style.display = on ? 'block' : 'none';
      if (!on) { setKeys(new Set()); drags.clear(); stickId = -1; ring.style.display = 'none'; aiming = false; aim.classList.remove('on'); }
    },
  };
}
