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
//       initialize the saved character and modules (prepareLivesnap()), then
//       install the record at the first command prompt (applyLivesnap()).
//
// Session lifecycle (makePhase2Session)
//   launch() starts _play(), which runs the engine (NethackGame.start(), then
//   moveloop_core() until game over) as a coroutine.  The engine blocks in its
//   key read: GameDisplay.onEmptyQueue -> _waitForKey() hands the current
//   observation to the caller and parks a promise; step(key) resolves it
//   (_send) and waits for the next observation.  close() rejects the parked
//   read with CLOSED and waits for _play() to unwind.  One engine, so a new
//   session closes the previous one (activeSessionClose).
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
import { applyLivesnap, exportLivesnap, prepareLivesnap, withDefaults } from './livesnap.js';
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
// Keep the shutdown function independent of the caller's writable session API.
let activeSessionClose = null;

function makePhase2Session(config, storage, _bootRecord) {
    let _history = new History(config.historyLimit ?? 100);
    let _frames = [], _terminal, _closed, _run;
    let _key;                             // engine waiting for input
    let _reply = Promise.withResolvers(); // caller waiting for an observation
    let _phase, _count = null;             // last phase and its pending count keys

    async function launch() {
        const record = _bootRecord;
        _run = _play();
        const first = await _reply.promise;
        return record ? resume(record, first) : first;
    }

    async function _play() {
        try {
            const nhGame = new NethackGame({
                ...config,
                tzOffset: config.tzOffset ?? 0,
                storage: _bootRecord ? null : storage,
            });
            nhGame._installCaptureHook = () => { game._animationFrameHook = _captureFrame; };
            const display = new GameDisplay(null);
            display.onEmptyQueue = _waitForKey;
            nhGame._pendingDisplay = display;
            await nhGame.start(_bootRecord ? () => prepareLivesnap(_bootRecord) : null);
            // moveloop_core() absorbs the end-of-game sentinel and returns.
            while (!game.program_state?.gameover) await moveloop_core();
        } catch (e) {
            const closed = _closed && e?.message === CLOSED;
            if (!closed && !(e instanceof NetHackGameOver) && !(e instanceof NetHackPanic)) {
                console.error(`phase2 session ended by engine error: ${e?.stack || e}`);
                _phase = 'terminal';
                _reply.reject(e);
                return;
            }
        }
        _phase = 'terminal';
        _terminal = _observe();
        _reply.resolve(_terminal);
    }

    function _takeRng() {
        const log = getRngLog();
        const calls = log.filter(call => RNG_CALL.test(call));
        log.length = 0;
        return calls;
    }

    function _observe() {
        const observation = {
            phase: _phase,
            turn: Math.max(0, game.moves | 0),
            screen: screenNow(game._nomux_raw),
            rng: _takeRng(),
            animationFrames: _frames,
        };
        _frames = [];
        return observation;
    }

    // C ref: nh_delay_output() — the recorder captures a frame at each delay.
    function _captureFrame() {
        const term = game.nhDisplay;
        const undo = term?.grid ? overlay_topline(term) : null;
        _frames.push(screenNow());
        undo?.();
    }

    // Terminal.readKey() found no key: deliver the observation and block the
    // engine until step() supplies one.
    function _waitForKey() {
        if (_closed) throw new Error(CLOSED);
        _phase = game.input_phase;
        let obs = _observe();
        if (_phase === 'command' && !_bootRecord) obs = _onCommandBoundary(obs);
        _key = Promise.withResolvers();
        _reply.resolve(obs);
        return _key.promise;
    }

    // UNDO.md: each top-level command boundary ends a move, unless the move
    // was #undo, #redo or a cancelled extended command.
    function _onCommandBoundary(obs) {
        const request = game.historyRequest;
        game.historyRequest = null;
        if (!request) _history.push(obs);
        else if (request.kind !== 'cancel')
            return _history.go(request.kind === 'undo' ? request.count : -request.count);
        else if (_history.waitingMoves) return _history.go(0);
        else _history.replace(obs);
        return obs;
    }

    // Play the launch to its first command prompt, then install the record
    // over that game. Dismiss only launch messages, not character choices.
    // The restored boundary reports no PRNG calls or animation frames.
    async function resume(record, first) {
        let obs = first;
        for (let i = 0; obs.phase === 'prompt' && i < 50; i++) obs = await step('\r');
        if (obs.phase !== 'command') throw new Error('importLivesnap: the launch never reached a command prompt');
        await applyLivesnap(record);
        _bootRecord = null;
        game.storage = storage; // launch must not restore or delete a save file
        game.iflags.undo = record.settings.historyEnabled;
        getRngLog().length = 0;
        _frames.length = 0;
        return _onCommandBoundary(_observe());
    }

    async function step(key) {
        if (_terminal || _closed) {
            const last = _terminal || { phase: 'terminal', turn: 0, screen: screenNow({ row: 0, col: 0 }) };
            return { ...last, rng: [], animationFrames: [] };
        }
        const code = String(key).charCodeAt(0) & 0xff;
        const undo = _countedUndoMoves(code);
        if (undo) {
            if (_phase === 'command') return _history.go(undo);
            // Discard the count prompt. The same boundary as #undo applies
            // the requested count without running the command's turn.
            request_history('undo', undo);
            let obs;
            do { obs = await _send(27); } while (obs.phase === 'prompt');
            return obs;
        }
        // UNDO.md "Undo conduct": the first key of a move played over undone
        // moves counts one use of undo, before the key is played.  A move
        // that turns out not to discard them restores its boundary instead.
        if (_phase === 'command' && _history.waitingMoves) {
            const conduct = (game.u.uconduct ??= {});
            conduct.reserved1 = (conduct.reserved1 | 0) + 1;
        }
        return _send(code);
    }

    function _send(code) {
        _reply = Promise.withResolvers();
        _key.resolve(code);
        _key = null;
        return _reply.promise;
    }

    // UNDO.md "^Z": with undo on, the undo key at a command boundary, or after
    // a decimal count typed there ('n' first with number_pad), undoes that
    // many moves.  Returns the count, or 0 when the key goes to the game.
    function _countedUndoMoves(code) {
        // Turning undo on inside an options menu doesn't turn its prompts
        // into command boundaries.
        if (_phase === 'command') _count = undo_enabled() ? '' : null;
        const count = _count;
        if (count === null) return 0;
        const { num_pad, num_pad_mode } = game.iflags;
        // number_pad:-1 swaps y and z, and the undo key with them.
        if (code === (!num_pad && num_pad_mode === 1 ? 0x19 : 0x1a)) {
            _count = null;
            return +(count.replace('n', '') || 1);
        }
        // Raw 'n' (110) can be rebound, in which case it does not enter get_count().
        // Only raw '0' through '9' (48 through 57) extend the decimal count.
        const countKey = num_pad && count === '' ? code === 110 && code === Cmd_spkey(NHKF.COUNT)
            : code >= 48 && code <= 57;
        _count = countKey ? count + String.fromCharCode(code) : null;
        return 0;
    }

    async function close() {
        if (_closed) return;
        _closed = true;
        const blocked = _key;
        _key = null;
        blocked?.reject(new Error(CLOSED));
        await _run;
        _history = null;
        _bootRecord = null;
        if (activeSessionClose === close) activeSessionClose = null;
    }

    const session = {
        step, close,
        // FIELDS.md section 0: the launch settings travel with the save.
        exportLivesnap() {
            if (_phase !== 'command') throw new Error('exportLivesnap: not at a command boundary');
            return exportLivesnap(buildSessionConfig(config), { historyEnabled: undo_enabled() });
        },
    };
    return { session, launch };
}

// ---------------------------------------------------------------- entry points

// The engine keeps one game in module state, so a new session ends any
// session still open.
async function openSession(config, { storage }, record) {
    if (activeSessionClose) await activeSessionClose();
    const { session, launch } = makePhase2Session(config, storage, record);
    activeSessionClose = session.close;
    try {
        return { session, observation: await launch() };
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
