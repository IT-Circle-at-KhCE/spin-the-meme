import type { Metadata } from "next";
import { PhotoPickup } from "@/components/booth/PhotoPickup";

export const metadata: Metadata = {
  title: "Your photo · Spin the Meme",
  robots: { index: false },
};

export default function PhotoPage() {
  return <PhotoPickup />;
}
