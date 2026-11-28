import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LichessFlipIcon } from './icons/LichessFlipIcon';
import { parseSquare } from 'chessops/util';
import type { Color } from 'chessops/types';
import { appendMove, replayPosition } from './analysis.mjs';
import { pieceGameOutcome } from './piece-game.mjs';
import { createEndgameSession } from './endgame-session.mjs';
import { endgamePgn } from '../lib/endgames/pgn.mjs';
import { reviewPgn } from './pgn.mjs';
import { ReviewMoves } from './ReviewMoves';
import { EndgameBoard, drawingHelp } from './EndgameBoard';
import { EndgameBoardLayout } from './EndgameBoardLayout';
import { colorName, EndgameOpponentFields, opponentName, PromotionPicker, useEngineAvailability, type EndgameLeaveGuard } from './EndgameControls';
import type { EndgameAttempt } from './endgame-types';

export function EndgamePlay({ initial, active, onAnalyse, onGuard }: {
  initial: EndgameAttempt; active: boolean; onAnalyse: (saved: EndgameAttempt) => void;
  onGuard: (guard: EndgameLeaveGuard | null) => void;
}) {
  const [session] = useState(() => createEndgameSession(initial, window.endgames, window.chessEngine));
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const { saved, playing, thinking, busy, error, failedWrite, opponent } = state;
  const [orientation, setOrientation] = useState<Color>(initial.humanColor);
  const [promotion, setPromotion] = useState<{ from: string; to: string }>();
  const promotionRef = useRef<HTMLButtonElement>(null);
  const settings = useEngineAvailability(active && !busy, opponent.engine);
  const current = useMemo(() => replayPosition(saved.initialFen, saved.moves.map(move => move.uci)), [saved.initialFen, saved.moves]);
  const score = useMemo(() => {
    const { tokens } = reviewPgn(endgamePgn(saved, { scoreOnly: true }));
    const paths = tokens.filter(token => token.type === 'move').map(token => token.path);
    const details = new Map<string, string>();
    saved.moves.forEach((move, index) => {
      const path = paths[index];
      if (path && move.engine) details.set(path, opponentName({ engine: move.engine, rating: move.rating }));
    });
    return { tokens, path: paths.at(-1) ?? '', details };
  }, [saved]);
  const outcome = useMemo(() => pieceGameOutcome(current), [current]);
  const shapes = saved.annotations[saved.moves.length]?.shapes;
  const humanTurn = current.turn === saved.humanColor;
  const canMove = active && playing && !busy && !error && !promotion && humanTurn && saved.state === 'unfinished';
  const canTakeBack = active && !busy && !failedWrite && saved.moves.some(move => move.actor === 'human');

  useLayoutEffect(() => {
    session.resume();
    return () => session.pause();
  }, [session]);
  useLayoutEffect(() => {
    if (!active) { session.pause(); setPromotion(undefined); }
  }, [active, session]);
  useLayoutEffect(() => {
    onGuard({
      status: () => {
        const snapshot = session.snapshot();
        return snapshot.busy ? 'busy' : snapshot.failedWrite ? 'unsaved' : 'ready';
      },
      pause: session.pause,
    });
    return () => onGuard(null);
  }, [onGuard, session]);

  useEffect(() => { if (promotion) promotionRef.current?.focus(); }, [promotion]);

  function play(from: string, to: string, role?: 'queen' | 'rook' | 'bishop' | 'knight') {
    if (!role && current.position.board.get(parseSquare(from)!)?.role === 'pawn' && /[18]$/.test(to)) {
      setPromotion({ from, to });
      return;
    }
    const uci = appendMove(current, from, to, role).moves.at(-1);
    setPromotion(undefined);
    if (uci) session.play(uci);
  }

  const status = busy ? 'Saving…' : saved.state !== 'unfinished' ?
    (saved.result === '*' ? 'Practice ended' : saved.result) + ' · ' + saved.reason :
    !playing ? 'Practice paused' : thinking ? opponentName(saved) + ' is thinking…' :
    humanTurn && current.position.isCheck() ? 'Check' : null;

  return <EndgameBoardLayout label="Endgame practice"
    board={<EndgameBoard fen={current.moves.length ? current.fen : saved.initialFen} current={current} shapes={shapes}
        orientation={orientation} active={active} onMove={canMove ? play : undefined}
        onShapes={!busy && !failedWrite && !promotion ? session.setShapes : undefined} />}
    footer={<>
      <div className="endgame-actions">
        <button type="button" className="secondary-button" onClick={() => setOrientation(orientation === 'white' ? 'black' : 'white')}><LichessFlipIcon />Flip board</button>
        <button type="button" className="secondary-button" disabled={!shapes?.length || busy || failedWrite} onClick={() => session.setShapes([])}>Clear drawings</button>
      </div>
      <p className="endgame-help">{drawingHelp}</p>
    </>}>
    <div className="filters-panel endgame-fields endgame-side-panel">
      {status && <p role="status" className="endgame-play-status endgame-feedback notice">{status}</p>}
      <p className="endgame-help">You play {colorName(saved.humanColor)} · {saved.moves.length} plies</p>
      {error && <div role="alert" className="notice error endgame-recovery"><p>{error}</p>
        <div className="endgame-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={session.retry}>{failedWrite ? 'Retry save' : 'Retry opponent'}</button>
          {failedWrite && <button type="button" className="secondary-button" disabled={busy} onClick={session.reload}>Reload saved attempt</button>}
        </div>
      </div>}
      {promotion && <PromotionPicker first={promotionRef} onChoose={role => play(promotion.from, promotion.to, role)} onCancel={() => setPromotion(undefined)} />}
      {saved.state === 'unfinished' && <>
        <div className="endgame-fields-row"><EndgameOpponentFields value={opponent} onChange={session.setOpponent} disabled={failedWrite} /></div>
        {settings && !(opponent.engine === 'maia' ? settings.maiaAvailable : settings.stockfishAvailable) &&
          <p className="endgame-help">{opponentName(opponent)} is unavailable. Follow the local engine installation guide to configure it.</p>}
        <div className="endgame-actions">
          {playing ? <button type="button" className="secondary-button" onClick={() => { session.pause(); setPromotion(undefined); }}>Pause</button> :
            <button type="button" className="primary-button" disabled={busy || failedWrite} onClick={session.resume}>Resume</button>}
          {humanTurn && outcome.claim && <button type="button" className="secondary-button" disabled={busy || failedWrite} onClick={() => session.finish('claim')}>Claim draw ({outcome.claim})</button>}
          <button type="button" className="secondary-button endgame-danger" disabled={busy || failedWrite} onClick={() => session.finish('resign')}>Resign</button>
          <button type="button" className="secondary-button endgame-danger" disabled={busy || failedWrite} onClick={() => session.finish('abandon')}>End practice</button>
        </div>
      </>}
      <div className="endgame-actions">
        <button type="button" className="secondary-button" disabled={!canTakeBack} onClick={() => { setPromotion(undefined); session.takeBack(); }}>Take back</button>
        <button type="button" className="secondary-button" disabled={busy || failedWrite} onClick={() => { session.pause(); onAnalyse(saved); }}>Analyse</button>
      </div>
      <section className="endgame-score results-panel" aria-label="Played moves">
        <ReviewMoves tokens={score.tokens} path={score.path} moveDetails={score.details} />
      </section>
    </div>
  </EndgameBoardLayout>;
}
