type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** Builds a DOM element. Text always goes in as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = String(v);
    else if (k === 'style') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v as EventListener);
    else if (k in e && k !== 'list' && !k.startsWith('aria')) (e as unknown as Props)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(typeof c === 'number' ? String(c) : c);
  return e;
}

export const clear = (e: Element): void => e.replaceChildren();

/** "KeyW" to "W", "ArrowUp" to an arrow, for prompts and the key list. */
export function keyName(code: string): string {
  const names: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Right Shift', AltLeft: 'Alt', ControlLeft: 'Ctrl', Comma: ',', Period: '.', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Escape: 'Esc', Slash: '/', Semicolon: ';', Quote: "'", Backquote: '`' };
  return names[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');
}
