import { shuffle, secureRandom, type RandomSource } from "./random.ts";

export const WHEEL_SLOTS = 16;

type Identified = { id: string };

export function drawWheel<T extends Identified>(
  pool: readonly T[],
  played: ReadonlySet<string>,
  slots: number,
  random: RandomSource = secureRandom,
  avoidId?: string,
): T[] {
  const fresh = pool.filter(
    (item) => !played.has(item.id) && item.id !== avoidId,
  );
  const replayed = pool.filter(
    (item) => played.has(item.id) && item.id !== avoidId,
  );
  const avoided = pool.filter((item) => item.id === avoidId);

  const ordered = [
    ...shuffle(fresh, random),
    ...shuffle(replayed, random),
    ...avoided,
  ];
  return shuffle(ordered.slice(0, slots), random);
}

export function recordWin(
  poolSize: number,
  played: ReadonlySet<string>,
  winnerId: string,
): Set<string> {
  const next = new Set(played).add(winnerId);
  return next.size >= poolSize ? new Set() : next;
}
