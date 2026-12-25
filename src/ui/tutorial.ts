import type { Game } from '../game/game';
import type { Action, KeyMap } from '../game/settings';
import { h, keyName } from './dom';

interface Step {
  title: string;
  text(k: (a: Action) => string): string;
  done(g: Game): boolean;
}

/** The first hike, one small task at a time. */
export const STEPS: readonly Step[] = [
  { title: 'Look around', text: () => 'Click the picture, then move the mouse.', done: (g) => g.did.has('look') },
  { title: 'Take a few steps', text: (k) => `Walk with ${k('forward')} ${k('left')} ${k('back')} ${k('right')}. Hold ${k('sprint')} to hurry.`, done: (g) => g.save.walked > 12 },
  { title: 'Raise the camera', text: (k) => `Press ${k('camera')} or right click.`, done: (g) => g.did.has('camera') },
  { title: 'Zoom', text: () => 'Turn the mouse wheel to change the focal length.', done: (g) => g.did.has('zoom') },
  { title: 'Level the horizon', text: (k) => `The bubble is off centre. Tilt with ${k('rollLeft')} and ${k('rollRight')} until it turns green.`, done: (g) => g.cameraUp && Math.abs(g.roll) < 0.5 },
  { title: 'Turn a dial', text: (k) => `Open the aperture with ${k('apertureOpen')}. The camera now keeps your f-number and picks the rest.`, done: (g) => g.did.has('dial') },
  { title: 'Take the picture', text: () => 'Put something interesting on a crossing of the lines, then click.', done: (g) => g.did.has('shoot') && !g.busy },
  { title: 'Follow a trail', text: () => 'Lower the camera and walk towards a "?" on the compass.', done: (g) => g.save.discovered.length > 1 },
  { title: 'Read your journal', text: (k) => `Press ${k('journal')}. Assignments pay for lenses and film.`, done: (g) => g.did.has('journal') },
];

export class Tutorial {
  readonly el = h('div', { class: 'lesson' });
  private shown = -1;

  update(g: Game, keys: KeyMap): void {
    let i = g.save.tutorial;
    while (i < STEPS.length && STEPS[i]!.done(g)) i++;
    g.save.tutorial = i;
    this.el.classList.toggle('framing', g.cameraUp);
    if (i === this.shown) return;
    this.shown = i;
    const s = STEPS[i];
    this.el.style.display = s ? '' : 'none';
    if (!s) return;
    this.el.replaceChildren(h('b', null, s.title), s.text((a) => keyName(keys[a])), h('br'), h('button', { onclick: () => { g.save.tutorial = STEPS.length; } }, 'Skip the lessons'));
  }
  reset(): void {
    this.shown = -1;
  }
}
