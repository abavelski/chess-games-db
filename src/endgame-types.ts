import type { Color } from 'chessops/types';
import type { PieceSymbol } from '../lib/endgames/pieces.mjs';
import type { PlayingEngineName } from './engine-types';
import type { PieceGameOutcome } from './piece-game.mjs';

export interface EndgameShape { brush: 'green' | 'red' | 'blue' | 'yellow'; orig: string; dest?: string }
export interface EndgameAnnotation { shapes: EndgameShape[]; note: string; nags: number[] }
export interface EndgameOpponent { engine: PlayingEngineName; rating: number | null }
export interface EndgameDraft extends EndgameOpponent {
  title: string; initialFen: string; humanColor: Color; annotation?: EndgameAnnotation; tags?: string[];
}
export interface EndgameHeader extends Omit<EndgameDraft, 'annotation' | 'tags'> {
  id: string; revision: number; createdAt: string; updatedAt: string;
  tags: string[];
  favourite: boolean;
  state: 'unfinished' | 'finished' | 'abandoned'; result: PieceGameOutcome['result']; reason: string | null;
}
export interface EndgameSummary extends EndgameHeader { isStudy: 0 | 1; plyCount: number; lastPlayedAt: string; lastEngine: PlayingEngineName | null; lastRating: number | null; pieceTags: string[] }
export interface EndgameMove { ply: number; uci: string; actor: 'human' | 'engine'; engine: PlayingEngineName | null; rating: number | null; createdAt: string }
export interface EndgameAttempt extends EndgameHeader {
  studyPgn?: string;
  moves: EndgameMove[]; annotations: Record<number, EndgameAnnotation | undefined>; sans: string[]; tailFen: string;
}
interface Target { id: string }
interface Version extends Target { expectedRevision: number }
export type EndgameKind = 'all' | 'practice' | 'study';
interface EndgamesAPI {
  status(): Promise<{ schemaVersion: number }>;
  readClipboardImage(): Promise<Uint8Array | null>;
  list(input: { offset?: number; limit?: number; tag?: string; kind?: EndgameKind; pieces?: PieceSymbol[]; exactPieces?: boolean; favouritesOnly?: boolean }): Promise<{ rows: EndgameSummary[]; offset: number; limit: number; total: number; tags: string[] }>;
  get(input: Target): Promise<EndgameAttempt>;
  create(input: EndgameDraft): Promise<EndgameAttempt>;
  openPgn(): Promise<{ canceled: true } | { canceled: false; pgn: string }>;
  importStudy(input: { pgn: string; title?: string; tags?: string[] }): Promise<EndgameAttempt>;
  setTags(input: Version & { tags: string[] }): Promise<EndgameAttempt>;
  setFavourite(input: Target & { favourite: boolean }): Promise<boolean>;
  appendMove(input: Version & { expectedPly: number; uci: string; actor: EndgameMove['actor']; engine?: PlayingEngineName; rating?: number | null }): Promise<EndgameAttempt>;
  takeBack(input: Version & { expectedPly: number }): Promise<EndgameAttempt>;
  setOpponent(input: Version & EndgameOpponent): Promise<EndgameAttempt>;
  setAnnotations(input: Version & { ply: number; annotation: EndgameAnnotation }): Promise<EndgameAttempt>;
  finish(input: Version & { reason: 'claim' | 'resign' | 'abandon' }): Promise<EndgameAttempt>;
  delete(input: Version): Promise<true>;
  copyPgn(input: Target): Promise<true>;
  exportPgn(input: Target): Promise<{ canceled: boolean }>;
  backup(): Promise<{ canceled: boolean }>;
}

declare global { interface Window { endgames: EndgamesAPI } }

