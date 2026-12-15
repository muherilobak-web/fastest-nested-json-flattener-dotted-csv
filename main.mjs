// Fastest Nested JSON Flattener to Dotted CSV.
//
// Reads the single JSON file in the input directory (an array of row
// objects), flattens nested plain objects into dotted column names, and
// writes CSV with columns sorted in JavaScript's default string order.
//
// Instead of JSON.parse-ing the whole input into an object graph and then
// re-serializing leaf values, this scans the input text once:
//   - numbers are copied verbatim (the input guarantees every number is
//     already written exactly as JSON.stringify writes it),
//   - arrays are copied verbatim minus inter-token whitespace (the input
//     guarantees array contents are written exactly as JSON.stringify
//     writes them, apart from whitespace between tokens, and that objects
//     inside arrays have no integer-like keys, so key order is preserved),
//   - strings without escapes are sliced out directly; strings with
//     escapes are decoded with JSON.parse on just that string token.
// Column names are interned through a tree of key nodes plus a global
// name -> id map (so a literal "a.b" key and a nested a -> b path share
// one column). Cells are stored sparsely per row and emitted in sorted
// column order using cached comma runs for the empty gaps.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const file = readdirSync(inDir)[0];
const s = readFileSync(inDir + '/' + file, 'utf8');
const n = s.length;
let i = 0;

const NEEDS_QUOTE = /[,"\n\r]/;

// CSV-escape a plain text cell (or header name).
function esc(t) {
  if (!NEEDS_QUOTE.test(t)) return t;
  return t.indexOf('"') < 0 ? '"' + t + '"' : '"' + t.replaceAll('"', '""') + '"';
}

// CSV-escape a compact JSON array text. It can never contain a literal
// LF/CR (JSON.stringify escapes those), so only '"' and ',' matter.
function escArray(t) {
  if (t.indexOf('"') >= 0) return '"' + t.replaceAll('"', '""') + '"';
  if (t.indexOf(',') >= 0) return '"' + t + '"';
  return t;
}

// Cached runs of commas for gaps of empty cells.
const commaCache = ['', ','];
function commas(k) {
  if (k <= 4096) {
    let r = commaCache[k];
    if (r === undefined) r = commaCache[k] = ','.repeat(k);
    return r;
  }
  return ','.repeat(k);
}

const names = []; // column id -> dotted name
const colId = new Map(); // dotted name -> column id
const root = { m: new Map(), id: -1, name: '' }; // key-node tree
const ids = []; // sparse cells: column id per stored cell
const vals = []; // sparse cells: escaped cell text per stored cell
const starts = []; // per row: index into ids/vals where the row begins

function skipWs() {
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9) i++;
    else break;
  }
}

// Decoded forms of escaped key tokens, cached by the exact token text:
// the same escaped key spelling recurs across rows.
const keyCache = new Map();

// s[i] is the opening quote. Returns the decoded string and advances i
// past the closing quote. The escape check looks only inside this
// token's own segment (the sliced text between its quotes), never at
// the rest of the file: searching the remaining input for a backslash
// would make plain inputs with few or no backslashes quadratic.
function readString(isKey) {
  const start = i + 1;
  let j = s.indexOf('"', start);
  for (;;) {
    // A quote preceded by an odd number of backslashes is escaped.
    let bs = 0;
    let k = j - 1;
    while (k >= start && s.charCodeAt(k) === 92) { bs++; k--; }
    if ((bs & 1) === 0) break;
    j = s.indexOf('"', j + 1);
  }
  i = j + 1;
  const raw = s.slice(start, j);
  if (raw.indexOf('\\') < 0) return raw;
  const tok = s.slice(start - 1, j + 1);
  if (!isKey) return JSON.parse(tok);
  let dec = keyCache.get(tok);
  if (dec === undefined) { dec = JSON.parse(tok); keyCache.set(tok, dec); }
  return dec;
}

// Advances i from just after a string's opening quote to just after its
// closing quote. Used when skipping strings inside arrays.
function skipStringBody() {
  for (;;) {
    const j = s.indexOf('"', i);
    let bs = 0;
    let k = j - 1;
    while (s.charCodeAt(k) === 92) { bs++; k--; }
    i = j + 1;
    if ((bs & 1) === 0) return;
  }
}

// s[i] is '['. Returns the array's compact JSON text (whitespace between
// tokens removed, everything else verbatim) and advances i past ']'.
function readArray() {
  const start = i;
  let depth = 0;
  let hasWs = false;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c === 34) { i++; skipStringBody(); continue; }
    if (c === 91) depth++;
    else if (c === 93) { depth--; if (depth === 0) { i++; break; } }
    else if (c === 32 || c === 10 || c === 13 || c === 9) hasWs = true;
    i++;
  }
  if (!hasWs) return s.slice(start, i);
  // Second pass: copy segments, dropping whitespace outside strings.
  let out = '';
  let seg = start;
  let p = start;
  while (p < i) {
    const c = s.charCodeAt(p);
    if (c === 34) {
      p++;
      for (;;) {
        const j = s.indexOf('"', p);
        let bs = 0;
        let k = j - 1;
        while (s.charCodeAt(k) === 92) { bs++; k--; }
        p = j + 1;
        if ((bs & 1) === 0) break;
      }
      continue;
    }
    if (c === 32 || c === 10 || c === 13 || c === 9) {
      out += s.slice(seg, p);
      p++;
      while (p < i) {
        const d = s.charCodeAt(p);
        if (d === 32 || d === 10 || d === 13 || d === 9) p++;
        else break;
      }
      seg = p;
      continue;
    }
    p++;
  }
  return out + s.slice(seg, i);
}

