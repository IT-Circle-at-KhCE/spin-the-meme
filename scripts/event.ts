import { existsSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as createSecureServer } from "node:https";
import { hostname, networkInterfaces } from "node:os";
import path from "node:path";
import nextEnv from "@next/env";
import { createClient } from "@supabase/supabase-js";
import next from "next";
import QRCode from "qrcode";
import { eventCertificates } from "../server/event-certs.ts";
import { EventSync } from "../server/event-sync.ts";
import { defaultEventDir } from "../server/store.ts";

nextEnv.loadEnvConfig(process.cwd());
Object.assign(process.env, { NODE_ENV: "production" });

const PRIVATE_IPV4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const httpPort = Number(process.env.EVENT_HTTP_PORT || 3000);
const httpsPort = Number(process.env.EVENT_HTTPS_PORT || 3443);
const eventDir = defaultEventDir();

if (!existsSync(path.resolve(".next/BUILD_ID"))) {
  console.error(
    "No production build found. Run `npm run build` once while you still have internet, then `npm run event`.",
  );
  process.exit(1);
}

const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter(
    (item) =>
      item?.family === "IPv4" &&
      !item.internal &&
      PRIVATE_IPV4.test(item.address),
  )
  .map((item) => item!.address);
const host = process.env.EVENT_HOST || lanAddresses[0] || "localhost";
const certificates = await eventCertificates(
  path.join(eventDir, "certs"),
  ["localhost", `${hostname()}.local`],
  [
    ...new Set([
      "127.0.0.1",
      ...lanAddresses,
      ...(PRIVATE_IPV4.test(host) ? [host] : []),
    ]),
  ],
);

Object.assign(process.env, {
  EVENT_MODE: "1",
  EVENT_CAMERA_ORIGIN: `https://${host}:${httpsPort}`,
  EVENT_SHARE_ORIGIN: `http://${host}:${httpPort}`,
});

const app = next({
  dev: false,
  dir: process.cwd(),
  hostname: "0.0.0.0",
  port: httpPort,
});
await app.prepare();
const handle = app.getRequestHandler();

function serveAuthority(request: IncomingMessage, response: ServerResponse) {
  if (request.url?.split("?")[0] !== "/event/booth-ca.crt") return false;
  response.writeHead(200, {
    "Content-Type": "application/x-x509-ca-cert",
    "Content-Disposition": 'attachment; filename="spin-the-meme-booth.crt"',
    "Cache-Control": "no-store",
  });
  response.end(certificates.ca);
  return true;
}

const plain = createServer((request, response) => {
  if (!serveAuthority(request, response)) void handle(request, response);
});
const secure = createSecureServer(
  { key: certificates.key, cert: certificates.cert },
  (request, response) => {
    request.headers["x-forwarded-proto"] = "https";
    void handle(request, response);
  },
);
await Promise.all([
  new Promise<void>((resolve) => plain.listen(httpPort, "0.0.0.0", resolve)),
  new Promise<void>((resolve) => secure.listen(httpsPort, "0.0.0.0", resolve)),
]);

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const sync =
  url && key
    ? new EventSync(
        createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: {
            fetch: (input, init) =>
              fetch(input, {
                ...init,
                signal: init?.signal
                  ? AbortSignal.any([init.signal, AbortSignal.timeout(20000)])
                  : AbortSignal.timeout(20000),
              }),
          },
        }),
      )
    : null;
sync?.start();

const authorityUrl = `http://${host}:${httpPort}/event/booth-ca.crt`;
console.log(`
Spin the Meme is running in offline event mode.

  Laptop booth:   http://localhost:${httpPort}/booth
  Booth phone:    pair from the booth page; the QR opens https://${host}:${httpsPort}
  Participants:   photos download over this network from http://${host}:${httpPort}
  Network:        ${lanAddresses.length ? lanAddresses.join(", ") : "none found. Start the laptop hotspot or join the booth router, then restart."}
  Meme Wall sync: ${sync ? "uploads queued opt-in photos whenever internet is available" : "off (Supabase is not configured)"}

First time only, on the booth phone: open ${authorityUrl}
and install it as a trusted certificate (see README, "Offline event mode").
`);
console.log(
  await QRCode.toString(authorityUrl, { type: "terminal", small: true }),
);

function shutdown() {
  sync?.stop();
  plain.close();
  secure.close();
  void app.close().then(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
