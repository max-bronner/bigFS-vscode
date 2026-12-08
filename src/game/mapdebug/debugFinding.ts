export type DebugSeverity = 'warning' | 'note';

export interface DebugFinding {
  severity: DebugSeverity;
  message: string;
  at: [number, number];
}

export type DebugCheckId = 'unreachable' | 'seams' | 'waterEdges' | 'stretchedCliffs' | 'objects' | 'roads' | 'starts' | 'farmSpots';

export interface DebugCheckResult {
  id: DebugCheckId;
  findings: DebugFinding[];
  cells?: Uint8Array;
  lines?: number[];
  points?: [number, number][];
  elapsed?: number;
}