// Assign (or look up) the column id for a leaf key node. Interning is by
// full dotted name, so different key paths that spell the same name share
// a column.
function intern(node) {
  let id = colId.get(node.name);
  if (id === undefined) {
    id = names.length;
    colId.set(node.name, id);
    names.push(node.name);
  }
  node.id = id;
  return id;
}

// s[i] is '{'. Consumes one object, flattening nested plain objects into
// dotted columns under `node`. Empty objects name no column; null and
// empty-string cells name their column but store no cell (an absent cell
// and an empty cell print identically).
function readObject(node) {
  i++; // '{'
  skipWs();
  if (s.charCodeAt(i) === 125) { i++; return; } // '}'
  for (;;) {
    skipWs();
    const k = readString(true);
    let child = node.m.get(k);
    if (child === undefined) {
      child = { m: null, id: -1, name: node.name ? node.name + '.' + k : k };
      node.m.set(k, child);
    }
    skipWs();
    i++; // ':'
    skipWs();
    const c = s.charCodeAt(i);
    if (c === 123) { // '{'
      if (child.m === null) child.m = new Map();
      readObject(child);
    } else if (c === 91) { // '['
      const raw = readArray();
      ids.push(child.id < 0 ? intern(child) : child.id);
      vals.push(escArray(raw));
    } else if (c === 34) { // '"'
      const v = readString();
      const id = child.id < 0 ? intern(child) : child.id;
      if (v !== '') { ids.push(id); vals.push(esc(v)); }
    } else if (c === 116) { // 't' true
      i += 4;
      ids.push(child.id < 0 ? intern(child) : child.id);
      vals.push('true');
    } else if (c === 102) { // 'f' false
      i += 5;
      ids.push(child.id < 0 ? intern(child) : child.id);
      vals.push('false');
    } else if (c === 110) { // 'n' null
      i += 4;
      if (child.id < 0) intern(child);
    } else { // number, already in JSON.stringify form: copy verbatim
      const start = i;
      while (i < n) {
        const d = s.charCodeAt(i);
        if (d === 44 || d === 125 || d === 93 || d === 32 || d === 10 || d === 13 || d === 9) break;
        i++;
      }
      ids.push(child.id < 0 ? intern(child) : child.id);
      vals.push(s.slice(start, i));
    }
    skipWs();
    const d = s.charCodeAt(i);
    i++;
    if (d === 125) break; // '}' (otherwise ',')
  }
}

skipWs();
i++; // '['
skipWs();
let nRows = 0;
if (s.charCodeAt(i) !== 93) { // not ']'
  for (;;) {
    starts.push(ids.length);
    skipWs();
    readObject(root);
    nRows++;
    skipWs();
    const d = s.charCodeAt(i);
    i++;
    if (d === 93) break; // ']' (otherwise ',')
  }
}
starts.push(ids.length);

// Sort column names in JavaScript's default string order and remap the
// stored cell ids to sorted positions.
const sorted = names.slice().sort();
const rank = new Int32Array(names.length);
for (let q = 0; q < sorted.length; q++) rank[colId.get(sorted[q])] = q;
for (let q = 0; q < ids.length; q++) ids[q] = rank[ids[q]];

const C = names.length;
let out = '';
for (let q = 0; q < C; q++) {
  if (q) out += ',';
  out += esc(sorted[q]);
}
out += '\n';

for (let r = 0; r < nRows; r++) {
  const st = starts[r];
  const e = starts[r + 1];
  // Very wide, disordered rows would make insertion sort quadratic;
  // sort those by index instead (stable: ties keep input order, as
  // insertion sort does). Narrower or near-sorted rows keep insertion
  // sort, which measured faster there.
  let sortedRow = false;
  if (e - st > 384) {
    let desc = 0;
    for (let a = st + 1; a < e; a++) if (ids[a] < ids[a - 1]) desc++;
    if (desc * 4 > e - st) {
      const idx = Array.from({ length: e - st }, (_, k) => st + k);
      idx.sort((x, y) => ids[x] - ids[y] || x - y);
      const sIds = ids.slice(st, e);
      const sVals = vals.slice(st, e);
      for (let k = 0; k < idx.length; k++) {
        ids[st + k] = sIds[idx[k] - st];
        vals[st + k] = sVals[idx[k] - st];
      }
      sortedRow = true;
    }
  }
  // Insertion sort this row's sparse cells by column position.
  for (let a = sortedRow ? e : st + 1; a < e; a++) {
    const id = ids[a];
    const val = vals[a];
    let b = a - 1;
    while (b >= st && ids[b] > id) {
      ids[b + 1] = ids[b];
      vals[b + 1] = vals[b];
      b--;
    }
    ids[b + 1] = id;
    vals[b + 1] = val;
  }
  let pos = 0; // next column index not yet accounted for
  for (let a = st; a < e; a++) {
    const rk = ids[a];
    out += commas(pos === 0 ? rk : rk - pos + 1);
    out += vals[a];
    pos = rk + 1;
  }
  if (C > pos) out += commas(pos === 0 ? C - 1 : C - pos);
  out += '\n';
}

writeFileSync(outDir + '/' + file.slice(0, -3) + '.out', out);
