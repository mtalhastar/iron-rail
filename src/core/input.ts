export class Input {
  keys = new Set<string>();
  pressed = new Set<string>();
  dx = 0; dy = 0; wheel = 0;
  locked = false;
  /** Touch devices have no pointer lock: "locked" just means playing, toggled by lock()/unlock(). */
  readonly touch = matchMedia('(pointer: coarse)').matches;
  /** When the game was last paused; the tap that paused also fires a click on the menu, which must not resume. */
  unlockedAt = 0;
  buttons = new Set<number>();
  btnPressed = new Set<number>();
  constructor(private el: HTMLElement) {
    addEventListener('keydown', e => { if (!e.repeat) this.pressed.add(e.code); this.keys.add(e.code); });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', e => { if (this.locked) { this.dx += e.movementX; this.dy += e.movementY; } });
    addEventListener('mousedown', e => { if (this.locked) { this.buttons.add(e.button); this.btnPressed.add(e.button); } });
    addEventListener('mouseup', e => this.buttons.delete(e.button));
    addEventListener('contextmenu', e => e.preventDefault());
    addEventListener('wheel', e => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => { if (this.touch) return; this.locked = document.pointerLockElement === el; if (!this.locked) this.buttons.clear(); });
  }
  lock() {
    if (!this.touch) {
      try { const p = this.el.requestPointerLock() as unknown as Promise<void> | undefined; p?.catch?.(() => {}); } catch {}
      return;
    }
    this.locked = true; document.documentElement.requestFullscreen?.().catch(() => {});
    (screen.orientation as any)?.lock?.('landscape').catch(() => {});
    document.dispatchEvent(new Event('pointerlockchange'));
  }
  unlock() {
    if (!this.touch) { document.exitPointerLock(); return; }
    this.locked = false; this.unlockedAt = performance.now(); this.buttons.clear(); this.keys.clear(); document.dispatchEvent(new Event('pointerlockchange'));
  }
  down(c: string) { return this.keys.has(c); }
  hit(c: string) { return this.pressed.has(c); }
  mouseDown(b: number) { return this.buttons.has(b); }
  mouseHit(b: number) { return this.btnPressed.has(b); }
  endFrame() { this.pressed.clear(); this.btnPressed.clear(); this.dx = 0; this.dy = 0; this.wheel = 0; }
}
