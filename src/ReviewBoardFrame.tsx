import type { ReactNode } from 'react';
import type { useBoardResize } from './useBoardResize';

export function ReviewBoardFrame({ resize, evaluation, children }: {
  resize: ReturnType<typeof useBoardResize>;
  evaluation?: ReactNode;
  children: ReactNode;
}) {
  return <div className={'analysis-board-frame' + (evaluation ? ' with-bar' : '')}
    ref={element => { resize.board.current = element; }}>
    <div className="review-board-surface">
      {children}
      <button type="button" {...resize.handle} data-board-resize className="board-resize-handle"
        title="Drag to resize board. Double-click to reset." />
    </div>
    {evaluation}
  </div>;
}
