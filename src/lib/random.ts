export type RandomSource = () => number;

export const secureRandom: RandomSource = () => {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] / 0x1_0000_0000;
};

export function randomInt(
  maxExclusive: number,
  random: RandomSource = secureRandom,
): number {
  return Math.floor(random() * maxExclusive);
}

export function randomBetween(
  min: number,
  max: number,
  random: RandomSource = secureRandom,
): number {
  return min + random() * (max - min);
}

export function shuffle<T>(
  items: readonly T[],
  random: RandomSource = secureRandom,
): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1, random);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
