import { replayPosition } from './analysis.mjs';
import { pieceGameOutcome } from './piece-game.mjs';
import { requestEndgameMove } from './endgame-opponent.mjs';

const message = error => error instanceof Error ? error.message : String(error);
const sameOpponent = (a, b) => a.engine === b.engine && a.rating === b.rating;
const empty = { shapes: [], note: '', nags: [] };

export function sameEndgameAnnotation(first = empty, second = empty) {
  const contents = ({ note, nags, shapes }) => [note, nags, shapes.map(({ brush, orig, dest }) => [brush, orig, dest])];
  return JSON.stringify(contents(first)) === JSON.stringify(contents(second));
}

export function createEndgameSession(initial, store, engines) {
  let state = { saved: initial, playing: false, thinking: false, busy: false, error: '', failedWrite: false, opponent: initial };
  let cancel, generation = 0, failed, queuedOpponent;
  const listeners = new Set();
  const publish = values => {
    state = { ...state, ...values };
    for (const listener of listeners) listener();
  };
  const stop = () => { generation++; cancel?.(); cancel = undefined; };
  function search() {
    if (!state.playing || state.busy || state.error || state.thinking || state.saved.state !== 'unfinished') return;
    const { id, revision, initialFen, humanColor, engine, rating, moves } = state.saved;
    const current = replayPosition(initialFen, moves.map(move => move.uci));
    if (current.turn === humanColor || pieceGameOutcome(current).result !== '*') return;
    const epoch = ++generation;
    publish({ thinking: true });
    cancel = requestEndgameMove(engines, {
      id: 'endgame-' + id + '-' + globalThis.crypto.randomUUID(), engine, initialFen, moves: current.moves,
      turn: current.turn, lines: engine === 'maia' ? 5 : 1, rating: rating ?? 1500,
    }, current, uci => {
      if (epoch === generation && state.playing && state.saved.revision === revision)
        append(uci, 'engine', { engine, rating });
    }, error => {
      if (epoch === generation) publish({ thinking: false, error });
    });
  }

  function complete(saved) {
    failed = undefined;
    const next = queuedOpponent;
    queuedOpponent = undefined;
    publish({ saved, busy: false, error: '', failedWrite: false, opponent: next ?? saved });
    if (next && saved.state === 'unfinished' && !sameOpponent(next, saved)) setOpponent(next);
    else {
      if (next) publish({ opponent: saved });
      search();
    }
  }
  function writeFailed(change, error) {
    failed = change;
    publish({ busy: false, thinking: false, error: message(error), failedWrite: true });
  }
  async function write(change, retry = false, reload = false) {
    if (state.busy) return;
    stop();
    publish({ busy: true, thinking: false, error: '' });
    try {
      const saved = retry || reload ? await store.get({ id: change.id }) : state.saved;
      if (reload || (retry && change.matches(saved))) { complete(saved); return; }
      if (saved.revision !== change.expectedRevision) throw Error('The saved attempt changed. Reload it to discard the pending edit.');
      complete(await change.write());
    } catch (error) { writeFailed(change, error); }
  }
  function mutate(action, payload, matches) {
    if (state.busy || failed) return;
    const { id, revision: expectedRevision } = state.saved;
    void write({ id, expectedRevision, matches, write: () => store[action]({ id, expectedRevision, ...payload }) });
  }
  function append(uci, actor, opponent = {}) {
    const expectedPly = state.saved.moves.length;
    mutate('appendMove', { expectedPly, uci, actor, ...opponent }, latest => {
      const move = latest.moves[expectedPly];
      return move?.uci === uci && move.actor === actor && (actor === 'human' || sameOpponent(move, opponent));
    });
  }
  function setOpponent(opponent) {
    if (state.saved.state !== 'unfinished' || failed) return;
    stop();
    publish({ opponent, thinking: false });
    if (state.busy) { queuedOpponent = opponent; return; }
    if (sameOpponent(state.saved, opponent)) { search(); return; }
    mutate('setOpponent', opponent, saved => sameOpponent(saved, opponent));
  }
  return {
    snapshot: () => state,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    resume: () => {
      if (state.saved.state !== 'unfinished') return;
      publish({ playing: true });
      search();
    },
    pause: () => { stop(); publish({ playing: false, thinking: false }); },
    play: uci => {
      if (state.playing && !state.error && state.saved.state === 'unfinished') append(uci, 'human');
    },
    takeBack: () => {
      const { moves, revision } = state.saved;
      const remaining = moves.findLastIndex(move => move.actor === 'human');
      if (remaining < 0) return;
      mutate('takeBack', { expectedPly: moves.length }, saved =>
        saved.revision === revision + 1 && saved.state === 'unfinished' && saved.moves.length === remaining &&
        saved.moves.every((move, index) => move.uci === moves[index].uci));
    },
    setOpponent,
    setShapes: shapes => {
      const ply = state.saved.moves.length;
      const annotation = { ...(state.saved.annotations[ply] ?? empty), shapes };
      mutate('setAnnotations', { ply, annotation }, saved => sameEndgameAnnotation(saved.annotations[ply], annotation));
    },
    finish: reason => {
      const { humanColor, initialFen, moves } = state.saved;
      const matches = saved => {
        if (saved.moves.length !== moves.length) return false;
        if (reason === 'abandon') return saved.state === 'abandoned';
        if (reason === 'resign')
          return saved.reason === 'resignation' && saved.result === (humanColor === 'white' ? '0-1' : '1-0');
        const current = replayPosition(initialFen, moves.map(move => move.uci));
        return saved.result === '1/2-1/2' && saved.reason === pieceGameOutcome(current).claim;
      };
      mutate('finish', { reason }, matches);
    },
    retry: () => {
      if (failed) void write(failed, true);
      else { publish({ error: '' }); search(); }
    },
    reload: () => {
      if (!failed) return;
      queuedOpponent = undefined;
      publish({ playing: false });
      void write(failed, false, true);
    },
  };
}
