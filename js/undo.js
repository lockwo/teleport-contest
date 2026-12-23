// undo.js: undo and redo history (phase2/UNDO.md).
//
// What a snapshot holds
//   js/phase2.js records a history point at every top-level command boundary.
//   A point holds the observation shown there (turn, screen) and a snapshot of
//   the game: the contents of every object reachable from `game` and from the
//   module-level state registered with undo_roots()/undo_vars(), keyed by the
//   object itself.  Restoring writes those contents back into the same
//   objects, so the references the suspended engine holds (it always waits in
//   the same top-level key read) stay valid and the game continues exactly as
//   it did from that boundary.  An object a move did not change shares its
//   saved contents with the previous snapshot, so a move costs one walk of
//   the live game plus copies of what it changed; a stored level is walked
//   again only when something in it changed.
//
// Capture and restore: captureSnapshot() walks breadth-first from game and the
//   registered roots, then reuses or rewalks each stored level's segment;
//   restoreSnapshot() writes back the objects that differ, then runs the
//   undo_rebuild() callbacks for derived module state.  Code that changes a
//   stored level without going there calls undo_levels_changed().
//
// History and the redo tail: class History keeps points oldest first, `at`
//   the current one, at most `historyLimit` moves behind it (UNDO.md "Retention").
//   Points after `at` are undone moves; push() at a new boundary discards
//   them, go(n) moves `at` back (undo) or forward (redo, n < 0).
//   A move can consume bones files. Startup and final saves, score updates
//   and creating bones happen outside the range of undoable moves.
//
// How the commands reach it
//   ^Z (with a count, UNDO.md "^Z"): phase2.js Phase2Session._countedUndoMoves()
//     reads the key before the engine sees it and calls History.go().
//   #undo / #redo: extcmd-handlers.js calls request_history() with the
//     optional count. Phase2Session._onCommandBoundary() handles it or a
//     cancelled prompt before adding anything to history.
//   Undo conduct (UNDO.md "Undo conduct"): phase2.js step() counts a use in
//     u.uconduct.reserved1 when a move is played over undone moves.

import { game } from './gstate.js';

// ---------------------------------------------------------------- registration
// Module-level state that outlives a command, registered by its module:
// containers with undo_roots(), `let` variables with undo_vars(get, set),
// where get() returns their values as an array and set(values) assigns them.
// A variable given a `name` is also statics[name], for livesnap.js (FIELDS.md
// 12.2: C's function statics a continuous restore keeps).
const roots = [];
export const statics = {};
export function undo_roots(...objects) { roots.push(...objects); }
class Vars { constructor(get, set) { this.get = get; this.set = set; } }
export function undo_vars(get, set, name) {
    roots.push(new Vars(get, set));
    if (name) Object.defineProperty(statics, name, { get: () => get()[0], set: (v) => set([v]) });
}
// Derived state a module rebuilds from the restored game after every restore.
const rebuilds = [];
export function undo_rebuild(fn) { rebuilds.push(fn); }

// The `undo` option (UNDO.md "The undo option"), on by default.
export function undo_enabled() { return game.iflags?.undo !== false; }

// ---------------------------------------------------------------- #undo / #redo requests (UNDO.md "#undo and #redo", "Cancelling")
// Only a session with a history reads these requests. Its first command
// boundary opens the slot. A fresh game cannot inherit an interrupted undo.
export function request_history(kind, count = undo_enabled() ? 1 : 0) {
    if (game.historyRequest !== undefined) game.historyRequest = { kind, count };
    return 0;
}

// ---------------------------------------------------------------- snapshots: capture and restore
// object -> its current saved contents, the ones the last walk or restore
// that reached it found there (flagged `cur`).  Saved contents are never
// mutated apart from those flags, so snapshots can share them.  A Map is
// faster than a WeakMap here; tidy() drops the objects that left the game.
let lastSaved = new Map();

// Make c the current saved contents of o.
function markCurrent(o, c) {
    if (c.cur) return;
    const old = lastSaved.get(o);
    if (old) old.cur = false;
    c.cur = true;
    lastSaved.set(o, c);
}

