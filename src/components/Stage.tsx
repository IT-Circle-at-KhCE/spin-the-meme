"use client";

import { use, useEffect, useRef, useState } from "react";
import { browser } from "react-dom";
import Image from "next/image";
import { AnimatePresence, MotionConfig, useReducedMotion } from "motion/react";
import type { Meme } from "@/lib/meme";
import { secureRandom } from "@/lib/random";
import { WHEEL_SLOTS, drawWheel, recordWin } from "@/lib/rounds";
import { SoundEngine } from "@/lib/sound";
import { SoundOffIcon, SoundOnIcon } from "./icons";
import { RevealDialog } from "./reveal/RevealDialog";
import { preloadRevealImage } from "./reveal/preload";
import { Wheel, type WheelHandle } from "./wheel/Wheel";
import { loadThumbnail } from "./wheel/thumbnails";
import styles from "./Stage.module.css";

type Phase = "idle" | "spinning" | "celebrating" | "revealing" | "closing";
type Winner = { meme: Meme; spin: number };

const CELEBRATE_MS = 1150;
const REDUCED_CELEBRATE_MS = 400;
const RESPIN_DELAY_MS = 600;
const HISTORY_LIMIT = 8;
const MUTED_KEY = "spin-the-meme:muted";

function describe(meme: Meme) {
  return [
    meme.people && (meme.people === 1 ? "Solo" : `${meme.people} people`),
    meme.difficulty &&
      meme.difficulty.charAt(0).toUpperCase() + meme.difficulty.slice(1),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Stage({
  memes,
  onSelect,
}: {
  memes: Meme[];
  onSelect?: (meme: Meme) => void;
}) {
  use(
    browser(
      "The wheel is dealt with the browser's secure random generator and the sound setting lives in localStorage.",
    ),
  );

  const reducedMotion = useReducedMotion() ?? false;
  const [sound] = useState(() => new SoundEngine());
  const [muted, setMuted] = useState(
    () => localStorage.getItem(MUTED_KEY) === "true",
  );
  const [slices, setSlices] = useState(() =>
    drawWheel(memes, new Set(), WHEEL_SLOTS),
  );
  const [played, setPlayed] = useState<ReadonlySet<string>>(() => new Set());
  const [phase, setPhase] = useState<Phase>("idle");
  const [winner, setWinner] = useState<Winner | null>(null);
  const [highlightIndex, setHighlightIndex] = useState<number | null>(null);
  const [history, setHistory] = useState<Winner[]>([]);
  const [reviewing, setReviewing] = useState<Meme | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const wheelRef = useRef<WheelHandle>(null);
  const spinCount = useRef(0);
  const respinQueued = useRef(false);
  const timers = useRef(new Set<number>());

  const locked = phase !== "idle" || reviewing !== null;

  useEffect(() => {
    sound.setMuted(muted);
    localStorage.setItem(MUTED_KEY, String(muted));
  }, [sound, muted]);

  useEffect(() => {
    for (const meme of memes) void loadThumbnail(meme.thumbnail);
  }, [memes]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((timer) => window.clearTimeout(timer));
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat) return;
      if (
        event.target instanceof Element &&
        event.target.closest("button, a, input, textarea, select, dialog")
      )
        return;
      event.preventDefault();
      wheelRef.current?.spin();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const later = (callback: () => void, delay: number) => {
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      callback();
    }, delay);
    timers.current.add(timer);
  };

  const handleSpinStart = (index: number) => {
    const meme = slices[index];
    spinCount.current += 1;
    setWinner({ meme, spin: spinCount.current });
    setHighlightIndex(null);
    setPhase("spinning");
    setAnnouncement("Spinning…");
    preloadRevealImage(meme);
  };

  const handleSpinEnd = (index: number) => {
    const meme = slices[index];
    const spin = winner?.spin ?? spinCount.current;
    setWinner({ meme, spin });
    setHighlightIndex(index);
    setPhase("celebrating");
    setAnnouncement(`The wheel landed on ${meme.title}.`);
    sound.win();
    later(
      () => setPhase("revealing"),
      reducedMotion ? REDUCED_CELEBRATE_MS : CELEBRATE_MS,
    );
  };

  const closeReveal = (spinAgain: boolean) => {
    respinQueued.current = spinAgain;
    setPhase("closing");
  };

  const handleDialogExit = () => {
    if (phase !== "closing" || !winner) return;
    const nextPlayed = recordWin(memes.length, played, winner.meme.id);
    setPlayed(nextPlayed);
    setHistory((current) => [winner, ...current].slice(0, HISTORY_LIMIT));
    setSlices(
      drawWheel(memes, nextPlayed, WHEEL_SLOTS, secureRandom, winner.meme.id),
    );
    setHighlightIndex(null);
    setWinner(null);
    setPhase("idle");
    if (respinQueued.current) {
      respinQueued.current = false;
      later(() => wheelRef.current?.spin(), RESPIN_DELAY_MS);
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.wheelArea}>
        <div className={styles.spotlight} aria-hidden="true" />
        <div className={styles.wheelFrame}>
          {memes.length > 0 ? (
            <Wheel
              ref={wheelRef}
              slices={slices}
              highlightIndex={highlightIndex}
              locked={locked}
              reducedMotion={reducedMotion}
              sound={sound}
              onSpinStart={handleSpinStart}
              onSpinEnd={handleSpinEnd}
            />
          ) : (
            <div className={styles.emptyWheel}>
              <p>The pot is empty.</p>
              <p>
                Ask the booth operator to add or activate some meme templates.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className={styles.controls}>
        <div className={styles.controlRow}>
          <button
            type="button"
            className={styles.spinButton}
            onClick={() => wheelRef.current?.spin()}
            disabled={locked || memes.length === 0}
          >
            {phase === "spinning" ? "Spinning…" : "Spin the wheel"}
          </button>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => setMuted((value) => !value)}
            aria-pressed={!muted}
            aria-label="Sound"
            title={muted ? "Sound off" : "Sound on"}
          >
            {muted ? <SoundOffIcon /> : <SoundOnIcon />}
          </button>
        </div>
        <p className={`${styles.hint} ${styles.pointerHint}`}>
          Press <kbd>Space</kbd> or grab the wheel and give it a flick.
        </p>
        <p className={`${styles.hint} ${styles.touchHint}`}>
          Tap spin, or swipe the wheel to give it a flick.
        </p>
      </div>

      <section className={styles.recent} aria-labelledby="recent-spins">
        <div className={styles.recentHeader}>
          <h2 id="recent-spins">Recent spins</h2>
          <span className={styles.progress}>
            {played.size} of {memes.length} played
          </span>
        </div>
        {history.length === 0 ? (
          <p className={styles.empty}>
            No spins yet. Your first meme is one spin away.
          </p>
        ) : (
          <ol className={styles.history}>
            {history.map((entry) => (
              <li key={entry.spin}>
                <button
                  type="button"
                  className={styles.historyItem}
                  onClick={() => setReviewing(entry.meme)}
                  disabled={locked}
                >
                  <Image
                    className={styles.historyThumb}
                    src={entry.meme.image.src}
                    unoptimized={entry.meme.image.src.startsWith("/api/")}
                    alt=""
                    width={44}
                    height={44}
                  />
                  <span className={styles.historyText}>
                    <span className={styles.historyTitle}>
                      {entry.meme.title}
                    </span>
                    <span className={styles.historyMeta}>
                      {describe(entry.meme)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <p className={styles.srOnly} aria-live="polite">
        {announcement}
      </p>

      <AnimatePresence onExitComplete={handleDialogExit}>
        {phase === "revealing" && winner && (
          <RevealDialog
            key={`spin-${winner.spin}`}
            meme={winner.meme}
            mode="reveal"
            reducedMotion={reducedMotion}
            sound={sound}
            onClose={closeReveal}
            onAccept={onSelect ? () => onSelect(winner.meme) : undefined}
          />
        )}
        {reviewing && (
          <RevealDialog
            key={`review-${reviewing.id}`}
            meme={reviewing}
            mode="review"
            reducedMotion={reducedMotion}
            sound={sound}
            onClose={() => setReviewing(null)}
          />
        )}
      </AnimatePresence>
    </MotionConfig>
  );
}
