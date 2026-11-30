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
//   saved contents with the previous snapshot, so a move costs one walk plus
//   copies of what it changed.
//
// Capture and restore: captureState() walks breadth-first from game and the
//   registered roots; restoreState() writes back the objects that differ,
//   then runs the undo_rebuild() callbacks for derived module state.
//
// History and the redo tail: class History keeps points oldest first, `at`
//   the current one, at most `limit` moves behind it (UNDO.md "Retention").
//   Points after `at` are undone moves; push() at a new boundary discards
//   them, go(n) moves `at` back (undo) or forward (redo, n < 0).
//
// How the commands reach it
//   ^Z (with a count, UNDO.md "^Z"): phase2.js Phase2Session._undoCount()
//     reads the key before the engine sees it and calls History.go().
//   #undo / #redo: extcmd-handlers.js calls history_command() (or
//     request_history() with a typed count); a cancelled extended command
//     leaves request_history('cancel').  phase2.js _atBoundary() takes the
//     request with take_history_request() at the next command boundary.
//   Undo conduct (UNDO.md "Undo conduct"): phase2.js step() counts a use in
//     u.uconduct.reserved1 when a move is played over undone moves.

import { game } from './gstate.js';

// ---------------------------------------------------------------- registration
// Module-level state that outlives a command, registered by its module:
// containers with undo_roots(), `let` variables with undo_vars(get, set),
// where get() returns their values as an array and set(values) assigns them.
const roots = [];
export function undo_roots(...objects) { roots.push(...objects); }
class Vars { constructor(get, set) { this.get = get; this.set = set; } }
export function undo_vars(get, set) { roots.push(new Vars(get, set)); }
// Derived state a module rebuilds from the restored game after every restore.
const rebuilds = [];
export function undo_rebuild(fn) { rebuilds.push(fn); }

// The `undo` option (UNDO.md "The undo option"), on by default.
export function undo_enabled() { return game.iflags?.undo !== false; }

// ---------------------------------------------------------------- #undo / #redo requests (UNDO.md "#undo and #redo", "Cancelling")
// #undo / #redo and a cancelled extended-command prompt leave a request that
// the session carries out at the next command boundary.
let request = null;
export function request_history(kind, count) { request = { kind, count }; }
export function take_history_request() {
    const r = request;
    request = null;
    return r;
}

// Bare #undo / #redo: one move, or nothing while the undo option is off.
export async function history_command(kind) {
    request_history(kind, undo_enabled() ? 1 : 0);
    return 0;
}

// ---------------------------------------------------------------- snapshots: capture and restore
// object -> its contents in the newest snapshot that holds it.  Saved
// contents are never mutated, so snapshots can share them.  A Map is faster
// than a WeakMap here; captureState() drops the objects that left the game.
let lastSaved = new Map();

function sameList(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}
// The same loop, kept apart so typed-array reads do not slow sameList down.
function sameTyped(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

// The contents of o as { keys, vals }: the values of an array, Set or Vars
// holder, or the keys and values of a Map or object.
function contents(o) {
    if (Array.isArray(o) || ArrayBuffer.isView(o)) return { keys: null, vals: o.slice() };
    if (o instanceof Vars) return { keys: null, vals: o.get() };
    if (o instanceof Set) return { keys: null, vals: [...o] };
    if (o instanceof Map) return { keys: [...o.keys()], vals: [...o.values()] };
    return { keys: Object.keys(o), vals: Object.values(o) };
}

// Whether o still has the contents c.
function unchanged(o, { keys, vals }) {
    if (Array.isArray(o)) return sameList(o, vals);
    if (ArrayBuffer.isView(o)) return sameTyped(o, vals);
    if (o instanceof Vars) return sameList(o.get(), vals);
    if (o instanceof Set) return sameList([...o], vals);
    if (o instanceof Map) return sameList([...o.values()], vals) && sameList([...o.keys()], keys);
    return sameList(Object.values(o), vals) && sameList(Object.keys(o), keys);
}

// A snapshot is a flat array [object, contents, object, contents, ...] of
// everything reachable, in breadth-first order.  Contents carry the number
// of the last capture that reached them, so each object is visited once.
let captures = 0;
function captureState() {
    const snap = [], mark = ++captures;
    const visit = (o) => {
        // game.extensions is the loaded module runtime (namespaces, frozen
        // declarations); its saved part is game.moduleState.
        if (o === null || typeof o !== 'object' || o === game.storage || o === game.extensions) return;
        let c = lastSaved.get(o);
        if (c?.mark === mark) return;
        if (!c || !unchanged(o, c)) lastSaved.set(o, c = contents(o));
        c.mark = mark;
        snap.push(o, c);
    };
    visit(game);
    roots.forEach(visit);
    for (let i = 0; i < snap.length; i += 2) {
        const o = snap[i], { keys, vals } = snap[i + 1];
        if (ArrayBuffer.isView(o)) continue;
        vals.forEach(visit);
        if (o instanceof Map) keys.forEach(visit);
    }
    if (lastSaved.size > snap.length) {   // over half of it left the game
        lastSaved = new Map();
        for (let i = 0; i < snap.length; i += 2) lastSaved.set(snap[i], snap[i + 1]);
    }
    return snap;
}

function put(o, { keys, vals }) {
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
        if (!sameList(Object.keys(o), keys)) for (const k of Object.keys(o)) delete o[k];
        for (let i = 0; i < keys.length; i++) o[keys[i]] = vals[i];
    }
}

// Write back only the objects that differ from the snapshot.
function restoreState(snap) {
    for (let i = 0; i < snap.length; i += 2) {
        const o = snap[i], c = snap[i + 1];
        if (!unchanged(o, c)) put(o, c);
        lastSaved.set(o, c);
    }
    for (const fn of rebuilds) fn();
}

const point = (obs) => ({ turn: obs.turn, screen: obs.screen, snap: captureState() });

// ---------------------------------------------------------------- history (UNDO.md "Moves", "Retention", "Redo and branching")
// History points from the oldest kept boundary to the newest; `at` is the
// current one.  At most `limit` moves are kept behind it (UNDO.md
// "Retention"), and the points ahead of it are undone moves waiting to be
// redone.
export class History {
    constructor(limit) {
        this.limit = limit;
        this.points = [];
        this.at = -1;
        lastSaved = new Map();   // a new game shares nothing with the last one
    }

    get redoable() { return this.points.length - 1 - this.at; }

    // A move ended at this boundary: it discards the moves waiting to be redone.
    push(obs) {
        this.points.length = this.at + 1;
        this.points.push(point(obs));
        if (this.points.length > this.limit + 1) this.points.shift();
        this.at = this.points.length - 1;
    }

    // A cancelled extended command joins the previous move (UNDO.md "Cancelling").
    replace(obs) { this.points[this.at] = point(obs); }

    // Undo n moves (redo when negative), as far as possible, and return the
    // boundary's observation exactly as originally shown.
    go(n) {
        this.at = Math.max(0, Math.min(this.points.length - 1, this.at - n));
        const { turn, screen, snap } = this.points[this.at];
        restoreState(snap);
        return { phase: 'command', turn, screen, rng: [], animationFrames: [] };
    }
}
