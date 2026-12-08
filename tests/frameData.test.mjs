import test from "node:test";
import assert from "node:assert/strict";
import { normalizePoseFrames } from "../frameData.ts";
import { isReliable } from "../kinematics.ts";

test("legacy pose frames retain observations and mark unknown coordinate conventions", () => {
  const landmarks = [{ x: 0.25, y: 0.75, z: 0.1, visibility: 0.8 }];
  const [frame] = normalizePoseFrames([{ timestamp: 123, landmarks }]);
  assert.equal(frame.coordinateSpace, "legacy-unknown");
  assert.equal(frame.landmarks[0].visibility, 0.8);
  assert.equal(frame.landmarks[0].presence, 0.8);
  assert.equal(frame.landmarks[0].valid, true);
  assert.equal(frame.landmarks[1].valid, false);
});

test("pose normalization rejects absent observations and non-increasing timestamps", () => {
  assert.throws(() => normalizePoseFrames([{ timestamp: 1 }]), /no landmark observations/);
  const point = { x: 0, y: 0, z: 0, visibility: 1 };
  assert.throws(() => normalizePoseFrames([
    { timestamp: 1, landmarks: [point] },
    { timestamp: 1, landmarks: [point] },
  ]), /strictly increasing/);
});

test("coordinates without confidence metadata are not treated as reliable measurements", () => {
  const [frame] = normalizePoseFrames([{
    timestamp: 10,
    landmarks: [{ x: 0.1, y: 0.2, z: 0.3 }],
  }]);
  assert.equal(frame.landmarks[0].valid, true);
  assert.equal(frame.landmarks[0].visibility, 0);
  assert.equal(isReliable(frame.landmarks[0]), false);
});
