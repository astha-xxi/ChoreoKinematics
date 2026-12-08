import test from "node:test";
import assert from "node:assert/strict";
import { compareMovementSequences } from "../comparison.ts";
import { angularAcceleration, angularVelocity, calculateJointAngles } from "../kinematics.ts";

const selected = {
  jointAngles: ["leftKnee"],
  angularVelocities: [],
  angularAccelerations: [],
  landmarkTrajectories: [],
};

function frame(timestamp, degrees, confidence = 1) {
  const landmarks = Array.from({ length: 33 }, () => ({
    x: 0, y: 0, z: 0, visibility: 1, presence: 1, valid: true,
  }));
  const radians = degrees * Math.PI / 180;
  landmarks[23] = { ...landmarks[23], x: 0, y: 0 };
  landmarks[25] = { ...landmarks[25], x: 0, y: 1, visibility: confidence, presence: confidence };
  landmarks[27] = {
    ...landmarks[27],
    x: Math.sin(radians),
    y: 1 - Math.cos(radians),
  };
  const rightRadians = (Math.PI - radians);
  landmarks[24] = { ...landmarks[24], x: 0, y: 0 };
  landmarks[26] = { ...landmarks[26], x: 0, y: 1 };
  landmarks[28] = {
    ...landmarks[28],
    x: Math.sin(rightRadians),
    y: 1 - Math.cos(rightRadians),
  };
  return { timestamp, coordinateSpace: "world", landmarks };
}

function sequence(values, start = 1000) {
  return values.map((value, index) => frame(start + index * 100, value));
}

function compare(reference, performer, features = selected) {
  return compareMovementSequences(reference, performer, { features, smoothingWindow: 0 });
}

test("identical multivariate sequences have zero local cost", () => {
  const values = [75, 95, 130, 95, 75];
  const result = compare(sequence(values), sequence(values, 5000));
  assert.equal(result.distance, 0);
  assert.equal(result.validFeatureCoverage, 1);
  assert.equal(result.alignmentLength, values.length);
  assert.equal(result.alignmentPath[0].referenceIndex, 0);
});

test("DTW recovers an alignment across different sequence lengths", () => {
  const result = compare(sequence([80, 110, 80]), sequence([80, 80, 110, 80]));
  assert.equal(result.distance, 0);
  assert.ok(result.alignmentLength >= 4);
  assert.equal(result.alignmentPath.at(-1).referenceIndex, 2);
  assert.equal(result.alignmentPath.at(-1).performerIndex, 3);
});

test("a known joint-angle variation produces a positive local and total cost", () => {
  const result = compare(sequence([90, 90, 90, 90]), sequence([90, 90, 130, 90]));
  assert.ok(result.distance > 0);
  assert.ok(result.cumulativeCost > 0);
  assert.ok(result.localCosts.some((cost) => cost > 0));
  assert.equal(result.selectedFeatures[0], "angle:leftKnee");
});

test("unreliable landmarks reduce observed coverage and do not become angle measurements", () => {
  const reference = sequence([80, 100, 120]);
  reference[1].landmarks[25].visibility = 0.1;
  reference[1].landmarks[25].presence = 0.1;
  assert.equal(calculateJointAngles(reference[1].landmarks).leftKnee, undefined);
  const result = compare(reference, sequence([80, 100, 120]));
  assert.ok(result.validFeatureCoverage < 1);
  assert.ok(result.validFeatureCoverage > 0);
});

test("comparison rejects empty features, invalid timestamps, and mismatched coordinate spaces", () => {
  assert.throws(() => compare(sequence([90]), sequence([90]), {
    jointAngles: [], angularVelocities: [], angularAccelerations: [], landmarkTrajectories: [],
  }), /Select at least one/);
  assert.throws(() => compare([{ ...frame(1, 90) }, { ...frame(1, 90) }], sequence([90, 90])), /strictly increasing/);
  const normalized = sequence([90]).map((item) => ({ ...item, coordinateSpace: "normalized-image" }));
  assert.throws(() => compare(sequence([90]), normalized), /coordinate convention/);
});

test("temporal derivatives require valid samples and elapsed timestamps", () => {
  assert.ok(Number.isNaN(angularVelocity(undefined, 20, 33)));
  assert.equal(angularVelocity(20, 23, 100), 30);
  assert.equal(angularAcceleration(30, 50, 200), 100);
  assert.ok(Number.isNaN(angularAcceleration(undefined, 50, 100)));
});

test("multivariate feature selection includes multiple joints and temporal features", () => {
  const options = {
    jointAngles: ["leftKnee", "rightKnee"],
    angularVelocities: ["leftKnee"],
    angularAccelerations: [],
    landmarkTrajectories: [],
  };
  const result = compare(sequence([85, 100, 120]), sequence([85, 100, 120]), options);
  assert.deepEqual(result.selectedFeatures, [
    "angle:leftKnee", "angle:rightKnee", "velocity:leftKnee",
  ]);
  assert.ok(result.alignmentPath.some((point) => point.validFeatureCount === 3));
});
