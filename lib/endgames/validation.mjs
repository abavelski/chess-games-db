export const MAX_PLIES = 2048;

export function requestFields(input, fields) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !fields.includes(key))) throw Error('Invalid Endgames request.');
}

export function integer(value, label, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw Error('Invalid ' + label + '.');
  return value;
}

export function titleText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120 || /[\x00-\x1f]/.test(value))
    throw Error('Enter a title between 1 and 120 characters on one line.');
  return value.trim();
}

export function opponent(engine, rating) {
  if (!['stockfish', 'maia'].includes(engine)) throw Error('Choose Stockfish or Maia.');
  if (engine === 'stockfish' && rating !== null) throw Error('Stockfish uses its configured settings.');
  if (engine === 'maia' && integer(rating, 'Maia rating', 600, 2600) % 100) throw Error('Choose a Maia rating in 100-point steps.');
  return { engine, rating };
}

export function annotation(input, ply) {
  requestFields(input, ['shapes', 'note', 'nags']);
  const { shapes = [], note = '', nags = [] } = input;
  if (typeof note !== 'string' || note.length > 4000 || /\0|\[%/.test(note))
    throw Error('Enter a note of up to 4000 characters without PGN directives.');
  if (!Array.isArray(nags) || nags.length > 16 || (!ply && nags.length) ||
      nags.some(nag => !Number.isInteger(nag) || nag < 0 || nag > 255)) throw Error('Invalid move annotations.');
  if (!Array.isArray(shapes) || shapes.length > 256) throw Error('Use at most 256 marks at a position.');
  const square = value => typeof value === 'string' && /^[a-h][1-8]$/.test(value);
  return { note, nags: [...new Set(nags)], shapes: shapes.map(shape => {
    requestFields(shape, ['brush', 'orig', 'dest']);
    if (!['green', 'red', 'blue', 'yellow'].includes(shape.brush) || !square(shape.orig) ||
        (shape.dest !== undefined && !square(shape.dest))) throw Error('Invalid drawing.');
    return { brush: shape.brush, orig: shape.orig, ...(shape.dest ? { dest: shape.dest } : {}) };
  }) };
}
