export function containRect(
  width: number,
  height: number,
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
) {
  const scale = Math.min(boxWidth / width, boxHeight / height);
  return {
    x: x + (boxWidth - width * scale) / 2,
    y: y + (boxHeight - height * scale) / 2,
    width: width * scale,
    height: height * scale,
  };
}

export const PHOTO_WIDTH = 1080;
export const PHOTO_HEIGHT = 1920;

const SIDE = 60;
const TOP = 150;
const GUTTER = 24;
const WINDOW_WIDTH = PHOTO_WIDTH - SIDE * 2;
const WINDOW_HEIGHT = 640;
const WINDOWS_BOTTOM = TOP + WINDOW_HEIGHT * 2 + GUTTER;
const CAPTION_TOP = WINDOWS_BOTTOM + 44;
const CAPTION_WIDTH = WINDOW_WIDTH - 20;
const FOOTER_BASELINE = 1736;
const PAPER = "#fcf9f1";
const INK = "#2b2622";
const MARKER = "#c8412b";
const PENCIL = "#7a7268";

export type PhotoFonts = { hand: string; type: string };

export function coverRect(
  width: number,
  height: number,
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
) {
  const scale = Math.max(boxWidth / width, boxHeight / height);
  return {
    x: x + (boxWidth - width * scale) / 2,
    y: y + (boxHeight - height * scale) / 2,
    width: width * scale,
    height: height * scale,
  };
}

export function recreationCaption(title: string) {
  return /[?!.]$/.test(title) ? `${title} recreated` : `${title}, recreated`;
}

export function layoutCaption(
  text: string,
  measure: (text: string, size: number) => number,
  width: number,
) {
  for (let size = 104; size >= 80; size -= 4)
    if (measure(text, size) <= width) return { size, lines: [text] };
  const words = text.split(" ");
  for (let size = 80; size >= 48; size -= 4) {
    let best: string[] | null = null;
    for (let split = 1; split < words.length; split++) {
      const lines = [
        words.slice(0, split).join(" "),
        words.slice(split).join(" "),
      ];
      if (lines.every((line) => measure(line, size) <= width)) {
        const balance = Math.abs(lines[0].length - lines[1].length);
        if (!best || balance < Math.abs(best[0].length - best[1].length))
          best = lines;
      }
    }
    if (best) return { size, lines: best };
  }
  return { size: 48, lines: [text] };
}

function drawLabel(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  angle: number,
  fonts: PhotoFonts,
) {
  context.save();
  context.translate(x, y);
  context.rotate((angle * Math.PI) / 180);
  context.font = `700 26px ${fonts.type}`;
  if ("letterSpacing" in context) context.letterSpacing = "4px";
  const label = text.toUpperCase();
  const width = context.measureText(label).width + 36;
  context.fillStyle = MARKER;
  context.fillRect(4, 4, width, 48);
  context.fillStyle = INK;
  context.fillRect(0, 0, width, 48);
  context.fillStyle = PAPER;
  context.textBaseline = "middle";
  context.fillText(label, 18, 26);
  context.restore();
}

function drawWindow(
  context: CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  y: number,
) {
  context.save();
  context.beginPath();
  context.rect(SIDE, y, WINDOW_WIDTH, WINDOW_HEIGHT);
  context.clip();
  context.fillStyle = "#1d1b19";
  context.fillRect(SIDE, y, WINDOW_WIDTH, WINDOW_HEIGHT);
  const bleed = 80;
  const backdrop = coverRect(
    bitmap.width,
    bitmap.height,
    SIDE - bleed,
    y - bleed,
    WINDOW_WIDTH + bleed * 2,
    WINDOW_HEIGHT + bleed * 2,
  );
  context.filter = "blur(36px) brightness(0.6) saturate(1.15)";
  context.drawImage(
    bitmap,
    backdrop.x,
    backdrop.y,
    backdrop.width,
    backdrop.height,
  );
  context.filter = "none";
  const photo = containRect(
    bitmap.width,
    bitmap.height,
    SIDE,
    y,
    WINDOW_WIDTH,
    WINDOW_HEIGHT,
  );
  context.drawImage(bitmap, photo.x, photo.y, photo.width, photo.height);
  context.restore();
  context.strokeStyle = "rgba(43, 38, 34, 0.14)";
  context.lineWidth = 2;
  context.strokeRect(SIDE - 1, y - 1, WINDOW_WIDTH + 2, WINDOW_HEIGHT + 2);
}

