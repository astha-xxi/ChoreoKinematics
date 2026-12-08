import type { Performer, Point2 } from "./types";

export type AssignmentResult = { performers: Performer[]; targetPositions: Point2[]; totalCost: number };

// Square Hungarian (Kuhn-Munkres) assignment in O(n^3).
export function assignPositions(performers: Performer[], targets: Point2[], groupPreserving = true): AssignmentResult {
  if (performers.length !== targets.length) throw new Error("Each performer requires exactly one target position.");
  if (new Set(performers.map((p) => p.id)).size !== performers.length) throw new Error("Performer IDs must be unique.");
  const n = performers.length;
  if (!n) return { performers: [], targetPositions: [], totalCost: 0 };
  const cost = (i: number, j: number) => {
    const dx = performers[i].x - targets[j].x;
    const dz = performers[i].z - targets[j].z;
    let penalty = dx * dx + dz * dz;
    if (groupPreserving && performers[i].groupId && targets[j].groupId && performers[i].groupId !== targets[j].groupId) penalty += 100000;
    return penalty;
  };
  const u = Array(n + 1).fill(0), v = Array(n + 1).fill(0), p = Array(n + 1).fill(0), way = Array(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(n + 1).fill(Infinity), used = Array(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) if (!used[j]) {
        const cur = cost(i0 - 1, j - 1) - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { j1 = j; delta = minv[j]; }
      }
      for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0 !== 0);
  }
  const assignment = Array(n).fill(-1);
  for (let j = 1; j <= n; j++) if (p[j]) assignment[p[j] - 1] = j - 1;
  let totalCost = 0;
  const result = performers.map((performer, i) => {
    const target = targets[assignment[i]];
    totalCost += cost(i, assignment[i]);
    return { ...performer, targetX: target.x, targetZ: target.z };
  });
  return { performers: result, targetPositions: assignment.map((i) => targets[i]), totalCost };
}