function sameList(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
// The same loop twice more, kept apart so the reads of game arrays (of any
// element kind) and typed arrays do not slow sameList down: it only reads
// the generic arrays Object.values() and contents() make.
function sameArray(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
function sameTyped(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

// The contents of o as { keys, vals, refs }: the values of an array, Set or
// Vars holder, or the keys and values of a Map or object; refs are the
// objects among them (and a Map's keys), which a capture visits next.
// game.extensions is the loaded module runtime (namespaces, frozen
// declarations); its saved part is game.moduleState.
const NONE = [];
const isRef = (v) => typeof v === 'object' && v !== null && v !== game.storage && v !== game.extensions;
// The keys and refs of `old`, o's previous contents, are shared when equal.
function readContents(o, old) {
    let keys = null, vals, refs = NONE;
    if (Array.isArray(o) || ArrayBuffer.isView(o)) vals = o.slice();
    else if (o instanceof Vars) vals = o.get();
    else if (o instanceof Set) vals = [...o];
    else if (o instanceof Map) { keys = [...o.keys()]; vals = [...o.values()]; refs = keys.filter(isRef); }
    else { keys = Object.keys(o); vals = Object.values(o); }
    if (!ArrayBuffer.isView(o)) refs = refs.concat(vals.filter(isRef));
    if (old?.keys && sameList(old.keys, keys)) keys = old.keys;
    if (!refs.length) refs = NONE;
    else if (old && sameList(old.refs, refs)) refs = old.refs;
    return { keys, vals, refs, mark: 0, cur: true };
}

function sameKeys(o, keys) {
    let i = 0;
    for (const key in o) {
        if (key !== keys[i]) {
            if (Object.hasOwn(o, key)) return false;
            break;
        }
        i++;
    }
    // Own keys come first. If the last match is own, the earlier matches are too.
    return i === keys.length && (!i || Object.hasOwn(o, keys[i - 1]));
}

// Whether o still has the contents c. Only Maps and ordinary objects save keys.
function unchanged(o, { keys, vals }) {
    if (keys) {
        if (o instanceof Map) return sameList([...o.values()], vals) && sameList([...o.keys()], keys);
        return sameList(Object.values(o), vals) && sameKeys(o, keys);
    }
    if (Array.isArray(o)) return sameArray(o, vals);
    if (ArrayBuffer.isView(o)) return sameTyped(o, vals);
    return sameList(o instanceof Vars ? o.get() : [...o], vals);
}

// Append to a part every object reachable from todo that this walk (number
// `mark`) has not reached, with its contents, breadth first.  The walk
// usually meets the objects in the order of `hint`, an earlier walk of the
// same part, whose contents then need no lookup; contents the walk numbered
// `seen` reached are known to be current.  The refs of `stop` are not
// walked but returned.
function snapshotReachableObjects(todo, mark, hint, seen, stop) {
    const part = [];
    let stopped = NONE;
    for (let t = 0; t < todo.length; t++) {
        const o = todo[t], n = part.length;
        let c = hint[n] === o ? hint[n + 1] : null;
        if (!c?.cur) c = lastSaved.get(o);
        if (c?.mark === mark) continue;
        if (!c || c.mark !== seen && !unchanged(o, c)) {
            if (c) c.cur = false;
            lastSaved.set(o, c = readContents(o, c));
        }
        c.mark = mark;
        part.push(o, c);
        if (o === stop) stopped = c.refs;
        else for (const r of c.refs) todo.push(r);
    }
    return { part, stopped };
}

// A snapshot is a list of parts, flat arrays [object, contents, ...]: the
// live game first, then one segment per stored level (do.js goto_level()
// keeps each level left behind in game._level_store, the analog of C's level
// files).  A stored level changes only through the live game (a return to
// it) or a caller of undo_levels_changed(), so its segment, the part its
// entry reaches, is walked again only once some contents in it are no
// longer current.
let captures = 0, lastSnapshot = [NONE], segments = new Map();
export function undo_levels_changed() { segments = new Map(); }
function segmentIsCurrent(seg) {
    for (let i = 1; i < seg.length; i += 2) if (!seg[i].cur) return false;
    return true;
}
function captureSnapshot() {
    const mark = ++captures;
    const { part, stopped } = snapshotReachableObjects([game, ...roots], mark, lastSnapshot[0], mark, game._level_store);
    const snap = [part], segs = new Map();
    for (const entry of stopped) {
        let seg = segments.get(entry);
        if (!seg || !segmentIsCurrent(seg)) seg = snapshotReachableObjects([entry], ++captures, seg ?? NONE, mark, null).part;
        segs.set(entry, seg);
        snap.push(seg);
    }
    segments = segs;
    dropDepartedObjects(snap);
    return lastSnapshot = snap;
}

// Drop the objects that left the game once they are over a fifth of
// lastSaved (a part holds two entries per object).
function dropDepartedObjects(snap) {
    if (8 * lastSaved.size <= 5 * snap.reduce((n, part) => n + part.length, 0)) return;
    for (const c of lastSaved.values()) c.cur = false;
    lastSaved = new Map();
    for (const part of snap) for (let i = 0; i < part.length; i += 2) markCurrent(part[i], part[i + 1]);
}

function restoreContents(o, { keys, vals }) {
    if (o instanceof Vars) o.set(vals);
    else if (ArrayBuffer.isView(o)) o.set(vals);
    else if (Array.isArray(o)) {
        o.length = 0;   // forEach skips holes, so a sparse array stays sparse
        vals.forEach((v, i) => { o[i] = v; });
        o.length = vals.length;
    } else if (o instanceof Set) {
        o.clear();
        for (const v of vals) o.add(v);
    } else if (o instanceof Map) {
        o.clear();
        for (let i = 0; i < keys.length; i++) o.set(keys[i], vals[i]);
    } else {
        // Different keys: rebuild, so key order (which iteration sees) is
        // the saved one.
        if (!sameKeys(o, keys)) for (const k of Object.keys(o)) delete o[k];
        for (let i = 0; i < keys.length; i++) o[keys[i]] = vals[i];
    }
}

// Write back only the objects that differ from the snapshot; a stored
// level's segment whose contents are all current is already in place.
function restoreSnapshot(snap) {
    snap.forEach((part, p) => {
        if (p && segmentIsCurrent(part)) return;
        for (let i = 0; i < part.length; i += 2) {
            const o = part[i], c = part[i + 1];
            if (!unchanged(o, c)) restoreContents(o, c);
            markCurrent(o, c);
        }
    });
    segments = new Map(snap.slice(1).map((seg) => [seg[0], seg]));
    for (const fn of rebuilds) fn();
    lastSnapshot = snap;
}

const historyPoint = (obs, bones) => ({ turn: obs.turn, screen: obs.screen, snap: captureSnapshot(), bones });

// ---------------------------------------------------------------- history (UNDO.md "Moves", "Retention", "Redo and branching")
// History points from the oldest kept boundary to the newest; `at` is the
// current one.  At most `historyLimit` moves are kept behind it (UNDO.md
// "Retention"), and the points ahead of it are undone moves waiting to be
// redone.
export class History {
    constructor(historyLimit) {
        this.historyLimit = historyLimit;
        this.points = [];
        this.at = -1;
        // a new game shares nothing with the last one
        lastSaved = new Map();
        lastSnapshot = [NONE];
        segments = new Map();
    }

    get waitingMoves() { return this.points.length - 1 - this.at; }

    // A move ended at this boundary: it discards the moves waiting to be redone.
    push(obs) {
        this.points.length = this.at + 1;
        const bones = game.unlinkedBones;
        if (bones) delete game.unlinkedBones;
        this.points.push(historyPoint(obs, bones));
        if (this.points.length > this.historyLimit + 1) {
            this.points.shift();
            this.points[0].bones = null;
        }
        this.at = this.points.length - 1;
    }

    // A cancelled extended command joins the previous move (UNDO.md "Cancelling").
    replace(obs) { this.points[this.at] = historyPoint(obs, this.points[this.at].bones); }

    // Undo n moves (redo when negative), as far as possible, and return the
    // boundary's observation exactly as originally shown.
    go(n) {
        const target = Math.max(0, Math.min(this.points.length - 1, this.at - n));
        while (this.at > target)
            for (const [key, blob] of this.points[this.at--].bones ?? NONE) game.storage.setItem(key, blob);
        while (this.at < target)
            for (const [key] of this.points[++this.at].bones ?? NONE) game.storage.removeItem(key);
        const { turn, screen, snap } = this.points[this.at];
        restoreSnapshot(snap);
        return { phase: 'command', turn, screen, rng: [], animationFrames: [] };
    }
}
