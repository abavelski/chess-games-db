import { useEffect, useRef, useState } from 'react';
import { Eye, Settings } from 'lucide-react';
import { LichessFlipIcon } from './icons/LichessFlipIcon';
import { linePreview, type AnalysisPosition } from './analysis.mjs';
import type { AnalysisOptions, EngineName, EngineState, EngineLine } from './engine-types';
import type { DrawShape } from '@lichess-org/chessground/draw';
import { makeSquare, parseUci } from 'chessops/util';
import { showReviewEngine } from './review-engine-visibility';

export interface ReviewDisplay {
  glyphDescriptions: boolean; criticalStudy: boolean; book: boolean;
  lines: boolean; maiaLines: boolean; lc0Lines: boolean; arrows: boolean; maiaArrows: boolean; lc0Arrows: boolean;
  bar: boolean; barEngine: 'stockfish' | 'lc0';
}
const reviewPreferencesKey = 'review-analysis-v1';
const lc0BudgetChoices = [1000, 3000, 5000, 10000, 30000];
const reviewEngines = [
  { engine: 'stockfish', label: 'Stockfish', color: 'Green' },
  { engine: 'maia', label: 'Maia', color: 'Purple' },
  { engine: 'lc0', label: 'Leela', color: 'Blue' },
] as const;
const visibleEngines = reviewEngines.filter(({ engine }) => showReviewEngine(engine));
const scoredEngines = (['stockfish', 'lc0'] as const).filter(showReviewEngine);
export const reviewEngineBrushes = {
  engine: { key: 'engine', color: '#27854c', opacity: 0.75, lineWidth: 9 },
  human: { key: 'human', color: '#9155c2', opacity: 0.9, lineWidth: 5 },
  leela: { key: 'leela', color: '#2775ae', opacity: 0.9, lineWidth: 7 },
};

export function reviewEngineArrows(options: AnalysisOptions, display: ReviewDisplay, states: Record<EngineName, EngineState>): DrawShape[] {
  const shapes: DrawShape[] = [];
  function addArrows(moves: (string | undefined)[], brush: keyof typeof reviewEngineBrushes) {
    moves.forEach((uci, index) => {
      const move = uci && parseUci(uci);
      if (!move || !('from' in move)) return;
      shapes.push({ orig: makeSquare(move.from), dest: makeSquare(move.to), brush,
        modifiers: { lineWidth: Math.max(2, reviewEngineBrushes[brush].lineWidth - index) } });
    });
  }
  if (options.stockfish && display.arrows) addArrows(states.stockfish.lines.map(line => line.moves[0]), 'engine');
  if (options.maia && display.maiaArrows) addArrows(states.maia.candidates.map(candidate => candidate.move), 'human');
  if (options.lc0 && display.lc0Arrows) addArrows(states.lc0.lines.map(line => line.moves[0]), 'leela');
  return shapes;
}
export function readReviewPreferences(preferencesKey = reviewPreferencesKey) {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(preferencesKey) || '{}') ?? {}; }
  catch { /* Storage may be disabled or damaged. */ }
  const prefs = stored as Record<string, unknown>;
  const lineCount = (value: unknown, fallback: number) => value === 1 || value === 3 || value === 5 ? value : fallback;
  const display: ReviewDisplay = {
    glyphDescriptions: prefs.glyphDescriptions === true, criticalStudy: prefs.criticalStudy === true, book: prefs.book !== false,
    lines: prefs.lines !== false, maiaLines: prefs.maiaLines !== false, lc0Lines: prefs.lc0Lines !== false,
    arrows: prefs.arrows !== false, maiaArrows: prefs.maiaArrows !== false, lc0Arrows: prefs.lc0Arrows !== false,
    bar: prefs.bar === true, barEngine: prefs.barEngine === 'lc0' ? 'lc0' : 'stockfish',
  };
  return {
    display, lines: lineCount(prefs.lineCount, 3), maiaLines: lineCount(prefs.maiaLineCount, 5), lc0Lines: lineCount(prefs.lc0LineCount, 3),
    lc0BudgetMs: typeof prefs.lc0BudgetMs === 'number' && lc0BudgetChoices.includes(prefs.lc0BudgetMs) ? prefs.lc0BudgetMs : undefined,
    rating: typeof prefs.rating === 'number' && Number.isInteger(prefs.rating) && prefs.rating >= 600 && prefs.rating <= 2600 ? prefs.rating : 1500,
  };
}
export function formatScore(score?: EngineLine['score']) {
  if (!score) return '—';
  const prefix = score.bound === 'lowerbound' ? '≥' : score.bound === 'upperbound' ? '≤' : '';
  return prefix + (score.type === 'mate' ? `#${score.value}` : `${score.value >= 0 ? '+' : ''}${(score.value / 100).toFixed(2)}`);
}
export function evaluationSource(options: AnalysisOptions, display: ReviewDisplay) {
  if (!display.bar) return undefined;
  if (showReviewEngine(display.barEngine) && options[display.barEngine]) return display.barEngine;
  return scoredEngines.find(engine => options[engine]);
}

