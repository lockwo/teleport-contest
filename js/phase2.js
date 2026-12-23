// phase2.js: Phase II judge sessions (phase2/README.md, "Launch config and
// observation"): one game, driven one key per step(), observed at every point
// where it waits for a key.  phase2-adapter.mjs re-exports the entry points.
//
// Entry points
//   createSession(config, context)  launch a game; resolves with the first
//       observation and a session API { step, close, exportLivesnap }.
//   importLivesnap(record, config, context)  check the record's launch
//       settings (refuseImportIfConfigDiffers, README "Refusing a record"), expand the
//       fields the record leaves at their defaults (livesnap.js withDefaults()),
//       launch from them with bootOptions() appended to the rc file, play to
//       the first command prompt, then install the record (applyLivesnap()).
//
// Session lifecycle (class Phase2Session)
//   launch() starts _play(), which runs the engine (NethackGame.start(), then
//   moveloop_core() until game over) as a coroutine.  The engine blocks in its
//   key read: GameDisplay.onEmptyQueue -> _waitForKey() hands the current
//   observation to the caller and parks a promise; step(key) resolves it
//   (_send) and waits for the next observation.  close() rejects the parked
//   read with CLOSED and waits for _play() to unwind.  One engine, so a new
//   session closes the previous one (activeSession).
//
// Observation capture
//   Capture at a blocking read or when the game ends. Internal queued keys
//   do not yield to the caller: their PRNG calls and animation frames belong
//   to the same observation as the rest of the command.
//
// Phases: 'command' (top-level command prompt), 'prompt' (any other key
//   read), 'terminal' (the game ended). Only command boundaries
//   allow exportLivesnap() and record undo history (_onCommandBoundary(), undo.js).
//
// Undo (phase2/UNDO.md): step() intercepts ^Z with an optional count
//   (_countedUndoMoves) and counts undo conduct; #undo/#redo and cancelled
//   extended commands arrive as undo.js history requests at the boundary.

import { game } from './gstate.js';
import { NethackGame } from './jsmain.js';
import { moveloop_core } from './allmain.js';
import { Cmd_spkey, NHKF } from './cmd.js';
import { GameDisplay } from './game_display.js';
import { getRngLog } from './rng.js';
import { overlay_topline } from './display.js';
import { snapshotCells } from './screen_serialize.js';
import { NetHackGameOver, NetHackPanic } from './panic.js';
import { History, request_history, undo_enabled } from './undo.js';
import { applyLivesnap, exportLivesnap, bootOptions, loadRecordModules, withDefaults } from './livesnap.js';

const DEFAULT_HISTORY_LIMIT = 100;
// Engine reads end on this message (jsmain.js runSegment); close() reuses it.
const CLOSED = 'Input queue empty - session closed';
const RNG_CALL = /^(?:rn2|rnd|rn1|rnl|rne|rnz|d)\(-?\d+(?:,-?\d+)?\)=-?\d+$/;

// ---------------------------------------------------------------- screens
// nomux_get_cursor() reports the raw writer's position when a key read
// or terminal boundary follows raw output. Animations use the tty cursor.
function screenNow(raw) {
    const disp = game.nhDisplay;
    return {
        cells: snapshotCells(disp?.grid),
        cursor: { row: raw?.row ?? disp?.cursorRow ?? 0, col: raw?.col ?? disp?.cursorCol ?? 0, visible: true },
    };
}

// ---------------------------------------------------------------- session
let activeSession = null;

class Phase2Session {
    constructor(config, storage, record) {
        this._config = config;
        this._bootRecord = record;
        this._frames = [];
        this._key = null;         // engine waiting for input
        this._reply = Promise.withResolvers(); // caller waiting for an observation
        this._terminal = null;
        this._closed = false;
        this._storage = storage;
        this._history = new History(config.historyLimit ?? DEFAULT_HISTORY_LIMIT);
        this._phase = null;       // phase of the last observation delivered
        this._count = null;       // count keys typed at the boundary, while they still are one
    }

    launch() {
        this._run = this._play();
        return this._reply.promise;
    }

