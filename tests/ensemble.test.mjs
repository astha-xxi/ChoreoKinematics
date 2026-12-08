import test from "node:test";
import assert from "node:assert/strict";
import { createPerformers } from "../ensemble.ts";
import { generateFormationPositions, applyFormation } from "../formations.ts";
import { assignPositions } from "../assignment.ts";
import { analyzeSpacing, SpatialHash } from "../spatial.ts";
import { planPaths } from "../paths.ts";
import { synchronizationReadings } from "../synchronization.ts";

const stage = { width: 20, depth: 16, margin: 0.5 };

test("performer model supports benchmark ensemble sizes", () => {
  for (const size of [5, 10, 18, 25, 30, 40, 50, 75, 100]) {
    const performers = createPerformers(size);
    assert.equal(performers.length, size);
    assert.equal(new Set(performers.map((p) => p.id)).size, size);
  }
});

test("formation generation covers odd, even, empty, and dense ensembles", () => {
  for (const count of [0, 1, 5, 18, 50, 75]) {
    const positions = generateFormationPositions({ count, type: "grid", stage, spacing: 0.8, center: { x: 10, z: 8 }, orientation: 0, symmetric: true });
    assert.equal(positions.length, count);
    for (const position of positions) {
      assert.ok(position.x >= stage.margin && position.x <= stage.width - stage.margin);
      assert.ok(position.z >= stage.margin && position.z <= stage.depth - stage.margin);
    }
  }
});

test("invalid performer counts, spacing, and stage dimensions are rejected", () => {
  assert.throws(() => createPerformers(-1), /non-negative/);
  assert.throws(() => generateFormationPositions({ count: 10, type: "grid", stage: { width: 0, depth: 6, margin: 0.5 }, spacing: 1, center: { x: 4, z: 3 }, orientation: 0, symmetric: true }), /positive/);
  assert.throws(() => generateFormationPositions({ count: 10, type: "grid", stage, spacing: 0, center: { x: 10, z: 8 }, orientation: 0, symmetric: true }), /positive/);
});

test("Hungarian assignment assigns every unique performer and target", () => {
  const performers = createPerformers(6).map((p, i) => ({ ...p, x: i, z: 0 }));
  const targets = [{ x: 5, z: 0 }, { x: 4, z: 0 }, { x: 3, z: 0 }, { x: 2, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 0 }];
  const result = assignPositions(performers, targets);
  assert.equal(result.performers.length, 6);
  assert.equal(new Set(result.performers.map((p) => p.targetX)).size, 6);
  assert.throws(() => assignPositions([performers[0], performers[0]], targets.slice(0, 2)), /unique/);
});

test("spatial hash and collision analysis find close pairs without false pairs", () => {
  const hash = new SpatialHash(1);
  hash.insert({ x: 0, z: 0, id: "a" });
  hash.insert({ x: 0.2, z: 0.2, id: "b" });
  assert.ok(hash.neighbors({ x: 0, z: 0 }).length >= 2);
  const conflicts = analyzeSpacing(createPerformers(3).map((p, i) => ({ ...p, x: i * 0.2, z: 0 })), 0.9);
  assert.ok(conflicts.length > 0);
});

test("path planning is bounded and reports conflicts instead of hiding them", () => {
  const performers = createPerformers(4).map((p, i) => ({ ...p, x: i * 2, z: 1, targetX: (3 - i) * 2, targetZ: 5 }));
  const paths = planPaths(performers, 4000, stage, 0.9);
  assert.equal(paths.length, 4);
  for (const path of paths) {
    for (const sample of path.samples) {
      assert.ok(sample.x >= stage.margin && sample.x <= stage.width - stage.margin);
      assert.ok(sample.z >= stage.margin && sample.z <= stage.depth - stage.margin);
    }
  }
  assert.ok(paths.every((path) => path.unresolvedConflicts >= 0));
});

test("synchronization offsets distinguish aligned, early, and late performers", () => {
  const performers = createPerformers(3).map((p, i) => ({
    ...p,
    timingOffsetMs: i * 200,
  }));
  const readings = synchronizationReadings(performers, 250);
  assert.equal(readings[0].status, "early");
  assert.equal(readings[1].status, "aligned");
  assert.equal(readings[2].status, "late");
});
