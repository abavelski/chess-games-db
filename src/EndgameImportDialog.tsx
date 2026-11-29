import { useEffect, useRef, useState } from 'react';

export function EndgameImportDialog({ onBusy, onClose, onImport }: {
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onImport: (input: { title: string; pgn: string }) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState('');
  const [pgn, setPgn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    onBusy(true);
    setError('');
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); onBusy(false); }
  }

  return <dialog ref={ref} className="workspace-dialog endgame-dialog endgame-import" aria-labelledby="endgame-import-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form className="endgame-fields" onSubmit={event => {
      event.preventDefault();
      void run(async () => { await onImport({ title, pgn }); onClose(); });
    }}>
      <h2 id="endgame-import-title">Import endgame PGN</h2>
      <label className="field"><span>Title (optional)</span><input maxLength={120} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
      <label className="field"><span>Paste one annotated PGN</span><textarea rows={10} spellCheck={false} value={pgn} disabled={busy} onChange={event => setPgn(event.target.value)} /></label>
      {error && <p role="alert" className="notice error">{error}</p>}
      <div className="workspace-dialog-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
          const file = await window.endgames.openPgn();
          if (!file.canceled) setPgn(file.pgn);
        })}>Choose PGN file</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-button" disabled={busy || !pgn.trim()}>Import and analyse</button>
      </div>
    </form>
  </dialog>;
}
