import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, DatabaseBackup, FileUp, Plus } from 'lucide-react';
import { EndgameAnalysis, type EndgameReviewPosition } from './EndgameAnalysis';
import { EndgameImportDialog } from './EndgameImportDialog';
import { EndgamePlay } from './EndgamePlay';
import { EndgameSetup } from './EndgameSetup';
import { EndgameBoard } from './EndgameBoard';
import { FavouriteButton } from './FavouriteButton';
import { colorName, EndgameDiscardDialog, opponentName, type EndgameLeaveGuard } from './EndgameControls';
import { EMPTY_ENDGAME_FEN } from './endgame-position.mjs';
import { pieceTypes, type PieceSymbol } from '../lib/endgames/pieces.mjs';
import type { EndgameAttempt, EndgameDraft, EndgameHeader, EndgameKind } from './endgame-types';
import './endgames.scss';

type Review = { saved: EndgameAttempt; position: EndgameReviewPosition };
type Screen = { mode: 'list' }
  | { mode: 'setup'; initial: EndgameDraft; backTo?: Review }
  | { mode: 'analysis'; saved: EndgameAttempt; position?: EndgameReviewPosition; backTo?: Review }
  | { mode: 'play'; saved: EndgameAttempt; backTo?: Review };
const pageSize = 20;
const recordKinds = [['study', 'Book studies'], ['practice', 'My studies']] as const;
const fresh: EndgameDraft = { title: 'Endgame practice', initialFen: EMPTY_ENDGAME_FEN, humanColor: 'white', engine: 'stockfish', rating: null };

