import { useEffect, useState, type RefObject } from 'react';
import type { EngineSettings, EngineName } from './engine-types';
import type { Color } from 'chessops/types';
import type { EndgameAnnotation, EndgameOpponent } from './endgame-types';

export const emptyEndgameAnnotation: EndgameAnnotation = { shapes: [], note: '', nags: [] };
export const colorName = (color: Color) => color === 'white' ? 'White' : 'Black';
export const opponentName = ({ engine, rating }: EndgameOpponent) => engine === 'maia' ? 'Maia ' + rating : 'Stockfish';

export function EndgameColor({ label, value, onChange }: { label: string; value: Color; onChange: (value: Color) => void }) {
  return <label>{label}<select value={value} onChange={event => onChange(event.target.value as Color)}>
    <option value="white">White</option><option value="black">Black</option>
  </select></label>;
}

export function EndgameOpponentFields({ value, onChange, disabled }: {
  value: EndgameOpponent; onChange: (value: EndgameOpponent) => void; disabled?: boolean;
}) {
  return <>
    <label>Opponent<select value={value.engine} disabled={disabled} onChange={event =>
      onChange(event.target.value === 'maia' ? { engine: 'maia', rating: 1500 } : { engine: 'stockfish', rating: null })}>
      <option value="stockfish">Stockfish</option><option value="maia">Maia</option>
    </select></label>
    {value.engine === 'maia' && <label>Maia strength<select value={value.rating ?? 1500} disabled={disabled}
      onChange={event => onChange({ engine: 'maia', rating: Number(event.target.value) })}>
      {Array.from({ length: 21 }, (_, i) => 600 + 100 * i).map(rating => <option key={rating}>{rating}</option>)}
    </select></label>}
  </>;
}

export type PromotionRole = 'queen' | 'rook' | 'bishop' | 'knight';

export function PromotionPicker({ first, onChoose, onCancel }: {
  first: RefObject<HTMLButtonElement | null>; onChoose: (role: PromotionRole) => void; onCancel: () => void;
}) {
  return <div className="endgame-actions" role="group" aria-label="Choose promotion">
    {(['queen', 'rook', 'bishop', 'knight'] as const).map((role, i) =>
      <button key={role} ref={i === 0 ? first : undefined} onClick={() => onChoose(role)}>{role}</button>)}
    <button onClick={onCancel}>Cancel promotion</button>
  </div>;
}

export function useEngineAvailability(active: boolean, engine: EngineName) {
  const [settings, setSettings] = useState<EngineSettings>();
  useEffect(() => {
    if (!active) return;
    let alive = true;
    void window.chessEngine.settings().then(value => { if (alive) setSettings(value); }).catch(() => {});
    return () => { alive = false; };
  }, [active, engine]);
  return settings;
}
