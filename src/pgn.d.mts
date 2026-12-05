export interface ReviewToken {
  type: 'comment' | 'move' | 'variation-start' | 'variation-end';
  depth: number;
  text?: string;
  san?: string;
  path?: string | null;
  ply?: number;
  nags?: number[];
  evaluations?: Array<{ value: string; depth?: number }>;
  annotated?: boolean;
  medals?: string[];
  critical?: Array<'opening' | 'middlegame' | 'endgame'>;
}
export function commentText(comment: string, keepBoardAnnotations?: boolean): string;
export function prepareDisplayPgn(pgn: string): string;
export interface ReviewPositionData {
  path: string;
  position: import('chessops/chess').Position;
  move?: import('chessops/types').Move;
  san?: string;
  ply?: number;
  comments?: string[];
}
export function playPgnPass(position: import('chessops/chess').Position): boolean;
export function reviewPgn(pgn: string, ordinalPaths?: boolean, options?: {
  allowNullMoves?: boolean; onPosition?: (data: ReviewPositionData) => void;
  readPersonalComment?: (comment: string) => string | undefined;
}): {
  tokens: ReviewToken[];
  headers: Array<[string, string]>;
  displayPgn: string;
  positionError: string | null;
  personalComments: Map<string, string>;
};

export function ordinalPathPart(index: number): string;
export function assignOrdinalPaths<T extends import('@lichess-org/pgn-viewer/game').Game>(game: T, Path: typeof import('@lichess-org/pgn-viewer/path').Path): T;

export function extendReviewLine(pgn: string, selectedPath: string, moves: string[]): { pgn: string; path: string };
export function extendReviewPosition(pgn: string, selectedPath: string, moves: string[]): { pgn: string; path: string };
