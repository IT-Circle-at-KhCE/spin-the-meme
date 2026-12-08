import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import { cameraMessage } from "../src/camera/protocol.ts";

type Role = "host" | "phone";
type Room = {
  id: string;
  hostToken: string;
  phoneToken: string;
  expires: number;
  joined: boolean;
  host?: WebSocket;
  phone?: WebSocket;
  capture?: { id: string; expires: number };
};
const joinSchema = z.object({
  type: z.literal("join"),
  role: z.enum(["host", "phone"]),
  room: z.uuid(),
  token: z.string().length(64),
});

export function sameSecret(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function createPairingService(
  server: Server,
  originAllowed: (origin: string | undefined) => boolean,
) {
  const rooms = new Map<string, Room>();
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024 * 1024 + 36,
    perMessageDeflate: false,
  });
  const alive = new Set<WebSocket>();
  const send = (socket: WebSocket | undefined, message: unknown) => {
    if (socket?.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify(message));
  };
  const interval = setInterval(() => {
    const now = Date.now();
    for (const [id, room] of rooms)
      if (room.expires < now) {
        room.host?.close(1000, "Pairing expired");
        room.phone?.close(1000, "Pairing expired");
        rooms.delete(id);
      }
    for (const socket of wss.clients) {
      if (!alive.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, 30000);
  interval.unref();
  wss.on("close", () => clearInterval(interval));
  server.on("upgrade", (request, socket, head) => {
    if (request.url?.split("?")[0] !== "/ws/camera") return;
    if (!originAllowed(request.headers.origin) || wss.clients.size >= 200) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) =>
      wss.emit("connection", ws),
    );
  });
  wss.on("connection", (socket) => {
    alive.add(socket);
    socket.on("pong", () => alive.add(socket));
    socket.on("error", () => socket.terminate());
    let room: Room | undefined;
    let role: Role | undefined;
    let messages = 0;
    let windowStart = Date.now();
    const timeout = setTimeout(() => {
      if (!room) socket.close(1008);
    }, 5000);
    socket.on("message", (raw, binary) => {
      try {
        if (Date.now() - windowStart > 10000) {
          messages = 0;
          windowStart = Date.now();
        }
        if (++messages > 150) throw new Error("Rate limited");
        if (!room || !role) {
          if (binary) throw new Error("Join first");
          const join = joinSchema.parse(JSON.parse(raw.toString()));
          const candidate = rooms.get(join.room);
          if (
            !candidate ||
            candidate.expires < Date.now() ||
            !sameSecret(
              candidate[join.role === "host" ? "hostToken" : "phoneToken"],
              join.token,
            ) ||
            candidate[join.role]
          )
            throw new Error("Invalid pairing");
          room = candidate;
          role = join.role;
          room[role] = socket;
          clearTimeout(timeout);
          send(socket, { type: "joined" });
          if (room.host && room.phone) {
            if (!room.joined) room.expires = Date.now() + 8 * 60 * 60 * 1000;
            room.joined = true;
            send(room.host, { type: "paired" });
            send(room.phone, { type: "paired" });
          }
          return;
        }
        if (room.expires < Date.now()) throw new Error("Expired");
        const other = room[role === "host" ? "phone" : "host"];
        if (!other || other.readyState !== WebSocket.OPEN) return;
        if (other.bufferedAmount > 5 * 1024 * 1024)
          throw new Error("Slow peer");
        if (binary) {
          const bytes = Buffer.isBuffer(raw)
            ? raw
            : Buffer.from(raw as ArrayBuffer);
          const id = bytes.subarray(0, 36).toString();
          if (
            role !== "phone" ||
            !room.capture ||
            room.capture.id !== id ||
            room.capture.expires < Date.now() ||
            bytes.length < 40 ||
            bytes[36] !== 0xff ||
            bytes[37] !== 0xd8
          )
            throw new Error("Unexpected photo");
          room.capture = undefined;
          other.send(bytes, { binary: true });
          return;
        }
        if (raw.toString().length > 40000) throw new Error("Message too large");
        const message = cameraMessage.parse(JSON.parse(raw.toString()));
        if (
          (message.type === "offer" || message.type === "capture-error") &&
          role !== "phone"
        )
          throw new Error("Invalid role");
        if (
          (message.type === "answer" || message.type === "capture") &&
          role !== "host"
        )
          throw new Error("Invalid role");
        if (message.type === "capture") {
          if (room.capture && room.capture.expires > Date.now()) return;
          room.capture = { id: message.id, expires: Date.now() + 14000 };
        }
        if (message.type === "capture-error") room.capture = undefined;
        send(other, message);
      } catch {
        send(socket, { type: "error" });
        socket.close(1008, "Invalid camera request");
      }
    });
    socket.on("close", () => {
      clearTimeout(timeout);
      alive.delete(socket);
      if (!room || !role || room[role] !== socket) return;
      room[role] = undefined;
      room.capture = undefined;
      send(room[role === "host" ? "phone" : "host"], { type: "peer-left" });
      if (!room.host && !room.phone) rooms.delete(room.id);
    });
  });
  return {
    create() {
      if (rooms.size >= 100)
        throw new Error("The booth is busy. Please try again shortly.");
      const room: Room = {
        id: randomUUID(),
        hostToken: randomBytes(32).toString("hex"),
        phoneToken: randomBytes(32).toString("hex"),
        expires: Date.now() + 5 * 60 * 1000,
        joined: false,
      };
      rooms.set(room.id, room);
      return {
        id: room.id,
        hostToken: room.hostToken,
        phoneToken: room.phoneToken,
        expiresAt: new Date(room.expires).toISOString(),
      };
    },
    close() {
      for (const socket of wss.clients) socket.terminate();
      wss.close();
      clearInterval(interval);
      rooms.clear();
    },
  };
}