function drawPaper(context: CanvasRenderingContext2D) {
  context.fillStyle = PAPER;
  context.fillRect(0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);
  const shade = context.createLinearGradient(0, 0, 0, PHOTO_HEIGHT);
  shade.addColorStop(0, "rgba(255, 255, 255, 0.5)");
  shade.addColorStop(1, "rgba(120, 104, 80, 0.08)");
  context.fillStyle = shade;
  context.fillRect(0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);
}

function drawCaption(
  context: CanvasRenderingContext2D,
  title: string,
  date: Date,
  fonts: PhotoFonts,
) {
  const handFont = (size: number) => `700 ${size}px ${fonts.hand}`;
  const { size, lines } = layoutCaption(
    recreationCaption(title),
    (text, fontSize) => {
      context.font = handFont(fontSize);
      return context.measureText(text).width;
    },
    CAPTION_WIDTH,
  );
  context.save();
  context.translate(SIDE + 10, CAPTION_TOP + size * 0.82);
  context.rotate((-1.2 * Math.PI) / 180);
  context.font = handFont(size);
  context.fillStyle = INK;
  lines.forEach((line, index) =>
    context.fillText(line, 0, index * size * 0.96, CAPTION_WIDTH),
  );
  context.restore();

  context.font = `700 26px ${fonts.type}`;
  if ("letterSpacing" in context) context.letterSpacing = "5px";
  context.fillStyle = MARKER;
  context.fillText("SPIN THE MEME", SIDE + 12, FOOTER_BASELINE);
  if ("letterSpacing" in context) context.letterSpacing = "0px";
  context.font = `400 28px ${fonts.type}`;
  context.fillStyle = PENCIL;
  context.textAlign = "right";
  context.fillText(
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date),
    PHOTO_WIDTH - SIDE - 12,
    FOOTER_BASELINE,
  );
  context.textAlign = "left";
  context.strokeStyle = "rgba(43, 38, 34, 0.25)";
  context.lineWidth = 2;
  context.setLineDash([10, 8]);
  context.beginPath();
  context.moveTo(SIDE + 12, FOOTER_BASELINE - 46);
  context.lineTo(PHOTO_WIDTH - SIDE - 12, FOOTER_BASELINE - 46);
  context.stroke();
  context.setLineDash([]);
}

async function loadFonts(fonts: PhotoFonts, title: string) {
  await Promise.all(
    [
      `700 104px ${fonts.hand}`,
      `700 26px ${fonts.type}`,
      `400 28px ${fonts.type}`,
    ].map((font) =>
      document.fonts.load(font, recreationCaption(title)).catch(() => []),
    ),
  );
}

export async function composePhoto(
  templateUrl: string,
  photo: Blob,
  title: string,
  fonts: PhotoFonts,
  date = new Date(),
): Promise<Blob> {
  const response = await fetch(templateUrl);
  if (!response.ok)
    throw new Error(
      "The reference image could not be loaded. Please try again.",
    );
  const template = await createImageBitmap(await response.blob());
  let captured: ImageBitmap | undefined;
  try {
    captured = await createImageBitmap(photo);
    await loadFonts(fonts, title);
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_WIDTH;
    canvas.height = PHOTO_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error("This browser cannot create the finished image.");
    drawPaper(context);
    const second = TOP + WINDOW_HEIGHT + GUTTER;
    drawWindow(context, template, TOP);
    drawWindow(context, captured, second);
    drawLabel(context, "the original", SIDE + 24, TOP - 20, -2, fonts);
    drawLabel(context, "the recreation", SIDE + 24, second - 20, 1.5, fonts);
    drawCaption(context, title, date, fonts);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new Error("The image could not be created.")),
        "image/jpeg",
        0.92,
      ),
    );
  } finally {
    template.close();
    captured?.close();
  }
}

export async function captureVideo(video: HTMLVideoElement): Promise<Blob> {
  if (!video.videoWidth || video.readyState < 2)
    throw new Error("The camera is not ready. Please try again.");
  const canvas = document.createElement("canvas");
  const scale = Math.min(
    1,
    1920 / Math.max(video.videoWidth, video.videoHeight),
  );
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot capture a photo.");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Capture failed."))),
      "image/jpeg",
      0.92,
    ),
  );
}
