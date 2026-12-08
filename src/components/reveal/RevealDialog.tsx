"use client";

import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import confetti from "canvas-confetti";
import { motion, type Variants } from "motion/react";
import type { Meme } from "@/lib/meme";
import type { SoundEngine } from "@/lib/sound";
import { DifficultyMeter, PeopleIcon } from "../icons";
import { REVEAL_IMAGE_SIZES } from "./preload";
import styles from "./RevealDialog.module.css";

type RevealDialogProps = {
  meme: Meme;
  mode: "reveal" | "review";
  reducedMotion: boolean;
  sound: SoundEngine;
  onClose: (spinAgain: boolean) => void;
  onAccept?: () => void;
};

const FLIP_DELAY_MS = 900;
const FLIP_DURATION_MS = 820;
const CONFETTI_COLORS = [
  "#C8412B",
  "#EBCB6A",
  "#7C9CB0",
  "#FFFCF4",
  "#CFE5D6",
  "#C9A271",
];

const bodyVariants: Variants = {
  hidden: {},
  shown: { transition: { staggerChildren: 0.06, delayChildren: 0.3 } },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 14 },
  shown: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
  },
};

function burst(shoot: confetti.CreateTypes) {
  const shared = {
    colors: CONFETTI_COLORS,
    ticks: 280,
    gravity: 1.05,
    scalar: 1.05,
    disableForReducedMotion: true,
  };
  void shoot({
    ...shared,
    particleCount: 90,
    angle: 58,
    spread: 60,
    startVelocity: 64,
    origin: { x: -0.02, y: 0.85 },
  });
  void shoot({
    ...shared,
    particleCount: 90,
    angle: 122,
    spread: 60,
    startVelocity: 64,
    origin: { x: 1.02, y: 0.85 },
  });
  void shoot({
    ...shared,
    particleCount: 60,
    angle: 90,
    spread: 110,
    startVelocity: 38,
    origin: { x: 0.5, y: 0.32 },
    scalar: 0.85,
  });
}

function peopleLabel(people: number) {
  return people === 1 ? "Solo" : `${people} people`;
}

function difficultyLabel(difficulty: string) {
  return difficulty.charAt(0).toUpperCase() + difficulty.slice(1);
}

