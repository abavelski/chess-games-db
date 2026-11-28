import type { Position } from 'chessops/chess';
import type { Move } from 'chessops/types';
import type { Viewer } from './PgnBoard';
export interface AnalysisPosition { initialFen: string; moves: string[]; fen: string; turn: 'white' | 'black'; sans: string[]; position: Position }
export function replayPosition(initialFen: string, moves: string[], beforeMove?: (position: Position, move: Move, index: number) => void): AnalysisPosition;
export function sourcePosition(viewer: Viewer): AnalysisPosition;
export function switchSideToMove(current: AnalysisPosition): AnalysisPosition;
export function appendMove(current: AnalysisPosition, from: string, to: string, promotion?: 'queen' | 'rook' | 'bishop' | 'knight'): AnalysisPosition;
export function linePreview(current: AnalysisPosition, moves: string[]): Array<{ san: string; moves: string[] }>;
export function analysisKey(current: AnalysisPosition, engine: string, settings: unknown): string;
