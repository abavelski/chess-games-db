import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LichessFlipIcon } from './icons/LichessFlipIcon';
import { castlingSide } from 'chessops/chess';
import { kingCastlesTo, makeSquare, parseSquare, parseUci } from 'chessops/util';
import type { Color } from 'chessops/types';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { endgamePgn } from '../lib/endgames/pgn.mjs';
import { appendMove, replayPosition } from './analysis.mjs';
import { sameEndgameAnnotation } from './endgame-session.mjs';
import { EndgameBoard, drawingHelp } from './EndgameBoard';
import { EndgameBoardLayout } from './EndgameBoardLayout';
import { emptyEndgameAnnotation, EndgameDiscardDialog, PromotionPicker, type EndgameLeaveGuard, type PromotionRole } from './EndgameControls';
import { EnginePanel, EvaluationBar, readReviewPreferences } from './EnginePanel';
import { ReviewMoves } from './ReviewMoves';
import { reviewPgn } from './pgn.mjs';
import { useEngineAnalysis } from './useEngineAnalysis';
import type { EndgameAnnotation, EndgameAttempt } from './endgame-types';

const preferencesKey = 'endgame-analysis-v1';
type AnnotationWrite = { ply: number; revision: number; annotation: EndgameAnnotation };

export function EndgameAnalysis({ initial, active, onResume, onGuard }: {
  initial: EndgameAttempt; active: boolean;
  onResume: (saved: EndgameAttempt) => void; onGuard: (guard: EndgameLeaveGuard | null) => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [ply, setPly] = useState(0);
  const [variation, setVariation] = useState<string[]>();
  const [orientation, setOrientation] = useState<Color>(initial.humanColor);
  const [promotion, setPromotion] = useState<{ from: Key; to: Key }>();
  const [note, setNote] = useState<string>();
  const [leavePosition, setLeavePosition] = useState<(() => void) | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<AnnotationWrite>();
  const busy = useRef(false);
  const promotionRef = useRef<HTMLButtonElement>(null);
  const [prefs] = useState(() => readReviewPreferences(preferencesKey));
  const [display, setDisplay] = useState(prefs.display);
  const [options, setOptions] = useState({ stockfish: false, maia: false, lines: prefs.lines, maiaLines: prefs.maiaLines, rating: prefs.rating, revision: 0 });

  const mainline = useMemo(() => saved.moves.map(move => move.uci), [saved.moves]);
  const score = useMemo(() => reviewPgn(endgamePgn(saved, { scoreOnly: true })), [saved]);
  const paths = useMemo(() => ['', ...score.tokens.filter(token => token.type === 'move').map(token => token.path ?? '')], [score]);
  const current = useMemo(() =>
    replayPosition(saved.initialFen, variation ?? mainline.slice(0, ply)), [saved.initialFen, variation, mainline, ply]);
  const fen = current.moves.length ? current.fen : saved.initialFen;
  const annotation = saved.annotations[ply] ?? emptyEndgameAnnotation;
  const dirty = note !== undefined && note !== annotation.note;
  const editable = active && !saving && !pending && !variation;
  const engines = useEngineAnalysis(current, options, !active);
  const arrows: DrawShape[] = [];
  function addArrow(uci: string | undefined, brush: string) {
    const move = uci && parseUci(uci);
    if (!move || !('from' in move) || !current.position.isLegal(move)) return;
    const castle = castlingSide(current.position, move);
    const to = castle ? kingCastlesTo(current.turn, castle) : move.to;
    arrows.push({ orig: makeSquare(move.from), dest: makeSquare(to), brush });
  }
  if (options.stockfish && display.arrows) for (const line of engines.stockfish.lines) addArrow(line.moves[0], 'engine');
  if (options.maia && display.maiaArrows) for (const candidate of engines.maia.candidates) addArrow(candidate.move, 'maia');

  function beforePositionChange(proceed: () => void) {
    if (busy.current || pending) { setError('Resolve the pending annotation save first.'); return; }
    if (dirty) setLeavePosition(() => proceed);
    else proceed();
  }
  useLayoutEffect(() => {
    onGuard({ status: () => busy.current ? 'busy' : dirty || pending ? 'unsaved' : 'ready' });
    return () => onGuard(null);
  }, [onGuard, dirty, pending]);
  function navigate(to: number) {
    beforePositionChange(() => {
      setPly(Math.max(0, Math.min(mainline.length, to)));
      setVariation(undefined);
      setPromotion(undefined);
      setNote(undefined);
      setError('');
    });
  }
  useEffect(() => { if (promotion) promotionRef.current?.focus(); }, [promotion]);
  useEffect(() => {
    if (!active) return;
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], dialog, [role=slider]'))) return;
      const steps: Record<string, number> = { ArrowLeft: ply - 1, ArrowRight: ply + 1, Home: 0, End: mainline.length };
      if (!Object.hasOwn(steps, event.key)) return;
      event.preventDefault();
      navigate(steps[event.key]);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  function explore(moves: string[]) {
    beforePositionChange(() => {
      try {
        replayPosition(saved.initialFen, moves);
        setNote(undefined);
        setVariation(moves);
        setError('');
      } catch { setError('That line contains an illegal move.'); }
    });
  }
  function move(from: Key, to: Key, role?: PromotionRole) {
    if (!role && current.position.board.get(parseSquare(from)!)?.role === 'pawn' && /[18]$/.test(to)) {
      setPromotion({ from, to });
      return;
    }
    setPromotion(undefined);
    try { explore(appendMove(current, from, to, role).moves); }
    catch { setError('Choose a legal move.'); }
  }

  async function save(write: AnnotationWrite, retry = false, reload = false) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      let latest = retry || reload ? await window.endgames.get({ id: saved.id }) : saved;
      const alreadySaved = retry && sameEndgameAnnotation(latest.annotations[write.ply], write.annotation);
      if (!alreadySaved && !reload) {
        if (latest.revision !== write.revision) throw Error('The attempt changed. Reload it to discard the pending edit.');
        latest = await window.endgames.setAnnotations({ id: latest.id, expectedRevision: write.revision, ply: write.ply, annotation: write.annotation });
      }
      setSaved(latest);
      setPending(undefined);
      setNote(undefined);
      if (reload) setPly(Math.min(ply, latest.moves.length));
    } catch (cause) {
      setPending(write);
      setError(String(cause));
    } finally { busy.current = false; setSaving(false); }
  }
  function annotate(change: Partial<EndgameAnnotation>) {
    if (editable) void save({ ply, revision: saved.revision, annotation: { ...annotation, note: note ?? annotation.note, ...change } });
  }
  async function fileAction(action: () => Promise<unknown>, success: string) {
    setError('');
    setMessage('');
    try {
      const result = await action();
      if (!(result && typeof result === 'object' && 'canceled' in result && result.canceled)) setMessage(success);
    } catch (cause) { setError(String(cause)); }
  }
  const flip = () => setOrientation(value => value === 'white' ? 'black' : 'white');

  return <EndgameBoardLayout label="Endgame analysis"
    board={<EndgameBoard fen={fen} current={current} active={active}
      orientation={orientation} shapes={variation ? undefined : annotation.shapes} autoShapes={arrows}
      onMove={!saving && !pending && !promotion ? move : undefined}
      onShapes={editable && !promotion ? shapes => annotate({ shapes }) : undefined} />}
    evaluation={display.bar && options.stockfish &&
      <EvaluationBar state={engines.stockfish} enabled={active} flipped={orientation === 'black'} />}
    footer={<div className="endgame-fields">
      <div className="endgame-actions" aria-label="Move navigation">
        <button type="button" className="secondary-button" disabled={ply === 0 && !variation} onClick={() => navigate(0)}>First</button>
        <button type="button" className="secondary-button" disabled={ply === 0 && !variation} onClick={() => navigate(ply - 1)}>Previous</button>
        <button type="button" className="secondary-button" disabled={ply === mainline.length && !variation} onClick={() => navigate(ply + 1)}>Next</button>
        <button type="button" className="secondary-button" disabled={ply === mainline.length && !variation} onClick={() => navigate(mainline.length)}>Last</button>
        <button type="button" className="secondary-button" onClick={flip}><LichessFlipIcon />Flip board</button>
      </div>
      {promotion && <PromotionPicker first={promotionRef} onChoose={role => move(promotion.from, promotion.to, role)} onCancel={() => setPromotion(undefined)} />}
      <p className="endgame-review-status" role="status">{variation ? 'Unsaved variation · ' + current.sans.slice(ply).join(' ') : 'Recorded ply ' + ply + ' of ' + mainline.length}</p>
      {variation && <button type="button" className="secondary-button" onClick={() => navigate(ply)}>Return to played line</button>}
      <p className="endgame-help">{drawingHelp}</p>
    </div>}>
    <div className="results-panel endgame-review-details endgame-fields">
      <p className="endgame-review-status">{saved.state === 'unfinished' ? 'In progress' : saved.state === 'abandoned' ? 'Practice ended' : saved.result}{saved.reason ? ' · ' + saved.reason : ''}</p>
      <div className="endgame-transcript">
        <ReviewMoves tokens={score.tokens} path={variation ? '' : paths[ply]} ready={!saving && !pending} onSelect={path => navigate(paths.indexOf(path))} />
        {!mainline.length && <p>No recorded moves.</p>}
      </div>
      {active && <EnginePanel options={options} setOptions={setOptions} display={display} setDisplay={setDisplay} states={engines}
        position={current} onPreview={explore} onFlip={flip} canFlip preferencesKey={preferencesKey} endgame />}
      {!variation && <div className="endgame-fields">
        <label className="field"><span>Position note</span><textarea rows={2} maxLength={4000} value={note ?? annotation.note} disabled={!editable}
          onChange={event => setNote(event.target.value)} /></label>
        <div className="endgame-actions">
          <button type="button" className="primary-button" disabled={!editable || !dirty} onClick={() => annotate({})}>Save note</button>
          <button type="button" className="secondary-button" disabled={!editable || !annotation.shapes.length} onClick={() => annotate({ shapes: [] })}>Clear drawings</button>
          {ply > 0 && ([['?', 2], ['??', 4]] as const).map(([text, nag]) =>
            <button type="button" className="secondary-button" key={nag} disabled={!editable} aria-label={nag === 2 ? 'Mark mistake (?)' : 'Mark blunder (??)'} aria-pressed={annotation.nags.includes(nag)}
              onClick={() => annotate({ nags: [...annotation.nags.filter(value => value !== 2 && value !== 4), ...(annotation.nags.includes(nag) ? [] : [nag])] })}>{text}</button>)}
        </div>
      </div>}
      {saving && <p role="status">Saving annotation…</p>}
      {error && <p role="alert" className="notice error">{error}</p>}
      {pending && <div className="endgame-actions">
        <button type="button" className="secondary-button" disabled={saving} onClick={() => void save(pending, true)}>Retry save</button>
        <button type="button" className="secondary-button" disabled={saving} onClick={() => void save(pending, false, true)}>Reload saved attempt</button>
      </div>}
      <div className="endgame-actions">
        <button type="button" className="secondary-button" onClick={() => void fileAction(() => navigator.clipboard.writeText(fen), 'FEN copied.')}>Copy FEN</button>
        <button type="button" className="secondary-button" onClick={() => void fileAction(() => window.endgames.copyPgn({ id: saved.id }), 'PGN copied.')}>Copy PGN</button>
        <button type="button" className="secondary-button" onClick={() => void fileAction(() => window.endgames.exportPgn({ id: saved.id }), 'PGN exported.')}>Export PGN</button>
        {!variation && ply === mainline.length && saved.state === 'unfinished' &&
          <button type="button" className="primary-button" disabled={saving || !!pending} onClick={() => beforePositionChange(() => onResume(saved))}>Resume</button>}
      </div>
      {message && <p className="notice endgame-feedback" role="status">{message}</p>}
      {active && leavePosition && <EndgameDiscardDialog onCancel={() => setLeavePosition(null)}
        onDiscard={() => { setLeavePosition(null); setNote(undefined); leavePosition(); }} />}
    </div>
  </EndgameBoardLayout>;
}