export function EvaluationBar({ state, enabled, flipped, engine = 'stockfish' }: {
  state: EngineState; enabled: boolean; flipped: boolean; engine?: 'stockfish' | 'lc0';
}) {
  const label = engine === 'lc0' ? 'Leela' : 'Stockfish';
  const score = enabled ? state.lines[0]?.score : undefined;
  const value = score ? score.type === 'mate' ? (score.winner ? score.winner === 'white' ? 100 : 0 : score.value >= 0 ? 100 : 0) : 100 / (1 + Math.exp(-score.value / 350)) : 50;
  return <div className={'evaluation-bar' + (flipped ? ' flipped' : '')} aria-label={`${label} evaluation from White's perspective: ${formatScore(score)}`} title={`${label} evaluation ${formatScore(score)} · ${enabled ? state.status : 'off'}`}>
    <div className="evaluation-white" style={{ height: `${value}%` }} />
    <span>{formatScore(score)}</span>
  </div>;
}
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: () => void }) {
  return <button type="button" aria-pressed={value} onClick={onChange}>{label}</button>;
}
export function EnginePanel({ options, setOptions, display, setDisplay, states, position, onPreview, onFlip, canFlip, toolbarActions, preferencesKey = reviewPreferencesKey, endgame = false, study = false }: {
  toolbarActions?: React.ReactNode;
  preferencesKey?: string; endgame?: boolean; study?: boolean;
  options: AnalysisOptions; setOptions: React.Dispatch<React.SetStateAction<AnalysisOptions>>;
  display: ReviewDisplay; setDisplay: React.Dispatch<React.SetStateAction<ReviewDisplay>>;
  states: Record<EngineName, EngineState>; position: AnalysisPosition | null;
  onPreview: (moves: string[]) => void; onFlip: () => void; canFlip: boolean;
}) {
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    try { localStorage.setItem(preferencesKey, JSON.stringify({
      ...display, lineCount: options.lines, maiaLineCount: options.maiaLines, lc0LineCount: options.lc0Lines,
      lc0BudgetMs: options.lc0BudgetMs, rating: options.rating,
    })); } catch { /* Storage may be disabled. */ }
  }, [display, options.lines, options.maiaLines, options.lc0Lines, options.lc0BudgetMs, options.rating, preferencesKey]);
  return <div className="review-analysis" aria-label="Position analysis">
    <div className="analysis-toggles">
      <button className="review-settings-button" onClick={() => setSetup(true)} aria-label="Game review settings" title="Game review settings" aria-haspopup="dialog"><Settings size={17} aria-hidden="true" /></button>
      {visibleEngines.map(({ engine, label }) => <Toggle key={engine} label={label} value={options[engine]}
        onChange={() => setOptions(current => ({ ...current, [engine]: !current[engine] }))} />)}
      {toolbarActions}
    </div>
    {showReviewEngine('stockfish') && options.stockfish && <ScoredAnalysis label="Stockfish" className="stockfish-analysis" state={states.stockfish}
      position={display.lines ? position : null} count={options.lines} onPreview={onPreview} />}
    {showReviewEngine('maia') && options.maia && <section className="maia-analysis" aria-label="Maia predictions">
      <p className="engine-status" role="status">Maia · {options.rating} · {states.maia.status}</p>
      {states.maia.error && <p className="engine-error" role="alert">{states.maia.error}</p>}
      <div className="maia-candidates">{display.maiaLines && position && states.maia.candidates.slice(0, options.maiaLines).map(candidate => <button key={candidate.move} onClick={() => onPreview([...position.moves, candidate.move])}>
        {linePreview(position, [candidate.move])[0]?.san || candidate.move} <strong>{(candidate.probability * 100).toFixed(1)}%</strong>
      </button>)}</div>
    </section>}
    {showReviewEngine('lc0') && options.lc0 && <ScoredAnalysis label="Leela" className="leela-analysis" state={states.lc0}
      position={display.lc0Lines ? position : null} count={options.lc0Lines} onPreview={onPreview} />}
    {setup && <ReviewPreferences options={options} setOptions={setOptions} display={display} setDisplay={setDisplay} onClose={() => setSetup(false)} onFlip={onFlip} canFlip={canFlip} endgame={endgame} study={study} />}
  </div>;
}
function ScoredAnalysis({ label, className, state, position, count, onPreview }: {
  label: string; className: string; state: EngineState; position: AnalysisPosition | null; count: number; onPreview: (moves: string[]) => void;
}) {
  return <section className={className} aria-label={label + ' analysis'}>
    <p className="engine-status" role="status">{label} · {state.status}{state.lines[0] ? ` · depth ${state.lines[0].depth}` : ''}</p>
    {state.error && <p className="engine-error" role="alert">{state.error}</p>}
    {position && state.lines.slice(0, count).map(line => <div className="engine-line" key={line.rank}>
      <strong>{formatScore(line.score)}</strong>
      <div>{linePreview(position, line.moves).map((item, index) =>
        <button type="button" key={index} title={`Explore ${item.san}`} onClick={() => onPreview(item.moves)}>{item.san}</button>)}</div>
    </div>)}
  </section>;
}
function ReviewPreferences({ options, setOptions, display, setDisplay, onClose, onFlip, canFlip, endgame, study }: {
  options: AnalysisOptions; setOptions: React.Dispatch<React.SetStateAction<AnalysisOptions>>;
  display: ReviewDisplay; setDisplay: React.Dispatch<React.SetStateAction<ReviewDisplay>>;
  onClose: () => void; onFlip: () => void; canFlip: boolean; endgame: boolean; study: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current; element?.showModal();
    return () => element?.close();
  }, []);
  const checkbox = (key: Exclude<keyof ReviewDisplay, 'barEngine'>, label: string) => <label className="engine-preference-check">
    <input type="checkbox" checked={display[key]} onChange={event => setDisplay(current => ({ ...current, [key]: event.target.checked }))} />{label}
  </label>;
  const lineCount = (key: 'lines' | 'maiaLines' | 'lc0Lines', label: string) => <label>{label}<select aria-label={label} value={options[key]} onChange={event => setOptions(current => ({ ...current, [key]: Number(event.target.value) }))}>
    {[1, 3, 5].map(value => <option key={value}>{value}</option>)}
  </select></label>;
  return <dialog ref={dialog} className="engine-setup" aria-labelledby="review-settings-title" onCancel={onClose}>
    <h2 id="review-settings-title">Game review settings</h2>
    <div className="review-settings-actions analysis-toggles">
      <button className="review-flip-button" onClick={onFlip} disabled={!canFlip} aria-label="Flip board" title="Flip board (F)"><LichessFlipIcon />Flip board</button>
      {!endgame && !study && <button className="review-study-button" aria-pressed={display.criticalStudy}
        title="Reveal the score through one critical position or medal at a time. Use the eye beside a marker to reveal more without moving the board."
        onClick={() => setDisplay(current => ({ ...current, criticalStudy: !current.criticalStudy }))}><Eye size={16} aria-hidden="true" />Study stops</button>}
    </div>
    {visibleEngines.length > 0 && <div className="engine-preferences-grid">
    {showReviewEngine('stockfish') && <fieldset><legend>Stockfish</legend>
      {checkbox('lines', 'Stockfish lines')}
      {lineCount('lines', 'Stockfish line count')}
      {checkbox('arrows', 'Stockfish arrows')}
    </fieldset>}
    {showReviewEngine('lc0') && <fieldset><legend>Leela Chess Zero</legend>
      {checkbox('lc0Lines', 'Leela lines')}
      {lineCount('lc0Lines', 'Leela line count')}
      {checkbox('lc0Arrows', 'Leela arrows')}
      <label>Leela search time<select aria-label="Leela search time" value={options.lc0BudgetMs ?? ''} onChange={event => {
        const milliseconds = event.target.value ? Number(event.target.value) : undefined;
        setOptions(current => ({ ...current, lc0BudgetMs: milliseconds }));
      }}>
        <option value="">Engine default</option>
        {lc0BudgetChoices.map(value => <option key={value} value={value}>{value / 1000} s</option>)}
      </select></label>
    </fieldset>}
    {scoredEngines.length > 0 && <fieldset><legend>Evaluation</legend>
      {checkbox('bar', 'Evaluation bar')}
      {scoredEngines.length > 1 && <label>Preferred bar engine<select aria-label="Preferred bar engine" value={display.barEngine} onChange={event => {
        const engine = event.target.value === 'lc0' ? 'lc0' : 'stockfish';
        setDisplay(current => ({ ...current, barEngine: engine }));
      }}><option value="stockfish">Stockfish</option><option value="lc0">Leela</option></select></label>}
    </fieldset>}
    {showReviewEngine('maia') && <fieldset><legend>Maia</legend>
      {checkbox('maiaLines', 'Maia lines')}
      {lineCount('maiaLines', 'Maia line count')}
      {checkbox('maiaArrows', 'Maia arrows')}
      <label>Human rating<select aria-label="Maia rating" value={options.rating} onChange={event => setOptions(current => ({ ...current, rating: Number(event.target.value) }))}>
        {Array.from({ length: 21 }, (_, index) => 600 + index * 100).map(rating => <option key={rating}>{rating}</option>)}
      </select></label>
    </fieldset>}
    </div>}
    {!endgame && checkbox('book', study ? 'Board annotations' : 'Game annotations')}
    {!endgame && checkbox('glyphDescriptions', 'Show glyph descriptions')}
    {visibleEngines.length > 0 && <p className="analysis-legend">
      {visibleEngines.map(({ engine, color, label }, index) => <span key={engine} data-engine={engine}>
        {index > 0 && ' · '}{color}: {label}
      </span>)}. Arrows show candidate first moves.{scoredEngines.length > 0 && ' Positive evaluation favors White.'}
    </p>}
    <div className="engine-setup-actions"><button autoFocus onClick={onClose}>Done</button></div>
  </dialog>;
}
