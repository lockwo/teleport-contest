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
//   key read: GameDisplay.onEmptyQueue -> _waitForKey() hands the pending
//   observation to the caller and parks a promise; step(key) resolves it
//   (_send) and waits for the next observation.  close() rejects the parked
//   read with CLOSED and waits for _play() to unwind.  One engine, so a new
//   session closes the previous one (activeSession).
//
// Observation capture
//   jsmain.js calls game._preNhgetchHook (-> _capture()) before every key
//   read: it snapshots phase (game.input_phase), turn, screen (decoded from
//   serializeGrid() into 24x80 cells), the PRNG calls since the last read
//   (_takeRng) and the animation frames captured at each nh_delay_output()
//   (_captureFrame).  An unread capture's rng and frames carry into the next.
//
// Phases: 'command' (top-level command prompt), 'prompt' (any other key
//   read), 'terminal' (the game ended, _finish()).  Only command boundaries
//   allow exportLivesnap() and record undo history (_onCommandBoundary(), undo.js).
//
// Undo (phase2/UNDO.md): step() intercepts ^Z with an optional count
//   (_countedUndoMoves) and counts undo conduct; #undo/#redo and cancelled
//   extended commands arrive as undo.js history requests at the boundary.

import { game } from './gstate.js';
import { NethackGame } from './jsmain.js';
import { moveloop_core } from './allmain.js';
import { GameDisplay } from './game_display.js';
import { getRngLog } from './rng.js';
import { warmupBotlStatusFns, overlay_topline } from './display.js';
import { serializeGrid } from './screen_serialize.js';
import { NetHackGameOver, NetHackPanic } from './panic.js';
import { DEC_TO_UNICODE } from './terminal.js';
import { History, take_pending_history_request, undo_enabled } from './undo.js';
import { applyLivesnap, exportLivesnap, bootOptions, loadRecordModules, withDefaults } from './livesnap.js';

const ROWS = 24, COLS = 80;
const DEFAULT_HISTORY_LIMIT = 100;
// Engine reads end on this message (jsmain.js runSegment); close() reuses it.
const CLOSED = 'Input queue empty - session closed';
const RNG_CALL = /^(?:rn2|rnd|rn1|rnl|rne|rnz|d)\(-?\d+(?:,-?\d+)?\)=-?\d+$/;

// ---------------------------------------------------------------- screens
// README "Launch config and observation": an observation's screen is 24x80
// cells plus the cursor.
// A recorded screen string (the serializeGrid() / recorder wire format:
// rows split by '\n', SGR runs, ESC[nC skips, SO/SI around DEC graphics) as
// 24 rows of 80 { ch, color, attr } cells.  Callers keep every observation
// (phase2/run-example.mjs does), so screens share what they can: one cell
// object per distinct { ch, color, attr }, and a row equal to the previous
// screen's is that row.  New objects for each screen outgrow the judge's
// 768 MiB heap within one long game.
const cellsByStyle = new Map();
function styleCells(color, attr) {
    const key = `${color}/${attr}`;
    let byCh = cellsByStyle.get(key);
    if (!byCh) cellsByStyle.set(key, byCh = new Map());
    return byCh;
}
const BLANK = { ch: ' ', color: 'default', attr: 0 };
styleCells('default', 0).set(' ', BLANK);
let lastCells = [];

