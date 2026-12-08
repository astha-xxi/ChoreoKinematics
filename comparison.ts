import type { PoseFrame } from "./types.ts";
import {
  ANGLE_JOINTS,
  angularAcceleration,
  angularVelocity,
  calculateJointAngles,
  isReliable,
  smoothFrames,
  type JointName,
} from "./kinematics.ts";

export type ComparisonFeatures = {
  jointAngles: JointName[];
  angularVelocities: JointName[];
  angularAccelerations: JointName[];
  landmarkTrajectories: number[];
};
export type ComparisonOptions = {
  features: ComparisonFeatures;
  minConfidence?: number;
  smoothingWindow?: number;
  missingFeaturePenalty?: number;
};
export type FeatureContribution = { feature: string; normalizedDifference: number; confidence: number };
export type AlignmentPoint = {
  referenceIndex: number;
  performerIndex: number;
  localCost: number;
  validFeatureCount: number;
  missingFeatureCount: number;
  topContributors: FeatureContribution[];
};
export type ComparisonResult = {
  metric: "mean-normalized-local-cost";
  distance: number;
  cumulativeCost: number;
  alignmentLength: number;
  validFeatureCoverage: number;
  selectedFeatures: string[];
  featureScales: Record<string, { mean: number; standardDeviation: number }>;
  alignmentPath: AlignmentPoint[];
  localCosts: number[];
  parameters: Required<ComparisonOptions>;
};

type Observation = {
  values: Map<string, number | null>;
  confidence: Map<string, number>;
};
type ScaledValue = { value: number; confidence: number };

function assertSequence(frames: PoseFrame[], label: string) {
  if (!frames.length) throw new Error(`${label} sequence has no frames.`);
  for (let i = 0; i < frames.length; i++) {
    if (!Number.isFinite(frames[i].timestamp)) throw new Error(`${label} sequence has an invalid timestamp.`);
    if (i > 0 && frames[i].timestamp <= frames[i - 1].timestamp) {
      throw new Error(`${label} timestamps must be strictly increasing.`);
    }
  }
}

function featureNames(features: ComparisonFeatures): string[] {
  return [
    ...features.jointAngles.map((joint) => `angle:${joint}`),
    ...features.angularVelocities.map((joint) => `velocity:${joint}`),
    ...features.angularAccelerations.map((joint) => `acceleration:${joint}`),
    ...features.landmarkTrajectories.flatMap((index) => ["x", "y", "z"].map((axis) => `landmark:${index}:${axis}`)),
  ];
}

function angleConfidence(frames: PoseFrame[], frameIndex: number, joint: JointName, threshold: number) {
  const [a, vertex, c] = ANGLE_JOINTS[joint];
  const points = [a, vertex, c].map((index) => frames[frameIndex].landmarks[index]);
  return points.every((point) => isReliable(point, threshold))
    ? Math.min(...points.map((point) => Math.min(point.visibility, point.presence)))
    : 0;
}

