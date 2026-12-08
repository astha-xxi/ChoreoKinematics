import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseLandmarkerResult } from "@mediapipe/tasks-vision";
import type { CoordinateSpace, Point3, PoseFrame } from "./types.ts";

let landmarker: PoseLandmarker | null = null;
let landmarkerPromise: Promise<PoseLandmarker> | null = null;
export async function getPoseLandmarker() {
  if (landmarker) return landmarker;
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
      );
      return PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
          delegate: "GPU"
        },
        runningMode: "VIDEO", numPoses: 10, outputSegmentationMasks: false
      });
    })();
  }
  try {
    landmarker = await landmarkerPromise;
    return landmarker;
  } catch (error) {
    landmarkerPromise = null;
    throw error;
  }
}
export function extractPoseFrame(result: PoseLandmarkerResult, timestamp: number): PoseFrame {
  const world = result.worldLandmarks?.[0];
  const image = result.landmarks?.[0];
  const source = world ?? image ?? [];
  const coordinateSpace: CoordinateSpace = world ? "world" : "normalized-image";
  const mapLandmarks = (points: typeof source, invertY: boolean): Point3[] =>
    Array.from({ length: 33 }, (_, index): Point3 => {
      const point = points[index];
      if (!point) return { x: 0, y: 0, z: 0, visibility: 0, presence: 0, valid: false };
      const visibility = typeof point.visibility === "number" && Number.isFinite(point.visibility)
        ? Math.min(1, Math.max(0, point.visibility))
        : 0;
      const presence = visibility;
      const x = point.x;
      const y = invertY ? -point.y : point.y;
      const z = point.z;
      const valid = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
      return {
        x: valid ? x : 0,
        y: valid ? y : 0,
        z: valid ? z : 0,
        visibility,
        presence,
        valid,
      };
    });
  const landmarks = mapLandmarks(source, coordinateSpace === "world");
  return {
    timestamp,
    coordinateSpace,
    landmarks,
    ...(image ? { imageLandmarks: mapLandmarks(image, false) } : {}),
  };
}

export function extractTrackedPerformers(result: PoseLandmarkerResult, timestamp: number): PoseFrame[] {
  const worldPoses = result.worldLandmarks ?? [];
  const imagePoses = result.landmarks ?? [];
  const count = Math.max(worldPoses.length, imagePoses.length);
  return Array.from({ length: count }, (_, index) => {
    const world = worldPoses[index];
    const image = imagePoses[index];
    const source = world ?? image ?? [];
    const coordinateSpace: CoordinateSpace = world ? "world" : "normalized-image";
    const landmarks = Array.from({ length: 33 }, (_, pointIndex): Point3 => {
      const point = source[pointIndex];
      if (!point) return { x: 0, y: 0, z: 0, visibility: 0, presence: 0, valid: false };
      const visibility = typeof point.visibility === "number" ? Math.min(1, Math.max(0, point.visibility)) : 0;
      const x = point.x, y = coordinateSpace === "world" ? -point.y : point.y, z = point.z;
      return { x, y, z, visibility, presence: visibility, valid: Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) };
    });
    return { timestamp, coordinateSpace, landmarks, ...(image ? { imageLandmarks: [] } : {}) };
  });
}

export function toWorldPoints(result: PoseLandmarkerResult): Point3[] {
  return extractPoseFrame(result, 0).landmarks;
}
