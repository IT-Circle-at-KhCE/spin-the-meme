import fs from "node:fs";
import path from "node:path";
import { imageSize } from "image-size";
import { cacheLife } from "next/cache";
import { getImageProps } from "next/image";
import { DIFFICULTIES, type Difficulty, type Meme } from "./meme";

const MEMES_DIR = path.join(process.cwd(), "public", "memes");
const PUBLIC_PATH = "/memes";
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"]);
const THUMBNAIL_WIDTH = 128;

export async function loadMemes(): Promise<Meme[]> {
  return readMemesFolder(folderSignature());
}

function folderSignature(): string {
  if (!fs.existsSync(MEMES_DIR)) return "";
  return fs
    .readdirSync(MEMES_DIR)
    .sort()
    .map((file) => `${file}@${fs.statSync(path.join(MEMES_DIR, file)).mtimeMs}`)
    .join("|");
}

async function readMemesFolder(signature: string): Promise<Meme[]> {
  "use cache";
  cacheLife("max");
  if (!signature) return [];

  const memes = new Map<string, Meme>();
  for (const file of fs.readdirSync(MEMES_DIR).sort()) {
    const extension = path.extname(file);
    if (!IMAGE_EXTENSIONS.has(extension.toLowerCase())) continue;

    const id = path.basename(file, extension);
    if (memes.has(id)) continue;

    const meme = readMeme(id, file);
    if (meme) memes.set(id, meme);
  }

  return [...memes.values()].sort((a, b) => a.title.localeCompare(b.title));
}

function readMeme(id: string, file: string): Meme | null {
  const dimensions = readDimensions(file);
  if (!dimensions) return null;

  const sidecar = readSidecar(id);
  const src = `${PUBLIC_PATH}/${encodeURIComponent(file)}`;

  return {
    id,
    title: asText(sidecar.title) ?? titleFromId(id),
    caption: asText(sidecar.caption),
    howTo: asTextList(sidecar.howTo),
    people: asPositiveInteger(sidecar.people),
    props: asTextList(sidecar.props),
    difficulty: asDifficulty(sidecar.difficulty),
    image: { src, ...dimensions },
    thumbnail: getImageProps({ src, alt: "", width: THUMBNAIL_WIDTH, height: THUMBNAIL_WIDTH }).props.src,
  };
}

function readDimensions(file: string): { width: number; height: number } | null {
  try {
    const { width, height } = imageSize(fs.readFileSync(path.join(MEMES_DIR, file)));
    return width && height ? { width, height } : null;
  } catch (error) {
    console.warn(`[memes] Skipping ${file}: ${(error as Error).message}`);
    return null;
  }
}

function readSidecar(id: string): Record<string, unknown> {
  const file = path.join(MEMES_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return {};

  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch (error) {
    console.warn(`[memes] Ignoring ${id}.json: ${(error as Error).message}`);
    return {};
  }
}

function titleFromId(id: string): string {
  return id
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function asTextList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(asText).filter((item): item is string => item !== null);
}

function asPositiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function asDifficulty(value: unknown): Difficulty | null {
  return DIFFICULTIES.find((difficulty) => difficulty === value) ?? null;
}
