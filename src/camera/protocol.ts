import { z } from "zod";

export const cameraMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("offer"), sdp: z.string().max(32000) }),
  z.object({ type: z.literal("answer"), sdp: z.string().max(32000) }),
  z.object({
    type: z.literal("ice"),
    candidate: z.object({
      candidate: z.string().max(4000),
      sdpMid: z.string().nullable().optional(),
      sdpMLineIndex: z.number().nullable().optional(),
      usernameFragment: z.string().nullable().optional(),
    }),
  }),
  z.object({ type: z.literal("capture"), id: z.uuid() }),
  z.object({ type: z.literal("capture-error"), id: z.uuid() }),
]);
export type CameraMessage = z.infer<typeof cameraMessage>;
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
