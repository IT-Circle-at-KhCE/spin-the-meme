import { randomBetween, randomInt, secureRandom } from "@/lib/random";
import {
  TAU,
  chooseLandingStyle,
  clamp,
  distanceToNextPeg,
  easeInOutSine,
  easeOutPower,
  landingOffset,
  landingRotation,
  pegCounter,
  sliceAngle,
  sliceIndexAt,
  wrapAngle,
  type Direction,
} from "@/lib/wheel-math";
import { BULB_COUNT, bulbAngle } from "./renderer";

const SPIN_POWER = 3;
const WINDUP_ANGLE = 0.13;
const WINDUP_MS = 320;
const SETTLE_MS = 620;
const REDUCED_SPIN_MS = 2400;
export const MIN_FLICK_SPEED = 4.5;
const MAX_FLICK_SPEED = 34;
const MAX_DEFLECTION = 0.5;
const SPRING_STIFFNESS = 2200;
const SPRING_DAMPING = 30;
const DRAG_SAMPLE_WINDOW_MS = 100;

type SpinPlan = {
  from: number;
  to: number;
  duration: number;
  index: number;
  direction: Direction;
};

type DragSample = { time: number; rotation: number };

type Motion =
  | { kind: "idle" }
  | { kind: "dragging"; pointerId: number; lastAngle: number; samples: DragSample[] }
  | { kind: "windup"; start: number; from: number; plan: SpinPlan }
  | { kind: "spinning"; start: number; plan: SpinPlan }
  | { kind: "settling"; start: number; from: number; to: number; direction: Direction };

export type EngineState = {
  rotation: number;
  velocity: number;
  direction: Direction;
  pointer: number;
  pointerVelocity: number;
  pegs: number;
  lightsPhase: number;
  motion: Motion;
  brightness: Float32Array;
};

export type EngineEvents = {
  onTick: (intensity: number) => void;
  onLaunch: () => void;
  onFinish: (index: number) => void;
};

export type SpinRequest = {
  count: number;
  reducedMotion: boolean;
  flickVelocity: number | null;
  now: number;
};

export function createEngineState(count: number): EngineState {
  const rotation = count > 0 ? -sliceAngle(count) / 2 : 0;
  return {
    rotation,
    velocity: 0,
    direction: 1,
    pointer: 0,
    pointerVelocity: 0,
    pegs: count > 0 ? pegCounter(rotation, count) : 0,
    lightsPhase: 0,
    motion: { kind: "idle" },
    brightness: new Float32Array(BULB_COUNT),
  };
}

export function syncPegs(state: EngineState, count: number) {
  if (count > 0) state.pegs = pegCounter(state.rotation, count);
}

export function contactAngle(count: number): number {
  return Math.min(sliceAngle(count) * 0.42, 0.14);
}

export function isBusy(state: EngineState): boolean {
  return state.motion.kind === "windup" || state.motion.kind === "spinning" || state.motion.kind === "settling";
}

export function planSpin(state: EngineState, request: SpinRequest): number | null {
  const { count, reducedMotion, flickVelocity, now } = request;
  if (count === 0 || isBusy(state)) return null;

  const index = randomInt(count);
  const direction: Direction = flickVelocity !== null && flickVelocity < 0 ? -1 : 1;
  const style = chooseLandingStyle(secureRandom());
  const offset = landingOffset(style, direction, secureRandom(), contactAngle(count) / sliceAngle(count));
  const land = (from: number, turns: number) => landingRotation({ from, index, count, offset, turns, direction });

  state.direction = direction;

  if (reducedMotion) {
    const to = land(state.rotation, 1);
    state.motion = { kind: "spinning", start: now, plan: { from: state.rotation, to, duration: REDUCED_SPIN_MS, index, direction } };
    return index;
  }

  if (flickVelocity !== null) {
    const speed = clamp(Math.abs(flickVelocity), MIN_FLICK_SPEED, MAX_FLICK_SPEED);
    const intendedSeconds = clamp(4.6 + speed * 0.12, 5, 9);
    const intendedTravel = (speed * intendedSeconds) / SPIN_POWER;
    const turns = Math.max(2, Math.round(intendedTravel / TAU) - 1);
    const to = land(state.rotation, turns);
    const seconds = clamp((SPIN_POWER * Math.abs(to - state.rotation)) / speed, 4.5, 10);
    state.motion = { kind: "spinning", start: now, plan: { from: state.rotation, to, duration: seconds * 1000, index, direction } };
    return index;
  }

  const from = state.rotation - direction * WINDUP_ANGLE;
  const to = land(from, 5 + randomInt(3));
  const duration = randomBetween(6200, 7600);
  state.motion = { kind: "windup", start: now, from: state.rotation, plan: { from, to, duration, index, direction } };
  return index;
}

export function beginDrag(state: EngineState, pointerId: number, angle: number, time: number) {
  state.motion = { kind: "dragging", pointerId, lastAngle: angle, samples: [{ time, rotation: state.rotation }] };
}

export function updateDrag(state: EngineState, pointerId: number, angle: number, time: number) {
  const motion = state.motion;
  if (motion.kind !== "dragging" || motion.pointerId !== pointerId) return;
  state.rotation += wrapAngle(angle - motion.lastAngle);
  motion.lastAngle = angle;
  motion.samples.push({ time, rotation: state.rotation });
  while (motion.samples.length > 2 && time - motion.samples[0].time > DRAG_SAMPLE_WINDOW_MS * 2) motion.samples.shift();
}

