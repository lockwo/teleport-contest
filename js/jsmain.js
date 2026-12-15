// jsmain.js — Game engine: NethackGame class + per-segment runner.
// C ref: unixmain.c — nethack_main() initialization and game setup.
//
// Contest contract: the judge orchestrates sessions (load JSON,
// normalize v4/v5, loop segments, aggregate scores). It calls
// runSegment(segment, prevGame) for each game segment and reads back
// game.getScreens() / getRngLog() / getCursors() to compare with
// C-recorded session data.
//
// For browser play, see nethack.js (uses NethackGame directly).

import { game, resetGame, reset_process_statics } from './gstate.js';
import { an } from './hacklib.js';
import { recorder_ubirthday } from './calendar.js';
import { nomakedefs } from './mdlib.js';
import { initRng, enableRngLog, getRngLog } from './rng.js';
import { pushKey, nhgetch } from './input.js';
import { NetHackPanic, NetHackGameOver } from './panic.js';
import { newgame, moveloop_core, early_init } from './allmain.js';
import { parseNethackrc, config_error_report, fruitadd } from './options.js';
import { rcfile_mention_decor } from './options.js';
import { flush_screen, warmupBotlStatusFns, remember_topl, yn_prompt_history, key2txt, overlay_topline } from './display.js';
import { See_invisible_hero } from './youprop.js';
import { GameDisplay } from './game_display.js';
import {
    ROLE_NONE, ROLE_RANDOM, ROLE_RACEMASK, ROLE_GENDMASK, ROLE_ALIGNMASK,
    ROLE_MALE, ROLE_FEMALE, ROLE_LAWFUL, ROLE_NEUTRAL, ROLE_CHAOTIC,
    PICK_RANDOM, PL_NSIZ,
} from './const.js';
import { bail, tty_init_message_history } from './wintty.js';
import { NO_COLOR } from './terminal.js';
import { menuHeadStyle } from './menuattr.js';
import { menuColorStyle, paintMenuLine } from './invent.js';
import { serializeGrid } from './screen_serialize.js';
import './light.js';   // registers game.lightsources_hook for vision_recalc
import {
    aligns, apply_selection, build_plselection_prompt, count_ok_race,
    count_ok_gend, count_ok_align, genders, gotrolefilter, ok_align, reset_role_filtering, ok_gend,
    ok_race, ok_role, pick_align, pick_gend, pick_race, pick_role, races,
    randalign, randgend, randrace, randrole, rigid_role_checks, roleName,
    plnamesuffix, plname_is_generic, roles, str2align, str2gend, str2race, str2role, validalign, validgend,
    validrace,
} from './role.js';
import { configureExtensions, loadExtensions, wrapExtensionText } from './extensions.js';

function initialSelectionFromOptions(opts) {
    return {
        role: str2role(opts.role),
        race: str2race(opts.race),
        gender: str2gend(opts.gender),
        align: str2align(opts.align),
    };
}

function roleKey(ch) {
    const c = ch.toLowerCase();
    const map = {
        a: 0, b: 1, c: 2, h: 3, k: 4, m: 5, p: 6,
        r: 7, R: 8, s: 9, t: 10, v: 11, w: 12,
    };
    return Object.prototype.hasOwnProperty.call(map, ch) ? map[ch] : map[c];
}

function raceKey(ch) {
    return { h: 0, e: 1, d: 2, g: 3, o: 4 }[ch.toLowerCase()];
}

function genderKey(ch) {
    return { m: 0, f: 1 }[ch.toLowerCase()];
}

function alignKey(ch) {
    return { l: 0, n: 1, c: 2 }[ch.toLowerCase()];
}

function keyChar(code) {
    return String.fromCharCode(code);
}

// ── NethackGame ──
// Wraps a single game session with replay infrastructure.
export class NethackGame {
    constructor(opts = {}) {
        this._seed = opts.seed || 0;
        this._datetime = opts.datetime || null;
        // Minutes west of UTC for a Phase II launch (calendar.js); undefined
        // keeps the Phase I recorder's zone.
        this._tzOffset = opts.tzOffset;
        // config.configfile_path (options.js configfile()).
        this._configfile_path = opts.configfile_path;
        this._nethackrc = opts.nethackrc || '';
        this._jsModules = opts.jsModules;
        // Cross-segment persistence handle. The judge sandbox passes a
        // shared Web-Storage-shaped object here so save / record /
        // bones survive across segments of a session; the browser
        // /play/<owner>/ page passes a localStorage-backed view so
        // those files also survive page reloads. If a port doesn't
        // need persistence (no save/restore implemented yet), it can
        // ignore this; the field just sits unused.
        this._storage = opts.storage || null;
        this._screens = [];
        this._cursors = [];
        this._rngSlices = [];
        // Animation frames captured during each step.  Outer index
        // matches _screens (one entry per input boundary); inner array
        // is the frames that fired between this boundary and the
        // previous one, in emit order.  Populated by animationFrame()
        // calls; committed at each input boundary.
        this._animFramesByStep = [];
        this._pendingAnimFrames = [];
        this._lastRngIdx = 0;
        this._nhgetchCount = 0;
        // Differential-oracle state dumps, parallel to _screens (one entry
        // per input boundary).  Populated ONLY when process.env.NHJSDUMP is
        // set (Node-side diagnosis); a complete no-op otherwise so the judge
        // run (no NHJSDUMP) has zero overhead and zero behaviour change.
        this._stateDumps = [];
        this._nhjsdump = (typeof process !== 'undefined'
                          && process.env && process.env.NHJSDUMP
                          && process.env.NHJSDUMP !== '0') ? true : false;
    }

    // Snapshot the full game state at an input boundary into a plain object
    // mirroring the C recorder's .state.jsonl record (seq/rng/moves/ux/uy/
    // dnum/dlevel/uhp/uhpmax/multi + the fmon chain in iteration order).  Called
    // ONLY when NHJSDUMP is set.  `rngCount` is the number of logged RNG
    // calls so far (== getRngLog().length), which equals the C recorder's
    // rng_call_count at the same boundary (both count one entry per
    // top-level rn2/rnd/d/rne/rnz/rnl call), so dumps align by rng#.
    _captureStateDump(rngCount) {
        const u = game.u || {};
        const mons = (game.level && game.level.monsters) || game.fmon || [];
        const out = [];
        for (let i = 0; i < mons.length; i++) {
            const m = mons[i];
            if (!m) continue;
            const d = m.data || {};
            // Normalize JS booleans / undefined to the 0/1 ints C emits.
            const b = (v) => (v ? 1 : 0);
            const n = (v) => (v == null ? 0 : (v | 0));
            // mstrategy/mstate are cast (unsigned) with %u by the C recorder
            // (nethack-c/patches/007-ground-truth-dumps.patch); both are
            // bitmasks whose high bit is genuinely set in real play (e.g.
            // STRAT_APPEARMSG/STRAT_WAITFORU = 0xA0000000). Forcing `v | 0`
            // reads them as signed, which flips the sign and produces a false
            // divergence against C's unsigned value for any state-diff
            // consumer (found live by a state-diff tool
            // during play).
            const u = (v) => (v == null ? 0 : (v >>> 0));
            out.push({
                i,
                m_id: n(m.m_id),
                pm: (d.pmidx == null ? -1 : (d.pmidx | 0)),
                name: d.name != null ? String(d.name) : '(null)',
                mx: n(m.mx),
                my: n(m.my),
                mhp: n(m.mhp),
                mhpmax: n(m.mhpmax),
                mflee: b(m.mflee),
                mfleetim: n(m.mfleetim),
                mfrozen: n(m.mfrozen),
                mtame: n(m.mtame),
                mpeaceful: b(m.mpeaceful),
                msleeping: b(m.msleeping),
                mcanmove: (m.mcanmove == null ? 1 : b(m.mcanmove)),
                // C recorder's NHOBJDUMP emits these too; without them a
                // position divergence can't be told apart from a movement-point
                // phase offset (mon.c mcalcmove) or a stale mux/muy belief
                // (monmove.c set_apparxy).
                movement: n(m.movement),
                mux: n(m.mux),
                muy: n(m.muy),
                mcansee: (m.mcansee == null ? 1 : b(m.mcansee)),
                mundetected: b(m.mundetected),
                // C recorder's NHOBJDUMP also emits these (m->mconf, m->mspeed,
                // m->mstrategy, raw m->mstate) — already on the wire, just not
                // read here before now.
                mconf: n(m.mconf),
                mspeed: n(m.mspeed),
                mstrategy: u(m.mstrategy),
                mstate: u(m.mstate),
                mcan: b(m.mcan),
                minvis: b(m.minvis),
                mtrapped: b(m.mtrapped),
                mblinded: n(m.mblinded),
                meating: n(m.meating),
                mleashed: b(m.mleashed),
                minventCount: m.minvent?.length ?? 0,
                dead: (n(m.mhp) < 1) ? 1 : 0,
            });
        }
        // The C recorder's NHOBJDUMP line also carries the floor-object list
        // (otyp/oclass/ox/oy/quan).  Monster movement goals depend on it
        // (monmove.c m_search_items redirects a monster toward loot it wants),
        // so a position divergence cannot be told apart from a floor-object
        // divergence without it.  Same NHJSDUMP gate as the monster list.
        const fobjs = [];
        for (const o of ((game.level && game.level.objects) || [])) {
            if (!o) continue;
            fobjs.push({
                otyp: (o.otyp | 0),
                oclass: (o.oclass | 0),
                ox: (o.ox | 0),
                oy: (o.oy | 0),
                quan: (o.quan == null ? 1 : (o.quan | 0)),
            });
        }
        // NHJSDUMP=map adds levl[][].typ in the C dump's NHMAPDUMP encoding
        // (ROWNO strings of COLNO hex byte pairs).  Terrain never reaches the
        // scored screen for an unlit square, but it sets mfndpos()'s cnt, which
        // IS the modulus of m_move's rn2(4*(cnt-j)).
        let map;
        if (typeof process !== 'undefined' && process.env && process.env.NHJSDUMP === 'map') {
            map = [];
            for (let y = 0; y < 21; y++) {
                let s = '';
                for (let x = 0; x < 80; x++)
                    s += ((game.level?.at(x, y)?.typ ?? 0) | 0).toString(16).padStart(2, '0');
                map.push(s);
            }
        }
        this._stateDumps.push({
            seq: this._stateDumps.length + 1,
            map,
            rng: rngCount | 0,
            moves: (game.moves == null ? 0 : (game.moves | 0)),
            ux: (u.ux == null ? 0 : (u.ux | 0)),
            uy: (u.uy == null ? 0 : (u.uy | 0)),
            // C recorder's NHOBJDUMP emits u.uz.dnum alongside dlevel; without
            // it a same-numbered level on a branch (Mines/Sokoban/quest/etc.)
            // can't be told apart from the main dungeon.  Same accessor
            // pattern as dlevel below.
            dnum: (u.uz && u.uz.dnum != null) ? (u.uz.dnum | 0) : -1,
            dlevel: (u.uz && u.uz.dlevel != null)
                    ? (u.uz.dlevel | 0)
                    : (game.dlevel == null ? -1 : (game.dlevel | 0)),
            uhp: (u.uhp == null ? 0 : (u.uhp | 0)),
            uhpmax: (u.uhpmax == null ? 0 : (u.uhpmax | 0)),
            multi: (game.multi == null ? 0 : (game.multi | 0)),
            uen: u.uen | 0,
            uenmax: u.uenmax | 0,
            ulevel: u.ulevel | 0,
            uexp: u.uexp ?? 0,
            money: (game.invent || []).reduce((sum, o) => sum + (o.oclass === 12 ? (o.quan ?? 0) : 0), 0),
            uhunger: u.uhunger | 0,
            uluck: u.uluck | 0,
            alignrecord: u.ualign?.record | 0,
            acurr: [...(u.acurr?.a || [])],
            amax: [...(u.amax?.a || [])],
            aexe: [...(u.aexe?.a || Array(6).fill(0))],
            utrap: u.utrap | 0,
            utraptype: u.utraptype | 0,
            ustuck: u.ustuck?.m_id ?? 0,
            usteed: u.usteed?.m_id ?? 0,
            umonnum: u.umonnum | 0,
            mons: out,
            nmon: out.length,
            objs: fobjs,
        });
    }

