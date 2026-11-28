import type { EndgameAnnotation, EndgameAttempt, EndgameOpponent, EndgameShape } from './endgame-types';

interface SessionState {
  saved: EndgameAttempt; playing: boolean; thinking: boolean; busy: boolean;
  error: string; failedWrite: boolean; opponent: EndgameOpponent;
}

export function sameEndgameAnnotation(first?: EndgameAnnotation, second?: EndgameAnnotation): boolean;

export function createEndgameSession(initial: EndgameAttempt, store: Window['endgames'], engines: Window['chessEngine']): {
  snapshot(): SessionState;
  subscribe(listener: () => void): () => void;
  resume(): void;
  pause(): void;
  play(uci: string): void;
  takeBack(): void;
  setOpponent(opponent: EndgameOpponent): void;
  setShapes(shapes: EndgameShape[]): void;
  finish(reason: 'claim' | 'resign' | 'abandon'): void;
  retry(): void;
  reload(): void;
};
