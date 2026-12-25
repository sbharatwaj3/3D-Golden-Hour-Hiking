/** A tiny behaviour tree. Each tick walks the tree from the root and returns what happened. */
export type Status = 'success' | 'failure' | 'running';
export type Node<C> = (c: C, dt: number) => Status;

/** Tries children in order until one does not fail. */
export const selector = <C>(...kids: Node<C>[]): Node<C> => (c, dt) => {
  for (const k of kids) {
    const s = k(c, dt);
    if (s !== 'failure') return s;
  }
  return 'failure';
};

/** Runs children in order while they succeed. */
export const sequence = <C>(...kids: Node<C>[]): Node<C> => (c, dt) => {
  for (const k of kids) {
    const s = k(c, dt);
    if (s !== 'success') return s;
  }
  return 'success';
};

export const when = <C>(test: (c: C) => boolean): Node<C> => (c) => (test(c) ? 'success' : 'failure');
/** An action that keeps going until the tree chooses something else. */
export const act = <C>(run: (c: C, dt: number) => void): Node<C> => (c, dt) => {
  run(c, dt);
  return 'running';
};
export const invert = <C>(n: Node<C>): Node<C> => (c, dt) => {
  const s = n(c, dt);
  return s === 'running' ? s : s === 'success' ? 'failure' : 'success';
};