    // Universal animation-frame hook.  Call once per intermediate
    // animation state — typically inside whatever your port writes as
    // the equivalent of NetHack's nh_delay_output() (zap beams, thrown
    // objects, hurtle steps, explosion expansions).
    //
    // Same call, same code, in every runtime:
    //   * Browser /play/  — your writes to the Terminal already update
    //                        the visible DOM cells; we yield via
    //                        requestAnimationFrame so the browser
    //                        actually paints between frames.
    //   * Judge sandbox    — the Terminal is a pure data structure;
    //                        we yield a microtask, effectively
    //                        immediate.
    //   * Local score.sh   — same as judge sandbox.
    //
    // The yield mechanism is the only environment-sensitive bit, and
    // it is invisible to contestant code: every caller writes the same
    // `await game.animationFrame()`.
    //
    // Frames are scored as a SUPPLEMENTAL metric (see API.md).  Not
    // implementing animation frames doesn't penalise your official
    // RNG / screen score in any way.
    async animationFrame() {
        const disp = game?.nhDisplay;
        const term = disp?.terminal || disp;
        const undo = term?.grid ? overlay_topline(term) : null;
        this._pendingAnimFrames.push({
            screen: term ? serializeGrid(term) : '',
            cursor: disp ? [disp.cursorCol ?? 0, disp.cursorRow ?? 0, 1] : null,
        });
        undo?.();
        if (typeof requestAnimationFrame === 'function') {
            await new Promise((resolve) => requestAnimationFrame(resolve));
        } else {
            await null;
        }
    }

    async start() {
        const g = resetGame();
        /* C: a new process starts every file-scope static/global at its
           compiled-in value; the judge reuses these modules across segments. */
        reset_process_statics();

        // C ref: sys/unix/unixmain.c main():66 — early_init(argc, argv) is
        // the very first thing a real C process does, before rc parsing or
        // anything else.  early_init() has NO caller anywhere in this port
        // (only defined/exported), so its one real side effect —
        // runtime_info_init() populating the version/build-date banner
        // nomakedefs.version_id reads — never actually ran; a session's
        // first 'V'/#version press always showed the Hack-1.0 placeholder
        // default instead.  runtime_info_init() itself is one-shot
        // (done_runtime_opt_init_once) so calling this every segment is
        // harmless.
        early_init(0, null);

        // Fixed in-game datetime "YYYYMMDDHHMMSS" — drives the moon-phase /
        // Friday-the-13th game-start messages.  C ref: calendar.c getnow.
        g.datetime = this._datetime || null;
        g.tzOffset = this._tzOffset;
        g.configfile_path = this._configfile_path;
        // C ref: u_init.c u_init() `ubirthday = getnow()` — the game-start
        // clock, fixed for the life of the character.  Kept on `game` so it is
        // serialized into the save file: a restored game keeps the ORIGINAL
        // game's ubirthday (read.c hawaiian_design/motif, shk.c get_cost,
        // nameshk, antholemon all key on it), not the datetime of the segment
        // that restores it.
        g.ubirthday = recorder_ubirthday(g.datetime);

        // Cross-segment persistence handle (save.c/restore.c): the sandbox
        // shares one Web-Storage-shaped object across a session's segments, so
        // a save written by the 'S' command survives into the next segment's
        // restore.  Expose it on `game` so the deep-in-the-command-loop save
        // path can reach it.
        g.storage = this._storage || null;

        // C ref: sys/unix/unixmain.c main() — the core RNG is seeded before
        // the rc file is ever read, so a CHOOSE= line's choose_random_part()
        // draw (cfgfiles.c, the FIRST rn2() of the whole game) lands in the
        // right place in the stream.  This must run before parseNethackrc().
        initRng(this._seed);
        enableRngLog();

        // Parse nethackrc
        configureExtensions(this._jsModules);
        const opts = await parseNethackrc(this._nethackrc);
        g.plname = opts.name || '';
        // C ref: optlist.h NHOPTB(sparkle, ..., On, ...) — default On; options.c initoptions_init() flags.sortloot = 'l'.
        g.flags = { verbose: true, invlet_constant: true, dark_room: true, tips: true, sparkle: true, sortloot: 'l', versinfo: 1, ...opts.flags };
        // C ref: options.c:7390 initoptions_finish() -> update_rest_on_space():
        // <space> is bound from this rc; a restore's saved flags never rebind it.
        g._restOnSpaceBound = !!g.flags.rest_on_space;
        // C ref: options.c set_playmode() — when wizard (debug) mode is requested
        // (OPTIONS=playmode:debug) and authorize_wizard_mode() succeeds (the
        // contest sysconf carries WIZARDS=*, so it always does), the player name
        // is forced to "wizard", overriding any OPTIONS=name:.  This is invisible
        // on the status line (it shows the role title) but surfaces wherever
        // svp.plname is printed, e.g. the stethoscope self-probe "Status of
        // wizard ..." (insight.c:3485).
        if (g.flags.debug) g.plname = 'wizard';
        // C initializes cmdassist enabled; an explicit !cmdassist in the rc
        // is applied below through opts.iflags.
        // C ref: options.c initoptions_init() — iflags.wc2_petattr = ATR_INVERSE (wintype.h 7),
        // iflags.prevmsg_window = 's' (tty), flags.versinfo = 1: the 'O' handlers preselect these.
        g.iflags = { cmdassist: true, use_color: true, wc2_petattr: 7, prevmsg_window: 's', ...opts.iflags };
        if (opts.a11y) g.a11y = { ...g.a11y, ...opts.a11y };
        // C ref: cmd.c parsebindings()/reset_commands() — custom key bindings
        // from nethackrc BIND= lines (key char -> command name).  cmd.js rhack()
        // remaps a bound key to the command's default key before dispatch.
        g.keybind = opts.keybind || {};
        g.spkeys = opts.spkeys || {};
        // C ref: options.c add_menu_cmd_alias() — gm.mapped_menu_cmds/op.
        g.menu_cmd_alias = opts.menu_cmd_alias || [];
        // Preserve explicit unbindings unless a later BIND reassigned the key.
        for (const key of opts.keyunbind || []) {
            if (!Object.prototype.hasOwnProperty.call(g.keybind, key))
                g.keybind[key] = 'nothing';
        }
        // symset selects the drawing glyph table; DECgraphics uses VT100
        // line-drawing for walls/floor, otherwise the default ASCII symbols.
        g.symset = opts.symset || '';
        g.roguesymset = opts.roguesymset || '';
        // C ref: symbols.c parsesymbols()/update_ov_primary_symset() — a
        // SYMBOLS= rc line overrides one cmap glyph's display character,
        // independent of (and layered on top of) the base symset.
        g.symoverride = opts.symoverride || {};
        g.roguesymoverride = opts.roguesymoverride || {};
        // C ref: options.c ga.apelist — the AUTOPICKUP_EXCEPTION list, read by
        // pickup.c check_autopickup_exceptions().
        g.apelist = opts.apelist || [];
        const optsel = initialSelectionFromOptions(opts);
        g.initrole = optsel.role;
        g.initrace = optsel.race;
        g.initgend = optsel.gender;
        g.initalign = optsel.align;
        if (opts.preferred_pet) g.preferred_pet = opts.preferred_pet;
        if (opts.tutorial_set) g.tutorial_set_in_config = true;

        // Initialize hero struct
        g.u = { ux: 0, uy: 0, ux0: 0, uy0: 0 };
        // C ref: youprop.h See_invisible.  youprop.js See_invisible_hero() is
        // the one reader of every spelling the port keeps; u.see_invis serves it
        // to the canseemon()/mon_visible() copies that read only that field.
        Object.defineProperty(g.u, 'see_invis', {
            get: See_invisible_hero, configurable: true });
        // C ref: optlist.h NHOPTB(blind/deaf/nudist/pauper/reroll, ...,
        // &u.uroleplay.*, ...) — these are real u.uroleplay fields, not
        // flags.*; parseNethackrc() ran before `g.u` existed, so it staged
        // each rc value on opts.flags.<name> (the generic unlisted-boolean
        // default) for this copy.  Only reroll was copied here before, so an
        // rc's `OPTIONS=nudist` (etc.) parsed fine but never reached
        // u.uroleplay, leaving u_init.c ini_inv()'s nudist-skip untaken.
        g.u.uroleplay = {
            reroll: !!opts.flags?.reroll,
            blind: !!opts.flags?.blind,
            deaf: !!opts.flags?.deaf,
            nudist: !!opts.flags?.nudist,
            pauper: !!opts.flags?.pauper,
        };
        // C ref: u_init.c u_init_misc(): OPTIONS:blind sets HBlinded |= FROMOUTSIDE
        // (PermaBlind), which survives the Eyes of the Overworld clearing
        // u.uroleplay.blind.
        g.u.permablind = !!opts.flags?.blind;
        g.context = { move: 0 };
        // C ref: unixmain.c main() calls initoptions() (-> initoptions_finish()
        // -> fruitadd()) before dorecover()/newgame() -- before any object,
        // especially any slime mold, is ever created. Call the already-correct
        // fruitadd()/fruitadd_nonew() ports directly (not the orphaned
        // initoptions()/rcfile() wrapper, which would duplicate the
        // parseNethackrc() pipeline above) with the rc-supplied fruit name
        // (opts.flags.fruit, set by optfn_fruit) or C's real default ("slime
        // mold", options.c:7282-7283).
        g.svp = g.svp || {};
        g.svp.pl_fruit = opts.flags?.fruit || 'slime mold';
        fruitadd(g.svp.pl_fruit, null);
        g.program_state = {};
        // C ref: decl.h `long moves;` is a plain global — zero-initialized at
        // process start, and stays 0 until u_init_role() (u_init.c:645) sets
        // it to 1 *after* mklev() builds the first level (allmain.c newgame():
        // mklev() runs before u_init_inventory_attrs()).  Setting it to 1 this
        // early made it 1 throughout the dlvl-1 room fill too, one full phase
        // before C's real svm.moves ticks over; makemon.js align_shift()'s
        // moves-keyed Is_special() cache (itself a deliberate replica of a
        // C `static long oldmoves` local) then primed on dlvl 1 and never
        // re-fired for a same-turn level change (e.g. an immediate wizard ^V
        // level-teleport before the first real turn), so a special level
        // entered that way kept AM_NONE instead of its real alignment.
        // allmain.js's newgame()/newgame_real() already set moves=1 at the
        // correct (post-mklev) point; this one just needs to stop pre-empting
        // them.
        g.moves = 0;

        // Install display
        if (this._pendingDisplay) {
            g.nhDisplay = this._pendingDisplay;
            this._pendingDisplay = null;
        }

        // Install capture hook
        this._installCaptureHook();

        // C ref: cfgfiles.c config_error_done() — a rejected rc line is
        // raw_print()ed BEFORE init_nhwindows and then dismissed by a getret()
        // that eats input (each eaten key is a captured boundary).  It runs
        // here rather than at parse time because the boundaries only exist once
        // the display and the capture hook are installed.
        await config_error_report(opts);
        // C ref: allmain.c:719 creates WIN_MESSAGE before asking for a name.
        tty_init_message_history();

        // C ref: sys/unix/unixmain.c main() — restore_saved_game()/dorecover()
        // is attempted FIRST, using whatever plname is already known (from
        // OPTIONS=name: or an rc-forced wizard name); player_selection() (the
        // "Shall I pick ... for you?" prompt this port's _startupCharacterSelection
        // implements) only runs in the `!resuming` branch, i.e. when no save was
        // found or restore failed (unixmain.c:243-291). Running character
        // selection unconditionally BEFORE this check consumed the restoring
        // segment's replayed keystrokes as bogus role/race/gender/align answers
        // instead of leaving them for the restored game to read.
        const { have_saved_game, dorestore, get_saved_games } = await import('./restore.js');

        // C ref: unixmain.c main() — plnamesuffix() calls askname() when
        // OPTIONS supplied no name, BEFORE the restore attempt.  tty_askname()
        // opens with restore_menu() when the user has saved games, and the
        // name typed afterwards is what the restore below looks for.
        // plnamesuffix() first strips a "-role-race-gender-align" tail off the
        // name the rc supplied (pinning those facets); when askname() had to
        // supply the name, the do/while runs the token scan again on it.
        game.plnamelen = 0;
        plnamesuffix();
        if (!game.plname) {
            const saved = (opts.flags?.selectsaved !== false) ? get_saved_games() : null;
            if (saved && !(await this._restoreMenu(saved, optsel))) {
                const mesg = 'Until next time then...';
                bail(mesg);
                await game._preNhgetchHook?.();
                throw new NetHackGameOver();
            }
            /* plnamesuffix()'s do/while: askname() again while the typed name was
               nothing but "-role-race" suffix tokens (e.g. "-" or "-wiz").  Each
               further askname() puts a blank BASE line, then its prompt, under
               the previous one. */
            for (let ask = 0; ; ask++) {
                if (!game.plname) {
                    if (ask === 0) await this._promptForName();
                    else {
                        this._renameOverBase = true;
                        this._renameBase = null;
                        await this._promptForName(12 + 2 * ask);
                    }
                    (this._askLog = this._askLog || []).push({ row: 12 + 2 * ask, text: this._askedName, retry: this._asknameRetry });
                }
                /* askname() runs inside plnamesuffix()'s do/while, after the
                   genericusers test: a typed generic name is kept */
                plnamesuffix(true);
                if (game.plname) break;
            }
        }
        optsel.role = g.initrole;
        optsel.race = g.initrace;
        optsel.gender = g.initgend;
        optsel.align = g.initalign;

        if (have_saved_game()) {
            // tty_init_nhwindows() has drawn the BASE banner before raw restore output.
            if (g.early_raw_messages) this._renderStartupScreen();
            await dorestore();
            await rcfile_mention_decor(this._nethackrc);
            return;
        }

        // C prompts for a name before role/race selection when OPTIONS
        // does not supply one.  That selection can consume RNG before
        // o_init/newgame startup begins.
        await this._startupCharacterSelection(optsel);

        // C ref: win/tty/wintty.c tty_player_selection() —
        // `if (genl_player_setup(...)) return; bail((char *) 0);`.  Answering
        // 'q' (or <escape>) to any chargen prompt/menu ENDS the process; it
        // must not fall through into a randomly rolled game.
        if (!game._startup_selected_character) {
            bail(null);
            // The process is gone: tty_exit_nhwindows() left a blank screen,
            // which the recorder's final capture stores as an empty frame and
            // the judge drops, so no further input boundary is taken here.
            throw new NetHackGameOver();
        }

        // role_init() runs plnamesuffix() again, which asks for a name again
        // when the one typed was generic (after init_objects() in newgame()).
        game._askname = () => {
            if (this._okMenuRenameRow !== undefined)
                return this._promptForName(this._okMenuRenameRow);
            /* no confirmation menu ('a'): the pick prompt stays on row 0 and
               askname() writes the next BASE window line under it */
            if (this._pickPromptText)
                game.nhDisplay.putstr(0, 0, this._pickPromptText, NO_COLOR);
            this._renameOverBase = true;
            this._renameBase = null;
            return this._promptForName(1);
        };

        // Run game startup
        await (this._loadModules ?? loadExtensions)();
        await newgame(this._nethackrc);
    }

