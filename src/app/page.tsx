import { CurlyArrow, ScribbleUnderline } from "@/components/icons";
import { MemeStage } from "@/components/MemeStage";
import { Shell } from "@/components/booth/Shell";
import styles from "./page.module.css";

export default function Home() {
  return (
    <Shell>
      <div className={styles.main}>
        <section className={styles.intro}>
          <p className={styles.eyebrow}>the meme recreation game</p>
          <h1 className={styles.title}>
            Spin it. Land it.{" "}
            <span className={styles.accent}>
              Recreate it.
              <ScribbleUnderline className={styles.underline} />
            </span>
          </h1>
          <p className={styles.lede}>
            Every spin lands on a classic meme. Your challenge is to restage it:
            the pose, the face, the props, all of it.
          </p>
          <p className={styles.note} aria-hidden="true">
            give it a whirl!
            <CurlyArrow className={styles.arrow} />
          </p>
        </section>

        <MemeStage />
      </div>
    </Shell>
  );
}
