import { getImageProps } from "next/image";
import type { Meme } from "@/lib/meme";

export const REVEAL_IMAGE_SIZES = "(max-width: 860px) 92vw, 480px";

export function preloadRevealImage(meme: Meme) {
  const { props } = getImageProps({
    src: meme.image.src,
    unoptimized: meme.image.src.startsWith("/api/"),
    width: meme.image.width,
    height: meme.image.height,
    sizes: REVEAL_IMAGE_SIZES,
    alt: "",
  });
  const image = new Image();
  image.decoding = "async";
  if (props.sizes) image.sizes = props.sizes;
  if (props.srcSet) image.srcset = props.srcSet;
  image.src = props.src;
}
