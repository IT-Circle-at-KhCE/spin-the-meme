import { createServer } from "node:http";
import express from "express";
import next from "next";
import nextEnv from "@next/env";
import { z } from "zod";
import { Store } from "./store.ts";
import { createApi } from "./api.ts";
import { createPairingService } from "./pairing.ts";

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.PORT || "3000");
const publicOrigin = new URL(
  process.env.APP_ORIGIN || `http://localhost:${port}`,
).origin;
if (
  process.env.NODE_ENV === "production" &&
  !publicOrigin.startsWith("https://")
)
  throw new Error("Production requires an HTTPS APP_ORIGIN.");
if (process.env.ICE_SERVERS)
  z.array(
    z.object({
      urls: z.union([z.string(), z.array(z.string())]),
      username: z.string().optional(),
      credential: z.string().optional(),
    }),
  ).parse(JSON.parse(process.env.ICE_SERVERS));
const allowed = (origin: string | undefined) => origin === publicOrigin;
const app = express();
app.disable("x-powered-by");
const hops = z.coerce
  .number()
  .int()
  .min(0)
  .max(5)
  .parse(process.env.TRUST_PROXY_HOPS || "0");
if (hops) app.set("trust proxy", hops);
app.use((req, res, next) => {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=()");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});
const server = createServer(app);
const pairing = createPairingService(server, allowed);
const store = new Store();
app.use(
  "/api",
  createApi(store, () => pairing.create(), allowed),
);
const web = next({
  dev: process.env.NODE_ENV !== "production",
  hostname: "0.0.0.0",
  port,
  httpServer: server,
});
await web.prepare();
const handle = web.getRequestHandler();
app.use((req, res) => handle(req, res));
const upgrade = web.getUpgradeHandler();
server.on("upgrade", (req, socket, head) => {
  if (req.url?.split("?")[0] !== "/ws/camera") void upgrade(req, socket, head);
});
server.listen(port, "0.0.0.0", () =>
  console.log(
    `Booth ready at ${publicOrigin}. Publishing ${store.db ? "enabled" : "disabled until Supabase is configured"}.`,
  ),
);
function shutdown() {
  pairing.close();
  server.close(() => {
    void web.close().then(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
