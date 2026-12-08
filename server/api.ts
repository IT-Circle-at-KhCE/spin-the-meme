import express, {
  type CookieOptions,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { z } from "zod";
import {
  DESCRIPTION_LIMIT,
  HttpError,
  Store,
  type SessionTokens,
} from "./store.ts";

export const ACCESS_COOKIE = "stm_admin_access";
export const REFRESH_COOKIE = "stm_admin_refresh";
const sessionCookie: CookieOptions = {
  httpOnly: true,
  sameSite: "strict",
  secure: process.env.NODE_ENV === "production",
  path: "/api/admin",
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

export function readCookie(req: Request, name: string) {
  for (const part of req.headers.cookie?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim()) || undefined;
    } catch {
      return undefined;
    }
  }
}

function setSession(res: Response, tokens: SessionTokens) {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, sessionCookie);
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, sessionCookie);
}

function clearSession(res: Response) {
  res.clearCookie(ACCESS_COOKIE, sessionCookie);
  res.clearCookie(REFRESH_COOKIE, sessionCookie);
}

const isUnauthorized = (error: unknown) =>
  error instanceof HttpError && error.status === 401;

export function createApi(
  store: Store,
  createPairing: () => unknown,
  originAllowed: (origin: string | undefined) => boolean,
) {
  const app = express.Router();
  const limits = new Map<string, { start: number; count: number }>();
  const limiter: RequestHandler = (req, res, next) => {
    if (req.method === "GET") return next();
    if (!originAllowed(req.headers.origin))
      return next(new HttpError(403, "This request is not allowed."));
    const key = `${req.ip}:${req.path === "/admin/login" ? "login" : "write"}`;
    const now = Date.now();
    for (const [key, value] of limits)
      if (value.start + 60000 < now) limits.delete(key);
    const item = limits.get(key) || { start: now, count: 0 };
    item.count++;
    limits.set(key, item);
    if (
      item.count > (req.path === "/admin/login" ? 6 : 60) ||
      limits.size > 10000
    ) {
      res.setHeader("Retry-After", "60");
      return next(
        new HttpError(
          429,
          "Too many requests. Please wait a minute and try again.",
        ),
      );
    }
    next();
  };
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
  });
  app.use(limiter);
  app.use(express.json({ limit: "16kb" }));
  const imageBody = express.raw({
    type: ["image/jpeg", "image/png", "image/webp"],
    limit: "8mb",
  });
  const uuid = z.uuid();
  const id = z
    .string()
    .min(1)
    .max(160)
    .regex(/^[a-zA-Z0-9_-]+$/);
  const page = z.coerce.number().int().min(0).max(10000).default(0);
  const refreshing = new Map<string, Promise<SessionTokens>>();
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
  const admin: RequestHandler = async (req, res, next) => {
    try {
      const accessToken = readCookie(req, ACCESS_COOKIE);
      try {
        if (!accessToken) throw new HttpError(401, "Please sign in.");
        await store.verifyAdmin(accessToken);
      } catch (error) {
        const refreshToken = readCookie(req, REFRESH_COOKIE);
        if (!isUnauthorized(error) || !refreshToken) throw error;
        const tokens = await refreshSession(refreshToken);
        await store.verifyAdmin(tokens.accessToken);
        setSession(res, tokens);
      }
      next();
    } catch (error) {
      if (isUnauthorized(error)) clearSession(res);
      next(error);
    }
  };
  function bytes(body: unknown) {
    if (!Buffer.isBuffer(body))
      throw new HttpError(415, "Choose a JPEG, PNG, or WebP image.");
    return body;
  }
  app.get("/health", (req, res) =>
    res.json({ ok: true, persistence: Boolean(store.db) }),
  );
  app.get("/config", (req, res) => {
    const iceServers = process.env.ICE_SERVERS
      ? JSON.parse(process.env.ICE_SERVERS)
      : [{ urls: "stun:stun.l.google.com:19302" }];
    res.json({ publishingEnabled: Boolean(store.db), iceServers });
  });
  app.get("/memes", async (req, res) =>
    res.json((await store.memes()).map((meme) => store.toMeme(meme))),
  );
  app.get("/memes/random", async (req, res) => {
    const memes = await store.memes();
    if (!memes.length) throw new HttpError(404, "There are no active memes.");
    const { randomInt } = await import("node:crypto");
    res.json(store.toMeme(memes[randomInt(memes.length)]));
  });
  app.get("/memes/:id/image", async (req, res) => {
    const meme = (await store.memes()).find(
      (meme) => meme.id === id.parse(req.params.id),
    );
    if (!meme) throw new HttpError(404, "Meme not found.");
    let image = await store.image("meme-templates", meme.image_path);
    if (req.query.size === "thumb") {
      const { default: sharp } = await import("sharp");
      image = await sharp(image)
        .resize({ width: 160, height: 160, fit: "inside" })
        .jpeg({ quality: 70 })
        .toBuffer();
    }
    res.type("jpeg").send(image);
  });
  app.post("/sessions", async (req, res) => {
    const body = z.object({ memeId: id.optional() }).parse(req.body);
    res.status(201).json(await store.createSession(body.memeId));
  });
  app.get("/sessions/:id", async (req, res) => {
    const session = await store.session(
      uuid.parse(req.params.id),
      z.string().length(64).parse(req.headers["x-session-token"]),
    );
    res.json({
      id: session.id,
      status: session.status,
      expiresAt: session.expires_at,
    });
  });
  app.post("/camera/pairing", (req, res) =>
    res.status(201).json(createPairing()),
  );
  app.post("/recreations", imageBody, async (req, res) => {
    const session = await store.session(
      uuid.parse(req.headers["x-session-id"]),
      z.string().length(64).parse(req.headers["x-session-token"]),
    );
    const consent =
      z.enum(["true", "false"]).parse(req.headers["x-publish-consent"]) ===
      "true";
    res.status(201).json(await store.submit(session, bytes(req.body), consent));
  });
  app.get("/gallery", async (req, res) =>
    res.json(await store.gallery(page.parse(req.query.page))),
  );
  app.get("/gallery/:id", async (req, res) =>
    res.json(
      store.recreationView(await store.recreation(uuid.parse(req.params.id))),
    ),
  );
  app.get("/gallery/:id/image", async (req, res) => {
    const row = await store.recreation(uuid.parse(req.params.id));
    if (req.query.download === "1")
      res.attachment(`spin-the-meme-${row.id}.jpg`);
    res
      .type("jpeg")
      .send(
        await store.image(
          "recreations",
          req.query.size === "thumb" ? row.thumbnail_path : row.image_path,
        ),
      );
  });
  app.post("/admin/login", async (req, res) => {
    const body = z
      .object({
        email: z.email().max(254),
        password: z.string().min(1).max(256),
      })
      .parse(req.body);
    setSession(res, await store.login(body.email, body.password));
    res.json({ ok: true });
  });
  app.post("/admin/logout", async (req, res) => {
    const accessToken = readCookie(req, ACCESS_COOKIE);
    if (accessToken && store.db) await store.logout(accessToken);
    clearSession(res);
    res.json({ ok: true });
  });
  app.use("/admin", admin);
  app.get("/admin/session", (req, res) => res.json({ ok: true }));
  app.get("/admin/memes", async (req, res) =>
    res.json(
      (await store.memes(true)).map((row) => ({
        ...store.toMeme(row),
        is_active: row.is_active,
        description: row.description,
      })),
    ),
  );
  app.get("/admin/memes/:id/image", async (req, res) => {
    const row = (await store.memes(true)).find(
      (row) => row.id === id.parse(req.params.id),
    );
    if (!row) throw new HttpError(404, "Meme not found.");
    res.type("jpeg").send(await store.image("meme-templates", row.image_path));
  });
  app.post("/admin/memes", imageBody, async (req, res) => {
    const title = z.string().trim().min(1).max(160).parse(req.query.title);
    const description = z
      .string()
      .trim()
      .max(DESCRIPTION_LIMIT)
      .default("")
      .parse(req.query.description);
    res
      .status(201)
      .json(await store.createMeme(bytes(req.body), title, description));
  });
  app.patch("/admin/memes/:id", async (req, res) => {
    const patch = z
      .object({
        title: z.string().trim().min(1).max(160).optional(),
        description: z.string().trim().max(DESCRIPTION_LIMIT).optional(),
        is_active: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    await store.updateMeme(id.parse(req.params.id), patch);
    res.json({ ok: true });
  });
  app.delete("/admin/memes/:id", async (req, res) => {
    await store.deleteMeme(id.parse(req.params.id));
    res.json({ ok: true });
  });
  app.get("/admin/recreations", async (req, res) =>
    res.json(await store.gallery(page.parse(req.query.page), true)),
  );
  app.get("/admin/recreations/:id/image", async (req, res) => {
    const row = await store.recreation(uuid.parse(req.params.id), true);
    res
      .type("jpeg")
      .send(
        await store.image(
          "recreations",
          req.query.size === "thumb" ? row.thumbnail_path : row.image_path,
        ),
      );
  });
  app.patch("/admin/recreations/:id/moderation", async (req, res) => {
    const body = z
      .object({ status: z.enum(["pending", "approved", "hidden"]) })
      .parse(req.body);
    await store.moderate(uuid.parse(req.params.id), body.status);
    res.json({ ok: true });
  });
  app.delete("/admin/recreations/:id", async (req, res) => {
    await store.deleteRecreation(uuid.parse(req.params.id));
    res.json({ ok: true });
  });
  app.use((req, res) => res.status(404).json({ error: "Not found." }));
  const errors: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof z.ZodError || error.type === "entity.parse.failed") {
      res
        .status(400)
        .json({ error: "Please check the information and try again." });
      return;
    }
    if (error.type === "entity.too.large") {
      res.status(413).json({ error: "Choose an image smaller than 8 MB." });
      return;
    }
    console.error("API request failed:", error.message);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  };
  app.use(errors);
  return app;
}
