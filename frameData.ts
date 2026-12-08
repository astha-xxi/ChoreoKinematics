import type { CoordinateSpace, Point3, PoseFrame } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeLandmarks(value: unknown): Point3[] {
  const source = Array.isArray(value) ? value : [];
  return Array.from({ length: 33 }, (_, index) => {
    const point = source[index];
    if (!isRecord(point)) {
      return { x: 0, y: 0, z: 0, visibility: 0, presence: 0, valid: false };
    }
    const x = typeof point.x === "number" ? point.x : Number.NaN;
    const y = typeof point.y === "number" ? point.y : Number.NaN;
    const z = typeof point.z === "number" ? point.z : Number.NaN;
    const visibility = typeof point.visibility === "number" && Number.isFinite(point.visibility)
      ? Math.min(1, Math.max(0, point.visibility))
      : 0;
    const presence = typeof point.presence === "number" && Number.isFinite(point.presence)
      ? Math.min(1, Math.max(0, point.presence))
      : visibility;
    const coordinatesValid = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
    return {
      x: coordinatesValid ? x : 0,
      y: coordinatesValid ? y : 0,
      z: coordinatesValid ? z : 0,
      visibility,
      presence,
      valid: coordinatesValid && point.valid !== false,
    };
  });
}

export function normalizePoseFrames(value: unknown): PoseFrame[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("The pose sequence must contain at least one frame.");
  }
  const frames = value.map((item, index): PoseFrame => {
    if (!isRecord(item) || typeof item.timestamp !== "number" || !Number.isFinite(item.timestamp)) {
      throw new Error(`Pose frame ${index + 1} has an invalid timestamp.`);
    }
    if (!Array.isArray(item.landmarks) || item.landmarks.length === 0) {
      throw new Error(`Pose frame ${index + 1} has no landmark observations.`);
    }
    const coordinateSpace: CoordinateSpace =
      item.coordinateSpace === "world" || item.coordinateSpace === "normalized-image" ||
      item.coordinateSpace === "legacy-unknown"
        ? item.coordinateSpace
        : "legacy-unknown";
    return {
      timestamp: item.timestamp,
      coordinateSpace,
      landmarks: normalizeLandmarks(item.landmarks),
      ...(Array.isArray(item.imageLandmarks) ? { imageLandmarks: normalizeLandmarks(item.imageLandmarks) } : {}),
    };
  });
  for (let index = 1; index < frames.length; index++) {
    if (frames[index].timestamp <= frames[index - 1].timestamp) {
      throw new Error("Pose frame timestamps must be strictly increasing.");
    }
  }
  return frames;
}
