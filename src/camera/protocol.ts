import { z } from "zod";

export const PHOTO_LIMIT = 4 * 1024 * 1024;

export const channelMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("capture"), id: z.uuid() }),
  z.object({ type: z.literal("capture-error"), id: z.uuid() }),
  z.object({
    type: z.literal("photo"),
    id: z.uuid(),
    size: z.number().int().positive().max(PHOTO_LIMIT),
  }),
]);
export type ChannelMessage = z.infer<typeof channelMessage>;
export type CameraStatus = "disconnected" | "waiting" | "connecting" | "ready";
export type Pairing = {
  id: string;
  hostToken: string;
  phoneToken: string;
  expiresAt: string;
};
export interface CameraConnection {
  capture(): Promise<Blob>;
  close(): void;
}
