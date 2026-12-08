import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Download, Pause, Play, Plus, Save, Upload } from "lucide-react";
import StageView from "./StageView";
import type { ComparisonFeatures, ComparisonResult } from "./comparison";
import {
  ANGLE_JOINTS,
  calculateJointAngles,
  isReliable,
  type JointName,
} from "./kinematics";
import {
  comparisonExport,
  downloadText,
  jointAnglesCsv,
  landmarkTrajectoriesCsv,
  sequenceExport,
} from "./dataExport";
import { loadProjects, saveProjects, saveSequence } from "./storage";
import { normalizePoseFrames } from "./frameData";
import type { ChoreographyProject, MovementSegment, MovementSequence, PoseFrame } from "./types";

const JOINT_LABELS: Record<JointName, string> = {
  leftShoulder: "Left shoulder",
  rightShoulder: "Right shoulder",
  leftElbow: "Left elbow",
  rightElbow: "Right elbow",
  leftHip: "Left hip",
  rightHip: "Right hip",
  leftKnee: "Left knee",
  rightKnee: "Right knee",
  leftAnkle: "Left ankle",
  rightAnkle: "Right ankle",
};
const DEFAULT_FEATURES: ComparisonFeatures = {
  jointAngles: ["leftKnee", "rightKnee"],
  angularVelocities: [],
  angularAccelerations: [],
  landmarkTrajectories: [],
};
const LANDMARK_LABELS = [
  "Nose", "Left eye inner", "Left eye", "Left eye outer", "Right eye inner", "Right eye",
  "Right eye outer", "Left ear", "Right ear", "Mouth left", "Mouth right", "Left shoulder",
  "Right shoulder", "Left elbow", "Right elbow", "Left wrist", "Right wrist", "Left pinky",
  "Right pinky", "Left index", "Right index", "Left thumb", "Right thumb", "Left hip",
  "Right hip", "Left knee", "Right knee", "Left ankle", "Right ankle", "Left heel",
  "Right heel", "Left foot index", "Right foot index",
];
const BODY_LANDMARKS = [0, 11, 12, 15, 16, 23, 24, 27, 28];
const EXPORT_METADATA = {
  exportedAt: "",
  units: {
    angle: "degrees" as const,
    angularVelocity: "degrees/second" as const,
    angularAcceleration: "degrees/second^2" as const,
    timestamp: "milliseconds since Unix epoch" as const,
  },
  coordinateConvention: "MediaPipe world landmarks in meters (estimated) when available; otherwise normalized image x/y and model-relative z. Image landmarks are preserved separately when available.",
};

function newProject(name: string): ChoreographyProject {
  const now = Date.now();
  return { id: crypto.randomUUID(), name, createdAt: now, updatedAt: now, sequences: [] };
}

function validFrames(value: unknown): value is PoseFrame[] {
  try { return normalizePoseFrames(value).length > 0; }
  catch { return false; }
}
function hasReliablePose(frames: PoseFrame[]) {
  return frames.some((frame) => frame.landmarks.some((point) => isReliable(point)));
}

function clock(milliseconds: number): string {
  const total = Math.max(0, milliseconds) / 1000;
  return `${Math.floor(total / 60).toString().padStart(2, "0")}:${(total % 60).toFixed(2).padStart(5, "0")}`;
}

function nearestFrameIndex(frames: PoseFrame[], elapsedMs: number): number {
  if (!frames.length) return 0;
  const target = frames[0].timestamp + elapsedMs;
  let low = 0, high = frames.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].timestamp < target) low = mid + 1;
    else high = mid;
  }
  if (low > 0 && Math.abs(frames[low - 1].timestamp - target) < Math.abs(frames[low].timestamp - target)) return low - 1;
  return low;
}

function jointConfidence(frame: PoseFrame | undefined, joint: JointName): number | null {
  if (!frame) return null;
  const points = ANGLE_JOINTS[joint].map((index) => frame.landmarks[index]);
  if (points.some((point) => !point?.valid)) return 0;
  return Math.min(...points.map((point) => Math.min(point.visibility, point.presence)));
}