    _renderStartupScreen(name = game.plname || '', topLine = '') {
        const disp = game.nhDisplay;
        if (!disp?.clearScreen) return;
        // The startup banner ("NetHack, Copyright ...") is on screen until a
        // full-screen chargen menu (the role list, offx=0) clears it.
        this._bannerOnScreen = true;
        this._renameTextRow = null;
        disp.clearScreen();
        // yn_function() appends a space, and topl_putsym() starts a new row
        // before it writes into the last column (curx == CO - 1), so a
        // prompt of 79 or more columns spills onto row 1.
        const wrapAt = 79;
        const shown = topLine ? `${topLine} ` : '';
        this._toplineRows = shown.length > wrapAt ? 2 : 1;
        if (shown.length > wrapAt) {
            disp.putstr(0, 0, shown.slice(0, wrapAt), NO_COLOR);
            disp.putstr(0, 1, shown.slice(wrapAt).trimEnd(), NO_COLOR);
        } else if (topLine) disp.putstr(0, 0, topLine, NO_COLOR);
        // C ref: restore.c restore_menu() — after "Start a new character" the
        // BASE window is cleared and only COPYRIGHT_BANNER_A is put back, so
        // the prompt below lands at row 2 instead of row 12.
        const menuLayout = !!this._restoreMenuBanner;
        if (menuLayout) {
            if (!topLine) disp.putstr(0, 0, 'NetHack, Copyright 1985-2026', NO_COLOR);
        } else {
            disp.putstr(0, 4, 'NetHack, Copyright 1985-2026', NO_COLOR);
            disp.putstr(9, 5, 'By Stichting Mathematisch Centrum and M. Stephenson.', NO_COLOR);
            disp.putstr(9, 6, nomakedefs.copyright_banner_c.trimStart(), NO_COLOR);
            disp.putstr(9, 7, 'See license for details.', NO_COLOR);
        }
        const promptRow = menuLayout ? 2 : 12;
        // C ref: wintty.c tty_askname() tryct > 1 — the retry hint is written to
        // the BASE window one row above the prompt, so it stays on screen under
        // every later chargen menu (the confirmation overlay starts at col 31).
        // C ref: sys askname() (options.c set_playmode()/OPTIONS=name: etc.
        // can all pre-set plname, in which case genl_player_setup() never
        // calls askname() at all, and this row never gets drawn).  This
        // helper repaints the persistent startup backdrop for several other
        // callers too (_drawChargenBase, the y/n/a/q chargen-confirmation
        // loop), so gate the "Who are you?" line on whether askname() ACTUALLY
        // ran this game, not on whether a name happens to be set.
        if (this._asknamePrompted) {
            const log = this._askLog && this._askLog.length > 1 ? this._askLog : null;
            if (this._asknameRetry && !log)
                disp.putstr(0, promptRow - 1, 'Enter a name for your character...', NO_COLOR);
            /* the row keeps what was typed, "-role-race" suffix included,
               although plnamesuffix() has since shortened svp.plname */
            if (log) {
                /* askname() ran more than once: every prompt row stays on the BASE window */
                for (const a of log) {
                    if (a.retry) disp.putstr(0, a.row - 1, 'Enter a name for your character...', NO_COLOR);
                    disp.putstr(0, a.row, `Who are you? ${a.text || ''}`, NO_COLOR);
                }
                const last = log[log.length - 1];
                if (!topLine) disp.setCursor(Math.min(13 + (last.text || '').length, 79), last.row);
            } else {
                const typed = (name === game.plname && this._askedName) ? this._askedName : name;
                const prompt = `Who are you? ${typed || ''}`;
                disp.putstr(0, promptRow, prompt, NO_COLOR);
                if (!topLine) disp.setCursor(Math.min(prompt.length, 79), promptRow);
            }
        }
        // The topLine is a tty yn_function prompt ("...? [ynaq]"). C's
        // yn_function prints the prompt followed by a space and leaves
        // the cursor after that space, i.e. one column past the text.
        if (topLine) {
            if (shown.length > wrapAt) disp.setCursor(shown.length - wrapAt, 1);
            else disp.setCursor(Math.min(topLine.length + 1, 79), 0);
        }
    }