export function endDrag(state: EngineState, pointerId: number, time: number): number | null {
  const motion = state.motion;
  if (motion.kind !== "dragging" || motion.pointerId !== pointerId) return null;
  state.motion = { kind: "idle" };

  const recent = motion.samples.filter((sample) => time - sample.time <= DRAG_SAMPLE_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const seconds = (last.time - first.time) / 1000;
  return seconds > 0.008 ? (last.rotation - first.rotation) / seconds : 0;
}

export function cancelDrag(state: EngineState) {
  if (state.motion.kind === "dragging") state.motion = { kind: "idle" };
}

export function step(state: EngineState, count: number, now: number, dt: number, events: EngineEvents) {
  if (count === 0) return;
  const previous = state.rotation;
  advanceMotion(state, count, now, events);

  if (dt > 0) {
    const instant = (state.rotation - previous) / dt;
    state.velocity += (instant - state.velocity) * 0.5;
  }
  if (state.motion.kind !== "settling" && Math.abs(state.velocity) > 0.05) {
    state.direction = state.velocity > 0 ? 1 : -1;
  }

  const pegs = pegCounter(state.rotation, count);
  const crossings = Math.abs(pegs - state.pegs);
  state.pegs = pegs;
  if (crossings > 0) events.onTick(Math.abs(state.velocity) / 18);

  updatePointer(state, count, crossings, dt);
}

function advanceMotion(state: EngineState, count: number, now: number, events: EngineEvents) {
  const motion = state.motion;

  if (motion.kind === "windup") {
    const t = (now - motion.start) / WINDUP_MS;
    state.rotation = motion.from + (motion.plan.from - motion.from) * easeInOutSine(t);
    if (t >= 1) {
      state.motion = { kind: "spinning", start: now, plan: motion.plan };
      events.onLaunch();
    }
    return;
  }

  if (motion.kind === "spinning") {
    const { plan } = motion;
    const t = (now - motion.start) / plan.duration;
    state.rotation = plan.from + (plan.to - plan.from) * easeOutPower(t, SPIN_POWER);
    if (t >= 1) {
      state.rotation = plan.to;
      const rest = restingRotation(plan.to, count, plan.direction);
      if (rest === null) finish(state, count, events);
      else state.motion = { kind: "settling", start: now, from: plan.to, to: rest, direction: plan.direction };
    }
    return;
  }

  if (motion.kind === "settling") {
    const t = (now - motion.start) / SETTLE_MS;
    state.rotation = motion.from + (motion.to - motion.from) * easeOutPower(t, 3);
    state.direction = motion.direction;
    if (t >= 1) {
      state.rotation = motion.to;
      finish(state, count, events);
    }
  }
}

function restingRotation(rotation: number, count: number, direction: Direction): number | null {
  const contact = contactAngle(count);
  const distance = distanceToNextPeg(rotation, count, direction);
  if (distance >= contact) return null;
  return rotation - direction * (contact - distance) * 0.6;
}

function finish(state: EngineState, count: number, events: EngineEvents) {
  state.motion = { kind: "idle" };
  events.onFinish(sliceIndexAt(state.rotation, count));
}

function updatePointer(state: EngineState, count: number, crossings: number, dt: number) {
  const pushSign = -state.direction;

  if (crossings > 0) {
    const kick = MAX_DEFLECTION * Math.min(1, 0.6 + Math.abs(state.velocity) * 0.04);
    if (state.pointer * pushSign < kick) {
      state.pointer = pushSign * kick;
      state.pointerVelocity = 0;
    }
  }

  const substeps = 4;
  const h = Math.min(dt, 0.05) / substeps;
  for (let i = 0; i < substeps; i++) {
    const acceleration = -SPRING_STIFFNESS * state.pointer - SPRING_DAMPING * state.pointerVelocity;
    state.pointerVelocity += acceleration * h;
    state.pointer += state.pointerVelocity * h;
  }

  const contact = contactAngle(count);
  const distance = distanceToNextPeg(state.rotation, count, state.direction);
  if (distance < contact) {
    const held = MAX_DEFLECTION * (1 - distance / contact);
    if (state.pointer * pushSign < held) {
      state.pointer = pushSign * held;
      state.pointerVelocity = 0;
    }
  }
}

export type LightsMode = "idle" | "chase" | "celebrate" | "steady";

export function updateLights(state: EngineState, mode: LightsMode, now: number, dt: number) {
  const { brightness } = state;

  if (mode === "chase") {
    state.lightsPhase += state.velocity * dt * 0.55;
    for (let i = 0; i < BULB_COUNT; i++) {
      const wave = Math.max(0, Math.cos(4 * (bulbAngle(i) - state.lightsPhase)));
      brightness[i] = 0.14 + 0.86 * Math.pow(wave, 8);
    }
    return;
  }

  if (mode === "celebrate") {
    const beat = Math.floor(now / 120);
    for (let i = 0; i < BULB_COUNT; i++) brightness[i] = (i + beat) % 2 === 0 ? 1 : 0.12;
    return;
  }

  if (mode === "steady") {
    brightness.fill(0.8);
    return;
  }

  for (let i = 0; i < BULB_COUNT; i++) {
    brightness[i] = 0.32 + 0.6 * (0.5 + 0.5 * Math.sin(now * 0.0024 + (i % 2) * Math.PI));
  }
}
