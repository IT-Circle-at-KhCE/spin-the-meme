import { Caveat, Courier_Prime } from "next/font/google";

export const hand = Caveat({
  variable: "--font-hand",
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
});

export const type = Courier_Prime({
  variable: "--font-type",
  weight: ["400", "700"],
  style: ["normal", "italic"],
  subsets: ["latin"],
});
