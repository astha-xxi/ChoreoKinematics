import { compareMovementSequences, type ComparisonOptions } from "./comparison";
import type { PoseFrame } from "./types";

type Request = {
  id: number;
  reference: PoseFrame[];
  performer: PoseFrame[];
  options: ComparisonOptions;
};
type Response = {
  id: number;
  result?: ReturnType<typeof compareMovementSequences>;
  error?: string;
};

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, reference, performer, options } = event.data;
  try {
    const result = compareMovementSequences(reference, performer, options);
    self.postMessage({ id, result } satisfies Response);
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : String(error),
    } satisfies Response);
  }
};