export function RevealDialog({
  meme,
  mode,
  reducedMotion,
  sound,
  onClose,
  onAccept,
}: RevealDialogProps) {
  const router = useRouter();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const confettiRef = useRef<HTMLCanvasElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const theatrical = mode === "reveal" && !reducedMotion;
  const [revealed, setRevealed] = useState(!theatrical);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    if (revealed) return;
    const timer = window.setTimeout(() => setRevealed(true), FLIP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  useEffect(() => {
    if (!revealed || mode !== "reveal") return;
    const canvas = confettiRef.current;
    const shoot =
      canvas && !reducedMotion
        ? confetti.create(canvas, { resize: true, useWorker: false })
        : null;
    const timers = [
      window.setTimeout(
        () => {
          sound.reveal();
          if (shoot) burst(shoot);
        },
        theatrical ? FLIP_DURATION_MS * 0.38 : 0,
      ),
      window.setTimeout(
        () => primaryRef.current?.focus(),
        theatrical ? FLIP_DURATION_MS : 30,
      ),
    ];
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      shoot?.reset();
    };
  }, [revealed, mode, reducedMotion, theatrical, sound]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose(false);
      }}
    >
      <motion.div
        className={styles.backdrop}
        onClick={() => revealed && onClose(false)}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.25 } }}
        transition={{ duration: 0.4 }}
      />

      {theatrical && (
        <motion.div
          className={styles.rays}
          aria-hidden="true"
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: revealed ? 1 : 0.35, scale: revealed ? 1 : 0.85 }}
          exit={{ opacity: 0, transition: { duration: 0.2 } }}
          transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
        />
      )}

      <canvas
        ref={confettiRef}
        className={styles.confetti}
        aria-hidden="true"
      />

      <motion.div
        className={styles.stage}
        initial={
          theatrical
            ? { opacity: 0, scale: 0.4, y: 120 }
            : { opacity: 0, scale: 0.97, y: 14 }
        }
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{
          opacity: 0,
          scale: 0.94,
          y: 24,
          transition: { duration: 0.22, ease: "easeIn" },
        }}
        transition={
          theatrical
            ? { type: "spring", stiffness: 230, damping: 19, mass: 0.9 }
            : { duration: 0.3, ease: "easeOut" }
        }
      >
        <div
          className={
            theatrical ? `${styles.wobble} ${styles.anticipate}` : styles.wobble
          }
        >
          <motion.div
            className={styles.flipper}
            initial={{ rotateY: theatrical ? 180 : 0 }}
            animate={{ rotateY: revealed ? 0 : 180 }}
            transition={{
              duration: FLIP_DURATION_MS / 1000,
              ease: [0.3, 1.25, 0.4, 1],
            }}
          >
            <article className={styles.front} inert={!revealed}>
              <div className={styles.media}>
                <span className={styles.photo}>
                  <Image
                    className={styles.image}
                    src={meme.image.src}
                    unoptimized={meme.image.src.startsWith("/api/")}
                    width={meme.image.width}
                    height={meme.image.height}
                    sizes={REVEAL_IMAGE_SIZES}
                    alt={meme.title}
                    loading="eager"
                  />
                </span>
              </div>

              <motion.div
                className={styles.body}
                variants={bodyVariants}
                initial="hidden"
                animate={revealed ? "shown" : "hidden"}
              >
                <motion.p variants={itemVariants} className={styles.eyebrow}>
                  {mode === "reveal"
                    ? "Your meme to recreate"
                    : "From your spins"}
                </motion.p>
                <motion.h2
                  variants={itemVariants}
                  id={titleId}
                  className={styles.title}
                >
                  {meme.title}
                </motion.h2>
                {meme.caption && (
                  <motion.p variants={itemVariants} className={styles.caption}>
                    {meme.caption}
                  </motion.p>
                )}

                {(meme.people || meme.difficulty) && (
                  <motion.ul
                    variants={itemVariants}
                    className={styles.facts}
                    aria-label="Details"
                  >
                    {meme.people && (
                      <li>
                        <PeopleIcon />
                        {peopleLabel(meme.people)}
                      </li>
                    )}
                    {meme.difficulty && (
                      <li>
                        <DifficultyMeter level={meme.difficulty} />
                        {difficultyLabel(meme.difficulty)}
                      </li>
                    )}
                  </motion.ul>
                )}

                {meme.howTo.length > 0 && (
                  <motion.section variants={itemVariants}>
                    <h3 className={styles.label}>How to recreate it</h3>
                    <ol className={styles.steps}>
                      {meme.howTo.map((instruction) => (
                        <li key={instruction}>{instruction}</li>
                      ))}
                    </ol>
                  </motion.section>
                )}

                {meme.props.length > 0 && (
                  <motion.section variants={itemVariants}>
                    <h3 className={styles.label}>You&rsquo;ll need</h3>
                    <ul className={styles.props}>
                      {meme.props.map((prop) => (
                        <li key={prop}>{prop}</li>
                      ))}
                    </ul>
                  </motion.section>
                )}

                <motion.div variants={itemVariants} className={styles.actions}>
                  {mode === "reveal" ? (
                    <>
                      <button
                        ref={primaryRef}
                        type="button"
                        className={styles.primary}
                        onClick={() =>
                          onAccept
                            ? onAccept()
                            : router.push(
                                `/booth?meme=${encodeURIComponent(meme.id)}`,
                              )
                        }
                      >
                        Recreate this meme
                      </button>
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={() => onClose(true)}
                      >
                        Spin again
                      </button>
                    </>
                  ) : (
                    <button
                      ref={primaryRef}
                      type="button"
                      className={styles.primary}
                      onClick={() => onClose(false)}
                    >
                      Close
                    </button>
                  )}
                </motion.div>
              </motion.div>
            </article>

            {theatrical && (
              <div className={styles.back} aria-hidden="true">
                <span className={styles.backMark}>?</span>
                <span className={styles.backLabel}>Spin the Meme</span>
              </div>
            )}
          </motion.div>
        </div>
      </motion.div>
    </dialog>
  );
}
