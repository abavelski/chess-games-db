import { PgnParser, makePgn, startingPosition, ChildNode } from 'chessops/pgn';
import { parseSan, makeSanAndPlay } from 'chessops/san';
import { parseUci, makeUci } from 'chessops/util';
import { normalizeMove } from 'chessops/chess';
import { scalachessCharPair } from 'chessops/compat';

function parse(pgn) {
  let result;
  new PgnParser((game, error) => {
    if (error) throw new Error('This PGN is too complex to display completely. The original PGN is available below.');
    result ??= game;
  }).parse(pgn);
  if (!result) throw new Error('No game was found in this PGN.');
  return result;
}

function restoreComment(comment) {
  // cbtext is the lossless UTF-8 backup of text whose braces were escaped by
  // the importer. Prefer it to the escaped copy rather than displaying both.
  const backup = /\[%cbtext\s+([A-Za-z0-9+/=]+)\]/.exec(comment);
  if (backup) {
    try {
      comment = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(backup[1]), c => c.charCodeAt(0)));
    } catch { /* Keep the readable fallback when a backup is damaged. */ }
  }
  return comment;
}

export function commentText(comment, keepBoardAnnotations = false) {
  const literal = /^\[%openingtext ([A-Za-z0-9+/=]+)\]$/.exec(comment);
  if (literal) {
    if (keepBoardAnnotations) return ''; // Source prose cannot supply board directives.
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(literal[1]), c => c.charCodeAt(0)));
  }
  return restoreComment(comment).replace(/\[%([\w]+)(?::[\w-]+)?(?:\s+([^\]]*))?\]/g, (tag, kind, payload = '') => {
    const value = payload.trim();
    switch (kind.toLowerCase()) {
      case 'pre': case 'post': return value;
      case 'cal': case 'csl': return keepBoardAnnotations ? tag.replace(/\s*,\s*/g, ',') : '';
      case 'cbpersonal': case 'cbtext': case 't': case 'varcolor': case 'anno': return '';
      case 'clk': return keepBoardAnnotations ? tag : `Clock: ${value}`;
      case 'emt': return keepBoardAnnotations ? tag : `Time spent: ${value}`;
      case 'eval': return `Evaluation: ${value}`;
      case 'crit': return `Critical position${value ? ' · ' + value : ''}. `;
      case 'medal': return `Award${value ? ' · ' + value : ''}. `;
      case 'train': return 'Training exercise. ';
      case 'video': return 'Video annotation. ';
      case 'pawnstruct': return 'Pawn structure. ';
      case 'path': return `Piece route: ${value}. `;
      case 'tc': return `Time limit: ${value}. `;
      case 'quote': {
        const white = /\bwhite="([^"]*)"/.exec(value)?.[1];
        const black = /\bblack="([^"]*)"/.exec(value)?.[1];
        return white || black ? `Quoted game: ${[white, black].filter(Boolean).join(' — ')}. ` : '';
      }
      default: return `${kind}: ${value}`;
    }
  }).replace(/\r\n?/g, '\n').trim();
}

function displayPgn(game) {
  const clean = comments => comments?.map(comment => commentText(comment, true));
  // Work on a parsed copy only; the original PGN and archive are never changed.
  game.comments = clean(game.comments);
  const stack = [...game.moves.children];
  while (stack.length) {
    const node = stack.pop();
    node.data.comments = clean(node.data.comments);
    node.data.startingComments = clean(node.data.startingComments);
    stack.push(...node.children);
  }
  return makePgn(game);
}

export const prepareDisplayPgn = pgn => displayPgn(parse(pgn));

// Two code units per child keep the viewer's Path operations intact while
// distinguishing identical moves in different source branches.
export function ordinalPathPart(index) {
  if (!Number.isInteger(index) || index < 0 || index > 65535) throw new Error('Too many sibling moves');
  return String.fromCharCode(256 + (index >> 8), 256 + (index & 255));
}
export function assignOrdinalPaths(game, Path) {
  const stack = [{ node: game.moves, path: '' }];
  while (stack.length) {
    const { node, path } = stack.pop();
    node.children.forEach((child, index) => {
      const next = path + ordinalPathPart(index);
      child.data.path = new Path(next);
      stack.push({ node: child, path: next });
    });
  }
  return game;
}

