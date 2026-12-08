import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { CoordinateSpace, Point3, Dancer } from "./types";
import type { SpatialConflict } from "./spatial";
import { visualPalette } from "./visual";

const CONNECTIONS: number[][] = [
  [11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
  [23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32],
];
type PoseScene = {
  joints: THREE.Mesh[];
  bones: THREE.Mesh[];
};

function themeColor(element: HTMLElement, name: string, fallback: string) {
  return getComputedStyle(element).getPropertyValue(name).trim() || fallback;
}

function renderPoint(point: Point3, coordinateSpace: CoordinateSpace) {
  return coordinateSpace === "world"
    ? new THREE.Vector3(point.x * 2.8, point.y * 2.8 + 1.2, point.z * 2.8)
    : new THREE.Vector3((point.x - 0.5) * 2.8, (1 - point.y) * 2.8, point.z * 2.8);
}

function disposeChildren(group: THREE.Group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
        object.geometry.dispose();
        const material = object.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material.dispose();
      }
    });
  }
}

export default function StageView({
  landmarks,
  dancers,
  mode = "pose",
  coordinateSpace = "world",
  conflicts = [],
  selectedId,
  theme = "temple",
  highContrast = false,
}: {
  landmarks: Point3[];
  dancers: Dancer[];
  mode?: "pose" | "stage";
  coordinateSpace?: CoordinateSpace;
  conflicts?: SpatialConflict[];
  selectedId?: string;
  theme?: "temple" | "rehearsal";
  highContrast?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const poseGroupRef = useRef<THREE.Group | null>(null);
  const stageGroupRef = useRef<THREE.Group | null>(null);
  const poseSceneRef = useRef<PoseScene | null>(null);
  const performerMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const conflictGroupRef = useRef<THREE.Group | null>(null);
  const floorRef = useRef<THREE.Mesh | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const element = host.current;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(themeColor(element, "--surface-deep", visualPalette.charcoal));
    const camera = new THREE.PerspectiveCamera(42, element.clientWidth / Math.max(element.clientHeight, 1), 0.1, 100);
    camera.position.set(0, 4.2, 7.8);
    camera.lookAt(0, 1, 0);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(element.clientWidth, element.clientHeight);
    element.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x354238, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(3, 6, 4);
    scene.add(light);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 6),
      new THREE.MeshStandardMaterial({ color: themeColor(element, "--stage-floor", visualPalette.darkWalnut), roughness: 0.92, side: THREE.DoubleSide }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.03;
    scene.add(floor);
    const grid = new THREE.GridHelper(
      8,
      16,
      themeColor(element, "--antique-gold", visualPalette.antiqueGold),
      themeColor(element, "--stage-grid", "#796049"),
    );
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.28;
    grid.position.y = 0;
    scene.add(grid);

    const poseGroup = new THREE.Group();
    const makeMaterial = () => new THREE.MeshStandardMaterial({
      color: "#d4e7d4",
      emissive: "#49664e",
      emissiveIntensity: 0.4,
    });
    const joints = Array.from({ length: 33 }, () =>
      new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 12), makeMaterial()));
    const bones = CONNECTIONS.map(() => new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 1, 8),
      makeMaterial(),
    ));
    joints.forEach((joint) => poseGroup.add(joint));
    bones.forEach((bone) => poseGroup.add(bone));
    scene.add(poseGroup);
    const stageGroup = new THREE.Group();
    scene.add(stageGroup);
    const performerMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.16, 0.2, 0.85, 10),
      new THREE.MeshStandardMaterial({ color: "#90b7a2" }),
      1000,
    );
    performerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    performerMesh.count = 0;
    stageGroup.add(performerMesh);
    const conflictGroup = new THREE.Group();
    stageGroup.add(conflictGroup);
    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    poseGroupRef.current = poseGroup;
    stageGroupRef.current = stageGroup;
    poseSceneRef.current = { joints, bones };
    performerMeshRef.current = performerMesh;
    conflictGroupRef.current = conflictGroup;
    floorRef.current = floor;
    gridRef.current = grid;
    const draw = () => renderer.render(scene, camera);
    draw();
    const resize = () => {
      if (!host.current) return;
      camera.aspect = host.current.clientWidth / Math.max(host.current.clientHeight, 1);
      camera.updateProjectionMatrix();
      renderer.setSize(host.current.clientWidth, host.current.clientHeight);
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => {
      observer.disconnect();
      renderer.dispose();
      disposeChildren(poseGroup);
      disposeChildren(stageGroup);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
          object.geometry.dispose();
          const currentMaterial = object.material;
          if (Array.isArray(currentMaterial)) currentMaterial.forEach((item) => item.dispose());
          else currentMaterial.dispose();
        }
      });
      element.replaceChildren();
      sceneRef.current = null;
      cameraRef.current = null;
      rendererRef.current = null;
      poseGroupRef.current = null;
      stageGroupRef.current = null;
      poseSceneRef.current = null;
      floorRef.current = null;
      gridRef.current = null;
    };
  }, []);

  useEffect(() => {
    const group = poseGroupRef.current;
    const stage = stageGroupRef.current;
    const poseScene = poseSceneRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!group || !stage || !poseScene || !renderer || !scene || !camera) return;
    const element = host.current;
    if (!element) return;
    const style = getComputedStyle(element);
    const poseColor = themeColor(element, "--pose-color", visualPalette.warmIvory);
    const lowConfidenceColor = themeColor(element, "--pose-low-confidence", visualPalette.warning);
    const selectedColor = themeColor(element, "--stage-selected", visualPalette.antiqueGold);
    const conflictColor = themeColor(element, "--error", visualPalette.error);
    if (scene.background instanceof THREE.Color) {
      scene.background.set(style.getPropertyValue("--surface-deep").trim() || visualPalette.charcoal);
    }
    const floorMaterial = floorRef.current?.material;
    if (floorMaterial instanceof THREE.MeshStandardMaterial) {
      floorMaterial.color.set(style.getPropertyValue("--stage-floor").trim() || visualPalette.darkWalnut);
    }
    const gridMaterials = gridRef.current?.material;
    if (Array.isArray(gridMaterials)) {
      if (gridMaterials[0] instanceof THREE.LineBasicMaterial) {
        gridMaterials[0].color.set(style.getPropertyValue("--antique-gold").trim() || visualPalette.antiqueGold);
      }
      if (gridMaterials[1] instanceof THREE.LineBasicMaterial) {
        gridMaterials[1].color.set(style.getPropertyValue("--stage-grid").trim() || "#796049");
      }
    }
    poseScene.joints.forEach((joint) => (joint.material as THREE.MeshStandardMaterial).color.set(poseColor));
    poseScene.bones.forEach((bone) => (bone.material as THREE.MeshStandardMaterial).color.set(poseColor));
    group.visible = mode === "pose" && landmarks.length >= 33;
    stage.visible = mode === "stage";
    if (mode === "pose" && landmarks.length >= 33) {
      const points = landmarks.map((point) => point.valid ? renderPoint(point, coordinateSpace) : null);
      poseScene.joints.forEach((joint, index) => {
        const point = points[index];
        joint.visible = !!point;
        if (point) {
          joint.position.copy(point);
          const confidence = Math.min(landmarks[index].visibility, landmarks[index].presence);
          const material = joint.material as THREE.MeshStandardMaterial;
          material.color.set(confidence < 0.5 ? lowConfidenceColor : poseColor);
          material.transparent = confidence < 0.5;
          material.opacity = confidence < 0.5 ? 0.5 : 1;
        }
      });
      poseScene.bones.forEach((bone, index) => {
        const [start, end] = CONNECTIONS[index];
        const a = points[start], b = points[end];
        bone.visible = !!a && !!b;
        if (a && b) {
          const direction = new THREE.Vector3().subVectors(b, a);
          bone.position.copy(a).add(b).multiplyScalar(0.5);
          bone.scale.y = direction.length();
          bone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
          const confidence = Math.min(
            landmarks[start].visibility,
            landmarks[start].presence,
            landmarks[end].visibility,
            landmarks[end].presence,
          );
          const material = bone.material as THREE.MeshStandardMaterial;
          material.color.set(confidence < 0.5 ? lowConfidenceColor : poseColor);
          material.transparent = confidence < 0.5;
          material.opacity = confidence < 0.5 ? 0.5 : 1;
        }
      });
    }
    if (mode === "stage") {
      const performerMesh = performerMeshRef.current;
      const conflictGroup = conflictGroupRef.current;
      if (performerMesh) {
        const count = Math.min(dancers.length, 1000);
        performerMesh.count = count;
        const transform = new THREE.Object3D();
        dancers.slice(0, count).forEach((dancer, index) => {
          transform.position.set(dancer.x - 4, 0.43, dancer.z - 3);
          const scale = selectedId === dancer.id ? 1.35 : 1;
          transform.scale.set(scale, 1, scale);
          transform.updateMatrix();
          performerMesh.setMatrixAt(index, transform.matrix);
          performerMesh.setColorAt(index, new THREE.Color(selectedId === dancer.id ? selectedColor : dancer.color));
        });
        performerMesh.instanceMatrix.needsUpdate = true;
        if (performerMesh.instanceColor) performerMesh.instanceColor.needsUpdate = true;
      }
      if (conflictGroup) {
        disposeChildren(conflictGroup);
        conflicts.forEach((conflict) => {
          const a = dancers.find((d) => d.id === conflict.a);
          const b = dancers.find((d) => d.id === conflict.b);
          if (!a || !b) return;
          const geometry = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(a.x - 4, 0.08, a.z - 3),
            new THREE.Vector3(b.x - 4, 0.08, b.z - 3),
          ]);
          conflictGroup.add(new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: conflictColor })));
        });
      }
    }
    renderer.render(scene, camera);
  }, [landmarks, dancers, mode, coordinateSpace, conflicts, selectedId, theme, highContrast]);

  return <div className="three-host" ref={host}/>;
}
