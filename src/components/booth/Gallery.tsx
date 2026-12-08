"use client";

import Image from "next/image";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import Link from "next/link";
import { ScribbleUnderline } from "@/components/icons";
import { api, type GalleryItem } from "@/lib/api";
import {
  PHOTO_HEIGHT,
  PHOTO_WIDTH,
  recreationCaption,
} from "@/lib/composition";
import styles from "./Wall.module.css";

type GalleryResponse = {
  items: GalleryItem[];
  hasMore: boolean;
  configured: boolean;
};

function pinStyle(id: string, index: number): CSSProperties {
  let hash = 2166136261;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const unit = (shift: number) => ((hash >>> shift) & 0xff) / 255;
  const lean = index % 2 === 0 ? -1 : 1;
  const tapes = ["var(--tape)", "var(--tape-pink)", "var(--tape-blue)"];
  return {
    "--tape-color": tapes[(hash >>> 24) % tapes.length],
    "--tilt": `${(lean * (0.8 + unit(0) * 2.4)).toFixed(2)}deg`,
    "--tape-tilt": `${(unit(8) * 8 - 4).toFixed(2)}deg`,
    "--tape-shift": `${Math.round(unit(16) * 36 - 18)}px`,
  } as CSSProperties;
}

let fileSharing: boolean | undefined;

function supportsFileSharing() {
  fileSharing ??=
    navigator.canShare?.({
      files: [new File([], "probe.jpg", { type: "image/jpeg" })],
    }) ?? false;
  return fileSharing;
}

function noSubscription() {
  return () => {};
}

function Board({ children }: { children: React.ReactNode }) {
  return <div className={styles.board}>{children}</div>;
}

