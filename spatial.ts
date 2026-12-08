import type { Dancer, Performer, Point2 } from "./types";

export type SpatialConflict = { a: string; b: string; distance: number; kind: "current" | "static" | "predicted" };

export class SpatialHash {
  private readonly cellSize: number;
  private readonly cells = new Map<string, Point2[]>();
  constructor(cellSize = 1) { this.cellSize = Math.max(0.01, cellSize); }
  private key(x: number, z: number) { return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`; }
  clear() { this.cells.clear(); }
  insert(point: Point2 & { id?: string }) {
    const key = this.key(point.x, point.z);
    const values = this.cells.get(key);
    if (values) values.push(point); else this.cells.set(key, [point]);
  }
  neighbors(point: Point2): Point2[] {
    const cx = Math.floor(point.x / this.cellSize), cz = Math.floor(point.z / this.cellSize);
    const result: Point2[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const values = this.cells.get(`${cx + dx},${cz + dz}`);
      if (values) result.push(...values);
    }
    return result;
  }
}

export function analyzeSpacing(performers: Dancer[] | Performer[], minimum = 0.9, kind: SpatialConflict["kind"] = "current"): SpatialConflict[] {
  const hash = new SpatialHash(Math.max(minimum, 0.1));
  const conflicts: SpatialConflict[] = [];
  const points = performers.map((p) => ({ id: p.id, x: p.x, z: p.z }));
  points.forEach((p) => hash.insert(p));
  for (const point of points) {
    for (const other of hash.neighbors(point) as Array<Point2 & { id?: string }>) {
      if (!other.id || point.id >= other.id) continue;
      const distance = Math.hypot(point.x - other.x, point.z - other.z);
      if (distance < minimum) conflicts.push({ a: point.id, b: other.id, distance, kind });
    }
  }
  return conflicts;
}

export function stageUtilization(performers: Performer[], width: number, depth: number) {
  if (!performers.length) return 0;
  const hash = new SpatialHash(1);
  performers.forEach((p) => hash.insert({ x: p.x, z: p.z }));
  return hash["cells"].size / Math.max(1, Math.ceil(width) * Math.ceil(depth));
}
