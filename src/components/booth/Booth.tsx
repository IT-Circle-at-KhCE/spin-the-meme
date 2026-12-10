"use client";

import Image from "next/image";
import { useEffect, useReducer, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  api,
  jsonBody,
  type AppConfig,
  type BoothSession,
  type Handoff,
} from "@/lib/api";
import { wifiQrPayload } from "@/lib/wifi";
import { boothReducer, initialBoothState } from "@/lib/booth-state";
import {
  PHOTO_HEIGHT,
  PHOTO_WIDTH,
  captureVideo,
  composePhoto,
} from "@/lib/composition";
import { hand, type } from "@/app/fonts";
import { RemoteCamera } from "@/camera/remote-camera";
import type {
  CameraConnection,
  CameraStatus,
  Pairing,
} from "@/camera/protocol";
import { MemeStage } from "@/components/MemeStage";
import type { Meme } from "@/lib/meme";
import styles from "./Booth.module.css";

export function Booth() {
  const [state, dispatch] = useReducer(boothReducer, initialBoothState);
  const [session, setSession] = useState<BoothSession | null>(null);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [status, setStatus] = useState<CameraStatus>("disconnected");
  const [connectionError, setConnectionError] = useState("");
  const [pairUrl, setPairUrl] = useState("");
  const [qr, setQr] = useState("");
  const [resultUrl, setResultUrl] = useState("");
  const [consent, setConsent] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [published, setPublished] = useState(false);
  const [submissionAttempted, setSubmissionAttempted] = useState(false);
  const [wallQr, setWallQr] = useState("");
  const [handoff, setHandoff] = useState<{
    link: string;
    linkQr: string;
    wifiQr: string;
  } | null>(null);
  const [handoffError, setHandoffError] = useState("");
  const [sending, setSending] = useState(false);
  const handoffToken = useRef("");
  const video = useRef<HTMLVideoElement>(null);
  const camera = useRef<CameraConnection | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const rawPhoto = useRef<Blob | null>(null);
  const result = useRef<Blob | null>(null);
  const url = useRef("");
  const epoch = useRef(0);
  const cameraEpoch = useRef(0);
  const submitting = useRef(false);

  useEffect(() => {
    const invalidatePending = () => {
      epoch.current++;
      cameraEpoch.current++;
    };
    invalidatePending();
    const controller = new AbortController();
    const selectedId = new URLSearchParams(location.search).get("meme");
    const generation = epoch.current;
    if (selectedId) dispatch({ type: "SELECT" });
    void Promise.all([
      api<AppConfig>("/api/config", { signal: controller.signal }),
      selectedId
        ? api<BoothSession>("/api/sessions", {
            ...jsonBody({ memeId: selectedId }),
            signal: controller.signal,
          })
        : Promise.resolve(null),
    ])
      .then(([settings, created]) => {
        if (controller.signal.aborted || generation !== epoch.current) return;
        setConfig(settings);
        void QRCode.toDataURL(
          `${settings.wallOrigin ?? location.origin}/gallery`,
          { width: 256, margin: 1 },
        ).then((value) => {
          if (!controller.signal.aborted) setWallQr(value);
        });
        if (created) {
          setSession(created);
          dispatch({ type: "READY" });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          dispatch({ type: "FAIL", message: error.message });
      });
    return () => {
      controller.abort();
      invalidatePending();
      camera.current?.close();
      stream.current?.getTracks().forEach((track) => track.stop());
      if (url.current) URL.revokeObjectURL(url.current);
      if (handoffToken.current)
        void fetch(`/api/handoffs/${handoffToken.current}`, {
          method: "DELETE",
        }).catch(() => undefined);
      rawPhoto.current = null;
      result.current = null;
    };
  }, []);

  useEffect(() => {
    if (video.current && video.current.srcObject !== stream.current)
      video.current.srcObject = stream.current;
  }, [state.phase, status]);

  useEffect(() => {
    if (state.phase !== "countdown") return;
    if (status !== "ready") {
      dispatch({
        type: "FAIL",
        message: "The camera disconnected. Reconnect it and try again.",
      });
      return;
    }
    const timer = window.setTimeout(() => dispatch({ type: "TICK" }), 1000);
    return () => clearTimeout(timer);
  }, [state.phase, state.countdown, status]);

  useEffect(() => {
    if (state.phase !== "capturing") return;
    let cancelled = false;
    void camera.current
      ?.capture()
      .then((blob) => {
        if (cancelled) return;
        rawPhoto.current = blob;
        dispatch({ type: "CAPTURED" });
      })
      .catch((error) => {
        if (!cancelled) dispatch({ type: "FAIL", message: error.message });
      });
    return () => {
      cancelled = true;
    };
  }, [state.phase]);

  useEffect(() => {
    if (state.phase !== "composing" || !session || !rawPhoto.current) return;
    let cancelled = false;
    void composePhoto(
      session.meme.image.src,
      rawPhoto.current,
      session.meme.title,
      { hand: hand.style.fontFamily, type: type.style.fontFamily },
    )
      .then((blob) => {
        if (cancelled) return;
        if (url.current) URL.revokeObjectURL(url.current);
        result.current = blob;
        url.current = URL.createObjectURL(blob);
        setResultUrl(url.current);
        rawPhoto.current = null;
        dispatch({ type: "COMPOSED" });
      })
      .catch((error) => {
        if (!cancelled) {
          rawPhoto.current = null;
          dispatch({ type: "FAIL", message: error.message });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [state.phase, session]);

  function clearPhoto() {
    epoch.current++;
    rawPhoto.current = null;
    result.current = null;
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = "";
    setResultUrl("");
    setConsent(false);
    setPublished(false);
    setSubmissionAttempted(false);
    revokeHandoff();
  }

  function revokeHandoff() {
    const token = handoffToken.current;
    handoffToken.current = "";
    setHandoff(null);
    setHandoffError("");
    if (token)
      void api(`/api/handoffs/${token}`, { method: "DELETE" }).catch(
        () => undefined,
      );
  }

  async function sendToPhone() {
    const photo = result.current;
    const settings = config?.handoff;
    if (!photo || !settings || sending) return;
    const generation = epoch.current;
    setSending(true);
    setHandoffError("");
    try {
      const created = await api<Handoff>("/api/handoffs", {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: photo,
      });
      if (generation !== epoch.current) {
        void api(`/api/handoffs/${created.token}`, { method: "DELETE" }).catch(
          () => undefined,
        );
        return;
      }
      handoffToken.current = created.token;
      const link = `${settings.origin ?? location.origin}/photo#${created.token}`;
      const [linkQr, wifiQr] = await Promise.all([
        QRCode.toDataURL(link, { width: 256, margin: 1 }),
        settings.wifi
          ? QRCode.toDataURL(wifiQrPayload(settings.wifi), {
              width: 256,
              margin: 1,
            })
          : Promise.resolve(""),
      ]);
      if (generation === epoch.current) setHandoff({ link, linkQr, wifiQr });
    } catch (error) {
      if (generation === epoch.current)
        setHandoffError((error as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function pair() {
    if (!config || connecting) return;
    const generation = ++cameraEpoch.current;
    setConnecting(true);
    camera.current?.close();
    setConnectionError("");
    try {
      const pairing = await api<Pairing>("/api/camera/pairing", jsonBody({}));
      if (generation !== cameraEpoch.current) return;
      const link = `${config.cameraOrigin ?? location.origin}/camera#room=${pairing.id}&token=${pairing.phoneToken}`;
      setPairUrl(link);
      setQr(await QRCode.toDataURL(link, { width: 256, margin: 1 }));
      if (generation !== cameraEpoch.current) return;
      camera.current = new RemoteCamera({
        role: "host",
        room: pairing.id,
        token: pairing.hostToken,
        iceServers: config.iceServers,
        onStatus: (value) => {
          if (generation === cameraEpoch.current) {
            setStatus(value);
            if (value === "ready") {
              setPairUrl("");
              setQr("");
            }
          }
        },
        onError: (message) => {
          if (generation === cameraEpoch.current) setConnectionError(message);
        },
        onStream: (value) => {
          if (generation !== cameraEpoch.current) return;
          stream.current = value;
          if (video.current) video.current.srcObject = value;
        },
      });
    } catch (error) {
      setConnectionError((error as Error).message);
    } finally {
      if (generation === cameraEpoch.current) setConnecting(false);
    }
  }

  async function useLocalCamera() {
    const generation = ++cameraEpoch.current;
    camera.current?.close();
    setConnecting(true);
    setConnectionError("");
    try {
      if (!navigator.mediaDevices)
        throw new Error("Camera access needs HTTPS or localhost.");
      const media = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (generation !== cameraEpoch.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      if (video.current) {
        video.current.srcObject = media;
        await video.current.play();
      }
      camera.current = {
        capture: () =>
          video.current
            ? captureVideo(video.current)
            : Promise.reject(new Error("Camera is not ready.")),
        close: () => {
          media.getTracks().forEach((track) => track.stop());
          setStatus("disconnected");
        },
      };
      media.getVideoTracks()[0].onended = () => {
        setStatus("disconnected");
        setConnectionError("Camera disconnected. Please reconnect.");
      };
      setStatus("ready");
      setQr("");
      setPairUrl("");
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      setStatus("disconnected");
      setConnectionError(
        "Could not open the laptop camera. Allow camera access in your browser and try again.",
      );
    } finally {
      setConnecting(false);
    }
  }

  async function finish() {
    if (!session || !result.current || submitting.current) return;
    if (!consent) {
      dispatch({ type: "COMPLETE" });
      return;
    }
    submitting.current = true;
    setSubmissionAttempted(true);
    const generation = epoch.current;
    dispatch({ type: "SUBMIT" });
    try {
      await api("/api/recreations", {
        method: "POST",
        headers: {
          "Content-Type": "image/jpeg",
          "X-Session-Id": session.id,
          "X-Session-Token": session.token,
          "X-Publish-Consent": "true",
        },
        body: result.current,
      });
      if (generation !== epoch.current) return;
      setPublished(true);
      dispatch({ type: "COMPLETE" });
    } catch (error) {
      if (generation === epoch.current)
        dispatch({
          type: "RETRY_UPLOAD",
          message: `${(error as Error).message} Your submission may have been received. Retry to confirm; your sharing choice is locked for this photo.`,
        });
    } finally {
      submitting.current = false;
    }
  }

  function reset() {
    clearPhoto();
    setSession(null);
    const address = new URL(location.href);
    address.searchParams.delete("meme");
    window.history.replaceState(window.history.state, "", address);
    dispatch({ type: "RESET" });
  }

  async function selectMeme(meme: Meme) {
    clearPhoto();
    dispatch({ type: "SELECT" });
    const generation = epoch.current;
    try {
      const [created, settings] = await Promise.all([
        api<BoothSession>("/api/sessions", jsonBody({ memeId: meme.id })),
        api<AppConfig>("/api/config"),
      ]);
      if (generation !== epoch.current) return;
      setSession(created);
      setConfig(settings);
      dispatch({ type: "READY" });
    } catch (error) {
      if (generation === epoch.current)
        dispatch({ type: "FAIL", message: (error as Error).message });
    }
  }

  const review = ["review", "submitting", "complete"].includes(state.phase);
  const busy = ["countdown", "capturing", "composing", "submitting"].includes(
    state.phase,
  );
  const selecting = state.phase === "selecting";
  const step = selecting || !session ? 0 : review ? 2 : 1;
  return (
    <>
      <ol className={styles.journey} aria-label="Your booth journey">
        {["Spin the wheel", "Strike a pose", "Take it home"].map(
          (label, index) => (
            <li
              key={label}
              className={index === step ? styles.currentStep : ""}
              aria-current={index === step ? "step" : undefined}
            >
              <span>{index < step ? "✓" : `0${index + 1}`}</span>
              {label}
            </li>
          ),
        )}
      </ol>
      {selecting ? (
        <div className={styles.selection}>
          <section className={styles.selectionIntro}>
            <p className={styles.eyebrow}>
              One spin. One ridiculous challenge.
            </p>
            <h1 className={styles.title}>
              Let fate pick.
              <br />
              <span className={styles.accent}>You bring the face.</span>
            </h1>
            <p className={styles.subtitle}>
              Give the wheel a spin to reveal your meme. Then grab your friends,
              match the pose, and make it yours.
            </p>
            <span className={styles.selectionTag}>
              {status === "ready"
                ? "Camera connected · ready for your next turn"
                : "Spin first. Camera and photos come next."}
            </span>
          </section>
          <MemeStage onSelect={selectMeme} />
        </div>
      ) : (
        <>
          <p className={styles.eyebrow}>The recreation station</p>
          <h1 className={styles.title}>
            {state.phase === "complete"
              ? "A meme to remember."
              : review
                ? "You understood the assignment."
                : "Your turn to be the meme."}
          </h1>
          <p className={styles.subtitle}>
            Match the pose. Commit to the face. We’ll stack the original and
            your recreation into one photo for your story.
          </p>
          {state.message && (
            <p className={styles.error} role="alert">
              {state.message}
            </p>
          )}
          {state.phase === "loading" && (
            <p role="status">Getting your challenge ready…</p>
          )}
          {review ? (
            <section className={`${styles.panel} ${styles.reviewPanel}`}>
              <Image
                unoptimized
                width={PHOTO_WIDTH}
                height={PHOTO_HEIGHT}
                className={styles.polaroid}
                src={resultUrl}
                alt={`Your recreation of ${session?.meme.title}`}
              />
              <div className={styles.reviewDetails}>
                <p className={styles.storyTag}>
                  Story-ready · 9:16, perfect for Instagram &amp; WhatsApp
                </p>
                {state.phase !== "complete" && (
                  <>
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={consent}
                        disabled={
                          !config?.publishingEnabled ||
                          submissionAttempted ||
                          state.phase === "submitting"
                        }
                        onChange={(event) => setConsent(event.target.checked)}
                      />
                      <span>
                        I agree to share this photo publicly on the Meme Wall
                        after moderator approval. Anyone will be able to view
                        and download it.
                      </span>
                    </label>
                    {!config?.publishingEnabled && (
                      <p className={styles.note}>
                        The Meme Wall is not accepting uploads yet. You can
                        still download your photo.
                      </p>
                    )}
                    <p className={styles.note}>
                      Leave this unchecked to keep your photo on this laptop
                      only. Raw camera photos are never uploaded.
                    </p>
                  </>
                )}
                {state.phase === "complete" && (
                  <p className={styles.success}>
                    {published
                      ? "Submitted for approval. Once approved, your photo will appear on the Meme Wall."
                      : "Your photo has not been uploaded or published. Download it before starting the next turn."}
                  </p>
                )}
                {submissionAttempted && state.phase === "review" && (
                  <p className={styles.note}>
                    You can download your photo while retrying.{" "}
                    <button className={styles.secondary} onClick={reset}>
                      Start a new turn
                    </button>{" "}
                    Any received submission remains pending moderation.
                  </p>
                )}
                {state.phase === "complete" && published && wallQr && (
                  <div>
                    <Image
                      unoptimized
                      width={196}
                      height={196}
                      className={styles.qr}
                      src={wallQr}
                      alt="Scan to find your photo on the Meme Wall"
                    />
                    <p className={styles.note}>
                      Scan to open the Meme Wall on your phone. Your photo will
                      appear after approval.
                    </p>
                  </div>
                )}
                {handoff && (
                  <div
                    className={styles.handoff}
                    role="region"
                    aria-label="Send the photo to your phone"
                  >
                    {handoff.wifiQr && (
                      <figure>
                        <Image
                          unoptimized
                          width={196}
                          height={196}
                          className={styles.qr}
                          src={handoff.wifiQr}
                          alt={`Scan to join the ${config?.handoff?.wifi?.ssid} Wi-Fi`}
                        />
                        <figcaption>
                          1. Join “{config?.handoff?.wifi?.ssid}”
                        </figcaption>
                      </figure>
                    )}
                    <figure>
                      <Image
                        unoptimized
                        width={196}
                        height={196}
                        className={styles.qr}
                        src={handoff.linkQr}
                        alt="Scan to open your photo on your phone"
                      />
                      <figcaption>
                        {handoff.wifiQr ? "2. " : ""}Scan to save your photo
                      </figcaption>
                    </figure>
                    <p className={styles.note}>
                      {handoff.wifiQr
                        ? "Join the booth Wi-Fi first, then scan the photo code."
                        : "Connect to the booth Wi-Fi, then scan the photo code."}{" "}
                      The link works for 30 minutes and stops when the next
                      participant starts.
                      <span className={styles.handoffLink}>{handoff.link}</span>
                    </p>
                    {config?.handoff?.message && (
                      <p className={styles.success}>{config.handoff.message}</p>
                    )}
                  </div>
                )}
                {handoffError && (
                  <p className={styles.error} role="alert">
                    {handoffError}
                  </p>
                )}
                <div className={styles.actions}>
                  {config?.handoff && !handoff && (
                    <button
                      className={styles.primary}
                      disabled={sending || state.phase === "submitting"}
                      onClick={sendToPhone}
                    >
                      {sending ? "Preparing…" : "Send to my phone"}
                    </button>
                  )}
                  <a
                    className={
                      config?.handoff ? styles.secondary : styles.primary
                    }
                    href={resultUrl}
                    download={`spin-the-meme-${session?.id}.jpg`}
                  >
                    Download photo
                  </a>
                  {state.phase !== "complete" ? (
                    <>
                      <button
                        className={styles.secondary}
                        disabled={busy || submissionAttempted}
                        onClick={() => {
                          clearPhoto();
                          dispatch({ type: "RETAKE" });
                        }}
                      >
                        Retake
                      </button>
                      <button
                        className={styles.secondary}
                        disabled={busy}
                        onClick={finish}
                      >
                        {state.phase === "submitting"
                          ? "Sending…"
                          : consent
                            ? submissionAttempted
                              ? "Retry submission"
                              : "Submit to Meme Wall"
                            : "Finish privately"}
                      </button>
                    </>
                  ) : (
                    <>
                      <button className={styles.secondary} onClick={reset}>
                        Next participant
                      </button>
                      {config?.wallOrigin ? (
                        <a
                          className={styles.secondary}
                          href={`${config.wallOrigin}/gallery`}
                        >
                          Open Meme Wall
                        </a>
                      ) : (
                        <Link className={styles.secondary} href="/gallery">
                          Open Meme Wall
                        </Link>
                      )}
                    </>
                  )}
                </div>
              </div>
            </section>
          ) : (
            session && (
              <>
                <div className={styles.grid}>
                  <section className={styles.panel}>
                    <p className={styles.eyebrow}>01 / The original</p>
                    <h2>{session.meme.title}</h2>
                    <div className={styles.media}>
                      <Image
                        unoptimized
                        width={session.meme.image.width}
                        height={session.meme.image.height}
                        src={session.meme.image.src}
                        alt={session.meme.title}
                      />
                    </div>
                    {session.meme.caption && (
                      <p className={styles.note}>{session.meme.caption}</p>
                    )}
                  </section>
                  <section className={styles.panel}>
                    <p className={styles.eyebrow}>02 / Your recreation</p>
                    <h2>Make it your own</h2>
                    <span
                      className={`${styles.status} ${status === "ready" ? styles.ready : ""}`}
                      role="status"
                    >
                      {status === "ready"
                        ? "Camera connected"
                        : status === "waiting"
                          ? "Waiting for your phone"
                          : status === "connecting"
                            ? "Connecting camera…"
                            : "Connect a camera to begin"}
                    </span>
                    <div className={styles.media}>
                      <video
                        ref={video}
                        autoPlay
                        playsInline
                        muted
                        aria-label="Live camera preview"
                        style={{
                          visibility: status === "ready" ? "visible" : "hidden",
                        }}
                      />
                      {status !== "ready" && (
                        <p className={styles.placeholder}>
                          Your live camera preview will appear here.
                        </p>
                      )}
                      {state.phase === "countdown" && (
                        <div
                          className={styles.countdown}
                          role="status"
                          aria-live="assertive"
                        >
                          {state.countdown}
                        </div>
                      )}
                    </div>
                    {connectionError && (
                      <p role="alert" className={styles.error}>
                        {connectionError}
                      </p>
                    )}
                    {status !== "ready" && (
                      <div className={styles.actions}>
                        <button
                          className={styles.primary}
                          onClick={pair}
                          disabled={connecting || busy}
                        >
                          {connecting
                            ? "Connecting…"
                            : pairUrl
                              ? "New pairing code"
                              : "Connect phone camera"}
                        </button>
                        <button
                          className={styles.secondary}
                          onClick={useLocalCamera}
                          disabled={connecting || busy}
                        >
                          Use laptop / USB camera
                        </button>
                      </div>
                    )}
                    {qr && (
                      <div>
                        <Image
                          unoptimized
                          width={196}
                          height={196}
                          className={styles.qr}
                          src={qr}
                          alt="Scan to connect the phone camera"
                        />
                        <p className={styles.note}>
                          Scan with your phone, then allow camera access. This
                          code expires in 5 minutes. Keep the camera page open.
                        </p>
                        <button
                          className={styles.secondary}
                          onClick={() =>
                            navigator.clipboard
                              .writeText(pairUrl)
                              .catch(() =>
                                setConnectionError(
                                  "Copy is unavailable. Scan the QR code instead.",
                                ),
                              )
                          }
                        >
                          Copy pairing link
                        </button>
                      </div>
                    )}
                    {pairUrl &&
                      !config?.cameraOrigin &&
                      (location.hostname === "localhost" ||
                        location.hostname === "127.0.0.1" ||
                        location.protocol !== "https:") && (
                        <p className={styles.error}>
                          For phone pairing, open this booth using its HTTPS
                          address first. A localhost or plain HTTP link will not
                          work from your phone.
                        </p>
                      )}
                  </section>
                </div>
                <div className={styles.actions}>
                  <button
                    className={`${styles.primary} ${styles.capture}`}
                    disabled={status !== "ready" || state.phase !== "ready"}
                    onClick={() => dispatch({ type: "CAPTURE" })}
                  >
                    {state.phase === "countdown"
                      ? "Get ready…"
                      : state.phase === "capturing"
                        ? "Taking your photo…"
                        : state.phase === "composing"
                          ? "Making your meme…"
                          : "Capture · 3 second timer"}
                  </button>
                  {state.phase === "error" && (
                    <button
                      className={styles.secondary}
                      onClick={() => {
                        clearPhoto();
                        dispatch({ type: "READY" });
                      }}
                    >
                      Try again
                    </button>
                  )}
                  <button
                    className={styles.secondary}
                    onClick={reset}
                    disabled={busy || state.phase === "loading"}
                  >
                    Spin for a different meme
                  </button>
                </div>
                <p className={styles.note}>
                  Nothing is published automatically. You’ll review your photo
                  before deciding what to share.
                </p>
              </>
            )
          )}
          {!session && state.phase === "error" && (
            <button className={styles.primary} onClick={reset}>
              Back to the wheel
            </button>
          )}
        </>
      )}
    </>
  );
}
