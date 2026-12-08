import { api, ApiError } from "../lib/api";
import { captureVideo } from "../lib/composition";
import {
  channelMessage,
  PHOTO_LIMIT,
  type CameraConnection,
  type CameraStatus,
  type ChannelMessage,
} from "./protocol";

type Options = {
  role: "host" | "phone";
  room: string;
  token: string;
  iceServers: RTCIceServer[];
  stream?: MediaStream;
  video?: HTMLVideoElement;
  onStream?: (stream: MediaStream) => void;
  onStatus: (status: CameraStatus) => void;
  onError: (message: string) => void;
};

const POLL_INTERVAL = 1000;
const GATHER_TIMEOUT = 4000;
const CONNECT_TIMEOUT = 25000;
const CAPTURE_TIMEOUT = 15000;
const SIGNAL_RETRIES = 5;
const CHUNK_SIZE = 16 * 1024;
const BUFFER_HIGH = 1024 * 1024;

class CameraError extends Error {}

export class RemoteCamera implements CameraConnection {
  private options: Options;
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private signals = new AbortController();
  private pending: {
    id: string;
    resolve: (photo: Blob) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private incoming: {
    id: string;
    size: number;
    received: number;
    chunks: ArrayBuffer[];
  } | null = null;
  private closed = false;
  private capturing = false;
  private connectionTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: Options) {
    this.options = options;
    void this.start().catch((error) =>
      this.fail(
        error instanceof CameraError
          ? error.message
          : "The camera connection was interrupted. Please reconnect.",
      ),
    );
  }

  private async start() {
    if (this.options.role === "host") {
      this.options.onStatus("waiting");
      const offer = await this.remoteDescription();
      const peer = this.createPeer();
      this.options.onStatus("connecting");
      await peer.setRemoteDescription({ type: "offer", sdp: offer });
      await peer.setLocalDescription(await peer.createAnswer());
      await this.publish(peer);
      return;
    }
    this.options.onStatus("connecting");
    const peer = this.createPeer();
    await peer.setLocalDescription(await peer.createOffer());
    await this.publish(peer);
    const answer = await this.remoteDescription();
    await peer.setRemoteDescription({ type: "answer", sdp: answer });
  }

