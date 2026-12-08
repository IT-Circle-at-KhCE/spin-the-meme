const images = new Map<string, HTMLImageElement>();
const pending = new Map<string, Promise<HTMLImageElement | null>>();

export function loadedThumbnail(src: string): HTMLImageElement | null {
  return images.get(src) ?? null;
}

export function loadThumbnail(src: string): Promise<HTMLImageElement | null> {
  const ready = images.get(src);
  if (ready) return Promise.resolve(ready);

  const inFlight = pending.get(src);
  if (inFlight) return inFlight;

  const request = new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      images.set(src, image);
      pending.delete(src);
      resolve(image);
    };
    image.onerror = () => {
      pending.delete(src);
      resolve(null);
    };
    image.src = src;
  });
  pending.set(src, request);
  return request;
}
