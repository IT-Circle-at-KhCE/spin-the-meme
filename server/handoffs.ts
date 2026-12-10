import { randomBytes } from "node:crypto";
import { HttpError, localMemory } from "./store.ts";

export const HANDOFF_TTL = 30 * 60 * 1000;
const HANDOFF_LIMIT = 40;

const expired = () =>
  new HttpError(
    404,
    "This photo link has expired. Ask at the booth to send it again.",
  );

function prune(handoffs: ReturnType<typeof localMemory>["handoffs"]) {
  const now = Date.now();
  for (const [token, handoff] of handoffs)
    if (handoff.expires < now) handoffs.delete(token);
  while (handoffs.size >= HANDOFF_LIMIT)
    handoffs.delete(handoffs.keys().next().value!);
}

export function isJpeg(bytes: Buffer) {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

export function createHandoff(bytes: Buffer) {
  const handoffs = localMemory().handoffs;
  prune(handoffs);
  const token = randomBytes(32).toString("hex");
  const expires = Date.now() + HANDOFF_TTL;
  handoffs.set(token, { bytes, expires });
  return { token, expiresAt: new Date(expires).toISOString() };
}

export function readHandoff(token: string) {
  const handoffs = localMemory().handoffs;
  const handoff = handoffs.get(token);
  if (!handoff) throw expired();
  if (handoff.expires < Date.now()) {
    handoffs.delete(token);
    throw expired();
  }
  return handoff.bytes;
}

export function deleteHandoff(token: string) {
  localMemory().handoffs.delete(token);
}