export default function EndgamesWorkspace({ active }: { active: boolean }) {
  const [screen, setScreen] = useState<Screen>({ mode: 'list' });
  const [page, setPage] = useState<Awaited<ReturnType<typeof window.endgames.list>>>();
  const [offset, setOffset] = useState(0);
  const [kind, setKind] = useState<EndgameKind>('study');
  const [tag, setTag] = useState('');
  const [pieces, setPieces] = useState<PieceSymbol[]>([]);
  const [exactPieces, setExactPieces] = useState(false);
  const [favouritesOnly, setFavouritesOnly] = useState(false);
  const [favouriteChange, setFavouriteChange] = useState<{ id: string; favourite: boolean } | null>(null);
  const [savingFavourite, setSavingFavourite] = useState(false);
  const [tagOptions, setTagOptions] = useState<string[]>([]);
  const [tagEdit, setTagEdit] = useState<{ row: EndgameHeader; text: string; error: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<EndgameHeader | null>(null);
  const running = useRef(false), generation = useRef(0), dirty = useRef(false);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  const guard = useRef<EndgameLeaveGuard | null>(null);
  const registerGuard = useCallback((check: EndgameLeaveGuard | null) => { guard.current = check; }, []);
  function importBusy(value: boolean) {
    running.current = value;
    setBusy(value);
  }
  const leaveStatus = useCallback(() => running.current ? 'busy' : dirty.current ? 'unsaved' : guard.current?.status() ?? 'ready', []);
  const requestLeave = useCallback((proceed: () => void) => {
    guard.current?.pause?.();
    switch (leaveStatus()) {
      case 'busy':
        setError('An Endgames save is in progress. Wait for it to finish before leaving.');
        return false;
      case 'unsaved':
        setPendingLeave(() => proceed);
        return false;
      default: return true;
    }
  }, [leaveStatus]);
  useEffect(() => {
    const leave = (event: Event) => {
      if (!requestLeave((event as CustomEvent<() => void>).detail)) event.preventDefault();
    };
    const unload = (event: BeforeUnloadEvent) => {
      guard.current?.pause?.();
      if (leaveStatus() !== 'ready') { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('endgames:leave', leave);
    window.addEventListener('beforeunload', unload);
    return () => {
      window.removeEventListener('endgames:leave', leave);
      window.removeEventListener('beforeunload', unload);
    };
  }, [leaveStatus, requestLeave]);
  const heading = useRef<HTMLHeadingElement>(null), deleteDialog = useRef<HTMLDialogElement>(null);
  const tagDialog = useRef<HTMLDialogElement>(null);
  const pieceFilter = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!active || screen.mode !== 'list') return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      const dropdown = pieceFilter.current;
      if (dropdown?.open && event.target instanceof Node && !dropdown.contains(event.target)) {
        dropdown.open = false;
      }
    };
    document.addEventListener('pointerdown', closeOnOutsideClick);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick);
  }, [active, screen.mode]);

  const refresh = useCallback(async () => {
    const id = ++generation.current;
    try {
      const value = await window.endgames.list({ offset, limit: pageSize, kind, tag: tag || undefined, pieces, exactPieces, favouritesOnly });
      if (generation.current !== id) return;
      setTagOptions(value.tags);
      if (offset > 0 && !value.rows.length) setOffset(Math.max(0, offset - pageSize));
      else setPage(value);
    } catch (cause) { if (generation.current === id) setError(String(cause)); }
  }, [offset, kind, tag, pieces, exactPieces, favouritesOnly]);

  useEffect(() => {
    if (active && screen.mode === 'list') void refresh();
    return () => { generation.current++; };
  }, [active, screen.mode, refresh, favouriteChange]);
  useEffect(() => { if (active) heading.current?.focus({ preventScroll: true }); }, [active, screen.mode]);
  useEffect(() => {
    const dialog = deleteDialog.current;
    if (active && confirmDelete) dialog?.showModal();
    return () => { dialog?.close(); };
  }, [active, confirmDelete]);
  const editingTags = tagEdit !== null;
  useEffect(() => {
    const dialog = tagDialog.current;
    if (active && editingTags) dialog?.showModal();
    return () => { dialog?.close(); };
  }, [active, editingTags]);

  async function action(work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(); }
    catch (cause) { setError(String(cause)); }
    finally { running.current = false; setBusy(false); }
  }
  const isFavourite = (row: EndgameHeader) => favouriteChange?.id === row.id ? favouriteChange.favourite : row.favourite;
  async function toggleFavourite(row: EndgameHeader) {
    if (savingFavourite) return;
    setSavingFavourite(true);
    setError('');
    try {
      const favourite = await window.endgames.setFavourite({ id: row.id, favourite: !isFavourite(row) });
      setFavouriteChange({ id: row.id, favourite });
    } catch (cause) { setError(String(cause)); }
    finally { setSavingFavourite(false); }
  }
  const setup = (initial: EndgameDraft, backTo?: Review) => {
    dirty.current = false;
    setError('');
    setScreen({ mode: 'setup', initial, backTo });
  };
  const open = (id: string, mode: 'analysis' | 'play', backTo?: Review) =>
    void action(async () => setScreen({ mode, saved: await window.endgames.get({ id }), backTo }));
  function showList() {
    setError('');
    setScreen({ mode: 'list' });
  }
  function resetResults() {
    generation.current++;
    setError('');
    setPage(undefined);
    setOffset(0);
  }
  const back = () => { if (requestLeave(showList)) showList(); };
  const backToAnalysis = () => {
    const previous = screen.mode !== 'list' && screen.backTo;
    if (!previous) return;
    const restore = () => {
      setError('');
      setScreen({ mode: 'analysis', ...previous });
    };
    if (requestLeave(restore)) restore();
  };
  function discardAndLeave() {
    const proceed = pendingLeave;
    dirty.current = false;
    guard.current = null;
    setPendingLeave(null);
    showList();
    if (proceed) setTimeout(proceed, 0);
  }

  return <main className="endgames-workspace" aria-label="Endgames">
    <header className="workspace-heading">
      <div className="endgame-title-row">
        <h1 tabIndex={-1} ref={heading}>{screen.mode === 'list' ? 'Endgames' : screen.mode === 'setup' ? 'Set up position' : screen.saved.title}</h1>
        {(screen.mode === 'analysis' || screen.mode === 'play') && <FavouriteButton label={screen.saved.title}
          favourite={isFavourite(screen.saved)} disabled={busy || savingFavourite} onClick={() => void toggleFavourite(screen.saved)} />}
      </div>
      {screen.mode !== 'list' && <div className="endgame-actions">
        {screen.backTo && <button type="button" className="secondary-button" disabled={busy} onClick={backToAnalysis}><ArrowLeft size={16} aria-hidden="true" />Back to analysis</button>}
        <button type="button" className="secondary-button" disabled={busy} onClick={back}>{!screen.backTo && <ArrowLeft size={16} aria-hidden="true" />}Back to attempts</button>
      </div>}
    </header>
    {error && <p role="alert" className="notice error">{error}</p>}
    {screen.mode === 'list' && <>
      {notice && <p className="notice endgame-feedback" role="status">{notice}</p>}
      <div className="endgame-actions">
        <button type="button" className="primary-button" disabled={busy} onClick={() => setup(fresh)}><Plus size={16} aria-hidden="true" />New position</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => { setError(''); setImporting(true); }}><FileUp size={16} aria-hidden="true" />Import PGN</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void action(async () => {
          if (!(await window.endgames.backup()).canceled) setNotice('Endgames backup saved.');
        })}><DatabaseBackup size={16} aria-hidden="true" />Back up Endgames</button>
        {error && <button type="button" className="secondary-button" disabled={busy} onClick={() => void action(refresh)}>Retry list</button>}
      </div>
      <div className="endgame-actions endgame-filters">
        <div className="endgame-kind-filter" role="group" aria-label="Record type">
          {recordKinds.map(([value, label]) => <button key={value} type="button" className="secondary-button"
            aria-pressed={kind === value} disabled={busy} onClick={() => {
              if (kind === value) return;
              resetResults();
              setTagOptions([]);
              setTag('');
              setKind(value);
            }}>{label}</button>)}
        </div>
        <label className="field endgame-tag-filter"><span>Filter by tag</span>
          <select value={tag} disabled={busy} onChange={event => {
            resetResults();
            setTag(event.target.value);
          }}>
            <option value="">All tags</option>
            {tag && !tagOptions.some(label => label.toLowerCase() === tag) && <option value={tag}>{tag}</option>}
            {tagOptions.map(label => <option key={label} value={label.toLowerCase()}>{label}</option>)}
          </select>
        </label>
        <details className="endgame-piece-filter" ref={pieceFilter}>
          <summary className="secondary-button">Pieces{pieces.length > 0 && ` (${pieces.length})`}</summary>
          <fieldset className="workspace-card" aria-label="Filter by pieces">
            {pieceTypes.map(({ symbol, label }) => <label key={symbol}>
              <input type="checkbox" checked={pieces.includes(symbol)} disabled={busy} onChange={event => {
                resetResults();
                setPieces(event.target.checked ? [...pieces, symbol] : pieces.filter(piece => piece !== symbol));
              }} />{label}
            </label>)}
            <label className="endgame-exact-pieces"><input type="checkbox" checked={exactPieces} disabled={busy} onChange={event => {
              resetResults();
              setExactPieces(event.target.checked);
            }} />Exact combination</label>
          </fieldset>
        </details>
        <label className="endgame-favourites-filter">
          <input type="checkbox" checked={favouritesOnly} disabled={busy} onChange={event => {
            resetResults();
            setFavouritesOnly(event.target.checked);
          }} />Favourites only
        </label>
      </div>
      {!page && !error && <p className="workspace-empty" role="status">Loading attempts…</p>}
      {page?.total === 0 && <p className="workspace-empty">{tag || pieces.length || favouritesOnly ? 'No attempts match these filters.' : 'No saved attempts yet.'}</p>}
      <ul className="endgame-attempts">{page?.rows.map(row => <li className="workspace-card" key={row.id}>
        <div className="endgame-thumbnail"><EndgameBoard fen={row.initialFen} orientation={row.humanColor} active={false} thumbnail /></div>
        <div className="endgame-attempt-details">
          <div className="endgame-title-row">
            <h3><button type="button" className="endgame-title" disabled={busy} onClick={() => open(row.id, 'analysis')}>{row.title}</button></h3>
            <FavouriteButton label={row.title} favourite={isFavourite(row)} disabled={busy || savingFavourite} onClick={() => void toggleFavourite(row)} />
          </div>
          <p><time dateTime={row.lastPlayedAt}>{new Date(row.lastPlayedAt).toLocaleString()}</time> · {colorName(row.humanColor)} · {row.plyCount} plies</p>
          {(!row.isStudy || row.tags.length > 0 || row.pieceTags.length > 0) && <p className="endgame-tags">
            {!row.isStudy && <span className="eco-tag">{row.state === 'unfinished' ? 'In progress' : row.state === 'abandoned' ? 'Practice ended' : row.result}</span>}
            {row.tags.map(label => <span className="eco-tag" key={label}>{label}</span>)}
            {row.pieceTags.map(label => <span className="eco-tag endgame-piece-tag" key={'piece:' + label}>{label}</span>)}
            {!row.isStudy && <span>{opponentName({
              engine: row.lastEngine ?? row.engine, rating: row.lastEngine ? row.lastRating : row.rating,
            })}</span>}
          </p>}
        </div>
        <div className="endgame-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => open(row.id, 'analysis')}>Analyse</button>
          {row.state === 'unfinished' && <button type="button" className="primary-button" disabled={busy} onClick={() => open(row.id, 'play')}>Resume</button>}
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setup({ title: row.title, initialFen: row.initialFen, humanColor: row.humanColor, engine: row.engine, rating: row.rating, tags: row.tags })}>Practice</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setTagEdit({ row, text: row.tags.join('\n'), error: '' })}>Edit tags</button>
          {!row.isStudy && <button type="button" className="subtle-button endgame-danger" disabled={busy} onClick={() => setConfirmDelete(row)}>Delete</button>}
        </div>
      </li>)}</ul>
      {page && page.total > pageSize && <nav className="pagination" aria-label="Attempt pages">
        <button type="button" className="secondary-button" disabled={busy || offset === 0} onClick={() => setOffset(offset - pageSize)}>Previous page</button>
        <span>Page {Math.floor(offset / pageSize) + 1} of {Math.ceil(page.total / pageSize)}</span>
        <button type="button" className="secondary-button" disabled={busy || offset + pageSize >= page.total} onClick={() => setOffset(offset + pageSize)}>Next page</button>
      </nav>}
    </>}
    {active && importing && <EndgameImportDialog onBusy={importBusy} onClose={() => setImporting(false)} onImport={async input => {
      const saved = await window.endgames.importStudy(input);
      setScreen({ mode: 'analysis', saved });
    }} />}
    {screen.mode === 'setup' && <EndgameSetup initial={screen.initial} active={active} busy={busy}
      onDirty={() => { dirty.current = true; }} onStart={draft => void action(async () => {
        const saved = await window.endgames.create(draft);
        dirty.current = false;
        setScreen({ mode: saved.state === 'unfinished' ? 'play' : 'analysis', saved, backTo: screen.backTo });
      })} />}
    {screen.mode === 'play' && <EndgamePlay key={screen.saved.id} initial={screen.saved} active={active && !busy} onGuard={registerGuard}
      onAnalyse={saved => { setError(''); setScreen({ mode: 'analysis', saved, backTo: screen.backTo }); }} />}
    {screen.mode === 'analysis' && <EndgameAnalysis key={screen.saved.id} initial={screen.saved} active={active && !busy} onGuard={registerGuard}
      reviewPosition={screen.position} onResume={saved => open(saved.id, 'play', screen.backTo)}
      onPractice={(draft, saved, position) => setup(draft, { saved, position })} />}
    {active && pendingLeave && <EndgameDiscardDialog onCancel={() => setPendingLeave(null)} onDiscard={discardAndLeave} />}
    {tagEdit && <dialog className="workspace-dialog endgame-dialog" ref={tagDialog} aria-labelledby="edit-endgame-tags"
      onCancel={event => { event.preventDefault(); if (!running.current) setTagEdit(null); }}>
      <form className="endgame-fields" onSubmit={event => {
        event.preventDefault();
        const { row, text } = tagEdit;
        void action(async () => {
          setTagEdit({ row, text, error: '' });
          try {
            await window.endgames.setTags({ id: row.id, expectedRevision: row.revision, tags: text.split('\n').map(line => line.trim()).filter(Boolean) });
            setTagEdit(null);
            await refresh();
          } catch (cause) { setTagEdit({ row, text, error: String(cause) }); }
        });
      }}>
        <h2 id="edit-endgame-tags">Edit tags</h2>
        <p>{tagEdit.row.title}</p>
        <label className="field"><span>Tags (one per line)</span>
          <textarea rows={5} autoFocus disabled={busy} value={tagEdit.text}
            onChange={event => setTagEdit({ ...tagEdit, text: event.target.value })} />
        </label>
        {tagEdit.error && <p className="notice error" role="alert">{tagEdit.error}</p>}
        <div className="workspace-dialog-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setTagEdit(null)}>Cancel</button>
          <button type="submit" className="primary-button" disabled={busy}>Save tags</button>
        </div>
      </form>
    </dialog>}
    {confirmDelete && <dialog className="workspace-dialog endgame-dialog" ref={deleteDialog} onCancel={() => setConfirmDelete(null)} aria-labelledby="delete-endgame-title">
      <h2 id="delete-endgame-title">Delete attempt?</h2><p>{confirmDelete.title}</p>
      <div className="workspace-dialog-actions"><button type="button" className="secondary-button" autoFocus onClick={() => setConfirmDelete(null)}>Cancel</button>
        <button type="button" className="primary-button endgame-danger" disabled={busy} onClick={() => void action(async () => {
          setConfirmDelete(null);
          await window.endgames.delete({ id: confirmDelete.id, expectedRevision: confirmDelete.revision });
          await refresh();
        })}>Delete attempt</button></div>
    </dialog>}
  </main>;
}