export default function MovementAnalysis({ frames, theme, highContrast }: {
  frames: PoseFrame[];
  theme: "temple" | "rehearsal";
  highContrast: boolean;
}) {
  const [projectState, setProjectState] = useState<{ projects: ChoreographyProject[]; error: string }>(() => {
    try { return { projects: loadProjects(), error: "" }; }
    catch (error) { return { projects: [], error: error instanceof Error ? error.message : String(error) }; }
  });
  const [projectName, setProjectName] = useState("New choreography");
  const [projectId, setProjectId] = useState(() => projectState.projects[0]?.id ?? "");
  const [sequenceId, setSequenceId] = useState("");
  const [sequenceName, setSequenceName] = useState("New movement");
  const [movementLabel, setMovementLabel] = useState("");
  const [description, setDescription] = useState("");
  const [rehearsalNotes, setRehearsalNotes] = useState("");
  const [segmentName, setSegmentName] = useState("");
  const [segmentDescription, setSegmentDescription] = useState("");
  const [segmentNotes, setSegmentNotes] = useState("");
  const [segmentStart, setSegmentStart] = useState("0");
  const [segmentEnd, setSegmentEnd] = useState("1");
  const [featureSelection, setFeatureSelection] = useState<ComparisonFeatures>(DEFAULT_FEATURES);
  const [minConfidence, setMinConfidence] = useState(0.5);
  const [smoothingWindow, setSmoothingWindow] = useState(5);
  const [includeVelocity, setIncludeVelocity] = useState(false);
  const [includeAcceleration, setIncludeAcceleration] = useState(false);
  const [landmarkSelection, setLandmarkSelection] = useState<number[]>([]);
  const [selectedJoint, setSelectedJoint] = useState<JointName>("leftKnee");
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [comparisonData, setComparisonData] = useState<{
    reference: MovementSequence;
    performer: PoseFrame[];
  } | null>(null);
  const [comparisonError, setComparisonError] = useState("");
  const [comparisonPending, setComparisonPending] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [message, setMessage] = useState("");
  const [comparisonRequest, setComparisonRequest] = useState<{
    referenceFrames: PoseFrame[];
    performerFrames: PoseFrame[];
    options: { features: ComparisonFeatures; minConfidence: number; smoothingWindow: number };
  } | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const requestId = useRef(0);

  const clearComparison = () => {
    requestId.current++;
    setComparison(null);
    setComparisonData(null);
    setComparisonRequest(null);
    setComparisonPending(false);
    setComparisonError("");
  };
  const project = projectState.projects.find((item) => item.id === projectId);
  const selectedSequence = project?.sequences.find((item) => item.id === sequenceId) ?? project?.sequences[0];
  const referenceFrames = selectedSequence?.frames ?? [];
  const playbackFrames = comparison && comparisonData ? comparisonData.performer : frames;
  const durationMs = playbackFrames.length > 1
    ? playbackFrames[playbackFrames.length - 1].timestamp - playbackFrames[0].timestamp
    : 0;
  const currentPerformerIndex = nearestFrameIndex(playbackFrames, currentTimeMs);
  const currentPerformerFrame = playbackFrames[currentPerformerIndex];
  const currentPathPoint = comparison?.alignmentPath.reduce<(typeof comparison.alignmentPath)[number] | null>(
    (nearest, point) => point.performerIndex === currentPerformerIndex
      ? point
      : nearest,
    null,
  ) ?? comparison?.alignmentPath.reduce<(typeof comparison.alignmentPath)[number] | null>(
    (nearest, point) => !nearest || Math.abs(point.performerIndex - currentPerformerIndex) <
      Math.abs(nearest.performerIndex - currentPerformerIndex) ? point : nearest,
    null,
  );
  const currentReferenceIndex = currentPathPoint?.referenceIndex ??
    nearestFrameIndex(referenceFrames, durationMs && referenceFrames.length ? (currentTimeMs / durationMs) *
      Math.max(0, referenceFrames[referenceFrames.length - 1].timestamp - referenceFrames[0].timestamp) : 0);
  const currentReferenceFrame = referenceFrames[currentReferenceIndex];
  const comparisonFeatures = useMemo<ComparisonFeatures>(() => ({
    jointAngles: featureSelection.jointAngles,
    angularVelocities: includeVelocity ? featureSelection.jointAngles : [],
    angularAccelerations: includeAcceleration ? featureSelection.jointAngles : [],
    landmarkTrajectories: landmarkSelection,
  }), [featureSelection.jointAngles, includeVelocity, includeAcceleration, landmarkSelection]);
  const performerAngles = useMemo(() => currentPerformerFrame
    ? calculateJointAngles(currentPerformerFrame.landmarks, minConfidence)
    : {}, [currentPerformerFrame, minConfidence]);
  const referenceAngles = useMemo(() => currentReferenceFrame
    ? calculateJointAngles(currentReferenceFrame.landmarks, minConfidence)
    : {}, [currentReferenceFrame, minConfidence]);
  const alignedDifference = performerAngles[selectedJoint] !== undefined && referenceAngles[selectedJoint] !== undefined
    ? performerAngles[selectedJoint]! - referenceAngles[selectedJoint]!
    : null;
  const performerJointConfidence = jointConfidence(currentPerformerFrame, selectedJoint);
  const referenceJointConfidence = jointConfidence(currentReferenceFrame, selectedJoint);
  const confidence = currentPerformerFrame
    ? currentPerformerFrame.landmarks.filter((point) => isReliable(point, minConfidence)).length / 33
    : 0;
  const imagePoints = currentPerformerFrame?.imageLandmarks;
  const missingBodyPoints = imagePoints
    ? BODY_LANDMARKS.filter((index) => !isReliable(imagePoints[index], minConfidence))
    : [];
  const reliableImageBodyPoints = imagePoints
    ? BODY_LANDMARKS.map((index) => imagePoints[index]).filter((point) => isReliable(point, minConfidence))
    : [];
  const imageWidth = reliableImageBodyPoints.length
    ? Math.max(...reliableImageBodyPoints.map((point) => point.x)) -
      Math.min(...reliableImageBodyPoints.map((point) => point.x))
    : 0;
  const imageHeight = reliableImageBodyPoints.length
    ? Math.max(...reliableImageBodyPoints.map((point) => point.y)) -
      Math.min(...reliableImageBodyPoints.map((point) => point.y))
    : 0;
  const frameEdges = imagePoints
    ? BODY_LANDMARKS.some((index) => {
      const point = imagePoints[index];
      return isReliable(point, minConfidence) &&
        (point.x < 0.03 || point.x > 0.97 || point.y < 0.03 || point.y > 0.97);
    })
    : false;
  const selectedContributor = currentPathPoint?.topContributors
    .filter((item) => item.feature.includes(selectedJoint));

  useEffect(() => {
    const worker = new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<{
      id: number;
      result?: ComparisonResult;
      error?: string;
    }>) => {
      if (event.data.id !== requestId.current) return;
      setComparisonPending(false);
      if (event.data.error) {
        setComparisonError(event.data.error);
        setComparison(null);
      } else {
        setComparisonError("");
        setComparison(event.data.result ?? null);
      }
    };
    worker.onerror = (event) => {
      setComparisonPending(false);
      setComparisonError(`Analysis worker failed: ${event.message}`);
    };
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!comparisonRequest || !workerRef.current) return;
    const id = ++requestId.current;
    setComparisonPending(true);
    setComparisonError("");
    workerRef.current.postMessage({
      id,
      reference: comparisonRequest.referenceFrames,
      performer: comparisonRequest.performerFrames,
      options: comparisonRequest.options,
    });
  }, [comparisonRequest]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setCurrentTimeMs((time) => {
        if (time + 50 >= durationMs) {
          setIsPlaying(false);
          return durationMs;
        }
        return time + 50;
      });
    }, 50);
    return () => window.clearInterval(timer);
  }, [isPlaying, durationMs]);

  useEffect(() => {
    setCurrentTimeMs((time) => Math.min(time, durationMs));
  }, [durationMs]);

  const updateProjects = (next: ChoreographyProject[]) => {
    try {
      saveProjects(next);
      setProjectState({ projects: next, error: "" });
      setMessage("Saved locally in this browser.");
      return true;
    } catch (error) {
      setProjectState((state) => ({
        ...state,
        error: error instanceof Error ? error.message : String(error),
      }));
      return false;
    }
  };

  const persistSequence = (next: MovementSequence) => {
    clearComparison();
    try {
      saveSequence(projectId, next);
      const projects = loadProjects();
      setProjectState({ projects, error: "" });
      setSequenceId(next.id);
      setMessage("Movement sequence saved locally.");
    } catch (error) {
      setProjectState((state) => ({
        ...state,
        error: error instanceof Error ? error.message : String(error),
      }));
    }
  };

  const createProject = () => {
    if (!projectName.trim()) return setMessage("Enter a project name.");
    const next = newProject(projectName.trim());
    if (!updateProjects([...projectState.projects, next])) return;
    clearComparison();
    setProjectId(next.id);
    setSequenceId("");
    setProjectName("");
  };

  const saveReference = () => {
    if (!projectId) return setMessage("Create or select a choreography project first.");
    if (!validFrames(frames) || !hasReliablePose(frames)) return setMessage("Capture visible, reliable pose landmarks before saving a reference.");
    const now = Date.now();
    persistSequence({
      id: crypto.randomUUID(),
      name: sequenceName.trim() || "Untitled movement",
      movementLabel: movementLabel.trim(),
      description: description.trim(),
      notes: rehearsalNotes.trim(),
      createdAt: now,
      updatedAt: now,
      frames,
      segments: [],
    });
  };

  const createSequence = () => {
    if (!projectId) return setMessage("Create or select a choreography project first.");
    const now = Date.now();
    persistSequence({
      id: crypto.randomUUID(),
      name: sequenceName.trim() || "Untitled movement",
      movementLabel: movementLabel.trim(),
      description: description.trim(),
      notes: rehearsalNotes.trim(),
      createdAt: now,
      updatedAt: now,
      frames: [],
      segments: [],
    });
  };

  const updateReferenceFromCapture = () => {
    if (!selectedSequence) return setMessage("Create or select a movement sequence first.");
    if (!validFrames(frames) || !hasReliablePose(frames)) return setMessage("Capture visible, reliable pose landmarks before updating this reference.");
    persistSequence({ ...selectedSequence, frames: frames.slice(), updatedAt: Date.now() });
  };

  const saveDetails = () => {
    if (!selectedSequence) return setMessage("Select or capture a movement before saving its details.");
    persistSequence({
      ...selectedSequence,
      name: sequenceName.trim() || "Untitled movement",
      movementLabel: movementLabel.trim(),
      description: description.trim(),
      notes: rehearsalNotes.trim(),
      updatedAt: Date.now(),
    });
  };

  const addSegment = () => {
    if (!selectedSequence) return setMessage("Select a reference movement before adding a segment.");
    if (!selectedSequence.frames.length) return setMessage("Capture reference frames before adding timed segments.");
    const startMs = Number(segmentStart) * 1000;
    const endMs = Number(segmentEnd) * 1000;
    const sequenceDuration = selectedSequence.frames[selectedSequence.frames.length - 1].timestamp - selectedSequence.frames[0].timestamp;
    if (!segmentName.trim() || !Number.isFinite(startMs) || !Number.isFinite(endMs) ||
        startMs < 0 || endMs <= startMs || endMs > sequenceDuration) {
      return setMessage("Enter a segment name and valid start/end times within the reference duration.");
    }
    const segment: MovementSegment = {
      id: crypto.randomUUID(),
      name: segmentName.trim(),
      startMs,
      endMs,
      description: segmentDescription.trim(),
      notes: segmentNotes.trim(),
    };
    persistSequence({
      ...selectedSequence,
      segments: [...selectedSequence.segments, segment].sort((a, b) => a.startMs - b.startMs),
      updatedAt: Date.now(),
    });
    setSegmentName("");
  };

  const importReference = async (file?: File) => {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const wrapper = parsed as { sequence?: Partial<MovementSequence>; format?: string; frames?: unknown };
      const candidate = wrapper.sequence ?? parsed as Partial<MovementSequence>;
      const importedFrames = candidate.frames ?? wrapper.frames;
      if (!validFrames(importedFrames)) throw new Error("The file contains no valid pose frames.");
      const now = Date.now();
      const sequence: MovementSequence = {
        id: typeof candidate.id === "string" ? candidate.id : crypto.randomUUID(),
        name: typeof candidate.name === "string" ? candidate.name : file.name.replace(/\.json$/i, ""),
        movementLabel: typeof candidate.movementLabel === "string" ? candidate.movementLabel : "",
        description: typeof candidate.description === "string" ? candidate.description : "",
        notes: typeof candidate.notes === "string" ? candidate.notes : "",
        createdAt: typeof candidate.createdAt === "number" ? candidate.createdAt : now,
        updatedAt: now,
        frames: normalizePoseFrames(importedFrames),
        segments: Array.isArray(candidate.segments) ? candidate.segments : [],
      };
      if (!projectId) {
        setMessage("Create a choreography project before importing a reference.");
        return;
      }
      persistSequence(sequence);
      setMessage(`Imported “${sequence.name}” locally.`);
    } catch (error) {
      setMessage(`Reference import failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const downloadSequence = () => {
    if (!selectedSequence) return;
    downloadText(`${selectedSequence.name.replace(/[^a-z0-9-_]+/gi, "-")}.json`,
      JSON.stringify(sequenceExport(selectedSequence, {
        ...EXPORT_METADATA,
        exportedAt: new Date().toISOString(),
        selectedFeatures: comparison?.selectedFeatures,
        smoothingWindow,
        confidenceThreshold: minConfidence,
      }), null, 2), "application/json");
  };

  const downloadComparison = () => {
    if (!comparison || !comparisonData) return;
    const data = comparisonExport(comparisonData.reference, comparisonData.performer, comparison, {
      ...EXPORT_METADATA,
      exportedAt: new Date().toISOString(),
    });
    downloadText("choreokinematics-comparison.json", JSON.stringify(data, null, 2), "application/json");
  };

  const toggleJoint = (joint: JointName) => {
    clearComparison();
    setFeatureSelection((selection) => ({
      ...selection,
      jointAngles: selection.jointAngles.includes(joint)
        ? selection.jointAngles.filter((item) => item !== joint)
        : [...selection.jointAngles, joint],
    }));
  };

  const selectReference = (id: string) => {
    setSequenceId(id);
    clearComparison();
    const sequence = project?.sequences.find((item) => item.id === id);
    if (sequence) {
      setSequenceName(sequence.name);
      setMovementLabel(sequence.movementLabel);
      setDescription(sequence.description);
      setRehearsalNotes(sequence.notes);
    }
  };

  const runComparison = () => {
    if (!selectedSequence) return setMessage("Select a reference movement first.");
    if (!validFrames(selectedSequence.frames)) return setMessage("The selected reference has no valid captured frames.");
    if (!frames.length) return setMessage("Capture a performer sequence before comparing.");
    setMessage("");
    requestId.current++;
    setComparison(null);
    const performerFrames = frames.slice();
    setComparisonData({ reference: selectedSequence, performer: performerFrames });
    setComparisonRequest({
      referenceFrames: selectedSequence.frames,
      performerFrames,
      options: { features: comparisonFeatures, minConfidence, smoothingWindow },
    });
  };

  return <section className="workspace analysis-workspace">
    <div className="section-heading">
      <div><span className="eyebrow">02 / TEMPORAL MOVEMENT STUDY</span><h2>Movement analysis</h2></div>
      <span className="tiny-tag">MULTIVARIATE DTW · LOCAL ONLY</span>
    </div>
    <div className="analysis-layout">
      <div className="analysis-main">
        <div className="analysis-view-grid">
          <div className="panel"><div className="panel-head"><span>REFERENCE MOVEMENT</span><span className="tiny-tag">{selectedSequence?.movementLabel || "CUSTOM LABEL"}</span></div>
            {currentReferenceFrame
              ? <StageView landmarks={currentReferenceFrame.landmarks} dancers={[]} mode="pose" coordinateSpace={currentReferenceFrame.coordinateSpace} theme={theme} highContrast={highContrast}/>
              : <div className="analysis-empty">Select or save a reference movement to inspect its pose.</div>}
            <div className="view-foot">{selectedSequence?.name ?? "No movement selected"} · {selectedSequence ? `${selectedSequence.frames.length} captured frames` : "Reference data stays in browser storage"}</div>
          </div>
          <div className="panel"><div className="panel-head"><span>PERFORMER MOVEMENT</span><span className={confidence >= 0.75 ? "tiny-tag" : "warning-tag"}>{Math.round(confidence * 100)}% TRACKED</span></div>
            {currentPerformerFrame
              ? <StageView landmarks={currentPerformerFrame.landmarks} dancers={[]} mode="pose" coordinateSpace={currentPerformerFrame.coordinateSpace} theme={theme} highContrast={highContrast}/>
              : <div className="analysis-empty">Capture movement in Technique Lab, then return here to compare.</div>}
            <div className="view-foot">{currentPerformerFrame?.coordinateSpace === "world" ? "Estimated MediaPipe world landmarks (m)" : currentPerformerFrame?.coordinateSpace === "normalized-image" ? "Normalized image coordinates · not metric 3D" : "Legacy import · coordinate convention unknown"}</div>
          </div>
        </div>

        <div className="panel timeline-panel">
          <div className="timeline-toolbar">
            <div className="panel-head"><span><Activity size={14}/> SYNCHRONIZED TIMELINE</span><span>{clock(currentTimeMs)} / {clock(durationMs)}</span></div>
            <div className="timeline-controls">
              <button className="secondary" onClick={() => setIsPlaying((playing) => !playing)} disabled={!frames.length || durationMs <= 0} aria-label={isPlaying ? "Pause movement replay" : "Play movement replay"}>
                {isPlaying ? <Pause size={14}/> : <Play size={14}/>} {isPlaying ? "Pause" : "Play"}
              </button>
              <input aria-label="Scrub synchronized playback" type="range" min="0" max={Math.max(1, durationMs)} step="20" value={currentTimeMs}
                onChange={(event) => setCurrentTimeMs(Number(event.target.value))} disabled={!frames.length}/>
              <span className="tiny-tag">PERFORMER TIME</span>
            </div>
            {selectedSequence?.segments.length ? <div className="segment-jumps">{selectedSequence.segments.map((segment) =>
              <button className="secondary" key={segment.id} onClick={() => {
                const referenceIndex = nearestFrameIndex(referenceFrames, segment.startMs);
                const point = comparison?.alignmentPath.reduce<(typeof comparison.alignmentPath)[number] | null>(
                  (nearest, item) => !nearest || Math.abs(item.referenceIndex - referenceIndex) <
                    Math.abs(nearest.referenceIndex - referenceIndex) ? item : nearest,
                  null,
                );
                const performerIndex = point?.performerIndex ?? nearestFrameIndex(playbackFrames,
                  durationMs && referenceFrames.length
                    ? (segment.startMs / (referenceFrames[referenceFrames.length - 1].timestamp - referenceFrames[0].timestamp)) * durationMs
                    : 0);
                setCurrentTimeMs(Math.max(0, playbackFrames[performerIndex]?.timestamp - playbackFrames[0]?.timestamp || 0));
              }}>{segment.name} · {clock(segment.startMs)}</button>)}</div> : null}
          </div>
          <div className="comparison-chart" aria-label="Local comparison cost over aligned movement frames">
            {comparison?.localCosts.length ? <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" aria-label="Local normalized comparison costs">
              <line x1="0" y1="96" x2="1000" y2="96"/>
              <polyline points={comparison.localCosts.map((value, index) =>
                `${comparison.localCosts.length < 2 ? 0 : index * 1000 / (comparison.localCosts.length - 1)},${94 - 82 * Math.min(1, value / Math.max(1, ...comparison.localCosts))}`).join(" ")}/>
            </svg> : <div className="chart-empty">Run a comparison to see frame-level normalized local costs.</div>}
          </div>
          <p className="note">The plot is normalized local feature difference along the selected DTW path, not a quality or correctness score.</p>
        </div>

        <div className="panel joint-detail">
          <div className="panel-head"><span>JOINT-LEVEL INSPECTION</span><span className="tiny-tag">{currentPathPoint ? `ALIGNMENT ${currentPathPoint.referenceIndex + 1} ↔ ${currentPathPoint.performerIndex + 1}` : "NO ALIGNMENT"}</span></div>
          <div className="joint-detail-grid">
            <label className="field-label">Joint <select value={selectedJoint} onChange={(event) => setSelectedJoint(event.target.value as JointName)}>{Object.keys(ANGLE_JOINTS).map((joint) => <option key={joint} value={joint}>{JOINT_LABELS[joint as JointName]}</option>)}</select></label>
            <div className="measurement"><span>Reference</span><strong>{referenceAngles[selectedJoint]?.toFixed(1) ?? "—"}°</strong></div>
            <div className="measurement"><span>Performer</span><strong>{performerAngles[selectedJoint]?.toFixed(1) ?? "—"}°</strong></div>
            <div className="measurement"><span>Performer − reference</span><strong>{alignedDifference === null ? "—" : `${alignedDifference > 0 ? "+" : ""}${alignedDifference.toFixed(1)}°`}</strong></div>
          </div>
          <div className="quality-indicators">
            <span>Tracked landmarks: {currentPerformerFrame ? `${currentPerformerFrame.landmarks.filter((point) => isReliable(point, minConfidence)).length}/33` : "—"}</span>
            <span>Selected-joint confidence: {referenceJointConfidence === null ? "—" : `${Math.round(referenceJointConfidence * 100)}% reference`} / {performerJointConfidence === null ? "—" : `${Math.round(performerJointConfidence * 100)}% performer`}</span>
            <span>Image framing: {imagePoints ? (frameEdges ? "near frame edge" : "body points within frame") : "2D frame check unavailable"}</span>
            <span>Local alignment cost: {currentPathPoint?.localCost.toFixed(3) ?? "—"}</span>
            <span>Joint contribution: {selectedContributor?.[0]?.normalizedDifference.toFixed(3) ?? "not selected / unavailable"}</span>
          </div>
          {currentPathPoint?.topContributors.length ? <div className="contributor-list">
            <span className="field-label">Largest local normalized differences</span>
            {currentPathPoint.topContributors.map((contributor) =>
              <div className="contributor" key={contributor.feature}>
                <span>{contributor.feature}</span><strong>{contributor.normalizedDifference.toFixed(3)}</strong>
                <i style={{ width: `${Math.min(100, 100 * contributor.normalizedDifference / Math.max(0.001, currentPathPoint.topContributors[0].normalizedDifference))}%` }}/>
              </div>)}
          </div> : null}
          {confidence < 0.65 && currentPerformerFrame && <p className="warning-line">Low tracking coverage: improve lighting, move occluded limbs into view, and keep the full body inside the camera frame.</p>}
          {frameEdges && <p className="warning-line">One or more tracked body landmarks approach the image boundary. Step back or reframe before interpreting the measurements.</p>}
          {missingBodyPoints.length > 0 && imagePoints && <p className="warning-line">Incomplete body visibility: {missingBodyPoints.map((index) => LANDMARK_LABELS[index]).join(", ")} are not reliably visible. Reposition the camera or dancer.</p>}
          {imagePoints && reliableImageBodyPoints.length >= 5 && imageWidth < 0.12 && imageHeight < 0.2 &&
            <p className="warning-line">The tracked body occupies a small part of the image. Move the camera closer or zoom appropriately while retaining the whole body in frame.</p>}
        </div>
      </div>

      <aside className="analysis-sidebar">
        <div className="panel"><div className="panel-head"><span>CHOREOGRAPHY PROJECT</span></div>
          <label className="field-label" htmlFor="project-select">Project</label>
          <select id="project-select" value={projectId} onChange={(event) => { setProjectId(event.target.value); setSequenceId(""); clearComparison(); }}>
            <option value="">Select a project</option>{projectState.projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <div className="field-inline"><input aria-label="New project name" value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="New project name"/><button className="secondary icon-button" onClick={createProject} aria-label="Create project"><Plus size={14}/></button></div>
          {projectState.error && <p className="error-text">{projectState.error}</p>}
        </div>

        <div className="panel"><div className="panel-head"><span>REFERENCE AUTHORING</span></div>
          <label className="field-label" htmlFor="sequence-select">Movement sequence</label>
          <select id="sequence-select" value={selectedSequence?.id ?? ""} onChange={(event) => selectReference(event.target.value)}>
            <option value="">No saved movement</option>{project?.sequences.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <label className="field-label" htmlFor="movement-name">Sequence name</label><input id="movement-name" value={sequenceName} onChange={(event) => setSequenceName(event.target.value)}/>
          <label className="field-label" htmlFor="movement-label">Movement label / vocabulary</label><input id="movement-label" value={movementLabel} onChange={(event) => setMovementLabel(event.target.value)} placeholder="Use your own terminology"/>
          <label className="field-label" htmlFor="movement-description">Description</label><textarea id="movement-description" value={description} onChange={(event) => setDescription(event.target.value)} rows={2}/>
          <label className="field-label" htmlFor="rehearsal-notes">Rehearsal notes</label><textarea id="rehearsal-notes" value={rehearsalNotes} onChange={(event) => setRehearsalNotes(event.target.value)} rows={2}/>
          <div className="button-row">
            <button className="secondary" onClick={createSequence}><Plus size={14}/> Create empty sequence</button>
            <button className="primary" onClick={saveReference}><Save size={14}/> Save captured frames as reference</button>
            <button className="secondary" onClick={updateReferenceFromCapture} disabled={!selectedSequence}><Save size={14}/> Update selected reference</button>
            <button className="secondary" onClick={saveDetails} disabled={!selectedSequence}>Save details</button>
          </div>
          <label className="secondary file-label"><Upload size={14}/> Import movement JSON<input type="file" accept=".json,application/json" onChange={(event) => importReference(event.target.files?.[0])}/></label>
        </div>

        <div className="panel"><div className="panel-head"><span>MOVEMENT SEGMENTS</span></div>
          <p className="note">{selectedSequence?.frames.length ? `Reference duration ${clock(selectedSequence.frames[selectedSequence.frames.length - 1].timestamp - selectedSequence.frames[0].timestamp)}. Segment times are relative to its first frame.` : "Save reference frames before adding timed segments."}</p>
          {selectedSequence?.segments.map((segment) => <div className="segment-row" key={segment.id}><strong>{segment.name}</strong><span>{clock(segment.startMs)}–{clock(segment.endMs)}</span><small>{segment.description || segment.notes}</small></div>)}
          <div className="segment-form">
            <label className="field-label" htmlFor="segment-name">Segment name</label><input id="segment-name" value={segmentName} onChange={(event) => setSegmentName(event.target.value)} placeholder="Your vocabulary"/>
            <div className="field-inline"><label>Start (s)<input type="number" min="0" step=".1" value={segmentStart} onChange={(event) => setSegmentStart(event.target.value)}/></label><label>End (s)<input type="number" min="0" step=".1" value={segmentEnd} onChange={(event) => setSegmentEnd(event.target.value)}/></label></div>
            <label className="field-label" htmlFor="segment-description">Description</label><textarea id="segment-description" value={segmentDescription} onChange={(event) => setSegmentDescription(event.target.value)} rows={2}/>
            <label className="field-label" htmlFor="segment-notes">Rehearsal notes</label><textarea id="segment-notes" value={segmentNotes} onChange={(event) => setSegmentNotes(event.target.value)} rows={2}/>
            <button className="secondary" onClick={addSegment} disabled={!selectedSequence}>Add segment</button>
          </div>
        </div>

        <div className="panel"><div className="panel-head"><span>COMPARISON FEATURES</span><span className="tiny-tag">SELECT FEATURES</span></div>
          <div className="feature-list">{Object.keys(ANGLE_JOINTS).map((joint) => <label key={joint}><input type="checkbox" checked={featureSelection.jointAngles.includes(joint as JointName)} onChange={() => toggleJoint(joint as JointName)}/>{JOINT_LABELS[joint as JointName]} angle</label>)}</div>
          <label className="feature-option"><input type="checkbox" checked={includeVelocity} onChange={(event) => { setIncludeVelocity(event.target.checked); clearComparison(); }}/> Add angular velocity for selected joints</label>
          <label className="feature-option"><input type="checkbox" checked={includeAcceleration} onChange={(event) => { setIncludeAcceleration(event.target.checked); clearComparison(); }}/> Add angular acceleration where sampling permits</label>
          <label className="field-label" htmlFor="landmark-select">Landmark trajectories (optional)</label>
          <select id="landmark-select" multiple value={landmarkSelection.map(String)} onChange={(event) => {
            setLandmarkSelection(Array.from(event.currentTarget.selectedOptions, (option) => Number(option.value)));
            clearComparison();
          }}>
            {LANDMARK_LABELS.map((label, index) => <option key={index} value={index}>{label}</option>)}
          </select>
          <label className="field-label" htmlFor="confidence-range">Minimum landmark confidence: {minConfidence.toFixed(2)}</label>
          <input id="confidence-range" type="range" min="0.1" max="0.95" step="0.05" value={minConfidence} onChange={(event) => { setMinConfidence(Number(event.target.value)); clearComparison(); }}/>
          <label className="field-label" htmlFor="smoothing-window">Trajectory smoothing</label>
          <select id="smoothing-window" value={smoothingWindow} onChange={(event) => { setSmoothingWindow(Number(event.target.value)); clearComparison(); }}>
            {[0, 3, 5, 7, 9, 11].map((size) => <option key={size} value={size}>{size === 0 ? "Off" : `${size} sample quadratic window`}</option>)}
          </select>
          <button className="primary full" disabled={!selectedSequence || !frames.length || comparisonPending}
            onClick={runComparison}>
            <Activity size={14}/>{comparisonPending ? "Comparing…" : "Run movement comparison"}
          </button>
          {comparisonError && <p className="error-text">{comparisonError}</p>}
          {comparison && <div className="result-summary">
            <strong>Mean normalized local cost: {comparison.distance.toFixed(3)}</strong>
            <span>Aligned path: {comparison.alignmentLength} pairs · observed feature coverage: {(comparison.validFeatureCoverage * 100).toFixed(1)}%</span>
            <p className="note">Within this selected feature set, this is the mean absolute difference after pooled standard-deviation scaling. Lower indicates smaller feature differences under this alignment; it is not dance quality.</p>
          </div>}
        </div>

        <div className="panel"><div className="panel-head"><span>RESEARCH DATA EXPORT</span><span className="tiny-tag">LOCAL FILES</span></div>
          <div className="export-list">
            <button className="secondary" disabled={!frames.length} onClick={() => downloadText("performer-joint-angles.csv", jointAnglesCsv(frames, { minConfidence, smoothingWindow }), "text/csv")}><Download size={13}/> Joint angles CSV</button>
            <button className="secondary" disabled={!frames.length} onClick={() => downloadText("performer-landmarks.csv", landmarkTrajectoriesCsv(frames, { minConfidence, smoothingWindow }), "text/csv")}><Download size={13}/> Landmark trajectories CSV</button>
            <button className="secondary" disabled={!selectedSequence} onClick={downloadSequence}><Download size={13}/> Reference sequence JSON</button>
            <button className="secondary" disabled={!comparison} onClick={downloadComparison}><Download size={13}/> Comparison results JSON</button>
          </div>
          <p className="note">Numerical exports omit video and audio. MediaPipe world coordinates are model estimates, not validated motion-capture measurements.</p>
        </div>
        {message && <div className="status-message" role="status">{message}</div>}
      </aside>
    </div>
  </section>;
}
