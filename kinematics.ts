import type { Point3, PoseFrame } from "./types.ts";

export const POSE = {
  NOSE: 0,
  LEFT_EYE: 2, RIGHT_EYE: 5,
  LEFT_EAR: 7, RIGHT_EAR: 8,
  LEFT_SHOULDER: 11, RIGHT_SHOULDER: 12, LEFT_ELBOW: 13, RIGHT_ELBOW: 14,
  LEFT_WRIST: 15, RIGHT_WRIST: 16, LEFT_HIP: 23, RIGHT_HIP: 24,
  LEFT_KNEE: 25, RIGHT_KNEE: 26, LEFT_ANKLE: 27, RIGHT_ANKLE: 28,
  LEFT_HEEL: 29, RIGHT_HEEL: 30, LEFT_FOOT: 31, RIGHT_FOOT: 32
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
type Vector3 = { x: number; y: number; z: number };
const sub = (a: Vector3, b: Vector3): Vector3 => ({ x: a.x-b.x, y: a.y-b.y, z: a.z-b.z });
const dot = (a: Vector3, b: Vector3) => a.x*b.x + a.y*b.y + a.z*b.z;
const norm = (a: Vector3) => Math.sqrt(dot(a,a));
export const DEFAULT_MIN_CONFIDENCE = 0.5;

export function isReliable(point: Point3 | undefined, minConfidence = DEFAULT_MIN_CONFIDENCE): point is Point3 {
  return !!point && point.valid && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    Number.isFinite(point.z) && Math.min(point.visibility, point.presence) >= minConfidence;
}

export function angle(a: Point3, vertex: Point3, c: Point3): number {
  const u = sub(a, vertex), v = sub(c, vertex);
  const denom = norm(u) * norm(v);
  if (!denom || !Number.isFinite(denom)) return Number.NaN;
  return Math.acos(clamp(dot(u,v)/denom, -1, 1)) * 180 / Math.PI;
}

export const ANGLE_JOINTS = {
  leftShoulder: [POSE.LEFT_ELBOW, POSE.LEFT_SHOULDER, POSE.LEFT_HIP],
  rightShoulder: [POSE.RIGHT_ELBOW, POSE.RIGHT_SHOULDER, POSE.RIGHT_HIP],
  leftElbow: [POSE.LEFT_SHOULDER, POSE.LEFT_ELBOW, POSE.LEFT_WRIST],
  rightElbow: [POSE.RIGHT_SHOULDER, POSE.RIGHT_ELBOW, POSE.RIGHT_WRIST],
  leftHip: [POSE.LEFT_SHOULDER, POSE.LEFT_HIP, POSE.LEFT_KNEE],
  rightHip: [POSE.RIGHT_SHOULDER, POSE.RIGHT_HIP, POSE.RIGHT_KNEE],
  leftKnee: [POSE.LEFT_HIP, POSE.LEFT_KNEE, POSE.LEFT_ANKLE],
  rightKnee: [POSE.RIGHT_HIP, POSE.RIGHT_KNEE, POSE.RIGHT_ANKLE],
  leftAnkle: [POSE.LEFT_KNEE, POSE.LEFT_ANKLE, POSE.LEFT_FOOT],
  rightAnkle: [POSE.RIGHT_KNEE, POSE.RIGHT_ANKLE, POSE.RIGHT_FOOT],
} as const;
export type JointName = keyof typeof ANGLE_JOINTS;
export type JointAngles = Partial<Record<JointName, number>>;

export function calculateJointAngles(
  points: Point3[],
  minConfidence = DEFAULT_MIN_CONFIDENCE,
): JointAngles {
  const angles: JointAngles = {};
  for (const [name, [a, vertex, c]] of Object.entries(ANGLE_JOINTS) as [JointName, readonly [number, number, number]][]) {
    const p1 = points[a], p2 = points[vertex], p3 = points[c];
    if (isReliable(p1, minConfidence) && isReliable(p2, minConfidence) && isReliable(p3, minConfidence)) {
      const value = angle(p1, p2, p3);
      if (Number.isFinite(value)) angles[name] = value;
    }
  }
  return angles;
}

export function jointMetrics(points: Point3[], minConfidence = DEFAULT_MIN_CONFIDENCE) {
  if (points.length < 33) return null;
  const angles = calculateJointAngles(points, minConfidence);
  const { leftKnee, rightKnee, leftElbow, rightElbow } = angles;
  const required = [POSE.LEFT_HIP, POSE.RIGHT_HIP, POSE.LEFT_SHOULDER, POSE.RIGHT_SHOULDER, POSE.LEFT_ANKLE, POSE.RIGHT_ANKLE];
  if (required.some((index) => !isReliable(points[index], minConfidence))) return null;
  const leftKneeValue = leftKnee ?? Number.NaN, rightKneeValue = rightKnee ?? Number.NaN;
  const leftElbowValue = leftElbow ?? Number.NaN, rightElbowValue = rightElbow ?? Number.NaN;
  const hipMid = midpoint(points[POSE.LEFT_HIP], points[POSE.RIGHT_HIP]);
  const shoulderMid = midpoint(points[POSE.LEFT_SHOULDER], points[POSE.RIGHT_SHOULDER]);
  const ankleMid = midpoint(points[POSE.LEFT_ANKLE], points[POSE.RIGHT_ANKLE]);
  const shoulderTilt = Math.atan2(points[POSE.RIGHT_SHOULDER].y-points[POSE.LEFT_SHOULDER].y,
    points[POSE.RIGHT_SHOULDER].x-points[POSE.LEFT_SHOULDER].x) * 180 / Math.PI;
  const hipTilt = Math.atan2(points[POSE.RIGHT_HIP].y-points[POSE.LEFT_HIP].y,
    points[POSE.RIGHT_HIP].x-points[POSE.LEFT_HIP].x) * 180 / Math.PI;
  const com = { x: hipMid.x*.55 + shoulderMid.x*.3 + ankleMid.x*.15,
    y: hipMid.y*.55 + shoulderMid.y*.3 + ankleMid.y*.15,
    z: hipMid.z*.55 + shoulderMid.z*.3 + ankleMid.z*.15 };
  const supportCenter = midpoint(points[POSE.LEFT_ANKLE], points[POSE.RIGHT_ANKLE]);
  const stabilityProxy = Math.hypot(com.x-supportCenter.x, com.z-supportCenter.z);
  return { ...angles, leftKnee: leftKneeValue, rightKnee: rightKneeValue, leftElbow: leftElbowValue, rightElbow: rightElbowValue, shoulderTilt, hipTilt, stabilityProxy, com,
    leftExtension: isReliable(points[POSE.LEFT_WRIST], minConfidence)
      ? Math.abs(points[POSE.LEFT_WRIST].y-points[POSE.LEFT_HIP].y) : Number.NaN,
    rightExtension: isReliable(points[POSE.RIGHT_WRIST], minConfidence)
      ? Math.abs(points[POSE.RIGHT_WRIST].y-points[POSE.RIGHT_HIP].y) : Number.NaN };
}
function midpoint(a: Point3,b: Point3): Vector3 { return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2}; }

