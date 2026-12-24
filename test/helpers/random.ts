export interface Random {
  chance: (probability: number) => boolean;
  int: (max: number) => number;
  pick: <T>(items: readonly T[]) => T;
}

/** Mulberry32, so that a failure can be reproduced from its seed. */
export function createRandom(seed: number): Random {
  let state = seed;
  const next = (): number => {
    state = Math.imul(state + 0x6d_2b_79_f5, 1);
    let hash = Math.imul(state ^ (state >>> 15), 1 | state);
    hash = (hash + Math.imul(hash ^ (hash >>> 7), 61 | hash)) ^ hash;
    return ((hash ^ (hash >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (max: number): number => Math.floor(next() * max);
  return {
    chance: (probability) => next() < probability,
    int,
    pick: (items) => items[int(items.length)]!,
  };
}