    // C ref: win/tty/wintty.c erase_menu_or_text() (called from
    // tty_destroy_nhwindow when a chargen menu is dismissed).  A full-screen
    // menu (offx == 0) does term_clear_screen(); a corner menu instead does
    // docorner(cw->offx, cw->maxrow + 1, 0), and docorner()'s
    // tty_curs(BASE_WINDOW, xmin, y) lands on column xmin-1 before cl_end() —
    // so the erased region starts ONE COLUMN LEFT of the menu's own offx and
    // covers rows 0..maxrow inclusive.  Nothing redraws the startup banner
    // underneath, so each successive corner menu eats one more banner column.
    _eraseChargenMenu(disp) {
        const prev = this._prevChargenMenu;
        this._prevChargenMenu = null;
        if (!prev) return;
        if (prev.offx === 0) {
            disp.clearScreen();
            this._bannerOnScreen = false;
            this._renameTextRow = null;
            return;
        }
        const x0 = prev.offx - 1;
        for (let r = 0; r <= prev.rows && r < 24; r++)
            for (let c = x0; c < 80; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
    }

    _renderSelectionOk(sel) {
        const disp = game.nhDisplay;
        if (!disp?.putstr) return;
        // The confirmation overlays whatever is left of the previous menu's
        // background (C erases the old menu, it never redraws the banner).
        this._eraseChargenMenu(disp);
        // C ref: role.c genl_player_setup() getconfirmation loop — the
        // confirmation menu reuses plsel_startmenu(), so the hero line is the
        // same "%.20s the %.20s ..." preview.  The rename entry (and the 'a'
        // in the title) exist only when iflags.renameallowed, which C sets in
        // tty_askname() alone: a name pinned by OPTIONS=name: gives "[ynq]".
        const renameallowed = !!game.iflags?.renameallowed;
        const lines = [
            { text: `Is this ok? [yn${renameallowed ? 'a' : ''}q]`, ...menuHeadStyle() },
            { text: '' },
            { text: this._plselectionPreview(sel) },
            { text: '' },
            { sel: 'y', text: 'Yes; start game', preselect: true, act: { k: 'yes' } },
            { sel: 'n', text: 'No; choose role again', act: { k: 'no' } },
            ...(renameallowed
                ? [{ sel: 'a', text: 'Not yet; choose another name', act: { k: 'rename' } }] : []),
            { sel: 'q', text: 'Quit', act: { k: 'quit' } },
            { text: '(end)', morestr: true },
        ];
        // Row where a subsequent rename getlin would draw (docorner leaves the
        // cursor one row past the menu's last line).
        this._okMenuRenameRow = lines.length + 1;
        this._renderCornerMenu(disp, lines);
    }

    // Render an NHW_MENU on the existing screen.  `lines` is an array of
    // { text, attr?, sel?, preselect?, morestr? }.  Computes the H2344_BROKEN
    // offx; a full-screen menu (offx=0) first clears the whole screen, while a
    // corner menu (offx>0) just overlays — clearing each menu row from offx to
    // EOL and drawing the leading space + text at offx+1.
    // C ref: win/tty/wintty.c tty_end_menu (cw->cols = max strlen(str)+2, with
    // morestr "(end) " counted as 6), tty_display_nhwindow NHW_MENU and
    // process_menu_window (H2344_BROKEN corner-menu overlay).
    _renderCornerMenu(disp, lines) {
        const cols = 80, rows = 24;
        let maxcol = 0;
        for (const l of lines) {
            const w = l.morestr ? l.text.length + 1
                : (l.sel ? 4 + l.text.length : l.text.length) + 2;
            if (w > maxcol) maxcol = Math.min(w, cols);
        }
        let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
        if (offx < 0) offx = 0;
        if (lines.length >= rows || (game.flags?.menu_overlay ?? game.iflags?.menu_overlay) === false) offx = 0;
        // Full-screen menus (offx=0) clear everything; corner menus overlay
        // but still clear WIN_MESSAGE.  C ref: wintty.c tty_display_nhwindow
        // NHW_MENU — `else { tty_clear_nhwindow(WIN_MESSAGE); }`.
        if (offx === 0) {
            disp.clearScreen();
            this._bannerOnScreen = false;
            // A full-screen role menu also wipes any leftover rename getlin line.
            this._renameTextRow = null;
        } else {
            /* tty_clear_nhwindow(WIN_MESSAGE): home(), cl_end(), then
               docorner(1, cury + 1, 0) for a prompt that spilled to row 1 */
            for (let r = 0; r < (this._toplineRows || 1); r++)
                for (let c = 0; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
            this._toplineRows = 1;
        }
        for (let r = 0; r < lines.length; r++) {
            const l = lines[r];
            for (let c = offx; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
            // C ref: wintty.c:2734 leaves room for the menu's leading/trailing spaces.
            const text = (l.sel ? `${l.sel} ${l.preselect ? '*' : '-'} ${l.text}` : l.text).slice(0, cols - 2);
            if (text) paintMenuLine(disp, offx + 1, r, { ...l, text }, !l.morestr);
        }
        disp.setCursor(offx + 7, lines.length - 1);
        this._prevChargenMenu = { offx, rows: lines.length };
        // C ref: wintty.c process_menu_window — the accepted response set is
        // exactly the page's selector letters plus the group accelerators;
        // anything else rings the bell and the menu stays up unchanged.
        const sels = new Map();
        for (const l of lines) {
            if (!l.act) continue;
            sels.set(l.sel, l.act);
            if (l.gsel && l.gsel !== l.sel && !sels.has(l.gsel)) sels.set(l.gsel, l.act);
        }
        this._curMenuSel = sels;
        this._curMenuLines = lines;
        this._curMenuCursor = [offx + 7, lines.length - 1];
        this._mcount = 0; this._mcounting = false;
    }

    // C ref: wintty.c process_menu_window() — keys outside resp[] (selectors, " 0123456789\033\n\r",
    // the menu commands) are swallowed by xwaitforspace() with the pending count intact; digits build
    // a count; ESC while counting only stops the count.  Any other valid key ends the count.
    // Returns true when the key was consumed here.
    _menuPreKey(ch) {
        const valid = this._curMenuSel?.has(ch) || ' \r\n\x1b:<>^|,.\\-~@0123456789'.includes(ch);
        if (!valid) return true;
        if (ch >= '0' && ch <= '9') {
            this._mcount = (this._mcount | 0) * 10 + (ch.charCodeAt(0) - 48);
            this._mcounting = this._mcount !== 0;
            if (!this._mcounting) this._mcount = 0;
            return true;
        }
        if (ch === '\x1b' && this._mcounting) { this._mcounting = false; this._mcount = 0; return true; }
        this._mcounting = false; this._mcount = 0;
        return false;
    }

    // C ref: wintty.c process_menu_window() MENU_UNSELECT_ALL ('-') / MENU_UNSELECT_PAGE ('\\'):
    // every selected entry on the page is deselected and its '*' indicator redrawn as '-'.  The
    // result then counts no selection, which role.c maps to the preselected Yes / Random anyway.
    _menuUnselectAll() {
        const disp = game.nhDisplay;
        const offx = this._prevChargenMenu?.offx ?? 0;
        this._curMenuLines.forEach((l, r) => {
            if (l.sel && l.preselect && !l.deselected) {
                l.deselected = true;
                const style = menuColorStyle({ ...l, text: `${l.sel} - ${l.text}` });
                disp.setCell(offx + 3, r, '-', style?.color ?? NO_COLOR, style?.attr ?? 0);
            }
        });
        if (this._curMenuCursor) disp.setCursor(...this._curMenuCursor);
    }

    // C ref: wintty.c process_menu_window() MENU_SEARCH on a PICK_ONE menu — getlin "Search for:",
    // the first item whose "<sel> - <text>" matches "*pat*" is picked; no match (or <escape>/empty)
    // leaves the menu up.  The topline ends up cleared either way.
    async _menuSearch() {
        const { hooked_tty_getlin, pmatchi } = await import('./extcmd-handlers.js');
        const reply = await hooked_tty_getlin('Search for:', null);
        const disp = game.nhDisplay;
        for (let c = 0; c < 80; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0);
        if (this._curMenuCursor) disp.setCursor(...this._curMenuCursor);
        if (!reply || reply[0] === '\x1b') return null;
        const hit = this._curMenuLines.find((l) => l.act && pmatchi(`*${reply}*`, `${l.sel} - ${l.text}`));
        return hit ? hit.act : null;
    }

    // C ref: role.c plsel_startmenu() qbuf — the unselectable "role info so
    // far" preview line.  With name unset or any facet unchosen it reads
    // "<role> <race.noun> <gender.adj> <align.adj>" (placeholders for unset
    // facets); otherwise "<name> the <align> <gender> <race.adj> <role>".
    _plselectionPreview(sel) {
        // C ref: role.c plsel_startmenu() — every field goes through "%.20s".
        const t20 = (s) => String(s).slice(0, 20);
        const rolename = sel.role >= 0 ? roleName(sel.role, sel.gender === 1) : '<role>';
        if (!game.plname || sel.role < 0 || sel.race < 0 || sel.gender < 0 || sel.align < 0) {
            return [
                rolename,
                sel.race >= 0 ? races[sel.race].noun : '<race>',
                sel.gender >= 0 ? genders[sel.gender].adj : '<gender>',
                sel.align >= 0 ? aligns[sel.align].adj : '<alignment>',
            ].map(t20).join(' ');
        }
        return [
            t20(game.plname), 'the', t20(aligns[sel.align].adj),
            t20(genders[sel.gender].adj), t20(races[sel.race].adj), t20(rolename),
        ].join(' ');
    }

    // C ref: role.c setup_rolemenu() — "an Archeologist", "a Barbarian", &c.
    // Female-distinct names append "/female" while gender is unchosen, or use
    // the female name once a female gender is selected.
    _roleMenuLabel(i, gend) {
        let nm = roles[i].name.m;
        if (roles[i].name.f) {
            if (gend === 1) nm = roles[i].name.f;
            else if (gend < 0) nm = nm + '/' + roles[i].name.f;
        }
        return an(nm);
    }

    // Build the full chargen menu line list (matching C's add_menu/add_menu_str
    // order) for the facet named by `kind`, then render it right-aligned exactly
    // like win/tty/wintty.c's corner menu (offx = max(10, cols-maxcol-1), each
    // row cleared from offx to EOL, text at offx+1).  C ref: role.c
    // genl_player_setup() makepicks loop + tty_display_nhwindow NHW_MENU.
    _renderRolePrompt(sel, prompt) {
        const disp = game.nhDisplay;
        if (!disp?.putstr) return;
        const cols = 80;
        const rows = 24;

        // Determine which facet we're choosing.
        const kind = prompt.startsWith('Pick a role') ? 'role'
            : prompt.startsWith('Pick a race') ? 'race'
            : prompt.startsWith('Pick a gender') ? 'gender' : 'align';

        // Build the body menu items (selectable, with "x - " prefix) and any
        // unselectable "forces" / preview / blank lines, in C's add order.
        // Each entry: { text, attr?, sel? }.  sel present => selectable item.
        const items = [];
        if (kind === 'role') {
            // C ref: role.c setup_rolemenu() — `lastch` tracks the selector of
            // the previously EMITTED (i.e. non-filtered) role, so when a role is
            // filtered out the next one with the same initial takes the
            // lowercase letter ("r - a Ranger" once Rogue is unavailable).
            let lastch = '\0';
            for (let i = 0; roles[i]; i++) {
                if (!(ok_role(i, sel.race, sel.gender, sel.align)
                      && ok_race(i, sel.race, sel.gender, sel.align)
                      && ok_gend(i, sel.race, sel.gender, sel.align)
                      && ok_align(i, sel.race, sel.gender, sel.align)))
                    continue;
                let thisch = roles[i].name.m[0].toLowerCase();
                if (thisch === lastch) thisch = thisch.toUpperCase();
                items.push({ sel: thisch, text: this._roleMenuLabel(i, sel.gender),
                    act: { k: 'pick', facet: 'role', idx: i } });
                lastch = thisch;
            }
        } else if (kind === 'race') {
            for (let i = 0; races[i]; i++) {
                if (!(ok_race(sel.role, i, sel.gender, sel.align)
                      && ok_role(sel.role, i, sel.gender, sel.align)
                      && ok_align(sel.role, i, sel.gender, sel.align)))
                    continue;
                items.push({ sel: races[i].noun[0], gsel: races[i].noun[0].toUpperCase(),
                    text: races[i].noun, act: { k: 'pick', facet: 'race', idx: i } });
            }
        } else if (kind === 'gender') {
            for (let i = 0; i < genders.length; i++) {
                if (!(ok_gend(sel.role, sel.race, i, sel.align)
                      && ok_role(sel.role, sel.race, i, sel.align)
                      && ok_race(sel.role, sel.race, i, sel.align)))
                    continue;
                items.push({ sel: genders[i].adj[0], gsel: genders[i].adj[0].toUpperCase(),
                    text: genders[i].adj, act: { k: 'pick', facet: 'gender', idx: i } });
            }
        } else {
            for (let i = 0; i < aligns.length; i++) {
                if (!(ok_align(sel.role, sel.race, sel.gender, i)
                      && ok_role(sel.role, sel.race, sel.gender, i)
                      && ok_race(sel.role, sel.race, sel.gender, i)))
                    continue;
                items.push({ sel: aligns[i].adj[0], gsel: aligns[i].adj[0].toUpperCase(),
                    text: aligns[i].adj, act: { k: 'pick', facet: 'align', idx: i } });
            }
        }
        // Random (preselected — '*' selector).
        items.push({ sel: '*', text: 'Random', preselect: true, act: { k: 'random' } });

        // role_menu_extra "constrainer" lines: a single forced facet shows an
        // unselectable "X forces Y" line instead of a "Pick Y first" entry.
        const extras = this._roleMenuExtrasWithForces(sel, kind);

        // Assemble the displayed lines.  end_menu() prepends title + blank;
        // plsel_startmenu() adds the preview line then (maybe) a blank; the
        // role aspect can drop separators to fit (maybe_skip_seps).
        const excess = this._maybeSkipSeps(kind, sel, rows);
        const lines = [];
        lines.push({ text: prompt, ...menuHeadStyle() }); // title
        lines.push({ text: '' });                         // sep after title
        lines.push({ text: this._plselectionPreview(sel) }); // preview
        if (!(kind === 'role' && excess === 2))
            lines.push({ text: '' });                     // sep after preview
        for (const it of items.slice(0, -1)) lines.push(it); // body items
        lines.push(items[items.length - 1]);                  // Random
        if (!(kind === 'role' && excess >= 1 && excess <= 2))
            lines.push({ text: '' });                     // sep before extras
        for (const e of extras) lines.push(e);
        lines.push({ text: '(end)', morestr: true });

        // C ref: win/tty/wintty.c tty_destroy_nhwindow -> erase_menu_or_text()
        // for the previous chargen menu, then tty_display_nhwindow(NHW_MENU):
        // a corner menu (offx > 0) overlays whatever survives on the BASE
        // window (the startup banner); only a full-screen menu wipes it.
        void cols; void rows;
        this._eraseChargenMenu(disp);
        this._renderCornerMenu(disp, lines);
    }

    // C ref: role.c setup_rolemenu() with filtering==FALSE — every role is
    // emitted, so the selector letters follow the unfiltered sequence.
    _roleSelectorChar(i) {
        let lastch = '\0', thisch = '\0';
        for (let j = 0; j <= i; j++) {
            thisch = roles[j].name.m[0].toLowerCase();
            if (thisch === lastch) thisch = thisch.toUpperCase();
            lastch = thisch;
        }
        return thisch;
    }

    // C ref: role.c maybe_skip_seps() — returns excess line count for RS_ROLE
    // so the role menu can drop one or two blank separators to fit `rows`.
    _maybeSkipSeps(kind, sel, rows) {
        if (kind !== 'role') return 0;
        let n = 4; // title+sep, preview+sep
        for (let i = 0; roles[i]; i++)
            if (ok_role(i, sel.race, sel.gender, sel.align)
                && ok_race(i, sel.race, sel.gender, sel.align)
                && ok_gend(i, sel.race, sel.gender, sel.align)
                && ok_align(i, sel.race, sel.gender, sel.align))
                n++;
        n += 2; // random + sep
        n += 5; // race/gender/align first, reset filter, quit
        n += 1; // footer
        return (rows > 0 && n > rows) ? n - rows : 0;
    }

    // C ref: role.c role_menu_extra() — emits either a selectable "Pick X
    // first" entry or, when a facet is forced to a single value by the chosen
    // role/race, an unselectable "<constrainer> forces <value>" line (padded
    // with four leading spaces).  Mirrors the per-facet constrainer logic.
    _roleMenuExtrasWithForces(sel, kind) {
        const out = [];
        const MH_HUMAN = 0x0008;
        const role = sel.role >= 0 ? roles[sel.role] : null;
        // role facet-switch only appears on non-role menus (added first by C).
        const fmask = game.rfilter?.mask | 0;
        if (kind !== 'role') {
            // C ref: role_menu_extra(RS_ROLE): the filter leaves only the chosen role.
            let onlyRole = true;
            for (let i = 0; roles[i]; i++)
                if (i !== sel.role && !game.rfilter?.roles?.[i]) { onlyRole = false; break; }
            if (onlyRole) out.push({ text: '    filter forces role' });
            else out.push({ sel: '?', text: `Pick${sel.role >= 0 ? ' another' : ''} role first`,
                act: { k: 'switch', facet: 'role' } });
        }
        // race
        if (kind !== 'race') {
            let forced = null;
            if (role && (role.allow & ROLE_RACEMASK) === MH_HUMAN)
                forced = { by: 'role', val: 'human' };
            else if (role && sel.race >= 0
                     && ((role.allow & ROLE_RACEMASK) & ~fmask) === races[sel.race].selfmask)
                forced = { by: 'filter', val: 'race' };
            if (forced) out.push({ text: `    ${forced.by} forces ${forced.val}` });
            else out.push({ sel: '/', text: `Pick${sel.race >= 0 ? ' another' : ''} race first`,
                act: { k: 'switch', facet: 'race' } });
        }
        // gender
        if (kind !== 'gender') {
            let forced = null;
            if (role) {
                const m = role.allow & ROLE_GENDMASK;
                if (m === ROLE_MALE) forced = { by: 'role', val: 'male' };
                else if (m === ROLE_FEMALE) forced = { by: 'role', val: 'female' };
                else if (sel.gender >= 0 && (m & ~fmask) === genders[sel.gender].allow)
                    forced = { by: 'filter', val: 'gender' };
            }
            if (forced) out.push({ text: `    ${forced.by} forces ${forced.val}` });
            else out.push({ sel: '"', text: `Pick${sel.gender >= 0 ? ' another' : ''} gender first`,
                act: { k: 'switch', facet: 'gender' } });
        }
        // alignment — forced by role first, else by race.
        if (kind !== 'align') {
            let forced = null;
            if (role) {
                const m = role.allow & ROLE_ALIGNMASK;
                if (m === ROLE_LAWFUL) forced = { by: 'role', val: 'lawful' };
                else if (m === ROLE_NEUTRAL) forced = { by: 'role', val: 'neutral' };
                else if (m === ROLE_CHAOTIC) forced = { by: 'role', val: 'chaotic' };
            }
            if (!forced && sel.race >= 0) {
                const m = races[sel.race].allow & ROLE_ALIGNMASK;
                if (m === ROLE_LAWFUL) forced = { by: 'race', val: 'lawful' };
                else if (m === ROLE_NEUTRAL) forced = { by: 'race', val: 'neutral' };
                else if (m === ROLE_CHAOTIC) forced = { by: 'race', val: 'chaotic' };
            }
            if (!forced && sel.align >= 0
                && (ROLE_ALIGNMASK & ~fmask) === aligns[sel.align].allow)
                forced = { by: 'filter', val: 'alignment' };
            if (forced) out.push({ text: `    ${forced.by} forces ${forced.val}` });
            else out.push({ sel: '[', text: `Pick${sel.align >= 0 ? ' another' : ''} alignment first`,
                act: { k: 'switch', facet: 'align' } });
        }
        out.push({ sel: '~', text: (gotrolefilter() ? 'Reset' : 'Set') + ' role/race/&c filtering',
            act: { k: 'filter' } });
        out.push({ sel: 'q', text: 'Quit', act: { k: 'quit' } });
        return out;
    }

    async _readPromptKey() {
        return keyChar(await nhgetch());
    }

    // Render the "Who are you?" getlin re-prompt used by the "choose another
    // name" ('a') path: after the confirmation menu is dismissed C's getlin
    // draws on a blank screen at the row just past the menu (docorner leaves the
    // cursor at cw->maxrow+1).  C ref: win/tty/wintty.c tty_getlin via askname.
    _renderRenameScreen(name, row) {
        const disp = game.nhDisplay;
        if (!disp?.clearScreen) return;
        // C ref: tty_destroy_nhwindow() -> erase_menu_or_text() for the "Is this ok?" menu: a corner menu
        // (offx > 0, the y/a pick) wipes only its own columns, so the startup banner and the first
        // "Who are you?" line stay under the new prompt; a full-screen menu wipes everything (below).
        if (this._prevChargenMenu && this._prevChargenMenu.offx > 0) {
            this._eraseChargenMenu(disp);
            this._renameOverBase = true;
        }
        if (this._renameOverBase) {
            // C ref: tty_askname() writes "Who are you? " and echoes each typed character (backspace is
            // "\b \b") with NO cl_end, so whatever the BASE window already had on that row (the previous
            // name of an earlier rename) survives past the cells typed so far.
            if (!this._renameBase) { this._renameBase = disp.grid[row].map((cell) => ({ ...cell })); this._renameMax = 0; }
            this._renameMax = Math.max(this._renameMax, (name || '').length);
            this._renameBase.forEach((cell, c) => Object.assign(disp.grid[row][c], cell));
            if (this._asknameRetry && row > 0)
                disp.putstr(0, row - 1, 'Enter a name for your character...', NO_COLOR);
            disp.putstr(0, row, 'Who are you? ', NO_COLOR);
            for (let i = 0; i < this._renameMax; i++)
                disp.putstr(13 + i, row, i < name.length ? name[i] : ' ', NO_COLOR);
            disp.setCursor(Math.min(13 + (name || '').length, 79), row);
            return;
        }
        this._bannerOnScreen = false;
        disp.clearScreen();
        if (this._asknameRetry && row > 0)
            disp.putstr(0, row - 1, 'Enter a name for your character...', NO_COLOR);
        const prompt = `Who are you? ${name || ''}`;
        disp.putstr(0, row, prompt, NO_COLOR);
        disp.setCursor(Math.min(prompt.length, 79), row);
    }

    // C ref: win/tty/wintty.c tty_askname() — NOT getlin(): it echoes each key
    // itself, and on UNIX forces every character other than [A-Za-z-@] (plus
    // digits once ct > 0) to '_', so a stray space or ESC-sequence byte lands
    // on screen as an underscore.  ESC discards the whole response and retries
    // with the hint line one row up; ten empty tries give up.
    async _promptForName(renameRow = -1) {
        let name = '', tryct = 0;
        this._asknamePrompted = true;
        this._asknameRetry = false;
        const render = (n) => renameRow >= 0
            ? this._renderRenameScreen(n, renameRow)
            : this._renderStartupScreen(n);
        do {
            if (++tryct > 1) {
                if (tryct > 10) {
                    bail('Giving up after 10 tries.\n');
                    await game._preNhgetchHook?.();
                    throw new NetHackGameOver();
                }
                this._asknameRetry = true;
            }
            name = '';
            render(name);
            for (;;) {
                const code = await nhgetch();
                if (code === 63 && !name && !game._startup_selected_character && game.extensions?.choices.length) {
                    await this._extensionSelector();
                    continue;
                }
                if (code === 10 || code === 13) break;
                if (code === 27) { name = ''; break; } /* continue outer loop */
                if (code === 8 || code === 127) {
                    if (name.length) name = name.slice(0, -1);
                    render(name);
                    continue;
                }
                let c = String.fromCharCode(code);
                if (c !== '-' && c !== '@'
                    && !(c >= 'a' && c <= 'z') && !(c >= 'A' && c <= 'Z')
                    /* a leading digit is rejected, later ones are kept */
                    && !(c >= '0' && c <= '9' && name.length > 0))
                    c = '_';
                if (name.length < PL_NSIZ - 1) name += c;
                render(name);
            }
        } while (!name.length);
        game.plname = name;
        this._askedName = name;
        this._renameOverBase = false;
        this._renameBase = null;
        // Remember a rename line so a following confirmation menu overlays it.
        this._renameTextRow = renameRow >= 0 ? renameRow : null;
        // C: "since we let user pick an arbitrary name now, he/she can pick
        // another one during role selection" — this is what puts the 'a' entry
        // in the "Is this ok?" menu.
        game.iflags = game.iflags || {};
        game.iflags.renameallowed = true;
    }

    // C ref: restore.c restore_menu(BASE_WINDOW), called first thing by
    // wintty.c tty_askname() (and so by unixmain.c main() -> plnamesuffix())
    // when the user has saved games.  A PICK_ONE tty menu: the copyright banner
    // redone as plain menu text, "Select one of your saved games", one entry
    // per save ("name-role-race-gend-algn", prefixed by its playmode when any
    // save is not a normal game), "Start a new character" and the preselected
    // "Never mind (quit)".  Returns false for quit; otherwise true with
    // game.plname set (a game was chosen, the suffix already stripped by
    // plnamesuffix()) or left empty (new character: askname goes on to ask).
    async _restoreMenu(saved) {
        const disp = game.nhDisplay;
        const lines = [
            { text: 'NetHack, Copyright 1985-2026' },
            { text: '         By Stichting Mathematisch Centrum and M. Stephenson.' },
            { text: nomakedefs.copyright_banner_c },
            { text: '         See license for details.' },
            { text: '' },
            { text: 'Select one of your saved games' },
        ];
        let menuCh = 'a'; /* tty_end_menu() hands out selectors in item order */
        const autoSel = () => {
            const c = menuCh;
            menuCh = (menuCh === 'z') ? 'A' : String.fromCharCode(menuCh.charCodeAt(0) + 1);
            return c;
        };
        const allNormal = saved.every((s) => s.mode === '-');
        saved.forEach((s, i) => {
            lines.push({ sel: autoSel(), act: { k: 'game', idx: i },
                         text: allNormal ? s.text : `${s.mode} ${s.text}` });
        });
        const k = saved.length;
        let clet = (k <= 'n'.charCodeAt(0) - 97) ? 'n'
            : (k <= 26 + 'N'.charCodeAt(0) - 65) ? 'N' : '';
        const newSel = clet || autoSel();
        lines.push({ sel: newSel, act: { k: 'new' },
                     text: 'Start a new character' });
        clet = (k + 1 <= 'q'.charCodeAt(0) - 97 && clet === 'n') ? 'q'
            : (k + 1 <= 26 + 'Q'.charCodeAt(0) - 65 && clet === 'N') ? 'Q' : '';
        const quitSel = clet || autoSel();
        lines.push({ sel: quitSel, act: { k: 'quit' }, preselect: true,
                     text: 'Never mind (quit)' });
        // C ref: restore.c:1726-1733 gives both entries the group accelerators
        // 'N' and 'Q'; wintty.c:1355-1381 makes each one that differs from its
        // selector a PICK_ONE group key, which finishes the menu (wintty.c:1746-
        // 1753): 'N' picks the new game, 'Q' toggles the preselected "Never
        // mind" off, an empty selection restore_menu() also takes as quit.
        const gacc = new Map();
        if (newSel !== 'N') gacc.set('N', { k: 'new' });
        if (quitSel !== 'Q') gacc.set('Q', { k: 'quit' });
        lines.push({ text: '(end)', morestr: true });

        // clear_nhwindow(bannerwin): the copyright notice is redone in the menu
        disp.clearScreen();
        this._bannerOnScreen = false;
        this._renderCornerMenu(disp, lines);
        this._prevChargenMenu = null;

        // C ref: wintty.c process_menu_window — only the drawn selectors act;
        // <space>/<return> accept the preselected "Never mind", <escape>
        // cancels (also a quit), any other key rings the bell.
        let act;
        for (;;) {
            const ch = await this._readPromptKey();
            act = gacc.get(ch);
            if (act) break;
            if (this._menuPreKey(ch)) continue;
            act = this._curMenuSel.get(ch);
            if (act) break;
            if (ch === ' ' || ch === '\r' || ch === '\n' || ch === '\x1b') {
                act = { k: 'quit' };
                break;
            }
        }
        // destroy_nhwindow(tmpwin); clear_nhwindow(bannerwin)
        disp.clearScreen();
        if (act.k === 'quit') return false;
        if (act.k === 'game') {
            game.plname = saved[act.idx].text;
            plnamesuffix(); /* strips "-role-race-gend-algn" */
            return true;
        }
        /* "Start a new character": COPYRIGHT_BANNER_A precedes "Who are you?" */
        this._restoreMenuBanner = true;
        disp.putstr(0, 0, 'NetHack, Copyright 1985-2026', NO_COLOR);
        return true;
    }

    _nextManualPrompt(sel) {
        if (sel.role < 0) return 'role';
        if (sel.race < 0 || !validrace(sel.role, sel.race)) return 'race';
        if (sel.gender < 0 || !validgend(sel.role, sel.race, sel.gender)) return 'gender';
        if (sel.align < 0 || !validalign(sel.role, sel.race, sel.align)) return 'align';
        return 'ok';
    }

    _renderManualPrompt(sel, forcePrompt) {
        const prompt = forcePrompt || this._nextManualPrompt(sel);
        if (prompt === 'ok') {
            this._renderSelectionOk(sel);
        } else if (prompt === 'role') {
            this._renderRolePrompt(sel, 'Pick a role or profession');
        } else if (prompt === 'race') {
            this._renderRolePrompt(sel, 'Pick a race or species');
        } else if (prompt === 'gender') {
            this._renderRolePrompt(sel, 'Pick a gender or sex');
        } else {
            this._renderRolePrompt(sel, 'Pick an alignment or creed');
        }
    }

    // C ref: role.c tty_player_selection() makepicks loop (pick4u=='n').
    // Resolve every facet that has only a single valid option WITHOUT showing
    // a menu and WITHOUT consuming a keystroke, advancing facet-by-facet in the
    // C order role->race->gender->alignment. Before a facet whose option count
    // is > 1 (the point where C opens a menu via plsel_startmenu), run the real
    // rigid_role_checks() once — this is the only place chargen consumes RNG
    // (pick_*(PICK_RIGID) emits rn2(1) for any other still-forced facet, e.g.
    // a Rogue's forced chaotic alignment). Returns the prompt the player must
    // answer next ('role'/'race'/'gender'/'align'/'ok'), or null if everything
    // resolved to a single choice.
    _advanceForcedFacets(sel) {
        for (;;) {
            if (sel.role < 0)
                return 'role'; // role always offered via a menu
            if (sel.race < 0 || !validrace(sel.role, sel.race)) {
                const { n, k } = count_ok_race(sel.role, sel.gender, sel.align);
                if (n > 1) { rigid_role_checks(sel); if (sel.race < 0 || !validrace(sel.role, sel.race)) return 'race'; else continue; }
                sel.race = k; continue;
            }
            if (sel.gender < 0 || !validgend(sel.role, sel.race, sel.gender)) {
                const { n, k } = count_ok_gend(sel.role, sel.race, sel.align);
                if (n > 1) { rigid_role_checks(sel); if (sel.gender < 0 || !validgend(sel.role, sel.race, sel.gender)) return 'gender'; else continue; }
                sel.gender = k; continue;
            }
            if (sel.align < 0 || !validalign(sel.role, sel.race, sel.align)) {
                const { n, k } = count_ok_align(sel.role, sel.race, sel.gender);
                if (n > 1) { rigid_role_checks(sel); if (sel.align < 0 || !validalign(sel.role, sel.race, sel.align)) return 'align'; else continue; }
                sel.align = k; continue;
            }
            return 'ok';
        }
    }

    // C ref: role.c genl_player_setup() makepicks loop with `nextpick`.  Each
    // facet menu lets the player choose that facet's value, pick Random ('*' /
    // space / return — the preselected entry), switch to another facet
    // ('?'/'/'/'"'/'[' => "Pick X first"), toggle filtering ('~'), or quit.
    // Facet-switching resets that facet (and clears any already-forced facets
    // C re-derives) so the chosen menu reappears.  When all four facets resolve,
    // the "Is this ok?" confirmation is shown.
    async _manualCharacterSelection(sel, getconfirmation = true) {
        let prompt = this._advanceForcedFacets(sel);
        if (prompt === 'ok' && !getconfirmation) return true;
        this._renderManualPrompt(sel);
        for (;;) {
            const ch = await this._readPromptKey();
            if (this._menuPreKey(ch)) continue;
            // C ref: wintty.c process_menu_window — a PICK_ONE menu only reacts
            // to the selector letters it actually drew (case matters: the role
            // menu's 'R' for Ranger is a different entry from 'r' for Rogue),
            // to the group accelerators, and to <escape>/<space>/<return>.
            // Everything else rings the bell and the menu stays on screen
            // unchanged — so no re-render either.
            let act = this._curMenuSel?.get(ch);
            if (!act && (ch === '-' || ch === '\\')) { this._menuUnselectAll(); continue; }
            if (!act && ch === ':') {
                const hit = await this._menuSearch();
                if (!hit) continue;
                act = hit;
            }
            if (!act) {
                if (ch === '\x1b') act = { k: 'esc' };
                else if (ch === ' ' || ch === '\r' || ch === '\n')
                    act = { k: 'preselected' };
                else continue; /* tty_nhbell() */
            }

            if (prompt === 'ok') {
                // The preselected entry is "Yes", and <escape> means quit.
                if (act.k === 'yes' || act.k === 'preselected') return true;
                if (act.k === 'no') {
                    sel.role = sel.race = sel.gender = sel.align = ROLE_NONE;
                } else if (act.k === 'rename') {
                    await this._promptForName(this._okMenuRenameRow);
                } else {
                    return false; /* 'q' or <escape> */
                }
                prompt = this._advanceForcedFacets(sel);
                this._renderManualPrompt(sel);
                continue;
            }

            // Quit / escape from any facet menu aborts selection.
            if (act.k === 'quit' || act.k === 'esc') return false;

            // Filtering menu (multi-select unacceptable roles/races/&c).
            if (act.k === 'filter') {
                // C ref: role.c genl_player_setup() RS_filter arms + reset_role_filtering(): the menu
                // returns n < 0 on <escape> (nothing changes), else (n >= 0, even with nothing ticked)
                // the filter is replaced and role/race/gender/alignment are all cleared.  The role
                // menu always restarts at the role pick; a race/gender/alignment menu restarts at the
                // role only when the new filter is non-empty (n > 0), otherwise it is shown again.
                const stage = prompt;
                const n = await this._filterMenu(sel);
                if (n >= 0) sel.role = sel.race = sel.gender = sel.align = ROLE_NONE;
                if (stage === 'role' || n > 0) {
                    prompt = this._advanceForcedFacets(sel);
                    this._renderManualPrompt(sel);
                } else {
                    if (stage === 'race') sel.race = ROLE_NONE;
                    else if (stage === 'gender') sel.gender = ROLE_NONE;
                    else if (stage === 'align') sel.align = ROLE_NONE;
                    rigid_role_checks(sel);
                    if (sel.role < 0) sel.role = ROLE_NONE;
                    this._renderManualPrompt(sel, stage);
                }
                continue;
            }

            // Facet-switch keys: jump to picking a different facet.  C clears
            // that facet (and, since a later facet may have been auto-forced,
            // re-resolves forced facets afterward).
            if (act.k === 'switch' && act.facet !== prompt) {
                // C ref: role.c:2348-2356,2432-2440,2520-2528,2606-2614.
                // Switching discards both the current facet (the eventual
                // ROLE/RACE/GEND/ALGN = k assignment) and the requested one.
                // Keeping the old facet can constrain the new choice incorrectly.
                sel[prompt] = ROLE_NONE;
                const switchTo = act.facet;
                if (switchTo === 'role') sel.role = ROLE_NONE;
                else if (switchTo === 'race') sel.race = ROLE_NONE;
                else if (switchTo === 'gender') sel.gender = ROLE_NONE;
                else if (switchTo === 'align') sel.align = ROLE_NONE;
                if (switchTo !== 'role') {
                    /* C ref: the facet's block counts its acceptable values and only
                       opens a menu when more than one is left; a role/race/&c filter
                       can leave exactly one, which is taken silently and the flow
                       moves on to the next unresolved facet. */
                    const cnt = switchTo === 'race' ? count_ok_race(sel.role, sel.gender, sel.align)
                        : switchTo === 'gender' ? count_ok_gend(sel.role, sel.race, sel.align)
                            : count_ok_align(sel.role, sel.race, sel.gender);
                    if (cnt.n <= 1) {
                        if (switchTo === 'race') sel.race = cnt.k;
                        else if (switchTo === 'gender') sel.gender = cnt.k;
                        else sel.align = cnt.k;
                        prompt = this._advanceForcedFacets(sel);
                        if (prompt === 'ok' && !getconfirmation) return true;
                        this._renderManualPrompt(sel);
                        continue;
                    }
                }
                rigid_role_checks(sel);
                if (sel.role < 0) sel.role = ROLE_NONE; // pick_role rigid may set
                prompt = switchTo;
                this._renderManualPrompt(sel, prompt);
                continue;
            }

            // Random: the '*' entry is preselected, so <space>/<return> pick it.
            if (act.k === 'random' || act.k === 'preselected') {
                this._pickRandomFacet(sel, prompt);
            } else if (act.k === 'pick') {
                if (act.facet === 'role') sel.role = act.idx;
                else if (act.facet === 'race') sel.race = act.idx;
                else if (act.facet === 'gender') sel.gender = act.idx;
                else if (act.facet === 'align') sel.align = act.idx;
            }

            prompt = this._advanceForcedFacets(sel);
            /* C: getconfirmation = (picksomething && ...): a config that pinned
               all four facets never asks "Is this ok?", even after a menu. */
            if (prompt === 'ok' && !getconfirmation) return true;
            this._renderManualPrompt(sel);
        }
    }

    // Resolve forced single-option facets but stop at `target` so its menu is
    // shown even if it happens to have a single valid value (the player asked
    // for it explicitly via a "Pick X first" entry).
    _advanceToFacet(sel, target) {
        const order = ['role', 'race', 'gender', 'align'];
        const tIdx = order.indexOf(target);
        for (;;) {
            const p = this._nextManualPrompt(sel);
            if (p === 'ok') return 'ok';
            if (order.indexOf(p) >= tIdx) {
                // At or past the requested facet: show it without auto-forcing.
                return p;
            }
            // Earlier unresolved facet: resolve as the normal loop would.
            const adv = this._advanceForcedFacets(sel);
            if (adv === p) return adv; // can't resolve further; show it
        }
    }

    // C ref: the ROLE_RANDOM menu entry — pick a random value for the facet
    // currently being chosen (pick_role/race/gend/align(PICK_RANDOM)).
    // C ref: role.c rigid_role_checks() runs against the single global `flags`
    // struct, so resolving one facet as a side effect of picking another
    // (e.g. an orc Barbarian's forced chaotic alignment) persists along with
    // the facet actually being picked. Routing this through a cloned/discarded
    // `tmp` object used to drop that sibling side effect on the floor, so
    // _advanceForcedFacets() had to re-run rigid_role_checks() a second time
    // to recover it — burning an extra, C-nonexistent RNG draw for whichever
    // facet the discarded clone had already force-resolved.
    _pickRandomFacet(sel, prompt) {
        // C ref: role.c genl_player_setup() makepicks — a menu's ROLE_RANDOM
        // entry calls ONLY that facet's pick_*(PICK_RANDOM) (falling back to
        // rand*()); it does NOT run rigid_role_checks().  Sibling facets are
        // resolved afterwards by the RNG-free "count the valid ones" branch, or
        // by the rigid_role_checks() inside the next plsel_startmenu().
        let k;
        if (prompt === 'role') {
            k = pick_role(sel.race, sel.gender, sel.align, PICK_RANDOM);
            if (k < 0) k = randrole(false);
            sel.role = k;
        } else if (prompt === 'race') {
            k = pick_race(sel.role, sel.gender, sel.align, PICK_RANDOM);
            if (k < 0) k = randrace(sel.role);
            sel.race = k;
        } else if (prompt === 'gender') {
            k = pick_gend(sel.role, sel.race, sel.align, PICK_RANDOM);
            if (k < 0) k = randgend(sel.role, sel.race);
            sel.gender = k;
        } else if (prompt === 'align') {
            k = pick_align(sel.role, sel.race, sel.gender, PICK_RANDOM);
            if (k < 0) k = randalign(sel.role, sel.race);
            sel.align = k;
        }
    }

    // C ref: role.c reset_role_filtering() — the "Pick all that apply" PICK_ANY menu.  Built and
    // applied by role.js reset_role_filtering() through the shared tty menu (select_command_menu), so
    // every process_menu_window() command works.  Returns n (< 0 cancelled, 0 filters cleared).
    async _filterMenu(sel) {
        void sel;
        this._bannerOnScreen = false;
        const n = await reset_role_filtering();
        // The filter menu was a full-screen (offx == 0) window: destroying it wipes the screen, so the next
        // chargen menu (_eraseChargenMenu) must clear it instead of overlaying the old text.
        this._prevChargenMenu = { offx: 0, rows: 23 };
        return n;
    }

    // C ref: pline() on the tty BASE window during genl_player_setup(): a message
    // joins the pending topline when it fits (update_topl: n0 + len + 3 < CO - 8),
    // otherwise the pending one is flushed with --More-- first.  The still-pending
    // line is flushed by _flushStartupPline() before the next window opens
    // (tty_display_nhwindow -> more()).
    async _startupPline(msg) {
        const cur = this._startupTopline;
        if (cur !== undefined && cur.length + msg.length + 3 < 72) {
            this._startupTopline = `${cur}  ${msg}`;
            return;
        }
        await this._flushStartupPline();
        this._startupTopline = msg;
    }

    async _flushStartupPline() {
        const msg = this._startupTopline;
        if (msg === undefined) return;
        this._startupTopline = undefined;
        const text = `${msg}--More--`;
        this._renderStartupScreen(game.plname || '', text);
        game.nhDisplay.setCursor(Math.min(text.length, 79), 0);
        for (;;) {
            const key = await this._readPromptKey();
            if (key === ' ' || key === '\n' || key === '\r' || key === '\x1b') break;
        }
        this._renderStartupScreen(game.plname || '');
    }

    // C ref: role.c genl_player_setup() makepicks loop.  Facet order is role ->
    // race -> gender -> alignment, and a facet is only (re)resolved when it is
    // unset or INVALID for the facets before it (rc-pinned "Valkyrie male" lands
    // here).  Within a facet, 'y'/'a' (and an explicit ROLE_RANDOM) pick at
    // random, while any other pick4u -- including the '\0' of a config that
    // pinned everything -- counts the valid choices instead and assigns silently
    // when exactly one is left, drawing NO RNG.  Returns 'menu' when C would
    // open a selection menu (more than one choice, or a missing role), which is
    // the manual-selection path.
    async _makepicks(sel, pick4u) {
        const rnd = (facet) => (pick4u === 'y' || pick4u === 'a'
                                || facet === ROLE_RANDOM);
        let k;
        if (sel.role < 0) {
            if (!rnd(sel.role)) return 'menu'; /* role is always menu-picked */
            k = pick_role(sel.race, sel.gender, sel.align, PICK_RANDOM);
            if (k < 0) {
                    await this._startupPline('Incompatible role!');
                    k = randrole(false);
                }
            sel.role = k;
        }
        if (sel.race < 0 || !validrace(sel.role, sel.race)) {
            if (rnd(sel.race)) {
                k = pick_race(sel.role, sel.gender, sel.align, PICK_RANDOM);
                if (k < 0) {
                    await this._startupPline('Incompatible race!');
                    k = randrace(sel.role);
                }
            } else {
                const cnt = count_ok_race(sel.role, sel.gender, sel.align);
                if (cnt.n > 1) return 'menu';
                k = cnt.k;
            }
            sel.race = k;
        }
        if (sel.gender < 0 || !validgend(sel.role, sel.race, sel.gender)) {
            if (rnd(sel.gender)) {
                k = pick_gend(sel.role, sel.race, sel.align, PICK_RANDOM);
                if (k < 0) {
                    await this._startupPline('Incompatible gender!');
                    k = randgend(sel.role, sel.race);
                }
            } else {
                const cnt = count_ok_gend(sel.role, sel.race, sel.align);
                if (cnt.n > 1) return 'menu';
                k = cnt.k;
            }
            sel.gender = k;
        }
        if (sel.align < 0 || !validalign(sel.role, sel.race, sel.align)) {
            if (rnd(sel.align)) {
                k = pick_align(sel.role, sel.race, sel.gender, PICK_RANDOM);
                if (k < 0) {
                    await this._startupPline('Incompatible alignment!');
                    k = randalign(sel.role, sel.race);
                }
            } else {
                const cnt = count_ok_align(sel.role, sel.race, sel.gender);
                if (cnt.n > 1) return 'menu';
                k = cnt.k;
            }
            sel.align = k;
        }
        return null;
    }

    async _extensionSelector(echo = '') {
        const { select_command_menu } = await import('./invent.js');
        const { PICK_ANY } = await import('./const.js');
        const disp = game.nhDisplay;
        const saved = disp.grid.map(row => row.map(cell => ({ ...cell })));
        const cursor = [disp.cursorCol, disp.cursorRow];
        const visible = disp.cursorVisible;
        if (echo) disp.putstr(...cursor, echo, NO_COLOR);
        const choices = game.extensions.choices;
        const state = Object.fromEntries(['_modal_screen', '_menuOffx', '_botl_blanked',
            '_statusClsBlank', '_statusCuts', '_sweepLastRow', '_statusSweepBotlx', '_utf8Forget',
            '_toplin', '_toplinSoft', '_yn_need_more', '_pending_message', '_toplRowsShown',
            '_toplPromptMsg', '_menuTruncCarry', '_dismissMore'].map(k => [k, game[k]]));
        // There is no status window during character selection.
        game._statusClsBlank = true;
        game._statusCuts = game._utf8Forget = game._menuTruncCarry = null;
        game._toplin = 0;
        game._yn_need_more = false;
        game._toplRowsShown = 1;
        disp.clearScreen();
        const entries = [
            { text: 'Enable which game extensions?', ...menuHeadStyle() }, { text: '' },
            { text: 'Selected extensions are enabled for this game.' }, { text: '' },
        ];
        choices.forEach((c, i) => {
            entries.push({ text: c.name, item: {
                value: c, sel: i < 26 ? String.fromCharCode(97 + i) : undefined,
                selected: c.enabled, count: -1,
            } });
            if (c.description) for (const line of wrapExtensionText(c.description,72))
                entries.push({ text: '    ' + line });
        });
        try {
            if (await select_command_menu(entries, { how: PICK_ANY })) {
                const chosen = entries.filter(e => e.item?.selected).map(e => e.item.value);
                // Prefer a newly selected replacement over one enabled on entry.
                chosen.sort((a, b) => Number(a.enabled) - Number(b.enabled));
                const branches = new Set();
                for (const choice of choices) choice.enabled = false;
                for (const choice of chosen) {
                    if (choice.replaces && branches.has(choice.replaces)) continue;
                    if (choice.replaces) branches.add(choice.replaces);
                    choice.enabled = true;
                }
            }
        } finally {
            Object.assign(game, state);
            saved.forEach((row, y) => row.forEach(({ ch, color, attr }, x) => disp.setCell(x, y, ch, color, attr)));
            disp.cursorVisible = visible;
            disp.setCursor(...cursor);
        }
    }

    // C ref: role.c genl_player_setup() — askname (when no name is pinned),
    // rigid_role_checks(), the "Shall I pick ... for you? [ynaq]" question, the
    // makepicks loop and the "Is this ok?" confirmation, in that order.
    async _startupCharacterSelection(optsel) {
        // C ref: src/files.c / role.c — NetHack prompts "Who are you?"
        // for the player name whenever OPTIONS supplied no name:, even
        // when role/race/gender/align are all pre-pinned. Only after the
        // name is entered does it proceed (skipping any selection prompts
        // that the rc already answered).
        if (!game.plname)
            await this._promptForName();

        const sel = { ...optsel };
        // Sampled BEFORE rigid_role_checks(): a facet that only gets filled in
        // because the role forces it still counts as "something was picked", and
        // that is what gates the confirmation menu below.
        const picksomething = (sel.role === ROLE_NONE || sel.race === ROLE_NONE
                               || sel.gender === ROLE_NONE
                               || sel.align === ROLE_NONE);
        let pick4u = '\0';

        // Skip prompting for what a pinned facet already implies: role forces
        // race (samurai) or gender (valkyrie) or alignment (rogue), race forces
        // alignment (orc).  Each still-forced facet costs one rn2(1).
        rigid_role_checks(sel);

        if (sel.role === ROLE_NONE || sel.race === ROLE_NONE
            || sel.gender === ROLE_NONE || sel.align === ROLE_NONE) {
            // C names only the facets that are still open, and passes
            // choices=NULL to yn_function so that it can carry its own
            // "[ynaq]"; the answer is validated here instead, which means any
            // unrecognized key silently re-asks.
            const prompt = build_plselection_prompt(sel.role, sel.race,
                                                    sel.gender, sel.align).trim();
            for (;;) {
                this._pickPromptText = prompt;
                this._renderStartupScreen(game.plname || '', prompt);
                const rawKey = await this._readPromptKey();
                // C ref: tty_yn_function() clean_up: gt.toplines = "<prompt> <key2txt(answer)>"; the next
                // prompt/message remember_topl()s it into the ^P ring.
                remember_topl();
                yn_prompt_history(`${prompt} `, key2txt(rawKey.charCodeAt(0)));
                pick4u = rawKey.toLowerCase();
                if (pick4u === '?' && game.extensions.choices.length) {
                    await this._extensionSelector(rawKey);
                    continue;
                }
                if (pick4u === '\x1b' || pick4u === 'q') return; /* [q] */
                if (pick4u === ' ' || pick4u === '\n' || pick4u === '\r')
                    pick4u = 'y'; /* default */
                else if (pick4u === '@' || pick4u === '*')
                    pick4u = 'a'; /* similar to '-@' on the command line */
                if (pick4u === 'y' || pick4u === 'n' || pick4u === 'a') break;
            }
        }

        const picked = pick4u === 'n' ? 'menu' : await this._makepicks(sel, pick4u);
        // Only a menu window (manual selection or the "Is this ok?" confirmation)
        // forces the pending message out with --More--; the full-screen intro
        // text of a 'pick for me' start just overwrites it.
        if (picked === 'menu' || (picksomething && pick4u !== 'a'))
            await this._flushStartupPline();
        else
            this._startupTopline = undefined;
        if (picked === 'menu') {
            /* every facet pinned but one invalid: no "Shall I pick" prompt drew
               the startup banner, which stays behind the corner menu */
            if (pick4u !== 'n') this._renderStartupScreen(game.plname || '');
            if (await this._manualCharacterSelection(sel, picksomething)) {
                game._startup_selected_character = true;
                apply_selection(sel);
            }
            return;
        }

        // C: getconfirmation = (picksomething && pick4u != 'a' && !randomall);
        // 'a' means "pick for me and just start", and nothing was open at all
        // when the rc pinned every facet.
        /* every facet pinned (random): no prompt drew the startup banner,
           and whatever the rc error screen left is cleared with it */
        if (picksomething && pick4u === '\0') this._renderStartupScreen(game.plname || '');
        while (picksomething && pick4u !== 'a') {
            this._renderSelectionOk(sel);
            // C ref: wintty.c process_menu_window — only the drawn selectors
            // ('y'/'n'/['a']/'q'), <space>/<return> (the preselected "Yes") and
            // <escape> (quit) are accepted; any other key bells and re-reads
            // WITHOUT redrawing the menu.
            let act;
            for (;;) {
                const answer = await this._readPromptKey();
                if (this._menuPreKey(answer)) continue;
                act = this._curMenuSel?.get(answer);
                if (!act && answer === ':') act = await this._menuSearch();
                if (!act && (answer === '-' || answer === '\\')) { this._menuUnselectAll(); continue; }
                if (act) break;
                if (answer === ' ' || answer === '\r' || answer === '\n') {
                    act = { k: 'yes' };
                    break;
                }
                if (answer === '\x1b') { act = { k: 'quit' }; break; }
            }
            if (act.k === 'yes') break;
            if (act.k === 'no') {
                // Start fresh with the menus, discarding any partial selection.
                sel.role = sel.race = sel.gender = sel.align = ROLE_NONE;
                if (await this._manualCharacterSelection(sel)) {
                    game._startup_selected_character = true;
                    apply_selection(sel);
                }
                return;
            }
            if (act.k === 'rename') {
                await this._promptForName(this._okMenuRenameRow);
                continue;
            }
            return; /* 'q' */
        }
        game._startup_selected_character = true;
        apply_selection(sel);
    }

    _installCaptureHook() {
        const nhGame = this;
        game._preNhgetchHook = async () => {
            const keyIdx = nhGame._nhgetchCount++;

            // Capture RNG slice since last capture
            const fullLog = getRngLog() || [];
            const slice = fullLog.slice(nhGame._lastRngIdx);
            nhGame._lastRngIdx = fullLog.length;

            // Capture screen from the terminal grid. The fixture for
            // screen scoring is the Terminal: contestants drive it
            // however they like, judge reads back terminal.serialize()
            // and compares to the C session's recorded screen.
            const disp = game?.nhDisplay;
            const term = disp?.terminal || disp;
            // The corrected recorder captures the terminal without overflowing
            // into its cursor state or embedding marker headers in the screen.
            nhGame._screens.push(term ? serializeGrid(term) : '');
            nhGame._rngSlices.push(slice);
            // Step boundary for the display-prng trace (js/disprng.js); inert
            // unless a display-RNG diff armed it.
            if (globalThis.__DISPLOG) globalThis.__DISPLOG.push('---STEP---');
            if (globalThis.__MOVEMENT_ORACLE)
                globalThis.__MOVEMENT_ORACLE({ ev: 'boundary', step: keyIdx + 1 });

            // C ref: termcap.c nomux_get_cursor() uses the raw writer's
            // row/column while raw mode is active.
            const raw = game._nomux_raw;
            const cursor = raw ? [raw.col, raw.row, 1]
                : (disp ? [disp.cursorCol ?? 0, disp.cursorRow ?? 0, 1] : null);
            nhGame._cursors.push(cursor);

            // Commit animation frames accumulated since the previous
            // input boundary as belonging to this step.  Frames are
            // captured by animationFrame() into _pendingAnimFrames; we
            // snapshot and reset here so the next step starts empty.
            nhGame._animFramesByStep.push(nhGame._pendingAnimFrames);
            nhGame._pendingAnimFrames = [];

            // Differential-oracle state snapshot (gated; no-op when unset).
            // fullLog.length is the logged-RNG-call count at this boundary,
            // which equals the C recorder's rng_call_count for the same
            // step (see _captureStateDump).  Use it so the JS and C dumps
            // align on the SAME rng# even when an earlier divergence has
            // already shifted the step<->rng mapping.
            if (nhGame._nhjsdump) nhGame._captureStateDump(fullLog.length);
        };
        game._animationFrameHook = () => nhGame.animationFrame();
    }

    getScreens() { return this._screens; }
    getCursors() { return this._cursors; }
    getRngLog() { return getRngLog(); }
    // Per-step PRNG slices, parallel to getScreens(). Each entry is the
    // log of PRNG calls that fired since the previous capture (i.e.
    // since the previous nhgetch). Useful for tooling like the PS
    // visualizer that wants to attribute calls to individual keystrokes;
    // the judge ignores this and uses getRngLog() flat.
    getRngSlices() { return this._rngSlices; }
    // Per-step animation frames, parallel to getScreens().  Each entry
    // is the array of frames captured (via animationFrame()) between
    // the previous input boundary and this one — i.e. the intermediate
    // display states for that step's animation.  Empty inner arrays
    // for steps that didn't animate.  SUPPLEMENTAL metric — not part
    // of the official ranking; see API.md.
    getAnimationFramesByStep() { return this._animFramesByStep; }
    // Per-step full game-state snapshots, parallel to getScreens().  One
    // entry per input boundary, each mirroring the C recorder's
    // .state.jsonl record (hero incl. dnum/dlevel + fmon chain + rng#).
    // Populated ONLY when
    // process.env.NHJSDUMP is set — empty array (zero overhead) otherwise.
    // Consumed by scripts/oracle.mjs to pinpoint the first state divergence
    // from C.  NOT part of scoring.
    getStateDumps() { return this._stateDumps; }
}

// ── Per-segment runner — the contest contract ──
//
// The judge calls this once per segment. Input is a clean replay
// descriptor with up to five fields (NO recorded answers):
//
//   { seed: number,        // PRNG seed
//     datetime: string,    // fixed datetime "YYYYMMDDHHMMSS"
//     nethackrc: string,   // game-options rc text
//     moves: string,       // raw key sequence to replay from launch
//     storage: object }    // Web-Storage-shaped (getItem/setItem/...)
//                          //   handle for cross-segment persistence —
//                          //   shared across all segments of a
//                          //   session. The browser passes a
//                          //   localStorage-backed view so save files
//                          //   survive page reload too.
//
// Each call returns a self-contained game whose getScreens() /
// getRngLog() / getCursors() / getAnimationFramesByStep() cover ONLY
// this segment. The harness concatenates them itself. Cross-segment
// C-side state (bones, record file, save) lives in `input.storage`.
export async function runSegment(input) {
    await warmupBotlStatusFns();
    const { seed, nethackrc, storage, datetime } = input;
    const moves = input.moves || '';

    const nhGame = new NethackGame({ seed, nethackrc, storage, datetime });

    const display = new GameDisplay(null);
    display.onEmptyQueue = () => { throw new Error('Input queue empty - test may be missing keystrokes'); };
    nhGame._pendingDisplay = display;

    // scripts/record-session.mjs sends moves[i] (one UTF-16 code unit) as
    // Buffer.from(k, 'latin1'): the terminal reads its low byte.
    for (let i = 0; i < moves.length; i++) display.pushKey(moves.charCodeAt(i) & 0xff);

    // Startup/chargen can run out of recorded keystrokes when the C session
    // used a tty selection feature the port doesn't model (e.g. the '~'
    // role-filter sub-menu). Treat that like the moveloop does: stop driving
    // input and keep whatever screens were captured up to that point, rather
    // than letting the whole segment fail.
    let startup_exhausted = false;
    try {
        await nhGame.start();
    } catch (e) {
        if (!(e instanceof NetHackGameOver)
            && !String(e?.message || '').includes('Input queue empty'))
            throw e;
        startup_exhausted = true;
    }

    // Drive the game loop until input is exhausted. The judge looks
    // at game.getScreens() afterwards; whatever the contestant
    // captured is what gets compared.  A startup that already ran out of keys
    // (the process is blocked in a startup prompt) has nothing left to drive:
    // another moveloop_core() would only capture one more boundary the C
    // recording never had, shifting every later segment of the flat session.
    // A counted command (`99s`, a long rest or search) spends one moveloop_core() per
    // game turn, so a handful of keys can legitimately need thousands of iterations;
    // the cap only exists to stop a loop that never asks for input.
    const maxIter = startup_exhausted ? 0 : Math.max(moves.length * 400, 4096);
    for (let iter = 0; iter < maxIter; iter++) {
        try {
            await moveloop_core();
        } catch (e) {
            if (String(e?.message || '').includes('Input queue empty')) break;
            if (e instanceof NetHackPanic) {
                // C ref: end.c panic() never returns: the process is gone, so
                // every remaining recorded keystroke just re-captures the final
                // "Oops..." screen.  Reading them through nhgetch() fires the
                // same per-key capture hook C's recorder ran.
                try {
                    for (;;) await nhgetch();
                } catch (e2) {
                    if (!String(e2?.message || '').includes('Input queue empty')) throw e2;
                }
                break;
            }
            throw e;
        }
    }

    return nhGame;
}
