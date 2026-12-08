export type BoothPhase =
  | "selecting"
  | "loading"
  | "ready"
  | "countdown"
  | "capturing"
  | "composing"
  | "review"
  | "submitting"
  | "complete"
  | "error";
export type BoothState = {
  phase: BoothPhase;
  countdown: number;
  message: string;
};
export type BoothEvent =
  | { type: "SELECT" }
  | { type: "READY" }
  | { type: "CAPTURE" }
  | { type: "TICK" }
  | { type: "CAPTURED" }
  | { type: "COMPOSED" }
  | { type: "RETAKE" }
  | { type: "SUBMIT" }
  | { type: "COMPLETE" }
  | { type: "RETRY_UPLOAD"; message: string }
  | { type: "FAIL"; message: string }
  | { type: "RESET" };

export const initialBoothState: BoothState = {
  phase: "selecting",
  countdown: 0,
  message: "",
};

export function boothReducer(state: BoothState, event: BoothEvent): BoothState {
  if (event.type === "RESET") return initialBoothState;
  if (event.type === "SELECT" && ["selecting", "error"].includes(state.phase))
    return { phase: "loading", countdown: 0, message: "" };
  if (event.type === "FAIL")
    return { phase: "error", countdown: 0, message: event.message };
  if (event.type === "READY" && ["loading", "error"].includes(state.phase))
    return { phase: "ready", countdown: 0, message: "" };
  if (event.type === "CAPTURE" && state.phase === "ready")
    return { ...state, phase: "countdown", countdown: 3, message: "" };
  if (event.type === "TICK" && state.phase === "countdown")
    return state.countdown > 1
      ? { ...state, countdown: state.countdown - 1 }
      : { ...state, phase: "capturing", countdown: 0 };
  if (event.type === "CAPTURED" && state.phase === "capturing")
    return { ...state, phase: "composing" };
  if (event.type === "COMPOSED" && state.phase === "composing")
    return { ...state, phase: "review" };
  if (event.type === "RETAKE" && state.phase === "review")
    return { phase: "ready", countdown: 0, message: "" };
  if (event.type === "SUBMIT" && state.phase === "review")
    return { ...state, phase: "submitting", message: "" };
  if (
    event.type === "COMPLETE" &&
    ["review", "submitting"].includes(state.phase)
  )
    return { ...state, phase: "complete", message: "" };
  if (event.type === "RETRY_UPLOAD" && state.phase === "submitting")
    return { ...state, phase: "review", message: event.message };
  return state;
}
