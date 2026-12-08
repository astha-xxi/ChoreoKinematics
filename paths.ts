import type { Performer, Point2, StageBounds } from "./types";
import { SpatialHash } from "./spatial.ts";

export type PathSample = Point2 & { time: number };
export type PlannedPath = { performerId: string; samples: PathSample[]; unresolvedConflicts: number };

export function planPaths(performers: Performer[], durationMs = 8000, bounds: StageBounds = { width: 8, depth: 6, margin: 0.4 }, minimumSpacing = 0.9): PlannedPath[] {
  const clamped = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  const count = performers.length;
  const spatial = new SpatialHash(minimumSpacing);
  const initial: Array<{ id: string; x: number; z: number }> = performers.map((p) => ({ id: p.id, x: p.x, z: p.z }));
  initial.forEach((p) => spatial.insert(p));

  return performers.map((performer, index) => {
    const dx = performer.targetX - performer.x;
    const dz = performer.targetZ - performer.z;
    const distance = Math.hypot(dx, dz);
    const offset = (index % 3) * 0.12;
    const timing = Math.max(0, durationMs * offset);
    const samples: PathSample[] = [];
    const steps = Math.max(2, Math.ceil(durationMs / 250));
    for (let step = 0; step <= steps; step++) {
      const rawT = step / steps;
      const eased = rawT * rawT * (3 - 2 * rawT);
      const perpendicular = distance > 0 ? { x: -dz / distance, z: dx / distance } : { x: 0, z: 0 };
      const arc = distance > 0.5 ? Math.sin(rawT * Math.PI) * offset : 0;
      const x = clamped(performer.x + dx * eased + perpendicular.x * arc, bounds.margin, bounds.width - bounds.margin);
      const z = clamped(performer.z + dz * eased + perpendicular.z * arc, bounds.margin, bounds.depth - bounds.margin);
      samples.push({ x, z, time: timing + (durationMs - timing) * rawT });
    }
    let unresolvedConflicts = 0;
    for (let i = 0; i < samples.length; i++) {
      for (let j = 0; j < initial.length; j++) {
        if (j === index) continue;
        const other = performers[j];
        const time = i / (samples.length - 1);
        const ox = other.x + (other.targetX - other.x) * time;
        const oz = other.z + (other.targetZ - other.z) * time;
        if (Math.hypot(samples[i].x - ox, samples[i].z - oz) < minimumSpacing * 0.75) unresolvedConflicts++;
      }
    }
    return { performerId: performer.id, samples, unresolvedConflicts };
  });
}