export function playPgnPass(position) {
  if (position.isCheck()) return false;
  if (position.turn === 'black') position.fullmoves++;
  position.turn = position.turn === 'white' ? 'black' : 'white';
  position.epSquare = undefined;
  position.halfmoves++;
  return true;
}

export function reviewPgn(pgn, ordinalPaths = false, { onPosition, allowNullMoves = false, readPersonalComment } = {}) {
  const game = parse(pgn);
  const tokens = [];
  let position = null;
  let positionError = null;
  try { position = startingPosition(game.headers).unwrap(); }
  catch { positionError = 'The starting position is invalid. You can still read the complete score and commentary.'; }
  if (position) onPosition?.({ path: '', position, comments: game.comments });
  const comments = (list, depth) => {
    for (const comment of list || []) {
      const text = commentText(comment);
      if (text) tokens.push({ type: 'comment', text, depth });
    }
  };
  const personalComments = new Map();
  const sourceComments = (list, path) => {
    if (!readPersonalComment || path === null) return list;
    const personal = [];
    const source = list?.filter(comment => {
      const text = readPersonalComment(comment);
      if (text === undefined) return true;
      personal.push(text);
      return false;
    });
    if (personal.some(Boolean)) personalComments.set(path, personal.join('\n\n'));
    return source;
  };
  comments(sourceComments(game.comments, ''), 0);
  const tasks = game.moves.children.length ? [{ type: 'line', node: game.moves.children[0],
    alternatives: game.moves.children.slice(1), ordinal: 0, position, path: '', ply: position ? (position.fullmoves - 1) * 2 + (position.turn === 'black' ? 1 : 0) : 0, depth: 0 }] : [];
  while (tasks.length) {
    const task = tasks.pop();
    if (task.type !== 'line') { tokens.push(task); continue; }
    const { node, depth, path, ply } = task;
    const nextPosition = task.position?.clone();
    const move = nextPosition && parseSan(nextPosition, node.data.san);
    const pass = !move && allowNullMoves && ordinalPaths && node.data.san === '--' && nextPosition && playPgnPass(nextPosition);
    let nextPath = null;
    let san = node.data.san;
    if (move) {
      nextPath = path + (ordinalPaths ? ordinalPathPart(task.ordinal) : scalachessCharPair(move));
      san = makeSanAndPlay(nextPosition, move);
    } else if (pass) nextPath = path + ordinalPathPart(task.ordinal);
    if (nextPath !== null) onPosition?.({ path: nextPath, position: nextPosition, move, san, ply: ply + 1,
      comments: [...(node.data.startingComments || []), ...(node.data.comments || [])] });
    const critical = [];
    const medals = [];
    const extractCritical = comment => restoreComment(comment).replace(
      /\[%crit\s+(opening|middlegame|endgame)\s*\]/gi,
      (_tag, phase) => {
        phase = phase.toLowerCase();
        if (!critical.includes(phase)) critical.push(phase);
        return '';
      },
    );
    const extractMarkers = comment => extractCritical(comment).replace(/\[%medal\s+([^\]]+)\]/gi, (tag, value) => {
      const labels = value.split(',').map(label => label.trim().toLowerCase()).filter(Boolean);
      if (!labels.length) return tag;
      for (const label of labels) if (!medals.includes(label)) medals.push(label);
      return '';
    });
    comments(node.data.startingComments?.map(extractMarkers), depth);
    const evaluations = [];
    const after = (sourceComments(node.data.comments, nextPath) || []).map(comment => extractMarkers(comment).replace(
      /\[%eval\s+([+-]?(?:\d+(?:\.\d+)?|#-?\d+))(?:\s*[,/]\s*(\d+))?\s*\]/gi,
      (_tag, value, searchDepth) => {
        const number = Number(value);
        const score = value.includes('#') ? value : (number > 0 ? '+' : '') + number.toFixed(2);
        evaluations.push({ value: score, depth: searchDepth === undefined ? undefined : Number(searchDepth) });
        return '';
      },
    ));
    tokens.push({ type: 'move', san, path: nextPath, ply: ply + 1, nags: node.data.nags || [], depth,
      evaluations, critical, medals,
      annotated: /\[%(?:cal|csl)\s/.test([...(node.data.startingComments || []), ...(node.data.comments || [])].join(' ')) });
    comments(after, depth);
    if (node.children.length) tasks.push({ type: 'line', node: node.children[0], alternatives: node.children.slice(1),
      ordinal: 0, position: nextPath === null ? null : nextPosition, path: nextPath, ply: ply + 1, depth });
    for (let i = task.alternatives.length - 1; i >= 0; i--) {
      tasks.push({ type: 'variation-end', depth: depth + 1 });
      tasks.push({ type: 'line', node: task.alternatives[i], alternatives: [], ordinal: i + 1, position: task.position, path, ply, depth: depth + 1 });
      tasks.push({ type: 'variation-start', depth: depth + 1 });
    }
  }
  return { tokens, headers: [...game.headers], displayPgn: displayPgn(game), positionError, personalComments };
}

export function extendReviewPosition(pgn, selectedPath, continuation) {
  const game = parse(pgn), position = startingPosition(game.headers).unwrap();
  let node = game.moves, path = selectedPath;
  for (let index = 0; index < selectedPath.length; index += 2) {
    const ordinal = (selectedPath.charCodeAt(index) - 256) * 256 + selectedPath.charCodeAt(index + 1) - 256;
    node = node.children[ordinal];
    if (!node) throw Error('The selected position is missing.');
    if (node.data.san === '--' && playPgnPass(position)) continue;
    const move = parseSan(position, node.data.san);
    if (!move) throw Error('The selected line contains an illegal move.');
    position.play(move);
  }
  for (const uci of continuation) {
    const move = parseUci(uci);
    if (!move || !position.isLegal(move)) throw Error('Illegal analysis move.');
    const canonical = makeUci(normalizeMove(position, move));
    let ordinal = node.children.findIndex(child => {
      const candidate = parseSan(position, child.data.san);
      return candidate && makeUci(normalizeMove(position, candidate)) === canonical;
    });
    const san = makeSanAndPlay(position, move);
    if (ordinal < 0) {
      ordinal = node.children.length;
      node.children.push(new ChildNode({ san }));
    }
    node = node.children[ordinal];
    path += ordinalPathPart(ordinal);
  }
  return { pgn: makePgn(game), path };
}

// Extend a selected branch without resolving identical sibling moves by UCI.
export function extendReviewLine(pgn, selectedPath, moves) {
  const game = parse(pgn), position = startingPosition(game.headers).unwrap();
  let node = game.moves, path = '';
  for (let index = 0; index < moves.length; index++) {
    const selected = selectedPath.slice(index * 2, index * 2 + 2);
    const preferred = selected.length === 2 ? (selected.charCodeAt(0) - 256) * 256 + selected.charCodeAt(1) - 256 : -1;
    const sameMove = child => {
      const move = parseSan(position, child.data.san);
      return move && makeUci(normalizeMove(position, move)) === moves[index];
    };
    let ordinal = node.children[preferred] && sameMove(node.children[preferred]) ? preferred : node.children.findIndex(sameMove);
    const move = parseUci(moves[index]);
    if (!move || !position.isLegal(move)) throw new Error('Illegal analysis move');
    if (ordinal < 0) {
      ordinal = node.children.length;
      node.children.push(new ChildNode({ san: makeSanAndPlay(position.clone(), move) }));
    }
    position.play(move);
    node = node.children[ordinal]; path += ordinalPathPart(ordinal);
  }
  return { pgn: makePgn(game), path };
}
