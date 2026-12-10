export const TAU = Math.PI * 2;

export type Direction = 1 | -1;

export type LandingStyle = "clean" | "near-miss" | "photo-finish";

export function mod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

export function sliceAngle(count: number): number {
  return TAU / count;
}

export function sliceIndexAt(rotation: number, count: number): number {
  return Math.floor(mod(-rotation, TAU) / sliceAngle(count)) % count;
}

export function pegCounter(rotation: number, count: number): number {
  return Math.floor(-rotation / sliceAngle(count));
}

export function distanceToNextPeg(
  rotation: number,
  count: number,
  direction: Direction,
): number {
  const slice = sliceAngle(count);
  const phase = mod(-rotation, slice);
  return direction > 0 ? phase : slice - phase;
}

export function landingRotation(options: {
  from: number;
  index: number;
  count: number;
  offset: number;
  turns: number;
  direction: Direction;
}): number {
  const { from, index, count, offset, turns, direction } = options;
  const target = mod(-(index + offset) * sliceAngle(count), TAU);
  const current = mod(from, TAU);
  const travel =
    direction > 0 ? mod(target - current, TAU) : mod(current - target, TAU);
  return from + direction * (travel + turns * TAU);
}

export function chooseLandingStyle(roll: number): LandingStyle {
  if (roll < 0.2) return "near-miss";
  if (roll < 0.32) return "photo-finish";
  return "clean";
}

export function landingOffset(
  style: LandingStyle,
  direction: Direction,
  roll: number,
  contactFraction: number,
): number {
  if (style === "near-miss") {
    const fromUpcomingPeg = contactFraction * (0.3 + roll * 0.45);
    return direction > 0 ? fromUpcomingPeg : 1 - fromUpcomingPeg;
  }
  if (style === "photo-finish") {
    const fromPassedPeg = 0.025 + roll * 0.05;
    return direction > 0 ? 1 - fromPassedPeg : fromPassedPeg;
  }
  const fromUpcomingPeg =
    contactFraction + 0.07 + roll * (1 - contactFraction - 0.14);
  return direction > 0 ? fromUpcomingPeg : 1 - fromUpcomingPeg;
}

export function easeOutPower(t: number, power: number): number {
  return 1 - Math.pow(1 - clamp01(t), power);
}

export function easeInOutSine(t: number): number {
  return -(Math.cos(Math.PI * clamp01(t)) - 1) / 2;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function wrapAngle(angle: number): number {
  return mod(angle + Math.PI, TAU) - Math.PI;
}
