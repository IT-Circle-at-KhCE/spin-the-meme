"use client";

import Image from "next/image";
import { useEffect, useState, useSyncExternalStore } from "react";
import { api, type AppConfig } from "@/lib/api";
import { PHOTO_HEIGHT, PHOTO_WIDTH } from "@/lib/composition";
import styles from "./Booth.module.css";

const TOKEN = /^[0-9a-f]{64}$/;

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

const readToken = () => {
  const value = location.hash.slice(1);
  return TOKEN.test(value) ? value : "";
};

export function PhotoPickup() {
  const token = useSyncExternalStore(subscribeToHash, readToken, () => null);
  const [failedToken, setFailedToken] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<AppConfig>("/api/config", { signal: controller.signal })
      .then((config) => setMessage(config.handoff?.message ?? ""))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  if (token === null) return null;
  const image = `/api/handoffs/${token}/image`;
  const available = token && failedToken !== token;
  return (
    <div className={`${styles.shell} ${styles.phone}`}>
      <p className={styles.eyebrow}>Spin the Meme / Your photo</p>
      <h1 className={styles.title}>Here’s your meme.</h1>
      {available ? (
        <>
          <Image
            unoptimized
            width={PHOTO_WIDTH}
            height={PHOTO_HEIGHT}
            className={styles.polaroid}
            src={image}
            alt="Your Spin the Meme photo"
            onError={() => setFailedToken(token)}
          />
          <div className={styles.actions}>
            <a className={styles.primary} href={`${image}?download=1`} download>
              Save photo
            </a>
          </div>
          <p className={styles.note}>
            On iPhone you can also press and hold the photo and choose “Save to
            Photos”. Then switch back to mobile data to post it.
          </p>
          {message && <p className={styles.success}>{message}</p>}
        </>
      ) : (
        <p className={styles.error} role="alert">
          This photo link has expired or is incomplete. Ask at the booth to send
          it again.
        </p>
      )}
    </div>
  );
}
