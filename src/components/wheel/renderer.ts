import type { Meme } from "@/lib/meme";
import { TAU, sliceAngle } from "@/lib/wheel-math";
import { loadedThumbnail } from "./thumbnails";

export const WHEEL_LAYOUT = {
  centerY: 0.512,
  outerRadius: 0.45,
  rimRatio: 0.085,
  hubRatio: 0.2,
} as const;

export const BULB_COUNT = 32;

const INK = "#2B2622";
const CARD = "#FFFCF4";

const SLICE_THEMES = [
  { fill: "#FFFCF4", ink: INK, ring: CARD },
  { fill: "#C8412B", ink: "#FFF8EC", ring: CARD },
  { fill: "#EBCB6A", ink: INK, ring: CARD },
  { fill: "#7C9CB0", ink: "#FFFCF4", ring: CARD },
] as const;

type SliceTheme = (typeof SLICE_THEMES)[number];

export type Geometry = {
  pixels: number;
  cx: number;
  cy: number;
  outer: number;
  rim: number;
  face: number;
  hub: number;
  pegRing: number;
  pegRadius: number;
  bulbRing: number;
  bulbRadius: number;
  pointerPivotY: number;
  pointerPivotRadius: number;
  pointerTipY: number;
};

export function computeGeometry(cssSize: number, dpr: number): Geometry {
  const pixels = Math.max(1, Math.round(cssSize * dpr));
  const outer = pixels * WHEEL_LAYOUT.outerRadius;
  const rim = outer * WHEEL_LAYOUT.rimRatio;
  const face = outer - rim;
  const pegRadius = outer * 0.017;
  const pegRing = face - pegRadius * 2.2;
  const cy = pixels * WHEEL_LAYOUT.centerY;

  return {
    pixels,
    cx: pixels / 2,
    cy,
    outer,
    rim,
    face,
    hub: outer * WHEEL_LAYOUT.hubRatio,
    pegRing,
    pegRadius,
    bulbRing: outer - rim / 2,
    bulbRadius: rim * 0.2,
    pointerPivotY: cy - outer + rim * 0.1,
    pointerPivotRadius: rim * 0.7,
    pointerTipY: cy - pegRing + pegRadius * 0.4,
  };
}

function createCanvas(width: number, height = width) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is not available");
  return { canvas, context };
}

function sliceThemes(count: number): SliceTheme[] {
  const themes: SliceTheme[] = Array.from(
    { length: count },
    (_, i) => SLICE_THEMES[i % SLICE_THEMES.length],
  );
  if (count > 2 && themes[count - 1] === themes[0]) {
    themes[count - 1] = SLICE_THEMES.find(
      (theme) => theme !== themes[0] && theme !== themes[count - 2],
    )!;
  }
  return themes;
}

export function renderFace(
  slices: readonly Meme[],
  g: Geometry,
  fontFamily: string,
): HTMLCanvasElement {
  const size = g.face * 2 + 4;
  const { canvas, context: ctx } = createCanvas(size);
  ctx.translate(canvas.width / 2, canvas.height / 2);

  const count = slices.length;
  if (count === 0) return canvas;

  const slice = sliceAngle(count);
  const themes = sliceThemes(count);
  const radius = g.face;

  themes.forEach((theme, i) => {
    const start = i * slice - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius, start, start + slice);
    ctx.closePath();
    ctx.fillStyle = theme.fill;
    ctx.fill();
  });

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.clip();
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = ctx.createPattern(paperGrain(), "repeat") ?? "transparent";
  ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
  ctx.restore();

  const depth = ctx.createRadialGradient(0, 0, radius * 0.15, 0, 0, radius);
  depth.addColorStop(0, "rgba(255, 255, 255, 0.1)");
  depth.addColorStop(0.7, "rgba(0, 0, 0, 0)");
  depth.addColorStop(1, "rgba(90, 62, 28, 0.14)");
  ctx.fillStyle = depth;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, TAU);
  ctx.fill();

  if (count > 1) {
    ctx.strokeStyle = INK;
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1.5, radius * 0.008);
    for (let i = 0; i < count; i++) {
      const angle = i * slice - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * g.hub, Math.sin(angle) * g.hub);
      ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
      ctx.stroke();
    }
  }

  slices.forEach((meme, i) =>
    drawSliceContent(ctx, meme, themes[i], i, slice, g, fontFamily),
  );

  for (let i = 0; i < count; i++) {
    const angle = i * slice - Math.PI / 2;
    drawPeg(
      ctx,
      Math.cos(angle) * g.pegRing,
      Math.sin(angle) * g.pegRing,
      g.pegRadius,
    );
  }

  return canvas;
}

