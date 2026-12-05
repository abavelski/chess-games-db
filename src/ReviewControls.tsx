import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, MessageSquarePlus, Trash2 } from 'lucide-react';
import type { Ref } from 'react';
import type { ReviewToken } from './pgn.mjs';

export type ReviewDirection = 'first' | 'prev' | 'next' | 'last';

export function ReviewNavigation({ move, canGoBack, canGoNext, canGoLast, onNavigate }: {
  move?: ReviewToken;
  canGoBack: boolean;
  canGoNext: boolean;
  canGoLast: boolean;
  onNavigate: (direction: ReviewDirection) => void;
}) {
  const ply = move?.ply ?? 1;
  return <div className="review-controls" role="group" aria-label="Move navigation">
    <button type="button" title="First position" aria-label="First position" disabled={!canGoBack} onClick={() => onNavigate('first')}><ChevronsLeft size={21} /></button>
    <button type="button" title="Previous move" aria-label="Previous move" disabled={!canGoBack} onClick={() => onNavigate('prev')}><ChevronLeft size={24} /></button>
    <span aria-live="polite">{move ? `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'} ${move.san}` : 'Starting position'}</span>
    <button type="button" title="Next move" aria-label="Next move" disabled={!canGoNext} onClick={() => onNavigate('next')}><ChevronRight size={24} /></button>
    <button type="button" title="Last mainline position" aria-label="Last mainline position" disabled={!canGoLast} onClick={() => onNavigate('last')}><ChevronsRight size={21} /></button>
  </div>;
}

export function ReviewCommentToggle({ editorId, open, hasComment, disabled, onToggle }: {
  editorId: string; open: boolean; hasComment: boolean; disabled: boolean; onToggle: () => void;
}) {
  return <button type="button" className="review-comment-button" aria-label="Add comment"
    title={open ? 'Hide comment editor' : hasComment ? 'Edit comment' : 'Add comment'}
    aria-expanded={open} aria-controls={editorId} disabled={disabled} onClick={onToggle}><MessageSquarePlus size={17} aria-hidden="true" /></button>;
}

export function ReviewCommentEditor({ id, textareaRef, value, disabled, maxLength, onChange }: {
  id: string; textareaRef: Ref<HTMLTextAreaElement>; value: string; disabled: boolean; maxLength: number; onChange: (value: string) => void;
}) {
  return <div className="personal-comment-editor" id={id}>
    <textarea ref={textareaRef} aria-label="My comment on this position" disabled={disabled} maxLength={maxLength}
      value={value} placeholder="Write your own comment..." onChange={event => onChange(event.target.value)} />
    <button type="button" className="delete-position-comment" aria-label="Delete comment at this position" title="Delete only the comment at this position"
      disabled={disabled || !value} onClick={() => onChange('')}><Trash2 size={16} aria-hidden="true" /></button>
  </div>;
}
