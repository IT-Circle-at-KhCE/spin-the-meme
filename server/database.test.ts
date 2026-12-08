import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("database enforces consent, idempotency, and session ownership", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create role anon; create role authenticated; create role service_role; create schema auth; create table auth.users(id uuid primary key); create schema storage; create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);",
    );
    await db.exec(
      await readFile(
        new URL("../supabase/schema.sql", import.meta.url),
        "utf8",
      ),
    );
    const meme = crypto.randomUUID();
    const session = crypto.randomUUID();
    const first = crypto.randomUUID();
    await db.query(
      "insert into memes (id,title,image_path,width,height) values ($1,'Test','test.jpg',100,100)",
      [meme],
    );
    await db.query(
      "insert into booth_sessions (id,meme_id,token_hash) values ($1,$2,'secret-hash')",
      [session, meme],
    );
    const submit = (id: string, token: string) =>
      db.query<{ id: string }>(
        "select complete_recreation($1,$2,$3,'Test',$4,$5,true) as id",
        [id, session, token, `${id}.jpg`, `${id}-thumb.jpg`],
      );
    await assert.rejects(submit(first, "wrong-hash"));
    assert.equal((await submit(first, "secret-hash")).rows[0].id, first);
    assert.equal(
      (await submit(crypto.randomUUID(), "secret-hash")).rows[0].id,
      first,
    );
    assert.equal(
      (
        await db.query<{ count: number }>(
          "select count(*)::int as count from recreations",
        )
      ).rows[0].count,
      1,
    );
    await assert.rejects(
      db.query("update recreations set is_published = true where id = $1", [
        first,
      ]),
    );
    await db.query(
      "update recreations set moderation_status = 'approved', is_published = true where id = $1",
      [first],
    );
    await assert.rejects(
      db.query("update recreations set consent = false where id = $1", [first]),
    );
    await db.query(
      "update recreations set moderation_status = 'hidden', is_published = false where id = $1",
      [first],
    );
    await db.exec("set role anon");
    await assert.rejects(db.query("select * from recreations"));
    await db.exec("reset role");
    await db.query("delete from recreations where id = $1", [first]);
    await assert.rejects(submit(crypto.randomUUID(), "secret-hash"));
  } finally {
    await db.close();
  }
});
