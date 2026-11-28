import type { AnalysisPosition } from './analysis.mjs';
import type { PieceGameOutcome } from './piece-game.mjs';

export const EMPTY_ENDGAME_FEN: string;
export const EXAMPLE_ENDGAME_FEN: string;
export function screenshotFen(placement: string, turn: 'w' | 'b'): string;
export function validateEndgameFen(input: unknown):
  { kind: 'syntax' | 'position'; error: string; issue?: 'king-count' } |
  { kind: 'valid'; fen: string; current: AnalysisPosition; outcome: PieceGameOutcome };
export function editEndgameBoard(fen: string, changes: Record<string, string | null>): string;
export function appendEndgameMove(current: AnalysisPosition, uci: string): AnalysisPosition;
