"use client";

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type PointerEvent, type Ref } from "react";
import type { Meme } from "@/lib/meme";
import type { SoundEngine } from "@/lib/sound";
import { clamp01, easeOutPower } from "@/lib/wheel-math";
import {
  MIN_FLICK_SPEED,
  beginDrag,
  cancelDrag,
  createEngineState,
  endDrag,
  isBusy,
  planSpin,
  step,
  syncPegs,
  updateDrag,
  updateLights,
  type EngineEvents,
  type EngineState,
  type LightsMode,
} from "./engine";
import {
  WHEEL_LAYOUT,
  computeGeometry,
  createGlowSprite,
  drawBulbs,
  drawHighlight,
  drawPointer,
  renderFace,
  renderFaceOverlay,
  renderRim,
  type Geometry,
} from "./renderer";
import { loadThumbnail } from "./thumbnails";
import styles from "./Wheel.module.css";

export type WheelHandle = { spin: () => void };

type WheelProps = {
  ref?: Ref<WheelHandle>;
  slices: readonly Meme[];
  highlightIndex: number | null;
  locked: boolean;
  reducedMotion: boolean;
  sound: SoundEngine;
  onSpinStart: (index: number) => void;
  onSpinEnd: (index: number) => void;
};

type Layers = {
  geometry: Geometry;
  rim: HTMLCanvasElement;
  overlay: HTMLCanvasElement;
  glow: HTMLCanvasElement;
};

type FaceLayers = {
  current: HTMLCanvasElement | null;
  previous: HTMLCanvasElement | null;
  fadeStart: number;
  dirty: boolean;
};

const FACE_FADE_MS = 480;
const HIGHLIGHT_FADE_MS = 360;
const MAX_PIXEL_RATIO = 2.5;
const MIN_WHEEL_SIZE = 48;
const FALLBACK_FONT = "cursive";
const MOTION_BLUR_SAMPLES = 5;
const MOTION_BLUR_PER_RADIAN = 0.011;
const MIN_MOTION_BLUR = 0.025;
const MAX_MOTION_BLUR = 0.2;

const hubStyle: CSSProperties = {
  left: "50%",
  top: `${WHEEL_LAYOUT.centerY * 100}%`,
  width: `${WHEEL_LAYOUT.outerRadius * WHEEL_LAYOUT.hubRatio * 200}%`,
};

function requestSpin(state: EngineState, props: WheelProps, flickVelocity: number | null) {
  if (props.locked) return;
  props.sound.unlock();
  const index = planSpin(state, {
    count: props.slices.length,
    reducedMotion: props.reducedMotion,
    flickVelocity,
    now: performance.now(),
  });
  if (index === null) return;
  if (state.motion.kind === "spinning") props.sound.launch();
  props.onSpinStart(index);
}

function lightsMode(state: EngineState, props: WheelProps, highlightIndex: number | null): LightsMode {
  if (highlightIndex !== null) return props.reducedMotion ? "steady" : "celebrate";
  if (props.reducedMotion) return "steady";
  if (isBusy(state) || state.motion.kind === "dragging" || Math.abs(state.velocity) > 0.2) return "chase";
  return "idle";
}

function drawCentered(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, alpha: number) {
  ctx.globalAlpha = alpha;
  ctx.drawImage(layer, -layer.width / 2, -layer.height / 2);
  ctx.globalAlpha = 1;
}

function drawWithMotionBlur(ctx: CanvasRenderingContext2D, layer: HTMLCanvasElement, alpha: number, velocity: number) {
  const spread = Math.min(Math.abs(velocity) * MOTION_BLUR_PER_RADIAN, MAX_MOTION_BLUR);
  if (spread < MIN_MOTION_BLUR) {
    drawCentered(ctx, layer, alpha);
    return;
  }
  const trailDirection = -Math.sign(velocity);
  for (let i = 0; i < MOTION_BLUR_SAMPLES; i++) {
    ctx.save();
    ctx.rotate(trailDirection * spread * (1 - i / (MOTION_BLUR_SAMPLES - 1)));
    drawCentered(ctx, layer, alpha / (i + 1));
    ctx.restore();
  }
}

function pointFromCenter(event: PointerEvent<HTMLCanvasElement>, geometry: Geometry) {
  const rect = event.currentTarget.getBoundingClientRect();
  const scale = geometry.pixels / rect.width;
  return {
    x: (event.clientX - rect.left) * scale - geometry.cx,
    y: (event.clientY - rect.top) * scale - geometry.cy,
  };
}

