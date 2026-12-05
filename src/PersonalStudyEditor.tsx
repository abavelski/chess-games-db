import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Scissors } from 'lucide-react';
import { Path } from '@lichess-org/pgn-viewer/path';
import { chessgroundDests } from 'chessops/compat';
import { parseSquare, makeUci } from 'chessops/util';
import { parseSan } from 'chessops/san';
import { INITIAL_FEN } from 'chessops/fen';
import { PgnBoard, type Viewer } from './PgnBoard';
import { ReviewMoves } from './ReviewMoves';
import { ReviewBoardFrame } from './ReviewBoardFrame';
import { ReviewCommentEditor, ReviewCommentToggle, ReviewNavigation, type ReviewDirection } from './ReviewControls';
import { ordinalPathPart, reviewPgn } from './pgn.mjs';
import { useBoardResize } from './useBoardResize';
import { parseStudy, serializeStudy, identityAtPath, pathForIdentity, positionById, positions } from '../lib/personal-studies/pgn.mjs';
import { addMove, deleteMove, addContinuation } from '../lib/personal-studies/edits.mjs';
import { replayPosition } from './analysis.mjs';
import { useEngineAnalysis } from './useEngineAnalysis';
import { EnginePanel, EvaluationBar, evaluationSource, readReviewPreferences, reviewEngineArrows, reviewEngineBrushes } from './EnginePanel';
import type { AnalysisOptions } from './engine-types';
import { PieceMode } from './PieceMode';
import { PromotionPicker, type PromotionRole } from './EndgameControls';
import { drawingHelp } from './EndgameBoard';
import { annotation, readPersonalComment, setComment, setPersonalComment, setNags, drawings, setDrawings, type StudyShape } from '../lib/personal-studies/annotations.mjs';
import type { StudyDraft } from './personal-studies-types';

const preferencesKey = 'personal-study-review-v1';
const drawingColors = ['green', 'red', 'blue', 'yellow'];

