"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./Booth.module.css";

const LINKS = [
  { href: "/booth", label: "Photo booth" },
  { href: "/gallery", label: "Meme Wall" },
  { href: "/admin", label: "Admin" },
];

export function LinkList({ pathname = "" }: { pathname?: string }) {
  return (
    <div className={styles.links}>
      {LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={
            pathname === link.href || pathname.startsWith(`${link.href}/`)
              ? "page"
              : undefined
          }
        >
          {link.label}
        </Link>
      ))}
    </div>
  );
}

export function NavLinks() {
  return <LinkList pathname={usePathname()} />;
}
