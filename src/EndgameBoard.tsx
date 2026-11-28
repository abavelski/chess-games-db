import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { chessgroundDests } from 'chessops/compat';
import type { Color } from 'chessops/types';
import type { AnalysisPosition } from './analysis.mjs';
import type { EndgameShape } from './endgame-types';

interface Props {
  fen: string;
  orientation: Color;
  active: boolean;
  shapes?: EndgameShape[];
  onShapes?: (shapes: EndgameShape[]) => void;
  current?: AnalysisPosition;
  free?: boolean;
  thumbnail?: boolean;
  onMove?: (from: Key, to: Key) => void;
  onPlace?: (square: Key) => void;
  onDropPiece?: (square: Key, piece: string) => void;
  boardRef?: RefObject<HTMLDivElement | null>;
  autoShapes?: DrawShape[];
}

const brushes = new Set(['green', 'red', 'blue', 'yellow']);
export const endgamePieceDragType = 'application/x-endgame-piece';
export const drawingHelp = 'Right-drag for arrows or right-click for square marks. Use Shift, Alt or both for red, blue or yellow.';

function lastMoveSquares(current?: AnalysisPosition): Key[] | undefined {
  const last = current?.moves.at(-1);
  return last ? [last.slice(0, 2) as Key, last.slice(2, 4) as Key] : undefined;
}

export function EndgameBoard(props: Props) {
  const { fen, orientation, active, shapes, onShapes, current, free, onMove, onPlace, autoShapes, thumbnail } = props;
  const internalHost = useRef<HTMLDivElement>(null), ground = useRef<Api | null>(null);
  const host = props.boardRef ?? internalHost;
  const callbacks = useRef(props);
  const keyboard = useRef<Key>('e4');
  callbacks.current = props;

  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    ground.current = Chessground(element, {
      viewOnly: !!thumbnail, coordinates: !thumbnail, disableContextMenu: !thumbnail,
      animation: { enabled: false }, premovable: { enabled: false },
      movable: { events: { after: (from, to) => {
        const live = callbacks.current;
        ground.current?.set({
          fen: live.fen, turnColor: live.current?.turn ?? 'white',
          lastMove: lastMoveSquares(live.current), check: live.current?.position.isCheck() ?? false,
          drawable: { shapes: (live.shapes ?? []) as DrawShape[] },
        });
        if (live.active) live.onMove?.(from, to);
      } } },
      drawable: { eraseOnMovablePieceClick: false, defaultSnapToValidMove: false, onChange: shapes => {
        const live = callbacks.current;
        if (live.active && live.onShapes) live.onShapes(shapes.filter(shape => brushes.has(shape.brush ?? '')).map(({ brush, orig, dest }) =>
          ({ brush: brush as EndgameShape['brush'], orig, ...(dest ? { dest } : {}) })));
      } },
    });
    ground.current.set({ drawable: { brushes: {
      ...ground.current.state.drawable.brushes,
      engine: { key: 'engine', color: '#27854c', opacity: .75, lineWidth: 9 },
      maia: { key: 'maia', color: '#9155c2', opacity: .9, lineWidth: 5 },
    } } });
    // Chessground clears drawings on an empty-square click by default.
    // Temporarily disable that behavior for the synchronous left-button handler.
    const retainShapes = (event: Pick<MouseEvent, 'button' | 'shiftKey'>) => {
      const state = ground.current?.state;
      if (!state?.drawable.enabled || event.button !== 0 || event.shiftKey) return;
      state.drawable.enabled = false;
      queueMicrotask(() => { state.drawable.enabled = callbacks.current.active && !!callbacks.current.onShapes; });
    };
    const retainShapesForTouch = () => retainShapes({ button: 0, shiftKey: false });
    if (!thumbnail) {
      element.addEventListener('mousedown', retainShapes, true);
      element.addEventListener('touchstart', retainShapesForTouch, { capture: true });
    }
    return () => {
      element.removeEventListener('mousedown', retainShapes, true);
      element.removeEventListener('touchstart', retainShapesForTouch, true);
      ground.current?.destroy(); ground.current = null;
    };
  }, [thumbnail, host]);

  useLayoutEffect(() => {
    const movable = active && !!onMove;
    ground.current?.set({
      fen, orientation, autoCastle: !free, turnColor: current?.turn ?? 'white',
      check: current?.position.isCheck() ?? false, selected: undefined,
      lastMove: lastMoveSquares(current),
      movable: { free: !!free, color: movable ? free ? 'both' : current?.turn : undefined,
        showDests: !free, dests: current && movable ? chessgroundDests(current.position) : new Map() },
      draggable: { enabled: movable }, selectable: { enabled: movable },
      drawable: { enabled: active && !!onShapes, visible: true },
    });
  }, [fen, orientation, active, current, free, !!onMove, !!onShapes]);
  useLayoutEffect(() => { ground.current?.setShapes((shapes ?? []) as DrawShape[]); }, [shapes, fen, current]);
  useLayoutEffect(() => { ground.current?.setAutoShapes(autoShapes ?? []); }, [autoShapes]);

  function keyboardMove(event: KeyboardEvent<HTMLDivElement>) {
    if (!active || !onPlace) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPlace(keyboard.current);
      return;
    }
    const direction = orientation === 'white' ? 1 : -1;
    let file = keyboard.current.charCodeAt(0) - 97, rank = Number(keyboard.current[1]);
    switch (event.key) {
      case 'ArrowUp': rank += direction; break;
      case 'ArrowDown': rank -= direction; break;
      case 'ArrowLeft': file -= direction; break;
      case 'ArrowRight': file += direction; break;
      default: return;
    }
    event.preventDefault();
    if (file < 0 || file > 7 || rank < 1 || rank > 8) return;
    keyboard.current = (String.fromCharCode(97 + file) + rank) as Key;
    event.currentTarget.setAttribute('aria-label', 'Place piece on ' + keyboard.current);
    ground.current?.set({ selected: keyboard.current });
  }

  return <div className="endgame-board review-board-viewport cg-wrap" ref={host} data-fen={fen}
    role={onPlace ? 'button' : 'group'} aria-label={onPlace ? 'Place piece on ' + keyboard.current : 'Endgame chessboard'}
    title={onPlace ? 'Arrow keys select a square. Enter places or removes the selected piece.' : undefined}
    tabIndex={onPlace && active ? 0 : undefined} onKeyDown={keyboardMove}
    onDragOver={event => {
      if (active && props.onDropPiece && event.dataTransfer.types.includes(endgamePieceDragType)) event.preventDefault();
    }}
    onDrop={event => {
      if (!active || !props.onDropPiece) return;
      const piece = event.dataTransfer.getData(endgamePieceDragType);
      const square = ground.current?.getKeyAtDomPos([event.clientX, event.clientY]);
      if (square && /^[kqrbnpKQRBNP]$/.test(piece)) {
        event.preventDefault();
        props.onDropPiece(square, piece);
      }
    }}
    onClick={event => {
      if (!active || !onPlace || event.button !== 0) return;
      const square = ground.current?.getKeyAtDomPos([event.clientX, event.clientY]);
      if (square) onPlace(square);
    }} />;
}

