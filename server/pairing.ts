import { randomBytes, randomUUID } from "node:crypto";
import {
  hashToken,
  HttpError,
  localMemory,
  sameSecret,
  type PairingRow,
  type Store,
} from "./store.ts";

export const SDP_LIMIT = 65536;
const PAIRING_TTL = 5 * 60 * 1000;
const LOCAL_PAIRING_LIMIT = 100;

type Role = "host" | "phone";

const notFound = () =>
  new HttpError(
    404,
    "Pairing expired or is already in use. Create a new pairing code on the laptop.",
  );

function roleFor(row: PairingRow, token: string): Role {
  const hash = hashToken(token);
  if (sameSecret(row.host_token_hash, hash)) return "host";
  if (sameSecret(row.phone_token_hash, hash)) return "phone";
  throw notFound();
}

function assertLive(row: PairingRow) {
  if (Date.parse(row.expires_at) < Date.now())
    throw new HttpError(
      410,
      "This pairing code expired. Create a new pairing code on the laptop.",
    );
}

export class Pairings {
  private store: Store;
  private local = localMemory().pairings;

  constructor(store: Store) {
    this.store = store;
  }

  async create() {
    const hostToken = randomBytes(32).toString("hex");
    const phoneToken = randomBytes(32).toString("hex");
    const row: PairingRow = {
      id: randomUUID(),
      host_token_hash: hashToken(hostToken),
      phone_token_hash: hashToken(phoneToken),
      offer: null,
      answer: null,
      expires_at: new Date(Date.now() + PAIRING_TTL).toISOString(),
    };
    const db = this.store.db;
    if (db) {
      await db
        .from("camera_pairings")
        .delete()
        .lt("expires_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
      const { error } = await db.from("camera_pairings").insert(row);
      if (error) {
        console.error("Pairing creation failed:", error.message);
        throw new HttpError(
          503,
          "The camera service is unavailable. Try again.",
        );
      }
    } else {
      for (const [id, old] of this.local)
        if (Date.parse(old.expires_at) < Date.now()) this.local.delete(id);
      if (this.local.size >= LOCAL_PAIRING_LIMIT)
        throw new HttpError(
          429,
          "The booth is busy. Please try again shortly.",
        );
      this.local.set(row.id, row);
    }
    return { id: row.id, hostToken, phoneToken, expiresAt: row.expires_at };
  }

  private async row(id: string) {
    const db = this.store.db;
    if (!db) return this.local.get(id) ?? null;
    const { data, error } = await db
      .from("camera_pairings")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.error("Pairing lookup failed:", error.message);
      throw new HttpError(503, "The camera service is unavailable. Try again.");
    }
    return data as PairingRow | null;
  }

  async remote(id: string, token: string) {
    const row = await this.row(id);
    if (!row) throw notFound();
    const role = roleFor(row, token);
    assertLive(row);
    return { sdp: role === "host" ? row.offer : row.answer };
  }

  async signal(id: string, token: string, sdp: string) {
    const row = await this.row(id);
    if (!row) throw notFound();
    const role = roleFor(row, token);
    assertLive(row);
    const field = role === "phone" ? "offer" : "answer";
    if (row[field] === sdp) return;
    if (role === "host" && !row.offer)
      throw new HttpError(409, "The phone has not connected yet.");
    const db = this.store.db;
    if (!db) {
      if (row[field]) throw notFound();
      row[field] = sdp;
      return;
    }
    let update = db
      .from("camera_pairings")
      .update({ [field]: sdp })
      .eq("id", id)
      .is(field, null)
      .gt("expires_at", new Date().toISOString());
    if (role === "host") update = update.not("offer", "is", null);
    const { data, error } = await update.select("id");
    if (error) {
      console.error("Pairing signal failed:", error.message);
      throw new HttpError(503, "The camera service is unavailable. Try again.");
    }
    if (!data?.length) throw notFound();
  }
}