export function decodeScreenCells(text) {
    const cells = [];
    for (let r = 0; r < ROWS; r++) cells.push(new Array(COLS).fill(BLANK));
    let row = 0, col = 0, color = 'default', attr = 0, dec = false, style = styleCells(color, attr);
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '\n') { row++; col = 0; continue; }
        if (ch === '\x0e') { dec = true; continue; }
        if (ch === '\x0f') { dec = false; continue; }
        if (ch === '\x1b' && text[i + 1] === '[') {
            let j = i + 2;
            while (j < text.length && /[0-9;]/.test(text[j])) j++;
            const params = text.slice(i + 2, j);
            if (text[j] === 'C') col += parseInt(params, 10) || 1;
            else if (text[j] === 'm') {
                for (const tok of (params || '0').split(';')) {
                    const n = parseInt(tok || '0', 10);
                    if (n === 0) { color = 'default'; attr = 0; }
                    else if (n === 1) attr |= 2;
                    else if (n === 4) attr |= 4;
                    else if (n === 7) attr |= 1;
                    else if (n === 22) attr &= ~2;
                    else if (n === 24) attr &= ~4;
                    else if (n === 27) attr &= ~1;
                    else if (n === 39) color = 'default';
                    else if (n >= 30 && n <= 37) color = n - 30;
                    else if (n >= 90 && n <= 97) color = n - 90 + 8;
                }
                style = styleCells(color, attr);
            }
            i = j;
            continue;
        }
        if (row < ROWS && col < COLS) {
            const c = dec ? (DEC_TO_UNICODE[ch] ?? ch) : ch;
            let cell = style.get(c);
            if (!cell) style.set(c, cell = { ch: c, color, attr });
            cells[row][col] = cell;
        }
        col++;
    }
    for (let r = 0; r < ROWS; r++) {
        const last = lastCells[r];
        if (last?.every((cell, c) => cell === cells[r][c])) cells[r] = last;
    }
    return lastCells = cells;
}

function displayTerminal() {
    const disp = game.nhDisplay;
    return disp?.terminal || disp;
}

function screenNow(cursor) {
    const term = displayTerminal();
    return {
        cells: term ? decodeScreenCells(serializeGrid(term)) : decodeScreenCells(''),
        cursor: { row: cursor.row, col: cursor.col, visible: true },
    };
}

function displayCursor() {
    const disp = game.nhDisplay;
    return { row: disp?.cursorRow ?? 0, col: disp?.cursorCol ?? 0 };
}

// C ref: termcap.c nomux_get_cursor() reports the raw writer's position while
// raw output is active (jsmain.js capture hook).
function boundaryCursor() {
    const raw = game._nomux_raw;
    return raw ? { row: raw.row, col: raw.col } : displayCursor();
}

// ---------------------------------------------------------------- session
let activeSession = null;

class Phase2Session {
    constructor(config, storage) {
        this._config = config;
        this._storage = storage;
        this._frames = [];
        this._pending = null;     // observation captured at the last read hook
        this._key = null;         // { resolve, reject } of the engine's blocked read
        this._observed = null;    // resolver for the caller awaiting the next observation
        this._terminal = null;    // final observation once the game has ended
        this._closed = false;
        this.error = null;        // an engine exception that ended the game
        this._history = new History(config.historyLimit ?? DEFAULT_HISTORY_LIMIT);
        this._phase = null;       // phase of the last observation delivered
        this._count = null;       // count keys typed at the boundary, while they still are one
        this._unwinding = false;  // returning the engine to its top-level read
    }

    launch() {
        const first = this._nextObservation();
        this._run = this._play();
        return first;
    }

    async _play() {
        try {
            await warmupBotlStatusFns();
            const { seed, datetime, nethackrc, tzOffset = 0, configfile_path, jsModules } = this._config;
            const nhGame = new NethackGame({ seed, datetime, tzOffset, nethackrc: nethackrc + (this._bootRc ?? ''),
                configfile_path, jsModules, storage: this._bootRecord ? null : this._storage });
            if (this._bootRecord) nhGame._loadModules = () => loadRecordModules(this._bootRecord);
            nhGame._installCaptureHook = () => {
                game._preNhgetchHook = () => this._capture();
                game._animationFrameHook = () => this._captureFrame();
            };
            const display = new GameDisplay(null);
            display.onEmptyQueue = () => this._waitForKey();
            nhGame._pendingDisplay = display;
            await nhGame.start();
            // moveloop_core() absorbs the end-of-game sentinel and returns.
            while (!game.program_state?.gameover) await moveloop_core();
        } catch (e) {
            const closed = this._closed && String(e?.message || '').includes('Input queue empty');
            if (!closed && !(e instanceof NetHackGameOver) && !(e instanceof NetHackPanic)) {
                this.error = e;
                console.error(`phase2 session ended by engine error: ${e?.stack || e}`);
            }
        }
        this._finish();
    }

