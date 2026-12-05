import { useEffect, useRef, useState } from 'react';
import type { StudyDraft } from './personal-studies-types';

export function StudyImportDialog({onImport,onClose,onBusy}:{onImport:(draft:StudyDraft)=>Promise<void>;onClose:()=>void;onBusy:(busy:boolean)=>void}) {
 const dialog=useRef<HTMLDialogElement>(null);
 const [pgn,setPgn]=useState(''),[title,setTitle]=useState('Imported chapter'),[tags,setTags]=useState(''),[url,setUrl]=useState(''),[file,setFile]=useState(false),[busy,setBusyState]=useState(false),[error,setError]=useState('');
 function setBusy(value:boolean){setBusyState(value);onBusy(value);}
 useEffect(()=>{const element=dialog.current;element?.showModal();return()=>element?.close();},[]);
 async function choose(){setBusy(true);setError('');try{const answer=await window.personalStudies.openPgn();if(!answer.canceled){setPgn(answer.pgn!);setFile(true);}}catch(e){setError(String(e));}finally{setBusy(false);}}
 async function submit(){setBusy(true);setError('');try{await onImport({title,pgn,tags:tags.split(',').filter(t=>t.trim()),origin_kind:url?'lichess-pgn':file?'pgn-file':'pgn-paste',origin_url:url||null});onClose();}catch(e){setError(String(e));}finally{setBusy(false);}}
 return <dialog className="workspace-dialog study-import-dialog" ref={dialog} aria-label="Import chapter PGN" onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
  <h2>Import one game or Lichess chapter</h2>
  <p>In Lichess, export Chapter PGN with comments and variations.</p>
  {error&&<p className="notice error" role="alert">{error}</p>}
  <fieldset disabled={busy}>
   <label className="field"><span>Local title</span><input aria-label="Import study title" value={title} onChange={e=>setTitle(e.target.value)}/></label>
   <label className="field"><span>Local tags</span><input value={tags} onChange={e=>setTags(e.target.value)}/></label>
   <label className="field"><span>Optional Lichess source URL</span><input aria-label="Import source URL" value={url} onChange={e=>setUrl(e.target.value)}/></label>
   <label className="field"><span>Chapter PGN</span><textarea aria-label="Import PGN text" rows={10} value={pgn} onChange={e=>{setPgn(e.target.value);setFile(false);}}/></label>
   <div className="workspace-dialog-actions">
    <button type="button" className="secondary-button" onClick={()=>void choose()}>Choose PGN file</button>
    <button type="button" className="secondary-button" onClick={onClose}>Cancel import</button>
    <button type="button" className="primary-button" disabled={!pgn.trim()} onClick={()=>void submit()}>Import as new study</button>
   </div>
  </fieldset>
 </dialog>;
}
