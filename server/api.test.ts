import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { once } from "node:events";
import express from "express";
import sharp from "sharp";
import { WebSocket } from "ws";
import { Store, HttpError, normalizeImage, isPublic } from "./store.ts";
import { createApi } from "./api.ts";
import { createPairingService } from "./pairing.ts";

async function fixture() {
  const app = express();
  const server = createServer(app);
  const origin = "http://booth.test";
  const pairing = createPairingService(server, (value) => value === origin);
  const store = new Store();
  store.db = null;
  app.use(
    "/api",
    createApi(
      store,
      () => pairing.create(),
      (value) => value === origin,
    ),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No address");
  return {
    store,
    pairing,
    origin,
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      pairing.close();
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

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
  const { store, url, origin, close } = await fixture();
  try {
    const blocked = await fetch(`${url}/api/sessions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://unrelated.test",
      },
      body: "{}",
    });
    assert.equal(blocked.status, 403);
    const response = await fetch(`${url}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: "{}",
    });
    assert.equal(response.status, 201);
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
    assert.equal((await fetch(`${url}/api/admin/memes`)).status, 401);
    assert.deepEqual(
      (await (await fetch(`${url}/api/gallery`)).json()).items,
      [],
    );
  } finally {
    await close();
  }
});

async function connect(url: string, origin: string) {
  const socket = new WebSocket(url.replace("http:", "ws:") + "/ws/camera", {
    origin,
  });
  await once(socket, "open");
  return socket;
}

function message(
  socket: WebSocket,
): Promise<{ data: Buffer; binary: boolean }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Message timed out")),
      3000,
    );
    socket.once("message", (data, binary) => {
      clearTimeout(timer);
      resolve({ data: data as Buffer, binary });
    });
  });
}

test("pairing authenticates roles and relays a requested binary still", async () => {
  const { pairing, origin, url, close } = await fixture();
  try {
    const room = pairing.create();
    const host = await connect(url, origin);
    let next = message(host);
    host.send(
      JSON.stringify({
        type: "join",
        room: room.id,
        role: "host",
        token: room.hostToken,
      }),
    );
    assert.equal(JSON.parse((await next).data.toString()).type, "joined");
    const bad = await connect(url, origin);
    next = message(bad);
    bad.send(
      JSON.stringify({
        type: "join",
        room: room.id,
        role: "phone",
        token: room.hostToken,
      }),
    );
    assert.equal(JSON.parse((await next).data.toString()).type, "error");
    const phone = await connect(url, origin);
    const phoneMessages: string[] = [];
    phone.on("message", (data) =>
      phoneMessages.push(JSON.parse(data.toString()).type),
    );
    const paired = message(host);
    phone.send(
      JSON.stringify({
        type: "join",
        room: room.id,
        role: "phone",
        token: room.phoneToken,
      }),
    );
    assert.equal(JSON.parse((await paired).data.toString()).type, "paired");
    await new Promise<void>((resolve) => {
      const check = () =>
        phoneMessages.includes("paired") ? resolve() : setTimeout(check, 5);
      check();
    });
    const captureId = crypto.randomUUID();
    next = message(phone);
    host.send(JSON.stringify({ type: "capture", id: captureId }));
    assert.equal(JSON.parse((await next).data.toString()).type, "capture");
    const image = await sharp({
      create: { width: 10, height: 10, channels: 3, background: "blue" },
    })
      .jpeg()
      .toBuffer();
    next = message(host);
    phone.send(Buffer.concat([Buffer.from(captureId), image]));
    const frame = await next;
    assert.equal(frame.binary, true);
    assert.deepEqual(frame.data.subarray(36), image);
    host.close();
    phone.close();
    bad.close();
  } finally {
    await close();
  }
});

test("admin sessions persist in http-only cookies and refresh transparently", async () => {
  const { store, url, origin, close } = await fixture();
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
  const cookieHeader = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  try {
    assert.equal((await fetch(`${url}/api/admin/session`)).status, 401);

    const login = await fetch(`${url}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email: "op@booth.test", password: "secret" }),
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
    }
    const cookies = cookieHeader(login);

    const current = await fetch(`${url}/api/admin/session`, {
      headers: { Cookie: cookies },
    });
    assert.equal(current.status, 200);
    assert.equal(current.headers.getSetCookie().length, 0);

    validAccess = "access-2";
    const refreshed = await Promise.all(
      [0, 1, 2].map(() =>
        fetch(`${url}/api/admin/session`, { headers: { Cookie: cookies } }),
      ),
    );
    for (const response of refreshed) {
      assert.equal(response.status, 200);
      assert.equal(
        cookieHeader(response),
        "stm_admin_access=access-2; stm_admin_refresh=refresh-2",
      );
    }
    assert.equal(refreshCalls, 1);

    const logout = await fetch(`${url}/api/admin/logout`, {
      method: "POST",
      headers: { Origin: origin, Cookie: cookieHeader(refreshed[0]) },
    });
    assert.equal(logout.status, 200);
    for (const cookie of logout.headers.getSetCookie())
      assert.match(cookie, /Expires=Thu, 01 Jan 1970/);

    const revoked = await fetch(`${url}/api/admin/session`, {
      headers: {
        Cookie: "stm_admin_access=stale; stm_admin_refresh=revoked",
      },
    });
    assert.equal(revoked.status, 401);
    for (const cookie of revoked.headers.getSetCookie())
      assert.match(cookie, /Expires=Thu, 01 Jan 1970/);
  } finally {
    await close();
  }
});

test("admin meme descriptions are limited to a short blurb", async () => {
  const { store, url, origin, close } = await fixture();
  store.verifyAdmin = async () => undefined;
  const patches: unknown[] = [];
  store.updateMeme = async (id, patch) => {
    patches.push(patch);
  };
  const patch = (body: unknown) =>
    fetch(`${url}/api/admin/memes/some-meme`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Cookie: "stm_admin_access=ok",
      },
      body: JSON.stringify(body),
    });
  try {
    assert.equal((await patch({ description: "x".repeat(141) })).status, 400);
    assert.equal((await patch({ category: "Reaction" })).status, 400);
    assert.equal(
      (await patch({ title: "Doge", description: "  Such wow.  " })).status,
      200,
    );
    assert.deepEqual(patches, [{ title: "Doge", description: "Such wow." }]);
  } finally {
    await close();
  }
});
