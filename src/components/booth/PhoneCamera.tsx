"use client";

import { useEffect, useRef, useState } from "react";
import { RemoteCamera } from "@/camera/remote-camera";
import type { CameraStatus } from "@/camera/protocol";
import { api, type AppConfig } from "@/lib/api";
import styles from "./Booth.module.css";

export function PhoneCamera() {
  const [status, setStatus] = useState<CameraStatus>("disconnected");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [facing, setFacing] = useState("environment");
  const video = useRef<HTMLVideoElement>(null);
  const camera = useRef<RemoteCamera | null>(null);
  const credentials = useRef<{ room: string; token: string } | null>(null);
  const generation = useRef(0);
  const wakeLock = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    credentials.current = {
      room: params.get("room") || "",
      token: params.get("token") || "",
    };
    const stop = () => {
      generation.current++;
      camera.current?.close();
      void wakeLock.current?.release();
    };
    window.addEventListener("pagehide", stop);
    return () => {
      stop();
      window.removeEventListener("pagehide", stop);
    };
  }, []);

  async function connect() {
    if (busy) return;
    const current = ++generation.current;
    camera.current?.close();
    setBusy(true);
    setError("");
    let media: MediaStream | undefined;
    try {
      const identity = credentials.current;
      if (!identity?.room || !identity.token)
        throw new Error(
          "Scan the pairing code on the laptop to connect this phone.",
        );
      if (!window.isSecureContext || !navigator.mediaDevices)
        throw new Error(
          "Camera access needs an HTTPS address. Open the secure booth link and scan a new pairing code.",
        );
      media = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      const config = await api<AppConfig>("/api/config");
      if (current !== generation.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      if (!video.current) throw new Error("The camera preview could not open.");
      video.current.srcObject = media;
      await video.current.play();
      if (current !== generation.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      camera.current = new RemoteCamera({
        role: "phone",
        room: identity.room,
        token: identity.token,
        iceServers: config.iceServers,
        stream: media,
        video: video.current,
        onStatus: setStatus,
        onError: (message) => {
          setError(message);
          void wakeLock.current?.release();
        },
      });
      media.getVideoTracks()[0].onended = () => {
        camera.current?.close();
        setError("Camera access stopped. Tap Connect camera to retry.");
      };
      if ("wakeLock" in navigator) {
        const lock = await navigator.wakeLock
          .request("screen")
          .catch(() => null);
        if (current !== generation.current) await lock?.release();
        else wakeLock.current = lock;
      }
    } catch (caught) {
      media?.getTracks().forEach((track) => track.stop());
      const issue = caught as Error;
      setError(
        issue.name === "NotAllowedError"
          ? "Camera permission was denied. Allow camera access in this browser, then try again."
          : issue.message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${styles.shell} ${styles.phone}`}>
      <p className={styles.eyebrow}>Spin the Meme / Camera</p>
      <h1 className={styles.title}>You’re the camera.</h1>
      <p className={styles.subtitle}>
        Keep this page open. The laptop handles the countdown and takes the
        photo.
      </p>
      <span
        className={`${styles.status} ${status === "ready" ? styles.ready : ""}`}
        role="status"
      >
        {status === "ready"
          ? "Connected to the booth"
          : status === "waiting"
            ? "Waiting for the laptop"
            : status === "connecting"
              ? "Connecting…"
              : "Camera is off"}
      </span>
      <div className={styles.media}>
        <video
          ref={video}
          autoPlay
          playsInline
          muted
          aria-label="Phone camera preview"
        />
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {status === "disconnected" && (
        <>
          <label className={styles.label}>
            Camera
            <select
              className={styles.select}
              value={facing}
              onChange={(event) => setFacing(event.target.value)}
              disabled={busy}
            >
              <option value="environment">Back camera</option>
              <option value="user">Front camera</option>
            </select>
          </label>
          <button className={styles.primary} onClick={connect} disabled={busy}>
            {busy ? "Opening camera…" : "Connect camera"}
          </button>
        </>
      )}
      {status !== "disconnected" && (
        <button
          className={styles.secondary}
          onClick={() => {
            generation.current++;
            camera.current?.close();
            void wakeLock.current?.release();
          }}
        >
          Disconnect camera
        </button>
      )}
      <p className={styles.note}>
        Mount your phone horizontally for a wider shot. No microphone is used.
        Disconnecting stops the camera.
      </p>
    </div>
  );
}
