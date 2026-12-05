import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { LichessFlipIcon } from './icons/LichessFlipIcon';
import { makeFen } from 'chessops/fen';
import { parseComment } from 'chessops/pgn';
import { castlingSide } from 'chessops/chess';
import { kingCastlesTo, makeSquare, makeUci, parseSquare, parseUci } from 'chessops/util';
import type { Color } from 'chessops/types';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { endgamePgn } from '../lib/endgames/pgn.mjs';
import { appendMove, replayPosition } from './analysis.mjs';
import { validateEndgameFen } from './endgame-position.mjs';
import { sameEndgameAnnotation } from './endgame-session.mjs';
import { EndgameBoard, drawingHelp } from './EndgameBoard';
import { EndgameBoardLayout } from './EndgameBoardLayout';
import { emptyEndgameAnnotation, EndgameDiscardDialog, PromotionPicker, type EndgameLeaveGuard, type PromotionRole } from './EndgameControls';
import { EnginePanel, EvaluationBar, evaluationSource, readReviewPreferences } from './EnginePanel';
import { ReviewMoves } from './ReviewMoves';
import { commentText, extendReviewPosition, ordinalPathPart, reviewPgn } from './pgn.mjs';
import { useEngineAnalysis } from './useEngineAnalysis';
import type { AnalysisOptions } from './engine-types';
import type { EndgameAnnotation, EndgameAttempt, EndgameDraft, EndgameShape } from './endgame-types';

const preferencesKey = 'endgame-analysis-v1';
type AnnotationWrite = { ply: number; revision: number; annotation: EndgameAnnotation };
type TrialLine = { pgn: string; from: string };
export type EndgameReviewPosition = { path: string; variation?: TrialLine; orientation: Color };

function studyScore(pgn: string) {
  const positions = new Map<string, { fen: string; uci?: string; san?: string; ply?: number; shapes: EndgameShape[] }>();
  const score = reviewPgn(pgn, true, { allowNullMoves: true, onPosition: ({ path, position, move, san, ply, comments }) => {
    const shapes = (comments ?? []).flatMap(comment => parseComment(commentText(comment, true)).shapes).map(({ color, from, to }) => ({
      brush: color, orig: makeSquare(from), ...(from === to ? {} : { dest: makeSquare(to) }),
    }));
    positions.set(path, { fen: makeFen(position.toSetup()), uci: move && makeUci(move), san, ply, shapes });
  } });
  const mainlineChild = ordinalPathPart(0);
  let lastPath = '';
  while (positions.has(lastPath + mainlineChild)) lastPath += mainlineChild;
  return { score, positions, lastPath };
}

