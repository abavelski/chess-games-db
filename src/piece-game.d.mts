import type { AnalysisPosition } from './analysis.mjs';
import type { Candidate } from './engine-types';
export function startPieceGame(originalFen: string, pieces: string, turn: 'white' | 'black', touched?: number[]): AnalysisPosition;
export function chooseMaiaMove(current: AnalysisPosition, candidates: Candidate[], random?: () => number): AnalysisPosition;
export function pieceGameResult(current: AnalysisPosition): { ended: boolean; text: string; claim: string | null };
export interface PieceGameOutcome { result: '*' | '1-0' | '0-1' | '1/2-1/2'; reason: string | null; claim: string | null }
export function pieceGameOutcome(current: AnalysisPosition): PieceGameOutcome;
