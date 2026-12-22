// gstate.js — Global game state reference.
// All game modules import `game` from here.

export let game = {};

// C ref: decl.c uball/uchain.  ball.js, read.js (punish) and the other writers keep them on game.u;
// many modules read them as game.uball/game.uchain (zap.js bhito, steed.js, insight.js, invent.js,
// monmove.js, ...).  Forward the bare names to game.u so every reader sees the one live pair
// (before this, a punished hero's ball and chain were invisible to all of those readers).
function installBallChainAliases(g) {
    for (const k of ['uball', 'uchain']) {
        Object.defineProperty(g, k, {
            configurable: true, enumerable: false,
            get() { return this.u ? (this.u[k] ?? null) : null; },
            set(v) { if (this.u) this.u[k] = v; },
        });
    }
    return g;
}
installBallChainAliases(game);

export function resetGame() {
    game = installBallChainAliases({});
    return game;
}

// C ref: a freshly exec'd NetHack process starts every file-scope `static` and
// every decl.c global that save.c never writes (mthrowu.c do_not_annoy, shk.c
// pickmovetime, uhitm.c clockwise, ...) at its compiled-in value.  The judge
// runs every segment of a session in ONE node process (frozen/ps_test_runner.mjs
// runSession -> runSegment), so a module-level `let` that mirrors such a static
// would carry the previous segment's value across a save/restore (or into the
// next game).  A module registers a resetter here and NethackGame.start() runs
// them all, right after resetGame(), exactly where a new process would begin.
const process_statics = [];
export function register_process_static(reset) { process_statics.push(reset); }
export function reset_process_statics() { for (const reset of process_statics) reset(); }

// C ref: svc.context.run.  This port splits C's one variable three ways:
// context.run (the live run/travel), context.run_leftover8 (the run == 8 a
// finished travel leaves behind, see hack.js travel_walk()) and
// context.stale_run (the 2/3 a g/G prefix leaves behind across a
// bad_command, see cmd.js rhack()).  C tests of svc.context.run read this.
export function svc_context_run() {
    const c = game.context;
    if (!c) return 0;
    return c.run || (c.run_leftover8 ? 8 : 0) || c.stale_run || c.cmd_stale_run || 0;
}
// The T: counter on the status line moved since `moves_before` (a run or travel shows it only at its end).
export const time_shown_changed = (moves_before) => game.flags?.time && !svc_context_run() && game.moves !== moves_before;

// Late-bound entry points for modules that cannot be `import`ed from their
// caller without reordering ESM evaluation.  js/light.js registers
// `lightsources` here; js/vision.js calls it from vision_recalc().  js/invent.js
// registers `merged` for js/mkobj.js container insertion.  Unlike `game`, this
// object survives resetGame().
export const hooks = { lightsources: null, merged: null, noticeQueue: null, flushNotices: null, classify_terrain: null, mentionMap: null };