function observations(
  inputFrames: PoseFrame[],
  features: ComparisonFeatures,
  minConfidence: number,
  smoothingWindow: number,
): Observation[] {
  const frames = smoothingWindow >= 3 ? smoothFrames(inputFrames, smoothingWindow, minConfidence) : inputFrames;
  const angles = frames.map((frame) => calculateJointAngles(frame.landmarks, minConfidence));
  const result = frames.map((frame, frameIndex) => {
    const values = new Map<string, number | null>();
    const confidence = new Map<string, number>();
    for (const joint of features.jointAngles) {
      const key = `angle:${joint}`;
      values.set(key, angles[frameIndex][joint] ?? null);
      confidence.set(key, angleConfidence(frames, frameIndex, joint, minConfidence));
    }
    for (const joint of new Set([...features.angularVelocities, ...features.angularAccelerations])) {
      const key = `angle:${joint}`;
      const valid = angleConfidence(frames, frameIndex, joint, minConfidence) > 0;
      const priorValid = frameIndex > 0 && angleConfidence(frames, frameIndex - 1, joint, minConfidence) > 0;
      const dt = frameIndex > 0 ? frame.timestamp - frames[frameIndex - 1].timestamp : 0;
      const velocity = valid && priorValid && dt > 0
        ? angularVelocity(angles[frameIndex - 1][joint], angles[frameIndex][joint]!, dt)
        : Number.NaN;
      const priorVelocity = frameIndex > 1 && priorValid &&
        angleConfidence(frames, frameIndex - 2, joint, minConfidence) > 0
        ? angularVelocity(
          angles[frameIndex - 2][joint],
          angles[frameIndex - 1][joint]!,
          frames[frameIndex - 1].timestamp - frames[frameIndex - 2].timestamp,
        )
        : Number.NaN;
      const angularConfidence = valid && priorValid
        ? Math.min(
          angleConfidence(frames, frameIndex, joint, minConfidence),
          angleConfidence(frames, frameIndex - 1, joint, minConfidence),
        )
        : 0;
      if (features.angularVelocities.includes(joint)) {
        const velocityKey = `velocity:${joint}`;
        values.set(velocityKey, Number.isFinite(velocity) ? velocity : null);
        confidence.set(velocityKey, angularConfidence);
      }
      if (features.angularAccelerations.includes(joint)) {
        const accelerationKey = `acceleration:${joint}`;
        const acceleration = angularAcceleration(priorVelocity, velocity, dt);
        values.set(accelerationKey, Number.isFinite(acceleration) ? acceleration : null);
        confidence.set(accelerationKey, angularConfidence);
      }
      void key;
    }
    for (const index of features.landmarkTrajectories) {
      const point = frame.landmarks[index];
      for (const axis of ["x", "y", "z"] as const) {
        const key = `landmark:${index}:${axis}`;
        const reliable = isReliable(point, minConfidence);
        values.set(key, reliable ? point[axis] : null);
        confidence.set(key, reliable ? Math.min(point.visibility, point.presence) : 0);
      }
    }
    return { values, confidence };
  });
  return result;
}

function scaleObservations(reference: Observation[], performer: Observation[], names: string[]) {
  const scales: Record<string, { mean: number; standardDeviation: number }> = {};
  const scale = (sequence: Observation[]) => sequence.map((observation) => {
    const values = new Map<string, ScaledValue>();
    for (const [name, value] of observation.values) {
      const confidence = observation.confidence.get(name) ?? 0;
      if (value !== null && Number.isFinite(value) && confidence > 0) {
        values.set(name, { value, confidence });
      }
    }
    return values;
  });
  const ref = scale(reference), perf = scale(performer);
  for (const name of names) {
    const valid = [...ref, ...perf].flatMap((frame) => frame.has(name) ? [frame.get(name)!.value] : []);
    const mean = valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0;
    const variance = valid.length
      ? valid.reduce((sum, value) => sum + (value - mean) ** 2, 0) / valid.length
      : 0;
    const standardDeviation = Math.sqrt(variance);
    scales[name] = { mean, standardDeviation: standardDeviation > 1e-8 ? standardDeviation : 1 };
  }
  const normalize = (sequence: Map<string, ScaledValue>[]) => sequence.map((frame) => {
    const normalized = new Map<string, ScaledValue>();
    for (const [name, sample] of frame) {
      const scale = scales[name];
      normalized.set(name, { ...sample, value: (sample.value - scale.mean) / scale.standardDeviation });
    }
    return normalized;
  });
  return { reference: normalize(ref), performer: normalize(perf), scales };
}