export function Wheel(props: WheelProps) {
  const { ref, slices, highlightIndex, locked } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  const engine = useRef<EngineState | null>(null);
  const layers = useRef<Layers | null>(null);
  const face = useRef<FaceLayers>({ current: null, previous: null, fadeStart: 0, dirty: true });
  const highlight = useRef<{ index: number | null; start: number }>({ index: null, start: 0 });
  const fontFamily = useRef(FALLBACK_FONT);

  useLayoutEffect(() => {
    latest.current = props;
  });

  const engineState = () => (engine.current ??= createEngineState(latest.current.slices.length));

  useImperativeHandle(ref, () => ({
    spin: () => requestSpin((engine.current ??= createEngineState(latest.current.slices.length)), latest.current, null),
  }), []);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const resize = () => {
      if (container.clientWidth < MIN_WHEEL_SIZE) return;
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      const geometry = computeGeometry(container.clientWidth, dpr);
      if (layers.current?.geometry.pixels === geometry.pixels) return;
      canvas.width = geometry.pixels;
      canvas.height = geometry.pixels;
      layers.current = {
        geometry,
        rim: renderRim(geometry),
        overlay: renderFaceOverlay(geometry),
        glow: createGlowSprite(geometry),
      };
      face.current.previous = null;
      face.current.dirty = true;
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    const family = getComputedStyle(document.documentElement).getPropertyValue("--font-hand").trim();
    if (family) fontFamily.current = `${family}, ${FALLBACK_FONT}`;
    document.fonts
      .load(`700 32px ${fontFamily.current}`)
      .catch(() => [])
      .then(() => {
        if (active) face.current.dirty = true;
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const layer = face.current;
    if (layer.current) {
      layer.previous = layer.current;
      layer.fadeStart = performance.now();
    }
    layer.dirty = true;
    syncPegs((engine.current ??= createEngineState(slices.length)), slices.length);

    let active = true;
    for (const meme of slices) {
      void loadThumbnail(meme.thumbnail).then((image) => {
        if (active && image) face.current.dirty = true;
      });
    }
    return () => {
      active = false;
    };
  }, [slices]);

  useEffect(() => {
    highlight.current = { index: highlightIndex, start: performance.now() };
  }, [highlightIndex]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;

    const events: EngineEvents = {
      onTick: (intensity) => latest.current.sound.tick(intensity),
      onLaunch: () => latest.current.sound.launch(),
      onFinish: (index) => latest.current.onSpinEnd(index),
    };

    const render = (state: EngineState, now: number) => {
      const layer = layers.current;
      if (!layer) return;
      const current = latest.current;
      const g = layer.geometry;
      const faces = face.current;

      if (faces.dirty) {
        faces.current = renderFace(current.slices, g, fontFamily.current);
        faces.dirty = false;
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, g.pixels, g.pixels);
      ctx.drawImage(layer.rim, 0, 0);

      ctx.save();
      ctx.translate(g.cx, g.cy);
      ctx.rotate(state.rotation);
      const fade = faces.previous ? clamp01((now - faces.fadeStart) / FACE_FADE_MS) : 1;
      if (faces.previous && fade < 1) drawCentered(ctx, faces.previous, 1);
      else faces.previous = null;
      if (faces.current) {
        const blurVelocity = current.reducedMotion ? 0 : state.velocity;
        drawWithMotionBlur(ctx, faces.current, easeOutPower(fade, 2), blurVelocity);
      }

      const lit = highlight.current;
      if (lit.index !== null) {
        const strength = easeOutPower(clamp01((now - lit.start) / HIGHLIGHT_FADE_MS), 3);
        drawHighlight(ctx, g, current.slices.length, lit.index, strength, 0.5 + 0.5 * Math.sin(now * 0.012));
      }
      ctx.restore();

      ctx.drawImage(layer.overlay, 0, 0);
      drawBulbs(ctx, g, state.brightness, layer.glow);
      drawPointer(ctx, g, state.pointer);
    };

    let frame = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      const current = latest.current;
      const state = (engine.current ??= createEngineState(current.slices.length));
      step(state, current.slices.length, now, dt, events);
      updateLights(state, lightsMode(state, current, highlight.current.index), now, dt);
      render(state, now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, []);

  const handlePointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    const current = latest.current;
    const state = engineState();
    const layer = layers.current;
    if (!layer || event.button !== 0 || current.locked || current.slices.length === 0) return;
    if (state.motion.kind !== "idle") return;

    const { x, y } = pointFromCenter(event, layer.geometry);
    const distance = Math.hypot(x, y);
    if (distance > layer.geometry.outer || distance < layer.geometry.hub) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.dragging = "true";
    current.sound.unlock();
    beginDrag(state, event.pointerId, Math.atan2(y, x), event.timeStamp);
  };

  const handlePointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const layer = layers.current;
    if (!layer) return;
    const { x, y } = pointFromCenter(event, layer.geometry);
    updateDrag(engineState(), event.pointerId, Math.atan2(y, x), event.timeStamp);
  };

  const handlePointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    delete event.currentTarget.dataset.dragging;
    const state = engineState();
    const velocity = endDrag(state, event.pointerId, event.timeStamp);
    if (velocity !== null && Math.abs(velocity) >= MIN_FLICK_SPEED) requestSpin(state, latest.current, velocity);
  };

  const handlePointerCancel = (event: PointerEvent<HTMLCanvasElement>) => {
    delete event.currentTarget.dataset.dragging;
    cancelDrag(engineState());
  };

  return (
    <div ref={containerRef} className={styles.wheel} data-locked={locked}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        role="img"
        aria-label={`Prize wheel with ${slices.length} memes`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
      />
      <button
        type="button"
        className={styles.hub}
        style={hubStyle}
        onClick={() => requestSpin(engineState(), latest.current, null)}
        disabled={locked || slices.length === 0}
        aria-label="Spin the wheel"
      >
        <span className={styles.hubLabel} aria-hidden="true">
          spin!
        </span>
      </button>
    </div>
  );
}