    async _play() {
        try {
            const nhGame = new NethackGame({
                ...this._config,
                tzOffset: this._config.tzOffset ?? 0,
                nethackrc: this._config.nethackrc + (this._bootRecord ? bootOptions(this._bootRecord) : ''),
                storage: this._bootRecord ? null : this._storage,
            });
            if (this._bootRecord) nhGame._loadModules = () => loadRecordModules(this._bootRecord);
            nhGame._installCaptureHook = () => {
                game._animationFrameHook = () => this._captureFrame();
            };
            const display = new GameDisplay(null);
            display.onEmptyQueue = () => this._waitForKey();
            nhGame._pendingDisplay = display;
            await nhGame.start();
            // moveloop_core() absorbs the end-of-game sentinel and returns.
            while (!game.program_state?.gameover) await moveloop_core();
        } catch (e) {
            const closed = this._closed && e?.message === CLOSED;
            if (!closed && !(e instanceof NetHackGameOver) && !(e instanceof NetHackPanic)) {
                console.error(`phase2 session ended by engine error: ${e?.stack || e}`);
                this._phase = 'terminal';
                this._reply.reject(e);
                return;
            }
        }
        this._phase = 'terminal';
        this._terminal = this._observe();
        this._reply.resolve(this._terminal);
    }

    _takeRng() {
        const log = getRngLog();
        const calls = log.filter((call) => RNG_CALL.test(call));
        log.length = 0;
        return calls;
    }

    _observe() {
        const observation = {
            phase: this._phase,
            turn: Math.max(0, game.moves | 0),
            screen: screenNow(game._nomux_raw),
            rng: this._takeRng(),
            animationFrames: this._frames,
        };
        this._frames = [];
        return observation;
    }

    // C ref: nh_delay_output() — the recorder captures a frame at each delay.
    _captureFrame() {
        const term = game.nhDisplay;
        const undo = term?.grid ? overlay_topline(term) : null;
        this._frames.push(screenNow());
        undo?.();
    }

    // Terminal.readKey() found no key: deliver the observation and block the
    // engine until step() supplies one.
    _waitForKey() {
        if (this._closed) throw new Error(CLOSED);
        this._phase = game.input_phase;
        let obs = this._observe();
        if (this._phase === 'command' && !this._bootRecord)
            obs = this._onCommandBoundary(obs);
        this._key = Promise.withResolvers();
        this._reply.resolve(obs);
        return this._key.promise;
    }

    // UNDO.md: each top-level command boundary ends a move, unless the move
    // was #undo, #redo or a cancelled extended command.
    _onCommandBoundary(obs) {
        const h = this._history, request = game.historyRequest;
        game.historyRequest = null;
        if (request?.kind === 'cancel') {
            if (h.waitingMoves) return h.go(0);
            h.replace(obs);
            return obs;
        }
        if (request) return h.go(request.kind === 'undo' ? request.count : -request.count);
        h.push(obs);
        return obs;
    }

    // phase2/state/FIELDS.md section 0: the launch settings travel with the save.
    exportLivesnap() {
        if (this._phase !== 'command') throw new Error('exportLivesnap: not at a command boundary');
        return exportLivesnap(buildSessionConfig(this._config), { historyEnabled: undo_enabled() });
    }

    // Play the launch to its first command prompt, then install the record
    // over that game; the restored boundary shows the record's screen and
    // reports no PRNG calls.  The launch takes its character from the record
    // (bootOptions), so it asks no questions; options-file errors, --More-- and
    // the intro text are dismissed with Enter.
    async resume(record, first) {
        let obs = first;
        for (let i = 0; obs.phase === 'prompt' && i < 50; i++) obs = await this.step('\r');
        if (obs.phase !== 'command') throw new Error('importLivesnap: the launch never reached a command prompt');
        await applyLivesnap(record);
        this._bootRecord = null;
        game.storage = this._storage; // launch must not restore or delete a save file
        game.iflags.undo = record.settings.historyEnabled;
        getRngLog().length = 0;
        this._frames.length = 0;
        return this._onCommandBoundary(this._observe());
    }

