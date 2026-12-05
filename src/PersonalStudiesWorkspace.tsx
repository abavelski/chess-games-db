import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, ChevronsUpDown, Plus, Save, Search, Upload } from 'lucide-react';
import type { Study, StudyDraft, StudyQuery } from './personal-studies-types';
import { StudyMetadata } from './StudyMetadata';
import { PersonalStudyEditor } from './PersonalStudyEditor';
import { StudyImportDialog } from './StudyImportDialog';

export const studyDraft=(study:Study):StudyDraft=>({title:study.title,kind:study.kind,pgn:study.pgn,tags:study.tags,origin_kind:study.origin_kind,origin_url:study.origin_url});

export default function PersonalStudiesWorkspace({ active }: {active: boolean}) {
 const [path,setPath]=useState(''),[error,setError]=useState('');
 const [query,setQuery]=useState<StudyQuery>({limit:40,offset:0,sort:'updated'});
 const [importing,setImporting]=useState(false);
 const [exportMode,setExportMode]=useState<'saved'|'draft'>('saved'),[notice,setNotice]=useState('');
 const [page,setPage]=useState<{rows:Omit<Study,'pgn'>[];total:number}>({rows:[],total:0});
 const [saved,setSaved]=useState<Study|null>(null),[draft,setDraft]=useState<StudyDraft|null>(null),[busy,setBusy]=useState(false);
 const savedRef=useRef(saved);savedRef.current=saved;
 const [external, setExternal] = useState<Study|null>(null);
 const [pendingLeave,setPendingLeave]=useState<(()=>void)|null>(null),[editorEpoch,setEditorEpoch]=useState(0);
 const dirty=!!saved&&!!draft&&JSON.stringify(draft)!==JSON.stringify(studyDraft(saved));
 const blocked=useRef(false);blocked.current=dirty||busy;
 const leaveRef=useRef<(proceed:()=>void)=>void>(()=>{});
 function leave(proceed:()=>void){if(blocked.current)setPendingLeave(()=>proceed);else proceed();}
 leaveRef.current=leave;
 useEffect(()=>{
  const request=(event:Event)=>{if(blocked.current){event.preventDefault();leaveRef.current((event as CustomEvent<()=>void>).detail);}};
  const unload=(event:BeforeUnloadEvent)=>{if(blocked.current){event.preventDefault();event.returnValue='';}};
  window.addEventListener('personal-studies:leave',request);window.addEventListener('beforeunload',unload);
  return()=>{window.removeEventListener('personal-studies:leave',request);window.removeEventListener('beforeunload',unload);};
 },[]);
 const generation=useRef(0);
 const refresh=useCallback(async()=>{const current=++generation.current;try {const result=await window.personalStudies.list({...query,tags:query.tags?.filter(tag=>tag.trim())});if(current===generation.current)setPage(result);}catch(e){if(current===generation.current)setError(String(e));}},[query]);
 useEffect(()=>{
  if(!active)return;
  let alive=true;
  let timer:ReturnType<typeof setTimeout>;
  async function check(){
   await refresh();
   const current=savedRef.current;
   if(current)try{const latest=await window.personalStudies.get({id:current.id});if(alive&&savedRef.current?.id===current.id)setExternal(latest.revision>savedRef.current.revision?latest:null);}catch(e){if(alive)setError(String(e));}
   if(alive)timer=setTimeout(()=>void check(),2000);
  }
  void check();
  return()=>{alive=false;clearTimeout(timer);generation.current++;};
 },[active,refresh]);
 useEffect(()=>{window.personalStudies.status().then(s=>setPath(s.path)).catch(e=>setError(String(e)));},[]);
 async function action(run:()=>Promise<void>){setBusy(true);setError('');try{await run();await refresh();}catch(e){setError(String(e));}finally{setBusy(false);}}
 function open(study:Study){savedRef.current=study;setSaved(study);setDraft(studyDraft(study));setNotice('');setExternal(null);}
 function deleteSaved(){const target=savedRef.current;if(target&&window.confirm(`Delete “${target.title}” permanently? This cannot be undone.`))void action(async()=>{await window.personalStudies.delete({id:target.id,expectedRevision:target.revision});setSaved(null);setDraft(null);});}
 async function save(){if(!draft||!saved)return;const updated=await window.personalStudies.update({id:saved.id,draft:{...draft,tags:draft.tags?.filter(t=>t.trim())},expectedRevision:saved.revision});open(updated);blocked.current=false;}
 async function saveAndLeave(){const proceed=pendingLeave;if(!proceed)return;setBusy(true);setError('');try{await save();await refresh();setPendingLeave(null);setBusy(false);blocked.current=false;setTimeout(proceed,0);}catch(e){setError(String(e));}finally{setBusy(false);}}
 function filter(patch:StudyQuery){setQuery(q=>({...q,...patch,offset:0}));}
 return <main className="personal-studies-workspace" aria-label="My Studies" data-active={active}>
  {error && <p className="notice error" role="alert">{error}</p>}
  {saved && draft ? <section aria-label="Study editor">
    <header className="review-header">
      <div>
        <h1>{draft.title || 'Untitled study'}</h1>
        <p role="status" className="study-save-status">{busy ? 'Saving or loading…' : dirty ? 'Unsaved changes' : `Saved · revision ${saved.revision}`}</p>
      </div>
      <div className="review-header-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => leave(() => { setSaved(null); setDraft(null); })}><ArrowLeft size={16} aria-hidden="true" />Back to studies</button>
        <button type="button" className="primary-button" disabled={busy || !dirty} onClick={() => void action(save)}><Save size={16} aria-hidden="true" />Save study</button>
      </div>
    </header>
    {external && <div role="status" className="notice study-actions">This study has a newer saved revision. Your draft is retained.
      <button type="button" className="secondary-button" disabled={busy} onClick={() => leave(() => { open(external); setEditorEpoch(value => value + 1); })}>Reload saved revision</button>
    </div>}
    <PersonalStudyEditor key={saved.id + ':' + editorEpoch} draft={draft} active={active} onChange={setDraft} disabled={busy} />
    <StudyMetadata draft={draft} onChange={setDraft} disabled={busy} />
    <section className="filters-panel" aria-label="Study actions">
      <div className="study-actions">
        <label className="field"><span>PGN export version</span><select aria-label="PGN export version" value={exportMode} onChange={event => setExportMode(event.target.value as 'saved' | 'draft')}>
          <option value="saved">Saved study</option><option value="draft">Current draft (includes unsaved changes)</option>
        </select></label>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void action(async () => {
          await window.personalStudies.copyPgn({ id: saved.id, mode: exportMode, pgn: exportMode === 'draft' ? draft.pgn : undefined });
          setNotice(`Copied ${exportMode} chapter PGN.`);
        })}>Copy chapter PGN</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => void action(async () => {
          const answer = await window.personalStudies.savePgn({ id: saved.id, mode: exportMode, pgn: exportMode === 'draft' ? draft.pgn : undefined });
          if (!answer.canceled) setNotice(`Exported ${exportMode} chapter PGN.`);
        })}>Export chapter PGN</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => leave(() => void action(async () => {
          open(await window.personalStudies.duplicate({ id: saved.id }));
        }))}>Duplicate saved study</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={() => leave(deleteSaved)}>Delete study</button>
      </div>
    </section>
  </section> : <>
    <header className="page-heading">
      <h1>My Studies</h1>
      <div className="study-actions">
        <button type="button" className="secondary-button" disabled={busy} onClick={() => setImporting(true)}><Upload size={16} aria-hidden="true" />Import chapter PGN</button>
        <button type="button" className="primary-button" disabled={busy} onClick={() => void action(async () => open(await window.personalStudies.create({ title: 'Untitled study' })))}><Plus size={16} aria-hidden="true" />New study</button>
      </div>
    </header>
    <section className="filters-panel study-filters" aria-label="Filter studies">
      <label className="field"><span>Search title, player or event</span><input aria-label="Search studies" value={query.search ?? ''} onChange={event => filter({ search: event.target.value })} /></label>
      <label className="field"><span>Year</span><input aria-label="Filter study year" type="number" min={1} max={9999} value={query.year ?? ''} onChange={event => filter({ year: event.target.value ? Number(event.target.value) : undefined })} /></label>
      <label className="field"><span>Kind</span><select aria-label="Filter study kind" value={query.kind ?? ''} onChange={event => filter({ kind: event.target.value || undefined })}><option value="">All kinds</option><option value="tournament">Tournament</option><option value="other">Other</option></select></label>
      <label className="field"><span>Tags (all must match)</span><input aria-label="Filter study tags" value={(query.tags ?? []).join(',')} onChange={event => filter({ tags: event.target.value.split(',') })} /></label>
    </section>
    <div className="results-titlebar">
      <div><span role="status">{page.total} {page.total === 1 ? 'study' : 'studies'}</span></div>
      <label className="sort-box"><ChevronsUpDown size={15} aria-hidden="true" /><select aria-label="Sort studies" value={query.sort} onChange={event => filter({ sort: event.target.value })}>
        <option value="updated">Recently edited</option><option value="created">Recently created</option><option value="title">Title</option>
      </select></label>
    </div>
    <section className="results-panel" aria-label="Study results" aria-busy={busy}>
      {page.total === 0 && <div className="empty-results"><Search size={28} aria-hidden="true" /><h3>No studies found</h3><p>Create a study or adjust your filters.</p></div>}
      <ul className="results-list study-list" hidden={!page.rows.length}>{page.rows.map(study => <li className="game-result-row" key={study.id}>
        <button type="button" className="result-item" disabled={busy} aria-label={study.title}
          onClick={() => void action(async () => open(await window.personalStudies.get({ id: study.id })))}>
          <span className="game-piece" aria-hidden="true">♟</span>
          <span className="item-main">
            <strong>{study.title}</strong>
            <span className="item-small">{[study.white && study.black ? study.white + ' vs ' + study.black : study.white || study.black, study.event, study.year].filter(Boolean).join(' · ')}</span>
            <small>{[study.origin_kind === 'kindle-play' ? 'Kindle Play' : null, study.origin_kind === 'kindle-play' && study.result === '*' ? 'In progress' : null, study.tags.join(', ')].filter(Boolean).join(' · ')}</small>
          </span>
          <ChevronRight className="item-extra" size={17} aria-hidden="true" />
        </button>
      </li>)}</ul>
      <div className="pagination">
        <span>{page.rows.length ? (query.offset ?? 0) + 1 : 0}–{(query.offset ?? 0) + page.rows.length} of {page.total}</span>
        <div>
          <button type="button" className="page-button" aria-label="Previous studies" disabled={!query.offset || busy} onClick={() => setQuery(value => ({ ...value, offset: Math.max(0, (value.offset ?? 0) - 40) }))}><ChevronLeft size={17} /></button>
          <button type="button" className="page-button" aria-label="Next studies" disabled={(query.offset ?? 0) + 40 >= page.total || busy} onClick={() => setQuery(value => ({ ...value, offset: (value.offset ?? 0) + 40 }))}><ChevronRight size={17} /></button>
        </div>
      </div>
    </section>
  </>}
  {notice && <p className="notice" role="status">{notice}</p>}
  <details className="review-headers">
    <summary>Local storage and backup</summary>
    <p>Storage: {path || 'Opening storage…'}</p>
    <p>A database backup includes every saved study, metadata and tags. A chapter PGN export includes one game. Unsaved drafts are excluded from both saved exports and backups.</p>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void action(async () => {
      const answer = await window.personalStudies.backup();
      if (!answer.canceled) setNotice('Full saved personal studies collection backed up. Unsaved drafts are not included.');
    })}>Back up entire studies database</button>
    <p>To restore, close the app and back up the current database. Replace personal-studies.sqlite3 at the path above with a verified backup and remove the old -wal and -shm files before reopening. Restoring replaces the local studies collection.</p>
  </details>
  {importing && <StudyImportDialog onBusy={setBusy} onClose={() => setImporting(false)} onImport={async value => {
    open(await window.personalStudies.create(value));
    await refresh();
  }} />}
  {pendingLeave && <LeaveDialog busy={busy} onCancel={() => setPendingLeave(null)} onDiscard={() => {
    if (saved) setDraft(studyDraft(saved));
    blocked.current = false;
    setEditorEpoch(value => value + 1);
    const proceed = pendingLeave;
    setPendingLeave(null);
    setTimeout(proceed, 0);
  }} onSave={() => void saveAndLeave()} />}
 </main>;
}

function LeaveDialog({ busy, onCancel, onDiscard, onSave }: {
  busy: boolean; onCancel: () => void; onDiscard: () => void; onSave: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return <dialog className="workspace-dialog" ref={dialog} aria-label="Unsaved study changes" onCancel={event => { event.preventDefault(); onCancel(); }}>
    <h2>Unsaved study changes</h2>
    <p>{busy ? 'A write is pending. Wait for it to finish before leaving.' : 'Save your changes before leaving this study?'}</p>
    <div className="workspace-dialog-actions">
      <button type="button" className="primary-button" disabled={busy} onClick={onSave}>Save and leave</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onDiscard}>Discard and leave</button>
      <button type="button" className="secondary-button" autoFocus onClick={onCancel}>Cancel leaving</button>
    </div>
  </dialog>;
}
