import type { AnalysisPosition } from './analysis.mjs';
import type { EngineRequest } from './engine-types';

export function requestEndgameMove(api: Window['chessEngine'], request: EngineRequest, current: AnalysisPosition,
  onMove: (uci: string) => void, onError: (message: string) => void, random?: () => number): () => void;