    async step(key) {
        if (this._terminal || this._closed) {
            const last = this._terminal || { phase: 'terminal', turn: 0, screen: screenNow({ row: 0, col: 0 }) };
            return { ...last, rng: [], animationFrames: [] };
        }
        const code = String(key).charCodeAt(0) & 0xff;
        const undo = this._countedUndoMoves(code);
        if (undo) {
            if (this._phase === 'command') return this._history.go(undo);
            // Discard the count prompt. The same boundary as #undo applies
            // the requested count without running the command's turn.
            request_history('undo', undo);
            let obs;
            do { obs = await this._send(27); } while (obs.phase === 'prompt');
            return obs;
        }
        // UNDO.md "Undo conduct": the first key of a move played over undone
        // moves counts one use of undo, before the key is played.  A move
        // that turns out not to discard them restores its boundary instead.
        if (this._phase === 'command' && this._history.waitingMoves) {
            const conduct = (game.u.uconduct ??= {});
            conduct.reserved1 = (conduct.reserved1 | 0) + 1;
        }
        return this._send(code);
    }

    _send(code) {
        this._reply = Promise.withResolvers();
        this._key.resolve(code);
        this._key = null;
        return this._reply.promise;
    }

    // UNDO.md "^Z": with undo on, the undo key at a command boundary, or after
    // a decimal count typed there ('n' first with number_pad), undoes that
    // many moves.  Returns the count, or 0 when the key goes to the game.
    _countedUndoMoves(code) {
        // Turning undo on inside an options menu doesn't turn its prompts
        // into command boundaries.
        if (this._phase === 'command') this._count = undo_enabled() ? '' : null;
        const count = this._count, ip = game.iflags || {};
        if (count === null) return 0;
        const ch = String.fromCharCode(code), digit = ch >= '0' && ch <= '9';
        // number_pad:-1 swaps y and z, and the undo key with them.
        if (code === (!ip.num_pad && ip.num_pad_mode === 1 ? 0x19 : 0x1a)) {
            this._count = null;
            const digits = count.replace('n', '');
            return digits ? +digits : 1;
        }
        // A rebound 'n' can open a prompt instead of entering get_count().
        const countKey = ip.num_pad && count === '' ? ch === 'n' && code === Cmd_spkey(NHKF.COUNT) : digit;
        this._count = countKey ? count + ch : null;
        return 0;
    }

    async close() {
        if (this._closed) return;
        this._closed = true;
        const blocked = this._key;
        this._key = null;
        blocked?.reject(new Error(CLOSED));
        await this._run;
        this._history = null;
        this._bootRecord = null;
        if (activeSession === this) activeSession = null;
    }
}

// ---------------------------------------------------------------- entry points
function sessionApi(session) {
    return {
        step: (key) => session.step(key),
        close: () => session.close(),
        exportLivesnap: () => session.exportLivesnap(),
    };
}

// The engine keeps one game in module state, so a new session ends any
// session still open.
async function openSession(config, { storage }, record) {
    if (activeSession) await activeSession.close();
    const session = activeSession = new Phase2Session(config, storage, record);
    try {
        const first = await session.launch();
        const observation = record ? await session.resume(record, first) : first;
        return { session: sessionApi(session), observation };
    } catch (e) {
        await session.close();
        throw e;
    }
}

export async function createSession(config, context = {}) {
    return openSession(config, context);
}

// The record's config (FIELDS.md section 0): the launch settings, and only the
// enabled extension modules, in configured order.
const LAUNCH_FIELDS = ['seed', 'datetime', 'tzOffset', 'nethackrc', 'unix_username', 'configfile_path'];
function launchValue(config, key) {
    return config[key] ?? (key === 'tzOffset' ? 0 : undefined);
}

function buildSessionConfig(launch) {
    const config = {};
    for (const key of LAUNCH_FIELDS) {
        const value = launchValue(launch, key);
        if (value !== undefined) config[key] = value;
    }
    if (game.extensionModules?.length) config.jsModules = structuredClone(game.extensionModules);
    return config;
}

// README "Refusing a record": every launch setting must match.  The record's
// modules are checked against the configured ones (in order, same id, entry
// and file bytes) when the launch loads them: restore.js loadSavedModules().
function refuseImportIfConfigDiffers(saved, config) {
    for (const key of LAUNCH_FIELDS) {
        if (launchValue(saved, key) !== launchValue(config, key))
            throw new Error(`importLivesnap: config.${key} differs from the record`);
    }
}

export async function importLivesnap(record, config = record?.config, context = {}) {
    if (record?.format !== 'mazes-phase2-session-3') throw new Error('importLivesnap: not a mazes-phase2-session-3 record');
    refuseImportIfConfigDiffers(record.config, config);
    return openSession(config, context, withDefaults(record));
}