export function Gallery() {
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<GalleryResponse | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<GalleryResponse>(`/api/gallery?page=${page}`, {
      signal: controller.signal,
    })
      .then(setResult)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [page, retry]);
  function reload() {
    setError("");
    setResult(null);
    setRetry((value) => value + 1);
  }
  function navigate(next: number) {
    setResult(null);
    setError("");
    setPage(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  return (
    <Board>
      <header className={styles.header}>
        <div>
          <p className={styles.kicker}>a wall of very good bad impressions</p>
          <h1 className={styles.title}>
            The Meme Wall.
            <ScribbleUnderline className={styles.underline} />
          </h1>
          <p className={styles.lede}>
            Find your moment, open it, and save it to your phone. Every photo
            here was shared with permission and approved by our team.
          </p>
        </div>
        <div className={styles.toolbar}>
          <p className={styles.aside}>
            not up yet? <Link href="/booth">your turn next →</Link>
          </p>
          <button className={styles.ghost} onClick={reload}>
            Refresh wall
          </button>
        </div>
      </header>
      {error ? (
        <div className={styles.error} role="alert">
          {error}
          <div className={styles.toolbar} style={{ marginTop: 14 }}>
            <button className={styles.ghost} onClick={reload}>
              Try again
            </button>
          </div>
        </div>
      ) : !result ? (
        <p className={styles.status} role="status">
          Pinning up the photos…
        </p>
      ) : result.items.length === 0 ? (
        <>
          <div
            className={`${styles.pin} ${styles.blank}`}
            style={pinStyle("blank", 0)}
          >
            <div className={styles.blankWindow} aria-hidden="true">
              ?
            </div>
            <h2 className={styles.blankCaption}>
              {result.configured
                ? "The spotlight is waiting."
                : "The wall is opening soon."}
            </h2>
            <p className={styles.blankNote}>
              {result.configured
                ? "Approved recreations will appear here. Just submitted yours? Give the team a moment to review it."
                : "Photo downloads work at the booth. Public sharing will open once the event’s gallery is set up."}
            </p>
          </div>
          <div className={styles.emptyActions}>
            <Link href="/booth" className={styles.button}>
              Make a meme
            </Link>
          </div>
        </>
      ) : (
        <ul className={styles.wall}>
          {result.items.map((item, index) => (
            <li
              className={styles.pin}
              key={item.id}
              style={pinStyle(item.id, index)}
            >
              <Link href={`/gallery/${item.id}`}>
                <Image
                  unoptimized
                  src={item.thumbnail}
                  alt={`${recreationCaption(item.title)}. Open to download.`}
                  loading="lazy"
                  width={360}
                  height={640}
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {(page > 0 || result?.hasMore) && (
        <nav className={styles.pages} aria-label="Gallery pages">
          <button
            className={styles.ghost}
            disabled={page === 0 || !result}
            onClick={() => navigate(page - 1)}
          >
            Previous
          </button>
          <span>page {page + 1}</span>
          <button
            className={styles.ghost}
            disabled={!result?.hasMore}
            onClick={() => navigate(page + 1)}
          >
            Next
          </button>
        </nav>
      )}
    </Board>
  );
}

export function Recreation({ id }: { id: string }) {
  const [item, setItem] = useState<GalleryItem | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const canShareFiles = useSyncExternalStore(
    noSubscription,
    supportsFileSharing,
    () => false,
  );
  useEffect(() => {
    const controller = new AbortController();
    void api<GalleryItem>(`/api/gallery/${encodeURIComponent(id)}`, {
      signal: controller.signal,
    })
      .then(setItem)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [id]);
  async function shareImage() {
    if (!item) return;
    try {
      const response = await fetch(item.image);
      if (!response.ok) throw new Error("Image unavailable");
      const file = new File(
        [await response.blob()],
        `spin-the-meme-${id}.jpg`,
        {
          type: "image/jpeg",
        },
      );
      await navigator.share({
        files: [file],
        title: recreationCaption(item.title),
      });
    } catch (error) {
      if ((error as Error).name !== "AbortError")
        setMessage("Sharing didn’t work here. Download the photo instead.");
    }
  }
  async function share() {
    try {
      if (navigator.share)
        await navigator.share({
          title: item ? recreationCaption(item.title) : undefined,
          text: "My Spin the Meme recreation",
          url: location.href,
        });
      else {
        await navigator.clipboard.writeText(location.href);
        setMessage("Photo link copied.");
      }
    } catch (error) {
      if ((error as Error).name !== "AbortError")
        setMessage("Use your browser’s share menu to share this page.");
    }
  }
  return (
    <Board>
      <Link className={styles.back} href="/gallery">
        ← back to the Meme Wall
      </Link>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : !item ? (
        <p role="status" className={styles.status}>
          Unpinning your photo…
        </p>
      ) : (
        <div className={styles.featureLayout}>
          <div className={styles.feature}>
            <div className={styles.pin}>
              <Image
                unoptimized
                width={PHOTO_WIDTH}
                height={PHOTO_HEIGHT}
                src={item.image}
                alt={`Original meme and participant recreation of ${item.title}`}
              />
            </div>
          </div>
          <div className={styles.featureDetails}>
            <h1 className={styles.featureTitle}>{item.title}</h1>
            <p className={styles.featureNote}>made for your story ↓</p>
            <div className={styles.featureActions}>
              {canShareFiles && (
                <button className={styles.button} onClick={shareImage}>
                  Share to your story
                </button>
              )}
              <a
                className={canShareFiles ? styles.ghost : styles.button}
                href={`${item.image}?download=1`}
                download
              >
                Download photo
              </a>
              <button className={styles.ghost} onClick={share}>
                Share photo link
              </button>
              <Link className={styles.ghost} href="/booth">
                Make your own
              </Link>
            </div>
            <p className={styles.hint}>
              On mobile, open the download to save it to Photos or Files. You
              can also press and hold the image to save it.
            </p>
            <p className={styles.hint} role="status">
              {message}
            </p>
          </div>
        </div>
      )}
    </Board>
  );
}
