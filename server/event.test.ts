import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { createServer, request } from "node:https";
import type { AddressInfo } from "node:net";
import { mkdtemp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { eventCertificates } from "./event-certs.ts";
import { EventSync } from "./event-sync.ts";
import {
  bundledMemeId,
  Store,
  type MemeRow,
  type SessionRow,
} from "./store.ts";

async function eventFolder() {
  return mkdtemp(path.join(tmpdir(), "spin-event-"));
}

async function jpeg() {
  return sharp({
    create: { width: 20, height: 20, channels: 3, background: "green" },
  })
    .jpeg()
    .toBuffer();
}

function eventStore(eventDir: string) {
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  try {
    return new Store({ event: true, eventDir });
  } finally {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
}

function fetchOver(port: number, host: string, ca: string) {
  return new Promise<number>((resolve, reject) => {
    const call = request(
      {
        host,
        port,
        path: "/",
        ca,
        servername: host === "localhost" ? host : undefined,
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    call.on("error", reject);
    call.end();
  });
}

test("booth certificates are trusted for the laptop's addresses once the CA is installed", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "spin-certs-"));
  const first = await eventCertificates(folder, ["localhost"], ["127.0.0.1"]);
  const second = await eventCertificates(folder, ["localhost"], ["127.0.0.1"]);
  assert.equal(second.ca, first.ca);
  assert.notEqual(second.cert, first.cert);
  const server = createServer(
    { key: second.key, cert: second.cert },
    (req, res) => res.end("ok"),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  try {
    assert.equal(await fetchOver(port, "127.0.0.1", second.ca), 200);
    assert.equal(await fetchOver(port, "localhost", second.ca), 200);
    const other = await eventCertificates(
      await mkdtemp(path.join(tmpdir(), "spin-certs-")),
      ["localhost"],
      ["127.0.0.1"],
    );
    await assert.rejects(fetchOver(port, "127.0.0.1", other.ca));
  } finally {
    server.close();
  }
});

test("event mode merges cached templates with unseeded bundled memes", async () => {
  const folder = await eventFolder();
  const store = eventStore(folder);
  const bundled = await store.memes();
  assert.ok(bundled.length > 0);
  assert.ok(store.toMeme(bundled[0]).image.src.startsWith("/memes/"));

  const catalog = path.join(folder, "catalog");
  await mkdir(catalog, { recursive: true });
  const row: MemeRow = {
    id: "0b6f4d1e-2b1f-4c1a-9a7e-3c0f6c1f9a11",
    title: "Cached meme",
    description: "From Supabase",
    image_path: "0b6f4d1e-2b1f-4c1a-9a7e-3c0f6c1f9a11.jpg",
    width: 20,
    height: 20,
    is_active: true,
  };
  const image = await jpeg();
  await writeFile(path.join(catalog, row.image_path), image);
  const retired: MemeRow = {
    ...row,
    id: bundledMemeId("drake-hotline-bling"),
    image_path: `${bundledMemeId("drake-hotline-bling")}.jpg`,
    title: "Drake, retired by an admin",
    is_active: false,
  };
  await writeFile(
    path.join(catalog, "catalog.json"),
    JSON.stringify([row, retired]),
  );
  const merged = await store.memes();
  assert.equal(merged.length, bundled.length);
  assert.ok(!merged.some((meme) => meme.id === "drake-hotline-bling"));
  assert.ok(!merged.some((meme) => meme.id === retired.id));
  const cached = merged.find((meme) => meme.id === row.id)!;
  assert.equal(store.toMeme(cached).image.src, `/api/memes/${row.id}/image`);
  assert.deepEqual(await store.templateImage(cached), image);
  const unseeded = merged.find((meme) => meme.id === "absolute-cinema")!;
  assert.ok(store.toMeme(unseeded).image.src.startsWith("/memes/"));
  await assert.rejects(store.templateImage(unseeded));
  assert.ok((await store.memes(true)).some((meme) => meme.id === retired.id));
});

test("event mode queues opted-in photos once per session", async () => {
  const folder = await eventFolder();
  const store = eventStore(folder);
  assert.equal(store.publishingEnabled, true);
  assert.equal(store.db, null);
  const session = await store.createSession("drake-hotline-bling");
  const row = await store.session(session.id, session.token);
  const photo = await jpeg();
  const first = await store.submit(row, photo, true);
  const again = await store.submit(row, photo, true);
  assert.equal(again.id, first.id);
  const files = (await readdir(path.join(folder, "outbox"))).sort();
  assert.deepEqual(files, [`${session.id}.jpg`, `${session.id}.json`]);
  const entry = JSON.parse(
    await readFile(path.join(folder, "outbox", `${session.id}.json`), "utf8"),
  );
  assert.equal(entry.memeId, "drake-hotline-bling");
  assert.equal(entry.consent, true);
});

test("sync uploads queued photos against seeded ids and keeps failures queued", async () => {
  const folder = await eventFolder();
  const outbox = path.join(folder, "outbox");
  await mkdir(outbox, { recursive: true });
  const photo = await jpeg();
  for (const [sessionId, memeId] of [
    ["11111111-1111-4111-8111-111111111111", "drake-hotline-bling"],
    ["22222222-2222-4222-8222-222222222222", "fail-me"],
  ]) {
    await writeFile(path.join(outbox, `${sessionId}.jpg`), photo);
    await writeFile(
      path.join(outbox, `${sessionId}.json`),
      JSON.stringify({
        id: sessionId,
        sessionId,
        memeId,
        consent: true,
        createdAt: "",
      }),
    );
  }
  const upserts: SessionRow[] = [];
  const submitted: string[] = [];
  const db = {
    from: () => ({
      upsert: async (row: SessionRow) => {
        upserts.push(row);
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  const remote = {
    outboxDir: outbox,
    submit: async (session: SessionRow) => {
      if (session.meme_id === bundledMemeId("fail-me"))
        throw new Error("Meme missing");
      submitted.push(session.meme_id);
      return { id: session.id };
    },
  } as unknown as Store;
  const uploaded = await new EventSync(db, remote).flushOutbox();
  assert.equal(uploaded, 1);
  assert.deepEqual(submitted, [bundledMemeId("drake-hotline-bling")]);
  assert.equal(upserts.length, 2);
  assert.deepEqual((await readdir(outbox)).sort(), [
    "22222222-2222-4222-8222-222222222222.jpg",
    "22222222-2222-4222-8222-222222222222.json",
  ]);
});

test("sync caches active templates and drops removed ones", async () => {
  const folder = await eventFolder();
  const catalog = path.join(folder, "catalog");
  await mkdir(catalog, { recursive: true });
  await writeFile(path.join(catalog, "stale.jpg"), "old");
  const rows: MemeRow[] = [
    {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Fresh",
      description: "",
      image_path: "33333333-3333-4333-8333-333333333333/original.jpg",
      width: 20,
      height: 20,
      is_active: true,
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      title: "Retired",
      description: "",
      image_path: "44444444-4444-4444-8444-444444444444/original.jpg",
      width: 20,
      height: 20,
      is_active: false,
    },
  ];
  const image = await jpeg();
  const db = {
    from: () => ({
      select: () => ({
        order: () => ({ limit: async () => ({ data: rows, error: null }) }),
      }),
    }),
  } as unknown as SupabaseClient;
  const remote = {
    catalogDir: catalog,
    image: async () => image,
  } as unknown as Store;
  assert.equal(await new EventSync(db, remote).refreshCatalog(), 1);
  assert.deepEqual((await readdir(catalog)).sort(), [
    "33333333-3333-4333-8333-333333333333.jpg",
    "catalog.json",
  ]);
  const saved = JSON.parse(
    await readFile(path.join(catalog, "catalog.json"), "utf8"),
  );
  assert.equal(saved[0].image_path, "33333333-3333-4333-8333-333333333333.jpg");
  assert.equal(saved.length, 2);
  assert.equal(saved[1].is_active, false);
});