let grain: HTMLCanvasElement | null = null;

function paperGrain() {
  if (grain) return grain;
  const { canvas, context } = createCanvas(160);
  const pixels = context.createImageData(160, 160);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const tone = 200 + Math.random() * 55;
    pixels.data[i] = tone;
    pixels.data[i + 1] = tone - 6;
    pixels.data[i + 2] = tone - 18;
    pixels.data[i + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  context.globalCompositeOperation = "lighter";
  context.fillStyle = "rgba(255, 255, 255, 0.72)";
  context.fillRect(0, 0, 160, 160);
  grain = canvas;
  return canvas;
}

function drawSliceContent(
  ctx: CanvasRenderingContext2D,
  meme: Meme,
  theme: SliceTheme,
  index: number,
  slice: number,
  g: Geometry,
  fontFamily: string,
) {
  const radius = g.face;
  const halfSpread = Math.min(slice, Math.PI) / 2;
  const thumbCenter = radius * 0.775;
  const thumbDiameter = Math.min(
    radius * 0.205,
    2 * thumbCenter * Math.sin(halfSpread) * 0.66,
  );
  const textOuter = thumbCenter - thumbDiameter / 2 - radius * 0.04;
  const textInner = g.hub * 1.2;

  ctx.save();
  ctx.rotate(index * slice + slice / 2 - Math.PI / 2);

  drawThumbnail(ctx, meme.thumbnail, thumbCenter, thumbDiameter, theme);
  drawTitle(
    ctx,
    meme.title,
    textInner,
    textOuter,
    halfSpread,
    radius,
    theme.ink,
    fontFamily,
  );

  ctx.restore();
}

function drawThumbnail(
  ctx: CanvasRenderingContext2D,
  src: string,
  center: number,
  diameter: number,
  theme: SliceTheme,
) {
  const r = diameter / 2;
  const ring = Math.max(1.5, diameter * 0.055);

  ctx.save();
  ctx.translate(center, 0);
  ctx.rotate(Math.PI / 2);

  ctx.shadowColor = "rgba(60, 42, 20, 0.35)";
  ctx.shadowBlur = diameter * 0.12;
  ctx.shadowOffsetY = diameter * 0.04;
  ctx.beginPath();
  ctx.arc(0, 0, r + ring, 0, TAU);
  ctx.fillStyle = theme.ring;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.max(1, diameter * 0.022);
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.clip();

  const image = loadedThumbnail(src);
  if (image) {
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const sx = (image.naturalWidth - side) / 2;
    const sy = (image.naturalHeight - side) / 2;
    ctx.drawImage(image, sx, sy, side, side, -r, -r, diameter, diameter);
  } else {
    ctx.fillStyle = "rgba(127, 127, 127, 0.35)";
    ctx.fillRect(-r, -r, diameter, diameter);
  }
  ctx.restore();
}

function drawTitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  inner: number,
  outer: number,
  halfSpread: number,
  radius: number,
  color: string,
  fontFamily: string,
) {
  const maxLength = outer - inner;
  if (maxLength <= 0) return;

  const chordAt = (distance: number) => 2 * distance * Math.sin(halfSpread);
  const baseSize = Math.min(
    radius * 0.078,
    chordAt((inner + outer) / 2) * 0.46,
  );

  let size = baseSize;
  let lines: string[] = [text];
  for (let attempt = 0; attempt < 8; attempt++) {
    setTitleFont(ctx, size, fontFamily);
    lines = wrapLines(ctx, text, maxLength, 2);
    const widest = Math.max(
      ...lines.map((line) => ctx.measureText(line).width),
    );
    const blockHeight = lines.length * size * 1.08;
    if (blockHeight <= chordAt(outer - widest) * 0.82) break;
    size *= 0.9;
  }

  ctx.fillStyle = color;
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  const lineHeight = size * 1.08;
  const firstOffset = -((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) =>
    ctx.fillText(line, outer, firstOffset + i * lineHeight),
  );
}

