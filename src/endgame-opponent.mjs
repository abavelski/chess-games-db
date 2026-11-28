import { appendEndgameMove } from './endgame-position.mjs';
import { chooseMaiaMove, pieceGameOutcome } from './piece-game.mjs';

export function requestEndgameMove(api, request, current, onMove, onError, random) {
  if (pieceGameOutcome(current).result !== '*') return () => {};
  let open = true;
  let candidates = [];
  const finish = () => { open = false; unsubscribe(); };
  const fail = error => {
    if (!open) return;
    finish();
    onError(error instanceof Error ? error.message : String(error));
  };
  const unsubscribe = api.onUpdate(event => {
    if (!open || event.id !== request.id || event.engine !== request.engine) return;
    if (event.candidates) candidates = event.candidates;
    if (event.status === 'error') fail(event.error || 'The opponent engine failed.');
    if (event.status !== 'complete') return;
    let uci;
    try {
      if (request.engine === 'maia') {
        if (!candidates.length) throw Error('Maia returned no legal moves.');
        uci = chooseMaiaMove(current, candidates, random).moves.at(-1);
      } else {
        if (!event.bestMove) throw Error('Stockfish returned no move.');
        uci = appendEndgameMove(current, event.bestMove).moves.at(-1);
      }
    } catch (error) {
      fail(error);
      return;
    }
    finish();
    onMove(uci);
  });
  try {
    Promise.resolve(api.analyze(request)).catch(fail);
  } catch (error) { fail(error); }
  return () => {
    if (!open) return;
    finish();
    void api.stop(request.engine, request.id).catch(() => {});
  };
}
