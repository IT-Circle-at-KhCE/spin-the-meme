import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import {
  Store,
  HttpError,
  localMemory,
  normalizeImage,
  isPublic,
} from "./store.ts";
import { createApi } from "./api.ts";

const origin = "http://booth.test";

function fixture() {
  const store = new Store();
  store.db = null;
  const api = createApi(store);
  const call = (path: string, init: RequestInit = {}) =>
    api(new Request(`${origin}/api${path}`, init));
  const write = (
    path: string,
    body: unknown,
    init: RequestInit & { headers?: Record<string, string> } = {},
  ) =>
    call(path, {
      method: "POST",
      ...init,
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        ...init.headers,
      },
      body: JSON.stringify(body),
    });
  return { store, call, write };
}

const cookieHeader = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

test("public gallery requires consent, approval, and publication together", () => {
  for (const consent of [false, true])
    for (const is_published of [false, true])
      for (const moderation_status of [
        "pending",
        "approved",
        "hidden",
      ] as const) {
        assert.equal(
          isPublic({ consent, is_published, moderation_status }),
          consent && is_published && moderation_status === "approved",
        );
      }
});

test("image validation decodes actual content and strips metadata", async () => {
  await assert.rejects(normalizeImage(Buffer.from("not an image")), HttpError);
  await assert.rejects(
    normalizeImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')),
    HttpError,
  );
  const input = await sharp({
    create: { width: 200, height: 100, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const output = await normalizeImage(input);
  assert.equal(output.width, 200);
  assert.equal(output.height, 100);
  assert.equal((await sharp(output.data).metadata()).format, "jpeg");
});

test("sessions require a secret, reject invalid memes and expire", async () => {
  const { store, call, write } = fixture();
  const blocked = await write(
    "/sessions",
    {},
    { headers: { Origin: "https://unrelated.test" } },
  );
  assert.equal(blocked.status, 403);
  const response = await write("/sessions", {});
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const session = await response.json();
  assert.ok(session.meme.image.src.startsWith("/memes/"));
  await assert.rejects(store.session(session.id, "wrong"), HttpError);
  const row = await store.session(session.id, session.token);
  assert.equal(row.status, "active");
  row.expires_at = new Date(0).toISOString();
  await assert.rejects(
    store.session(session.id, session.token),
    (error: unknown) => error instanceof HttpError && error.status === 410,
  );
  await assert.rejects(store.createSession("not-a-meme"), HttpError);
  assert.equal((await call("/admin/memes")).status, 401);
  assert.equal((await call("/nothing-here")).status, 404);
  assert.deepEqual((await (await call("/gallery")).json()).items, []);
});

test("forwarded origins from a proxy are accepted for writes", async () => {
  const { call } = fixture();
  const response = await call("/sessions", {
    method: "POST",
    headers: {
      Origin: "https://booth.example",
      "X-Forwarded-Host": "booth.example",
      "X-Forwarded-Proto": "https",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(response.status, 201);
});

test("pairing exchanges one offer and one answer between authenticated roles", async () => {
  const { call, write } = fixture();
  const created = await write("/camera/pairing", {});
  assert.equal(created.status, 201);
  const pairing = await created.json();
  const read = (token: string) =>
    call(`/camera/pairing/${pairing.id}`, {
      headers: { "X-Pairing-Token": token },
    });
  const signal = (token: string, sdp: string, from = origin) =>
    write(
      `/camera/pairing/${pairing.id}`,
      { sdp },
      { method: "PUT", headers: { "X-Pairing-Token": token, Origin: from } },
    );

  assert.equal((await read("0".repeat(64))).status, 404);
  assert.deepEqual(await (await read(pairing.hostToken)).json(), {
    sdp: null,
  });
  assert.equal((await signal(pairing.hostToken, "early answer")).status, 409);
  assert.equal(
    (await signal(pairing.phoneToken, "offer", "https://evil.test")).status,
    403,
  );
  assert.equal((await signal(pairing.phoneToken, "offer")).status, 200);
  assert.equal((await signal(pairing.phoneToken, "offer")).status, 200);
  assert.equal((await signal(pairing.phoneToken, "other offer")).status, 404);
  assert.deepEqual(await (await read(pairing.hostToken)).json(), {
    sdp: "offer",
  });
  assert.deepEqual(await (await read(pairing.phoneToken)).json(), {
    sdp: null,
  });
  assert.equal((await signal(pairing.hostToken, "answer")).status, 200);
  assert.deepEqual(await (await read(pairing.phoneToken)).json(), {
    sdp: "answer",
  });
  assert.equal((await signal(pairing.hostToken, "second answer")).status, 404);

  localMemory().pairings.get(pairing.id)!.expires_at = new Date(
    0,
  ).toISOString();
  assert.equal((await read(pairing.phoneToken)).status, 410);
});

test("admin sessions persist in http-only cookies and refresh transparently", async () => {
  const { store, call, write } = fixture();
  let validAccess = "access-1";
  let refreshCalls = 0;
  store.login = async () => ({
    accessToken: "access-1",
    refreshToken: "refresh-1",
  });
  store.verifyAdmin = async (token) => {
    if (token !== validAccess) throw new HttpError(401, "Please sign in.");
  };
  store.refresh = async (token) => {
    refreshCalls++;
    if (token !== "refresh-1") throw new HttpError(401, "Session ended.");
    return { accessToken: "access-2", refreshToken: "refresh-2" };
  };
  const session = (cookies: string) =>
    call("/admin/session", { headers: { Cookie: cookies } });

  assert.equal((await call("/admin/session")).status, 401);

  const login = await write("/admin/login", {
    email: "op@booth.test",
    password: "secret",
  });
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { ok: true });
  const issued = login.headers.getSetCookie();
  assert.equal(issued.length, 2);
  for (const cookie of issued) {
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\/api\/admin/);
    assert.match(cookie, /Max-Age=604800/);
    assert.doesNotMatch(cookie, /Secure/);
  }
  const cookies = cookieHeader(login);

  const current = await session(cookies);
  assert.equal(current.status, 200);
  assert.equal(current.headers.getSetCookie().length, 0);

  validAccess = "access-2";
  const refreshed = await Promise.all([0, 1, 2].map(() => session(cookies)));
  for (const response of refreshed) {
    assert.equal(response.status, 200);
    assert.equal(
      cookieHeader(response),
      "stm_admin_access=access-2; stm_admin_refresh=refresh-2",
    );
  }
  assert.equal(refreshCalls, 1);

  const logout = await write(
    "/admin/logout",
    {},
    { headers: { Cookie: cookieHeader(refreshed[0]) } },
  );
  assert.equal(logout.status, 200);
  for (const cookie of logout.headers.getSetCookie())
    assert.match(cookie, /Max-Age=0/);

  const revoked = await session(
    "stm_admin_access=stale; stm_admin_refresh=revoked",
  );
  assert.equal(revoked.status, 401);
  for (const cookie of revoked.headers.getSetCookie())
    assert.match(cookie, /Max-Age=0/);
});

test("session cookies are marked secure behind https", async () => {
  const { store, call } = fixture();
  store.login = async () => ({ accessToken: "a", refreshToken: "r" });
  const login = await call("/admin/login", {
    method: "POST",
    headers: {
      Origin: "https://booth.example",
      "X-Forwarded-Host": "booth.example",
      "X-Forwarded-Proto": "https",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email: "op@booth.test", password: "secret" }),
  });
  assert.equal(login.status, 200);
  for (const cookie of login.headers.getSetCookie())
    assert.match(cookie, /; Secure/);
});

test("admin meme descriptions are limited to a short blurb", async () => {
  const { store, write } = fixture();
  store.verifyAdmin = async () => undefined;
  const patches: unknown[] = [];
  store.updateMeme = async (id, patch) => {
    patches.push(patch);
  };
  const patch = (body: unknown) =>
    write("/admin/memes/some-meme", body, {
      method: "PATCH",
      headers: { Cookie: "stm_admin_access=ok" },
    });
  assert.equal((await patch({ description: "x".repeat(141) })).status, 400);
  assert.equal((await patch({ category: "Reaction" })).status, 400);
  assert.equal(
    (await patch({ title: "Doge", description: "  Such wow.  " })).status,
    200,
  );
  assert.deepEqual(patches, [{ title: "Doge", description: "Such wow." }]);
});

test("uploads over the 4 MB serverless body limit are rejected early", async () => {
  const { store, call } = fixture();
  store.verifyAdmin = async () => undefined;
  const response = await call("/admin/memes?title=Big", {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: "stm_admin_access=ok",
      "Content-Type": "image/jpeg",
    },
    body: new Uint8Array(4 * 1024 * 1024 + 1),
  });
  assert.equal(response.status, 413);
  const wrongType = await call("/admin/memes?title=Doc", {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: "stm_admin_access=ok",
      "Content-Type": "application/pdf",
    },
    body: new Uint8Array(10),
  });
  assert.equal(wrongType.status, 415);
});

test("photo handoffs serve the finished JPEG to a participant until revoked", async () => {
  const { call, store } = fixture();
  process.env.EVENT_SHARE_ORIGIN = "http://10.42.0.1:3000";
  process.env.EVENT_WIFI_SSID = "SpinBooth";
  process.env.EVENT_WIFI_PASSWORD = "memes123";
  try {
    const config = await (await call("/config")).json();
    assert.deepEqual(config.handoff, {
      origin: "http://10.42.0.1:3000",
      wifi: { ssid: "SpinBooth", password: "memes123" },
    });
  } finally {
    delete process.env.EVENT_SHARE_ORIGIN;
    delete process.env.EVENT_WIFI_SSID;
    delete process.env.EVENT_WIFI_PASSWORD;
  }
  const photo = await sharp({
    create: { width: 10, height: 10, channels: 3, background: "red" },
  })
    .jpeg()
    .toBuffer();
  const send = (body: BodyInit, type = "image/jpeg") =>
    call("/handoffs", {
      method: "POST",
      headers: { Origin: origin, "Content-Type": type },
      body,
    });
  assert.equal(
    (
      await send(
        new Uint8Array(await sharp(photo).png().toBuffer()),
        "image/png",
      )
    ).status,
    415,
  );
  const created = await send(new Uint8Array(photo));
  assert.equal(created.status, 201);
  const { token } = await created.json();
  const image = await call(`/handoffs/${token}/image`);
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), photo);
  const download = await call(`/handoffs/${token}/image?download=1`);
  assert.match(download.headers.get("Content-Disposition") ?? "", /attachment/);
  const revoked = await call(`/handoffs/${token}`, {
    method: "DELETE",
    headers: { Origin: origin },
  });
  assert.equal(revoked.status, 200);
  assert.equal((await call(`/handoffs/${token}/image`)).status, 404);
  assert.equal((await call(`/handoffs/${"a".repeat(64)}/image`)).status, 404);

  store.db = {} as Store["db"];
  assert.equal((await send(new Uint8Array(photo))).status, 404);
  assert.equal((await (await call("/config")).json()).handoff, undefined);
});