function setTitleFont(
  ctx: CanvasRenderingContext2D,
  size: number,
  fontFamily: string,
) {
  ctx.font = `700 ${size}px ${fontFamily}`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0px";
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  const kept = lines.slice(0, maxLines);
  if (lines.length > maxLines)
    kept[maxLines - 1] =
      `${kept[maxLines - 1]} ${lines.slice(maxLines).join(" ")}`;
  return kept.map((line) => fitWithEllipsis(ctx, line, maxWidth));
}

function fitWithEllipsis(
  ctx: CanvasRenderingContext2D,
  line: string,
  maxWidth: number,
): string {
  if (ctx.measureText(line).width <= maxWidth) return line;
  let trimmed = line;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth)
    trimmed = trimmed.slice(0, -1);
  return `${trimmed.trimEnd()}…`;
}

function drawPeg(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) {
  ctx.beginPath();
  ctx.arc(x + r * 0.15, y + r * 0.3, r * 1.05, 0, TAU);
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.fill();

  const metal = ctx.createRadialGradient(
    x - r * 0.35,
    y - r * 0.4,
    r * 0.1,
    x,
    y,
    r,
  );
  metal.addColorStop(0, "#FFF4D8");
  metal.addColorStop(0.45, "#E2B256");
  metal.addColorStop(1, "#7C5518");
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = metal;
  ctx.fill();
}

export function renderRim(g: Geometry): HTMLCanvasElement {
  const { canvas, context: ctx } = createCanvas(g.pixels);
  const { cx, cy, outer, face, rim } = g;

  ctx.save();
  ctx.shadowColor = "rgba(60, 42, 20, 0.32)";
  ctx.shadowBlur = outer * 0.05;
  ctx.shadowOffsetX = outer * 0.018;
  ctx.shadowOffsetY = outer * 0.03;
  ctx.beginPath();
  ctx.arc(cx, cy, outer, 0, TAU);
  ctx.fillStyle = "#B48D5C";
  ctx.fill();
  ctx.restore();

  const body = ctx.createLinearGradient(0, cy - outer, 0, cy + outer);
  body.addColorStop(0, "#D6B183");
  body.addColorStop(0.5, "#C9A271");
  body.addColorStop(1, "#B48D5C");
  ctx.beginPath();
  ctx.arc(cx, cy, outer, 0, TAU);
  ctx.arc(cx, cy, face, 0, TAU, true);
  ctx.fillStyle = body;
  ctx.fill("evenodd");

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, outer, 0, TAU);
  ctx.arc(cx, cy, face, 0, TAU, true);
  ctx.clip("evenodd");
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = ctx.createPattern(paperGrain(), "repeat") ?? "transparent";
  ctx.fillRect(cx - outer, cy - outer, outer * 2, outer * 2);
  ctx.restore();

  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1.5, rim * 0.08);
  ctx.beginPath();
  ctx.arc(cx, cy, outer - ctx.lineWidth / 2, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, face + ctx.lineWidth / 2, 0, TAU);
  ctx.stroke();

  ctx.setLineDash([rim * 0.22, rim * 0.18]);
  ctx.lineWidth = Math.max(1, rim * 0.035);
  ctx.strokeStyle = "rgba(43, 38, 34, 0.45)";
  ctx.beginPath();
  ctx.arc(cx, cy, outer - rim * 0.2, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);

  for (let i = 0; i < BULB_COUNT; i++) {
    const { x, y } = bulbPosition(g, i);
    ctx.beginPath();
    ctx.arc(x, y, g.bulbRadius * 1.35, 0, TAU);
    ctx.fillStyle = "rgba(43, 38, 34, 0.5)";
    ctx.fill();
  }

  return canvas;
}

export function renderFaceOverlay(g: Geometry): HTMLCanvasElement {
  const { canvas, context: ctx } = createCanvas(g.pixels);
  const { cx, cy, face } = g;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, face, 0, TAU);
  ctx.clip();

  const innerShadow = ctx.createRadialGradient(
    cx,
    cy,
    face * 0.9,
    cx,
    cy,
    face,
  );
  innerShadow.addColorStop(0, "rgba(60, 42, 20, 0)");
  innerShadow.addColorStop(1, "rgba(60, 42, 20, 0.2)");
  ctx.fillStyle = innerShadow;
  ctx.fillRect(cx - face, cy - face, face * 2, face * 2);

  const sheen = ctx.createLinearGradient(0, cy - face, 0, cy + face * 0.1);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.1)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.beginPath();
  ctx.ellipse(cx, cy - face * 0.42, face * 0.86, face * 0.58, 0, 0, TAU);
  ctx.fillStyle = sheen;
  ctx.fill();
  ctx.restore();

  return canvas;
}

