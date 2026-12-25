import { ACTION_LIST, CAMERA_ACTIONS, type Action, type KeyMap } from '../game/settings';

/** Standard gamepad buttons to actions. Entries with two names depend on whether the camera is up. */
const PAD: Record<number, [Action | null, Action | null]> = {
  0: ['interact', 'shoot'],
  1: ['crouch', 'autofocus'],
  2: ['tripod', 'tripod'],
  3: ['map', 'mode'],
  4: ['radio', 'rollLeft'],
  5: ['sprint', 'rollRight'],
  6: ['camera', 'camera'],
  7: ['sprint', 'shoot'],
  8: ['journal', 'overlays'],
  9: ['menu', 'menu'],
  10: ['sprint', 'lens'],
  11: ['crouch', 'crouch'],
  12: ['lens', 'apertureClose'],
  13: ['film', 'apertureOpen'],
  14: ['slower', 'shutterSlow'],
  15: ['faster', 'shutterFast'],
};
const dead = (v: number): number => (Math.abs(v) < 0.14 ? 0 : (v - Math.sign(v) * 0.14) / 0.86);

/** Keyboard, mouse and gamepad, turned into named actions. */
export class Input {
  private readonly held = new Set<string>();
  private pressed = new Set<Action>();
  private readonly padHeld = new Set<Action>();
  private padBefore: boolean[] = [];
  lookX = 0;
  lookY = 0;
  wheel = 0;
  stickX = 0;
  stickY = 0;
  /** The mouse button on the canvas, as a shutter. */
  click = false;
  /** True while the game should react to camera actions instead of walking ones. */
  cameraUp = false;
  /** Set while a menu is waiting for a key to bind. */
  capture: ((code: string) => void) | null = null;
  /** Called for key presses while a menu is open. */
  onMenuKey: ((action: Action) => void) | null = null;
  menuOpen = false;
  /** True once a gamepad has been used, so mouse hints can stay away. */
  padSeen = false;

  constructor(private readonly canvas: HTMLCanvasElement, public keys: KeyMap) {
    addEventListener('keydown', (e) => this.key(e));
    addEventListener('keyup', (e) => this.held.delete(e.code));
    addEventListener('blur', () => this.held.clear());
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.lookX += e.movementX;
      this.lookY += e.movementY;
    });
    canvas.addEventListener('mousedown', (e) => {
      if (this.menuOpen) return;
      if (!this.locked) {
        this.lock();
        return;
      }
      if (e.button === 0) this.click = true;
      if (e.button === 2) this.pressed.add('camera');
      if (e.button === 1) {
        e.preventDefault();
        this.pressed.add('autofocus');
      }
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.wheel += Math.sign(e.deltaY);
    }, { passive: false });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }
  lock(): void {
    // Browsers refuse this without a recent click; the game still works, the view just waits for one.
    const r = this.canvas.requestPointerLock() as Promise<void> | undefined;
    r?.catch(() => undefined);
  }
  unlock(): void {
    if (this.locked) document.exitPointerLock();
  }

  private actionsFor(code: string): Action[] {
    const all = ACTION_LIST.filter((a) => this.keys[a] === code);
    if (all.length < 2) return all;
    return all.filter((a) => CAMERA_ACTIONS.has(a) === this.cameraUp);
  }

  private key(e: KeyboardEvent): void {
    if (this.capture) {
      e.preventDefault();
      const c = this.capture;
      this.capture = null;
      c(e.code);
      return;
    }
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
    if (typing && e.code !== 'Escape') return;
    const actions = this.actionsFor(e.code);
    if (this.menuOpen) {
      if (!e.repeat) for (const a of actions) this.onMenuKey?.(a);
      return;
    }
    if (actions.length || e.code === 'Tab') e.preventDefault();
    if (!e.repeat) {
      this.held.add(e.code);
      for (const a of actions) this.pressed.add(a);
    } else for (const a of actions) if (CAMERA_ACTIONS.has(a) && a !== 'shoot' && a !== 'mode' && a !== 'autofocus' && a !== 'timer' && a !== 'overlays') this.pressed.add(a);
  }

  down(a: Action): boolean {
    if (CAMERA_ACTIONS.has(a) && !this.cameraUp) return false;
    return this.held.has(this.keys[a]) || this.padHeld.has(a);
  }
  /** True once per press. */
  take(a: Action): boolean {
    return this.pressed.delete(a);
  }

  /** Reads the first connected gamepad. */
  poll(dt: number): void {
    this.padHeld.clear();
    this.stickX = this.stickY = 0;
    const pad = navigator.getGamepads?.().find((p) => p && p.connected && p.mapping === 'standard');
    if (!pad) return;
    this.stickX = dead(pad.axes[0] ?? 0);
    this.stickY = dead(pad.axes[1] ?? 0);
    const rx = dead(pad.axes[2] ?? 0);
    const ry = dead(pad.axes[3] ?? 0);
    this.lookX += rx * Math.abs(rx) * dt * 1300;
    this.lookY += ry * Math.abs(ry) * dt * 1000;
    pad.buttons.forEach((b, i) => {
      const map = PAD[i];
      const a = map?.[this.cameraUp ? 1 : 0];
      if (!a) return;
      if (b.pressed) {
        this.padHeld.add(a);
        this.padSeen = true;
      }
      if (b.pressed && !this.padBefore[i]) {
        if (this.menuOpen) this.onMenuKey?.(a);
        else this.pressed.add(a);
      }
    });
    if (this.cameraUp) {
      // While framing, the left stick zooms.
      this.wheel += this.stickY * dt * 7;
      this.stickX = this.stickY = 0;
    }
    this.padBefore = pad.buttons.map((b) => b.pressed);
  }

  /** Forgets one-frame events. Call at the end of every frame. */
  endFrame(): void {
    this.lookX = this.lookY = this.wheel = 0;
    this.click = false;
    this.pressed.clear();
  }
  releaseAll(): void {
    this.held.clear();
    this.endFrame();
  }
}
