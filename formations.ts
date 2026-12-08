import type { FormationType, Performer, Point2, StageBounds } from "./types";

export type FormationOptions = {
  count: number;
  type: FormationType;
  stage: StageBounds;
  spacing: number;
  center: Point2;
  orientation: number;
  symmetric: boolean;
  groupCount?: number;
};

export function validateFormationOptions(options: FormationOptions) {
  if (!Number.isInteger(options.count) || options.count < 0) throw new Error("Performer count must be a non-negative integer.");
  if (!Number.isFinite(options.spacing) || options.spacing <= 0) throw new Error("Minimum spacing must be positive.");
  if (options.stage.width <= 0 || options.stage.depth <= 0) throw new Error("Stage dimensions must be positive.");
  const limit = options.count === 0 ? 0 : (options.count - 1) * options.spacing;
  if (limit > Math.max(options.stage.width, options.stage.depth) * 10) throw new Error("The requested spacing is impractical for this stage.");
}

export function generateFormationPositions(options: FormationOptions): Point2[] {
  validateFormationOptions(options);
  const { count, type, stage, spacing, center, orientation } = options;
  if (!count) return [];
  const positions: Point2[] = [];
  const angle = orientation * Math.PI / 180;
  const rotate = (p: Point2) => ({
    x: center.x + (p.x - center.x) * Math.cos(angle) - (p.z - center.z) * Math.sin(angle),
    z: center.z + (p.x - center.x) * Math.sin(angle) + (p.z - center.z) * Math.cos(angle),
  });

  const bounded = (p: Point2) => ({
    x: Math.max(stage.margin, Math.min(stage.width - stage.margin, p.x)),
    z: Math.max(stage.margin, Math.min(stage.depth - stage.margin, p.z)),
  });

  if (type === "rows" || type === "columns") {
    const columns = type === "rows" ? Math.ceil(Math.sqrt(count * stage.width / stage.depth)) : 1;
    const rows = type === "columns" ? Math.ceil(Math.sqrt(count * stage.depth / stage.width)) : Math.ceil(count / columns);
    if (type === "columns") {
      const colCount = Math.ceil(count / rows);
      for (let i = 0; i < count; i++) positions.push({ x: center.x + (i % colCount - (colCount - 1) / 2) * spacing, z: center.z + (Math.floor(i / colCount) - (rows - 1) / 2) * spacing });
    } else {
      for (let i = 0; i < count; i++) positions.push({ x: center.x + (i % columns - (columns - 1) / 2) * spacing, z: center.z + (Math.floor(i / columns) - (rows - 1) / 2) * spacing });
    }
  } else if (type === "grid") {
    const cols = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) positions.push({ x: center.x + (i % cols - (cols - 1) / 2) * spacing, z: center.z + (Math.floor(i / cols) - (rows - 1) / 2) * spacing });
  } else if (type === "circle" || type === "concentric-circles") {
    const rings = type === "concentric-circles" ? Math.max(1, Math.ceil(count / 12)) : 1;
    let remaining = count;
    for (let ring = 0; ring < rings && remaining > 0; ring++) {
      const ringCount = ring === rings - 1 ? remaining : Math.min(remaining, Math.ceil(count / rings));
      const radius = spacing * (ring + 1);
      for (let i = 0; i < ringCount; i++) {
        const a = (i / ringCount) * Math.PI * 2;
        positions.push({ x: center.x + Math.cos(a) * radius, z: center.z + Math.sin(a) * radius });
      }
      remaining -= ringCount;
    }
  } else if (type === "arc") {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const a = -Math.PI * 0.75 + t * Math.PI * 1.5;
      positions.push({ x: center.x + Math.cos(a) * spacing * 2.5, z: center.z + Math.sin(a) * spacing * 2.5 });
    }
  } else if (type === "v") {
    for (let i = 0; i < count; i++) {
      const half = Math.floor(count / 2);
      const arm = i % 2 === 0 ? -1 : 1;
      const rank = Math.ceil(i / 2);
      positions.push({ x: center.x + arm * rank * spacing * 0.75, z: center.z - rank * spacing });
    }
  } else if (type === "diagonal" || type === "symmetrical" || type === "asymmetrical") {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      if (type === "symmetrical") {
        const row = i % 2 === 0 ? 0 : 1;
        positions.push({ x: center.x + (t - 0.5) * spacing * (count - 1), z: center.z + (row ? 0.5 : -0.5) * spacing });
      } else if (type === "asymmetrical") {
        positions.push({ x: center.x + (t - 0.5) * spacing * (count - 1), z: center.z + (i * i % 3 - 1) * spacing * 0.35 });
      } else {
        positions.push({ x: center.x + (t - 0.5) * spacing * (count - 1), z: center.z + (t - 0.5) * spacing * (count - 1) });
      }
    }
  } else if (type === "custom" || type === "multi-group") {
    const cols = Math.ceil(Math.sqrt(count));
    for (let i = 0; i < count; i++) positions.push({ x: center.x + (i % cols - (cols - 1) / 2) * spacing, z: center.z + (Math.floor(i / cols) - (Math.ceil(count / cols) - 1) / 2) * spacing });
  }

  return positions.map((p) => bounded(rotate(p)));
}

export function applyFormation(performers: Performer[], options: FormationOptions): Performer[] {
  if (performers.length !== options.count) throw new Error("Performer count does not match the formation.");
  const positions = generateFormationPositions(options);
  const groups = Math.max(1, options.groupCount ?? 1);
  return performers.map((performer, index) => ({
    ...performer,
    targetX: positions[index].x,
    targetZ: positions[index].z,
    groupId: groups > 1 ? `group-${Math.floor(index / Math.ceil(performers.length / groups)) + 1}` : performer.groupId,
  }));
}
