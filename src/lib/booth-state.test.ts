import assert from "node:assert/strict";
import { test } from "node:test";
import { boothReducer, initialBoothState } from "./booth-state.ts";
import {
  containRect,
  coverRect,
  layoutCaption,
  recreationCaption,
} from "./composition.ts";

test("capture cannot start before ready or be submitted twice", () => {
  assert.equal(
    boothReducer(initialBoothState, { type: "CAPTURE" }),
    initialBoothState,
  );
  assert.equal(
    boothReducer(initialBoothState, { type: "READY" }),
    initialBoothState,
  );
  let state = boothReducer(initialBoothState, { type: "SELECT" });
  state = boothReducer(state, { type: "READY" });
  state = boothReducer(state, { type: "CAPTURE" });
  assert.equal(state.countdown, 3);
  for (let i = 0; i < 3; i++) state = boothReducer(state, { type: "TICK" });
  assert.equal(state.phase, "capturing");
  state = boothReducer(state, { type: "CAPTURED" });
  state = boothReducer(state, { type: "COMPOSED" });
  state = boothReducer(state, { type: "SUBMIT" });
  assert.equal(boothReducer(state, { type: "SUBMIT" }), state);
  state = boothReducer(state, { type: "RETRY_UPLOAD", message: "Retry" });
  assert.equal(state.phase, "review");
  assert.equal(boothReducer(state, { type: "RESET" }), initialBoothState);
});

test("composition fits portrait and landscape without cropping", () => {
  assert.deepEqual(containRect(400, 800, 0, 0, 100, 100), {
    x: 25,
    y: 0,
    width: 50,
    height: 100,
  });
  assert.deepEqual(containRect(800, 400, 0, 0, 100, 100), {
    x: 0,
    y: 25,
    width: 100,
    height: 50,
  });
});

test("polaroid backdrop fills its window and the caption names the meme", () => {
  assert.deepEqual(coverRect(400, 800, 0, 0, 100, 100), {
    x: 0,
    y: -50,
    width: 100,
    height: 200,
  });
  assert.equal(
    recreationCaption("Distracted Boyfriend"),
    "Distracted Boyfriend, recreated",
  );
  assert.equal(
    recreationCaption("Is This a Pigeon?"),
    "Is This a Pigeon? recreated",
  );
});

test("story captions stay on one line when they fit and wrap evenly when they do not", () => {
  const measure = (text: string, size: number) => text.length * size * 0.5;
  assert.deepEqual(layoutCaption("Roll Safe, recreated", measure, 940), {
    size: 92,
    lines: ["Roll Safe, recreated"],
  });
  const long = layoutCaption(
    "Grandma Finds the Internet, recreated",
    measure,
    940,
  );
  assert.deepEqual(long.lines, ["Grandma Finds the", "Internet, recreated"]);
  assert.ok(long.lines.every((line) => measure(line, long.size) <= 940));
});
