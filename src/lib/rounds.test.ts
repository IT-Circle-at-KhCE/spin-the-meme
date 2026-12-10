import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drawWheel, recordWin } from "./rounds.ts";

const pool = Array.from({ length: 24 }, (_, i) => ({ id: `meme-${i}` }));

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe("drawWheel", () => {
  it("deals the requested number of distinct memes", () => {
    const wheel = drawWheel(pool, new Set(), 16, seeded(1));
    assert.equal(wheel.length, 16);
    assert.equal(new Set(wheel.map((m) => m.id)).size, 16);
  });

  it("never deals more memes than the pool holds", () => {
    assert.equal(
      drawWheel(pool.slice(0, 5), new Set(), 16, seeded(2)).length,
      5,
    );
  });

  it("fills the wheel with unplayed memes first", () => {
    const played = new Set(pool.slice(0, 10).map((m) => m.id));
    const wheel = drawWheel(pool, played, 14, seeded(3));
    assert.ok(wheel.every((m) => !played.has(m.id)));
  });

  it("tops up with played memes once fresh ones run out", () => {
    const played = new Set(pool.slice(0, 20).map((m) => m.id));
    const wheel = drawWheel(pool, played, 16, seeded(4));
    const fresh = wheel.filter((m) => !played.has(m.id));
    assert.equal(fresh.length, 4);
    assert.equal(wheel.length, 16);
  });

  it("keeps the last winner off the next wheel when there is room", () => {
    for (let seed = 0; seed < 50; seed++) {
      const wheel = drawWheel(pool, new Set(), 16, seeded(seed), "meme-3");
      assert.ok(wheel.every((m) => m.id !== "meme-3"));
    }
  });
});

describe("recordWin", () => {
  it("adds the winner to the played set", () => {
    assert.deepEqual([...recordWin(24, new Set(["a"]), "b")], ["a", "b"]);
  });

  it("starts a fresh cycle once every meme has been played", () => {
    assert.equal(recordWin(2, new Set(["a"]), "b").size, 0);
  });
});
