import { Suspense } from "react";
import Link from "next/link";
import { BrandMark } from "@/components/icons";
import { LinkList, NavLinks } from "./NavLinks";
import styles from "./Booth.module.css";

export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.shell}>
      <nav className={styles.nav} aria-label="Main navigation">
        <Link href="/" className={styles.brand}>
          <BrandMark />
          <span>Spin the Meme</span>
        </Link>
        <Suspense fallback={<LinkList />}>
          <NavLinks />
        </Suspense>
      </nav>
      <main>{children}</main>
      <footer className={styles.footer}>
        <span>Make a face. Make a memory.</span> Your photo is only public if
        you opt in and a moderator approves it.
      </footer>
    </div>
  );
}