  private async request<T>(init: RequestInit = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await api<T>(
          `/api/camera/pairing/${encodeURIComponent(this.options.room)}`,
          {
            ...init,
            headers: {
              "X-Pairing-Token": this.options.token,
              ...(init.body ? { "Content-Type": "application/json" } : {}),
            },
            signal: this.signals.signal,
          },
        );
      } catch (error) {
        if (this.closed) throw error;
        if (
          error instanceof ApiError &&
          error.status < 500 &&
          error.status !== 429
        )
          throw new CameraError(error.message);
        if (attempt >= SIGNAL_RETRIES)
          throw new CameraError(
            "The camera service could not be reached. Please reconnect.",
          );
        await this.wait(POLL_INTERVAL * (attempt + 1));
      }
    }
  }

  private wait(ms: number) {
    const signal = this.signals.signal;
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) return reject(new Error("Closed"));
      const stop = () => {
        clearTimeout(timer);
        reject(new Error("Closed"));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", stop);
        resolve();
      }, ms);
      signal.addEventListener("abort", stop, { once: true });
    });
  }

  private async remoteDescription() {
    for (;;) {
      const { sdp } = await this.request<{ sdp: string | null }>();
      if (sdp) return sdp;
      await this.wait(POLL_INTERVAL);
    }
  }

  private gathered(peer: RTCPeerConnection) {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        peer.removeEventListener("icegatheringstatechange", check);
        resolve();
      };
      const check = () => {
        if (peer.iceGatheringState === "complete") done();
      };
      const timer = setTimeout(done, GATHER_TIMEOUT);
      peer.addEventListener("icegatheringstatechange", check);
      check();
    });
  }

  private async publish(peer: RTCPeerConnection) {
    await this.gathered(peer);
    const sdp = peer.localDescription?.sdp;
    if (this.closed || !sdp) throw new Error("Closed");
    await this.request({ method: "PUT", body: JSON.stringify({ sdp }) });
  }

  private createPeer() {
    clearTimeout(this.connectionTimer);
    this.connectionTimer = setTimeout(
      () =>
        this.fail(
          "The camera could not connect on this network. Try another network or the laptop camera.",
        ),
      CONNECT_TIMEOUT,
    );
    const peer = new RTCPeerConnection({ iceServers: this.options.iceServers });
    const channel = peer.createDataChannel("booth", {
      negotiated: true,
      id: 0,
    });
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = BUFFER_HIGH / 4;
    this.peer = peer;
    this.channel = channel;
    channel.onopen = () => {
      if (this.closed) return;
      clearTimeout(this.connectionTimer);
      this.options.onStatus("ready");
    };
    channel.onclose = () =>
      this.fail("The other device disconnected. Reconnect to continue.");
    channel.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
      try {
        this.receive(event.data);
      } catch {
        this.fail("The camera connection was interrupted. Please reconnect.");
      }
    };
    peer.ontrack = (event) =>
      this.options.onStream?.(
        event.streams[0] ?? new MediaStream([event.track]),
      );
    peer.onconnectionstatechange = () => {
      if (["failed", "disconnected"].includes(peer.connectionState))
        this.fail("Camera connection lost. Reconnect the phone to try again.");
    };
    this.options.stream
      ?.getTracks()
      .forEach((track) => peer.addTrack(track, this.options.stream!));
    return peer;
  }

  private post(message: ChannelMessage) {
    if (this.channel?.readyState !== "open")
      throw new Error("Camera disconnected.");
    this.channel.send(JSON.stringify(message));
  }

  private receive(data: string | ArrayBuffer) {
    if (this.closed) return;
    if (typeof data !== "string") return this.receiveChunk(data);
    const message = channelMessage.parse(JSON.parse(data));
    if (this.options.role === "phone") {
      if (message.type !== "capture") throw new Error("Unexpected message");
      void this.sendPhoto(message.id);
      return;
    }
    this.incoming = null;
    if (message.type === "capture") throw new Error("Unexpected message");
    if (message.type === "photo")
      this.incoming = {
        id: message.id,
        size: message.size,
        received: 0,
        chunks: [],
      };
    else if (this.pending?.id === message.id)
      this.rejectCapture("The phone could not take a photo. Please try again.");
  }

  private receiveChunk(chunk: ArrayBuffer) {
    const incoming = this.incoming;
    if (this.options.role !== "host" || !incoming)
      throw new Error("Unexpected photo");
    if (
      !incoming.chunks.length &&
      (chunk.byteLength < 2 ||
        new Uint8Array(chunk, 0, 2).join() !== [0xff, 0xd8].join())
    )
      throw new Error("Not a JPEG");
    incoming.chunks.push(chunk);
    incoming.received += chunk.byteLength;
    if (incoming.received > incoming.size) throw new Error("Photo too large");
    if (incoming.received < incoming.size) return;
    this.incoming = null;
    const pending = this.pending;
    if (pending?.id !== incoming.id) return;
    this.pending = null;
    clearTimeout(pending.timer);
    pending.resolve(new Blob(incoming.chunks, { type: "image/jpeg" }));
  }

  private drained() {
    const channel = this.channel;
    if (channel?.readyState !== "open")
      return Promise.reject(new Error("Camera disconnected."));
    if (channel.bufferedAmount <= BUFFER_HIGH) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        channel.removeEventListener("bufferedamountlow", done);
        channel.removeEventListener("close", done);
        if (channel.readyState === "open") resolve();
        else reject(new Error("Camera disconnected."));
      };
      channel.addEventListener("bufferedamountlow", done);
      channel.addEventListener("close", done);
    });
  }

  private async sendPhoto(id: string) {
    if (this.capturing) return;
    this.capturing = true;
    try {
      if (!this.options.video) throw new Error("No preview");
      const blob = await captureVideo(this.options.video);
      if (!blob.size || blob.size > PHOTO_LIMIT)
        throw new Error("Image too large");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      this.post({ type: "photo", id, size: bytes.byteLength });
      for (let offset = 0; offset < bytes.byteLength; offset += CHUNK_SIZE) {
        await this.drained();
        this.channel!.send(bytes.subarray(offset, offset + CHUNK_SIZE));
      }
    } catch {
      if (!this.closed && this.channel?.readyState === "open")
        this.post({ type: "capture-error", id });
    } finally {
      this.capturing = false;
    }
  }

  capture(): Promise<Blob> {
    if (this.pending || this.channel?.readyState !== "open")
      return Promise.reject(new Error("The camera is not ready."));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.rejectCapture(
            "Capture timed out. Check the phone and try again.",
          ),
        CAPTURE_TIMEOUT,
      );
      this.pending = { id, resolve, reject, timer };
      try {
        this.post({ type: "capture", id });
      } catch {
        this.rejectCapture("Camera disconnected.");
      }
    });
  }

  private rejectCapture(message: string) {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending.reject(new Error(message));
    this.pending = null;
  }

  private fail(message: string) {
    if (this.closed) return;
    this.close();
    this.options.onError(message);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.signals.abort();
    clearTimeout(this.connectionTimer);
    this.rejectCapture("Camera disconnected.");
    this.incoming = null;
    this.channel?.close();
    this.peer?.close();
    this.options.stream?.getTracks().forEach((track) => track.stop());
    this.options.onStatus("disconnected");
  }
}
