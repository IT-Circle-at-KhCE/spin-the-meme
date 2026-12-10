import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  bundledMemeId,
  hashToken,
  Store,
  writeAtomic,
  type MemeRow,
  type OutboxEntry,
  type SessionRow,
} from "./store.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class EventSync {
  private db: SupabaseClient;
  private remote: Store;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    db: SupabaseClient,
    remote = new Store({ event: false, client: db }),
  ) {
    this.db = db;
    this.remote = remote;
  }

  async refreshCatalog() {
    const { data, error } = await this.db
      .from("memes")
      .select("*")
      .order("title")
      .limit(1000);
    if (error) throw new Error(error.message);
    const rows = data as MemeRow[];
    const folder = this.remote.catalogDir;
    await mkdir(folder, { recursive: true });
    const active = rows.filter((row) => row.is_active);
    for (const row of active) {
      const file = path.join(folder, `${row.id}.jpg`);
      if (await stat(file).catch(() => null)) continue;
      await writeAtomic(
        file,
        await this.remote.image("meme-templates", row.image_path),
      );
    }
    const keep = new Set(active.map((row) => `${row.id}.jpg`));
    await writeAtomic(
      path.join(folder, "catalog.json"),
      JSON.stringify(
        rows.map((row) => ({ ...row, image_path: `${row.id}.jpg` })),
      ),
    );
    for (const file of await readdir(folder))
      if (file.endsWith(".jpg") && !keep.has(file))
        await rm(path.join(folder, file), { force: true });
    return active.length;
  }

  async flushOutbox() {
    const folder = this.remote.outboxDir;
    const entries = (await readdir(folder).catch(() => [] as string[])).filter(
      (file) => file.endsWith(".json"),
    );
    let uploaded = 0;
    for (const file of entries) {
      const entry = JSON.parse(
        await readFile(path.join(folder, file), "utf8"),
      ) as OutboxEntry;
      const photo = path.join(folder, `${entry.sessionId}.jpg`);
      const session: SessionRow = {
        id: entry.sessionId,
        meme_id: UUID.test(entry.memeId)
          ? entry.memeId
          : bundledMemeId(entry.memeId),
        token_hash: hashToken(randomBytes(32).toString("hex")),
        status: "active",
        expires_at: new Date(Date.now() + 30 * 60000).toISOString(),
      };
      try {
        const { error } = await this.db.from("booth_sessions").upsert(session);
        if (error) throw new Error(error.message);
        await this.remote.submit(session, await readFile(photo), entry.consent);
        await rm(photo, { force: true });
        await rm(path.join(folder, file), { force: true });
        uploaded++;
      } catch (error) {
        console.log(
          `Could not upload queued photo ${entry.sessionId}: ${(error as Error).message}`,
        );
      }
    }
    return uploaded;
  }

  sync() {
    this.running ??= (async () => {
      try {
        const templates = await this.refreshCatalog();
        const uploaded = await this.flushOutbox();
        console.log(
          `Online: ${templates} templates cached${uploaded ? `, ${uploaded} Meme Wall photo(s) uploaded` : ""}.`,
        );
      } catch (error) {
        console.log(
          `Offline or Supabase unreachable (${(error as Error).message}). Using the local catalog; queued photos will upload later.`,
        );
      } finally {
        this.running = null;
      }
    })();
    return this.running;
  }

  start(intervalMs = 60000) {
    void this.sync();
    this.timer = setInterval(() => void this.sync(), intervalMs);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
  }
}
