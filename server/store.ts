import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";
import type { Meme } from "../src/lib/meme.ts";

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export type MemeRow = {
  id: string;
  title: string;
  description: string;
  image_path: string;
  width: number;
  height: number;
  is_active: boolean;
};
export type SessionTokens = {
  accessToken: string;
  refreshToken: string;
};
export const DESCRIPTION_LIMIT = 140;
export const UPLOAD_LIMIT = 4 * 1024 * 1024;
export type PairingRow = {
  id: string;
  host_token_hash: string;
  phone_token_hash: string;
  offer: string | null;
  answer: string | null;
  expires_at: string;
};
export type Handoff = { bytes: Buffer; expires: number };
type LocalMemory = {
  sessions: Map<string, SessionRow>;
  pairings: Map<string, PairingRow>;
  handoffs: Map<string, Handoff>;
};
export type OutboxEntry = {
  id: string;
  sessionId: string;
  memeId: string;
  consent: boolean;
  createdAt: string;
};
export const defaultEventDir = () => path.join(process.cwd(), ".event");
export function bundledMemeId(name: string) {
  const hash = createHash("sha256")
    .update(`spin-the-meme:${name}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
export async function writeAtomic(file: string, data: string | Buffer) {
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(temporary, data);
  await rename(temporary, file);
}
const memoryKey = Symbol.for("spin-the-meme.local-memory");
export function localMemory(): LocalMemory {
  const scope = globalThis as { [memoryKey]?: LocalMemory };
  scope[memoryKey] ??= {
    sessions: new Map(),
    pairings: new Map(),
    handoffs: new Map(),
  };
  return scope[memoryKey];
}
export function sameSecret(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export type SessionRow = {
  id: string;
  meme_id: string;
  token_hash: string;
  status: string;
  expires_at: string;
};
export type RecreationRow = {
  id: string;
  session_id: string;
  meme_id: string;
  title: string;
  image_path: string;
  thumbnail_path: string;
  consent: boolean;
  is_published: boolean;
  moderation_status: "pending" | "approved" | "hidden";
  created_at: string;
};
const metadata = z.object({
  title: z.string().max(160).optional(),
  caption: z.string().max(DESCRIPTION_LIMIT).optional(),
});
export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const isPublic = (
  row: Pick<RecreationRow, "consent" | "is_published" | "moderation_status">,
) => row.consent && row.is_published && row.moderation_status === "approved";

function check(error: { message: string } | null) {
  if (error) {
    console.error("Persistence operation failed:", error.message);
    throw new HttpError(
      503,
      "Storage is temporarily unavailable. Please try again.",
    );
  }
}

export async function normalizeImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > UPLOAD_LIMIT)
    throw new HttpError(413, "Choose an image smaller than 4 MB.");
  try {
    const source = sharp(bytes, {
      limitInputPixels: 25000000,
      failOn: "warning",
    });
    const info = await source.metadata();
    if (
      !["jpeg", "png", "webp"].includes(info.format || "") ||
      (info.pages ?? 1) !== 1 ||
      !info.width ||
      !info.height
    )
      throw new Error("Invalid format");
    const { data, info: output } = await source
      .rotate()
      .resize({
        width: 2400,
        height: 2400,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    const thumbnail = await sharp(data)
      .resize({
        width: 640,
        height: 640,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 75 })
      .toBuffer();
    return { data, thumbnail, width: output.width, height: output.height };
  } catch {
    throw new HttpError(
      400,
      "Upload a valid, non-animated JPEG, PNG, or WebP image under 25 megapixels.",
    );
  }
}

export class Store {
  db: SupabaseClient | null;
  readonly event: boolean;
  readonly catalogDir: string;
  readonly outboxDir: string;
  private readonly remoteConfigured: boolean;
  private localSessions = localMemory().sessions;
  private localMemes: MemeRow[] | null = null;
  private catalog: { modified: number; rows: MemeRow[] } | null = null;
  private cachedIds = new Set<string>();
  constructor(
    options: {
      event?: boolean;
      client?: SupabaseClient | null;
      eventDir?: string;
    } = {},
  ) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (Boolean(url) !== Boolean(key))
      throw new Error("Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
    if (!url && process.env.VERCEL)
      throw new Error(
        "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the Vercel project settings.",
      );
    this.event = options.event ?? process.env.EVENT_MODE === "1";
    const eventDir = options.eventDir ?? defaultEventDir();
    this.catalogDir = path.join(eventDir, "catalog");
    this.outboxDir = path.join(eventDir, "outbox");
    this.remoteConfigured = Boolean(url && key);
    if (this.event) this.db = null;
    else if (options.client !== undefined) this.db = options.client;
    else
      this.db =
        url && key
          ? createClient(url, key, {
              auth: { persistSession: false, autoRefreshToken: false },
            })
          : null;
  }
  get publishingEnabled() {
    return Boolean(this.db) || (this.event && this.remoteConfigured);
  }
  requireDb() {
    if (!this.db)
      throw new HttpError(
        503,
        this.event
          ? "Admin tools and the Meme Wall run on the online site, not the offline booth."
          : "Publishing and admin tools are not configured yet.",
      );
    return this.db;
  }
  private async cachedCatalog() {
    if (!this.event) return null;
    const file = path.join(this.catalogDir, "catalog.json");
    const info = await stat(file).catch(() => null);
    if (!info) return null;
    if (this.catalog?.modified !== info.mtimeMs) {
      const rows = JSON.parse(await readFile(file, "utf8")) as MemeRow[];
      this.catalog = { modified: info.mtimeMs, rows };
    }
    return this.catalog.rows.length ? this.catalog.rows : null;
  }
  async memes(includeInactive = false): Promise<MemeRow[]> {
    if (this.db) {
      let query = this.db.from("memes").select("*").order("title").limit(1000);
      if (!includeInactive) query = query.eq("is_active", true);
      const { data, error } = await query;
      check(error);
      return data as MemeRow[];
    }
    const bundled = await this.bundledMemes();
    const cached = await this.cachedCatalog();
    if (!cached) {
      this.cachedIds = new Set();
      return bundled;
    }
    const known = new Set(cached.map((row) => row.id));
    this.cachedIds = new Set(
      cached.filter((row) => row.is_active).map((row) => row.id),
    );
    return [
      ...cached.filter((row) => includeInactive || row.is_active),
      ...bundled.filter((row) => !known.has(bundledMemeId(row.id))),
    ].sort((a, b) => a.title.localeCompare(b.title));
  }
  private async bundledMemes() {
    if (this.localMemes) return this.localMemes;
    const folder = path.resolve("public/memes");
    const files = (await readdir(folder)).filter((file) =>
      /\.(webp|png|jpe?g)$/i.test(file),
    );
    this.localMemes = await Promise.all(
      files.map(async (file) => {
        const id = path.parse(file).name;
        const sidecar = metadata.parse(
          JSON.parse(
            await readFile(path.join(folder, `${id}.json`), "utf8").catch(
              () => "{}",
            ),
          ),
        );
        const image = await sharp(path.join(folder, file)).metadata();
        return {
          id,
          title: sidecar.title || id.replaceAll("-", " "),
          description: sidecar.caption || "",
          image_path: file,
          width: image.width || 800,
          height: image.height || 800,
          is_active: true,
        };
      }),
    );
    return this.localMemes;
  }
  toMeme(row: MemeRow): Meme {
    const remote = Boolean(this.db) || this.cachedIds.has(row.id);
    const src = remote
      ? `/api/memes/${encodeURIComponent(row.id)}/image`
      : `/memes/${encodeURIComponent(row.image_path)}`;
    return {
      id: row.id,
      title: row.title,
      caption: row.description || null,
      image: { src, width: row.width, height: row.height },
      thumbnail: `${src}${remote ? "?size=thumb" : ""}`,
    };
  }
  async createSession(memeId?: string) {
    const memes = await this.memes();
    if (!memes.length)
      throw new HttpError(
        409,
        "There are no active memes yet. Ask the booth operator to add one.",
      );
    const meme = memeId
      ? memes.find((item) => item.id === memeId)
      : memes[randomInt(memes.length)];
    if (!meme)
      throw new HttpError(
        404,
        "This meme is no longer available. Start a new turn.",
      );
    const token = randomBytes(32).toString("hex");
    const row: SessionRow = {
      id: randomUUID(),
      meme_id: meme.id,
      token_hash: hashToken(token),
      status: "active",
      expires_at: new Date(Date.now() + 30 * 60000).toISOString(),
    };
    if (this.db) {
      const { error } = await this.db.from("booth_sessions").insert(row);
      check(error);
    } else {
      for (const [id, old] of this.localSessions)
        if (Date.parse(old.expires_at) < Date.now())
          this.localSessions.delete(id);
      if (this.localSessions.size >= 500)
        throw new HttpError(429, "The booth is busy. Try again shortly.");
      this.localSessions.set(row.id, row);
    }
    return {
      id: row.id,
      token,
      expiresAt: row.expires_at,
      meme: this.toMeme(meme),
    };
  }
  async session(id: string, token: string) {
    let row: SessionRow | null;
    if (this.db) {
      const { data, error } = await this.db
        .from("booth_sessions")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      check(error);
      row = data;
    } else row = this.localSessions.get(id) || null;
    if (!row || !sameSecret(row.token_hash, hashToken(token)))
      throw new HttpError(404, "This booth session could not be found.");
    if (Date.parse(row.expires_at) < Date.now())
      throw new HttpError(
        410,
        "Your booth session expired. Download your photo, then start a new turn.",
      );
    return row;
  }
  async upload(bucket: string, name: string, bytes: Buffer) {
    const { error } = await this.requireDb()
      .storage.from(bucket)
      .upload(name, bytes, { contentType: "image/jpeg", upsert: false });
    check(error);
  }
  async removeFiles(bucket: string, paths: string[]) {
    const { error } = await this.requireDb().storage.from(bucket).remove(paths);
    check(error);
  }
  async image(bucket: string, name: string) {
    const { data, error } = await this.requireDb()
      .storage.from(bucket)
      .download(name);
    check(error);
    if (!data) throw new HttpError(404, "Image not found.");
    return Buffer.from(await data.arrayBuffer());
  }
  async templateImage(row: MemeRow) {
    if (this.db) return this.image("meme-templates", row.image_path);
    if (!this.cachedIds.has(row.id))
      throw new HttpError(404, "Image not found.");
    return readFile(
      path.join(this.catalogDir, path.basename(row.image_path)),
    ).catch(() => {
      throw new HttpError(404, "Image not found.");
    });
  }
  private async queue(session: SessionRow, bytes: Buffer, consent: boolean) {
    if (!this.publishingEnabled)
      throw new HttpError(503, "The Meme Wall is not set up for this booth.");
    const folder = this.outboxDir;
    const entryFile = path.join(folder, `${session.id}.json`);
    const existing = await readFile(entryFile, "utf8").catch(() => null);
    if (existing) return { id: (JSON.parse(existing) as OutboxEntry).id };
    const meme = (await this.memes(true)).find(
      (item) => item.id === session.meme_id,
    );
    if (!meme) throw new HttpError(409, "This meme is no longer available.");
    await normalizeImage(bytes);
    await mkdir(folder, { recursive: true });
    const entry: OutboxEntry = {
      id: randomUUID(),
      sessionId: session.id,
      memeId: meme.id,
      consent,
      createdAt: new Date().toISOString(),
    };
    await writeAtomic(path.join(folder, `${session.id}.jpg`), bytes);
    await writeAtomic(entryFile, JSON.stringify(entry));
    session.status = "completed";
    return { id: entry.id };
  }
  async submit(session: SessionRow, bytes: Buffer, consent: boolean) {
    if (this.event) return this.queue(session, bytes, consent);
    const db = this.requireDb();
    const { data: existing, error: lookupError } = await db
      .from("recreations")
      .select("id")
      .eq("session_id", session.id)
      .maybeSingle();
    check(lookupError);
    if (existing) return { id: existing.id };
    const meme = (await this.memes(true)).find(
      (item) => item.id === session.meme_id,
    );
    if (!meme) throw new HttpError(409, "This meme is no longer available.");
    const image = await normalizeImage(bytes);
    const id = randomUUID();
    const paths = [`${id}.jpg`, `${id}-thumb.jpg`];
    let submitted = false;
    try {
      await this.upload("recreations", paths[0], image.data);
      await this.upload("recreations", paths[1], image.thumbnail);
      const { data, error } = await db.rpc("complete_recreation", {
        p_id: id,
        p_session_id: session.id,
        p_token_hash: session.token_hash,
        p_title: meme.title,
        p_image_path: paths[0],
        p_thumbnail_path: paths[1],
        p_consent: consent,
      });
      check(error);
      submitted = true;
      if (data !== id) await this.removeFiles("recreations", paths);
      return { id: data as string };
    } finally {
      if (!submitted)
        await this.removeFiles("recreations", paths).catch(() => undefined);
    }
  }
  async gallery(page: number, admin = false) {
    if (!this.db) return { items: [], hasMore: false, configured: false };
    let query = this.db
      .from("recreations")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(page * 18, page * 18 + 18);
    if (!admin)
      query = query
        .eq("consent", true)
        .eq("is_published", true)
        .eq("moderation_status", "approved");
    const { data, error } = await query;
    check(error);
    return {
      items: (data as RecreationRow[])
        .slice(0, 18)
        .map((row) => this.recreationView(row, admin)),
      hasMore: data!.length > 18,
      configured: true,
    };
  }
  recreationView(row: RecreationRow, admin = false) {
    const base = admin ? "/api/admin/recreations" : "/api/gallery";
    return {
      id: row.id,
      title: row.title,
      created_at: row.created_at,
      consent: row.consent,
      moderation_status: row.moderation_status,
      image: `${base}/${row.id}/image`,
      thumbnail: `${base}/${row.id}/image?size=thumb`,
    };
  }
  async recreation(id: string, admin = false): Promise<RecreationRow> {
    const { data, error } = await this.requireDb()
      .from("recreations")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    check(error);
    if (!data || (!admin && !isPublic(data)))
      throw new HttpError(404, "This photo is not available on the Meme Wall.");
    return data;
  }
  async verifyAdmin(token: string) {
    const db = this.requireDb();
    const { data, error } = await db.auth.getUser(token);
    if (error || !data.user) throw new HttpError(401, "Please sign in again.");
    const { data: admin, error: adminError } = await db
      .from("admin_users")
      .select("user_id")
      .eq("user_id", data.user.id)
      .maybeSingle();
    check(adminError);
    if (!admin)
      throw new HttpError(403, "This account does not have admin access.");
  }
  private authClient() {
    this.requireDb();
    return createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    ).auth;
  }
  async login(email: string, password: string): Promise<SessionTokens> {
    const { data, error } = await this.authClient().signInWithPassword({
      email,
      password,
    });
    if (error || !data.session)
      throw new HttpError(401, "Email or password is incorrect.");
    await this.verifyAdmin(data.session.access_token);
    return {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
    };
  }
  async refresh(refreshToken: string): Promise<SessionTokens> {
    const { data, error } = await this.authClient().refreshSession({
      refresh_token: refreshToken,
    });
    if (error || !data.session)
      throw new HttpError(401, "Your session ended. Please sign in again.");
    return {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
    };
  }
  async logout(accessToken: string) {
    await this.requireDb()
      .auth.admin.signOut(accessToken, "local")
      .catch(() => undefined);
  }
  async createMeme(bytes: Buffer, title: string, description: string) {
    const db = this.requireDb();
    const image = await normalizeImage(bytes);
    const id = randomUUID();
    const imagePath = `${id}/original.jpg`;
    await this.upload("meme-templates", imagePath, image.data);
    const { error } = await db.from("memes").insert({
      id,
      title,
      description,
      image_path: imagePath,
      width: image.width,
      height: image.height,
    });
    if (error) await this.removeFiles("meme-templates", [imagePath]);
    check(error);
    return { id };
  }
  async updateMeme(
    id: string,
    patch: {
      title?: string;
      description?: string;
      is_active?: boolean;
    },
  ) {
    const { data, error } = await this.requireDb()
      .from("memes")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id")
      .maybeSingle();
    check(error);
    if (!data) throw new HttpError(404, "Meme not found.");
  }
  async deleteMeme(id: string) {
    const db = this.requireDb();
    const { data, error } = await db
      .from("memes")
      .select("image_path")
      .eq("id", id)
      .maybeSingle();
    check(error);
    if (!data) throw new HttpError(404, "Meme not found.");
    const { error: deletionError } = await db
      .from("memes")
      .delete()
      .eq("id", id);
    if (deletionError?.code === "23503")
      throw new HttpError(
        409,
        "This meme has booth sessions. Deactivate it to preserve their history.",
      );
    check(deletionError);
    await this.removeFiles("meme-templates", [data.image_path]);
  }
  async moderate(id: string, status: "approved" | "hidden" | "pending") {
    const row = await this.recreation(id, true);
    if (status === "approved" && !row.consent)
      throw new HttpError(
        409,
        "This participant did not consent to public sharing.",
      );
    const { error } = await this.requireDb()
      .from("recreations")
      .update({
        moderation_status: status,
        is_published: status === "approved" && row.consent,
      })
      .eq("id", id);
    check(error);
  }
  async deleteRecreation(id: string) {
    const row = await this.recreation(id, true);
    await this.moderate(id, "hidden");
    await this.removeFiles("recreations", [row.image_path, row.thumbnail_path]);
    const { error } = await this.requireDb()
      .from("recreations")
      .delete()
      .eq("id", id);
    check(error);
  }
}
