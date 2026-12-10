import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TAU,
  distanceToNextPeg,
  landingOffset,
  landingRotation,
  pegCounter,
  sliceAngle,
  sliceIndexAt,
  type Direction,
  type LandingStyle,
} from "./wheel-math.ts";

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("sliceIndexAt", () => {
  it("puts slice 0 under the pointer at rest", () => {
    assert.equal(sliceIndexAt(-sliceAngle(16) / 2, 16), 0);
  });

  it("advances to the previous slice when the wheel turns clockwise by one slice", () => {
    assert.equal(sliceIndexAt(-sliceAngle(16) / 2 + sliceAngle(16), 16), 15);
  });
});

describe("landingRotation", () => {
  it("always lands on the requested slice, in the requested direction", () => {
    const random = seeded(7);
    for (let run = 0; run < 5000; run++) {
      const count = 2 + Math.floor(random() * 30);
      const index = Math.floor(random() * count);
      const offset = 0.02 + random() * 0.96;
      const turns = Math.floor(random() * 8);
      const direction: Direction = random() < 0.5 ? 1 : -1;
      const from = (random() - 0.5) * 200;

      const to = landingRotation({
        from,
        index,
        count,
        offset,
        turns,
        direction,
      });

      assert.equal(sliceIndexAt(to, count), index);
      assert.ok(Math.sign(to - from) === direction || to === from);
      assert.ok(Math.abs(to - from) >= turns * TAU);
      assert.ok(Math.abs(to - from) < (turns + 1) * TAU);
    }
  });
});

describe("landingOffset", () => {
  const styles: LandingStyle[] = ["clean", "near-miss", "photo-finish"];
  const count = 16;
  const contact = Math.min(sliceAngle(count) * 0.42, 0.14);

  for (const style of styles) {
    for (const direction of [1, -1] as const) {
      it(`keeps ${style} landings inside the slice when turning ${direction > 0 ? "clockwise" : "anticlockwise"}`, () => {
        const random = seeded(11);
        for (let run = 0; run < 500; run++) {
          const index = Math.floor(random() * count);
          const offset = landingOffset(
            style,
            direction,
            random(),
            contact / sliceAngle(count),
          );
          assert.ok(offset > 0 && offset < 1);

          const to = landingRotation({
            from: random() * 50,
            index,
            count,
            offset,
            turns: 5,
            direction,
          });
          assert.equal(sliceIndexAt(to, count), index);

          if (style === "near-miss")
            assert.ok(distanceToNextPeg(to, count, direction) < contact);
          if (style === "clean")
            assert.ok(distanceToNextPeg(to, count, direction) > contact);
        }
      });
    }
  }
});

describe("pegCounter", () => {
  it("changes by exactly one each time a slice boundary passes the pointer", () => {
    const count = 12;
    const slice = sliceAngle(count);
    let crossings = 0;
    let last = pegCounter(0.01, count);
    for (let rotation = 0.01; rotation <= TAU + 0.02; rotation += slice / 7) {
      const current = pegCounter(rotation, count);
      crossings += Math.abs(current - last);
      last = current;
    }
    assert.equal(crossings, count);
  });
});
