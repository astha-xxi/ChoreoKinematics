import type { ChoreographyProject, Formation, MovementSequence, PoseFrame } from "./types";
import { normalizePoseFrames } from "./frameData";
const FORMATIONS="ck_formations_v1";
const PROJECTS="ck_projects_v1";
const LEGACY_REFERENCES="ck_references_v1";
export function loadFormations():Formation[]{try{return JSON.parse(localStorage.getItem(FORMATIONS)||"[]")}catch{return []}}

function isMovementSequence(value: unknown): value is MovementSequence {
  if (!value || typeof value !== "object") return false;
  const sequence = value as Partial<MovementSequence>;
  if (typeof sequence.id !== "string" || typeof sequence.name !== "string" ||
      !Array.isArray(sequence.frames) || !Array.isArray(sequence.segments)) return false;
  if (sequence.frames.length === 0) return true;
  try {
    normalizePoseFrames(sequence.frames);
    return true;
  } catch {
    return false;
  }
}

function migrateLegacyReferences(): ChoreographyProject[] {
  const legacy = localStorage.getItem(LEGACY_REFERENCES);
  if (!legacy) return [];
  const parsed = JSON.parse(legacy) as Record<string, unknown>;
  const now = Date.now();
  const sequences = Object.entries(parsed).map(([name, frames]): MovementSequence => ({
    id: crypto.randomUUID(),
    name,
    movementLabel: "",
    description: "",
    notes: "",
    createdAt: now,
    updatedAt: now,
    frames: normalizePoseFrames(frames),
    segments: [],
  }));
  return sequences.length ? [{
    id: crypto.randomUUID(),
    name: "Imported references",
    createdAt: now,
    updatedAt: now,
    sequences,
  }] : [];
}

export function loadProjects(): ChoreographyProject[] {
  const stored = localStorage.getItem(PROJECTS);
  if (stored) {
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) throw new Error("Saved choreography projects have an invalid format.");
    return parsed.map((project) => {
      if (!project || typeof project.id !== "string" || typeof project.name !== "string" ||
          !Array.isArray(project.sequences) || !project.sequences.every(isMovementSequence)) {
        throw new Error("A saved choreography project is invalid.");
      }
      return project as ChoreographyProject;
    });
  }
  const migrated = migrateLegacyReferences();
  if (migrated.length) saveProjects(migrated);
  return migrated;
}

export function saveProjects(projects: ChoreographyProject[]) {
  try {
    localStorage.setItem(PROJECTS, JSON.stringify(projects));
  } catch (error) {
    throw new Error(`Could not save choreography data in this browser: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function saveSequence(projectId: string, sequence: MovementSequence) {
  const projects = loadProjects();
  const index = projects.findIndex((project) => project.id === projectId);
  if (index < 0) throw new Error("Select a choreography project before saving a sequence.");
  const project = projects[index];
  const sequences = project.sequences.filter((item) => item.id !== sequence.id);
  sequences.push(sequence);
  projects[index] = { ...project, sequences, updatedAt: Date.now() };
  saveProjects(projects);
}

export function saveFormation(f:Formation){const all=loadFormations().filter(x=>x.id!==f.id);all.push(f);localStorage.setItem(FORMATIONS,JSON.stringify(all))}
