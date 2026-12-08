import nextEnv from "@next/env";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Store, normalizeImage } from "../server/store.ts";

nextEnv.loadEnvConfig(process.cwd());
const store = new Store();
const db = store.requireDb();
const local = new Store();
local.db = null;
let count = 0;
for (const meme of await local.memes()) {
  const hash = createHash("sha256")
    .update(`spin-the-meme:${meme.id}`)
    .digest("hex");
  const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const { data: existing, error: lookupError } = await db
    .from("memes")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (existing) continue;
  const image = await normalizeImage(
    await readFile(path.join("public/memes", meme.image_path)),
  );
  const imagePath = `${id}/original.jpg`;
  const { error: uploadError } = await db.storage
    .from("meme-templates")
    .upload(imagePath, image.data, { contentType: "image/jpeg", upsert: true });
  if (uploadError) throw uploadError;
  const { error } = await db
    .from("memes")
    .insert({
      ...meme,
      id,
      image_path: imagePath,
      width: image.width,
      height: image.height,
    });
  if (error) throw error;
  count++;
}
console.log(`Imported ${count} templates. Existing templates were preserved.`);
