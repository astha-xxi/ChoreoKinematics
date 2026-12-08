export type CoordinateSpace = "world" | "normalized-image" | "legacy-unknown";
export type Point3 = {
  x: number;
  y: number;
  z: number;
  visibility: number;
  presence: number;
  valid: boolean;
};
export type PoseFrame = {
  timestamp: number;
  coordinateSpace: CoordinateSpace;
  landmarks: Point3[];
  imageLandmarks?: Point3[];
};
export type MovementSegment = {
  id: string;
  name: string;
  startMs: number;
  endMs: number;
  description: string;
  notes: string;
};
export type MovementSequence = {
  id: string;
  name: string;
  movementLabel: string;
  description: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  frames: PoseFrame[];
  segments: MovementSegment[];
};
export type ChoreographyProject = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  sequences: MovementSequence[];
};
export type Dancer = { id: string; name: string; x: number; z: number; color: string };
export type Formation = { id: string; name: string; dancers: Dancer[]; updatedAt: number };

export type Point2 = { x: number; z: number; groupId?: string };
export type StageBounds = { width: number; depth: number; margin: number };
export type MovementState = "idle" | "moving" | "yielding" | "transitioning";
export type MovementTiming = {
  startMs: number;
  durationMs: number;
  timingOffsetMs: number;
  speed: number;
};
export type Performer = Dancer & {
  targetX: number;
  targetZ: number;
  orientation: number;
  facingDirection: number;
  movementState: MovementState;
  role: string;
  choreographySegmentId: string | null;
  movementTiming: MovementTiming;
  groupId: string | null;
  trackingConfidence: number | null;
  spacingConstraint: number;
  timingOffsetMs: number;
};
export type FormationType =
  | "rows" | "columns" | "grid" | "diagonal" | "circle" | "concentric-circles"
  | "arc" | "v" | "symmetrical" | "asymmetrical" | "custom" | "multi-group";