export function createGlowSprite(g: Geometry): HTMLCanvasElement {
  const radius = g.bulbRadius * 4.5;
  const { canvas, context: ctx } = createCanvas(radius * 2);
  const glow = ctx.createRadialGradient(
    radius,
    radius,
    0,
    radius,
    radius,
    radius,
  );
  glow.addColorStop(0, "rgba(255, 220, 110, 0.9)");
  glow.addColorStop(0.3, "rgba(255, 200, 80, 0.4)");
  glow.addColorStop(1, "rgba(255, 190, 60, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, radius * 2, radius * 2);
  return canvas;
}

function bulbPosition(g: Geometry, index: number) {
  const angle = (index / BULB_COUNT) * TAU - Math.PI / 2 + Math.PI / BULB_COUNT;
  return {
    x: g.cx + Math.cos(angle) * g.bulbRing,
    y: g.cy + Math.sin(angle) * g.bulbRing,
  };
}

export function bulbAngle(index: number): number {
  return (index / BULB_COUNT) * TAU + Math.PI / BULB_COUNT;
}

export function drawBulbs(
  ctx: CanvasRenderingContext2D,
  g: Geometry,
  brightness: Float32Array,
  glow: HTMLCanvasElement,
) {
  const r = g.bulbRadius;
  for (let i = 0; i < BULB_COUNT; i++) {
    const { x, y } = bulbPosition(g, i);
    const level = brightness[i];

    if (level > 0.05) {
      ctx.save();
      ctx.globalAlpha = level * 0.75;
      ctx.drawImage(glow, x - glow.width / 2, y - glow.height / 2);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = mixColor([236, 226, 204], [255, 212, 70], level);
    ctx.fill();
    ctx.lineWidth = Math.max(1, r * 0.28);
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
}

function mixColor(
  from: readonly number[],
  to: readonly number[],
  amount: number,
): string {
  const channel = (i: number) =>
    Math.round(from[i] + (to[i] - from[i]) * amount);
  return `rgb(${channel(0)}, ${channel(1)}, ${channel(2)})`;
}

export function drawHighlight(
  ctx: CanvasRenderingContext2D,
  g: Geometry,
  count: number,
  index: number,
  strength: number,
  pulse: number,
) {
  if (count < 2) return;
  const slice = sliceAngle(count);
  const start = index * slice - Math.PI / 2;

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, g.face, 0, TAU);
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, g.face, start, start + slice);
  ctx.closePath();
  ctx.fillStyle = `rgba(243, 236, 219, ${0.66 * strength})`;
  ctx.fill("evenodd");

  const wobble = g.face * 0.012;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = `rgba(200, 65, 43, ${strength * (0.82 + 0.18 * pulse)})`;
  for (const [inset, width] of [
    [0.975, 0.022],
    [0.955, 0.011],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(Math.cos(start) * wobble, Math.sin(start) * wobble);
    ctx.arc(0, 0, g.face * inset, start + 0.01, start + slice - 0.01);
    ctx.closePath();
    ctx.lineWidth = g.face * width;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawPointer(
  ctx: CanvasRenderingContext2D,
  g: Geometry,
  angle: number,
) {
  const r = g.pointerPivotRadius;
  const length = g.pointerTipY - g.pointerPivotY;

  ctx.save();
  ctx.translate(g.cx, g.pointerPivotY);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.moveTo(-r, 0);
  ctx.quadraticCurveTo(-r * 0.85, length * 0.55, 0, length);
  ctx.quadraticCurveTo(r * 0.85, length * 0.55, r, 0);
  ctx.arc(0, 0, r, 0, Math.PI, true);
  ctx.closePath();

  ctx.shadowColor = "rgba(60, 42, 20, 0.35)";
  ctx.shadowBlur = r * 0.3;
  ctx.shadowOffsetX = r * 0.18;
  ctx.shadowOffsetY = r * 0.28;
  ctx.fillStyle = "#C8412B";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = Math.max(1.5, r * 0.11);
  ctx.strokeStyle = INK;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.44, 0, TAU);
  ctx.fillStyle = CARD;
  ctx.fill();
  ctx.lineWidth = Math.max(1, r * 0.08);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.14, 0, TAU);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.restore();
}
