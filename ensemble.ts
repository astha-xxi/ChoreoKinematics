import type { Performer } from "./types";
import { visualPalette } from "./visual.ts";

export const PALETTE = [
  visualPalette.antiqueGold,
  visualPalette.terracotta,
  visualPalette.parchment,
  visualPalette.templeRed,
  visualPalette.vermilion,
  visualPalette.success,
  visualPalette.info,
  visualPalette.maroon,
];

export function createPerformers(count: number): Performer[] {
  if (!Number.isInteger(count) || count < 0) throw new Error("Performer count must be a non-negative integer.");
  return Array.from({ length: count }, (_, index) => ({
    id: `performer-${index + 1}`,
    name: `Dancer ${index + 1}`,
    x: 4, z: 3,
    targetX: 4, targetZ: 3,
    orientation: 0,
    facingDirection: 0,
    movementState: "idle",
    role: "ensemble",
    choreographySegmentId: null,
    movementTiming: { startMs: 0, durationMs: 8000, timingOffsetMs: 0, speed: 1 },
    groupId: null,
    trackingConfidence: null,
    spacingConstraint: 0.9,
    timingOffsetMs: 0,
    color: PALETTE[index % PALETTE.length],
  }));
}

