import type { Meme } from "./meme";

export type BoothSession = {
  id: string;
  token: string;
  expiresAt: string;
  meme: Meme;
};
export type WifiNetwork = { ssid: string; password: string };
export type AppConfig = {
  publishingEnabled: boolean;
  iceServers: RTCIceServer[];
  cameraOrigin?: string;
  wallOrigin?: string;
  handoff?: { origin?: string; wifi?: WifiNetwork; message?: string };
};
export type Handoff = { token: string; expiresAt: string };
export type GalleryItem = {
  id: string;
  title: string;
  created_at: string;
  image: string;
  thumbnail: string;
  consent: boolean;
  moderation_status: "pending" | "approved" | "hidden";
};
export type AdminMeme = Meme & {
  is_active: boolean;
  description: string;
};
export const DESCRIPTION_LIMIT = 140;
export const UPLOAD_LIMIT = 4 * 1024 * 1024;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  init?.signal?.addEventListener("abort", abort, { once: true });
  if (init?.signal?.aborted) abort();
  const timeout = setTimeout(abort, 30000);
  try {
    const response = await fetch(path, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new ApiError(
        response.status,
        body.error || "Something went wrong. Please try again.",
      );
    return body as T;
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    if (controller.signal.aborted)
      throw new Error(
        "The request timed out. Check your connection and try again.",
      );
    if (error instanceof TypeError)
      throw new Error(
        "Could not reach the booth. Check your connection and try again.",
      );
    throw error;
  } finally {
    clearTimeout(timeout);
    init?.signal?.removeEventListener("abort", abort);
  }
}

export function jsonBody(value: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  };
}
