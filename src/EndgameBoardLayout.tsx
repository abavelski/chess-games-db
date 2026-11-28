import type { ReactNode } from 'react';
import { ReviewBoardFrame } from './ReviewBoardFrame';
import { useBoardResize } from './useBoardResize';

export function EndgameBoardLayout({ label, board, footer, evaluation, children }: {
  label: string;
  board: ReactNode;
  footer: ReactNode;
  evaluation?: ReactNode;
  children: ReactNode;
}) {
  const resize = useBoardResize('endgame-review-board-size-v1');
  return <div role="region" aria-label={label} ref={resize.workspace}
    className={'endgame-layout' + (resize.resizing ? ' resizing-board' : '')}>
    <div className="endgame-board-column">
      <ReviewBoardFrame resize={resize} evaluation={evaluation}>{board}</ReviewBoardFrame>
      <div ref={resize.footer} className="review-board-footer">{footer}</div>
    </div>
    {children}
  </div>;
}