export function PersonalStudyEditor({ draft, active, onChange, disabled = false }: {
  draft: StudyDraft; active: boolean; onChange: (draft: StudyDraft) => void; disabled?: boolean;
}) {
  const viewer = useRef<Viewer | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDetailsElement>(null);
  const commentEditor = useRef<HTMLTextAreaElement>(null);
  const commentEditorId = useId();
  const toolsId = useId();
  const [showCommentEditor, setShowCommentEditor] = useState(false);
  const [ready, setReady] = useState(false);
  const [path, setPath] = useState('');
  const [flipped, setFlipped] = useState(false);
  const resize = useBoardResize('personal-study-board-size-v1');
  const pgn = draft.pgn ?? '*';
  const model = useMemo(() => reviewPgn(pgn, true, { readPersonalComment }), [pgn]);
  const [initialTree] = useState(() => parseStudy(pgn));
  const tree = useRef({ pgn, tree: initialTree });
  if (tree.current.pgn !== pgn) tree.current = { pgn, tree: parseStudy(pgn) };
  const [moveInput, setMoveInput] = useState('');
  const [error, setError] = useState('');
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const selectedId = identityAtPath(tree.current.tree, path);
  const { text: pgnComment, nags } = annotation(tree.current.tree, selectedId);
  const personalComment = model.personalComments.get(path) ?? '';
  const [brush, setBrush] = useState('green');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [preferences] = useState(() => readReviewPreferences(preferencesKey));
  const [options, setOptions] = useState<AnalysisOptions>({
    stockfish: false, maia: false, lc0: false, lines: preferences.lines, maiaLines: preferences.maiaLines,
    lc0Lines: preferences.lc0Lines, lc0BudgetMs: preferences.lc0BudgetMs, rating: preferences.rating, revision: 0,
  });
  const [display, setDisplay] = useState(preferences.display);
  const [pieceMode, setPieceMode] = useState<{ fen: string; orientation: 'white' | 'black'; focus: HTMLElement | null } | null>(null);
  const [suggestion, setSuggestion] = useState<{ path: string; pgn: string; moves: string[] } | null>(null);
  const position = useMemo(() => {
    const entries = new Map(positions(tree.current.tree).map(entry => [entry.path, entry]));
    const moves: string[] = [];
    for (let length = 2; length <= path.length; length += 2) {
      const parent = entries.get(path.slice(0, length - 2));
      const child = entries.get(path.slice(0, length));
      if (!parent || !child) break;
      moves.push(makeUci(parseSan(parent.pos, child.node.data!.san)!));
    }
    return replayPosition(INITIAL_FEN, moves);
  }, [pgn, path]);
  const engines = useEngineAnalysis(position, options, !active || !!pieceMode || disabled);
  const barEngine = evaluationSource(options, display);
  const suggestionHere = suggestion?.path === path && suggestion.pgn === pgn ? suggestion : null;

  function commit(edit: () => string) {
    try {
      const id = edit();
      const output = serializeStudy(tree.current.tree);
      const target = pathForIdentity(tree.current.tree, id);
      if (output === tree.current.pgn) viewer.current?.toPath(new Path(target), false);
      else {
        tree.current.pgn = output;
        setPath(target);
        onChange({ ...draft, pgn: output });
      }
      setError('');
      return true;
    } catch (cause) {
      tree.current.tree = parseStudy(tree.current.pgn);
      setError(String(cause));
      return false;
    }
  }

  function play(input: string) {
    setPromotion(null);
    if (commit(() => addMove(tree.current.tree, selectedId, input))) setMoveInput('');
    else viewer.current?.toPath(new Path(path), false);
  }

  function updateAnnotations(edit: () => void) {
    return commit(() => {
      edit();
      return selectedId;
    });
  }

  function draw(shapes: StudyShape[]) {
    if (!updateAnnotations(() => setDrawings(tree.current.tree, selectedId, shapes))) viewer.current?.toPath(new Path(path), false);
  }

  const handlers = useRef({ play, draw });
  handlers.current = { play, draw };
  const editable = active && !disabled && !pieceMode && !promotion;
  const configureBoard = useCallback((board: Viewer) => {
    if (!board.ground) return;
    const boardPath = board.path.path;
    const current = positionById(tree.current.tree, identityAtPath(tree.current.tree, boardPath));
    setFlipped(board.orientation() === 'black');
    board.ground.set({
      fen: current.fen,
      check: current.pos.isCheck(),
      lastMove: board.cgState().lastMove,
      drawable: {
        enabled: !!editable && display.book, visible: true,
        autoShapes: active && !pieceMode && boardPath === path && board.opts.pgn === pgn ? reviewEngineArrows(options, display, engines) : [],
        brushes: { ...board.ground.state.drawable.brushes, ...reviewEngineBrushes },
        shapes: display.book ? drawings(tree.current.tree, current.node.id) : [],
        onChange: shapes => handlers.current.draw(shapes.filter((shape): shape is StudyShape => !!shape.brush && drawingColors.includes(shape.brush))),
      },
      turnColor: current.pos.turn,
      movable: {
        free: false, color: editable ? current.pos.turn : undefined, dests: editable ? chessgroundDests(current.pos) : new Map(),
        events: { after: (from, to) => {
          if (current.pos.board.get(parseSquare(from)!)?.role === 'pawn' && /[18]$/.test(to)) {
            board.toPath(board.path, false);
            setPromotion({ from, to });
          } else handlers.current.play(from + to);
        } },
      },
      draggable: { enabled: !!editable }, selectable: { enabled: !!editable }, premovable: { enabled: false },
    });
  }, [active, editable, path, pgn, pieceMode, options, display, engines]);

  const onReady = useCallback((board: Viewer | null) => { viewer.current = board; setReady(!!board); }, []);
  const select = useCallback((value: string) => viewer.current?.toPath(new Path(value), false), []);
  const go = useCallback((direction: ReviewDirection) => viewer.current?.goTo(direction, false), []);
  const flip = () => viewer.current?.flip();
  const move = model.tokens.find(token => token.type === 'move' && token.path === path);
  const canGoNext = model.tokens.some(token => token.type === 'move' && token.path === path + ordinalPathPart(0));
  const canGoLast = model.tokens.some(token => token.type === 'move' && token.path === ordinalPathPart(0));
  useEffect(() => {
    if (active && !tools.current?.contains(document.activeElement)) {
      transcript.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
    }
  }, [active, path]);
  useEffect(() => {
    if (showCommentEditor) commentEditor.current?.focus();
  }, [showCommentEditor]);
  useEffect(() => {
    if (!active || pieceMode || promotion) return;
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select, dialog, [data-board-resize], [role="textbox"]'))) return;
      const directions: Record<string, ReviewDirection> = {
        Home: 'first', End: 'last', ArrowUp: 'first', ArrowDown: 'last',
        ArrowLeft: event.shiftKey ? 'first' : 'prev', ArrowRight: event.shiftKey ? 'last' : 'next',
      };
      if (Object.hasOwn(directions, event.key)) go(directions[event.key]);
      else if (event.key.toLowerCase() === 'f') viewer.current?.flip();
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [active, promotion, pieceMode, go]);

  const editComment = useCallback((value: string) => {
    select(value);
    setShowCommentEditor(true);
    commentEditor.current?.focus();
  }, [select]);

  return <div className={'study-review review-workspace' + (resize.resizing ? ' resizing-board' : '')} ref={resize.workspace}>
    <section className="review-board" aria-label="Personal study board" data-fen={position.fen}>
      <ReviewBoardFrame resize={resize} evaluation={barEngine &&
        <EvaluationBar state={engines[barEngine]} engine={barEngine} enabled={active} flipped={flipped} />}>
        <PgnBoard pgn={pgn} review ordinalPaths reviewPath={path} onReady={onReady} onPathChange={setPath} configureBoard={configureBoard} />
      </ReviewBoardFrame>
      <div className="review-board-footer" ref={resize.footer}>
        <ReviewNavigation move={move} canGoBack={ready && !!path} canGoNext={ready && canGoNext}
          canGoLast={ready && canGoLast} onNavigate={go} />
        <p className="review-help">← / → moves · Home / End first / last · F flips</p>
      </div>
    </section>
    <section className="review-score" aria-label="Study moves and annotations">
      <EnginePanel options={options} setOptions={setOptions} display={display} setDisplay={setDisplay} states={engines}
        position={position} onFlip={flip} canFlip={ready} preferencesKey={preferencesKey} study
        onPreview={moves => {
          const continuation = moves.slice(position.moves.length);
          if (editable && continuation.length) setSuggestion({ path, pgn, moves: continuation });
        }}
        toolbarActions={<>
          <ReviewCommentToggle editorId={commentEditorId} open={showCommentEditor} hasComment={!!personalComment}
            disabled={!ready || !editable} onToggle={() => setShowCommentEditor(value => !value)} />
          <button type="button" className="review-comment-button" aria-label="Delete selected move and descendants" title="Delete selected move and descendants"
            disabled={!editable || !path} onClick={() => commit(() => deleteMove(tree.current.tree, selectedId))}><Scissors size={17} aria-hidden="true" /></button>
          <button type="button" aria-controls={toolsId} onClick={() => {
            if (!tools.current) return;
            tools.current.open = true;
            tools.current.scrollIntoView({ block: 'start' });
            tools.current.querySelector('summary')?.focus({ preventScroll: true });
          }}>Move tools</button>
          <button type="button" className="review-piece-mode-button" disabled={!ready || !editable} onClick={event => {
            setPieceMode({ fen: position.fen, orientation: viewer.current?.orientation() ?? 'white', focus: event.currentTarget });
          }}>Piece mode</button>
        </>} />
      {error && <p className="notice error" role="alert">{error}</p>}
      {showCommentEditor && <ReviewCommentEditor id={commentEditorId} textareaRef={commentEditor} value={personalComment} disabled={!editable}
        maxLength={24000} onChange={value => updateAnnotations(() => setPersonalComment(tree.current.tree, selectedId, value))} />}
      {suggestionHere && <div className="study-suggestion notice">
        <p>Suggested continuation · {suggestionHere.moves.join(' ')}</p>
        <div className="study-actions">
          <button type="button" className="primary-button" disabled={!editable} onClick={() => {
            if (commit(() => addContinuation(tree.current.tree, selectedId, suggestionHere.moves))) setSuggestion(null);
          }}>Add suggested continuation</button>
          <button type="button" className="secondary-button" onClick={() => setSuggestion(null)}>Cancel suggestion</button>
        </div>
      </div>}
      <div className="review-transcript" ref={transcript}>
        <details className="study-tools" id={toolsId} ref={tools}><summary>Move and drawing tools</summary>
          <form className="study-actions" onSubmit={event => { event.preventDefault(); if (editable) play(moveInput); }}>
            <label className="field"><span>Enter move (SAN or UCI)</span><input aria-label="Study move" value={moveInput} onChange={event => setMoveInput(event.target.value)} disabled={!editable} /></label>
            <button type="submit" className="primary-button" disabled={!editable || !moveInput}>Add move</button>
          </form>
          {pgnComment && <label className="field study-pgn-comment"><span>Existing PGN comment</span>
            <textarea key={selectedId + ':' + pgnComment} rows={2} maxLength={24000} defaultValue={pgnComment} disabled={!editable}
              onBlur={event => {
                if (event.target.value === pgnComment) return;
                updateAnnotations(() => setComment(tree.current.tree, selectedId, event.target.value));
              }} />
          </label>}
          <fieldset disabled={!editable || !path}><legend>Move glyphs</legend>
            <div className="study-actions">{['!', '?', '!!', '??', '!?', '?!'].map((glyph, index) => {
              const nag = index + 1;
              return <button type="button" className="secondary-button" key={glyph} aria-pressed={nags.includes(nag)}
                onClick={() => updateAnnotations(() => setNags(tree.current.tree, selectedId, nags.includes(nag) ? nags.filter(value => value !== nag) : [...nags, nag]))}>{glyph}</button>;
            })}</div>
            <label className="field"><span>Numeric glyphs (comma separated)</span><input aria-label="Study NAGs" key={selectedId + ':' + nags.join(',')}
              defaultValue={nags.join(',')} onBlur={event => {
                if (event.target.value === nags.join(',')) return;
                const values = event.target.value.trim() ? event.target.value.split(',').map(Number) : [];
                updateAnnotations(() => setNags(tree.current.tree, selectedId, values));
              }} /></label>
          </fieldset>
          <fieldset disabled={!editable}><legend>Arrows and square highlights</legend>
            <p>{drawingHelp}</p>
            <div className="study-actions">
              <label className="field"><span>Color</span><select aria-label="Study drawing color" value={brush} onChange={event => setBrush(event.target.value)}>{drawingColors.map(color => <option key={color}>{color}</option>)}</select></label>
              <label className="field"><span>From square</span><input aria-label="Study drawing origin" maxLength={2} value={origin} onChange={event => setOrigin(event.target.value)} /></label>
              <label className="field"><span>To square (empty for highlight)</span><input aria-label="Study drawing destination" maxLength={2} value={destination} onChange={event => setDestination(event.target.value)} /></label>
              <button type="button" className="secondary-button" onClick={() => {
                const shape = { brush, orig: origin, dest: destination || undefined } as StudyShape;
                const current = drawings(tree.current.tree, selectedId);
                const same = (item: StudyShape) => item.brush === shape.brush && item.orig === shape.orig && item.dest === shape.dest;
                draw(current.some(same) ? current.filter(item => !same(item)) : [...current, shape]);
              }}>Toggle drawing</button>
              <button type="button" className="secondary-button" onClick={() => draw([])}>Clear position drawings</button>
            </div>
          </fieldset>
        </details>
        <ReviewMoves tokens={model.tokens} path={path} ready={ready} onSelect={select} showGlyphDescriptions={display.glyphDescriptions}
          personalComments={model.personalComments} onEditComment={editComment} />
      </div>
    </section>
    {active && promotion && <StudyPromotion onChoose={role => play(promotion.from + promotion.to + (role === 'knight' ? 'n' : role[0]))}
      onCancel={() => setPromotion(null)} />}
    {active && pieceMode && <PieceMode fen={pieceMode.fen} orientation={pieceMode.orientation} onReturn={() => {
      setPieceMode(null);
      requestAnimationFrame(() => { if (pieceMode.focus?.isConnected) pieceMode.focus.focus({ preventScroll: true }); });
    }} />}
  </div>;
}

function StudyPromotion({ onChoose, onCancel }: { onChoose: (role: PromotionRole) => void; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    first.current?.focus();
    return () => element?.close();
  }, []);
  return <dialog className="workspace-dialog" ref={dialog} aria-label="Choose promotion" onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2>Promote pawn to</h2>
    <PromotionPicker first={first} onChoose={onChoose} onCancel={onCancel} />
  </dialog>;
}