    _takeRng() {
        const log = getRngLog();
        if (!log) return [];
        const calls = log.filter((call) => RNG_CALL.test(call));
        log.length = 0;
        return calls;
    }

    _takeFrames() {
        const frames = this._frames;
        this._frames = [];
        return frames;
    }

    // jsmain.js capture hook: every key read passes here first.  A hook call
    // that no read follows (the game exits instead) is the final screen; one
    // that another capture replaces keeps its PRNG calls and frames.
    _capture() {
        const obs = this._observe(game.input_phase || 'prompt', boundaryCursor());
        const prev = this._pending;
        if (prev) {
            obs.rng = prev.rng.concat(obs.rng);
            obs.animationFrames = prev.animationFrames.concat(obs.animationFrames);
        }
        this._pending = obs;
    }

    _observe(phase, cursor) {
        return {
            phase,
            turn: Math.max(0, game.moves | 0),
            screen: screenNow(cursor),
            rng: this._takeRng(),
            animationFrames: this._takeFrames(),
        };
    }

    // C ref: nh_delay_output() — the recorder captures a frame at each delay.
    _captureFrame() {
        const term = game.nhDisplay;
        const undo = term?.grid ? overlay_topline(term) : null;
        this._frames.push(screenNow(displayCursor()));
        undo?.();
    }

    // Terminal.readKey() found no key: deliver the observation and block the
    // engine until step() supplies one.
    _waitForKey() {
        if (this._closed) throw new Error(CLOSED);
        let obs = this._pending || this._observe('prompt', boundaryCursor());
        this._pending = null;
        if (obs.phase === 'command' && !this._unwinding) obs = this._onCommandBoundary(obs);
        const blocked = new Promise((resolve, reject) => { this._key = { resolve, reject }; });
        this._deliver(obs);
        return blocked;
    }

    // UNDO.md: each top-level command boundary ends a move, unless the move
    // was #undo, #redo or a cancelled extended command.
    _onCommandBoundary(obs) {
        const h = this._history, request = take_pending_history_request();
        if (request?.kind === 'cancel') {
            if (h.waitingMoves) return h.go(0);
            h.replace(obs);
            return obs;
        }
        if (request) return h.go(request.kind === 'undo' ? request.count : -request.count);
        h.push(obs);
        return obs;
    }

    _finish() {
        const obs = this._pending || this._observe('terminal', boundaryCursor());
        obs.phase = 'terminal';
        this._pending = null;
        this._terminal = obs;
        this._deliver(obs);
    }

    _nextObservation() {
        return new Promise((resolve, reject) => {
            this._observed = this._config.jsModules === undefined ? resolve
                : obs => this.error ? reject(this.error) : resolve(obs);
        });
    }

    _deliver(obs) {
        this._phase = obs.phase;
        const resolve = this._observed;
        this._observed = null;
        resolve?.(obs);
    }

    // phase2/state/FIELDS.md section 0: the launch settings travel with the save.
    exportLivesnap() {
        if (this._phase !== 'command') throw new Error('exportLivesnap: not at a command boundary');
        return exportLivesnap(buildSessionConfig(this._config), { historyEnabled: game.iflags?.undo !== false });
    }

    // Play the launch to its first command prompt, then install the record
    // over that game; the restored boundary shows the record's screen and
    // reports no PRNG calls.  The launch takes its character from the record
    // (_bootRc), so it asks no questions; options-file errors, --More-- and
    // the intro text are dismissed with Enter.
    async resume(record, first) {
        let obs = first;
        for (let i = 0; obs.phase === 'prompt' && i < 50; i++) obs = await this.step('\r');
        if (obs.phase !== 'command') throw new Error('importLivesnap: the launch never reached a command prompt');
        await applyLivesnap(record);
        game.storage = this._storage; // the launch must not restore or delete a save file
        // UNDO.md "Moves": the undo option comes from the save, and the
        // restored boundary starts a fresh history.
        game.iflags.undo = record.settings.historyEnabled;
        obs = { ...this._observe('command', boundaryCursor()), rng: [], animationFrames: [] };
        this._history = new History(this._config.historyLimit ?? DEFAULT_HISTORY_LIMIT);
        this._history.push(obs);
        return obs;
    }