export function EndgameAnalysis({ initial, reviewPosition, active, onResume, onPractice, onGuard }: {
  initial: EndgameAttempt; reviewPosition?: EndgameReviewPosition; active: boolean;
  onResume: (saved: EndgameAttempt) => void; onGuard: (guard: EndgameLeaveGuard | null) => void;
  onPractice: (draft: EndgameDraft, saved: EndgameAttempt, reviewPosition: EndgameReviewPosition) => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [path, setPath] = useState(reviewPosition?.path ?? '');
  const [variation, setVariation] = useState(reviewPosition?.variation);
  const [orientation, setOrientation] = useState<Color>(reviewPosition?.orientation ?? initial.humanColor);
  const [promotion, setPromotion] = useState<{ from: Key; to: Key }>();
  const [note, setNote] = useState<string>();
  const [leavePosition, setLeavePosition] = useState<(() => void) | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<AnnotationWrite>();
  const busy = useRef(false);
  const promotionRef = useRef<HTMLButtonElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const [prefs] = useState(() => readReviewPreferences(preferencesKey));
  const [display, setDisplay] = useState(prefs.display);
  const [options, setOptions] = useState<AnalysisOptions>({
    stockfish: false, maia: false, lc0: false, lines: prefs.lines, maiaLines: prefs.maiaLines,
    lc0Lines: prefs.lc0Lines, lc0BudgetMs: prefs.lc0BudgetMs, rating: prefs.rating, revision: 0,
  });

  const imported = !!saved.studyPgn;
  const basePgn = useMemo(() => endgamePgn(saved, { includeOpponent: false }), [saved]);
  const pgn = variation?.pgn ?? basePgn;
  const { score, positions, lastPath } = useMemo(() => studyScore(pgn), [pgn]);
  const current = useMemo(() => {
    const moves: string[] = [];
    let ancestor = path;
    while (ancestor) {
      const node = positions.get(ancestor)!;
      // A pass changes the position for study. Engine history starts from the resulting board.
      if (!node.uci) return replayPosition(node.fen, moves.reverse());
      moves.push(node.uci);
      ancestor = ancestor.slice(0, -2);
    }
    return replayPosition(saved.initialFen, moves.reverse());
  }, [positions, path, saved.initialFen]);
  const data = positions.get(path);
  const fen = path ? data!.fen : saved.initialFen;
  const ply = path.length / 2;
  const childPath = path + ordinalPathPart(0);
  const nextPath = positions.has(childPath) ? childPath : undefined;
  const result = score.headers.find(([tag]) => tag === 'Result')?.[1];
  const root = useMemo(() => validateEndgameFen(saved.initialFen), [saved.initialFen]);
  const selected = useMemo(() => validateEndgameFen(fen), [fen]);
  const annotation = saved.annotations[ply] ?? emptyEndgameAnnotation;
  const dirty = note !== undefined && note !== annotation.note;
  const showEditor = !imported && !variation;
  const editable = active && !saving && !pending && showEditor;
  const engines = useEngineAnalysis(current, options, !active);
  const barEngine = evaluationSource(options, display);
  const sourceShapes = imported ? data?.shapes : undefined;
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
  if (options.lc0 && display.lc0Arrows) for (const line of engines.lc0.lines) addArrow(line.moves[0], 'leela');

  function beforePositionChange(proceed: () => void) {
    if (busy.current || pending) { setError('Resolve the pending annotation save first.'); return; }
    if (dirty) setLeavePosition(() => proceed);
    else proceed();
  }
  useLayoutEffect(() => {
    onGuard({ status: () => busy.current ? 'busy' : dirty || pending ? 'unsaved' : 'ready' });
    return () => onGuard(null);
  }, [onGuard, dirty, pending]);
  function navigate(to: string, resetVariation = false) {
    if (!resetVariation && (to === path || !positions.has(to))) return;
    beforePositionChange(() => {
      setPath(to);
      if (resetVariation) setVariation(undefined);
      setPromotion(undefined);
      setNote(undefined);
      setError('');
    });
  }
  useEffect(() => { if (promotion) promotionRef.current?.focus(); }, [promotion]);
  useEffect(() => {
    transcript.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
  }, [path]);
  useEffect(() => {
    if (!active) return;
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], dialog, [role=slider]'))) return;
      if (event.key.toLowerCase() === 'f') { event.preventDefault(); flip(); return; }
      const steps: Record<string, string | undefined> = { ArrowLeft: path.slice(0, -2), ArrowRight: nextPath, Home: '', End: lastPath };
      if (!Object.hasOwn(steps, event.key) || steps[event.key] === undefined) return;
      event.preventDefault();
      navigate(steps[event.key]!);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  function explore(moves: string[]) {
    beforePositionChange(() => {
      try {
        const next = extendReviewPosition(pgn, path, moves.slice(current.moves.length));
        if (imported && positions.has(next.path)) {
          setPath(next.path);
          setError('');
          return;
        }
        reviewPgn(next.pgn, true, { allowNullMoves: true });
        setNote(undefined);
        setVariation({ pgn: next.pgn, from: variation?.from ?? path });
        setPath(next.path);
        setError('');
      } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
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
      if (reload) setPath(path.slice(0, latest.moves.length * 2));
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
  function practice(position: typeof root) {
    if (position.kind !== 'valid' || position.outcome.result !== '*') return;
    beforePositionChange(() => onPractice({
      title: saved.title, initialFen: position.fen, humanColor: imported ? position.current.turn : saved.humanColor,
      engine: saved.engine, rating: saved.rating, tags: saved.tags,
    }, saved, { path, variation, orientation }));
  }

  return <EndgameBoardLayout label="Endgame analysis"
    board={<EndgameBoard fen={fen} current={current} active={active}
      orientation={orientation} shapes={sourceShapes ?? (variation ? undefined : annotation.shapes)} autoShapes={arrows}
      onMove={!saving && !pending && !promotion ? move : undefined}
      onShapes={editable && !promotion ? shapes => annotate({ shapes }) : undefined} />}
    evaluation={barEngine &&
      <EvaluationBar state={engines[barEngine]} engine={barEngine} enabled={active} flipped={orientation === 'black'} />}
    footer={<div className="endgame-fields">
      <div className="review-controls" role="group" aria-label="Move navigation">
        <button type="button" aria-label="First" title="First position (Home)" disabled={!path} onClick={() => navigate('')}><ChevronsLeft size={21} aria-hidden="true" /></button>
        <button type="button" aria-label="Previous" title="Previous move (Left arrow)" disabled={!path} onClick={() => navigate(path.slice(0, -2))}><ChevronLeft size={24} aria-hidden="true" /></button>
        <span aria-live="polite">{data?.ply ? `${Math.ceil(data.ply / 2)}${data.ply % 2 ? '.' : '…'} ${data.san}` : 'Starting position'}</span>
        <button type="button" aria-label="Next" title="Next move (Right arrow)" disabled={nextPath === undefined} onClick={() => nextPath !== undefined && navigate(nextPath)}><ChevronRight size={24} aria-hidden="true" /></button>
        <button type="button" aria-label="Last" title="Last mainline position (End)" disabled={path === lastPath} onClick={() => navigate(lastPath)}><ChevronsRight size={21} aria-hidden="true" /></button>
      </div>
      <div className="endgame-actions">
        <button type="button" className="secondary-button" onClick={flip}><LichessFlipIcon />Flip board</button>
        {variation && <button type="button" className="secondary-button" onClick={() => navigate(variation.from, true)}>{imported ? 'Return to study line' : 'Return to played line'}</button>}
      </div>
      {promotion && <PromotionPicker first={promotionRef} onChoose={role => move(promotion.from, promotion.to, role)} onCancel={() => setPromotion(undefined)} />}
      <p className="endgame-help">← / → moves · Home / End first / last · F flips{showEditor && <><br />{drawingHelp}</>}</p>
    </div>}>
    <div className="results-panel endgame-review-details endgame-fields">
      <div className="endgame-actions">
        <button type="button" className="primary-button" disabled={root.kind !== 'valid' || root.outcome.result !== '*' || saving || !!pending} onClick={() => practice(root)}>Practice from start</button>
        {path && <button type="button" className="primary-button" disabled={selected.kind !== 'valid' || selected.outcome.result !== '*' || saving || !!pending} onClick={() => practice(selected)}>Practice from here</button>}
        {!imported && !variation && ply === saved.moves.length && saved.state === 'unfinished' &&
          <button type="button" className="secondary-button" disabled={saving || !!pending} onClick={() => beforePositionChange(() => onResume(saved))}>Resume</button>}
      </div>
      <p className="endgame-review-status">{imported ? (result && result !== '*' ? result : 'Study score') :
        (saved.state === 'unfinished' ? 'In progress' : saved.state === 'abandoned' ? 'Practice ended' : saved.result) + (saved.reason ? ' · ' + saved.reason : '')}</p>
      <div className="endgame-transcript review-transcript" ref={transcript}>
        <ReviewMoves tokens={score.tokens} path={path} ready={active && !saving && !pending} onSelect={navigate} showGlyphDescriptions={display.glyphDescriptions} />
        {!score.tokens.length && <p>No recorded moves.</p>}
      </div>
      {active && <EnginePanel options={options} setOptions={setOptions} display={display} setDisplay={setDisplay} states={engines}
        position={current} onPreview={explore} onFlip={flip} canFlip preferencesKey={preferencesKey} endgame />}
      {showEditor && <div className="endgame-fields">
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
      </div>
      {message && <p className="notice endgame-feedback" role="status">{message}</p>}
      {active && leavePosition && <EndgameDiscardDialog onCancel={() => setLeavePosition(null)}
        onDiscard={() => { setLeavePosition(null); setNote(undefined); leavePosition(); }} />}
    </div>
  </EndgameBoardLayout>;
}
