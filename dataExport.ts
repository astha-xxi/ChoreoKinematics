import { ANGLE_JOINTS, calculateJointAngles, smoothFrames } from "./kinematics";
import type { ComparisonResult } from "./comparison";
import type { MovementSequence, PoseFrame } from "./types";

export type ExportMetadata = {
  exportedAt: string;
  units: {
    angle: "degrees";
    angularVelocity: "degrees/second";
    angularAcceleration: "degrees/second^2";
    timestamp: "milliseconds since Unix epoch";
  };
  coordinateConvention: string;
  selectedFeatures?: string[];
  smoothingWindow?: number;
  confidenceThreshold?: number;
};

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined ||
      (typeof value === "number" && !Number.isFinite(value))) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

type CsvOptions = { minConfidence?: number; smoothingWindow?: number };
function processedFrames(frames: PoseFrame[], options: CsvOptions) {
  const threshold = options.minConfidence ?? 0.5;
  const windowSize = options.smoothingWindow ?? 0;
  return {
    frames: windowSize >= 3 ? smoothFrames(frames, windowSize, threshold) : frames,
    threshold,
    windowSize,
    exportedAt: new Date().toISOString(),
  };
}

function coordinateConvention(space: PoseFrame["coordinateSpace"]) {
  if (space === "world") return "MediaPipe model-estimated world; x-right y-up z-depth; nominal meters";
  if (space === "normalized-image") return "normalized image; x-right y-down; z model-relative";
  return "legacy import; coordinate convention unknown";
}

export function jointAnglesCsv(frames: PoseFrame[], options: CsvOptions = {}): string {
  const processed = processedFrames(frames, options);
  const names = Object.keys(ANGLE_JOINTS);
  const header = [
    "timestamp_ms_since_unix_epoch",
    "coordinate_space",
    "coordinate_convention",
    ...names.map((name) => `${name}_degrees`),
    "minimum_confidence",
    "smoothing_window_samples",
    "exported_at_utc",
  ];
  return [header, ...processed.frames.map((frame) => {
    const angles = calculateJointAngles(frame.landmarks, processed.threshold);
    return [
      frame.timestamp,
      frame.coordinateSpace,
      coordinateConvention(frame.coordinateSpace),
      ...names.map((name) => angles[name as keyof typeof angles] ?? null),
      processed.threshold,
      processed.windowSize,
      processed.exportedAt,
    ];
  })].map((row) => row.map(csvCell).join(",")).join("\n");
}

export function landmarkTrajectoriesCsv(frames: PoseFrame[], options: CsvOptions = {}): string {
  const processed = processedFrames(frames, options);
  const fields = ["x", "y", "z", "visibility", "presence", "valid"] as const;
  const headers = (prefix: string) => Array.from({ length: 33 }, (_, index) =>
    fields.map((field) => `${prefix}${index}_${field}`)).flat();
  const header = [
    "timestamp_ms_since_unix_epoch",
    "coordinate_space",
    "coordinate_convention",
    ...headers("landmark_"),
    ...headers("image_landmark_"),
    "landmark_coordinate_units",
    "minimum_confidence",
    "smoothing_window_samples",
    "exported_at_utc",
  ];
  return [header, ...processed.frames.map((frame) => [
    frame.timestamp,
    frame.coordinateSpace,
    coordinateConvention(frame.coordinateSpace),
    ...[frame.landmarks, frame.imageLandmarks].flatMap((points) =>
      Array.from({ length: 33 }, (_, index) => {
        const point = points?.[index];
        return fields.map((field) => point?.[field] ?? null);
      }).flat()),
    frame.coordinateSpace === "world" ? "world_meters_estimated" :
      frame.coordinateSpace === "normalized-image" ? "normalized_image_x_y_model_relative_z" : "legacy_coordinate_units_unknown",
    processed.threshold,
    processed.windowSize,
    processed.exportedAt,
  ])].map((row) => row.map(csvCell).join(",")).join("\n");
}

export function sequenceExport(sequence: MovementSequence, metadata: ExportMetadata) {
  return {
    format: "choreokinematics-movement-v2",
    metadata,
    sequence,
  };
}

export function comparisonExport(
  reference: MovementSequence,
  performerFrames: PoseFrame[],
  result: ComparisonResult,
  metadata: ExportMetadata,
) {
  return {
    format: "choreokinematics-comparison-v1",
    metadata: {
      ...metadata,
      selectedFeatures: result.selectedFeatures,
      smoothingWindow: result.parameters.smoothingWindow,
      confidenceThreshold: result.parameters.minConfidence,
    },
    reference: { id: reference.id, name: reference.name },
    performer: { frames: performerFrames },
    result,
  };
}

export function downloadText(filename: string, content: string, contentType: string) {
  const url = URL.createObjectURL(new Blob([content], { type: contentType }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
