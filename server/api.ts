import { randomInt } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import {
  createHandoff,
  deleteHandoff,
  isJpeg,
  readHandoff,
} from "./handoffs.ts";
import { Pairings, SDP_LIMIT } from "./pairing.ts";
import {
  DESCRIPTION_LIMIT,
  HttpError,
  Store,
  UPLOAD_LIMIT,
  type SessionTokens,
} from "./store.ts";

export const ACCESS_COOKIE = "stm_admin_access";
export const REFRESH_COOKIE = "stm_admin_refresh";
const SESSION_MAX_AGE = 7 * 24 * 60 * 60;
const JSON_LIMIT = 16 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const TEMPLATE_CACHE = "public, max-age=86400, s-maxage=86400";

type Context = {
  request: Request;
  url: URL;
  params: Record<string, string>;
  cookies: string[];
};
type Handler = (context: Context) => unknown;
type Route = {
  method: string;
  segments: string[];
  admin: boolean;
  handler: Handler;
};

const uuid = z.uuid();
const memeId = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+$/);
const page = z.coerce.number().int().min(0).max(10000).default(0);
const secret = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]+$/);
const iceServerList = z.array(
  z.object({
    urls: z.union([z.string(), z.array(z.string())]),
    username: z.string().optional(),
    credential: z.string().optional(),
  }),
);

const json = (value: unknown, status = 200) => Response.json(value, { status });

const jpeg = (bytes: Buffer, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": "image/jpeg", ...headers },
  });

const isUnauthorized = (error: unknown) =>
  error instanceof HttpError && error.status === 401;

const firstHeader = (request: Request, name: string) =>
  request.headers.get(name)?.split(",")[0].trim() || undefined;

const query = (url: URL, name: string) =>
  url.searchParams.get(name) ?? undefined;

function isHttps(request: Request) {
  return (
    new URL(request.url).protocol === "https:" ||
    firstHeader(request, "x-forwarded-proto") === "https"
  );
}

export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const url = new URL(request.url);
  const host = firstHeader(request, "x-forwarded-host");
  const protocol =
    firstHeader(request, "x-forwarded-proto") ?? url.protocol.slice(0, -1);
  return (
    origin === url.origin || (!!host && origin === `${protocol}://${host}`)
  );
}

export function readCookie(request: Request, name: string) {
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim()) || undefined;
    } catch {
      return undefined;
    }
  }
}

function sessionCookie(request: Request, name: string, value: string) {
  const expiry = value
    ? `Max-Age=${SESSION_MAX_AGE}`
    : "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
  return `${name}=${encodeURIComponent(value)}; Path=/api/admin; ${expiry}; HttpOnly; SameSite=Strict${isHttps(request) ? "; Secure" : ""}`;
}

function setSession(context: Context, tokens: SessionTokens) {
  context.cookies.push(
    sessionCookie(context.request, ACCESS_COOKIE, tokens.accessToken),
    sessionCookie(context.request, REFRESH_COOKIE, tokens.refreshToken),
  );
}

function clearSession(context: Context) {
  context.cookies.push(
    sessionCookie(context.request, ACCESS_COOKIE, ""),
    sessionCookie(context.request, REFRESH_COOKIE, ""),
  );
}

async function readBytes(request: Request, limit: number, tooLarge: string) {
  if (Number(request.headers.get("content-length") || 0) > limit)
    throw new HttpError(413, tooLarge);
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > limit) throw new HttpError(413, tooLarge);
  return bytes;
}

async function readJson(request: Request, limit = JSON_LIMIT) {
  const text = (
    await readBytes(request, limit, "That request is too large.")
  ).toString("utf8");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, "Please check the information and try again.");
  }
}

async function readImage(request: Request) {
  const type = request.headers.get("content-type")?.split(";")[0].trim();
  if (!type || !IMAGE_TYPES.includes(type))
    throw new HttpError(415, "Choose a JPEG, PNG, or WebP image.");
  return readBytes(request, UPLOAD_LIMIT, "Choose an image smaller than 4 MB.");
}

