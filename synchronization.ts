import type { Performer } from "./types";

export type SyncStatus = "aligned" | "early" | "late";
export type SyncReading = { performerId: string; intendedMs: number; actualMs: number; errorMs: number; status: SyncStatus };

export function synchronizationReadings(performers: Performer[], timelineMs: number): SyncReading[] {
  return performers.map((performer) => {
    const intended = performer.movementTiming.startMs + performer.movementTiming.timingOffsetMs + performer.timingOffsetMs;
    const actual = timelineMs;
    const error = actual - intended;
    return {
      performerId: performer.id,
      intendedMs: intended,
      actualMs: actual,
      errorMs: error,
      status: Math.abs(error) < 75 ? "aligned" : error < 0 ? "late" : "early",
    };
  });
}
