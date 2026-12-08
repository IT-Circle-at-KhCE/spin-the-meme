import type { Metadata, Viewport } from "next";
import { hand, type } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: "Spin the Meme",
  description: "Spin the wheel, land on a classic meme, and recreate it.",
};

export const viewport: Viewport = {
  themeColor: "#f3ecdb",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${hand.variable} ${type.variable}`}>
      <body>{children}</body>
    </html>
  );
}