function iceServers() {
  const raw = process.env.ICE_SERVERS;
  if (!raw) return [{ urls: "stun:stun.l.google.com:19302" }];
  try {
    return iceServerList.parse(JSON.parse(raw));
  } catch {
    console.error("ICE_SERVERS is not a valid JSON array of ICE servers.");
    throw new HttpError(500, "The camera service is misconfigured.");
  }
}

function siteOrigin(value: string | undefined) {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

function eventSettings() {
  const ssid = process.env.EVENT_WIFI_SSID;
  return {
    origin: siteOrigin(process.env.EVENT_SHARE_ORIGIN),
    wifi: ssid
      ? { ssid, password: process.env.EVENT_WIFI_PASSWORD || "" }
      : undefined,
    message: process.env.EVENT_SHARE_MESSAGE || undefined,
  };
}

function failure(error: unknown) {
  if (error instanceof HttpError) {
    const response = json({ error: error.message }, error.status);
    if (error.status === 429) response.headers.set("Retry-After", "60");
    return response;
  }
  if (error instanceof z.ZodError)
    return json({ error: "Please check the information and try again." }, 400);
  console.error("API request failed:", (error as Error)?.message);
  return json({ error: "Something went wrong. Please try again." }, 500);
}

export function createApi(store: Store, pairings = new Pairings(store)) {
  const routes: Route[] = [];
  const limits = new Map<string, { start: number; count: number }>();
  const refreshing = new Map<string, Promise<SessionTokens>>();

  const add =
    (admin: boolean) => (method: string, path: string, handler: Handler) =>
      routes.push({
        method,
        segments: path.split("/").filter(Boolean),
        admin,
        handler,
      });
  const on = add(false);
  const admin = add(true);

  function find(method: string, path: string) {
    const segments = path.split("/").filter(Boolean);
    for (const route of routes) {
      if (route.method !== method || route.segments.length !== segments.length)
        continue;
      const params: Record<string, string> = {};
      const matched = route.segments.every((segment, index) => {
        if (segment.startsWith(":")) {
          try {
            params[segment.slice(1)] = decodeURIComponent(segments[index]);
          } catch {
            return false;
          }
          return true;
        }
        return segment === segments[index];
      });
      if (matched) return { route, params };
    }
  }

  function limit(request: Request, path: string) {
    if (!sameOrigin(request))
      throw new HttpError(403, "This request is not allowed.");
    const login = path === "/admin/login";
    const ip =
      firstHeader(request, "x-forwarded-for") ??
      request.headers.get("x-real-ip") ??
      "local";
    const key = `${ip}:${login ? "login" : "write"}`;
    const now = Date.now();
    for (const [name, value] of limits)
      if (value.start + 60000 < now) limits.delete(name);
    const item = limits.get(key) ?? { start: now, count: 0 };
    item.count++;
    limits.set(key, item);
    if (item.count > (login ? 6 : 60) || limits.size > 10000)
      throw new HttpError(
        429,
        "Too many requests. Please wait a minute and try again.",
      );
  }

  function refreshSession(refreshToken: string) {
    let pending = refreshing.get(refreshToken);
    if (!pending) {
      pending = store.refresh(refreshToken);
      refreshing.set(refreshToken, pending);
      const forget = () =>
        setTimeout(() => refreshing.delete(refreshToken), 10000).unref();
      pending.then(forget, forget);
    }
    return pending;
  }

  async function authorize(context: Context) {
    try {
      const accessToken = readCookie(context.request, ACCESS_COOKIE);
      try {
        if (!accessToken) throw new HttpError(401, "Please sign in.");
        await store.verifyAdmin(accessToken);
      } catch (error) {
        const refreshToken = readCookie(context.request, REFRESH_COOKIE);
        if (!isUnauthorized(error) || !refreshToken) throw error;
        const tokens = await refreshSession(refreshToken);
        await store.verifyAdmin(tokens.accessToken);
        setSession(context, tokens);
      }
    } catch (error) {
      if (isUnauthorized(error)) clearSession(context);
      throw error;
    }
  }

  async function recreationImage(id: string, size: string | undefined) {
    const row = await store.recreation(id, true);
    return store.image(
      "recreations",
      size === "thumb" ? row.thumbnail_path : row.image_path,
    );
  }

  on("GET", "/health", () => ({ ok: true, persistence: Boolean(store.db) }));
  on("GET", "/config", () => ({
    publishingEnabled: store.publishingEnabled,
    iceServers: iceServers(),
    cameraOrigin: siteOrigin(process.env.EVENT_CAMERA_ORIGIN),
    wallOrigin: siteOrigin(process.env.PUBLIC_SITE_URL),
    handoff: store.db ? undefined : eventSettings(),
  }));
  on("GET", "/memes", async () =>
    (await store.memes()).map((meme) => store.toMeme(meme)),
  );
  on("GET", "/memes/random", async () => {
    const memes = await store.memes();
    if (!memes.length) throw new HttpError(404, "There are no active memes.");
    return store.toMeme(memes[randomInt(memes.length)]);
  });
  on("GET", "/memes/:id/image", async ({ params, url }) => {
    const id = memeId.parse(params.id);
    const meme = (await store.memes()).find((item) => item.id === id);
    if (!meme) throw new HttpError(404, "Meme not found.");
    let image = await store.templateImage(meme);
    if (query(url, "size") === "thumb")
      image = await sharp(image)
        .resize({ width: 160, height: 160, fit: "inside" })
        .jpeg({ quality: 70 })
        .toBuffer();
    return jpeg(image, { "Cache-Control": TEMPLATE_CACHE });
  });
  on("POST", "/sessions", async ({ request }) => {
    const body = z
      .object({ memeId: memeId.optional() })
      .parse(await readJson(request));
    return json(await store.createSession(body.memeId), 201);
  });
  on("GET", "/sessions/:id", async ({ request, params }) => {
    const session = await store.session(
      uuid.parse(params.id),
      secret.parse(request.headers.get("x-session-token")),
    );
    return {
      id: session.id,
      status: session.status,
      expiresAt: session.expires_at,
    };
  });
  on("POST", "/camera/pairing", async () => json(await pairings.create(), 201));
  on("GET", "/camera/pairing/:id", ({ request, params }) =>
    pairings.remote(
      uuid.parse(params.id),
      secret.parse(request.headers.get("x-pairing-token")),
    ),
  );
  on("PUT", "/camera/pairing/:id", async ({ request, params }) => {
    const body = z
      .object({ sdp: z.string().min(1).max(SDP_LIMIT) })
      .parse(await readJson(request, SDP_LIMIT + 1024));
    await pairings.signal(
      uuid.parse(params.id),
      secret.parse(request.headers.get("x-pairing-token")),
      body.sdp,
    );
    return { ok: true };
  });
  on("POST", "/recreations", async ({ request }) => {
    const session = await store.session(
      uuid.parse(request.headers.get("x-session-id")),
      secret.parse(request.headers.get("x-session-token")),
    );
    const consent =
      z
        .enum(["true", "false"])
        .parse(request.headers.get("x-publish-consent")) === "true";
    return json(
      await store.submit(session, await readImage(request), consent),
      201,
    );
  });
  on("POST", "/handoffs", async ({ request }) => {
    if (store.db) throw new HttpError(404, "Not found.");
    const bytes = await readImage(request);
    if (!isJpeg(bytes))
      throw new HttpError(415, "Send the finished JPEG photo.");
    return json(createHandoff(bytes), 201);
  });
  on("GET", "/handoffs/:token/image", ({ params, url }) =>
    jpeg(
      readHandoff(secret.parse(params.token)),
      query(url, "download") === "1"
        ? {
            "Content-Disposition":
              'attachment; filename="spin-the-meme-photo.jpg"',
          }
        : {},
    ),
  );
  on("DELETE", "/handoffs/:token", ({ params }) => {
    deleteHandoff(secret.parse(params.token));
    return { ok: true };
  });
  on("GET", "/gallery", ({ url }) =>
    store.gallery(page.parse(query(url, "page"))),
  );
  on("GET", "/gallery/:id", async ({ params }) =>
    store.recreationView(await store.recreation(uuid.parse(params.id))),
  );
  on("GET", "/gallery/:id/image", async ({ params, url }) => {
    const row = await store.recreation(uuid.parse(params.id));
    const image = await store.image(
      "recreations",
      query(url, "size") === "thumb" ? row.thumbnail_path : row.image_path,
    );
    return jpeg(
      image,
      query(url, "download") === "1"
        ? {
            "Content-Disposition": `attachment; filename="spin-the-meme-${row.id}.jpg"`,
          }
        : {},
    );
  });
  on("POST", "/admin/login", async (context) => {
    const body = z
      .object({
        email: z.email().max(254),
        password: z.string().min(1).max(256),
      })
      .parse(await readJson(context.request));
    setSession(context, await store.login(body.email, body.password));
    return { ok: true };
  });
  on("POST", "/admin/logout", async (context) => {
    const accessToken = readCookie(context.request, ACCESS_COOKIE);
    if (accessToken && store.db) await store.logout(accessToken);
    clearSession(context);
    return { ok: true };
  });
  admin("GET", "/admin/session", () => ({ ok: true }));
  admin("GET", "/admin/memes", async () =>
    (await store.memes(true)).map((row) => ({
      ...store.toMeme(row),
      is_active: row.is_active,
      description: row.description,
    })),
  );
  admin("GET", "/admin/memes/:id/image", async ({ params }) => {
    const id = memeId.parse(params.id);
    const row = (await store.memes(true)).find((item) => item.id === id);
    if (!row) throw new HttpError(404, "Meme not found.");
    return jpeg(await store.image("meme-templates", row.image_path));
  });
  admin("POST", "/admin/memes", async ({ request, url }) => {
    const title = z.string().trim().min(1).max(160).parse(query(url, "title"));
    const description = z
      .string()
      .trim()
      .max(DESCRIPTION_LIMIT)
      .default("")
      .parse(query(url, "description"));
    return json(
      await store.createMeme(await readImage(request), title, description),
      201,
    );
  });
  admin("PATCH", "/admin/memes/:id", async ({ request, params }) => {
    const patch = z
      .object({
        title: z.string().trim().min(1).max(160).optional(),
        description: z.string().trim().max(DESCRIPTION_LIMIT).optional(),
        is_active: z.boolean().optional(),
      })
      .strict()
      .parse(await readJson(request));
    await store.updateMeme(memeId.parse(params.id), patch);
    return { ok: true };
  });
  admin("DELETE", "/admin/memes/:id", async ({ params }) => {
    await store.deleteMeme(memeId.parse(params.id));
    return { ok: true };
  });
  admin("GET", "/admin/recreations", ({ url }) =>
    store.gallery(page.parse(query(url, "page")), true),
  );
  admin("GET", "/admin/recreations/:id/image", async ({ params, url }) =>
    jpeg(await recreationImage(uuid.parse(params.id), query(url, "size"))),
  );
  admin(
    "PATCH",
    "/admin/recreations/:id/moderation",
    async ({ request, params }) => {
      const body = z
        .object({ status: z.enum(["pending", "approved", "hidden"]) })
        .parse(await readJson(request));
      await store.moderate(uuid.parse(params.id), body.status);
      return { ok: true };
    },
  );
  admin("DELETE", "/admin/recreations/:id", async ({ params }) => {
    await store.deleteRecreation(uuid.parse(params.id));
    return { ok: true };
  });

  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const context: Context = { request, url, params: {}, cookies: [] };
    let response: Response;
    try {
      const path = url.pathname.replace(/^\/api(?=\/|$)/, "") || "/";
      if (request.method !== "GET" && request.method !== "HEAD")
        limit(request, path);
      const found = find(request.method, path);
      if (!found) throw new HttpError(404, "Not found.");
      context.params = found.params;
      if (found.route.admin) await authorize(context);
      const result = await found.route.handler(context);
      response = result instanceof Response ? result : json(result);
    } catch (error) {
      response = failure(error);
    }
    if (!response.headers.has("Cache-Control"))
      response.headers.set("Cache-Control", "no-store");
    response.headers.set("X-Content-Type-Options", "nosniff");
    for (const cookie of context.cookies)
      response.headers.append("Set-Cookie", cookie);
    return response;
  };
}
