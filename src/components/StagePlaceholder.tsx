import styles from "./Stage.module.css";

export function StagePlaceholder() {
  return (
    <>
      <div className={styles.wheelArea}>
        <div className={styles.spotlight} aria-hidden="true" />
        <div className={styles.wheelFrame}>
          <div className={styles.wheelSkeleton} aria-hidden="true" />
        </div>
      </div>
      <div className={styles.controls}>
        <div className={styles.controlRow}>
          <button type="button" className={styles.spinButton} disabled>
            Spin the wheel
          </button>
        </div>
        <p className={styles.hint}>Loading the wheel…</p>
      </div>
      <section className={styles.recent}>
        <div className={styles.recentHeader}>
          <h2>Recent spins</h2>
        </div>
      </section>
    </>
  );
}