    async step(key) {
        if (this._terminal || this._closed) {
            const last = this._terminal || { phase: 'terminal', turn: 0, screen: screenNow({ row: 0, col: 0 }) };
            return { ...last, rng: [], animationFrames: [] };
        }
        const code = String(key).charCodeAt(0) & 0xff;
        const undo = this._countedUndoMoves(code);
        if (undo) {
            await this._unwind();
            const obs = this._history.go(undo);
            this._phase = obs.phase;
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
        const blocked = this._key;
        this._key = null;
        const next = this._nextObservation();
        blocked.resolve(code);
        return next;
    }

    // UNDO.md "^Z": with undo on, the undo key at a command boundary, or after
    // a decimal count typed there ('n' first with number_pad), undoes that
    // many moves.  Returns the count, or 0 when the key goes to the game.
    _countedUndoMoves(code) {
        if (this._phase === 'command') this._count = '';
        const count = this._count, ip = game.iflags || {};
        if (count === null || !undo_enabled()) return 0;
        const ch = String.fromCharCode(code), digit = ch >= '0' && ch <= '9';
        // number_pad:-1 swaps y and z, and the undo key with them.
        if (code === (!ip.num_pad && ip.num_pad_mode === 1 ? 0x19 : 0x1a)) {
            this._count = null;
            const digits = count.replace('n', '');
            return digits ? +digits : 1;
        }
        this._count = (ip.num_pad && count === '' ? ch === 'n' : digit) ? count + ch : null;
        return 0;
    }

    // After a count, return the engine to its top-level read; the restore
    // that follows replaces whatever this changed.
    async _unwind() {
        this._unwinding = true;
        while (this._phase === 'prompt') await this._send(27);
        this._unwinding = false;
    }

    async close() {
        if (this._closed) return;
        this._closed = true;
        const blocked = this._key;
        this._key = null;
        blocked?.reject(new Error(CLOSED));
        await this._run;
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
async function openSession(config, context) {
    if (activeSession) await activeSession.close();
    return (activeSession = new Phase2Session(config, context.storage || null));
}

export async function createSession(config, context = {}) {
    const session = await openSession(config, context);
    return { session: sessionApi(session), observation: await session.launch() };
}

// The record's config (FIELDS.md section 0): the launch settings, and only the
// enabled extension modules, in configured order.
function buildSessionConfig(launch) {
    const { seed, datetime, tzOffset = 0, nethackrc, unix_username, configfile_path } = launch;
    const config = { seed, datetime, tzOffset, nethackrc, unix_username, configfile_path };
    if (game.extensions?.modules.length) config.jsModules = game.extensions.modules.map((m) => m.record);
    for (const k of Object.keys(config)) if (config[k] === undefined) delete config[k];
    return config;
}

// README "Refusing a record": every launch setting must match.  The record's
// modules are checked against the configured ones (in order, same id, entry
// and file bytes) when the launch loads them: restore.js loadSavedModules().
function refuseImportIfConfigDiffers(saved, config) {
    for (const k of ['seed', 'datetime', 'tzOffset', 'nethackrc', 'unix_username', 'configfile_path']) {
        const omitted = k === 'tzOffset' ? 0 : undefined;
        if ((saved[k] ?? omitted) !== (config[k] ?? omitted)) throw new Error(`importLivesnap: config.${k} differs from the record`);
    }
}

export async function importLivesnap(record, config = record?.config, context = {}) {
    if (record?.format !== 'mazes-phase2-session-3') throw new Error('importLivesnap: not a mazes-phase2-session-3 record');
    refuseImportIfConfigDiffers(record.config, config);
    record = withDefaults(record);
    const session = await openSession(config, context);
    session._bootRc = bootOptions(record);
    session._bootRecord = record;
    try {
        return { session: sessionApi(session), observation: await session.resume(record, await session.launch()) };
    } catch (e) {
        await session.close();
        throw e;
    }
}