export function compareMovementSequences(
  referenceFrames: PoseFrame[],
  performerFrames: PoseFrame[],
  options: ComparisonOptions,
): ComparisonResult {
  assertSequence(referenceFrames, "Reference");
  assertSequence(performerFrames, "Performer");
  const minConfidence = options.minConfidence ?? 0.5;
  const smoothingWindow = options.smoothingWindow ?? 5;
  const missingFeaturePenalty = options.missingFeaturePenalty ?? 1;
  if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1) {
    throw new Error("Confidence threshold must be between 0 and 1.");
  }
  if (!Number.isInteger(smoothingWindow) || smoothingWindow < 0 ||
      (smoothingWindow > 0 && smoothingWindow < 3)) {
    throw new Error("Smoothing window must be zero (off) or an integer of at least three samples.");
  }
  if (!Number.isFinite(missingFeaturePenalty) || missingFeaturePenalty < 0) {
    throw new Error("Missing-feature penalty must be a non-negative finite value.");
  }
  const names = featureNames(options.features);
  if (!names.length) throw new Error("Select at least one movement feature to compare.");
  if (new Set(names).size !== names.length) throw new Error("A comparison feature was selected more than once.");
  if (options.features.landmarkTrajectories.some((index) =>
    !Number.isInteger(index) || index < 0 || index >= 33)) {
    throw new Error("Landmark feature indices must be between 0 and 32.");
  }
  const referenceSpaces = new Set(referenceFrames.map((frame) => frame.coordinateSpace));
  const performerSpaces = new Set(performerFrames.map((frame) => frame.coordinateSpace));
  if (referenceSpaces.size !== 1 || performerSpaces.size !== 1 ||
      referenceFrames[0].coordinateSpace !== performerFrames[0].coordinateSpace) {
    throw new Error("Sequences must use one matching coordinate convention before comparison.");
  }

  const refObservations = observations(referenceFrames, options.features, minConfidence, smoothingWindow);
  const perfObservations = observations(performerFrames, options.features, minConfidence, smoothingWindow);
  const scaled = scaleObservations(refObservations, perfObservations, names);
  const n = scaled.reference.length, m = scaled.performer.length;
  const width = m + 1;
  const parents = new Uint8Array((n + 1) * width);
  const localCostMatrix = new Float64Array(n * m);
  let previous = new Float64Array(width).fill(Number.POSITIVE_INFINITY);
  previous[0] = 0;

  for (let i = 1; i <= n; i++) {
    const current = new Float64Array(width).fill(Number.POSITIVE_INFINITY);
    for (let j = 1; j <= m; j++) {
      let differenceSum = 0, validCount = 0;
      for (const name of names) {
        const a = scaled.reference[i - 1].get(name);
        const b = scaled.performer[j - 1].get(name);
        if (!a || !b) continue;
        differenceSum += Math.abs(a.value - b.value);
        validCount++;
      }
      const missingCount = names.length - validCount;
      const localCost = (differenceSum + missingCount * missingFeaturePenalty) / names.length;
      localCostMatrix[(i - 1) * m + j - 1] = localCost;
      const up = previous[j], left = current[j - 1], diagonal = previous[j - 1];
      if (diagonal <= up && diagonal <= left) {
        current[j] = localCost + diagonal;
        parents[i * width + j] = 1;
      } else if (up <= left) {
        current[j] = localCost + up;
        parents[i * width + j] = 2;
      } else {
        current[j] = localCost + left;
        parents[i * width + j] = 3;
      }
    }
    previous = current;
  }

  const path: AlignmentPoint[] = [];
  let i = n, j = m, validPairFeatures = 0;
  while (i > 0 && j > 0) {
    const contributors: FeatureContribution[] = [];
    for (const name of names) {
      const a = scaled.reference[i - 1].get(name);
      const b = scaled.performer[j - 1].get(name);
      if (!a || !b) continue;
      contributors.push({
        feature: name,
        normalizedDifference: Math.abs(a.value - b.value),
        confidence: Math.min(a.confidence, b.confidence),
      });
    }
    const validCount = contributors.length;
    path.push({
      referenceIndex: i - 1,
      performerIndex: j - 1,
      localCost: localCostMatrix[(i - 1) * m + j - 1],
      validFeatureCount: validCount,
      missingFeatureCount: names.length - validCount,
      topContributors: contributors
        .sort((a, b) => b.normalizedDifference - a.normalizedDifference)
        .slice(0, 3),
    });
    validPairFeatures += validCount;
    const parent = parents[i * width + j];
    if (parent === 1) { i--; j--; }
    else if (parent === 2) i--;
    else if (parent === 3) j--;
    else throw new Error("Unable to recover an alignment path.");
  }
  path.reverse();
  if (!validPairFeatures) {
    throw new Error("No selected feature has reliable overlapping observations; comparison is unavailable.");
  }
  const cumulativeCost = previous[m];
  return {
    metric: "mean-normalized-local-cost",
    distance: cumulativeCost / path.length,
    cumulativeCost,
    alignmentLength: path.length,
    validFeatureCoverage: validPairFeatures / (path.length * names.length),
    selectedFeatures: names,
    featureScales: scaled.scales,
    alignmentPath: path,
    localCosts: path.map((point) => point.localCost),
    parameters: {
      features: options.features,
      minConfidence,
      smoothingWindow,
      missingFeaturePenalty,
    },
  };
}
