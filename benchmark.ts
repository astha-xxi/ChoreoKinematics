export type BenchmarkResult = {
  size: number;
  formationMs: number;
  assignmentMs: number;
  pathMs: number;
  collisionMs: number;
  simulationMs: number;
  unresolvedConflicts: number;
  memoryBytes: number | null;
};

export function benchmarkSizes<T>(sizes: number[], scenario: (size: number) => T, measure: (size: number, scenario: T) => Omit<BenchmarkResult, "size" | "memoryBytes">): BenchmarkResult[] {
  return sizes.map((size) => {
    const prepared = scenario(size);
    const result = measure(size, prepared);
    const memory = typeof performance !== "undefined" && "memory" in performance
      ? (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null
      : null;
    return { size, ...result, memoryBytes: memory };
  });
}