// Local polynomial least-squares smoother. A compact quadratic fit is evaluated at
// the center sample; edge windows are shortened. This reduces jitter without
// introducing the lag of a moving average.
function solve3(m: number[][], b: number[]): number[] {
  const a = m.map((r,i)=>[...r,b[i]]);
  for(let i=0;i<3;i++){
    let pivot=i; for(let r=i+1;r<3;r++) if(Math.abs(a[r][i])>Math.abs(a[pivot][i])) pivot=r;
    [a[i],a[pivot]]=[a[pivot],a[i]];
    const d=a[i][i] || 1e-9; for(let j=i;j<4;j++) a[i][j]/=d;
    for(let r=0;r<3;r++) if(r!==i){const f=a[r][i];for(let j=i;j<4;j++)a[r][j]-=f*a[i][j];}
  }
  return [a[0][3],a[1][3],a[2][3]];
}
export function smoothFrames(frames: PoseFrame[], windowSize=5, minConfidence=DEFAULT_MIN_CONFIDENCE): PoseFrame[] {
  if(frames.length<3 || windowSize<3) return frames;
  const half=Math.floor(windowSize/2);
  const smoothSet = (
    frameIndex: number,
    landmarks: Point3[],
    selectLandmarks: (frame: PoseFrame) => Point3[] | undefined,
  ) => landmarks.map((point,k)=>{
      if (!isReliable(point, minConfidence)) return point;
      const start=Math.max(0,frameIndex-half), end=Math.min(frames.length-1,frameIndex+half);
      const samples=frames.slice(start,end+1)
        .flatMap((f) => {
          const sample = selectLandmarks(f)?.[k];
          return isReliable(sample, minConfidence)
            ? [{ t: (f.timestamp - frames[frameIndex].timestamp) / 1000, p: sample }]
            : [];
        });
      if (samples.length < 3 || new Set(samples.map(({t})=>t)).size < 3) return point;
      const timeScale = Math.max(...samples.map(({t})=>Math.abs(t)), 1e-12);
      samples.forEach((sample) => { sample.t /= timeScale; });
      const fit=(axis:"x"|"y"|"z")=>{
        let s0=0,s1=0,s2=0,s3=0,s4=0,b0=0,b1=0,b2=0;
        samples.forEach(({t,p})=>{const v=p[axis];s0++;s1+=t;s2+=t*t;s3+=t*t*t;s4+=t*t*t*t;b0+=v;b1+=t*v;b2+=t*t*v;});
        const c=solve3([[s0,s1,s2],[s1,s2,s3],[s2,s3,s4]],[b0,b1,b2]);
        return c[0];
      };
      return {...point,x:fit("x"),y:fit("y"),z:fit("z")};
    });
  return frames.map((frame, index) => ({
    ...frame,
    landmarks: smoothSet(index, frame.landmarks, (item) => item.landmarks),
    ...(frame.imageLandmarks
      ? { imageLandmarks: smoothSet(index, frame.imageLandmarks, (item) => item.imageLandmarks) }
      : {}),
  }));
}
export function angularVelocity(previous: number|undefined, current: number, dtMs: number) {
  return previous===undefined || dtMs<=0 || !Number.isFinite(current) || !Number.isFinite(previous) ? Number.NaN : (current-previous)/(dtMs/1000);
}
export function angularAcceleration(previousVelocity: number|undefined, currentVelocity: number, dtMs: number) {
  return previousVelocity===undefined || dtMs<=0 || !Number.isFinite(currentVelocity) || !Number.isFinite(previousVelocity) ?
    Number.NaN : (currentVelocity-previousVelocity)/(dtMs/1000);
}
