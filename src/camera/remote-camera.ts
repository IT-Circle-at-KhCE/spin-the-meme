import { captureVideo } from "../lib/composition";
import type { CameraConnection, CameraMessage, CameraStatus } from "./protocol";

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

export class RemoteCamera implements CameraConnection {
  private socket: WebSocket;
  private peer: RTCPeerConnection | null = null;
  private options: Options;
  private candidates: RTCIceCandidateInit[] = [];
  private pending: {
    id: string;
    resolve: (photo: Blob) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private closed = false;
  private chain = Promise.resolve();
  private capturing = false;
  private connectionTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: Options) {
    this.options = options;
    this.socket = new WebSocket(
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/camera`,
    );
    this.socket.binaryType = "arraybuffer";
    this.socket.onopen = () =>
      this.socket.send(
        JSON.stringify({
          type: "join",
          role: options.role,
          room: options.room,
          token: options.token,
        }),
      );
    this.socket.onmessage = (event) => {
      this.chain = this.chain
        .then(() => this.receive(event.data))
        .catch(() =>
          this.fail("The camera connection was interrupted. Please reconnect."),
        );
    };
    this.socket.onerror = () =>
      this.fail("The camera service could not be reached. Please reconnect.");
    this.socket.onclose = () => {
      if (!this.closed)
        this.fail("Camera disconnected. Reconnect the phone to continue.");
    };
  }

  private send(message: CameraMessage) {
    if (this.socket.readyState !== WebSocket.OPEN)
      throw new Error("Camera disconnected.");
    this.socket.send(JSON.stringify(message));
  }

  private createPeer() {
    this.peer?.close();
    clearTimeout(this.connectionTimer);
    this.connectionTimer = setTimeout(
      () =>
        this.fail(
          "The camera could not connect on this network. Try another network or the laptop camera.",
        ),
      25000,
    );
    this.candidates = [];
    const peer = new RTCPeerConnection({ iceServers: this.options.iceServers });
    this.peer = peer;
    peer.onicecandidate = (event) => {
      if (event.candidate && this.socket.readyState === WebSocket.OPEN)
        this.send({
          type: "ice",
          candidate: {
            ...event.candidate.toJSON(),
            candidate: event.candidate.candidate,
          },
        });
    };
    peer.ontrack = (event) =>
      this.options.onStream?.(
        event.streams[0] ?? new MediaStream([event.track]),
      );
    peer.onconnectionstatechange = () => {
      if (this.peer !== peer || this.closed) return;
      if (peer.connectionState === "connected") {
        clearTimeout(this.connectionTimer);
        this.options.onStatus("ready");
      }
      if (peer.connectionState === "connecting")
        this.options.onStatus("connecting");
      if (["failed", "disconnected"].includes(peer.connectionState))
        this.fail("Camera connection lost. Reconnect the phone to try again.");
    };
    this.options.stream
      ?.getTracks()
      .forEach((track) => peer.addTrack(track, this.options.stream!));
    return peer;
  }

  private async receive(data: string | ArrayBuffer) {
    if (this.closed) return;
    if (data instanceof ArrayBuffer) {
      const id = new TextDecoder().decode(data.slice(0, 36));
      if (this.pending?.id !== id) return;
      if (data.byteLength <= 36 || data.byteLength > 4 * 1024 * 1024 + 36)
        throw new Error("Invalid image");
      const pending = this.pending;
      this.pending = null;
      clearTimeout(pending.timer);
      pending.resolve(new Blob([data.slice(36)], { type: "image/jpeg" }));
      return;
    }
    const message = JSON.parse(data);
    if (message.type === "joined") this.options.onStatus("waiting");
    if (message.type === "error")
      this.fail(
        "Pairing expired or is already in use. Create a new pairing code on the laptop.",
      );
    if (message.type === "peer-left") {
      this.fail("The other device disconnected. Reconnect to continue.");
      return;
    }
    if (message.type === "paired") {
      const peer = this.createPeer();
      this.options.onStatus("connecting");
      if (this.options.role === "phone") {
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        this.send({ type: "offer", sdp: offer.sdp! });
      }
    }
    if (message.type === "offer" && this.options.role === "host" && this.peer) {
      await this.peer.setRemoteDescription({ type: "offer", sdp: message.sdp });
      await this.flushCandidates();
      const answer = await this.peer.createAnswer();
      await this.peer.setLocalDescription(answer);
      this.send({ type: "answer", sdp: answer.sdp! });
    }
    if (message.type === "answer" && this.peer) {
      await this.peer.setRemoteDescription({
        type: "answer",
        sdp: message.sdp,
      });
      await this.flushCandidates();
    }
    if (message.type === "ice") {
      if (this.peer?.remoteDescription)
        await this.peer.addIceCandidate(message.candidate);
      else this.candidates.push(message.candidate);
    }
    if (message.type === "capture" && this.options.role === "phone")
      void this.sendPhoto(message.id);
    if (message.type === "capture-error" && this.pending?.id === message.id)
      this.rejectCapture("The phone could not take a photo. Please try again.");
  }

  private async flushCandidates() {
    for (const candidate of this.candidates.splice(0))
      await this.peer?.addIceCandidate(candidate);
  }

  private async sendPhoto(id: string) {
    if (this.capturing) return;
    this.capturing = true;
    try {
      if (!this.options.video) throw new Error("No preview");
      const blob = await captureVideo(this.options.video);
      if (blob.size > 4 * 1024 * 1024) throw new Error("Image too large");
      if (!this.closed && this.socket.readyState === WebSocket.OPEN)
        this.socket.send(new Blob([id, blob]));
    } catch {
      if (!this.closed && this.socket.readyState === WebSocket.OPEN)
        this.send({ type: "capture-error", id });
    } finally {
      this.capturing = false;
    }
  }

  capture(): Promise<Blob> {
    if (this.pending || this.peer?.connectionState !== "connected")
      return Promise.reject(new Error("The camera is not ready."));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          this.rejectCapture(
            "Capture timed out. Check the phone and try again.",
          ),
        15000,
      );
      this.pending = { id, resolve, reject, timer };
      try {
        this.send({ type: "capture", id });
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
    clearTimeout(this.connectionTimer);
    this.rejectCapture("Camera disconnected.");
    this.peer?.close();
    this.options.stream?.getTracks().forEach((track) => track.stop());
    this.socket.close();
    this.options.onStatus("disconnected");
  }
}
