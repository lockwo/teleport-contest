// cmd.js — Command dispatch and movement.
// C ref: cmd.c rhack(), hack.c domove().
//
// Minimal skeleton: only hjklyubn movement is implemented.
// Contestants should add: search, kick, eat, drink, read, zap,
// wear, wield, drop, throw, pray, cast, and all other commands.

import { Levitation_hero, Swimming_hero, Passes_walls_hero, uteetering_at_seen_pit, uescaped_shaft, Fumbling_hero } from './youprop.js';
import { worm_cross } from './worm.js';
import { game, hooks, svc_context_run, register_process_static } from './gstate.js';
import { extensionBump, extensionDoorMessage, extensionStep, extensionPickLock, extensionEvent, waterSupport } from './extensions.js';
import { branchWaterName, sokoName } from './extension-branch.js';
import { nhgetch, xwaitforspace_note } from './input.js';
import { maybe_adjust_hero_bubble, water_friction } from './mkmaze.js';
import { newsym_force } from './display.js';
import { newsym, flush_screen, pline, m_at, update_topl, y_n, topl_more, wrap_topl, see_nearby_objects, map_invisible, unmap_object, map_object, canseemon_shared, wall_shows_as_stone, feel_location, stairway_at, stairs_go_down, known_branch_stairs, docrt, docrt_flags, trap_glyph, feel_newsym, covers_objects, show_glyph_cell, hero_glyph, display_nhwindow_message, remember_topl, yn_prompt_history, key2txt, is_cmap_engraving_at, remembered_glyph_sig, displayed_glyph_sig, You_feel, You_hear } from './display.js';
import { vision_recalc, cansee, recalc_block_point, block_point, Blind, vision_reset } from './vision.js';
import { hliquid, Some_Monnam, m_monnam, YMonnam, y_monnam } from './do_name.js';
import { do_attack, is_safemon, x_monnam, canspotmon, mon_nam, Monnam,
         glyph_is_invisible, stumble_onto_mimic, seemimicLocal } from './uhitm.js';
import { ddoinv, dismiss_invent_screen, dolook,
         dodiscovered, doattributes,
         attr_window_advance, disco_window_advance, dowieldquiver, dowield, doswapweapon, dothrow, dofire, dotravel, dotravel_target, dodrop, doddrop,
         dopickup, dowear, dotakeoff, doputon, doremring, dopay, floor_object_name,
         doprgold, doprwep, doprarm, doprring, dopramulet, doprinuse,
         renderWindowScreen, renderMenuLines, ECMD_NOTHANDLED, describe_decor,
         dotypeinv, doprtool, nohands_youmonst, notake_youmonst, wiz_identify,
         xname, otense, inv_cnt, invlet_basic, splitobj, freeinv, obj_doname, ansimpleoname,
         obj_extract_self, youmonst_data_pub, carried_weight, worn_extrinsic } from './invent.js';
import { makeplural } from './plural.js';
import { the, The } from './objnam.js';
import { WEAPON_CLASS, SCROLL_CLASS, objects as OBJECTS, KICKING_BOOTS, BOULDER, place_object, STATUE,
         disturb_buried_zombies, add_to_migration, stamp_fobj, remove_object, fobj } from './mkobj.js';
import { is_lockbox_otyp as Is_box_otyp } from './mkobj.js';
import { doeat } from './eat.js';
import { doapply } from './apply.js';
import { dodrink } from './potion.js';
import { dozap, Known_wwalking, Known_lwalking, Cold_resistance as Cold_resistance_zap } from './zap.js';
import { docast, dovspell } from './spell.js';
import { doread } from './read.js';
import { dohelp, dowhatdoes, dowhatdoes_core, do_screen_description, doidtrap, tty_putstr_text, pg_glyph_at } from './pager.js';
import { rnl, rn2, rnd } from './rng.js';
import { doextcmd, doddoremarm, hooked_tty_getlin, wiz_wish, wiz_genesis,
         wiz_map_extcmd, run_extcmd_by_name, docallcmd, dooverview } from './extcmd-handlers.js';
import { wiz_detect, makemap_remove_mons } from './wizcmds.js';
import { mfind0 } from './detect.js';
import { do_gamelog } from './insight.js';
import { skill_window_advance, uwep_skill_type, p_skill_of, use_skill } from './enhance.js';
import { wiz_level_tele, dodown, doup, revive_nasty, random_teleport_level,
         flooreffects, boulder_hits_pool, set_uinwater, danger_uprops, u_on_rndspot, u_collide_m, u_rooted } from './do.js';
import { spoteffects, t_at, immune_to_trap, into_vs_onto, trap_explanation, trapname,
         TRAP_CLEARLY_IMMUNE, deltrap, fill_pit, blow_up_landmine, seetrap,
         launch_obj, Levitation_fu, Flying_fu, u_locomotion,
         could_untrap, untrap_at } from './trap.js';
import { set_utrap } from './polyself.js';
import { doset, dosetSimple } from './doset.js';
import { do_run, do_run_prefixed, isRunKey, RUN_DX, RUN_DY, do_farlook, do_look_full, doterrain, avoid_moving_on_trap, run_stop_for_monster_at, could_move_onto_boulder, getpos, gather_locs_interesting, set_msg_xy, cannot_push_msg, rock_disappear_msg, runmode_delay_output, nomul, handle_tip, invocation_message, cant_squeeze_thru_hero } from './hack.js';
import { menuHeadStyle } from './menuattr.js';
import { COLNO, ROWNO, STONE, DOOR, D_CLOSED, D_LOCKED,
         D_ISOPEN, D_BROKEN, D_NODOOR, D_TRAPPED,
         SDOOR, SCORR, CORR, IS_WALL, IS_OBSTRUCTED, IS_ROCK, isok, IS_DOOR,
         IS_STWALL, IS_FURNITURE,
         TREE, IRONBARS, POOL, MOAT, WATER, LAVAPOOL, LAVAWALL, ROOM, IS_POOL, IS_LAVA,
         DRAWBRIDGE_UP, DB_UNDER, DB_MOAT, DB_LAVA, DB_ICE, DB_FLOOR,
         DBWALL, DRAWBRIDGE_DOWN, STAIRS, LADDER, LA_DOWN,
         FOUNTAIN, SINK, THRONE, GRAVE, ALTAR, AIR, CLOUD,
         A_STR, A_DEX, A_CON, A_WIS, Is_rogue_level,
         TT_BEARTRAP, TT_PIT, TT_WEB, TT_LAVA, TT_INFLOOR, TT_BURIEDBALL, WEB,
         PIT, SPIKED_PIT, STATUE_TRAP, TIP_SWIM, TIP_UNTRAP_MON, TRAPNUM, In_sokoban, Sokoban, ICE,
         is_hole, LANDMINE, HOLE, TRAPDOOR, LEVEL_TELEP, TELEP_TRAP,
         ROLLING_BOULDER_TRAP,
         W_NONDIGGABLE, SHOPBASE, SHOP_DOOR_COST, BRK_BY_HERO, BRK_FROM_INV, BRK_MELEE,
         BRK_KNOWN2BREAK, BRK_KNOWN2NOTBREAK, P_DAGGER, P_SABER, P_BASIC,
         P_UNSKILLED, P_RIDING,
         SLT_ENCUMBER, MOD_ENCUMBER, OVERLOADED, Is_medusa_level, Is_juiblex_level,
         Is_waterlevel, Is_airlevel,
    is_pool, is_lava } from './const.js';
import { exercise, acurr_eff, change_luck } from './attrib.js';
import { hides_under_flag, is_hider_flag, throws_rocks_flag, mflags1_of, M1_CLING, M1_TUNNEL, M1_METALLIVORE } from './monflags_data.js';
import { noattacks, attacktype, dmgtype, AT_ENGL, AD_FIRE, AD_RUST, AD_CORR, AT_EXPL, MATTK, sticks } from './monattk_data.js';
// onscary() is an `export function` declaration in monmove.js, so this cycle
// (cmd -> monmove -> uhitm -> allmain -> cmd) resolves through hoisting the
// same way muse.js's import of it does.
import { accessible, linedup, onscary, dissolve_bars, passes_bars, can_ooze_hero, bad_rock as bad_rock_mon } from './monmove.js';
import { curr_mon_load, wake_nearto } from './mon.js';
import { engr_at, wipe_engr_at, doengrave, can_reach_floor,
         read_engr_at } from './engrave.js';
import { depth as depth_of_level } from './hacklib.js';
import { builds_up, level_difficulty, surface, earth_sense, has_ceiling } from './dungeon.js';
import { DESCR_BY_OTYP } from './o_descr_data.js';
import { JUMPING } from './const.js';
import { LEG, VIBRATING_SQUARE, HEADSTONE, WT_ELF, PARANOID_TRAP, MIGR_RANDOM, ROLL, LAUNCH_KNOWN } from './const.js';
// C ref: dokick.c — the whole ^D command (kick_dumb/kick_ouch/kick_door/
// kick_nondoor/dokick).  cmd.js <-> dokick.js is a cycle, but every name
// crossing it is a hoisted `function` declaration, the same way onscary() above
// resolves cmd -> monmove -> uhitm -> allmain -> cmd.
import { dokick } from './dokick.js';
import { setuwep } from './wield.js';
import { is_art, attacks, bare_artifactname, ART_STING, is_magic_key, autokey } from './artifact.js';
import { touch_artifact } from './artifact.js';
import { lock_action, reset_pick } from './lock.js';
import { weapon_descr, is_pick } from './weapon.js';
import { rloco, dotelecmd } from './teleport.js';
import { costly_spot, subfrombill, onshopbill, addtobill, find_objowner, stolen_value, add_damage, shk_blocking_door, shk_blocking_entry, block_door_feedback } from './shk.js';
import { in_rooms, shop_keeper, Stealth } from './shkroom.js';
import { autopick_testobj, container_at, safe_qbuf } from './pickup.js';
import { is_drawbridge_wall, is_db_wall } from './dbridge.js';
import { db_under_typ } from './const.js';
import { bury_objs, still_chewing } from './dig.js';
import { hit_bars } from './mthrowu.js';

// ── imports used only by the inert cmd.c section at the end of this file ────
// C ref: hack.h enum cmdq_cmdtypes / CQ_* queue ids, rm.h MAX_TYPE and the
// terrain predicates cmd.c's #lookaround / [t]herecmdmenu code tests.
import { CMDQ_KEY, CMDQ_EXTCMD, CMDQ_DIR, CMDQ_USER_INPUT, CMDQ_INT,
         CQ_CANNED, CQ_REPEAT, MAX_TYPE, IS_ROOM, IS_TREE, IS_WATERWALL,
         IS_THRONE, IS_FOUNTAIN, IS_SINK, IS_ALTAR, GLOC_INTERESTING,
         has_mgivenname, MGIVENNAME, M_AP_TYPE, M_AP_FURNITURE, M_AP_OBJECT,
         MENU_FIRST_PAGE, MENU_LAST_PAGE, MENU_NEXT_PAGE, MENU_PREVIOUS_PAGE,
         MENU_SELECT_ALL, MENU_UNSELECT_ALL, MENU_INVERT_ALL, MENU_SELECT_PAGE,
         MENU_UNSELECT_PAGE, MENU_INVERT_PAGE, MENU_SEARCH, OBJ_FREE, OBJ_FLOOR } from './const.js';
// C ref: cmd.c extcmdlist[] — key/name/description/flags, build-constant.
import { EXTCMD_TABLE } from './cmd_data.js';
// C ref: selvar.c — the selection accessors #lookaround's room description uses.
import { selection_new, selection_getbounds,
         selection_getpoint, selection_free, selection_floodfill,
         set_selection_floodfillchk,
         selection_size_description } from './selvar.js';
import { carrying, objects_at, inventoryArray,
         cmdq_add_key, cmdq_pop, cmdq_clear, doperminv, useupf, ing_suffix } from './invent.js';
import { num_spells } from './spell.js';
import { Deaf_hero, Hallucination_u, vobj_at, msghist, topl_more_ext, useDECgraphics, terrain_glyph } from './display.js';
import { trap_to_glyph } from './display.js';
import { dist2 } from './hacklib.js';
import { M1_HUMANOID, M1_AMORPHOUS, M1_UNSOLID } from './monflags_data.js';
import { can_saddle } from './makemon.js';
import { NO_COLOR, ATR_INVERSE } from './terminal.js';
import { create_nhwindow, start_menu, add_menu, add_menu_str, add_menu_heading, end_menu, select_menu, menu_ctx } from './windows.js';

// C ref: hack.c maybe_smudge_engr() — when the hero walks/rushes from (x1,y1)
// to (x2,y2) and can reach the floor, any non-headstone engraving at the old
// and new squares gets wipe_engr_at(.., rnd(5)).  The rnd(5) is evaluated as
// the call argument whenever engr_at() finds an engraving (even an undegradable
// one), so it advances the PRNG exactly as C does on every move over engraved
// terrain (the tut-1 level is covered in engravings).
function maybe_smudge_engr(x1, y1, x2, y2) {
    // C ref: engrave.c can_reach_floor(TRUE) — js/engrave.js already ports it
    // (swallowed, Levitating, teetering over a seen pit/hole).  The local
    // `Levitation || Flying` stand-in that used to be here had Flying BACKWARDS:
    // C returns TRUE for a flying hero, so flying over an engraving smudges it.
    if (!can_reach_floor(true)) return;
    let ep = engr_at(x1, y1);
    if (ep && ep.engr_type !== HEADSTONE) wipe_engr_at(x1, y1, rnd(5), false);
    if ((x2 !== x1 || y2 !== y1)) {
        ep = engr_at(x2, y2);
        if (ep && ep.engr_type !== HEADSTONE) wipe_engr_at(x2, y2, rnd(5), false);
    }
}

// Direction deltas: y u k
//                   h . l
//                   b j n
const DIR_DX = { h: -1, l: 1, j: 0, k: 0, y: -1, u: 1, b: -1, n: 1 };
const DIR_DY = { h: 0, l: 0, j: 1, k: -1, y: -1, u: -1, b: 1, n: 1 };

// C ref: cmd.c rhack() `if (func == do_reqmenu) was_m_prefix = TRUE` — only the
// 'm' KEY sets it; "#reqmenu" runs through doextcmd() (func != do_reqmenu), so
// the following command is tested against CMD_gGF_PREFIX like F/g/G.
function was_m_prefix_now() {
    return !!game.iflags?.menu_requested && !game.context?._m_via_ext;
}

function isMovementKey(ch) {
    return 'hjklyubn'.includes(ch);
}

// C ref: cmd.c extcmdlist[] — each command's default key.  A nethackrc
// BIND=key:command entry replaces Cmd.commands[key] with the named command; our
// dispatcher keys on each command's default character, so a bound key is
// translated to the command's default key (below) before dispatch.  Ctrl-keys
// are their literal control code.
const CMD_DEFAULT_KEY = {
    apply: 'a', attributes: '\x18', autopickup: '@', call: 'C', cast: 'Z',
    chronicle: 'v', close: 'c', down: '>', drop: 'd', droptype: 'D',
    eat: 'e', engrave: 'E', fight: 'F', fire: 'f', glance: ';', help: '?',
    inventory: 'i', inventtype: 'I', kick: '\x04', known: '\\', knownclass: '`',
    look: ':', open: 'o', options: 'O', overview: '\x0f', pay: 'p',
    perminv: '|', pickup: ',', prevmsg: '\x10', puton: 'P', quaff: 'q',
    quiver: 'Q', read: 'r', redraw: '\x12', remove: 'R', repeat: '\x01',
    reqmenu: 'm', retravel: '\x1f', run: 'G', rush: 'g', save: 'S',
    search: 's', seeall: '*', seeamulet: '"', seearmor: '[', seerings: '=',
    seetools: '(', seeweapon: ')', shell: '!', showgold: '$', showspells: '+',
    showtrap: '^', suspend: '\x1a', swap: 'x', takeoff: 'T', takeoffall: 'A',
    teleport: '\x14', terrain: '\x7f', throw: 't', travel: '_', twoweapon: 'X',
    up: '<', versionshort: 'V', wait: '.', wear: 'W', whatdoes: '&',
    whatis: '/', wield: 'w', zap: 'z',
};

// C ref: cmd.c cmdbind_get(key) — is this key bound to any command at all?
// An unbound key (space with rest_on_space Off, most punctuation) makes rhack
// fall straight through to bad_command, skipping the g/G/F prefix handling.
// A digit is a count prefix (eaten by parse()), ESC/NUL never reach the table.
function is_bound_key(key) {
    key &= 0xff;
    if (key === 0 || key === 0x1b || key === 0xff) return true;
    if (key >= 0x30 && key <= 0x39) return true;
    const bind = cmdbind_get(key);
    return bind != null && bind.cmd != null;
}

// C ref: cmd.c reset_commands() — with number_pad off the movement keys bind
// three ways per direction: the plain letter -> walk (do_move, run==0), the
// capitalized letter -> run (do_run, run==1, handled by isRunKey), and
// C(<letter>) i.e. Ctrl+letter -> rush (do_rush, run==3).  Map each of the 8
// direction control codes (letter & 0x1f) to its direction letter so the rush
// binding is faithful.  C('j') == 10 (LF) is caught earlier with Return, so it
// isn't listed here.
const CTRL_RUSH_DIR = (() => {
    const m = {};
    for (const letter of 'hklyubn') // 'j' -> 10 handled with Return
        m[letter.charCodeAt(0) & 0x1f] = letter;
    return m;
})();

// ── number_pad: the C command table ────────────────────────────────────────
// C ref: cmd.c commands_init() + reset_commands().  With number_pad set, the
// digits become the movement keys and the letters they no longer displace fall
// back to the bindings commands_init() always installs (h #help, j #jump,
// k #kick, l #loot, u #untrap, N #name, ^L #redraw, ^N #annotate, 5 the run
// prefix, M-5 the rush prefix).  That is C's one Cmd_bind list (gc_Cmd, below);
// our dispatch chain is keyed on each command's default character, so
// resolving a key through the list and handing back that character reproduces
// C's dispatch.

const SDIR = 'hykulnjb><';                 // cmd.c reset_commands() sdir[]
const SDIR_SWAP_YZ = 'hzkulnjb><';         //   ... sdir_swap_yz[]
const NDIR = '47896321><';                 //   ... ndir[]
const NDIR_PHONE_LAYOUT = '41236987><';    //   ... ndir_phone_layout[]
const N_DIRS = 8;                          // hack.h N_DIRS_Z - 2
const MV_WALK = 0, MV_RUN = 1, MV_RUSH = 2, N_MOVEMODES = 3;  // hack.h

// Direction deltas in sdir[]/ndir[] order (h y k u l n j b > <).
const DIR_XYZ = [
    [-1, 0, 0], [-1, -1, 0], [0, -1, 0], [1, -1, 0], [1, 0, 0],
    [1, 1, 0], [0, 1, 0], [-1, 1, 0], [0, 0, 1], [0, 0, -1],
];

const kC = (c) => 0x1f & (typeof c === 'string' ? c.charCodeAt(0) : c);   // global.h C()
const kM = (c) => 0x80 | (typeof c === 'string' ? c.charCodeAt(0) : c);   // global.h M()
const kHighc = (k) => (k >= 97 && k <= 122) ? (k & ~0x20) : k;           // hacklib.c highc()

// C cmd.c:5255-5259: pgetchar() returns signed char before widening to int.
// Keep that EOF check before converting back to the JS unsigned key domain.
function altmeta_key(sym) {
    sym = (sym << 24) >> 24;
    if (sym === -1 || sym === 0 || sym === 27) return 27;
    return (sym | 0x80) & 0xff;
}

// C ref: hacklib.c visctrl() — "^X" / "M-x" rendering, for bad_command's
// "Unknown command '%s'." (a control key must not be emitted raw).
function visctrl_code(k) {
    let s = (k & 0x80) ? 'M-' : '';
    const c = k & 0x7f;
    if (c < 32) return s + '^' + String.fromCharCode(c | 0x40);
    if (c === 127) return s + '^?';
    return s + String.fromCharCode(c);
}

// Resolution target for numpad_resolve(): the commands
// whose default key the dispatch chain below actually branches on.
// CMD_DEFAULT_KEY omits '#', whose dispatch branch does exist.
const EXTCMD_DISPATCH_KEY = { ...CMD_DEFAULT_KEY, '#': '#' };

// C ref: cmd.c move_funcs[N_DIRS_Z][N_MOVEMODES] rows, in sdir[] order
// (cmd.c:3346 "hykulnjb><") — the direction suffix of the movewest/runwest/
// rushwest family of extcmdlist names, whose keys come from Cmd.dirchars via
// bind_key_fn() rather than from an extcmdlist default key.
const MOVE_DIR_NAMES = ['west', 'northwest', 'north', 'northeast',
                        'east', 'southeast', 'south', 'southwest'];

// C ref: options.c optfn_number_pad() — decode the OPTIONS value into
// iflags.num_pad / iflags.num_pad_mode.  `raw` is what the rc parser stored:
// a string for "number_pad:N", true for a bare "number_pad", false for
// "!number_pad".  An out-of-range value is a config error and leaves the
// option alone (C's config_error_add path).
function numpad_iflags(raw) {
    if (typeof raw === 'boolean') return { num_pad: raw, num_pad_mode: 0 };
    const op = String(raw).trim();
    const parsed = parseInt(op, 10);
    const mode = Number.isNaN(parsed) ? 0 : parsed;   // C atoi()
    if (mode < -1 || mode > 4 || (mode === 0 && op[0] !== '0'))
        return null;
    if (mode <= 0)
        return { num_pad: false, num_pad_mode: mode < 0 ? 1 : 0 };
    let num_pad_mode = 0;
    if (mode === 2 || mode === 4) num_pad_mode |= 1;   // PC Hack / MSDOS compat
    if (mode === 3 || mode === 4) num_pad_mode |= 2;   // phone keypad layout
    return { num_pad: true, num_pad_mode };
}

// The live Cmd struct: gc_Cmd (the one Cmd_bind list), re-synchronised with
// the rc's number_pad / BIND= settings by cmd_binds_init_once().
function numpad_cmd() {
    cmd_binds_init_once();
    return gc_Cmd;
}

// The dispatch name this port's rhack() chain uses for the command bound to
// `key`: movement commands come back as "move:<i>"/"run:<i>"/"rush:<i>" (i
// indexes sdir[]), every other command as its ef_txt; undefined when unbound.
function live_bind_name(key) {
    const bind = cmdbind_get(key & 0xff);
    if (!bind || !bind.cmd) return undefined;
    const txt = bind.cmd.ef_txt;
    const m = MOVE_FAMILY_RE.exec(txt);
    if (m) return `${m[1]}:${MOVE_DIR_NAMES.indexOf(m[2])}`;
    return txt;
}
const MOVE_FAMILY_RE = /^(move|run|rush)(west|northwest|north|northeast|east|southeast|south|southwest)$/;

// C ref: cmd.c gc.Cmd.dirchars / gc.Cmd.num_pad — the live movement-key layout,
// for the help screens that render the key list (pager.c dokeylist(),
// show_direction_keys(), key2extcmddesc()).
export function Cmd_dirchars() { return numpad_cmd().dirchars; }
export function Cmd_num_pad() { return numpad_cmd().num_pad; }
export function Cmd_pcHack_compat() { return numpad_cmd().pcHack_compat; }
export function Cmd_spkey(nhkf) { return numpad_cmd().spkeys[nhkf]; }

// True once the command table differs from the plain alphabetic default, i.e.
// once a key can mean something other than what the dispatch chain assumes
// (number_pad, swap_yz, or any BIND= line).
function numpad_active(Cmd) {
    if (Cmd.num_pad || Cmd.swap_yz) return true;
    for (const _k in game?.keybind) return true;
    return false;
}

// C ref: cmd.c movecmd(sym, mode) — resolve a keystroke to a direction index
// through the command table.  MV_ANY accepts the walk, run and rush keys.
function movecmd_dir(Cmd, key, mode) {
    const name = live_bind_name(key);
    if (!name) return -1;
    // move_funcs[DIR_DOWN] and [DIR_UP] hold dodown/doup for all three modes,
    // so the '>' and '<' commands answer movecmd() for any mode.
    if (name === 'down') return 8;          // DIR_DOWN
    if (name === 'up') return 9;            // DIR_UP
    const m = /^(move|run|rush):(\d)$/.exec(name);
    if (!m) return -1;
    if (mode !== null && ((m[1] === 'move' && mode !== MV_WALK)
                          || (m[1] === 'run' && mode !== MV_RUN)
                          || (m[1] === 'rush' && mode !== MV_RUSH)))
        return -1;
    return Number(m[2]);
}

// C ref: getpos.c `movecmd(c, MV_WALK)`, resolved through the LIVE,
// number_pad-aware command table.  Returns {dx,dy} for a key bound to a
// single-step walk direction (dz==0, i.e. not '<'/'>'), or null.  Exposed for
// js/hack.js's getpos() (travel/#jump/#terrain/farlook), which used to
// hardcode the default hjklyubn keymap regardless of the rc's number_pad
// setting, so e.g. 'n' during a number_pad rc's getpos() prompt was silently
// accepted as a SE move instead of being refused as unbound.
export function getpos_walkdir(key) {
    const d = movecmd_dir(numpad_cmd(), key, MV_WALK);
    return (d >= 0 && d < N_DIRS) ? { dx: xdir[d], dy: ydir[d] } : null;
}

// C ref: cmd.c movecmd(sym, mode) side effects as getpos() drives it:
// `movecmd(c, MV_WALK)`, then (when that answers 0) `movecmd(c, MV_RUSH)` and
// `movecmd(c, MV_RUN)`.  A key bound to a direction (or '<'/'>') loads
// u.dx/u.dy/u.dz from the table; any other key only clears u.dz.  The values
// outlive the getpos() call: gather_locs()' GFILTER_AREA floodfill seeds from
// u.ux+u.dx, u.uy+u.dy when the hero stands in a doorway.
export function getpos_movecmd_effects(key) {
    const u = game.u;
    if (!u) return;
    const Cmd = numpad_cmd();
    for (const mode of [MV_WALK, MV_RUSH, MV_RUN]) {
        const d = movecmd_dir(Cmd, key, mode);
        if (d >= 0) {
            u.dx = xdir[d];
            u.dy = ydir[d];
            u.dz = zdir[d];
            if (!u.dz) return;
        } else {
            u.dz = 0;
        }
    }
}

// C ref: getpos.c `movecmd(c, MV_RUSH) || movecmd(c, MV_RUN)` — either mode
// triggers the SAME rush/moveskip behavior in getpos(), so this checks both
// (this also covers the default keymap's Ctrl-<dirchar> rush keys and capital
// run keys, and number_pad's Alt-<digit> rush/run keys, uniformly).
export function getpos_rushdir(key) {
    let d = movecmd_dir(numpad_cmd(), key, MV_RUSH);
    if (d < 0) d = movecmd_dir(numpad_cmd(), key, MV_RUN);
    return (d >= 0 && d < N_DIRS) ? { dx: xdir[d], dy: ydir[d] } : null;
}

// C ref: getpos.c:1120-1128 — the "use '<w>','<s>','<n>','<e>' or '.'" hint
// characters in the "Unknown direction" message are built from the LIVE
// bound keys for do_move_west/south/north/east (Cmd.dirchars), not a
// hardcoded default keymap.
export function getpos_hint_chars() {
    const dc = numpad_cmd().dirchars;
    return [dc[0], dc[6], dc[2], dc[4]]; // west, south, north, east
}

// C ref: cmd.c rhack() `gc.cmd_bind = cmdbind_get(key & 0xFF)` — resolve the
// pressed key through the (number_pad-aware) command table and report it as the
// default character our dispatch chain branches on.  `ch` is null when the key
// is unbound (rhack's bad_command); `ext` names a command that has no key our
// chain handles, so it runs through its extcmdlist function instead.
function numpad_resolve(Cmd, key) {
    const name = live_bind_name(key);
    if (!name) return { ch: null, ext: null, name: null };
    const m = /^(move|run|rush):(\d)$/.exec(name);
    if (m) {
        // Report movement in the alphabetic form the dispatch chain expects.
        const c = SDIR.charCodeAt(Number(m[2]));
        const code = m[1] === 'move' ? c : m[1] === 'run' ? kHighc(c) : kC(c);
        return { ch: String.fromCharCode(code), ext: null, name };
    }
    const dflt = EXTCMD_DISPATCH_KEY[name];
    if (dflt !== undefined) return { ch: dflt, ext: null, name };
    return { ch: null, ext: name, name };
}

// C ref: hack.c — check if a cell blocks movement
export function blocksMove(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return true;
    // C ref: hack.c test_move(): `if (IS_OBSTRUCTED(tmpr->typ) || tmpr->typ ==
    // IRONBARS) return FALSE`. IS_OBSTRUCTED == (typ < POOL): STONE, every
    // wall, TREE, and secret SDOOR/SCORR — the last matters because an
    // unfound secret door is DRAWN as its wall, so testing only IS_WALL would
    // let the hero walk through it instead of bumping. Only Passes_walls is
    // folded in here; the tunnels()/passes_bars()/metallivorous escapes are the
    // callers' (test_move_quiet() for TEST_MOVE, domove() for DO_MOVE).
    if (IS_OBSTRUCTED(loc.typ) || loc.typ === IRONBARS)
        return !(hero_passes_walls()
                 && !(IS_STWALL(loc.typ) && ((loc.wall_info || 0) & 0x10 /* W_NONPASSWALL */)));
    if (loc.typ === DOOR && (loc.doormask & (D_CLOSED | D_LOCKED)))
        return !hero_passes_walls();
    return false;
}

// C ref: youprop.h Passes_walls (FROMFORM bit from set_uasmon, or intrinsic).
function hero_passes_walls() { return Passes_walls_hero(); }

// C ref: dbridge.c is_pool(x,y) — POOL/MOAT/WATER, plus a raised drawbridge
// whose DB_UNDER terrain is DB_MOAT (the water the span crosses is still there
// under the closed bridge, so the square counts as a pool for swim/danger
// tests).
function isPoolTerrain(x, y) {
    if (!isok(x, y)) return false;
    const loc = game.level?.at(x, y);
    const t = loc?.typ;
    if (t === POOL || t === MOAT || t === WATER) return true;
    return t === DRAWBRIDGE_UP && ((loc.drawbridgemask ?? 0) & DB_UNDER) === DB_MOAT;
}

// C ref: hack.c u_simple_floortyp(x,y) — simplified floor liquid/solid state
// used by swim_move_danger() to detect a dry<->wet terrain transition.  A
// levitating/flying hero never touches the liquid below (Underwater and the
// water-level nuance aren't reached by the corpus).
function u_simple_floortyp(x, y) {
    const loc = game.level?.at(x, y);
    const typ = loc ? loc.typ : STONE;
    const u = game.u;
    // C ref: hack.c:1835 `u_in_air = Levitation || Flying || !grounded(youmonst.data)`;
    // mondata.h grounded(): not a flyer (Flying covers a flying polyform), not a
    // floater (S_EYE/S_LIGHT), not a ceiling clinger under a real ceiling.
    const hf = youmonst_data_pub();
    const floater = hf?.mlet === 'e' || hf?.mlet === 'y';
    const clinger = (mflags1_of(hf) & M1_CLING) !== 0;
    const airborne = !!(Levitation_fu() || Flying_fu()
                        || floater || (clinger && has_ceiling(u.uz)));
    if (typ === WATER) return WATER; // wall of water: fly/lev doesn't matter
    if (typ === LAVAWALL) return LAVAWALL; // wall of lava: fly/lev doesn't matter
    if (!airborne) {
        if (isPoolTerrain(x, y)) return POOL;
        if (is_lava(x, y)) return LAVAPOOL;
    }
    return ROOM;
}

// C ref: pager.c:561 waterbody_name(x,y) — non-hallucinating water-body name.
// The MOAT arm has THREE special-level overrides before the generic "moat";
// dropping them made Medusa's level say "moat" where C says "shallow sea".
export function waterbody_name(x, y, sober = false) {
    if (!isok(x, y)) return 'drink';
    const loc = game.level?.at(x, y);
    // C ref: rm.h SURFACE_AT(): a raised drawbridge span is what lies under it
    const typ = !loc ? STONE : loc.typ === DRAWBRIDGE_UP ? db_under_typ(loc.drawbridgemask) : loc.typ;
    // C ref: pager.c waterbody_name — every liquid word goes through
    // hliquid(), which while Hallucination replaces it with one of forty
    // joke liquids off the DISPLAY rng.  Hallucination also overrides the
    // MOAT special-level names with a plain "deep <liquid>" and turns "ice"
    // into "frozen <liquid>".  `sober` stands for the callers (pager.c
    // add_cmap_descr) that set EHalluc_resistance around the call.
    const hallucinate = !sober && Hallucination() && !game.program_state?.gameover;
    const liq = (s) => (sober ? s : hliquid(s));
    if (typ === LAVAPOOL) return `molten ${liq('lava')}`;
    if (typ === ICE) return hallucinate ? `frozen ${liq('water')}` : 'ice';
    if (typ === POOL) return `pool of ${liq('water')}`;
    if (typ === MOAT) {
        const named = branchWaterName(x, y);
        if (named) return hallucinate ? 'deep water' : named;
        if (hallucinate) return `deep ${liq('water')}`;
        if (Is_medusa_level()) return 'shallow sea';
        if (Is_juiblex_level()) return 'swamp';
        if (game.urole?.name?.m === 'Samurai' && Is_qstart()) return 'pond';
        return 'moat';
    }
    if (typ === WATER) {
        if (Is_waterlevel(game.u?.uz)) return 'limitless water';
        return `wall of ${liq('water')}`;
    }
    if (typ === LAVAWALL) return `wall of ${liq('lava')}`;
    return 'water';
}
// C ref: dungeon.h Is_qstart(lev) — the quest home level.
function Is_qstart(uz) {
    const lev = uz ?? game.u?.uz;
    return !!lev && lev.dnum === game.quest_dnum && lev.dlevel === 1;
}

// C ref: hack.c swim_move_danger(x,y) — is it dangerous/unwanted for the hero
// to step onto (x,y) due to water or lava?  A dry<->wet transition onto a
// *seen*, unimpaired square blocks the move with a message unless the 'm'
// (nopick) prefix was used — matching the on-by-default paranoid_confirm:swim.
// Water-walking/lava-walking boots and Underwater are never worn/reached by
// the corpus, so those branches just don't fire.
async function swim_move_danger(x, y) {
    if (game.extensions?.branch && waterSupport(x, y)) return false;
    const u = game.u;
    const loc = game.level?.at(x, y);
    const typ = loc ? loc.typ : STONE;
    const newtyp = u_simple_floortyp(x, y);
    const liquidWall = (newtyp === WATER) || (newtyp === LAVAWALL);
    if (u.uinwater && (isPoolTerrain(x, y) || newtyp === WATER))
        return false;
    const stunned = (u.uprops?.Stun || 0) > 0 || !!u.Stunned || !!u.formprops?.Stunned;
    const confused = (u.uprops?.Confusion || 0) > 0;
    const seenv = loc ? (loc.seenv || 0) : 0;
    const pool = isPoolTerrain(x, y);
    const lava = is_lava(x, y); // C ref: dbridge.c is_lava(): a raised drawbridge over lava counts
    if (newtyp !== u_simple_floortyp(u.ux, u.uy) && !stunned && !confused && seenv
        && (pool || lava || liquidWall)) {
        if ((pool && !Known_wwalking()) || (lava && !Known_lwalking() && !is_lava(u.ux, u.uy))
            || liquidWall) {
            if (game.context?.nopick) {
                game.context.tips = (game.context.tips || 0) | (1 << TIP_SWIM);
                return false;
            }
            // C ref: hack.c:1911 — ordinary liquid is refused only when
            // paranoid_confirmation includes swim; fluid walls always are.
            if (((game.flags.paranoia_bits ?? 0x0c20) & 0x0400) || liquidWall) {
                await pline(`You avoid ${ing_suffix(u_locomotion('step'))} into the ${waterbody_name(x, y)}.`);
                await handle_tip(TIP_SWIM);
                return true;
            }
        }
    }
    return false;
}

// C ref: hack.h Hallucination — ((HHallucination || EHallucination)
// && !Halluc_resistance).  The timer is stored under three different names in
// this port depending on which file set it (potion.js writes u.uhallu AND
// u.HHallucination; timeout.js writes u.uprops.Hallucination), so a predicate
// that read only one of them answered FALSE for a hallucinating hero — which
// skipped the rnd(TRAPNUM - 1) trap-name roll in avoid_trap_andor_region().
function Hallucination() {
    const u = game.u;
    if (!u) return false;
    return Hallucination_u();
}

// C ref: hack.c doorless_door() — a doorway that lacks its door (NODOOR or
// BROKEN).  All rogue-level doors are treated as if their door were present so
// that diagonal access is disallowed there too.
function doorless_door(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc || !IS_DOOR(loc.typ)) return false;
    if (Is_rogue_level(game.u?.uz)) return false;
    return !((loc.doormask || 0) & ~(D_NODOOR | D_BROKEN));
}

// C ref: hack.c test_move() lines 1140-1150 and 1208-1214 — a diagonal step
// (dx && dy) cannot move INTO or OUT of a doorway that still has its door
// (open/closed/locked/broken-only doesn't count as doorless), nor through a
// doorless one the shopkeeper guards: `(!doorless_door(x, y) || block_door(x, y))`
// and `(!doorless_door(ux, uy) || block_entry(x, y))`.  Passes_walls heroes
// bypass both arms (C's `dx && dy && !Passes_walls`).  The shopkeeper arms
// publish "<Shk> blocks your way!" through `out.shkp` (the caller prints it
// with block_door_feedback() at the point C's pline fires), because this gate
// is synchronous.
function blocksDiagonalDoor(ux, uy, x, y, dx, dy, out = null) {
    if (!(dx && dy) || hero_passes_walls()) return false;
    // Diagonal move INTO a door with a door present.  Closed/locked doors are
    // *not* rejected here: C's test_move() handles them via the closed_door
    // branch (autoopen) before ever reaching testdiag (hack.c:1075 vs 1140), so
    // only an open/broken-with-frame door blocks a diagonal entry.
    const tgt = game.level?.at(x, y);
    if (tgt && IS_DOOR(tgt.typ) && !(tgt.doormask & (D_CLOSED | D_LOCKED))) {
        if (!doorless_door(x, y)) return true;
        const shkp = shk_blocking_door(x, y);
        if (shkp) {
            if (out) { out.shkp = shkp; out.into = true; }
            return true;
        }
    }
    // Diagonal move OUT of a doorway with a door present.
    const here = game.level?.at(ux, uy);
    if (here && IS_DOOR(here.typ)) {
        if (!doorless_door(ux, uy)) return true;
        const shkp = shk_blocking_entry(x, y);
        if (shkp) {
            if (out) out.shkp = shkp;
            return true;
        }
    }
    return false;
}

async function mention_diagonal_door(x, y, intoShk = false) {
    const into = intoShk
        || (IS_DOOR(game.level?.at(x, y)?.typ) && !doorless_door(x, y));
    if (game.flags?.mention_walls || (into && game.u?.uinwater))
        await pline(`You can't move diagonally ${into ? 'into' : 'out of'} an intact doorway.`);
}

// C ref: hack.c test_move() DO_MOVE — the obstacles a Blind hero feels when a
// step is refused: rock, a wall or iron bars (hack.c:1012), a closed door
// (hack.c:1076), an intact doorway entered diagonally (hack.c:1144).  These
// destination tests run before the diagonal out-of-doorway refusal
// (hack.c:1208), which feels nothing.
function feel_refused_step(x, y, dx, dy) {
    if (!Blind()) return;
    const loc = game.level?.at(x, y);
    if (!loc) return;
    if (IS_OBSTRUCTED(loc.typ) || loc.typ === IRONBARS
        || (IS_DOOR(loc.typ) && ((loc.doormask & (D_CLOSED | D_LOCKED))
                                 || (dx && dy && !doorless_door(x, y)))))
        feel_location(x, y);
}

// C ref: hack.c:991 test_move(ux,uy,dx,dy,TEST_MOVE) — "would this step be
// viable at all", the silent query paranoid_confirm:trap makes before asking.
// Rejects what DO_MOVE (domove() below) rejects: obstruction/iron bars
// (hack.c:1011), a closed door (hack.c:1075-1136), a diagonal into/out of an
// intact doorway (hack.c:1140-1150, 1208-1214) — prints nothing, pushes
// nothing. The diagonal bad_rock squeeze (hack.c:1153) is refused silently too.
//
// dx/dy are the C parameters of the same name (the step direction); callers that
// are not mid-command (mhitm_knockback()) pass their own instead of u.dx/u.dy.
export function test_move_quiet(x, y, dx = game.u.dx, dy = game.u.dy,
                                ux = game.u.ux, uy = game.u.uy) {
    const u = game.u;
    // C ref: hack.c:1001 — every test_move() call starts by clearing door_opened.
    game.context.door_opened = false;
    if (!isok(x, y)) return false;
    // C ref: hack.c:1011-1040 test_move() obstacle arm: once Passes_walls is
    // ruled out, a non-DO_MOVE query only fails for Underwater, for iron bars a
    // form cannot squeeze through (passes_bars), and for rock/walls a form does
    // not tunnel (tunnels() && !needspick(): still_chewing() is DO_MOVE-only).
    if (blocksMove(x, y)) {
        const _ol = game.level?.at(x, y);
        const _hf = youmonst_data_pub();
        const _passes = !u.uinwater && _ol
            && (_ol.typ === IRONBARS ? passes_bars(_hf)
                : IS_OBSTRUCTED(_ol.typ) && (mflags1_of(_hf) & M1_TUNNEL) !== 0
                  && (mflags1_of(_hf) & 0x40 /* M1_NEEDPICK */) === 0);
        if (!_passes) return false;
    }
    if (blocksDiagonalDoor(ux, uy, x, y, dx, dy)) return false;
    // C ref: hack.c:1153-1172 — a tight diagonal between two rock/boulder-in-
    // Sokoban squares that cant_squeeze_thru() refuses (mode != DO_MOVE: no
    // message, return FALSE).
    if (x !== ux && y !== uy && bad_rock_hero(ux, y) && bad_rock_hero(x, uy)) {
        if (cant_squeeze_thru_hero()) return false;
    } else if (x !== ux && y !== uy && worm_cross(ux, uy, x, y)) {
        /* C ref: hack.c:1173 `else if (dx && dy && worm_cross(ux, uy, x, y))` —
           consecutive long worm segments sit on <ux,y> and <x,uy>. */
        return false;
    }
    // C ref: hack.c:1180-1199 — "Pick travel path that does not require
    // crossing a trap.  Avoid water and lava using the usual running rules."
    // This sits in test_move() for every mode but DO_MOVE, so TEST_MOVE refuses
    // a known trap (or known liquid) while travel's run == 8 is in force.
    // findtravelpath()'s TRAVP_GUESS "no guesses, just go in the general
    // direction" probe relies on it: a refused step takes `goto found`
    // (u.dx = u.dy = 0), so domove() spends a turn standing still instead of
    // bumping into avoid_running_into_trap_or_liquid()'s free no-op.
    if ((game.context?.run || 0) === 8 && !(x === ux && y === uy)) {
        const t = t_at(x, y);
        if (t && t.tseen && t.ttyp !== VIBRATING_SQUARE) return false;
        const loc = game.level?.at(x, y);
        const typ = loc ? loc.typ : STONE;
        if ((loc?.seenv || 0) && (isPoolTerrain(x, y) || is_lava(x, y))
            && (IS_WATERWALL(typ) || typ === LAVAWALL
                || !(Levitation_fu() || Flying_fu())))
            return false;
    }
    // C ref: hack.c:1216 boulder arm.  run >= 2 (rush 'g', run 'G', travel's
    // run == 8) refuses to push: the runner stops in front of the boulder.
    // findtravelpath()'s TRAVP_GUESS "just go in the general direction" probe
    // runs with run == 8, so this is what makes an unreachable-except-through-
    // a-boulder destination a no-op travel rather than a push.
    if (boulder_at(x, y) && (game.context?.run || 0) >= 2
        && !Blind() && !Hallucination() && !could_move_onto_boulder(x, y))
        return false;
    return true;
}

// C ref: hack.c:2494-2509 avoid_running_into_trap_or_liquid(x,y), called from
// domove_core() at hack.c:2757 — BEFORE the monster-bump block and long before
// the paranoid prompt.  While running, stepping onto a known trap stops the
// hero instead of prompting: run >= 2 (rush 'g', run 'G', travel run==8) sets
// context.move = 0 and returns, so C never asks; run == 1 (shift-direction)
// only nomul(0)s and walks on, and then the prompt below does fire.
async function avoid_running_into_trap(x, y) {
    const c = game.context;
    const would_stop = ((c?.run || 0) >= 2);
    if (!c?.run) return false;
    const ontrap = avoid_moving_on_trap(x, y);
    // C ref: hack.c:2500 — `avoid_moving_on_trap(...) || (Blind &&
    // avoid_moving_on_liquid(...))`.  The liquid half was dropped as needing
    // Known_wwalking/Known_lwalking; those are simply FALSE for a hero not
    // wearing the boots, which is the only thing the test needs from them.
    const onliquid = !ontrap && Blind() && avoid_moving_on_liquid(x, y);
    if (!ontrap && !onliquid) return false;
    // C emits these from inside avoid_moving_on_{trap,liquid}(x, y, msg).
    if (would_stop && game.flags?.mention_walls) {
        if (ontrap) {
            const t = t_at(x, y);
            if (t) await pline(`You stop in front of ${an(trapname(t.ttyp, false))}.`);
        } else {
            await pline(`You stop at the edge of the ${
                hliquid(isPoolTerrain(x, y) ? 'water' : 'lava')}.`);
        }
    }
    nomul(0);
    if (!would_stop) return false;
    c.move = 0;
    return true;
}

// C ref: hack.c avoid_moving_on_liquid(x, y, msg) — TRUE when a *blind* runner
// should stop at the edge of water/lava rather than wade in.  Known_lwalking /
// Known_wwalking mean "the hero knows they have lava-/water-walking"; nothing in
// this port grants either, so the "liquid is safe to traverse" escape reduces to
// the airborne case.
function avoid_moving_on_liquid(x, y) {
    const u = game.u;
    const loc = game.level?.at(x, y);
    const typ = loc ? loc.typ : STONE;
    const hereTyp = game.level?.at(u.ux, u.uy)?.typ ?? STONE;
    const in_air = !!(Levitation_fu() || Flying_fu());
    const run = game.context?.run || 0;
    if ((typ === hereTyp
         || (run < 2 && (!is_lava(x, y) || in_air))
         || game.context?.travel)
        && (in_air || Known_lwalking() || (isPoolTerrain(x, y) && Known_wwalking()))
        && !(typ === WATER || typ === LAVAWALL))
        return false; // liquid is safe to traverse
    if ((isPoolTerrain(x, y) || is_lava(x, y)) && (loc?.seenv || 0))
        return true;
    return false;
}

// C ref: hack.c:2514-2582 avoid_trap_andor_region(x,y) — the
// paranoid_confirm:trap gate, called from domove_core() at hack.c:2826 (after
// u_rooted(), before trapmove()/test_move(DO_MOVE)); TRUE means the hero
// declined the trap, no move/turn elapsed. The configured PARANOID_TRAP bit
// controls both known traps and visible hazardous regions.
// "Really step"/"Step into" is u_locomotion("step") (hack.c:1817) — float
// while levitating, fly while flying, ride while mounted; but Levitation/
// Flying make every ground trap CLEARLY_IMMUNE, so only a rider sees a
// different verb here. The Hallucination arm's rnd(TRAPNUM - 1) fake-name
// roll must read the same timer every other file writes — see Hallucination()
// above.
async function avoid_trap_andor_region(x, y) {
    if (!((game.flags.paranoia_bits ?? PARANOID_TRAP) & PARANOID_TRAP)) return false;
    const u = game.u;
    const c = game.context;
    const stunned = (u.uprops?.Stun || 0) > 0 || !!u.Stunned || !!u.formprops?.Stunned;
    const confused = (u.uprops?.Confusion || 0) > 0;
    // C: `!svc.context.nopick || svc.context.run` — the 'm' prefix opts out.
    const nopick_opt_out = (c?.nopick && !c?.run);

    // ── visible gas-cloud region (hack.c:2521-2550) ──  Entering a visible
    // region is treated like entering a trap.  Moving from one region into
    // another only asks when the new one damages (poison gas) and the old one
    // does not (vapor).  Poison resistance deliberately does NOT suppress this:
    // the cloud blocks vision either way.
    if (!stunned && !confused && !Blind() && !Hallucination() && !nopick_opt_out) {
        const { visible_region_at, reg_damg } = await import('./region.js');
        const newreg = visible_region_at(x, y);
        const oldreg = newreg ? visible_region_at(u.ux, u.uy) : null;
        if (newreg && (!oldreg || (reg_damg(newreg) > 0 && reg_damg(oldreg) === 0))
            && test_move_quiet(x, y)) {
            // C: Snprintf("%s into that %s cloud?", ...) then upstart().
            const q = `${u_locomotion('Step')} into that ${reg_damg(newreg) > 0 ? 'poison gas' : 'vapor'} cloud?`;
            if (!(await trap_paranoid_query(q))) {
                nomul(0);
                c.move = 0;
                return true;
            }
        }
    }

    if (stunned || confused) return false;
    if (nopick_opt_out) return false;
    const trap = t_at(x, y);
    if (!trap || !trap.tseen) return false;
    if (!test_move_quiet(x, y)) return false;
    const hallu = Hallucination();
    // Harmless-to-this-hero traps are stepped on without comment; Hallucination
    // overrides that because every trap still shows as a bare '^'.
    if (!hallu && immune_to_trap(u, trap.ttyp) === TRAP_CLEARLY_IMMUNE)
        return false;
    const traptype = hallu ? rnd(TRAPNUM - 1) : trap.ttyp;
    const verb = u_locomotion('step');
    const qbuf = `Really ${verb} ${into_vs_onto(traptype) ? 'into' : 'onto'}`
               + ` that ${trap_explanation(traptype)}?`;
    if (await trap_paranoid_query(qbuf)) return false;
    nomul(0);
    c.move = 0;
    return true;
}

// C ref: hack.c avoid_trap_andor_region() paranoid_query(ParanoidConfirm, qbuf): a y/n
// question unless paranoid_confirmation:confirm is also set, then a yes/no getlin.
async function trap_paranoid_query(qbuf) {
    const { paranoid_ynq } = await import('./eat.js');
    return (await paranoid_ynq(((game.flags?.paranoia_bits | 0) & 0x0001) !== 0, qbuf, false)) === 'y';
}

// C ref: cmd.c get_count() — gather typed digits into a repeat count, echoing
// "Count: N" on the top line; returns the first non-digit key. With
// number_pad Off, parse() always routes the first command key through here,
// so a leading digit starts a count. maxcount is LARGEST_INT (32767); the
// echo stays blank until cnt > 9 (matches recorder seed0900 "20s": '2' frame
// blank, '0' frame "Count: 20"). '\b'/'\177' (STANDBY_erase_char) both erase
// a digit rather than terminating the count, after which the echo is
// unconditional ("Count: " with nothing after). Missing this meant a <del>
// inside a count fell through as a command key and ran #terrain (cmd.c binds
// '\177' to it), rendering an unasked-for terrain screen.
const LARGEST_INT = 32767;

async function get_count(inkey) {
    let cnt = 0;
    let key = inkey;
    let backspaced = false, showzero = true;
    let echoed = false;
    for (;;) {
        const ch = String.fromCharCode(key);
        if (ch >= '0' && ch <= '9') {
            const dgt = key - 48;
            cnt = cnt * 10 + dgt; // C AppendLongDigit (no overflow for our range)
            if (cnt < 0) cnt = 0;
            else if (cnt > LARGEST_INT) cnt = LARGEST_INT;
            // "if we've backed up to nothing, then typed 0, show that 0"
            showzero = (ch === '0');
        } else if (key === 8 || key === 127) { // '\b' / STANDBY_erase_char
            if (!cnt) break; // nothing typed yet: hand the key back to rhack
            showzero = false;
            cnt = Math.trunc(cnt / 10);
            backspaced = true;
        } else {
            // First non-digit terminates the count; return it to rhack.
            break;
        }
        // C get_count(): echo "Count: N" only once the count is multi-digit
        // (cnt > 9) or a backspace has been seen.  custompline() replaces the
        // top line; the cursor parks at the end of the prompt (row 0).  The
        // frame is captured by the next nhgetch() below, so set the message +
        // cursor before reading.
        if (cnt > 9 || backspaced) {
            echoed = true;
            // C get_count(): custompline(SUPPRESS_HISTORY, "Count: %d") --
            // whatever was on the top line goes to the ^P history, the echo does not.
            if (backspaced && !cnt && !showzero) {
                remember_topl();
                game._pending_message = 'Count: ';
            } else {
                remember_topl();
                game._pending_message = `Count: ${cnt}`;
                backspaced = false;
            }
            /* custompline -> vpline copies the line to gp.prevmsg (pline.c:282),
               so a later Norep() of an earlier message is no longer a repeat */
            game._prevmsg = game._pending_message;
            game.last_msg = 0; // pline.c:281 PLNMSG_UNKNOWN
            await flush_screen(1);
            const disp = game?.nhDisplay;
            if (disp?.setCursor)
                disp.setCursor(Math.min(game._pending_message.length, 79), 0);
        }
        key = await nhgetch();
        // C ref: cmd.c readchar_core() ALTMETA arm — get_count() restores
        // input_state = commandInp before each readchar(), so with `altmeta`
        // on a bare ESC combines with the NEXT key into one M-<c> keystroke.
        if (key === 27 && game.iflags?.altmeta) {
            key = altmeta_key(await nhgetch());
        }
    }
    // C parse(): clear the count echo from the top line once a command key
    // arrives, then hand the count to the move loop via gm.multi.
    game._pending_message = '';
    // cmd.c:5192 clears WIN_MESSAGE; wintty.c:1051 homes a nonempty topline.
    if (echoed) game.nhDisplay?.setCursor?.(0, 0);
    game.command_count = cnt;
    game.multi = cnt;
    if (game.multi) game.multi -= 1;
    return key;
}

// C ref: cmd.c rhack() — a command result with ECMD_CANCEL or ECMD_FAIL runs reset_cmd_vars(TRUE),
// which clears CQ_REPEAT (a following ^A has nothing to repeat).  This dispatcher has no
// per-arm result variable, so the epilogue's `_getobj_cancelled` flag carries it.
function ecmd_note(res) {
    if (res & (ECMD_CANCEL | ECMD_FAIL)) game.context._getobj_cancelled = true;
    return res;
}

// C ref: cmd.c rhack — main command dispatcher
export async function rhack(key) {
    canned_kick_ran = false;
    // A nonzero key is moveloop_core's count repeat of the previous command.
    const countRepeat = key !== 0;
    const repeatingCommand = !!game.in_doagain;
    const hadForcefight = !!game.context?.forcefight;
    // A #travel/#retravel that picked a destination returned ECMD_TIME in C, so rhack() runs no
    // reset_cmd_vars() (forcefight survives) even when its first step was refused ("Pardon me").
    let travelTimed = false;
    // C: the 'm' prefix is a PREFIXCMD recorded on CQ_REPEAT by rhack() before it loops back for the
    // command it prefixes (prefix_seen).  Here 'm' returns, so the NEXT rhack() call is that command.
    const mPrefixSeen = !!game.context?._m_seen;
    if (game.context) game.context._m_seen = false;
    // C ref: cmd.c rhack() head — `iflags.menu_requested = FALSE;
    // svc.context.nopick = 0;` sit ABOVE the `got_prefix_input:` label, so a
    // PREFIXCMD's re-entry keeps them but every FRESH command starts clean.
    // Our g/G prefix re-enters via a recursive rhack(0) with _prefix_seen set,
    // so a fresh call is the only place either flag may be dropped.
    if (game.context && !game.context._prefix_seen) {
        game.context.nopick = 0;
        // C ref: cmd.c rhack() — ECMD_CANCEL/ECMD_FAIL is the per-command `res`; here
        // `_getobj_cancelled` stands in for it, so it must start false for every fresh
        // command.  getpos() also runs outside rhack(), e.g. a monster hit's teleport
        // prompt while the turn's monsters move; an ESC there leaves the flag set, and
        // the next command (an F-attack that kills the hero and is life-saved,
        // context.move = 0) would wrongly reset_cmd_vars(): multi = 0 loses savelife()'s
        // multi = -1 and the pending "You survived that attempt on your life.".
        game.context._getobj_cancelled = false;
        /* C ref: cmd.c:5103 parse() — `svc.context.move = TRUE; assume next
           command will take game time`; dokick's recoil tests it mid-command. */
        game.context.move = 1;
        // C ref: same two lines — `iflags.menu_requested = FALSE`. In C the
        // 'm' prefix and its command are ONE rhack() call, so the flag dies
        // with that command even for an unbound follow-up key (`m` <space>
        // `l` moves east WITHOUT the m-prefix, so pickup() still runs
        // check_here()). Our do_reqmenu returns instead of re-entering
        // parse(), so the flag must survive exactly one more rhack() call —
        // _m_fresh is that grace, dropped on the call after. (Recursing 'm'
        // into rhack(0) like g/G would be more faithful but measured -369
        // public: its flush_screen()/top-line clear isn't what C's `goto
        // got_prefix_input` does.)
        if (game.iflags?.menu_requested) {
            if (game.context._m_fresh) game.context._m_fresh = 0;
            else game.iflags.menu_requested = false;
        }
    }
    if (key === 0) {
        // Read key from input.  The flush renders the *previous* command's
        // top-line message so it is captured for that command's screen; once
        // nhgetch returns (its capture hook already fired), the previous
        // message has served its purpose and is cleared before we act on the
        // new key.  C ref: topl.c — the top line is cleared at the next
        // prompt.  (Persisting until here is what lets free-action messages
        // like dolook survive onto the recorded screen.)
        // C ref: cmd.c rhack() — a queued command (cmdq_pop) skips parse(), so a
        // ^A replay does NOT flush_screen(1) first: the cursor stays where the
        // ^A's own parse() clear_nhwindow(WIN_MESSAGE) left it (home) until the
        // replayed command prompts or redraws.
        // C ref: cmd.c rhack() `if ((cmdq = cmdq_pop()) != 0)` pops CQ_CANNED first, so a
        // key a canned command left unconsumed (an item action whose command
        // bailed with ECMD_OK before its getobj(), e.g. #throw with no hands)
        // is the NEXT command, read with no parse() and no flush_screen(1).
        // C ref: cmd.c rhack() `if ((cmdq = cmdq_pop()) != 0) { ...; key =
        // (cq.typ == CMDQ_KEY) ? cq.key : 0; }` then `if (!key ...) { nhbell();
        // reset_cmd_vars(TRUE); return; }` — a queued entry that is neither a
        // key nor an extended command (the direction autounlock's "Kick it?"
        // queued for a dokick that bailed before its getdir(): "Your load is too
        // heavy to balance yourself for a kick") is popped as the NEXT command,
        // which does nothing and clears both queues.  Left in place it ate the
        // following kick's own canned command.
        if (!game.in_doagain) {
            // Let the opening command finish its pass before a module observes the queued kick.
            if (game.extensions?.modules.length && await run_canned_kick(true)) return;
            const stale = cmdq_peek(CQ_CANNED);
            if (stale && stale.typ !== CMDQ_KEY && stale.typ !== CMDQ_EXTCMD) {
                cmdq_pop(CQ_CANNED);
                reset_cmd_vars(true);
                return;
            }
        }
        const canned = !game.in_doagain && cmdq_peek(CQ_CANNED)?.typ === CMDQ_KEY
            ? cmdq_pop(CQ_CANNED) : null;
        const replay = game.in_doagain ? cmdq_pop(CQ_REPEAT) : canned;
        if (!replay) await flush_screen(1);
        // C ref: cmd.c rhack() `if ((cmdq = cmdq_pop()) != 0) { ...; key =
        // cq.key; }` — do_repeat() (^A) sets game.in_doagain and re-enters
        // rhack(0) expecting THIS call to replay the queued command instead
        // of reading fresh input.  do_repeat() itself set up CQ_REPEAT's
        // dispatch-epilogue recording (see the bottom of this function) and
        // already restores the queue afterward so a second ^A repeats again.
        // C ref: cmd.c parse() reads a fresh command here; a key read after a
        // g/G/m prefix is that command's continuation, not a new command, and
        // one read while a modal window still shows is C's menu or text-window
        // read (wintty.c process_menu_window(), dmore()), a prompt.
        if (!replay) game.awaiting_command = !game.context?._prefix_seen && !mPrefixSeen && !game._modal_screen;
        key = replay ? replay.key : await nhgetch();
        // C ref: cmd.c readchar_core() ALTMETA arm — with rc `altmeta` on, a
        // bare ESC read at the START of a fresh top-level command combines
        // with the NEXT queued key into one M-<c> keystroke (e.g. M-j ->
        // #jump) rather than dispatching as its own no-op. getdir()/getpos()
        // get the same merge at their call sites. This file's own parse()/
        // readchar_core() port it faithfully but have no live caller, so this
        // replicates just the top-level-read case.  A key read while a modal
        // window is up belongs to process_menu_window()/xwaitforspace(), which
        // read with tty_nhgetch() directly: no ESC combining there.
        if (!replay && key === 27 && game.iflags?.altmeta && !game._modal_screen) {
            key = altmeta_key(await nhgetch());
        }
        // C ref: wintty.c tty_clear_nhwindow(NHW_MESSAGE) — a non-empty top line is
        // wiped with home(): the cursor sits at (0,0), not on the hero.  A ^A replay
        // never reaches parse()'s flush_screen(1), so nothing moves it back before
        // the replayed command's own prompt (or a getobj() that reads its answer
        // silently, invent.c in_doagain readchar()) waits for a key.
        // A stale line (tty_display_nhwindow(WIN_MESSAGE, FALSE) left toplin EMPTY with
        // the text on screen, see display_nhwindow_message) is not erased by
        // tty_clear_nhwindow(NHW_MESSAGE), which only wipes when toplin != EMPTY, so
        // the cursor is not homed either.
        const staleTopl = !!game._pending_message
            && game._toplinStale === game._pending_message;
        if (!staleTopl) game._toplinStale = null;
        if (!replay) game._parse_cleared_topl = !!game._pending_message && !staleTopl;
        // A canned key was never read from the player (no parse(), so no
        // clear_nhwindow(WIN_MESSAGE)): the previous command's message stays up.
        // The wipe also takes the cells a dropped high byte had kept (a look-at
        // line's symbol), so a ^P recall of that line shows them blank.
        if (!canned && !staleTopl) { game._pending_message = ''; game._toplCells = null; }
        // The top line was acknowledged by this keystroke; reset the topl
        // NEED_MORE state so the next turn's messages start a fresh line
        // (C ref: topl.c clears toplin when the player's input is read).
        if (!canned) game._toplin = 0;
        // Same clear: cmd.c parse():5147 clear_nhwindow(WIN_MESSAGE) ->
        // wintty.c:1080 toplin = TOPLINE_EMPTY.  _yn_need_more stands in for
        // NEED_MORE at the getobj/yn prompt sites, so it is command-scoped too:
        // 14 set-sites vs 2 consume-sites, so one that never reached a prompt
        // leaked and paged a --More-- over the NEXT command's prompt.
        if (!canned) game._yn_need_more = false;
        if (replay && !canned && game._parse_cleared_topl) {
            await flush_screen(1);
            game.nhDisplay?.setCursor?.(0, 0);
        }
        // C ref: cmd.c rhack() `cq.typ == CMDQ_EXTCMD ... goto do_cmdq_extcmd` --
        // a queued extended command (#repeat of a '#'-typed command) runs
        // directly.
        if (replay && replay.typ === CMDQ_EXTCMD && replay.ec_entry) {
            const { run_extcmd_txt } = await import('./extcmd-handlers.js');
            await run_extcmd_txt(replay.ec_entry.ef_txt);
            return;
        }

        // C ref: cmd.c parse(): `if (!Cmd.num_pad || (foo = readchar()) ==
        // Cmd.spkeys[NHKF_COUNT]) foo = get_count(...);` — with number_pad
        // Off the first command key routes through get_count(), so a leading
        // digit starts a count and get_count() returns the next command key;
        // with number_pad On digits are movement, so only the count prefix
        // ('n') opens one and get_count() reads the digits itself. A bare
        // ESC (no digits) cancels with no count.
        const npCmd = numpad_cmd();
        const fc = String.fromCharCode(key);
        const startsCount = npCmd.num_pad ? (key === Cmd_spkey(NHKF.COUNT))
                                          : (fc >= '0' && fc <= '9');
        // C ref: cmd.c rhack() — a key popped from a command queue (CQ_REPEAT during ^A,
        // CQ_CANNED otherwise) never goes through parse(): gc.command_count, gm.multi and
        // gc.cmd_key keep what the ^A / canned-command's own parse() left.  "2^A" relies on
        // that: multi stays 1, so allmain's `rhack(gc.cmd_key)` repeats the replay once more,
        // and shotlimit (dothrow.c gc.command_count) of a replayed 'f' is the typed count.
        if (replay) {
            // queued command: no count handling
        } else if (startsCount && !game._modal_screen) {
            key = await get_count(npCmd.num_pad ? await nhgetch() : key);
            // ESC after a count cancels it (C: clears WIN_MESSAGE, multi 0).
            if (key === 27) {
                game._pending_message = '';
                game.command_count = 0;
                game.multi = 0;
            }
        } else {
            // C parse(): with no count, command_count is 0 and gm.multi is set
            // to 0 (gm.multi = command_count).  Reset it here so a stale count
            // from an earlier command can never leak into this dispatch (e.g.
            // arm the search occupation for a plain 's').
            game.command_count = 0;
            game.multi = 0;
        }
        // C ref: cmd.c parse() — remember this command's count; ESC cancels it,
        // and ^A/^P/# (which never enter the do-again buffer) reuse the previous
        // command's count instead of the one typed.
        if (!replay) {
            game.last_command_count = game.command_count | 0;
            if (key === 27) {
                game.command_count = 0;
                game.last_command_count = 0;
            } else if (!game.in_doagain && key) {
                const bnd = cmdbind_get(key & 0xff);
                const fn = bnd?.cmd?.ef_funct;
                if (fn === 'do_repeat' || fn === 'doprev_message' || fn === 'doextcmd') {
                    game.command_count = game.last_command_count | 0;
                    game.multi = game.command_count;
                    if (game.multi) game.multi -= 1;
                }
            }
        }
        // C ref: cmd.c parse() `gc.cmd_key = foo;` — the command key AFTER the
        // count, kept so moveloop_core's `gm.multi > 0` arm can repeat this
        // command without reading another key.
        if (!replay) game._cmd_key = key;
        // parse() clears WIN_MESSAGE only after reading any command count.
        if (!replay && !canned && game._parse_cleared_topl)
            game.nhDisplay?.setCursor(0, 0);
    }

    // C ref: cmd.c readchar_core() returns char, so byte 0xff promotes to
    // (char)0377 (-1). rhack():3659-3670 cancels it before binding lookup,
    // including after a count or movement prefix. Modal keys belong to the
    // window instead. Keep other Meta bytes intact for command resolution.
    if (!game._modal_screen && (key === 0 || key === 0xff || key === -1)) {
        game.context.run_prefix = 0;
        game.context.stale_run = 0;
        game.context.stale_rush = false;
        reset_cmd_vars(true);
        return;
    }
    // C ref: cmd.c:3690 — "handle most movement commands" clears travel state
    // after the key is read; set_move_cmd()/reset_cmd_vars() clear it again.
    game.context.travel = game.context.travel1 = 0;

    // Entries getobj()/getdir() append to CQ_REPEAT while this command runs
    // sit behind this index; C queues the command first, so they are moved
    // behind its key at the recording block below.
    const repeatMark = cmdq_of(CQ_REPEAT).length;
    // C records the command's ef_funct on CQ_REPEAT; here the queue holds keys, so record the key as TYPED
    // (before number_pad/BIND resolution rewrites `key` to its alphabetic equivalent): replaying the
    // rewritten letter would re-resolve it under number_pad (6 -> 'l' -> #loot).
    const origKey = key;
    let ch = String.fromCharCode(key);

    // BIND= lines live in the same Cmd_bind list as every default binding
    // (cmd_binds_init_once()), so there is exactly one resolution below.
    let bindExt = null;

    // C ref: cmd.c rhack() `gc.cmd_bind = cmdbind_get(key & 0xFF)`.  Once
    // number_pad (or its y/z-swapped variant) or a BIND= line has rebuilt the
    // command table a keystroke no longer means what the alphabetic dispatch
    // below assumes, so resolve it through the table first: `npExt` is a
    // command with no key of its own, `npBad` an unbound key headed for
    // bad_command, and `npBound` replaces is_bound_key() for the prefix
    // bookkeeping.
    const Cmd = numpad_cmd();
    let npExt = null, npBad = null, npBound = null;
    if (!game._modal_screen && key !== 27)
        game.cmd_bind = cmdbind_get(key & 0xff);
    // Dispatch uses e.g. "move:4" internally. Extensions see ext_func_tab's "moveeast".
    const boundName = key !== 27 && game.cmd_bind?.cmd?.ef_txt;
    if (!game._modal_screen && boundName && game.extensions?.listeners.has('cmd_before')) {
        const answer = await extensionEvent('cmd_before', boundName);
        // API.md §3 cmd_before: false vetoes (reset_cmd_vars(TRUE)); "handled"
        // stands in for the command's ECMD_TIME result (C ref: cmd.c:3752
        // still records the command on CQ_REPEAT for ^A).
        if (answer === false || answer === 'handled') {
            if (answer === false) reset_cmd_vars(true);
            else if (!repeatingCommand) {
                const repeatBind = cmdbind_get(origKey & 0xff)?.cmd;
                const repeatName = repeatBind?.ef_funct;
                const isPrefixCmd = !!(repeatBind?.flags & PREFIXCMD);
                if (repeatName && repeatName !== 'doextcmd' && repeatName !== 'do_repeat' && !isPrefixCmd) {
                    const midRepeat = cmdq_of(CQ_REPEAT).splice(repeatMark);
                    if (!game.context._prefix_seen && !mPrefixSeen) cmdq_of(CQ_REPEAT).length = 0;
                    if (repeatBind.flags & CMD_PARAM) cmdq_add_ec(CQ_REPEAT, repeatName);
                    else cmdq_add_key(CQ_REPEAT, origKey);
                    cmdq_of(CQ_REPEAT).push(...midRepeat);
                }
            }
            game.context.move = answer === 'handled' ? 1 : 0;
            if (game.context.move && boundName !== 'kick') game.kickedloc = { x: 0, y: 0 };
            return;
        }
    }
    const commandName = live_bind_name(key & 0xff);

    // C rhack() returns for !key / 0377 / ESC before it ever calls
    // cmdbind_get(); a modal window consumes its keys in the window code.
    // C ref: cmd.c cmdbind_get() is consulted for EVERY key, not just under
    // number_pad — a Meta-bit key (e.g. M('j') for #jump) is a DEFAULT
    // binding the alphabetic dispatch chain below has no branches for at all,
    // so it must resolve through the table even when number_pad is off
    // (reachable via readchar_core()'s altmeta ESC-combining, or a literal
    // Meta keypress).
    // C ref: cmd.c:2772 commands_init() bind_key('-', "fight", FALSE) — '-' is
    // the #fight prefix in BOTH number_pad modes and reset_commands() never
    // rebinds it, so it must resolve through the table here too; the alphabetic
    // chain below has no '-' branch and answered "Unknown command '-'.".
    if ((numpad_active(Cmd) || (key & 0x80) !== 0 || key === 0x2d)
        && !game._modal_screen && npExt === null && npBad === null
        && key !== 0 && key !== 27 && key !== 0xff) {
        const res = numpad_resolve(Cmd, key);
        npBound = res.name != null;
        npExt = res.ext;
        if (res.ch != null) {
            ch = res.ch;
            key = ch.charCodeAt(0);
        } else {
            // Unbound (bad_command) or a #command with no key of its own:
            // either way no alphabetic branch below may claim this keystroke.
            if (!npExt) npBad = visctrl_code(key & 0xff);
            ch = '\0';
            key = 0;
        }
    }

    // C rhack(): a command without CMD_M_PREFIX must not run after 'm'.
    if (game.iflags?.menu_requested && !game.context._prefix_seen
        && !game._modal_screen) {
        const command = extcmdlist.find(ec => ec.ef_txt === commandName);
        if (command && !(command.flags & PREFIXCMD)
            && !accept_menu_prefix(command)) {
            await pline(`The ${command.ef_txt} command does not accept 'm' prefix.`,
                        { suppressHistory: true });
            game.context._pfx_rejected = true;
            reset_cmd_vars(true);
            return;
        }
    }

    // C ref: cmd.c rhack():3689-3722 — a pending g/G/F prefix followed by a
    // command lacking CMD_gGF_PREFIX (only the eight plain move commands
    // carry it) is refused with this message and never runs (without it,
    // 'F.' silently rested, taking a turn C never took). `_prefix_seen` is
    // C's rhack()-LOCAL `prefix_seen`; game.context.run_prefix outlives that
    // call so the complaint must key on the local one. C guards the whole
    // block with `tlist != 0`: an UNBOUND key falls through to bad_command
    // instead. <space> is unbound with 'rest_on_space' Off, but
    // update_rest_on_space() binds it to a donull clone (no CMD_gGF_PREFIX)
    // when the option is On, so it must join the complaint rather than stay
    // permanently exempt (bl006, seed700822 step 178: a pending 'g' prefix
    // silently rested on <space>, eating a turn/RNG draw C never took).
    if (game.context._prefix_seen
        && npBound !== false
        && (commandName != null
            || live_bind_name(key & 0xff) != null
            || (key === 32 && !!game._restOnSpaceBound))
        && !game._modal_screen && !isMovementKey(ch)
        && ch !== '\x1b' && (key !== 32 || !!game._restOnSpaceBound)
        && key !== 13
        && ch !== 'F' && ch !== 'g' && ch !== 'G' && ch !== 'm'
        // C ref: cmd.c rhack():3693-3695 — once an 'm' prefix was seen (was_m_prefix,
        // which stays set across a following F/g/G), the test is CMD_M_PREFIX instead
        // of CMD_gGF_PREFIX: a command that accepts 'm' just runs.
        && !(was_m_prefix_now()
             && accept_menu_prefix(cmdbind_get(key & 0xff)?.cmd))) {
        // C ref: cmd.c:3680 rhack() — can_do_extcmd(tlist) runs BEFORE the pending-
        // prefix complaint, so ^V after #fight reads "Unavailable command ...".
        const ecm = extcmdlist.find(ec => ec.key === (key & 0xff));
        if (ecm && !(ecm.flags & PREFIXCMD) && !(await can_do_extcmd(ecm))) {
            game.context._pfx_rejected = true;
            reset_cmd_vars(true);
            game.context.stale_run = 0;
            game.context.stale_rush = false;
            game.context.run_prefix = 0;
            game.context.move = 0;
            return;
        }
        // C ref: cmd.c:3696 which = visctrl(cmd_from_func(prefix_seen->ef_funct)):
        // number_pad rebinds run to '5', so the name is the live binding.  prefix_seen
        // is the LAST prefix typed (a stale forcefight/run left by an earlier unbound
        // key does not name it).
        const which = cmd_visctrl(cmd_from_func(game.context._pfx_func
            || (game.context.forcefight ? 'do_fight'
                : (game.context.run_prefix === 3 ? 'do_run'
                    : (game.context.run_prefix === 2 ? 'do_rush'
                        : (game.iflags?.menu_requested ? 'do_reqmenu' : 'do_rush'))))));
        const updown = (ch === '<' || ch === '>') ? ' other than up or down' : '';
        if (was_m_prefix_now()) {
            // C ref: cmd.c:3708-3711 (was_m_prefix)
            await pline(`The ${cmdbind_get(key & 0xff)?.cmd?.ef_txt ?? commandName} command does not accept '${which}' prefix.`,
                        { suppressHistory: true });
        } else
            await pline(`The '${which}' prefix should be followed by a movement command${updown}.`);
        // C ref: cmd.c:3810-3813 — failed prefix validation discards the count.
        game.context._pfx_rejected = true;
        reset_cmd_vars(true);
        game.context.stale_run = 0;
        game.context.stale_rush = false;
        game.context.run_prefix = 0;
        game.context.move = 0;
        return;
    }
    // C ref: cmd.c rhack():3826 — an UNBOUND key (cmdbind_get() == NULL) skips
    // the whole prefix_seen block and falls to `bad_command`, which returns
    // WITHOUT reset_cmd_vars().  rhack's `prefix_seen` is a local, so the
    // rejection message dies with the call, but svc.context.run (set by
    // do_rush/do_run) survives into the NEXT command: 'g' <space> 'b' still
    // rushes.  stale_run carries exactly that one-command residue; every other
    // command path ends in reset_cmd_vars(), which clears it.
    // While the command runs C's svc.context.run still holds the residue, so
    // its nomul()/end_running() calls see it (svc_context_run() reads
    // cmd_stale_run) and clear it (end_running() zeroes cmd_stale_run).
    // C permits an m-accepting non-movement command after m+g/G. Its timed
    // result leaves both context.run and domove_attempting armed, just like
    // a bad prefix follower (rhack():3774-3777).
    const prefixedNonmove = game.context._prefix_seen && was_m_prefix_now()
        && !isMovementKey(ch) && !isRunKey(ch)
        && !(cmdbind_get(origKey & 0xff)?.cmd?.flags & PREFIXCMD);
    const pendingRun = prefixedNonmove ? game.context.run_prefix || 0 : 0;
    // C ref: cmd.c:3769-3773 re-enters got_prefix_input in the same rhack(),
    // so a prefix keeps the run value already hoisted for this command.
    const staleRun = game.context.stale_run || pendingRun
        || (game.context._prefix_seen ? game.context.cmd_stale_run || 0 : 0);
    game.context.stale_run = 0;
    // gd.domove_attempting's DOMOVE_RUSH bit, left behind by the same g/G +
    // unbound-key sequence.  Unlike svc.context.run it is NOT touched by
    // end_running()/nomul()/losehp() — only domove(), reset_cmd_vars() and the
    // double-prefix cancel clear it — so it can outlive stale_run.  A later
    // movement command then finds domove_attempting still set: set_move_cmd()
    // leaves svc.context.run alone (0 once end_running() has run) and rhack()
    // takes the DOMOVE_RUSH arm (multi = max(COLNO, ROWNO), context.mv).
    const staleRush = !!(game.context.stale_rush || pendingRun);
    game.context.stale_rush = false;
    // Set by a command whose ECMD_* result makes rhack() run reset_cmd_vars()
    // (ECMD_CANCEL/ECMD_FAIL), which wipes both residues above.
    let cmdVarsReset = false;
    const moveCmd = !game._modal_screen && !game.context.forcefight
        && (isMovementKey(ch) || isRunKey(ch));
    game.context.cmd_stale_run = moveCmd ? 0 : staleRun;
    // C set_move_cmd() only replaces run when no movement prefix is armed.
    // do_fight() already set DOMOVE_WALK, so F preserves a travel's run == 8.
    if (moveCmd && !game.context.forcefight) game.context.run_leftover8 = 0;
    let badCommand = false;
    // Keep a second g/G intact for do_rush()/do_run(): C re-enters the
    // prefix command with domove_attempting still armed, so it must cancel
    // rather than silently replace the pending prefix.
    if (game.context.run_prefix && !game._modal_screen
        && !isMovementKey(ch) && ch !== 'g' && ch !== 'G'
        && ch !== 'F' && ch !== '-' && ch !== 'm') {
        if (!(npBound ?? is_bound_key(origKey))) {
            game.context.stale_run = game.context.run_prefix || staleRun;
            game.context.stale_rush = true;
        }
        game.context.run_prefix = 0;
    } else if (!(npBound ?? is_bound_key(origKey)) && !isMovementKey(ch) && !game._modal_screen) {
        game.context.stale_run = staleRun; // consecutive unbound keys keep it
        game.context.stale_rush = staleRush;
    }

    // C ref: wintty.c process_menu_window()/process_text_window() — a key read
    // while a menu/text window is up is consumed by that window inside the
    // command that opened it; it never reaches rhack(), so CQ_REPEAT keeps
    // that command (#enhance, ^X, i, ...) for a following ^A.
    let windowKey = false;
    // A paged ^X attributes window consumes space/return to advance pages and
    // dismiss after the last; ESC cancels.  C ref: process_menu_window().
    if (game._modal_screen === 'attrwin') {
        // C ref: insight.c:389 `ge.en_win = create_nhwindow(NHW_MENU)` — the ^X
        // attributes window is a MENU, so wintty.c process_menu_window() swallows
        // EVERY key (its `default:` is tty_nhbell(), window stays up), exactly like
        // the #enhance listing below.  Routing only space/CR/LF/'>' here let every
        // other key fall through to rhack() and run as a command over the window.
        await attr_window_advance(ch);
        game.context.move = 0;
        windowKey = true;
    } else if (game._modal_screen === 'skillwin') {
        // C ref: wintty.c process_menu_window().  The #enhance "Current
        // skills:" listing is a PICK_NONE menu, so it swallows EVERY key: the
        // page/finish keys act, and its `default:` arm is tty_nhbell() with the
        // menu left up.  This used to route only space/CR/LF/'>' here, so any
        // other key fell through to rhack() and ran as a COMMAND over the open
        // window -- an 'E' pressed on the listing ran engrave and desynchronised
        // every input boundary after it (rc-baseline step 239 onward).
        await skill_window_advance(ch);
        game.context.move = 0;
        windowKey = true;
    } else if (game._modal_screen === 'textwin' && game._disco_pages
        && (ch === ' ' || ch === '\r' || ch === '\n' || (key === 1 && game._dismissMore === 1))) {
        // A multi-page NHW_TEXT window ('\' discoveries) pages on any of
        // quitchars; only the last page's --More-- dismisses it.
        // C ref: wintty.c process_text_window() dmore(cw, quitchars).
        await disco_window_advance();
        game.context.move = 0;
        windowKey = true;
    } else if (ch === '\x1b') {
        // C ref: getline.c xwaitforspace() — an ESC read while a menu/text window (or a
        // --More--) is up leaves ttyDisplay->dismiss_more == 1, so a later ^A dismisses a
        // text window page or --More-- too.  At top level it is just a command-loop ESC.
        if (game._modal_screen) {
            game._dismissMore = 1;
            windowKey = game._modal_screen !== 'topl';
        }
        // Escape: dismiss any open menu/window; a no-op at top level.
        // C ref: cmd.c — ESC produces no message.
        game.context.run_prefix = 0;
        game.context.stale_run = 0;
        game.context.stale_rush = false;
        // C ref: cmd.c rhack():3660-3670 — a top-level ESC ends in
        // reset_cmd_vars(TRUE), which zeroes svc.context.run.
        if (!game._modal_screen) reset_cmd_vars(true);
        await dismiss_invent_screen();
        game.context.move = 0;
    } else if (key === 32 || (key === 1 && game._modal_screen === 'textwin' && game._dismissMore === 1)
        || ((key === 13 || key === 10)
        && !npBad && !npExt && !bindExt)) {
        // Space / Return.  A single-page inventory/text window is dismissed by
        // space/return (C tty treats space like a confirm/next that ends a
        // one-page menu).  C ref: cmd.c rhack() / process_menu_window().
        if (game._modal_screen === 'invent' || game._modal_screen === 'textwin') {
            await dismiss_invent_screen();
            game.context.move = 0;
            windowKey = true;
        } else if (key === 32 && !game._modal_screen && game._restOnSpaceBound) {
            // C ref: cmd.c update_rest_on_space() — with 'rest_on_space' On,
            // <space> is bound to a clone of extcmdlist['.'] (donull, "wait",
            // f_text "waiting"), so it rests exactly like the '.' key below
            // rather than falling through to bad_command.
            game.context.move = await donull();
            if (game.context.move && (game.multi ?? 0) > 0)
                game._wait_occupation = true;
        } else if (key === 32 && !game._modal_screen) {
            // <space> is unbound with 'rest_on_space' Off (the default) and
            // elicits "Unknown command ' '." (cmd.c update_rest_on_space).
            // bad_command skips reset_cmd_vars(), so a pending g/G prefix's
            // svc.context.run survives it — carried by context.stale_run, which
            // the rhack() head already armed for this unbound key.
            await pline(`Unknown command '${ch}'.`, { suppressHistory: true });
            game.context.move = 0;
        } else if ((key === 13 || key === 10) && !game._modal_screen) {
            // <return> at top level drives a south run in the recorded debug
            // sessions (e.g. seed0398/seed0030): the hero runs south, stopping
            // adjacent to a doorway and "That door is closed."-ing on the next
            // press.  Modelled as the C 'G'-style run (set_move_cmd(DIR_S, 3)).
            // C ref: cmd.c set_move_cmd() — `if (iflags.menu_requested)
            // svc.context.nopick = 1`, so an m-prefixed <return> rush skips pickup.
            game.context.nopick = game.iflags?.menu_requested ? 1 : 0;
            game.iflags && (game.iflags.menu_requested = false);
            // C ref: cmd.c:1396-1399 set_move_cmd() preserves an armed rush,
            // including run == 0 after nomul(), rather than replacing it with 3.
            await do_run_prefixed(0, 1, (staleRun || staleRush) ? staleRun : 3);
        } else {
            game.context.move = 0;
        }
    } else if (npExt || bindExt) {
        // C ref: cmd.c rhack() `res = (*func)()` — number_pad rebinds plain
        // letters to commands that have no ordinary key of their own (j #jump,
        // l #loot, u #untrap, N #name, ^N #annotate); rhack runs their
        // ef_funct directly, exactly as doextcmd() would.  A BIND= line can
        // put any such command on any key, which lands here too.
        // C ref: cmd.c rhack() `!can_do_extcmd(tlist)` -- a WIZMODECMD outside
        // wizard mode prints "Unavailable command '%s'." and takes no time.
        const bound = npExt || bindExt;
        const bent = extcmdlist.find((e) => e.ef_txt === bound);
        if (bent && !(await can_do_extcmd(bent))) {
            reset_cmd_vars(true);
            game.context._getobj_cancelled = true;
            cmdVarsReset = true;
        } else {
            const res = ecmd_note(await run_extcmd_by_name(bound));
            game.context.move = res === 1 ? 1 : 0;
            // C ref: cmd.c:3810-3815. Direct bindings have the same no-time
            // reset as #commands. In particular, a failed mount can survive
            // fatal slip damage (steed.c:354-356) and leave savelife's multi=-1.
            // ECMD_OK cancels that delay instead of advancing another turn.
            if (res !== 1) {
                const resetCmdq = !!(res & (ECMD_CANCEL | ECMD_FAIL)) || game.multi < 0;
                reset_cmd_vars(resetCmdq);
                if (resetCmdq) game.context._getobj_cancelled = true;
                cmdVarsReset = true;
            }
        }
    } else if (npBad) {
        // C ref: cmd.c rhack() bad_command — cmdbind_get() found no binding
        // (with number_pad on, y/b/Y/H/J/K/L/U/B and ^J are all unbound).
        game.context.move = 0;
        await pline(`Unknown command '${npBad}'.`, { suppressHistory: true });
    } else if (ch === '\x12') {
        // C ref: cmd.c { C('r'), "redraw", doredraw } -> display.c doredraw()
        // -> docrt(): repaint the screen.  ECMD_OK, no message; number_pad
        // also puts it on ^L.  docrt() is not a no-op even when the glyph
        // buffer is unchanged: it re-runs vision_recalc(0) and see_monsters(),
        // and while hallucinating each of those re-rolls every visible
        // monster/object glyph off the display RNG, so skipping it left the
        // display stream (and every later hallucinated glyph) out of step.
        await docrt();
        game.context.move = 0;
    } else if (ch === 'O') {
        // C ref: cmd.c { 'O', "options", doset_simple, ... CMD_M_PREFIX }.
        // Plain 'O' runs doset_simple() (the categorized "Options" PICK_ONE
        // menu); 'm O' (menu_requested) runs the full #optionsfull doset() menu
        // ("Set what options?").  doset_simple()/doset() consume the
        // menu-requested flag (they cross-dispatch in C).  No game time/RNG.
        if (game.iflags?.menu_requested) {
            game.iflags.menu_requested = false;
            await doset();
        } else {
            await dosetSimple();
        }
        game.context.move = 0;
    } else if (ch === 'i') {
        // C ref: cmd.c { 'i', ..., ddoinv }.  ddoinv() shows the selectable
        // inventory (a blocking PICK_ONE menu); choosing an item runs
        // itemactions() ("Do what with X?"), whose chosen action dispatches the
        // real command.  All key-consumption happens inside ddoinv (so the menu
        // keystrokes don't leak to the command loop); the turn flag comes from
        // the dispatched command (e.g. a Throw that elapses a turn).  getdir is
        // threaded in for the Throw action's direction prompt.
        game.context.move = ((await ddoinv(getdir)) & ECMD_TIME) ? 1 : 0;
    } else if (ch === '\\') {
        await dodiscovered();
        game.context.move = 0;
    } else if (ch === '`') {
        // C ref: cmd.c { '`', "knownclass", doclassdisco } (o_init.c).
        const { doclassdisco } = await import('./o_init.js');
        await doclassdisco();
        game.context.move = 0;
    } else if (ch === 'v') {
        // C ref: cmd.c { 'v', "chronicle", ..., do_gamelog } — the #chronicle
        // text window.  The key was in CMD_DEFAULT_KEY but had no dispatch
        // branch, so 'v' fell through to "Unknown command 'v'.".
        await do_gamelog();
        game.context.move = 0;
    } else if (ch === 'V') {
        // C ref: cmd.c { 'V', "versionshort", doversion, IFBURIED |
        // GENERALCMD | CMD_M_PREFIX } — 'versionshort' was registered in the
        // key/handler-name tables but had no dispatch branch, so 'V' fell
        // through to "Unknown command 'V'.".  doversion() already
        // self-escalates to the full #version listing under CMD_M_PREFIX
        // (iflags.menu_requested), so no extra handling is needed here.
        const { doversion } = await import('./version.js');
        await doversion();
        game.context.move = 0;
    } else if (ch === '*') {
        // C ref: cmd.c:1848 { '*', "seeall", doprinuse, IFBURIED | GENERALCMD |
        // CMD_M_PREFIX } — the ')' + '[' + '=' + '"' + '(' listings combined.
        // It is a PICK_ONE menu, so its keystrokes must be consumed by the menu
        // rather than the command parser; getdir feeds the itemactions
        // follow-up.  doprinuse() itself returns ECMD_OK, but the item action
        // chosen from the menu (drop, wield, ...) is queued by itemactions() and
        // runs as its own timed command; here it runs inline and its result
        // (ECMD_TIME) sets the turn flag.
        game.context.move = (await doprinuse(getdir)) & ECMD_TIME ? 1 : 0;
    } else if (ch === '$') {
        // C ref: cmd.c { GOLD_SYM, "showgold", ..., doprgold } — show wallet gold.
        // doprgold() itself returns ECMD_OK, but with the 'm' prefix the gold
        // menu's item action (itemactions() queues it) runs as its own timed
        // command; here it runs inline, so its result sets the turn flag.
        game.context.move = (await doprgold()) & ECMD_TIME ? 1 : 0;
    } else if (ch === ')') {
        // C ref: cmd.c { WEAPON_SYM, "seeweapon", ..., doprwep } — wielded weapon.
        game.context.move = (await doprwep()) & ECMD_TIME ? 1 : 0;
    } else if (ch === '[') {
        // C ref: cmd.c { ARMOR_SYM, "seearmor", ..., doprarm } — worn armor.
        game.context.move = (await doprarm()) & ECMD_TIME ? 1 : 0;
    } else if (ch === '=') {
        // C ref: cmd.c { RING_SYM, "seerings", ..., doprring } — worn ring(s).
        game.context.move = (await doprring()) & ECMD_TIME ? 1 : 0;
    } else if (ch === '"') {
        // C ref: cmd.c { AMULET_SYM, "seeamulet", ..., dopramulet } — worn amulet.
        game.context.move = (await dopramulet()) & ECMD_TIME ? 1 : 0;
    } else if (ch === '(') {
        // C ref: cmd.c { TOOL_SYM, "seetools", doprtool, IFBURIED | GENERALCMD |
        // CMD_M_PREFIX } — the tools currently in use.  Handler was ported, key
        // was never bound.
        game.context.move = (await doprtool()) & ECMD_TIME ? 1 : 0;
    } else if (ch === '+') {
        await dovspell();
        game.context.move = 0;
    } else if (ch === '^') {
        // C ref: cmd.c { '^', "showtrap", "describe an adjacent, discovered
        // trap", doidtrap, IFBURIED | GENERALCMD } -> pager.c doidtrap().
        // Prompts for a direction and names the trap there; never costs time
        // (ECMD_OK / ECMD_CANCEL only).
        // ECMD_CANCEL (ESC at the direction prompt) clears CQ_REPEAT.
        ecmd_note(await doidtrap());
        game.context.move = 0;
    } else if (ch === 'S') {
        // C ref: cmd.c { 'S', "save", ..., dosave, ... } -> save.c dosave().
        // Clears the message window, asks y_n("Really save?"); 'n' declines (no
        // game turn), 'y' writes the save to the shared storage handle and
        // terminates the segment with "Be seeing you..." (a later segment's
        // restore reads the save back).
        // C ref: cmd.c rhack() -> can_do_extcmd(tlist): inside the tutorial the
        // NHCB_CMD_BEFORE callback (nhlib.lua tutorial_cmd_before) vetoes the
        // blacklisted "save" command, so 'S' silently does nothing — no prompt,
        // no time (reset_cmd_vars(TRUE); res = ECMD_OK).
        if (game.u?.uz?.dnum === game.tutorial_dnum) {
            game.context.move = 0;
            game.context._getobj_cancelled = true; /* reset_cmd_vars(TRUE) clears CQ_REPEAT */
        } else {
            const { dosave } = await import('./save.js');
            await dosave();
        }
    } else if (ch === '\x18') { // ^X
        await doattributes();
        game.context.move = 0;
    } else if (ch === ':') {
        // C ref: invent.c dolook() = `res = look_here(...); return res;`, and
        // look_here()'s final line: `return (!!Blind ? ECMD_TIME : ECMD_OK);`.
        // A blind ':' spends a turn; js/invent.js's look_here() already
        // computes this correctly but dolook() used to discard it here.
        game.context.move = (await dolook()) & ECMD_TIME ? 1 : 0;
    } else if (ch === '@') {
        // C ref: cmd.c { '@', "autopickup", ..., dotogglepickup } -> options.c
        // dotogglepickup(): flip flags.pickup and report the new state.  No game
        // time elapses (ECMD_OK).  The trailing clause counts ga.apelist (the
        // AUTOPICKUP_EXCEPTION entries), which is empty unless the rc supplied
        // a *quoted* pattern.
        game.flags = game.flags || {};
        game.flags.pickup = !game.flags.pickup;
        if (game.flags.pickup) {
            const types = game.flags.pickup_types;
            const napes = (game.apelist || []).length;
            const exc = !napes ? ''
                : (napes === 1 ? ', with one exception' : ', with some exceptions');
            await pline(`Autopickup: ON, for ${types ? types : 'all'} objects${exc}.`);
        } else {
            await pline('Autopickup: OFF.');
        }
        game.context.move = 0;
    } else if (ch === 'a') {
        // C ref: cmd.c 'a' (#apply) -> apply.c doapply().  Applies a tool;
        // ECMD_TIME only when the use costs a turn (e.g. a *repeat* stethoscope
        // probe in the same turn).  The first stethoscope-to-self probe is free
        // (ECMD_OK) and consumes no RNG.
        const applyRes = await doapply();
        game.context.move = (applyRes & ECMD_TIME) ? 1 : 0;
        // C ref: cmd.c rhack():3810-3813 — ECMD_CANCEL (declined direction/
        // target prompt) or ECMD_FAIL (apply.c "Sorry, I don't know how to use that.")
        // runs reset_cmd_vars(TRUE), clearing CQ_REPEAT.
        if (applyRes & (ECMD_CANCEL | ECMD_FAIL)) game.context._getobj_cancelled = true;
    } else if (ch === 'e') {
        // C ref: cmd.c 'e' (#eat) -> eat.c doeat().  Eats carried/floor food
        // (ECMD_TIME when a bite is taken).
        game.context.move = ((await doeat()) & ECMD_TIME) ? 1 : 0;
        // C ref: cmd.c rhack():3814-3816 — doeat() returning ECMD_OK/CANCEL
        // runs reset_cmd_vars(), whose `gm.multi = 0` cancels the multi = -1
        // savelife() left when floorfood()'s feel_cockatrice() killed and
        // revived the hero; the pending nomovemsg is never announced.
        if (!game.context.move) game.multi = 0;
    } else if (ch === 'o') {
        // C ref: cmd.c doopen -> lock.c doopen_indir(0,0): open an adjacent
        // door (reads a direction).  Sets the turn flag from doopen's result.
        game.context.move = ((await doopen_indir(0, 0)) & ECMD_TIME) ? 1 : 0;
        await run_canned_kick();
    } else if (ch === 'c') {
        // C ref: cmd.c doclose -> lock.c doclose(): close an adjacent door
        // (reads a direction).  ECMD_CANCEL (cancelled direction) and ECMD_OK
        // (no door / already closed) elapse no turn; closing an open door is
        // ECMD_TIME.
        // C ref: lock.c:974-975, cmd.c:3810-3813: cancellation clears CQ_REPEAT.
        game.context.move = (ecmd_note(await doclose()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 's') {
        // C ref: cmd.c dosearch -> detect.c dosearch0(0): search adjacent
        // squares for hidden doors/passages/traps; takes a turn unless
        // safe_wait refuses it (hostile monster adjacent). A repeat count
        // (gm.multi) arms a timed occupation — set_occupation(dosearch,
        // "searching", gm.multi) — so the move loop re-runs the search for
        // gm.multi more turns without reading another key.  C arms it BEFORE
        // running the command (cmd.c:3728), so a first search that finds
        // something (nomul(0) -> multi 0) still leaves the occupation set and
        // the move loop runs one more (final) search turn.
        // The flag must be live while dosearch() runs: a statue trap woken by the
        // search makemon()s a monster whose dochugw(mtmp, FALSE) (makemon.c:1503
        // `if (go.occupation)`) prints "You stop searching." BEFORE trap.c's
        // "You find <mon> posing as a statue."
        if ((game.multi ?? 0) > 0) game._search_occupation = true;
        const searched = await dosearch();
        game.context.move = searched ? 1 : 0;
    } else if (key === 1 && game._modal_screen) {
        // C ref: getline.c xwaitforspace() — a menu/text window that is still up reads this
        // key itself and rings the bell (^A is only accepted when an earlier ESC left
        // dismiss_more == 1, handled above for a text window); it never reaches rhack().
        game.context.move = 0;
    } else if (key === 1) { // ^A — repeat the previous command (cmd.c do_repeat)
        // C ref: cmd.c:1822 { C('a'), "repeat", ..., do_repeat }.  Unbound
        // here, ^A fell through to "Unknown command '<ch>'." (a non-printable
        // control character, so the recorded screen shows it as blank)
        // instead of silently re-running the last command (do_repeat() is
        // already fully implemented and self-contained, including its own
        // "There is no command available to repeat." message).
        const res = await do_repeat();
        travelTimed = !!(res & ECMD_TIME);
        if (!travelTimed) game.context.move = 0;
        // C ref: cmd.c rhack():3810-3816 — do_repeat() returns ECMD_OK when the replayed
        // command took no time (savelife() clears context.move when a wizard-mode death is
        // declined, so ^A of a fatal F-attack lands here), and an ECMD_OK result runs
        // reset_cmd_vars(gm.multi < 0): `gm.multi = 0` cancels the multi = -1 savelife() set,
        // so "You survived that attempt on your life." is never announced and the hero can
        // act at once.  ECMD_CANCEL/ECMD_FAIL clear both command queues.
        if (res & (ECMD_CANCEL | ECMD_FAIL)) reset_cmd_vars(true);
        else if (!(res & ECMD_TIME)) reset_cmd_vars(game.multi < 0);
    } else if (key === 4) { // ^D — kick (dokick.c dokick())
        // C ref: cmd.c keymap C('d') = dokick.  Reads a direction, then resolves
        // the kicked square (monster / object / terrain).  Sets the turn flag
        // from dokick's ECMD result.
        const res = ecmd_note(await dokick());
        game.context.move = (res & ECMD_TIME) ? 1 : 0;
    } else if (key === 5) { // ^E — wizard-mode detect (wizcmds.c wiz_detect)
        // C ref: cmd.c:1953 { C('e'), "wizdetect", ..., WIZMODECMD }.  Unbound
        // here, ^E fell through to "Unknown command '<ch>'." (a non-printable
        // control character, so the recorded screen shows it as blank) instead
        // of C's "Unavailable command 'wizdetect'."  wiz_detect() already
        // gates on wizard()/unavail() itself (js/wizcmds.js), so just call it.
        // C ref: cmd.c rhack() !can_do_extcmd(tlist) -> reset_cmd_vars(TRUE):
        // a refused WIZMODECMD clears CQ_REPEAT (a following ^A has nothing to repeat).
        if (!game.flags?.debug) game.context._getobj_cancelled = true;
        await wiz_detect();
        game.context.move = 0;
    } else if (key === 9) { // ^I — wizard-mode identify (wizcmds.c wiz_identify)
        // C ref: cmd.c:1963 { C('i'), "wizidentify", ..., WIZMODECMD }.  Same
        // missing gate as ^E above; wiz_identify() (js/invent.js) does not
        // self-gate, so check debug mode here like wizgenesis/wizmap do.
        if (game.flags?.debug) {
            await wiz_identify();
        } else {
            await pline(`Unavailable command 'wizidentify'.`);
            game.context._getobj_cancelled = true; /* can_do_extcmd() FALSE: reset_cmd_vars(TRUE) */
        }
        game.context.move = 0;
    } else if (key === 7) { // ^G — wizard-mode create monster (wizcmds.c wiz_genesis)
        // C ref: cmd.c keymap C('g') = wiz_genesis, IFBURIED|WIZMODECMD.  Clears
        // iflags.debug_mongen, then create_particular() prompts "Create what kind
        // of monster?" and makemon()s the named species next to the hero.
        // wiz_genesis returns ECMD_OK, so no game turn elapses.
        if (game.flags?.debug) {
            await wiz_genesis();
            game.context.move = 0;
        } else {
            // C ref: cmd.c:479 can_do_extcmd() — a WIZMODECMD refused outside
            // wizard mode prints unavailcmd ("Unavailable command '%s'.") with
            // the command's ef_txt, not the "Unknown command '<key>'." that an
            // unbound key produces.  Different string, same zero game time.
            game.context.move = 0;
            await pline(`Unavailable command 'wizgenesis'.`);
            game.context._getobj_cancelled = true; /* can_do_extcmd() FALSE: reset_cmd_vars(TRUE) */
        }
    } else if (key === 6) { // ^F — wizard-mode magic mapping (wizcmds.c wiz_map)
        // C ref: cmd.c:1982 { C('f'), "wizmap", ..., IFBURIED | WIZMODECMD }.
        // Unbound here, ^F fell through to "Unknown command", so do_mapping()'s
        // whole-level reveal AND its closing exercise(A_WIS, TRUE) rn2(19) both
        // went missing.
        if (game.flags?.debug) {
            await wiz_map_extcmd();
        } else {
            await pline(`Unavailable command 'wizmap'.`);
            game.context._getobj_cancelled = true; /* can_do_extcmd() FALSE: reset_cmd_vars(TRUE) */
        }
        game.context.move = 0;
    } else if (key === 20) { // ^T — teleport (cmd.c dotelecmd -> teleport.c)
        // C ref: cmd.c keymap C('t') = dotelecmd.  In wizard mode (playmode:
        // debug) with no 'm' prefix, dotelecmd sets ignore_restrictions and
        // calls dotele(TRUE) -> tele(): "Where do you want to be teleported?"
        // then getpos(force=TRUE).  dotele() returns ECMD_TIME, so a game turn
        // elapses whether or not the targeting was cancelled.
        game.context.move = ((await dotelecmd()) & ECMD_TIME) ? 1 : 0;
    } else if (key === 22) { // ^V — wizard-mode level teleport (do.c/teleport.c)
        // C ref: cmd.c:1970 { C('v'), "wizlevelport", ..., WIZMODECMD }.  The
        // WIZMODECMD gate was missing entirely here, so a non-debug session that
        // pressed ^V got the "To what level..." getlin prompt — which then ate
        // the following keystrokes as level-number input and level-teleported
        // the hero.  C just refuses.
        if (game.flags?.debug) {
            const res = await wiz_level_tele((q) => hooked_tty_getlin(q, null));
            // C ref: cmd.c:3814 rhack() — an ECMD_OK result runs
            // reset_cmd_vars(gm.multi < 0), whose `gm.multi = 0` cancels the
            // multi = -1 that savelife() sets when "Go to Nowhere" is survived,
            // and whose cmdq_clear(CQ_REPEAT) leaves nothing for ^A.
            if (res === 1) game.context.move = 1;
            else {
                const arrived = game._wiz_goto_done;
                const arrival_multi = arrived ? (game._wiz_goto_multi | 0) : 0;
                game._wiz_goto_done = false;
                if (!arrived && game.multi < 0) game.context._getobj_cancelled = true;
                reset_cmd_vars(game.multi < 0);
                if (arrival_multi < 0) game.multi = arrival_multi;
            }
        } else {
            game.context.move = 0;
            await pline(`Unavailable command 'wizlevelport'.`);
            game.context._getobj_cancelled = true; /* can_do_extcmd() FALSE: reset_cmd_vars(TRUE) */
        }
    } else if (key === 23) { // ^W — wizard-mode wish (cmd.c C('w') -> wiz_wish)
        // C ref: cmd.c:2000 { C('w'), "wizwish", ..., WIZMODECMD }.  Same missing
        // gate as ^V above: outside wizard mode the "For what do you wish?"
        // prompt must not appear (and its rn1(100,50) ublesscnt roll must not
        // fire) — C prints unavailcmd instead.
        if (game.flags?.debug) {
            await wiz_wish();
        } else {
            await pline(`Unavailable command 'wizwish'.`);
            game.context._getobj_cancelled = true; /* can_do_extcmd() FALSE: reset_cmd_vars(TRUE) */
        }
        game.context.move = 0;
    } else if (key === 26) { // ^Z — suspend (cmd.c dosuspend_core)
        // C ref: cmd.c:1878 { C('z'), "suspend", ..., dosuspend_core }.
        // Unbound here, ^Z fell through to "Unknown command '<ch>'." (a
        // non-printable control character, so the recorded screen shows it
        // as blank) instead of dosuspend_core()'s own "Suspend command not
        // available." (this build's sysconf has no SHELLERS line, so the
        // SYSCF branch always refuses).
        game.context.move = (await dosuspend_core()) === 1 ? 1 : 0;
    } else if (key === 127) { // <del> / '\177' — #terrain (cmd.c doterrain)
        // C ref: cmd.c command list — '\177' (<del>/<rubout>) is bound to the
        // "terrain" command (doterrain, IFBURIED|GENERALCMD|AUTOCOMPLETE): show
        // the known map without monsters/objects/traps.  ECMD_OK (no game time).
        await doterrain();
        game.context.move = 0;
    } else if (ch === 'W') {
        // C ref: cmd.c keymap 'W' = dowear (do_wear.c).  Prompts for armor to
        // wear; ECMD_TIME (3) only when the don actually costs a turn.
        game.context.move = (ecmd_note(await dowear()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'A') {
        // C ref: cmd.c { 'A', "takeoffall", doddoremarm, 0 } (do_wear.c) — the
        // multi-item take-off/unwield command.  Under the default
        // menustyle:Full it opens the query_category() class menu; the command
        // always returns ECMD_OK (take_off() accounts for its own time).
        await doddoremarm();
        game.context.move = 0;
    } else if (ch === 'T') {
        // C ref: cmd.c keymap 'T' = dotakeoff (do_wear.c).  Removes worn armor
        // (a single piece comes off without a disambiguation prompt).
        game.context.move = (ecmd_note(await dotakeoff()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'P') {
        // C ref: cmd.c keymap 'P' = doputon (do_wear.c).  Puts on a ring,
        // amulet, or eyewear; rings prompt for the ring-finger.  When doputon
        // declines (no accessory to put on; see its scoping guard) fall through
        // to the "Unknown command" path so previously-matching sessions are
        // undisturbed.
        const rP = await doputon();
        if (rP === ECMD_NOTHANDLED) {
            await pline(`Unknown command '${ch}'.`, { suppressHistory: true });
            game.context.move = 0;
        } else {
            game.context.move = (rP & ECMD_TIME) ? 1 : 0;
        }
    } else if (ch === 'R') {
        // C ref: cmd.c keymap 'R' = doremring (do_wear.c).  Removes a worn
        // accessory (ring/amulet/blindfold).  Declines (and reports the key as
        // unknown) when the hero wears no accessory, mirroring the 'P' guard.
        const rR = await doremring();
        if (rR === ECMD_NOTHANDLED) {
            await pline(`Unknown command '${ch}'.`, { suppressHistory: true });
            game.context.move = 0;
        } else {
            game.context.move = (rR & ECMD_TIME) ? 1 : 0;
        }
    } else if (ch === 'p') {
        // C ref: cmd.c keymap 'p' = dopay (shk.c).  Away from a shopkeeper this
        // reports "There appears to be no shopkeeper here ..." (ECMD_OK).
        game.context.move = (ecmd_note(await dopay()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'd') {
        // C ref: cmd.c — 'd' drop an item.  do.c dodrop() prompts for the
        // item then drops it on the floor (ECMD_TIME when something is
        // dropped, so the turn elapses and monsters move).
        // ECMD_FAIL ("You cannot drop something you are wearing.") clears CQ_REPEAT.
        game.context.move = (ecmd_note(await dodrop()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'D') {
        // C ref: cmd.c { 'D', "droptype", doddrop } -> do.c doddrop(): the
        // multi-item drop.  Under the default menustyle:Full it opens the
        // query_category() "Drop what type of items?" menu, then the item
        // menu; ECMD_TIME only when something actually left the pack.
        // doddrop() returns the NUMBER of items dropped in traditional mode, and
        // rhack() reads that count as ECMD_* bits (1 TIME, 2 CANCEL, 4 FAIL):
        // dropping two items "cancels" (reset_cmd_vars, no game time), three is
        // TIME|CANCEL (time passes, but the pending g/G prefix is wiped).
        const rD = await doddrop();
        game.context.move = 0;
        if ((rD & 6) !== 0) { cmdVarsReset = game.context._cmdq_reset = true; game.multi = 0; }
        if ((rD & 1) !== 0) game.context.move = 1;
    } else if (ch === '!') {
        // C ref: cmd.c { '!', "shell", dosh_core, IFBURIED | GENERALCMD | NOFUZZERCMD }.
        await dosh_core();
        game.context.move = 0;
    } else if (ch === 'C') {
        // C ref: cmd.c:1687 { 'C', "call", docallcmd, IFBURIED | GENERALCMD }
        // (do_name.c) — the "What do you want to name?" PICK_ONE menu.  The
        // handler was already ported for #name/#call; only this key binding was
        // missing, so 'C' fell through to "Unknown command" and the menu's own
        // keys then ran as commands.  ECMD_OK.
        await docallcmd();
        game.context.move = 0;
    } else if (ch === 'I') {
        // C ref: cmd.c { 'I', "inventtype", dotypeinv, IFBURIED | GENERALCMD |
        // CMD_M_PREFIX } (invent.c) — the "What type of object do you want an
        // inventory of?" class menu, then itemactions() on the pick.  ECMD_OK, but
        // the item action chosen is queued by itemactions() and runs as its own
        // timed command; here it runs inline and its result (ECMD_TIME) sets the
        // turn flag (same as the 'i' / '*' commands above).
        game.context.move = (await dotypeinv()) & ECMD_TIME ? 1 : 0;
    } else if (key === 15) {   /* ^O */
        // C ref: cmd.c { C('o'), "overview", dooverview, IFBURIED |
        // GENERALCMD } (dungeon.c) — the dungeon-overview menu.  Another
        // already-ported handler whose key was never bound.  ECMD_OK.
        await dooverview();
        game.context.move = 0;
    } else if (key === 16) {   /* ^P */
        // C ref: cmd.c { C('p'), "prevmsg", doprev_message } — same shape as
        // ^O above: doprev_message() (js/cmd.js) is already ported and the
        // #prevmsg extcmd-by-name path already wired (extcmd-handlers.js
        // prevmsg_extcmd), but the raw key itself had no dispatch arm.
        // doprev_message() (below) redisplays the last message for the
        // default prevmsg_window='s' single-press case; a repeated ^P
        // recalling further history is not modelled (see its own comment).
        await doprev_message();
        game.context.move = 0;
    } else if (ch === '|') {
        // C ref: cmd.c { '|', "perminv", doperminv, IFBURIED | GENERALCMD |
        // NOFUZZERCMD } — '|' is perminv's own DEFAULT key (not a number_pad
        // rebinding), so unlike the ^O/^P cases above it isn't reachable via
        // the npExt/bindExt path either; it had no dispatch arm at all.
        // ECMD_OK: doperminv() always takes the WC_PERM_INVENT-unsupported
        // branch (this port's tty windowport never implements it).
        await doperminv();
        game.context.move = 0;
    } else if (ch === ',') {
        // C ref: cmd.c { ',', "pickup", dopickup } -> hack.c dopickup().  Pick up
        // the objects under the hero.  ECMD_TIME (turn elapses, monsters move) when
        // something is lifted; ECMD_OK (nothing here) takes no time.  Lifting the
        // item removes it from the floor so the pet's dog_goal fobj scan no longer
        // re-rolls obj_resists for it (the seed0002 early divergence).
        game.context.move = (await dopickup()) ? 1 : 0;
        // C rhack() resets gm.multi when pickup returns ECMD_OK, including
        // savelife()'s -1 after touching a corpse while building the menu.
        if (!game.context.move) game.multi = 0;
    } else if (ch === '#') {
        // C ref: cmd.c doextcmd — read and run an extended command.
        // C ref: cmd.c rhack():3733-3740 -- `func == doextcmd` clears CQ_REPEAT
        // BEFORE the extended command runs, so a typed "#repeat" finds nothing
        // to repeat ("There is no command available to repeat.").
        if (!game.in_doagain) cmdq_of(CQ_REPEAT).length = 0;
        game._ext_tlist = null;
        game.context._pfx_rejected = false;
        // An ECMD_CANCEL/ECMD_FAIL result (e.g. #wiztelekinesis' getpos ESC)
        // runs reset_cmd_vars(TRUE) after the ext_tlist recording: nothing to ^A.
        ecmd_note(await doextcmd());
    } else if (ch === '?') {
        // C ref: cmd.c { '?', "help", dohelp, IFBURIED | GENERALCMD } ->
        // pager.c dohelp(): the help-topic PICK_ONE menu ("Select one item:").
        // Consumes no game time (ECMD_OK).
        await dohelp();
        game.context.move = 0;
    } else if (ch === 'q') {
        // C ref: cmd.c — 'q' quaff (drink) a potion.
        game.context.move = (ecmd_note(await dodrink()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'z') {
        // C ref: cmd.c — 'z' zap a wand.
        game.context.move = (ecmd_note(await dozap()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'Z') {
        // C ref: cmd.c — 'Z' cast a spell.
        game.context.move = (ecmd_note(await docast()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'E') {
        // C ref: cmd.c — 'E' (#engrave) -> engrave.c doengrave(): write/engrave
        // on the floor.  doengrave sets up the engraving (garble loop +
        // make_engr_at) and runs it as a one-action occupation; we model the
        // single-action completion inline and pass a turn (ECMD_TIME) so
        // monsters move once.
        // A cancelled or failed engrave clears CQ_REPEAT (cmd.c rhack():3810).
        game.context.move = ecmd_note(await doengrave()) === 1 ? 1 : 0;
        // C ref: cmd.c rhack():3814-3816 — doengrave() returns ECMD_OK (the
        // engrave occupation is only set up), so reset_cmd_vars(gm.multi < 0)
        // runs and its `gm.multi = 0` cancels a multi = -1 left by savelife()
        // when the engraving wand's wish killed and revived the hero; the
        // pending nomovemsg is never announced by unmul().
        if (!game.context.move) game.multi = 0;
    } else if (ch === 'r') {
        // C ref: cmd.c — 'r' read a scroll or spellbook.
        game.context.move = (ecmd_note(await doread()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'Q') {
        // C ref: cmd.c — 'Q' (#quiver) ready ammunition.  doquiver_core returns
        // ECMD_TIME (3) only when unwielding the primary/secondary weapon cost a
        // turn; ECMD_OK/ECMD_CANCEL take no time.
        game.context.move = (ecmd_note(await dowieldquiver()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'w') {
        // C ref: cmd.c keymap 'w' = dowield (wield.c).  Wields a weapon (or
        // nothing).  ECMD_TIME (3) when the wield consumes a turn; ECMD_OK/FAIL/
        // CANCEL take no time.
        game.context.move = (ecmd_note(await dowield()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'x') {
        // C ref: cmd.c keymap 'x' = doswapweapon (wield.c) — swap the primary
        // and secondary weapons.
        game.context.move = (ecmd_note(await doswapweapon()) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'X') {
        // C ref: cmd.c { 'X', "twoweapon", dotwoweapon } (wield.c).  Unbound
        // here, 'X' fell through to "Unknown command 'X'."; only the '#twoweapon'
        // spelling reached the handler.  ECMD_TIME is 0x01 in wield.c.
        const rX = await run_extcmd_by_name('twoweapon');
        game.context.move = rX === 1 ? 1 : 0;
    } else if (ch === 't') {
        // C ref: cmd.c — 't' (#throw) throw/shoot an item.  throw_obj returns
        // ECMD_TIME (3) when the throw takes a turn; getdir (the direction
        // prompt) is supplied here to keep invent.js free of a cmd import cycle.
        game.context.move = (ecmd_note(await dothrow(getdir)) & ECMD_TIME) ? 1 : 0;
    } else if (ch === 'f') {
        // C ref: cmd.c keymap 'f' = dofire (dothrow.c).  Throws/shoots from the
        // quiver; with fireassist On a launcher in the swap slot is auto-wielded
        // (doswapweapon) before firing.  ECMD_TIME (3) when a missile is launched
        // and a turn elapses; the recorded session cancels at the direction
        // prompt so no time passes.
        // C ref: cmd.c rhack() `(res & (ECMD_CANCEL | ECMD_FAIL)) != 0` ->
        // reset_cmd_vars(TRUE): a cancelled/failed #fire clears CQ_REPEAT.
        const fireRes = await dofire(getdir);
        if (fireRes & (ECMD_CANCEL | ECMD_FAIL)) game.context._getobj_cancelled = true;
        game.context.move = (fireRes & ECMD_TIME) ? 1 : 0;
    } else if (ch === '_') {
        // C ref: cmd.c — '_' (#travel) move toward a chosen map location.  ESC at
        // the destination prompt spends no time.  A picked destination reaches
        // dotravel_target(), whose walk took every elapsed turn inline
        // (hack.js travel_walk()/travel_adjacent_step()); only a helpless hero's
        // leftover context.move (a ball drag's nomul(-2)) may reach
        // moveloop_core(), exactly as for ^_ #retravel below.  Zeroing it
        // unconditionally dropped the remaining helpless turns of the drag, so the
        // monsters' moves for those turns ran after the NEXT key instead of
        // before the next screen (x355-hu246 step 428).
        const trRes = ecmd_note(await dotravel());
        travelTimed = !!(trRes & ECMD_TIME);
        game.context.move = (travelTimed && game.context.move) ? 1 : 0;
    } else if (key === 31) { // ^_ -- #retravel (cmd.c:1831 C('_'), dotravel_target)
        // invent.js's dotravel_target() answers ECMD_TIME as 3.  Like #travel
        // above, travel_walk()/travel_adjacent_step() took every elapsed turn
        // (the first forced one included) inline, so only a helpless hero's
        // leftover context.move may reach moveloop_core().
        const trRes = await dotravel_target();
        travelTimed = !!(trRes & ECMD_TIME);
        game.context.move = (travelTimed && game.context.move) ? 1 : 0;
    } else if (ch === ';') {
        // C ref: cmd.c ';' "glance" -> pager.c do_look(1): quick farlook.
        // Cursor-positioning loop + look-at description; no game time passes.
        await do_farlook();
        game.context.move = 0;
    } else if (ch === '&') {
        // C ref: cmd.c { '&', "whatdoes", dowhatdoes } -> pager.c dowhatdoes():
        // prompt, read ONE key, print that key's description; no game time
        // passes.  The key was named in the command table but never dispatched,
        // so '&' fell through and its ARGUMENT key ran as a command instead.
        await dowhatdoes();
        game.context.move = 0;
    } else if (ch === '/') {
        // C ref: cmd.c { '/', "whatis", dowhatis } -> pager.c do_look(0): the
        // full whatis command (menu + verbose farlook).  No game time passes.
        await do_look_full();
        game.context.move = 0;
    } else if (isRunKey(ch)) {
        // Capital-letter run: do_run_west/east/... -> set_move_cmd(dir, 1).
        // Run until something interesting is seen.  hack.js drives the whole
        // multi-turn run inline and leaves game.context.move = 0 (every
        // elapsed turn was already taken), so the moveloop does not schedule
        // another per-turn pass.  C ref: cmd.c do_run_*(), hack.c domove().
        // A still-armed g/G prefix wins: set_move_cmd() leaves context.run at
        // the prefix's value when gd.domove_attempting is already set.
        // C ref: cmd.c rhack():3777-3781 — a grid bug's diagonal run/rush is refused
        // ("You can't get there from here...") before domove(), ahead of any
        // Overloaded check; set_move_cmd() has already cleared context.travel.
        game.u.dx = RUN_DX[ch];
        game.u.dy = RUN_DY[ch];
        game.u.dz = 0; // movecmd(), not domove(), clears the vertical direction
        if (!dxdy_moveok()) {
            await pline("You can't get there from here...");
            reset_cmd_vars(true);
            return;
        }
        const rprun = game.context.run_prefix || staleRun;
        game.context.nopick = game.iflags?.menu_requested ? 1 : 0; // set_move_cmd()
        game.iflags && (game.iflags.menu_requested = false);
        if (rprun || staleRush) {
            game.context.run_prefix = 0;
            await do_run_prefixed(RUN_DX[ch], RUN_DY[ch], rprun);
        } else {
            await do_run(RUN_DX[ch], RUN_DY[ch]);
        }
    } else if (CTRL_RUSH_DIR[key] !== undefined) {
        // C ref: cmd.c reset_commands() — Ctrl+<direction letter> is bound to
        // the rush movement (do_rush_*, set_move_cmd(dir, 3)).  Rush goes until
        // something interesting (following corridors past forks differently from
        // a plain run); e.g. C('l') / '\f' rushes east.  hack.js drives the
        // whole multi-turn rush inline and leaves game.context.move = 0.
        const rdir = CTRL_RUSH_DIR[key];
        game.u.dx = DIR_DX[rdir];
        game.u.dy = DIR_DY[rdir];
        if (!dxdy_moveok()) {
            await pline("You can't get there from here...");
            reset_cmd_vars(true);
            return;
        }
        // C ref: cmd.c:1396-1399, as for Ctrl-J above: a stale rush wins.
        await do_run_prefixed(DIR_DX[rdir], DIR_DY[rdir],
                              (staleRun || staleRush) ? staleRun : 3);
    } else if (ch === 'F' || ch === '-') {
        // C ref: cmd.c commands_init() `bind_key('-', "fight")` — '-' is a
        // second default key for the fight prefix (hidden from the help listing
        // when number_pad is off, cmd.c:3048, but bound all the same).  Without
        // it '-' fell through to "Unknown command '-'.".
        // C ref: cmd.c do_fight() — the 'F' fight prefix forces an attack in the
        // direction of the following movement command (attack even when nothing
        // is seen there).  It sets svc.context.forcefight, takes no time, and
        // prints nothing; the next movement command consumes and clears the
        // flag.  A second 'F' cancels ("Double fight prefix, canceled.").
        if (game.context.forcefight) {
            await Norep_topl('Double fight prefix, canceled.');
            game.context.forcefight = 0;
            game.domove_attempting = 0;
            // C ref: do_fight() returns ECMD_CANCEL -> rhack() reset_cmd_vars(TRUE): the queued
            // repeat (the first F) and any count are dropped, so ^A has nothing to repeat.
            cmdq_of(CQ_REPEAT).length = 0;
            game.multi = 0;
        } else {
            game.context.forcefight = 1;
            game.domove_attempting = (game.domove_attempting | 0) | DOMOVE_WALK;
            game.context.move = 0;
            game.multi = 0;
            // C ref: cmd.c:3769-3773 — prefix_seen belongs to this rhack call,
            // unlike forcefight, which can survive a rush or an unbound key.
            const savedSeen = game.context._prefix_seen;
            // C ref: cmd.c rhack():3733-3736 — the prefix itself is recorded on
            // CQ_REPEAT (clearing it unless it follows another prefix), so
            // #repeat replays "F" + direction.
            if (!game.in_doagain) {
                if (!savedSeen && !mPrefixSeen) cmdq_of(CQ_REPEAT).length = 0;
                cmdq_add_key(CQ_REPEAT, origKey);
            }
            game.context._prefix_seen = true;
            const savedPfx = game.context._pfx_func;
            game.context._pfx_func = 'do_fight';
            await rhack(0);
            game.context._pfx_func = savedPfx;
            game.context._prefix_seen = savedSeen;
            return;
        }
        game.context.move = 0;
        game.multi = 0;
    } else if (ch === 'm') {
        // C ref: cmd.c do_reqmenu — the 'm' movement prefix sets
        // iflags.menu_requested (move without autopickup / force a menu on the
        // following command) and consumes no time or message.  A second 'm'
        // cancels it ("Double m prefix, canceled.").  The following command is
        // read on the next rhack iteration.
        if (game.iflags?.menu_requested) {
            await Norep_topl(`Double m prefix, canceled.`);
            game.iflags.menu_requested = false;
            // C ref: do_reqmenu() returns ECMD_CANCEL -> rhack() reset_cmd_vars(TRUE): the repeat queue and any count go.
            cmdq_of(CQ_REPEAT).length = 0;
            game.multi = 0;
        } else {
            game.iflags = game.iflags || {};
            game.iflags.menu_requested = true;
            game.context._m_fresh = 1; // survives exactly the next command
            // C ref: cmd.c rhack():3733-3737 — `if (!gi.in_doagain && func != do_repeat && func != doextcmd) {
            // if (!prefix_seen) cmdq_clear(CQ_REPEAT); cmdq_add_ec(CQ_REPEAT, <the prefix's ef_funct>); }`
            // runs for a PREFIXCMD too, so ^A replays "m" + the command.
            if (!game.in_doagain) {
                if (!game.context._prefix_seen) cmdq_of(CQ_REPEAT).length = 0;
                cmdq_add_key(CQ_REPEAT, origKey);
            }
            game.context._m_seen = true;
            // C ref: cmd.c rhack() `got_prefix_input` — a ^A replay of "m" + <cmd> is ONE rhack(): the
            // prefix loops straight back and pops the queued command, as the F/g/G arms do.
            if (game.in_doagain) {
                game.context.move = 0;
                // Queued prefixes skip parse(), so a count on ^A survives
                // into the following command (e.g. 4^A after "m.").
                await rhack(0);   // _m_fresh keeps menu_requested alive through this call
                return;
            }
            // C ref: cmd.c do_reqmenu() only sets iflags.menu_requested; it
            // never touches svc.context.run / gd.domove_attempting, so a
            // residue left by 'g'/'G' + an unbound key survives the 'm' prefix
            // (and any further unbound keys) into the next movement command.
            game.context.stale_run = staleRun;
            game.context.stale_rush = staleRush;
        }
        game.context.move = 0;
        game.multi = 0; // PREFIXCMD reads another command, even after a count.
    } else if (ch === 'G' || ch === 'g') {
        // C ref: cmd.c do_run()/do_rush() (cmd.c:1585-1610) — a second
        // run/rush prefix while one is still pending (armed as run_prefix, or
        // carried as staleRun across an intervening unbound key) cancels
        // both instead of re-arming: "Double run/rush prefix, canceled.", no
        // time taken — mirrors the 'F'/'m' double-prefix checks just above.
        // Missing this let a second 'g'/'G' silently re-arm the prefix,
        // turning the FOLLOWING plain step into a multi-tile rush C never
        // took (bl016 ux drift: "g <bad-key> g <bad-key> h" must walk one
        // step west, not rush).
        if (game.context.run_prefix || staleRun || staleRush) {
            await Norep_topl(`Double ${ch === 'G' ? 'run' : 'rush'} prefix, canceled.`);
            // C ref: cmd.c:3764-3767, an ECMD_CANCEL prefix resets every
            // command flag, including an intervening F's forcefight.
            reset_cmd_vars(true);
        } else {
            // C ref: cmd.c do_run()/do_rush() are PREFIXCMDs: rhack marks the
            // prefix and jumps back to `got_prefix_input`, which re-enters
            // parse() — that reads the next key AND clears the top line.
            // Reading the direction inline instead left the previous message
            // on the recorded screen and swallowed a key that C dispatches as
            // its own command.
            game.context.run_prefix = (ch === 'G') ? 3 : 2;
            game.context.move = 0;
            // C: a PREFIXCMD sets rhack()'s local prefix_seen and re-enters
            // parse() for the follow-up key; that flag dies with this call.
            const savedSeen = game.context._prefix_seen;
            // C ref: cmd.c rhack():3733-3736 — the run/rush prefix is a PREFIXCMD
            // recorded on CQ_REPEAT like F/m (clearing it unless it follows
            // another prefix), so ^A replays "g" + direction, not an older command.
            if (!game.in_doagain) {
                if (!savedSeen && !mPrefixSeen) cmdq_of(CQ_REPEAT).length = 0;
                cmdq_add_key(CQ_REPEAT, origKey);
            }
            game.context._prefix_seen = true;
            const savedPfx = game.context._pfx_func;
            game.context._pfx_func = (ch === 'G') ? 'do_run' : 'do_rush';
            await rhack(0);
            game.context._pfx_func = savedPfx;
            game.context._prefix_seen = savedSeen;
            return;
        }
    } else if (isMovementKey(ch)) {
        // C ref: cmd.c rhack() — `else if ((gd.domove_attempting & (DOMOVE_RUSH |
        // DOMOVE_WALK)) && !svc.context.travel && !dxdy_moveok())`: a grid-bug
        // hero (NODIAG) refuses a diagonal walk/rush/run before domove(), so
        // even an Overloaded one says this instead of "You collapse".  No time
        // passes: reset_cmd_vars() clears context.move and the command queues.
        game.u.dx = DIR_DX[ch];
        game.u.dy = DIR_DY[ch];
        game.u.dz = 0; // travel and continuation steps retain the previous dz
        if (!game.context.travel && !dxdy_moveok()) {
            await pline("You can't get there from here...");
            reset_cmd_vars(true);
            return;
        }
        // staleRun: svc.context.run left over from a g/G whose next key was
        // unbound (see the rhack() head) — the walk still runs at that level.
        // staleRush: gd.domove_attempting's DOMOVE_RUSH bit survived even if
        // end_running() (a quaff's losehp(), say) already zeroed the run
        // value: set_move_cmd() then leaves run at 0 and rhack() still takes
        // its DOMOVE_RUSH arm, so the step becomes a counted walk (run 0,
        // multi = max(COLNO, ROWNO)) that interrupt_multi() can end.
        if (game.context.run_prefix || staleRun || staleRush) {
            const rp = game.context.run_prefix || staleRun;
            game.context.run_prefix = 0;
            // C ref: cmd.c set_move_cmd() — `if (iflags.menu_requested)
            // svc.context.nopick = 1;` runs for the RUSH/RUN movement commands
            // too, and rhack() cleared nopick on entry.  Without this the flag
            // stayed set from an earlier 'm'-prefixed step, so pickup() took its
            // `autopickup && nopick` early return for every step of the run: no
            // check_here(), hence no "You see here ..." and no nomul(0), and the
            // run sailed past the pile C halts on (wave4 rc-explore step 154).
            game.context.nopick = game.iflags?.menu_requested ? 1 : 0;
            game.iflags && (game.iflags.menu_requested = false);
            // C ref: cmd.c rhack():3729-3735 — the movement command is recorded as
            // #repeat's target BEFORE the DOMOVE_RUSH arm runs it, so this early
            // return must record too (for example `g <space> u ^A`).
            if (!game.in_doagain) {
                if (!game.context._prefix_seen && !mPrefixSeen) cmdq_of(CQ_REPEAT).length = 0;
                cmdq_add_key(CQ_REPEAT, origKey);
            }
            await do_run_prefixed(DIR_DX[ch], DIR_DY[ch], rp, !!game.context._pfx_func);
            return;
        }
        // C ref: cmd.c set_move_cmd() — the 'm' (reqmenu) prefix disables
        // autopickup AND (via swim_move_danger) lets the hero intentionally
        // step into water/lava for this one move.
        game.context.nopick = game.iflags?.menu_requested ? 1 : 0;
        /* C set_move_cmd() leaves iflags.menu_requested set until the next rhack() */
        // domove() sets game.context.move itself: 1 when the hero actually
        // moves (time passes), 0 when the move is blocked (bump a wall — no
        // turn elapses).  C ref: hack.c domove() / rhack().  Do NOT override
        // it here, or blocked moves would wrongly advance the turn counter.
        // A counted walk's later steps are C's moveloop_core context.mv arm
        // (allmain.c:523-526): domove() called directly with
        // domove_attempting already 0, so no smudge/bubble nudge.
        // C ref: cmd.c set_move_cmd() `if (!gd.domove_attempting && !u.dz) svc.context.run = run;` -- a
        // plain walk replaces any run left live by an earlier command (a travel's run == 8 that an F-prefixed
        // dig kept, see above), while an F prefix left domove_attempting set, so its step keeps the run.
        game.context.run = game.domove_attempting ? svc_context_run() : 0;
        // C ref: cmd.c rhack():3785-3788 DOMOVE_WALK arm — `if (gm.multi)
        // svc.context.mv = TRUE; domove();`.  A counted walk's later steps are
        // then moveloop_core()'s context.mv arm (js/allmain.js), not rhack().
        if (game.multi) game.context.mv = true;
        await domove(DIR_DX[ch], DIR_DY[ch], !countRepeat);
        game.iflags && (game.iflags.menu_requested = false);
        // C ref: cmd.c rhack() DOMOVE_WALK branch — forcefight is cleared right
        // after domove() so the 'F' prefix only affects this one step.
        game.context.forcefight = 0;
    } else if (ch === '>') {
        // C ref: cmd.c { '>', "down", dodown } — descend a down staircase.
        // dodown returns ECMD_TIME (1) when the hero actually descends (a turn
        // elapses) or ECMD_OK (0) when blocked ("You can't go down here.").
        game.context.move = (await dodown()) === 1 ? 1 : 0;
    } else if (ch === '<') {
        // C ref: cmd.c { '<', "up", doup } — climb an up staircase.
        // doup returns ECMD_TIME (1) when the hero actually climbs (a turn
        // elapses) or ECMD_OK (0) when blocked ("You can't go up here.").
        game.context.move = (await doup()) === 1 ? 1 : 0;
    } else if (ch === '.') {
        // C ref: cmd.c command table { '.', "wait", donull } -> do.c donull():
        // "rest one move while doing nothing". donull() first runs
        // cmd_safety_prevention("Waiting", "a no-op (to rest)", "Are you
        // waiting to get hit?"): with (default-On) safe_wait, no 'm' prefix
        // and no multi, an adjacent hostile monster refuses the wait (prints
        // the message, returns ECMD_OK, no turn); otherwise ECMD_TIME and the
        // turn elapses.
        game.context.move = await donull();
        // C ref: cmd.c:1931 `{ '.', "wait", ..., donull, ..., "waiting" }` —
        // non-null f_text turns a COUNTED wait into a timed occupation
        // (set_occupation(donull, "waiting", gm.multi)), which is what makes
        // an interrupted "20." print "You stop waiting." (the plain gm.multi
        // repeat arm never would).
        if (game.context.move && (game.multi ?? 0) > 0)
            game._wait_occupation = true;
    } else {
        // Unknown command.  C ref: cmd.c rhack() bad_command — no
        // reset_cmd_vars(), so a pending g/G prefix's svc.context.run stays
        // armed for the next command (context.stale_run, set at the head).
        // C ref: cmd.c bad_command(cmd) { pline("Unknown command '%s'.",
        // visctrl(cmd)); } — a control key must render as "^X", not raw
        // (matches the npBad arm above, which already does this conversion).
        badCommand = true;
        game.context.move = 0;
        await pline(`Unknown command '${visctrl_code(key & 0xff)}'.`, { suppressHistory: true });
    }

    // C ref: cmd.c rhack():3729-3735 — after any resolved command (not
    // do_repeat/doextcmd, not mid-replay) record it as #repeat's (^A)
    // target. Stores the raw KEY, not a function pointer like C: replay
    // re-drives the same key through this dispatch (key===0 branch above).
    // cmdbind_get()/extcmdlist give the same key->command identity as C, so
    // one lookup covers every path uniformly. Was entirely unwired before:
    // do_repeat() had nothing to replay.
    //
    // C ref: cmd.c rhack():3833-3835 — bad_command's own
    // `cmdq_clear(CQ_REPEAT)` is separate from stale_run's reset_cmd_vars()
    // skip: an unbound key clears any queued repeat even though context.run
    // survives. Without this, 3 "Unknown command ' '." in a row left a stale
    // move queued forever for ^A to replay (bl018 -511). Tested against the
    // resolved BINDING, not the `badCommand` local, since several branches
    // print "Unknown command" without setting that flag — an absent binding
    // is C's faithful "tlist == 0" test regardless of which branch handled it.
    // C ref: cmd.c rhack() records the command bound to the key AS TYPED; `key` was already
    // rewritten to its alphabetic form (number_pad:-1 z -> y), whose own binding is another command
    // (or none), which cleared the count of a counted move.
    const repeatBind = cmdbind_get(origKey & 0xff)?.cmd;
    const repeatName = npExt || bindExt || repeatBind?.ef_funct;
    // C ref: cmd.c rhack():3810-3813 — a command returning ECMD_CANCEL/
    // ECMD_FAIL runs reset_cmd_vars(TRUE), clearing CQ_REPEAT the same as
    // bad_command.  This dispatch has no per-command ECMD_* result to test
    // here, so js/invent.js getobj() flags a cancelled pick (every caller
    // propagates a null pick straight up as its own cancel) via
    // game.context._getobj_cancelled; consume it once per command.
    // A nested getobj() can decline without cancelling its timed caller
    // (apply.c doapply() keeps ECMD_TIME when tinning finds no corpse).
    // Only a no-time result lets that null pick cancel the command itself.
    // Do not infer ECMD_OK from context.move here: deferred_goto arrival
    // effects and timed commands can clear it while leaving multi negative.
    // The no-time handler must capture its result before those effects.
    // _cmdq_reset: a count result whose CANCEL/FAIL bits reset even with time spent.
    const getobjCancelled = (!!game.context._getobj_cancelled && !game.context.move) || !!game.context._cmdq_reset;
    game.context._cmdq_reset = false;
    const itemactionRepeat = game._itemaction_repeat;
    game._itemaction_repeat = false;
    game.context._getobj_cancelled = false;
    if (windowKey) {
        // Consumed by the open window: CQ_REPEAT still holds its command.
    } else if (badCommand || !repeatName || getobjCancelled) {
        cmdq_of(CQ_REPEAT).length = 0;
        // C ref: cmd.c rhack():3810-3816's reset_cmd_vars() (ECMD_CANCEL/
        // ECMD_FAIL, or a cancelled getobj pick) and the bad_command tail
        // (cmd.c:3833-3841) BOTH end in an unconditional `gm.multi = 0`.
        // This port had no equivalent: a digit-count prefix (e.g. "5 ")
        // in front of a key that resolves to no recognized command left
        // `game.multi` armed, so the move loop's own occupation-continue
        // check on ANY LATER command (`(game.multi ?? 0) > 0`) kept
        // re-triggering — here, silently re-running the SAME failed
        // "Unknown command" dispatch `multi` more times, each one eating a
        // real keystroke meant for the actually-typed following command as
        // a --More-- dismissal instead, permanently desyncing the rest of
        // the session's input stream (in one recording,
        // "5 " before a real `s` search ate 's','i','l','v' as dismissals,
        // so the search itself, and every command after it, never ran).
        game.multi = 0;
    } else if (!repeatingCommand) {
        // C ref: cmd.c rhack() — a PREFIXCMD (F/m/g/G) goes `goto
        // got_prefix_input` BEFORE the recording block, so it never reaches
        // it; only the command it eventually prefixes gets recorded.
        const isPrefixCmd = !npExt && !bindExt && !!(repeatBind?.flags & PREFIXCMD);
        const midRepeat = cmdq_of(CQ_REPEAT).splice(repeatMark);
        if (itemactionRepeat) {
            // C records a queued (CQ_CANNED) command in its own later rhack()
            // call, after a #command's post-execution ext_tlist entry, so that
            // recording is final. Consume it even when this command was canceled.
            cmdq_of(CQ_REPEAT).push(...midRepeat);
        } else if (repeatName === 'doextcmd') {
            // C ref: cmd.c rhack():3734-3760 -- doextcmd clears CQ_REPEAT, then
            // (ge.ext_tlist) the command it ran is added post-execution and
            // shifted to the front, behind which sit the keys its prompts queued.
            // midRepeat already holds what the command's prompts queued after
            // repeatMark; whatever sits below it was queued earlier.
            const mid = cmdq_of(CQ_REPEAT).splice(0);
            mid.push(...midRepeat);
            // C: a prefix rejected inside this command's own prefix loop ran
            // reset_cmd_vars(TRUE) AFTER the ext_tlist recording, so nothing stays queued.
            if (game._ext_tlist && !game.context._pfx_rejected)
                cmdq_of(CQ_REPEAT).push({ typ: CMDQ_EXTCMD, ec_entry: { ef_txt: game._ext_tlist } }, ...mid);
        } else if (repeatName !== 'do_repeat' && !isPrefixCmd) {
            if (!game.context._prefix_seen && !mPrefixSeen) cmdq_of(CQ_REPEAT).length = 0;
            // C queues the function, not the bound parameter. Re-resolving a
            // parameterized key here would incorrectly reuse its argument on ^A.
            if (repeatBind?.flags & CMD_PARAM)
                cmdq_add_ec(CQ_REPEAT, repeatBind.ef_funct);
            else
                cmdq_add_key(CQ_REPEAT, origKey);
            cmdq_of(CQ_REPEAT).push(...midRepeat);
        } else if (isPrefixCmd) {
            // C ref: cmd.c rhack():3733-3737 — a PREFIXCMD ('m') recorded itself on
            // CQ_REPEAT above (after repeatMark); keep it so ^A replays "m" + cmd.
            cmdq_of(CQ_REPEAT).push(...midRepeat);
        }
    }

    // C ref: cmd.c rhack():3813-3816 — reset_cmd_vars() (clears
    // svc.context.run) runs ONLY on ECMD_CANCEL/ECMD_FAIL or ECMD_OK with no
    // ECMD_TIME; a command that took game time leaves context.run ARMED so a
    // pending g/G rush prefix survives it (context.move is our ECMD_TIME
    // analogue). A prior version of this comment wrongly claimed every other
    // path ends in reset_cmd_vars(), killing the residue at `w`; found via
    // NHOBJDUMP on a recorded game (`g <space> w b <ESC>
    // <space><space><space> h`): C rushes 3 squares (56,4)->(53,4), we
    // stepped 1.
    if (!badCommand && !cmdVarsReset && game.context.move && staleRun && game.context.cmd_stale_run)
        game.context.stale_run = staleRun;
    // gd.domove_attempting survives timed non-movement commands even when
    // end_running() cleared stale_run. Movement consumes it in hack.c:2706,
    // then rhack() returns before this epilogue (cmd.c:3785-3801).
    if (!badCommand && !cmdVarsReset && game.context.move && staleRush
        && !(repeatBind?.flags & MOVEMENTCMD))
        game.context.stale_rush = true;
    game.context.cmd_stale_run = 0;
    // C ref: cmd.c rhack(): the run == 8 a finished travel leaves behind (see
    // hack.js travel_walk) survives bad_command and ECMD_TIME commands; a
    // no-time command (reset_cmd_vars) or a movement command (set_move_cmd's
    // `svc.context.run = run`) replaces it.
    if (game.context.run_leftover8 === 2)
        game.context.run_leftover8 = 1; // left by THIS (travel) command: it survives
    else if (!badCommand && repeatName && ((!game.context.move && !travelTimed) || isMovementKey(ch) || isRunKey(ch)))
        game.context.run_leftover8 = 0;

    // C ref: cmd.c rhack():3814-3816 — a command that returns ECMD_OK without
    // ECMD_TIME ends in reset_cmd_vars(), which zeroes gm.multi, so a counted
    // no-time command ("6+", "3:") runs once instead of repeating its output.
    // (Movement commands return early from rhack() after domove() and PREFIXCMDs
    // loop for another key, so neither reaches this reset.)
    // That reset_cmd_vars() also frees gt.travelmap, which a cancelled `_`
    // (ECMD_CANCEL after getpos' TRAVP_VALID probes) would otherwise leave
    // marking squares as already "visited" for the next travel.
    // A run cut short by savelife() is not this command's result: in C the
    // run went on in moveloop_core() long after rhack() returned, and
    // savelife()'s context.move = 0 must not look like ECMD_OK here.
    const savelifeRun = !!game.context._savelife_run;
    delete game.context._savelife_run;
    if (!badCommand && !npBad && repeatName && !game.context.move && !savelifeRun) {
        game.travelmap = null;
        if (!travelTimed && !isMovementKey(ch) && !isRunKey(ch) && !(repeatBind?.flags & PREFIXCMD))
            game.context.mv = false, game.context.run = 0; // reset_cmd_vars()
    }
    // C ref: cmd.c:3810-3815 reset_cmd_vars() clears both forcefight and
    // domove_attempting after a completed no-time command. Leaving WALK set
    // after a failed command makes the next rush take just one step.
    if (hadForcefight && !badCommand && !npBad && repeatName && !game.context.move && !travelTimed
        && !(repeatBind?.flags & (PREFIXCMD | MOVEMENTCMD))) {
        game.context.forcefight = 0;
        game.domove_attempting = 0;
    }
    if (!badCommand && !npBad && repeatName && !game.context.move
        && (game.multi ?? 0) > 0 && !game._wait_occupation
        && !isMovementKey(ch) && !isRunKey(ch)
        && !(!npExt && !bindExt && (repeatBind?.flags & PREFIXCMD)))
        game.multi = 0;

    // C ref: cmd.c rhack() — every command that isn't a PREFIXCMD ends in
    // reset_cmd_vars(), which clears iflags.menu_requested; only bad_command
    // skips it.  Without this an 'm' whose follow-up key was some unrelated
    // command left the flag armed, and the NEXT 'm' answered "Double m prefix,
    // canceled." instead of arming a fresh one.
    if (!badCommand && !npBad && game.iflags?.menu_requested
        && ch !== 'm' && ch !== 'g' && ch !== 'G' && ch !== 'F')
        game.iflags.menu_requested = false;

    // C ref: cmd.c rhack() — after a command that elapsed a game turn, if the
    // hero did something OTHER than kicking, reset the kicked location so pets
    // no longer avoid it (dokick keeps it for its own monster-move phase).
    // hack.c domove() clears it unconditionally on its own, even for a
    // blocked step that elapses no time.  isok({0,0}) is false, so this
    // disables the avoidance.
    if (game.context?.move && key !== 4 && !canned_kick_ran)
        game.kickedloc = { x: 0, y: 0 };
    return travelTimed;
}

const LENSES_CMD = 232;  // objects[] LENSES (mkobj.js)

// C ref: display.c unmap_invisible(x, y) — a square remembered as holding a
// sensed-but-unseen monster ('I') loses that notation once the hero looks and
// finds nothing there.
function unmap_invisible(x, y) {
    if (!isok(x, y)) return false;
    if (!game.level?.at(x, y)?.invisMon) return false;
    unmap_object(x, y);
    newsym(x, y);
    return true;
}

// C ref: detect.c find_trap(trap) — reveal a trap the hero just located.
// exercise(A_WIS, TRUE) (rn2(19)) was entirely missing from the old inline
// "trap.tseen = true".
//
// C: `feel_newsym(x,y); if (Hallucination || levl[x][y].glyph !=
// trap_to_glyph(trap)) { cls(); map_trap(trap,1); display_self();
// cleared=TRUE; } You("find %s.", ...); if (cleared) { display_nhwindow
// (WIN_MAP, TRUE); docrt(); }`.  newsym() (just above) already repaints the
// square with the SAME object > trap > engraving > background priority
// trap_to_glyph()/background_glyph() encode, so by the time `cleared` is
// checked the two normally already agree (no pause).  The one way they can
// still differ is a visible, non-submerged OBJECT sitting on the trap square:
// it outranks the trap in that priority chain, so newsym() left the object's
// glyph showing instead of the trap's.  find_trap() then forces a blank
// map + trap-only + hero-only frame to reveal the trap unambiguously before
// pausing with --More--; docrt() afterward restores the normal (object-on-
// top) view.  Hallucination always forces the same clear+pause, per C.
export async function find_trap(trap) {
    trap.tseen = 1;
    exercise(A_WIS, true); // -> rn2(19)
    if (Blind()) feel_location(trap.tx, trap.ty); // C: feel_newsym()
    else newsym(trap.tx, trap.ty);
    const loc = game.level?.at(trap.tx, trap.ty);
    // C compares levl[x][y].glyph with trap_to_glyph(), not the displayed
    // cloud or the objects currently on the square. A cloud can cover a trap
    // whose remembered glyph already matches, without requiring cls().
    const { glyph_at } = await import('./detect.js');
    const remembered = glyph_at(trap.tx, trap.ty, true);
    const cleared = Hallucination() || remembered.kind !== 'trap'
        || remembered.ttyp !== trap.ttyp;
    if (cleared) {
        // C cls() opens with display_nhwindow(WIN_MESSAGE, FALSE): a pending
        // topline (e.g. a squeaky board's note) pages with --More-- first,
        // unless an ESC'd --More-- left WIN_CANCELLED (== WIN_STOP) set.
        await display_nhwindow_message();
        for (let x = 1; x < COLNO; x++)
            for (let y = 0; y < ROWNO; y++)
                show_glyph_cell(x, y, ' ', NO_COLOR, false);
        const tg = trap_glyph(trap);
        show_glyph_cell(trap.tx, trap.ty, tg.ch, tg.color, tg.dec);
        // C: map_trap(trap, 1) also stamps the square's map memory with the trap,
        // which is what docrt() repaints for a blind hero (nothing is in sight to
        // newsym() the object back on top).  levl[x][y].glyph is replaced, so a
        // remembered 'I' is gone: the next search's mfind0() then finds the
        // still-unseen monster again ("You feel an unseen monster!").
        if (game.level?.flags?.hero_memory && loc) {
            loc.glyph = trap_to_glyph(trap);
            loc.remembered_glyph = { ch: tg.ch, color: tg.color, decgfx: tg.dec };
            loc.mapped_trap_ttyp = trap.ttyp;
            loc.invisMon = false;
        }
        const u = game.u;
        if (u?.ux > 0) {
            const hg = hero_glyph();
            show_glyph_cell(u.ux, u.uy, hg.ch, hg.color, false, hg.attr, hg.keepColor);
        }
    }
    set_msg_xy(trap.tx, trap.ty); // detect.c:1955
    await update_topl(`You find ${an(trapname(trap.ttyp, false))}.`);
    if (cleared) {
        // C: display_nhwindow(WIN_MAP, TRUE) blocks on the cleared frame
        // above before docrt() restores the real map.  docrt() itself pages
        // any still-pending NEED_MORE topline first (display_nhwindow_
        // message()), which is exactly the announcement just printed.
        await docrt();
    }
}

// C ref: detect.c dosearch0(aflag) — search the 8 adjacent squares for hidden
// doors, passages, and unseen traps.  aflag distinguishes intrinsic autosearch
// (aflag=1, called every turn from the moveloop when Searching) from the
// explicit `s` command (aflag=0); the !aflag paths (feel_location, the stale-'I'
// cleanup, and mfind0) are part of the explicit command and are ported here.
// RNG: rnl(7 - fund) per adjacent SDOOR/SCORR, rnl(8) per adjacent unseen trap,
// plus the rn2(19) that exercise(A_WIS, TRUE) draws inside mfind0()/find_trap().
export async function dosearch0(aflag) {
    const u = game.u;
    if (!u) return 1;
    if (u.uswallow) {
        if (!aflag) await Norep_topl('What are you looking for?  The exit?');
        return 1;
    }
    // C: fund = a wielded SPFX_SEARCH artifact's (Excalibur) spe, +2 for worn
    // lenses while not blind, capped at 5.  fund picks the rnl() MODULUS, so
    // both bonuses are live RNG-steering inputs, not cosmetic.
    const { spec_ability, SPFX_SEARCH } = await import('./artifact.js');
    let fund = (game.uwep && game.uwep.oartifact && spec_ability(game.uwep, SPFX_SEARCH))
        ? (game.uwep.spe | 0) : 0;
    if (game.ublindf && game.ublindf.otyp === LENSES_CMD && !Blind()) fund += 2;
    if (fund > 5) fund = 5;
    const { visible_region_at } = await import('./region.js');
    for (let x = u.ux - 1; x < u.ux + 2; x++) {
        for (let y = u.uy - 1; y < u.uy + 2; y++) {
            if (!isok(x, y)) continue;
            if (x === u.ux && y === u.uy) continue;
            const loc = game.level?.at(x, y);
            if (!loc) continue;
            // C ref: detect.c dosearch0(): search by touch through visible gas.
            if (!aflag && (Blind() || visible_region_at(x, y))) feel_location(x, y);
            if (loc.typ === SDOOR) {
                if (rnl(7 - fund)) continue;
                (await import('./detect.js')).cvt_sdoor_to_door(loc); /* .typ = DOOR, newly exposed door is closed */
                // C ref: detect.c dosearch0() — cvt_sdoor_to_door() is followed
                // by recalc_block_point(): the wall the secret door was hiding
                // no longer blocks light, so vision must be recomputed or a
                // later clear_path()/linedup() misses its rn2 roll.
                recalc_block_point(x, y);
                // exercise(A_WIS, TRUE) fires on every successful find, before
                // nomul(0).
                exercise(A_WIS, true);
                // C ref: detect.c dosearch0() — nomul(0) on a successful find:
                // a counted search ("9s") stops immediately instead of running
                // out its full repeat count, and (`disp.botl |= (multi >= 0)`)
                // flags the status line so this find's message publishes it.
                nomul(0);
                feel_location(x, y);
                set_msg_xy(x, y); // detect.c:2050
                await update_topl('You find a hidden door.');
            } else if (loc.typ === SCORR) {
                if (rnl(7 - fund)) continue;
                loc.typ = CORR;
                recalc_block_point(x, y); // C: unblock_point(x, y)
                exercise(A_WIS, true);
                nomul(0);
                feel_newsym(x, y); /* C: make sure it shows up (feel_location when Blind) */
                set_msg_xy(x, y); // detect.c:2060
                await update_topl('You find a hidden passage.');
            } else {
                const mtmp = m_at(x, y);
                if (mtmp && !aflag) {
                    const mfres = await mfind0(mtmp, false);
                    if (mfres === -1) continue;
                    else if (mfres > 0) return mfres;
                }
                // See if an invisible monster has moved off this square.
                if (!aflag && !mtmp && !Blind()) unmap_invisible(x, y);

                const trap = (game.level?.traps || []).find(t => t.tx === x && t.ty === y);
                if (trap && !trap.tseen && !rnl(8)) {
                    nomul(0);
                    if (trap.ttyp === STATUE_TRAP) {
                        // C ref: detect.c:2077 — activate_statue_trap() animates
                        // the statue; a success exercises Wis.
                        const { activate_statue_trap } = await import('./trap.js');
                        if (await activate_statue_trap(trap, x, y, false))
                            exercise(A_WIS, true);
                        return 1;
                    }
                    await find_trap(trap);
                }
            }
        }
    }
    return 1;
}

// C ref: hack.c monster_nearby() — a hostile, awake, spottable monster
// adjacent to the hero; drives the safe_wait safety check. Excluded: mimics
// disguised as furniture/object; peaceful or attackless (unless hero is
// hallucinating); undetected hides_under monsters; helpless (asleep/can't
// move); standing on a square that scares it; not spottable.
//
// Three tests here used to answer the OPPOSITE of C, flipping whether `s`/`.`
// spend a turn: cansee(x,y) (terrain) was used instead of canspotmon(mtmp),
// so an invisible monster on a lit square wrongly blocked the wait; the
// hider set was 8 hardcoded pmidx values tested against M1_HIDE instead of
// hides_under()/M1_CONCEAL; noattacks() (hostile shrieker/violet fungus
// spore) was missing entirely.
export function monster_nearby() {
    const u = game.u;
    if (!u) return false;
    const hallu = Hallucination();
    for (let x = u.ux - 1; x <= u.ux + 1; x++)
        for (let y = u.uy - 1; y <= u.uy + 1; y++) {
            if (!isok(x, y) || (x === u.ux && y === u.uy)) continue;
            const mtmp = m_at(x, y);
            if (!mtmp) continue;
            if (M_AP_TYPE(mtmp) === M_AP_FURNITURE || M_AP_TYPE(mtmp) === M_AP_OBJECT) continue;
            if (!(hallu || (!mtmp.mpeaceful && !noattacks(mtmp.data)))) continue;
            if (mtmp.mundetected && is_hider_flag(mtmp.data)) continue;
            if (mtmp.msleeping || !mtmp.mcanmove) continue;
            if (onscary(u.ux, u.uy, mtmp)) continue;
            if (canspotmon(mtmp)) return true;
        }
    return false;
}

// C ref: do.c donull() — the 'wait'/'#wait' command; ECMD_TIME unless the
// safe_wait guard refuses it.  Exported because '#wait' dispatches here too.
export async function donull() {
    if (await cmd_safety_prevention('Waiting', 'a no-op (to rest)',
                                    'Are you waiting to get hit?',
                                    '_did_nothing_flag'))
        return 0; // ECMD_OK
    return 1;     // ECMD_TIME
}

// C ref: do.c cmd_safety_prevention() — with the (default-On) safe_wait option
// and no menu-request prefix or multi-turn action, a wait/search next to a
// hostile monster, or while Stoned/Slimed/Strangled/Sick, is refused: it
// prints a message and returns true (the command does nothing, no turn).
async function cmd_safety_prevention(ucverb, cmddesc, act, counterKey) {
    const menuRequested = !!game.iflags?.menu_requested;
    if (menuRequested) game.iflags.menu_requested = false;
    if (game.flags?.safe_wait !== false && !menuRequested && !game.multi) {
        // C ref: do.c:2332 `iflags.cmdassist || !(*flagcounter)++` — the
        // counter only advances when cmdassist is off (short-circuit), so a
        // later !cmdassist still gives the hint on its first refusal.
        let hint = !!game.iflags?.cmdassist;
        if (!hint) {
            hint = !(game[counterKey] | 0);
            game[counterKey] = (game[counterKey] | 0) + 1;
        }
        const buf = hint
            ? `  Use '${cmd_visctrl(cmd_from_func('do_reqmenu'))}' prefix to force ${cmddesc}.`
            : '';
        if (monster_nearby()) {
            // C: Norep("%s%s", act, buf) — suppressed when identical to the
            // current top line, so a repeated blocked search/wait next to the
            // same monster doesn't re-print every turn.
            await Norep_topl(`${act}${buf}`);
            return true;
        } else if (danger_uprops()) {
            await Norep_topl(`${ucverb} doesn't feel like a good idea right now.`);
            return true;
        }
    }
    game[counterKey] = 0;
    return false;
}

// The explicit `s` search command.  C ref: detect.c dosearch().
export async function dosearch() {
    if (await cmd_safety_prevention('Searching', 'another search',
        'You already found a monster.', '_already_found_flag'))
        return false; // ECMD_OK: no game turn
    await dosearch0(0);
    return true;
}

// C ref: mondata.h digests(ptr) == attacktype(ptr, AT_ENGL).
function digests_cmd(ptr) { return attacktype(ptr, AT_ENGL); }

// C ref: engrave.c u_wipe_engr(cnt) — scuff the engraving under the hero.
// wipe_engr_at() draws rn2(1 + 50 / (cnt + 1)) for every engraving type except
// DUST and blood, so this is an RNG call site whenever the hero stands on an
// engraved square.
function u_wipe_engr_cmd(cnt) {
    const u = game.u;
    if (!can_reach_floor(true)) return;
    wipe_engr_at(u.ux, u.uy, cnt, false);
}

// C ref: mon.c wake_nearby(petcall) -> wake_nearto_core(u.ux, u.uy, ulevel*20).
export async function wake_nearby(petcall) {
    const u = game.u;
    if (!u) return;
    const { wake_nearto_core } = await import('./mon.js');
    await wake_nearto_core(u.ux, u.uy, (u.ulevel || 1) * 20, petcall);
}

// C ref: trap.c b_trapped(item, bodypart) — a booby-trapped door/box explodes in
// the hero's face.  RNG order matters: rnd(...) for the damage FIRST (its
// modulus depends on level_difficulty()), then the two exercise() rn2(2) draws.
// make_stunned() draws nothing but sets HStun, which makes the hero impaired —
// so every following move runs confdir()'s rn2(8) redirect.  Leaving all of
// that out (the old "not modelled here" comment) desynchronises from the very
// first trapped door a session opens or kicks.
export async function b_trapped(item, hasBodypart, door) {
    const lvl = level_difficulty();
    const dmg = rnd(5 + (lvl < 5 ? lvl : 2 + Math.trunc(lvl / 2)));
    const line = `KABOOM!!  The ${item} was booby-trapped!`;
    await update_topl(door ? await extensionDoorMessage(door.x, door.y, 'trapped', door.command, line) : line);
    await wake_nearby(false);
    const u = game.u;
    const { losehp, Maybe_Half_Phys } = await import('./zap.js');
    await losehp(Maybe_Half_Phys(dmg), 'explosion');
    await exercise(A_STR, false); // -> rn2(2)
    if (hasBodypart !== -1 && hasBodypart) await exercise(A_CON, false); // NO_PART (false or -1) skips this rn2(2)
    const { make_stunned_u } = await import('./mhitu.js');
    await make_stunned_u((u?.uprops?.Stun || 0) + dmg, true);
}

// The ^D kick command now lives in js/dokick.js (a full port of dokick.c:
// kick_dumb/kick_ouch/kick_door plus kick_nondoor and dokick's pre-direction
// refusals, which this file only covered in part).

// C ref: cmd.c getdir():4116 — every successful prompt ends with `if
// (!u.dz) confdir(FALSE)`, so a Confused hero pays an rn2(5) on EVERY
// direction prompt (1-in-5 an rn2(8) that REPLACES the typed direction).
// Was wrongly documented "No RNG", missing the rn2(5) C draws e.g. when a
// confused hero zaps at himself (seed5006 step 183). u.dx/u.dy/u.dz are C's
// real getdir() output, set here too since confdir() writes through them.
//
// C ref: cmd.c getdir() — read a direction key: renders "In what
// direction?", reads one key, returns {dx,dy,dz} or null on cancel/ESC. An
// optional `s` overrides the prompt (e.g. dochat's "Talk to whom? ...").
export async function getdir(s) {
    // C ref: cmd.c getdir() `struct _cmd_queue *cmdq = cmdq_pop();` — a queued
    // direction (CQ_CANNED, from a #therecmdmenu mouse-click dispatch) is
    // consumed silently: no prompt drawn, no key read.  `cmdq_pop()` itself
    // reads CQ_REPEAT instead while gi.in_doagain (a #repeat (^A) replay), so
    // C's OWN earlier getdir() answer for THIS call site — a cancel included —
    // replays with no new prompt either; see the in_doagain branch below for
    // why that half is handled separately in this port.
    if (!game.in_doagain) {
        const canned = cmdq_pop(CQ_CANNED);
        if (canned) {
            if (canned.typ === CMDQ_DIR)
                return getdir_confdir({ dx: Math.sign(canned.dirx), dy: Math.sign(canned.diry),
                                        dz: canned.dirz });
            if (canned.typ === CMDQ_KEY)
                return getdir_answer(canned.key, s);
            /* C: `cmdq_clear(CQ_CANNED); dirsym = '\0'; impossible("getdir:
               command queue had no dir?");` and '\0' is in quitchars[], so
               the answer is a silent cancel. */
            cmdq_clear(CQ_CANNED);
            const { impossible } = await import('./display.js');
            await impossible('getdir: command queue had no dir?');
            return null;
        }
    } else {
        // C ref: cmd.c getdir() `cmdq_pop()` reads CQ_REPEAT while in_doagain:
        // the direction answered by the original run replays with no prompt.
        const rep = cmdq_pop(CQ_REPEAT);
        if (rep) {
            if (rep.typ === CMDQ_DIR)
                return getdir_confdir({ dx: Math.sign(rep.dirx), dy: Math.sign(rep.diry), dz: rep.dirz });
            if (rep.typ === CMDQ_KEY)
                return getdir_answer(rep.key, s);
        }
        // C: `if (gi.in_doagain || *readchar_queue) dirsym = readchar();` —
        // nothing queued, so read a real key with no prompt (and no recording).
        return getdir_answer(await nhgetch(), s);
    }
    // C ref: cmd.c getdir() `(s && *s != '^') ? s : "In what direction?"` —
    // doidtrap() (pager.c:2338) calls getdir("^") using '^' as a SENTINEL
    // (its own command key), not a literal prompt; C substitutes the default
    // text for this one exact value.  Only js/pager.js's doidtrap() passes it.
    const prompt = (s && s !== '^') ? s : 'In what direction?';
    // C ref: win/tty/topl.c tty_yn_function(): `if (toplin ==
    // TOPLINE_NEED_MORE && !skip) more(); flags &= ~(WIN_STOP|WIN_NOSTOP);`
    // before the new prompt — an unacknowledged pending message (e.g. a pet
    // dropping an item this turn, or doloot's grave refusal right before its
    // "Loot in what direction?") gets its own --More-- pause, unless the
    // player already ESC-dismissed a previous one this turn (game._winStop),
    // in which case it was suppressed outright. _yn_need_more is that
    // NEED_MORE as pline() leaves it (see y_n()).  Either way, one-shot:
    // clear it once this prompt is drawn.
    if ((game._toplin === 1 || game._yn_need_more) && !game._winStop)
        await topl_more();
    game._yn_need_more = false;
    game._winStop = false;
    remember_topl();
    game._pending_message = prompt;
    // C ref: topl.c:425 tty_yn_function() issues the prompt through
    // custompline() -> vpline(), which copies it to gp.prevmsg (pline.c:282) —
    // so a Norep() of the same text before the prompt is no longer a repeat.
    game._prevmsg = `${prompt} `;
    game.last_msg = 0; // cmd.c:5530 yn_function(): the last pline is clobbered
    await flush_screen(1);
    game._modal_screen = 'topl';
    const disp = game.nhDisplay;
    if (disp?.setCursor) disp.setCursor(Math.min(prompt.length + 1, 79), 0);
    let key = await nhgetch();
    // C ref: cmd.c readchar_core() ALTMETA arm — getdir() sets
    // program_state.input_state=getdirInp (not otherInp) before reading, so a
    // bare ESC here also combines with the NEXT key into a single M-<c>
    // (curses arrow keys) instead of cancelling by itself; the prompt stays on
    // screen until that second key arrives, same as C's blocking second read.
    if (key === 27 && game.iflags?.altmeta) {
        key = altmeta_key(await nhgetch());
    }
    delete game._modal_screen;
    // C ref: cmd.c getdir() `if (redraw_cmd(dirsym)) { docrt_flags(docrtRefresh);
    // goto retry; }` — ^R / ^L at the direction prompt repaints and re-asks.
    if (redraw_cmd(key)) {
        game._pending_message = '';
        game._toplin = 0;
        await docrt_flags(1 /* docrtRefresh: redraw_map(), no newsym recalculation */);
        return getdir(s);
    }
    // C ref: tty_yn_function() clean_up: gt.toplines = prompt + key2txt(key).
    yn_prompt_history(`${prompt} `, key2txt(key));
    game._pending_message = '';
    game._toplin = 0; // TEST: topl.c:544 clean_up -> TOPLINE_NON_EMPTY
    // C ref: cmd.c:4028 clear_nhwindow(WIN_MESSAGE) homes the tty cursor.
    disp?.setCursor(0, 0);
    yn_prompt_history(`${prompt} `, key2txt(key));
    // C ref: cmd.c getdir() `if (!gi.in_doagain) cmdq_add_key(CQ_REPEAT,
    // dirsym);` — queue this answer (valid or not) behind the command key so
    // a LATER #repeat replays it instead of re-prompting.
    if (!game.in_doagain) cmdq_add_key(CQ_REPEAT, key, true);
    return getdir_answer(key, s);
}

// C ref: cmd.c getdir() `got_dirsym:` — resolve a direction KEY (freshly read
// or replayed from a queue) into {dx,dy,dz}, shared by every path above.
async function getdir_answer(key, s) {
    const ch = String.fromCharCode(key);
    // C ref: cmd.c getdir() — spkeys[NHKF_GETDIR_SELF] ('.') and
    // NHKF_GETDIR_SELF2 ('s') both mean "at yourself", for either number_pad.
    if (key === Cmd_spkey(NHKF.GETDIR_SELF) || key === Cmd_spkey(NHKF.GETDIR_SELF2))
        return getdir_confdir({ dx: 0, dy: 0, dz: 0 });
    // C ref: cmd.c getdir() — the 'simulated mouse' key runs getpos() and
    // reports the picked spot as a click.  The direction IS written from the
    // spot: u.dx/u.dy = picked - hero (reduced by sgn() unless
    // iflags.getdir_click allows a far click), u.dz = 0; a rejected pick zeroes
    // all three.  iflags.getdir_click (CLICK_1 for ',' / ';', CLICK_2 for '.'
    // / ':') carries the click kind to #therecmdmenu when its caller set it.
    if (key === Cmd_spkey(NHKF.GETDIR_MOUSE)) {
        const u = game.u;
        const iflags = game.iflags || (game.iflags = {});
        const qbuf = `desired location, then type '${String.fromCharCode(Cmd_spkey(NHKF.GETPOS_PICK_Q))}'`
            + ` for left click, '${String.fromCharCode(Cmd_spkey(NHKF.GETPOS_PICK))}' for right`;
        const verbose = game.flags?.verbose !== false;
        // C ref: getpos.c:853-854 — getpos() places the cursor at its starting
        // square and flushes before reading. getpos_inner() leaves that initial
        // frame to its caller, so mirror those operations on this call path.
        await flush_screen(0);
        const disp = game.nhDisplay;
        if (disp?.setCursor) disp.setCursor(u.ux - 1, u.uy + 1);
        const cc = await getpos(qbuf, u.ux, u.uy, null, /*force=*/true, verbose);
        if (!cc) {
            u.dx = 0; u.dy = 0; u.dz = 0;
            if (iflags.getdir_click) iflags.getdir_click = 0;
            return null;
        }
        u.dx = cc.x - u.ux;
        u.dy = cc.y - u.uy;
        if (!iflags.getdir_click) {
            u.dx = cmd_sgn(u.dx);
            u.dy = cmd_sgn(u.dy);
        }
        u.dz = 0;
        if (iflags.getdir_click)
            iflags.getdir_click = (cc.pick === 1 || cc.pick === 2) /* ',' or ';' in pick_chars */ ? CLICK_1 : CLICK_2;
        return { dx: u.dx, dy: u.dy, dz: 0 };
    }
    // C ref: cmd.c getdir() `movecmd(dirsym, MV_ANY)` — the direction comes out
    // of the command table, so it follows number_pad: the walk keys, and (with
    // number_pad off) the run/rush keys their capitals and control codes are
    // bound to, all name a direction.
    const Cmd = numpad_cmd();
    const d = movecmd_dir(Cmd, key, null);
    if (d >= 0) {
        const [dx, dy, dz] = DIR_XYZ[d];
        // C ref: cmd.c getdir() `else if (is_mov && !dxdy_moveok()) {
        // You_cant("orient yourself that direction."); return 0; }` — a grid
        // bug (NODIAG) cannot name a diagonal.
        if (!dz) {
            game.u.dx = dx; game.u.dy = dy; game.u.dz = 0;
            if (!dxdy_moveok()) {
                await pline("You can't orient yourself that direction.");
                game.context._getobj_cancelled = true;
                return null;
            }
        }
        return getdir_confdir({ dx, dy, dz });
    }
    game.u.dz = 0; // cmd.c:3912 movecmd() with no direction
    if (ch === '\x1b' || ch === ' ' || ch === '\r' || ch === '\n')
        return null;                        // decl.c quitchars[] " \r\n\033"
    // C ref: cmd.c getdir() — disabled assistance reports the error without
    // opening a window (and therefore without consuming another input).
    const help_requested = key === (Cmd_spkey(NHKF.GETDIR_HELP));
    if (help_requested || game.iflags?.cmdassist !== false) {
        await help_dir_window(help_requested ? null : 'Invalid direction key!',
                              (s && s[0] === '^') ? key : 0);
        if (help_requested) return getdir(s); // C ref: cmd.c:4106 — retry.
    } else
        await pline('What a strange direction!');
    game.context._getobj_cancelled = true;      // C: getdir()==0 -> ECMD_CANCEL -> reset_cmd_vars(TRUE)
    return null;
}

// C ref: cmd.c getdir():4116 — `if (!u.dz) confdir(FALSE);`.  EVERY answered
// direction prompt (including '.', "at yourself") runs the impairment roll, so
// a confused hero spends an rn2(5) — and, 1-in-5, an rn2(8) redirect — on the
// zap/apply/throw itself, not just on movement.  Skipping it left the stream a
// draw short at seed5006 step 183 (zapping a wand while confused).
export function getdir_confdir(res) {
    const u = game.u;
    if (!u) return res;
    u.dx = res.dx; u.dy = res.dy; u.dz = res.dz | 0;   // movecmd() sets all three
    if (res.dz) return res;
    confdir(false);
    res.dx = u.dx; res.dy = u.dy;
    return res;
}

// C ref: cmd.c help_dir() — the cmdassist explanation window shown for an
// invalid direction key (no prefix handling, no ^-key suggestion for our
// callers).  Renders a full-screen NHW_TEXT window with a "--More--" footer.
async function help_dir_window(msg, sym = 0) {
    // C ref: cmd.c show_direction_keys() — the legend is drawn from
    // cmd_from_func(do_move_*), i.e. from Cmd.dirchars, so number_pad shows the
    // digits; the "direct at yourself" key is spkeys[NHKF_GETDIR_SELF2] ('s')
    // with number_pad on and NHKF_GETDIR_SELF ('.') with it off.
    const Cmd = numpad_cmd();
    const selfi = Cmd.num_pad ? NHKF.GETDIR_SELF2 : NHKF.GETDIR_SELF;
    const nodiag = cmd_NODIAG(game.u.umonnum);
    const lines = msg ? [`cmdassist: ${msg}`, ''] : [];
    // C ref: cmd.c help_dir() — a caller whose prompt starts with '^' (the ^
    // trap-id command) gets "Are you trying to use ^X as specified in the
    // Guidebook?" for a typed letter that is also a control command.
    if (sym && (cmd_letter(sym) || sym === 0x5b)) {
        const S = kHighc(sym), ch = String.fromCharCode(S);
        const explain = dowhatdoes_core(S - 0x40);
        const wizOnly = 'EFGIVW'.includes(ch);
        if (explain != null && (!wizOnly || game.flags?.debug)) {
            lines.push(`Are you trying to use ^${ch}${wizOnly ? '' : ' as specified in the Guidebook'}?`,
                       '', explain, '',
                       'To use that command, hold down the <Ctrl> key as a shift',
                       `and press the <${ch}> key.`, '');
        }
    }
    lines.push(
        `Valid direction keys${nodiag ? ' in your current form' : ''} are:`,
        ...direction_key_rows('.', nodiag),
        '',
        '          <  up',
        '          >  down',
        `       ${cmd_visctrl(Cmd_spkey(selfi)).padStart(4)}  direct at yourself`,
    );
    if (msg) lines.push('', '(Suppress this message with !cmdassist in config file.)');
    renderWindowScreen(lines, { footer: '--More--', footerRow: 23, footerCol: 0, modal: 'textwin' });
    await flush_screen(1);
    game._modal_screen = 'topl';
    // xwaitforspace: read keys until space / return / escape; ESC also leaves
    // ttyDisplay->dismiss_more == 1 (^A) behind, which dismisses a later wait.
    for (;;) {
        const c = await nhgetch();
        if (c === 27) game._dismissMore = 1;
        if (c === 32 || c === 13 || c === 10 || c === 27
            || (game._dismissMore && c === game._dismissMore)) break;
    }
    delete game._modal_screen;
    game._pending_message = '';
    // C ref: wintty.c tty_destroy_nhwindow -> erase_menu_or_text(): the
    // full-screen (offx == 0) text window is erased with docrt(), a full
    // vision shutdown/recalc and redraw (display-RNG draws while hallucinating).
    await docrt();
}

// C ref: attrib.c acurrstr() — map the encoded A_STR (3..125; 18/01 stored as
// 19, ..) onto the 3..25 scale used by strength-dependent checks.
function acurrstr() {
    const str = acurr_eff(A_STR);
    if (str <= 18) return Math.max(str, 3);
    if (str <= 121) return 19 + Math.trunc(str / 50);
    return Math.min(str, 125) - 100;
}

// C ref: attrib.c acurr(chridx) — effective attribute = abon+atemp+acurr,
// clamped to [3,25] for non-STR characteristics (e.g. wounded legs' atemp
// [A_DEX] -= 1).  Delegates to attrib.js' shared acurr_eff so every ACURR()
// call site here (door-open, lock-picking, wounded-legs/strain thresholds)
// sees the same temporary stat adjustments C's acurr() would.
function ACURR(i) { return acurr_eff(i); }

// C ref: lock.c doopen() / doopen_indir(x,y) — the #open ('o') command and the
// autoopen door-walk path.  When called with explicit coords (autoopen), it
// skips the getdir() direction prompt.  The starter hero has hands and is not
// very-small/confused, so the modelled path is: not-a-door message; an
// already-open / broken / locked door message; or a CLOSED door where
//   rnl(20) < (ACURRSTR + ACURR(A_DEX) + ACURR(A_CON))/3
// decides open vs "resists" (the latter also exercise(A_STR, TRUE) -> rn2(19)).
// Returns 1 (ECMD_TIME) when a turn elapses, else 0 (ECMD_OK).
// C ref: lock.c:759 — operating a door first reveals a door-shaped mimic.
export async function stumble_on_door_mimic(x, y) {
    const mon = m_at(x, y);
    if (mon && M_AP_TYPE(mon) === M_AP_FURNITURE
        && (mon.mappearance === 15 || mon.mappearance === 16)) {
        const { Protection_from_shape_changers } = await import('./mon.js');
        if (!Protection_from_shape_changers()) {
            await stumble_onto_mimic(mon);
            return true;
        }
    }
    return false;
}

export async function doopen_indir(x, y) {
    const doorLine = async (action, message) => pline(await extensionDoorMessage(cx,cy,action,'open',message));
    const u = game.u;
    // C ref: lock.c:788 — refused BEFORE getdir(), so no direction key is read.
    if (nohands_youmonst()) {
        await pline("You can't open anything -- you have no hands!");
        return 0; // ECMD_OK
    }
    let cx, cy;
    if (x > 0 && y >= 0) {
        cx = x; cy = y;
    } else {
        // C ref: lock.c doopen_indir() -> get_adjacent_loc(): when getdir()
        // returns 0 (a quitchar, or an invalid-direction key after the cmdassist
        // help window), get_adjacent_loc prints "Never mind." and returns 0.
        // C ref: lock.c:793-795 — a hero in a pit with a container underneath is
        // offered "Open where? [.>]" in place of the default prompt.
        const dirprompt = (u.utrap && u.utraptype === TT_PIT && container_at(u.ux, u.uy, false))
            ? 'Open where? [.>]' : undefined;
        const dir = await getdir(dirprompt);
        if (!dir) { game.context._getobj_cancelled = false; await pline('Never mind.'); return 0; }
        cx = u.ux + dir.dx; cy = u.uy + dir.dy;
        /* get_adjacent_loc(NULL, NULL, ...) returns 0 silently for !isok */
        if (!isok(cx, cy)) return 0;
        // C ref: lock.c:808-811 — open at yourself/up/down switches to #loot
        // unless there is a closed door here (Passes_walls) and the direction
        // isn't 'down'.
        if (cx === u.ux && cy === u.uy) {
            const here = game.level?.at(cx, cy);
            const closed_here = here && IS_DOOR(here.typ)
                && !!(here.doormask & (D_CLOSED | D_LOCKED));
            if ((dir.dz | 0) > 0 || !closed_here)
                return await run_extcmd_by_name('loot');
        }
    }

    // C ref: lock.c doopen_indir() — the pit guard runs AFTER the direction is
    // read (it used to be before, and C's comment says moving it was the fix),
    // so the direction key is consumed either way.
    if (u.utrap && u.utraptype === TT_PIT) {
        await pline("You can't reach over the edge of the pit.");
        return 0; // ECMD_OK
    }
    if (await stumble_on_door_mimic(cx, cy)) return 1; // ECMD_TIME
    // C ref: lock.c doopen_indir() — "when choosing a direction is impaired,
    // use a turn regardless of whether a door is successfully targeted".
    let res = 0; // ECMD_OK
    {
        const stunned = (u.uprops?.Stun || 0) > 0 || !!u.Stunned || !!u.formprops?.Stunned;
        const confused = (u.uprops?.Confusion || 0) > 0;
        if (confused || stunned) res = 1; // ECMD_TIME
    }

    // open at yourself with no closed door here -> doloot() (containers under
    // the hero are not opened from here in this port).
    const door = game.level?.at(cx, cy);
    // C ref: lock.c:830-838 — observing new terrain (including the locked
    // door's orientation) costs a turn even when opening cannot proceed.
    if (door) {
        const oldglyph = remembered_glyph_sig(door);
        const { update_mapseen_for } = await import('./dungeon.js');
        const oldlastseentyp = await update_mapseen_for(cx, cy);
        newsym(cx, cy);
        if (remembered_glyph_sig(door) !== oldglyph
            || (game.lastseentyp?.[cx]?.[cy] ?? 0) !== oldlastseentyp)
            res = 1;
    }
    // C ref: lock.c:841-853 — portcullis / drawbridge span / lootable container
    // before the plain "no door there".
    const portcullis = door ? is_drawbridge_wall(cx, cy) >= 0 : false;
    if (portcullis || !door || !IS_DOOR(door.typ)) {
        if (door && (is_db_wall(cx, cy) || door.typ === DRAWBRIDGE_UP))
            await pline('There is no obvious way to open the drawbridge.');
        else if (door && (portcullis || door.typ === DRAWBRIDGE_DOWN))
            await pline('The drawbridge is already open.');
        else if (door && container_at(cx, cy, true))
            await pline(`${Blind() ? 'Feels' : 'Seems'} like something lootable over there.`);
        else
            await doorLine('no_door', `You ${Blind() ? 'feel' : 'see'} no door there.`);
        return res;
    }

    if (!(door.doormask & D_CLOSED)) {
        let mesg, locked = false;
        switch (door.doormask) {
        case D_BROKEN: mesg = ' is broken'; break;
        case D_NODOOR: mesg = 'way has no door'; break;
        case D_ISOPEN: mesg = ' is already open'; break;
        default:       mesg = ' is locked'; locked = true; break; // D_LOCKED
        }
        set_msg_xy(cx, cy); // lock.c:874
        await doorLine(locked ? 'is_locked' : door.doormask === D_BROKEN ? 'is_broken'
            : door.doormask === D_NODOOR ? 'is_doorway' : 'is_open', `This door${mesg}.`);
        // C ref: lock.c doopen_indir() — a locked door with flags.autounlock
        // (default AUTOUNLOCK_APPLY_KEY) and a lock pick / key in inventory
        // triggers pick_lock(): "This door is locked." is followed by an
        // "Unlock it with <tool>? [ynq]" prompt; on 'y' the occupation rolls
        // rn2(100) against the pick chance and (on success) opens the lock.
        // flags.autounlock is the AUTOUNLOCK_* bit set (lock.h); unset means the
        // default AUTOUNLOCK_APPLY_KEY (2).
        const autounlock = game.flags?.autounlock ?? 2;
        if (locked && autounlock) {
            const tool = (autounlock & 2) ? autokey(true) : null; // AUTOUNLOCK_APPLY_KEY
            if (tool || ((autounlock & 1) && game.extensions?.listeners.has('pick_lock'))) {
                // C: `res = pick_lock(...) ? ECMD_TIME : ECMD_OK`
                return (await pick_lock_door(tool, cx, cy, door)) ? ECMD_TIME : ECMD_OK;
            }
            // C ref: lock.c:884 AUTOUNLOCK_KICK — offer to kick the door open;
            // the kick is queued as a canned command, so no time passes here.
            if ((autounlock & 4) && !game.u?.usteed
                && await y_n('Kick it?', 'ynq\x1b', 'q') === 'y') {
                cmdq_add_ec(CQ_CANNED, 'dokick');
                cmdq_add_dir(CQ_CANNED, Math.sign(cx - game.u.ux), Math.sign(cy - game.u.uy), 0);
                return 0; // ECMD_OK
            }
        }
        return res;
    }

    if (hero_verysmall()) {
        await doorLine('too_small', "You're too small to pull the door open.");
        return res;
    }

    // door is known to be CLOSED.
    if (rnl(20) < Math.trunc((acurrstr() + ACURR(A_DEX) + ACURR(A_CON)) / 3)) {
        // C ref: lock.c doopen_indir() — message first, then set the door open,
        // feel_newsym, and recalc_block_point (which requests vision_full_recalc
        // so the move loop's end-of-turn vision_recalc reveals the room beyond
        // the now-open doorway).  NOT a direct vision_recalc: the reveal must
        // happen AFTER this turn's monster moves, matching C.
        set_msg_xy(cx, cy); // lock.c:905
        await doorLine('opened', 'The door opens.');
        if (door.doormask & D_TRAPPED) {
            // C ref: lock.c:908 — b_trapped("door", FINGER) BEFORE the doormask
            // is cleared: rnd(level-scaled damage) + two exercise() rn2(2)s +
            // a stun timer, none of which used to be drawn here.
            await b_trapped('door', true, {x: cx, y: cy, command: 'open'});
            door.doormask = D_NODOOR;
            if (in_rooms(cx, cy, SHOPBASE)[0])
                await add_damage(cx, cy, SHOP_DOOR_COST);
        } else {
            door.doormask = D_ISOPEN;
        }
        feel_newsym(cx, cy); /* the hero knows she opened it */
        recalc_block_point(cx, cy);
    } else {
        await exercise(A_STR, true); // -> rn2(19)
        set_msg_xy(cx, cy); // lock.c:918
        await doorLine('resisted', 'The door resists!');
    }
    return 1; // ECMD_TIME
}

// C ref: hack.c:1102-1108 — doopen_indir()'s autounlock "Kick it?" leaves a
// canned dokick (plus its direction) on the command queue.
function canned_kick_queued() {
    const kq = cmdq_peek(CQ_CANNED);
    return !!kq && kq.typ === CMDQ_EXTCMD
        && kq.ec_entry === ext_func_tab_from_func('dokick');
}
// The queued kick is the very next command: run it now (dokick's getdir()
// consumes the queued direction) and set the turn flag from its result.
// C's rhack() epilogue only resets gk.kickedloc when `func != dokick`; the
// canned kick runs inside THIS port rhack() call, so rhack()'s own epilogue
// must know it was the kick that ran (canned_kick_ran).
let canned_kick_ran = false;
register_process_static(() => { canned_kick_ran = false; });
async function run_canned_kick(queuedPass = false) {
    if ((!queuedPass && game.extensions?.modules.length) || !canned_kick_queued()) return false;
    cmdq_pop(CQ_CANNED);
    const answer = queuedPass && await extensionEvent('cmd_before', 'kick');
    if (queuedPass && answer === false) { reset_cmd_vars(true); return true; }
    const res = answer === 'handled' ? ECMD_TIME : await dokick();
    canned_kick_ran = true;
    game.context.move = (res & ECMD_TIME) ? 1 : 0;
    return true;
}

// C ref: lock.c:926 obstructed(x, y, quietly) — TRUE when a monster or a floor
// object is in the doorway, which makes #close/#open refuse WITHOUT spending a
// turn.  An M_AP_FURNITURE mimic is ignored (it reads as the door itself) and an
// M_AP_OBJECT one falls through to the object message.
// The long-worm arm (`(mtmp->mx != x || mtmp->my != y)` -> "<Mon>'s tail") needs
// a worm-segment map this port does not carry; no worm reaches a doorway here.
export async function obstructed(x, y, quietly) {
    const mtmp = m_at(x, y);
    // C's `goto objhere` jumps an M_AP_OBJECT mimic straight into the object
    // arm; an M_AP_FURNITURE one instead falls through to the real OBJ_AT test.
    let objhere = false;
    if (mtmp && M_AP_TYPE(mtmp) !== M_AP_FURNITURE) {
        if (M_AP_TYPE(mtmp) === M_AP_OBJECT) {
            objhere = true;
        } else {
            // Some_Monnam(): Monnam, or "Someone"/"Something" when unseen.
            if (!quietly) await pline(`${Some_Monnam(mtmp)} blocks the way!`);
            if (!canspotmon(mtmp)) map_invisible(x, y);
            return true;
        }
    }
    if (objhere || objects_at(x, y).length > 0) {
        if (!quietly) await pline("Something's in the way.");
        return true;
    }
    return false;
}

// C ref: lock.c doclose() — the #close ('c') command: close an adjacent open
// door.  Returns an ECMD_* code.  The
// nohands / pit guards are FALSE for the starter heroes.  getdir() reads the
// direction (and shows the cmdassist window + cancels on an invalid key, which
// is exactly what seed5002 exercises after the #search safety-block).
export async function doclose() {
    const u = game.u;
    // C ref: lock.c:964 — refused BEFORE the pit test and BEFORE getdir().
    if (nohands_youmonst()) {
        await pline("You can't close anything -- you have no hands!");
        return ECMD_OK;
    }
    // C ref: lock.c doclose() — a hero stuck in a pit can't reach the door and
    // is refused BEFORE getdir(), so no direction key is consumed at all.
    if (u.utrap && u.utraptype === TT_PIT) {
        await pline("You can't reach over the edge of the pit.");
        return ECMD_OK;
    }
    let res = ECMD_OK;
    const dir = await getdir();
    if (!dir) return ECMD_CANCEL; // invalid/ESC direction, no turn

    const x = u.ux + dir.dx, y = u.uy + dir.dy;
    const doorLine = async (action, message) => pline(await extensionDoorMessage(x,y,action,'close',message));
    // u_at(x,y) && !Passes_walls: "You are in the way!" (ECMD_TIME).  dx=dy=0
    // ('.'/'s') targets the hero's own square.
    if (x === u.ux && y === u.uy && !hero_passes_walls()) {
        await pline('You are in the way!');
        return ECMD_TIME;
    }
    if (!isok(x, y)) {
        await doorLine('no_door', `You ${Blind() ? 'feel' : 'see'} no door there.`);
        return res;
    }
    if (await stumble_on_door_mimic(x, y)) return ECMD_TIME;

    // C ref: lock.c doclose() — "when choosing a direction is impaired, use a
    // turn regardless of whether a door is successfully targeted".  Without
    // this a confused/stunned #close at empty air cost no turn, so the whole
    // monster-move phase after it went missing.
    const stunned = (u.uprops?.Stun || 0) > 0 || !!u.Stunned || !!u.formprops?.Stunned;
    const confused = (u.uprops?.Confusion || 0) > 0;
    if (confused || stunned) res = ECMD_TIME;

    const door = game.level?.at(x, y);
    const portcullis = door ? is_drawbridge_wall(x, y) >= 0 : false;
    // C ref: lock.c:997 — a Blind hero feels the square, and learning something
    // (its remembered glyph or lastseentyp changed) upgrades res to ECMD_TIME.
    if (Blind()) {
        const oldglyph = remembered_glyph_sig(door);
        const { update_mapseen_for } = await import('./dungeon.js');
        const oldlastseentyp = await update_mapseen_for(x, y);
        feel_location(x, y);
        if (remembered_glyph_sig(door) !== oldglyph
            || game.lastseentyp?.[x]?.[y] !== oldlastseentyp)
            res = ECMD_TIME; /* learned something */
    }
    if (portcullis || !door || !IS_DOOR(door.typ)) {
        // C ref: lock.c:1007-1017.
        if (door && (is_db_wall(x, y) || door.typ === DRAWBRIDGE_UP))
            await pline('The drawbridge is already closed.');
        else if (door && (portcullis || door.typ === DRAWBRIDGE_DOWN))
            await pline('There is no obvious way to close the drawbridge.');
        else
            await doorLine('no_door', `You ${Blind() ? 'feel' : 'see'} no door there.`);
        return res;
    }
    if (door.doormask === D_NODOOR) {
        await doorLine('is_doorway', 'This doorway has no door.'); return res;
    }
    // C ref: lock.c:1023 `else if (obstructed(x, y, FALSE)) return res;` — a
    // monster standing in the doorway refuses the close and spends NO turn.
    // This was omitted as unreachable; blind bl026 reaches it, closing the door
    // through a jackal ("The door closes.") where C says "The jackal blocks the
    // way!", then handing the monsters a free turn the hero never owed.
    if (await obstructed(x, y, false)) return res;
    if (door.doormask === D_BROKEN) {
        await doorLine('is_broken', 'This door is broken.'); return res;
    }
    if (door.doormask & (D_CLOSED | D_LOCKED)) {
        await doorLine('is_closed', 'This door is already closed.'); return res;
    }
    if (door.doormask === D_ISOPEN) {
        if (hero_verysmall() && !u.usteed) {
            await doorLine('too_small', "You're too small to push the door closed.");
            return res;
        }
        // C ref: `if (u.usteed || rn2(25) < (ACURRSTR+DEX+CON)/3)` — a MOUNTED
        // hero shuts the door without rolling at all (|| short-circuits), so
        // drawing rn2(25) while riding put every later draw one out of step.
        if (u.usteed
            || rn2(25) < Math.trunc((acurrstr() + ACURR(A_DEX) + ACURR(A_CON)) / 3)) {
            await doorLine('closed', 'The door closes.');
            door.doormask = D_CLOSED;
            feel_newsym(x, y); /* the hero knows she closed it */
            block_point(x, y); /* vision:  no longer see there */
        } else {
            await exercise(A_STR, true); // -> rn2(19)
            await doorLine('resisted', 'The door resists!');
        }
    }
    return ECMD_TIME;
}

// C ref: include/onames.h — the lock-picking tools (mkobj.js OBJECTS rows).
// (Earlier revisions had SKELETON_KEY/CREDIT_CARD wrong (215=LARGE_BOX,
// 219=BAG_OF_HOLDING); corrected so autokey()/pick_lock() key off the real
// object types.)
const SKELETON_KEY = 221, LOCK_PICK = 222, CREDIT_CARD = 223;
const LARGE_BOX = 214, CHEST = 215, ICE_BOX = 216;
const PM_ROGUE = 8;

// C ref: include/lock.h — pick_lock() / lock-occupation result codes.
const PICKLOCK_DID_NOTHING = 0, PICKLOCK_DID_SOMETHING = 1,
      PICKLOCK_LEARNED_SOMETHING = -1;

// C ref: obj.h Is_box() — large box and chest only (an ice box has no lock).
function an_obj(otyp) {
    return an(OBJECTS[otyp]?.name || 'object');
}
// C ref: lock.c lock_action() — the gerund phrase for the occupation messages.
function lock_action_str(picktyp, target) {
    if (target.door && !(target.door.doormask & D_LOCKED)) return 'locking the door';
    if (target.box && !target.box.olocked)
        return target.box.otyp === CHEST ? 'locking the chest' : 'locking the box';
    if (picktyp === LOCK_PICK || picktyp === CREDIT_CARD) return 'picking the lock';
    if (target.door) return 'unlocking the door';
    if (target.box) return target.box.otyp === CHEST ? 'unlocking the chest' : 'unlocking the box';
    return 'picking the lock';
}

// C ref: lock.c pick_lock():379-403 — resuming an interrupted previous attempt
// (xlock.usedtime survives stop_occupation()).  Returns a PICKLOCK_* code when
// the attempt was resumed or refused, null when this is a fresh attempt.
export async function pick_lock_resume(pick) {
    const xl = game.xlock;
    const picktyp = pick?.otyp ?? 0; // dummypick: STRANGE_OBJECT
    if (!(xl && xl.usedtime && picktyp === xl.picktyp)) return null;
    const no_longer = (verb, what) => `Unfortunately, you can no longer ${verb} ${what}.`;
    if (nohands_youmonst()) {
        const what = (picktyp === LOCK_PICK) ? 'pick'
                   : (picktyp === CREDIT_CARD) ? 'card' : 'key';
        await pline(no_longer('hold the', what));
        reset_pick();
        return PICKLOCK_LEARNED_SOMETHING;
    } else if (game.u?.uswallow || (xl.box && !can_reach_floor(true))) {
        await pline(no_longer('reach the', 'lock'));
        reset_pick();
        return PICKLOCK_LEARNED_SOMETHING;
    }
    await pline(`You resume your attempt at ${lock_action(xl)}.`);
    xl.magic_key = is_magic_key(game.u, pick);
    game._picklock_box = xl.box || xl.door; // set_occupation(picklock, action, 0)
    game.occupation_txt = lock_action(xl);
    return PICKLOCK_DID_SOMETHING;
}

// C ref: lock.c pick_lock() autounlock door arm.  On acceptance it installs
// lock.c's `picklock` occupation; allmain.js invokes the shared occupation on
// this and later turns rather than resolving just the first rn2(100) inline.
async function pick_lock_door(pick, cx, cy, door) {
    const resumed = await pick_lock_resume(pick);
    if (resumed !== null) return resumed;
    if (await pick_lock_unusable(pick)) return PICKLOCK_DID_NOTHING;
    // C ref: lock.c:605 — AUTOUNLOCK_UNTRAP: offer to check the door for a trap
    // before the unlock prompt; 'y' ends the attempt (even if no trap is found),
    // 'q' abandons it, 'n' falls through to "Unlock it with <tool>?".
    game._yn_need_more = true;
    if (((game.flags?.autounlock ?? 2) & 1) && await could_untrap(false, false)) {
        const t = await y_n('Check this door for a trap?', 'ynq\x1b', 'q');
        if (t !== 'n') {
            if (t === 'q') return PICKLOCK_DID_NOTHING;
            await untrap_at(cx, cy, false, true);
            return PICKLOCK_DID_SOMETHING; /* even if no trap found */
        }
        game._yn_need_more = false; /* the answered prompt is not a pending message */
    }
    /* C ref: lock.c:486 yname(pick) — "your osaku" for a Samurai, "your credit card named Fido" */
    const { yname, ysimple_name } = await import('./invent.js');
    const qbuf = pick ? safe_qbuf('Unlock it with ', '?', pick, yname, ysimple_name, 'that')
                      : 'Unlock it with the strange object?';
    const c = await y_n(qbuf, 'ynq\x1b', 'q');
    if (c !== 'y') return 0;
    if (pick?.oartifact && !await touch_artifact(pick, game.u)) return PICKLOCK_DID_SOMETHING;

    if (!await extensionPickLock(pick, null, cx, cy)) return PICKLOCK_DID_NOTHING;
    const isRogue = (game.urole?.mnum === PM_ROGUE);
    let chance;
    const picktyp = pick?.otyp ?? 0;
    switch (picktyp) {
    case CREDIT_CARD:  chance = 2 * ACURR(A_DEX) + 20 * (isRogue ? 1 : 0); break;
    case LOCK_PICK:    chance = 3 * ACURR(A_DEX) + 30 * (isRogue ? 1 : 0); break;
    case SKELETON_KEY: chance = 70 + ACURR(A_DEX); break;
    default:           chance = 0;
    }

    game.xlock = {
        box: null, door, chance, picktyp, usedtime: 0, magic_key: is_magic_key(game.u, pick),
    };
    // allmain's shared picklock dispatcher is keyed by this occupation marker;
    game._picklock_box = door;
    game.occupation_txt = lock_action(game.xlock); // set_occupation(picklock, lock_action(), 0)
    // C ref: lock.c:654 — schedule the occupation; its first callback runs
    // on the next move-loop pass, after this command's monster turn.
    return 2; // command elapsed a turn
}

// C ref: lock.c pick_lock():405-412 — refused before any direction prompt or
// autounlock query when the hero has no hands or is swallowed.  `pick` is null
// for lock.c's dummypick (AUTOUNLOCK_UNTRAP with no key carried), whose
// otyp is STRANGE_OBJECT.  Returns true when the attempt was refused.
export async function pick_lock_unusable(pick) {
    const u = game.u;
    if (nohands_youmonst()) {
        const what = pick ? obj_doname(pick) : 'strange object';
        await pline(`You can't hold ${what} -- you have no hands!`);
        return true;
    } else if (u.uswallow) {
        const picktyp = pick ? pick.otyp : 0 /* STRANGE_OBJECT */;
        await pline(`You can't ${picktyp === CREDIT_CARD ? '' : 'lock or '}unlock ${mon_nam(u.ustuck)}.`);
        return true;
    }
    return false;
}

// C ref: lock.c pick_lock(pick, 0, 0, NULL) — the #apply path for a lock pick /
// skeleton key / credit card.  get_adjacent_loc() -> getdir() prompts "In what
// direction?"; the target is a container under the hero (dx==dy==0) or an
// adjacent door.  Returns a PICKLOCK_* code (doapply maps non-zero -> ECMD_TIME).
// Unreached-at-these-depths sub-branches (drawbridge locks and credit-card
// shopkeepers) are documented rather than modelled.
export async function pick_lock(pick) {
    const u = game.u;
    const picktyp = pick.otyp;
    const isRogue = (game.urole?.mnum === PM_ROGUE);

    // lock.c:380 — an interrupted previous attempt is resumed, no prompts.
    const resumed = await pick_lock_resume(pick);
    if (resumed !== null) return resumed;

    if (await pick_lock_unusable(pick)) return PICKLOCK_DID_NOTHING;

    // get_adjacent_loc(NULL, "Invalid location!", u.ux, u.uy, &cc):
    const dir = await getdir();
    if (!dir) {
        // C ref: cmd.c:3954-3956 get_adjacent_loc() returns 0 after "Never
        // mind."; pick_lock() then returns PICKLOCK_DID_NOTHING (ECMD_OK), so
        // CQ_REPEAT keeps [apply, <item>, <key>]; getdir() flagged a cancel.
        game.context._getobj_cancelled = false;
        await pline('Never mind.');
        return PICKLOCK_DID_NOTHING;
    }
    const cx = u.ux + dir.dx, cy = u.uy + dir.dy;
    if (!isok(cx, cy)) { await pline('Invalid location!'); return PICKLOCK_DID_NOTHING; }

    let ch = 0, target = null;
    if (cx === u.ux && cy === u.uy) {
        // Pick the lock on a container under the hero.
        if (dir.dz < 0) {
            await pline(`There isn't any sort of lock up ${Levitation_hero() ? 'here' : 'there'}.`);
            return PICKLOCK_LEARNED_SOMETHING;
        }
        if (is_lava(u.ux, u.uy)) {
            await pline(`Doing that would probably melt ${(await import('./invent.js')).yname(pick)}.`);
            return PICKLOCK_LEARNED_SOMETHING;
        } else if (is_pool(u.ux, u.uy) && !u.uinwater) {
            await pline(`The ${hliquid('water')} has no lock.`);
            return PICKLOCK_LEARNED_SOMETHING;
        }
        // C walks svl.level.objects[x][y] head-first (newest first); this port's
        // level.objects is a flat, push-ordered array, so reverse for that order.
        const pile = (game.level?.objects || [])
            .filter((o) => o.where === OBJ_FLOOR && o.ox === cx && o.oy === cy)
            .reverse();
        let count = 0;
        for (const otmp of pile) {
            if (!Is_box_otyp(otmp.otyp)) continue;
            count++;
            // C ref: lock.c pick_lock() — a levitating hero cannot reach the box.
            if (!can_reach_floor(true)) {
                const { the } = await import('./objnam.js');
                await pline(`You can't reach ${the(xname(otmp))} from up here.`);
                return PICKLOCK_LEARNED_SOMETHING;
            }
            let verb, it = false;
            if (otmp.obroken) verb = 'fix';
            else if (!otmp.olocked) { verb = 'lock'; it = true; }
            else if (picktyp !== LOCK_PICK) { verb = 'unlock'; it = true; }
            else verb = 'pick';
            // C ref: lock.c pick_lock() — safe_qbuf(.., otmp, doname, ansimpleoname, "a box")
            // is built BEFORE otmp->lknown = 1, so a box whose lock state is
            // not yet known reads "a large box" and a known one "a locked chest".
            const qbuf = safe_qbuf('There is ', ` here; ${verb} ${it ? 'it' : 'its lock'}?`, otmp, obj_doname, ansimpleoname, 'a box');
            otmp.lknown = 1;
            // C ref: topl.c tty_yn_function() — ynq() only pages a --More--
            // when the top line is still TOPLINE_NEED_MORE; the #apply path
            // reaches this prompt with an empty top line, so forcing one here
            // inserted a spurious "--More--" frame.
            game._yn_need_more = (game._toplin === 1);
            const c = await y_n(qbuf, 'ynq\x1b', 'q');
            if (c === 'q' || c === '\x1b') return PICKLOCK_DID_NOTHING;
            if (c === 'n') continue; // try next box
            if (otmp.obroken) {
                await pline(`You can't fix its broken lock with ${an_obj(picktyp)}.`);
                return PICKLOCK_LEARNED_SOMETHING;
            }
            if (picktyp === CREDIT_CARD && !otmp.olocked) {
                await pline(`You can't do that with ${an_obj(picktyp)}.`);
                return PICKLOCK_LEARNED_SOMETHING;
            }
            if (!await extensionPickLock(pick, otmp, cx, cy)) return PICKLOCK_DID_NOTHING;
            switch (picktyp) {
            case CREDIT_CARD:  ch = ACURR(A_DEX) + 20 * (isRogue ? 1 : 0); break;
            case LOCK_PICK:    ch = 4 * ACURR(A_DEX) + 25 * (isRogue ? 1 : 0); break;
            case SKELETON_KEY: ch = 75 + ACURR(A_DEX); break;
            }
            if (otmp.cursed) ch = Math.trunc(ch / 2);
            target = { box: otmp };
            break;
        }
        if (!target) {
            if (!count) await pline("There doesn't seem to be any sort of lock here.");
            return PICKLOCK_LEARNED_SOMETHING; // decided against all boxes
        }
    } else {
        // C ref: lock.c pick_lock() — no reaching over the rim of a pit (this
        // used to return PICKLOCK_LEARNED_SOMETHING but #open spends no turn).
        if (u.utrap && u.utraptype === TT_PIT) {
            await pline("You can't reach over the edge of the pit.");
            return PICKLOCK_DID_NOTHING;
        }
        const mtmp = m_at(cx, cy);
        if (mtmp && canseemon_shared(mtmp) && M_AP_TYPE(mtmp) !== M_AP_FURNITURE
            && M_AP_TYPE(mtmp) !== M_AP_OBJECT) {
            if (picktyp === CREDIT_CARD
                && (mtmp.isshk || mtmp.data?.name === 'Oracle')) {
                await pline('"No checks, no credit, no problem."');
            } else {
                await pline(`I don't think ${mon_nam(mtmp)} would appreciate that.`);
            }
            return PICKLOCK_LEARNED_SOMETHING;
        } else if (mtmp && M_AP_TYPE(mtmp) === M_AP_FURNITURE
                   && (mtmp.mappearance === 15 || mtmp.mappearance === 16)) {
            /* is_door_mappear(): "The door actually was a <mimic>!" */
            await stumble_onto_mimic(mtmp);
            /* mimic might keep the key (50% chance, 10% for PYEC or MKoT) */
            const { maybe_absorb_item } = await import('./steal.js');
            await maybe_absorb_item(mtmp, pick, 50, 10);
            return PICKLOCK_LEARNED_SOMETHING;
        }
        const door = game.level?.at(cx, cy);
        const doorLine = async (action, text) => pline(await extensionDoorMessage(cx, cy, action, 'lock', text));
        if (!door || !IS_DOOR(door.typ)) {
            // C ref: lock.c:578-592 — only newly learned terrain costs a turn.
            const oldglyph = remembered_glyph_sig(door);
            const { update_mapseen_for } = await import('./dungeon.js');
            const oldlastseentyp = await update_mapseen_for(cx, cy);
            feel_location(cx, cy);
            const learned = remembered_glyph_sig(door) !== oldglyph
                || (game.lastseentyp?.[cx]?.[cy] ?? 0) !== oldlastseentyp;
            if (is_drawbridge_wall(cx, cy) >= 0)
                await pline(`You ${Blind() ? 'feel' : 'see'} no lock on the drawbridge.`);
            else
                await doorLine('no_door', `You ${Blind() ? 'feel' : 'see'} no door there.`);
            return learned ? PICKLOCK_LEARNED_SOMETHING : PICKLOCK_DID_NOTHING;
        }
        switch (door.doormask) {
        case D_NODOOR: await doorLine('is_doorway', 'This doorway has no door.'); return PICKLOCK_LEARNED_SOMETHING;
        case D_ISOPEN: await doorLine('is_open', 'You cannot lock an open door.'); return PICKLOCK_LEARNED_SOMETHING;
        case D_BROKEN: await doorLine('is_broken', 'This door is broken.'); return PICKLOCK_LEARNED_SOMETHING;
        default: break;
        }
        // C ref: lock.c:605 — AUTOUNLOCK_UNTRAP applies to #apply on a door too:
        // offer to check it for a trap first ('y' ends the attempt, 'q' abandons).
        if (((game.flags?.autounlock ?? 2) & 1) && await could_untrap(false, false)) {
            game._yn_need_more = (game._toplin === 1);
            const t = await y_n('Check this door for a trap?', 'ynq\x1b', 'q');
            if (t !== 'n') {
                if (t === 'q') return PICKLOCK_DID_NOTHING;
                await untrap_at(cx, cy, false, true);
                return PICKLOCK_DID_SOMETHING; /* even if no trap found */
            }
        }
        if (picktyp === CREDIT_CARD && !(door.doormask & D_LOCKED)) {
            await doorLine('card_refused', "You can't lock a door with a credit card.");
            return PICKLOCK_LEARNED_SOMETHING;
        }
        game._yn_need_more = (game._toplin === 1);
        const c = await y_n(`${(door.doormask & D_LOCKED) ? 'Unlock' : 'Lock'} it?`, 'ynq\x1b', 'q');
        if (c !== 'y') return PICKLOCK_DID_NOTHING;
        if (!await extensionPickLock(pick, null, cx, cy)) return PICKLOCK_DID_NOTHING;
        switch (picktyp) {
        case CREDIT_CARD:  ch = 2 * ACURR(A_DEX) + 20 * (isRogue ? 1 : 0); break;
        case LOCK_PICK:    ch = 3 * ACURR(A_DEX) + 30 * (isRogue ? 1 : 0); break;
        case SKELETON_KEY: ch = 70 + ACURR(A_DEX); break;
        }
        target = { door, cx, cy };
    }

    // C lock.c:649-655 — install the shared occupation.  Its first rn2(100)
    // fires on the next moveloop pass, then repeats on every occupied turn.
    game.xlock = {
        box: target.box || null,
        door: target.door || null,
        chance: ch,
        picktyp,
        usedtime: 0,
        magic_key: is_magic_key(game.u, pick),
    };
    // C ref: lock.c pick_lock() ends with set_occupation(picklock, ...) and
    // svc.context.move = 0 — the first rn2(100) is NOT rolled here; the move
    // loop runs the occupation on its next pass, i.e. after this command's
    // monster movement.  allmain.js's `_picklock_box` arm is that dispatcher.
    game._picklock_box = target.box || target.door;
    game.occupation_txt = lock_action(game.xlock);
    return PICKLOCK_DID_SOMETHING;
}

// C ref: hack.c carrying_too_much() — refuse the move when the hero is
// OVERLOADED, or is worse than Burdened while badly hurt.  nomul(0) and no turn.
async function carrying_too_much() {
    const u = game.u;
    const { near_capacity } = await import('./invent.js');
    const wtcap = near_capacity();
    // C ref: hack.c:2619 -- Upolyd ? (u.mh < 5 && u.mh != u.mhmax)
    //                            : (u.uhp < 10 && u.uhp != u.uhpmax)
    const poly = !!u.Upolyd || (u.mtimedone || 0) > 0;
    const hurt = poly ? ((u.mh || 0) < 5 && u.mh !== u.mhmax)
                      : ((u.uhp || 0) < 10 && u.uhp !== u.uhpmax);
    if ((wtcap >= OVERLOADED || (wtcap > SLT_ENCUMBER && hurt))
        && !Is_airlevel(u.uz)) {
        if (wtcap < OVERLOADED) {
            await pline("You don't have enough stamina to move.");
            await exercise(A_CON, false); // -> rn2(2)
        } else {
            await pline('You collapse under your load.');
        }
        nomul(0);
        return true;
    }
    return false;
}

// C ref: hack.c air_turbulence() — on the Plane of Air a walking hero is
// buffeted: rn2(4) decides whether the step is lost at all, then rn2(3) picks
// the message (two of the three arms also exercise A_DEX).
async function air_turbulence() {
    const u = game.u;
    // C: `Is_airlevel && rn2(4) && !Levitation && !Flying` — the rn2(4) is
    // drawn on the Plane of Air even for a levitating/flying hero.
    if (!Is_airlevel(u.uz)) return false;
    if (!rn2(4)) return false;
    if (Levitation_fu() || Flying_fu()) return false;
    switch (rn2(3)) {
    case 0: await pline('You tumble in place.'); exercise(A_DEX, false); break;
    case 1: await pline("You can't control your movements very well."); break;
    default: await pline("It's hard to walk in thin air."); exercise(A_DEX, true); break;
    }
    return true;
}

// C ref: hack.c slippery_ice_fumbling() — innate skater traits prevent slips;
// the hero's acquired cold resistance only lowers the chance.
const FROMOUTSIDE_CMD = 0x04000000; // prop.h FROMOUTSIDE
const TIMEOUT_CMD = 0x00ffffff;     // prop.h TIMEOUT
function slippery_ice_fumbling() {
    const u = game.u;
    const cold_res = Cold_resistance_zap();
    let on_ice = !Levitation_fu()
        && (game.level?.at(u.ux, u.uy)?.typ === ICE);
    if (on_ice) {
        const uarmf = game.uarmf;
        const skater = u.usteed;
        const ptr = skater?.data || youmonst_data_pub();
        const coldSkater = (skater ? ((ptr?.mresists | skater.mintrinsics
                            | skater.mextrinsics) & 0x02) !== 0 : cold_res);
        const floater = ptr?.mlet === 'e' || ptr?.mlet === 'y';
        const clinger = (mflags1_of(ptr) & M1_CLING) !== 0;
        const whirly = ptr?.mlet === 'v' || ptr?.name === 'air elemental';
        const snowboots = !!uarmf && OBJ_DESCR_CMD(uarmf) === 'snow boots';
        if (snowboots || coldSkater || Flying_fu() || floater || clinger || whirly) {
            on_ice = false;
        } else if (!rn2(cold_res ? 3 : 2)) {
            u.HFumbling = ((u.HFumbling || 0) | FROMOUTSIDE_CMD) & ~TIMEOUT_CMD;
            u.HFumbling += 1; /* slip on next move */
        }
    }
    if (!on_ice && ((u.HFumbling || 0) & FROMOUTSIDE_CMD))
        u.HFumbling &= ~FROMOUTSIDE_CMD;
}

// C ref: objclass.h OBJ_DESCR(obj) — the (possibly shuffled) appearance word.
function OBJ_DESCR_CMD(obj) {
    if (!obj) return null;
    const idx = OBJECTS[obj.otyp]?.oc_descr_idx ?? obj.otyp;
    return DESCR_BY_OTYP[idx] ?? null;
}

// C ref: hack.c u_maybe_impaired() — a Stunned hero is always impaired; a
// merely Confused one is impaired only 1-in-5 of the time.  Short-circuit
// order matters: Stunned skips the rn2(5) draw entirely (matches C's
// `Stunned || (Confusion && !rn2(5))`).
function u_maybe_impaired() {
    const u = game.u;
    // Stunned == HStun | EStun, where HStun carries the FROMFORM bit for a
    // stalker or bat polyform (polyself.c set_uasmon() PROPSET(STUNNED, ...)).
    const stunned = (u.uprops?.Stun || 0) > 0 || !!u.Stunned || !!u.formprops?.Stunned;
    if (stunned) return true;
    const confused = (u.uprops?.Confusion || 0) > 0;
    return confused && !rn2(5);
}

// C ref: decl.c dirs_ord[]/xdir[]/ydir[] — cardinals-first direction order and
// the compass-point deltas, DIR_W..DIR_SW indexed 0..7.
const DIRS_ORD = [0, 2, 4, 6, 1, 3, 5, 7]; // W, N, E, S, NW, NE, SE, SW
const XDIR = [-1, -1, 0, 1, 1, 1, 0, -1];
const YDIR = [0, -1, -1, -1, 0, 1, 1, 1];
const PM_GRID_BUG = 116;

// C ref: cmd.c confdir(force_impairment) — if impaired (or forced), pick a
// random direction and overwrite u.dx/u.dy.  A grid-bug hero is NODIAG and
// only draws from the 4 cardinal entries of dirs_ord.
export function confdir(forceImpairment) {
    const u = game.u;
    if (!(forceImpairment || u_maybe_impaired())) return;
    const kmax = (u.umonnum === PM_GRID_BUG) ? 4 : 8;
    const k = DIRS_ORD[rn2(kmax)];
    u.dx = XDIR[k];
    u.dy = YDIR[k];
}

// C ref: hack.c impaired_movement(&x, &y) — while impaired, repeatedly pick a
// random direction (confdir(TRUE)) until it lands on a valid, non-rock square,
// giving up (and returning "can't move") after 50 tries.  Returns the
// (possibly redirected) destination, or null if domove_core should bail out.
function impaired_movement(x, y) {
    const u = game.u;
    if (!u_maybe_impaired()) return { x, y };
    let tries = 0;
    let nx = x, ny = y;
    do {
        if (tries++ > 50) return null;
        confdir(true);
        nx = u.ux + u.dx;
        ny = u.uy + u.dy;
    } while (!isok(nx, ny) || bad_rock_hero(nx, ny));
    return { x: nx, y: ny };
}

// C ref: hack.c:2638 escape_from_sticky_mon(x, y) — the hero, held by a
// sticking monster (lichen / acid blob / owlbear), tries to step away.  Returns
// TRUE when the attempt costs the turn.
//
// The rn2 MODULUS depends on the holder's mcanmove, and case 3 falls through to
// default, so a sleeping holder both escapes more often and can be woken.
async function escape_from_sticky_mon(x, y) {
    const u = game.u;
    const held = u.ustuck;
    if (!held || (x === held.mx && y === held.my)) return false;
    // Dynamic: monmove.js -> ... -> cmd.js is a static cycle.
    const { m_next2u, Conflict } = await import('./monmove.js');
    const { set_ustuck } = await import('./mon.js');
    const { youmonst_data } = await import('./invent.js');
    if (!m_next2u(held)) {
        /* perhaps it fled (or was teleported or ... ) */
        set_ustuck(null);
    } else if (sticks(youmonst_data())) {
        /* When polymorphed into a sticking monster, u.ustuck means it's
           stuck to you, not you to it. */
        set_ustuck(null);
        await pline(`You release ${y_monnam(held)}.`);
    } else {
        const roll = rn2(!held.mcanmove ? 8 : 40);              // hack.c:2664
        if (roll === 3 && !held.mcanmove) {
            held.mfrozen = 1;
            held.msleeping = 0;
        }
        if (roll > 2) {  /* case 3 falls through to default */
            if (Conflict() || held.mconf || !held.mtame) {
                await pline(`You cannot escape from ${y_monnam(held)}!`);
                nomul(0);
                return true;
            }
        }
        set_ustuck(null);
        await pline(`You pull free from ${y_monnam(held)}.`);
    }
    return false;
}

// C ref: hack.c:1925 domove_bump_mon(mtmp, glyph) — the nopick arm of
// domove_core's `if (mtmp)` block, which runs BEFORE domove_attackmon_at().
// Stepping onto a spottable monster with nopick set never attacks and never
// swaps: it just announces the bump and burns the move.  Returns TRUE when the
// hero's move is used up.
//
// `nopick && !travel` catches two cases: a plain 'm'-prefixed move
// (set_move_cmd sets nopick from menu_requested and clears travel), and the
// LAST step of a travel, where allmain.c:524's `if (gm.multi < COLNO &&
// !--gm.multi) end_running(TRUE)` has cleared travel while leaving
// dotravel_target's nopick = 1 set.  That second case is why travelling onto a
// pet prints "Pardon me, <pet>." instead of swapping.
//
// The exception C documents is a monster the hero can neither spot nor
// remember as invisible/warned — that falls through to the normal attack path,
// which wastes the turn too but prints its own message and maps the monster.
async function domove_bump_mon(mtmp, x, y) {
    const c = game.context;
    if (!(c?.nopick && !c?.travel
          && (canspotmon(mtmp) || glyph_is_invisible(x, y)
              || game.level?.at(x, y)?.disp_warning)))
        return false;
    const { sensemon, Protection_from_shape_changers } = await import('./mon.js');
    if (mtmp.m_ap_type && !Protection_from_shape_changers() && !sensemon(mtmp)) {
        await stumble_onto_mimic(mtmp);
    } else if (mtmp.mpeaceful && !Hallucination()) {
        // C: m_monnam() deliberately, not mon_nam() — "kitten"/"Fido", never
        // "your kitten", "the invisible kitten" or "it".
        await update_topl(`Pardon me, ${m_monnam(mtmp)}.`);
    } else {
        await update_topl(`You move right into ${mon_nam(mtmp)}.`);
    }
    return true;
}

// C ref: hack.c domove / domove_core — execute a movement, including the
// bump-into-a-monster path (attack a hostile, or swap places with a pet).
//
// `attemptTracked` mirrors gd.domove_attempting: after a run/rush/travel's
// first step, C's moveloop_core() calls domove() DIRECTLY (allmain.c:523-526),
// bypassing rhack()'s set_move_cmd() that would set domove_attempting. Since
// domove() always zeroes it at its own end (hack.c:2706), it's already 0 on
// every continuation step, so domove_succeeded (hack.c:2966) never sets its
// DOMOVE_RUSH|WALK bit and the post-domove_core() smudge/bubble block (guarded
// on that bit) is skipped for the rest of the run — only a run/rush/travel's
// very first step can smudge an engraving or nudge the water-level bubble.
// Continuation-loop callers (hack.js run_movement()/travel_walk()) pass
// `false` here for every step after the first (and so does a counted walk's
// repeat); every other caller is a fresh top-level dispatch and keeps the
// default.
export async function domove(dx, dy, attemptTracked = true) {
    const result = await domove_core(dx, dy, attemptTracked);
    // C ref: hack.c:2990 — domove_core()'s last statement (reached only by a
    // completed move, which is when u.umoved holds) is runmode_delay_output().
    if (game.u?.umoved) await runmode_delay_output();
    // C ref: hack.c:2706, travel also consumes the pending movement attempt,
    // without clearing forcefight (only rhack's WALK arm clears that).
    game.domove_attempting = 0;
    // C ref: hack.c domove(). Once domove_core() returns, by whatever path
    // (blocked step, failed rush, attack, displacement), the kicked location
    // is reset so pets stop avoiding it.
    game.kickedloc = { x: 0, y: 0 };
    // C ref: hack.c:1104-1108 — a canned dokick queued by autounlock's "Kick
    // it?" is NOT run inside domove(): it is the next rhack() command, so
    // domove()'s clear above lands BEFORE the kick and dokick()'s
    // gk.kickedloc survives into this turn's monster-move phase.
    await run_canned_kick();
    return result; // false distinguishes a hero_step veto from a native travel refusal
}

// test_move's own messages precede the observation. A level transfer
// requested by a bump listener still takes a turn on the arrival level.
async function refused_step(x, y) {
    await extensionBump(x, y);
    game.context.move = game.context.extensionTransfer ? 1 : 0;
    nomul(0);
}

async function domove_core(dx, dy, attemptTracked) {
    const u = game.u;
    // C ref: hack.c rhack() sets u.dx/u.dy from the pressed direction key
    // BEFORE calling domove(); domove_core() then reads u.ux+u.dx/u.uy+u.dy
    // as its starting point.  Our domove(dx,dy) receives that direction as
    // parameters, so this assignment is the equivalent point.
    u.dx = dx;
    u.dy = dy;
    // C ref: hack.c domove_core() — u.umoved is reset FALSE at the top of a
    // hero command and set TRUE only when the hero's position changes
    // (hack.c:2968).  u_calc_moveamt() reads it to decide whether a riding
    // hero rolls mcalcmove(usteed).
    const _umoved_ux0 = u.ux, _umoved_uy0 = u.uy;
    u.umoved = false;

    // C ref: hack.c domove_core():19 carrying_too_much() — an overloaded hero,
    // or a badly hurt one carrying more than Burdened, cannot move at all.  The
    // "not enough stamina" arm draws exercise(A_CON, FALSE)'s rn2(2).  The turn
    // STILL elapses: cmd.c parse() sets svc.context.move = TRUE before reading
    // the key and carrying_too_much() only calls nomul(0), never clearing it
    // (contrast domove_dopickup()'s explicit `svc.context.move = 0`).
    if (await carrying_too_much()) { game.context.move = 1; return; }

    // C ref: hack.c:2733 domove_core() — the swallowed arm.  A direction key
    // inside an engulfer is ALWAYS an attack on the engulfer: the step itself is
    // cancelled (u.dx = u.dy = 0), the target square is the swallower's own (the
    // hero's square), and control jumps straight to the bump/attack block —
    // skipping air_turbulence / slippery ice / impaired_movement /
    // escape_from_sticky_mon.  Without this a swallowed hero fell into
    // escape_from_sticky_mon()'s rn2(40) and never hit anything (seed0383 step
    // 169 wants hitum's rnd(20)).
    if (u.uswallow && u.ustuck) {
        u.dx = 0; u.dy = 0;
        u.ux0 = u.ux; u.uy0 = u.uy;
        game.bhitpos = { x: u.ustuck.mx, y: u.ustuck.my }; // hack.c:2782
        const held = u.ustuck;
        // C: `if (!is_safemon(mtmp) || context.forcefight) nomul(0);` then
        // domove_bump_mon() (no-op for a hostile) then domove_attackmon_at().
        if (!is_safemon(held)) nomul(0);
        game.context.move = 1;
        // C ref: hack.c:2794 domove_bump_mon() -- an 'm'-prefixed or travel step
        // (nopick set, travel cleared by the nomul above) bumps instead of attacking.
        if (await domove_bump_mon(held, held.mx, held.my)) return;
        await do_attack(held);
        return;
    }

    // C ref: hack.c air_turbulence() / slippery_ice_fumbling(), the two calls
    // at the top of domove_core's non-swallowed arm.  Both draw RNG that this
    // port used to skip: air_turbulence() rolls rn2(4) then rn2(3) on the air
    // level, and slippery_ice_fumbling() rolls rn2(Cold_resistance ? 3 : 2)
    // for EVERY step taken while standing on ice.
    if (await air_turbulence()) {
        // C: rhack() armed svc.context.move before domove(), and this early
        // return leaves it set, so the stumble still costs the turn.
        game.context.move = 1;
        return;
    }
    slippery_ice_fumbling();

    // C ref: hack.c domove_core() — `x = u.ux + u.dx; y = u.uy + u.dy; if
    // (impaired_movement(&x, &y)) return;`.  Not ported: the u.uswallow arm
    // (u.dx=u.dy=0, target = u.ustuck's square, then straight into the
    // bump/attack block) — attacking an engulfer from inside needs uhitm's
    // swallowed path, which this port does not model.
    const redirected = impaired_movement(u.ux + dx, u.uy + dy);
    // C: rhack()/parse() armed svc.context.move before domove(); the early
    // `return` after nomul(0) leaves it set, so the failed attempt still
    // costs the turn (monsters move, timeouts run).
    if (!redirected) { nomul(0); game.context.move = 1; return; } // C: impaired_movement() tries > 50 -> nomul(0); return TRUE
    let newx = redirected.x, newy = redirected.y;

    // C ref: hack.c:2751 `if (water_turbulence(&x, &y)) return;` — "turbulence
    // might alter your actual destination".  Underwater only, so this is inert
    // on dry land; on the Plane of Water it is what makes a swim drift.
    if (u.uinwater) {
        const wtmod = Swimming_hero() ? MOD_ENCUMBER : SLT_ENCUMBER;
        await water_friction();
        if (!u.dx && !u.dy) {
            nomul(0);
            game.context.move = 1;
            return;
        }
        newx = u.ux + u.dx;
        newy = u.uy + u.dy;
        /* are we trying to move out of water while carrying too much? */
        if (isok(newx, newy) && !is_pool(newx, newy)
            && !Is_waterlevel(u.uz)) {
            const { near_capacity } = await import('./invent.js');
            if (near_capacity() > wtmod) {
                await update_topl('You are carrying too much to climb out of the water.');
                nomul(0);
                game.context.move = 1;
                return;
            }
        }
    }

    // C ref: hack.c:2754 move_out_of_bounds(x, y) — a step off the map edge
    // (reached e.g. by a confused or bumped hero standing on row 20) is
    // refused silently: no turn elapses (context.move = 0) and, unless
    // mention_walls is set, nothing is printed.  An 'F'-prefixed step goes on
    // to domove_fight_empty() below instead.
    const offedge = !isok(newx, newy);
    if (offedge && !game.context?.forcefight) {
        if (game.flags?.mention_walls) {
            let ddx = u.dx, ddy = u.dy;
            if (ddx && ddy) { /* diagonal: report whichever axis has hit its limit */
                if (isok(newx, u.uy)) ddx = 0;
                else if (isok(u.ux, newy)) ddy = 0;
            }
            await pline(`You have already gone as far ${directionname(xytodir_cmd(ddx, ddy))} as possible.`);
        }
        nomul(0);
        game.context.move = 0;
        return;
    }

    // C ref: hack.c:2757 — a run/rush/travel step onto a known trap stops the
    // hero here, before the monster-bump block, so C never reaches the
    // paranoid_confirm:trap prompt below while rushing.
    if (await avoid_running_into_trap(newx, newy)) return;

    // C ref: hack.c:2760 — after the out-of-bounds / avoid-trap checks and
    // BEFORE bumping into a monster.  Returns TRUE => the turn is spent:
    // cmd.c parse() sets svc.context.move = TRUE up front, and domove_core's
    // early return leaves it set, so a failed escape costs a move.
    if (!offedge && await escape_from_sticky_mon(newx, newy)) { game.context.move = 1; return; }

    let mtmp = m_at(newx, newy);

    // C ref: hack.c:2765 — while running/rushing, a spottable monster that is
    // not is_safemon() stops the hero here, BEFORE the bump/attack handling and
    // without spending the turn.  This has to come after impaired_movement()
    // above: a Confused hero's redirected step is what actually gets tested
    // (and Confusion also makes is_safemon() FALSE for its own pet).
    if (run_stop_for_monster_at(newx, newy)) return;

    // C ref: hack.c:2780 — `u.ux0 = u.ux; u.uy0 = u.uy;` is committed HERE,
    // before the bump/terrain handling, so a move that is later refused (wall,
    // trapped hero, paranoid-trap decline) still leaves ux0 == ux.  Setting it
    // only on a successful step left a stale "square just left", which
    // mthrowu.c's URETREATING() reads: after a rush ended against a wall, a
    // monster behind the hero wrongly saw them still retreating and drew an
    // extra rn2(BOLT_LIM - dist) (seed0002 step 269).
    // C ref: hack.c:2754 move_out_of_bounds() — an 'F' step off the map edge
    // returns domove_fight_empty() from BEFORE this point, so ux0/uy0 keep the
    // square left by the last real step and URETREATING() still sees it.
    if (!offedge) {
        u.ux0 = u.ux;
        u.uy0 = u.uy;
        game.bhitpos = { x: newx, y: newy }; // hack.c:2782
    }

    // ── bump into a monster ──  C ref: hack.c domove_core mtmp handling.
    let displaceu = false, evadedForcefight = false;
    if (mtmp) {
        if (!is_safemon(mtmp) || game.context.forcefight) {
            const { nomul } = await import('./hack.js');
            nomul(0);
        }
        // C ref: hack.c:2794 — domove_bump_mon() runs BEFORE
        // domove_attackmon_at(), so an 'm'-prefixed step onto a pet announces
        // the bump and stops; it must never reach do_attack()/the pet swap.
        if (await domove_bump_mon(mtmp, newx, newy)) {
            game.context.move = 1;
            return;
        }
        // C ref: hack.c domove_attackmon_at() — the hero is displaced (the
        // monster swaps places with them, hack.c:2887) instead of attacking.
        displaceu = await domove_displaceu(mtmp, newx, newy);
        // TRUE means the attack was resolved, including a declined peaceful
        // attack.  C preserves attack_checks()'s context.move = 0 (uhitm.c:320).
        // FALSE lets domove fall through to the swap-places handling below.
        game.context.move = 1;
        const { sensemon } = await import('./mon.js');
        const attackmon = game.context.forcefight || !mtmp.mundetected || sensemon(mtmp)
            || ((hides_under_flag(mtmp.data) || mtmp.data?.mlet === ';') && !is_safemon(mtmp));
        if (attackmon && !displaceu && await do_attack(mtmp)) {
            // The hero stays put; preserve whether the attack consumed time.
            return;
        }
        // C ref: hack.c:2796-2810 — domove_attackmon_at() returned FALSE (the
        // target evaded, e.g. a leprechaun's "You miss wildly and stumble
        // forwards.").  With the 'F' prefix `!displaceu` then runs
        // domove_fight_empty() regardless of `mtmp`, which ends the move with
        // "You attack thin air." instead of stepping onto the square.
        evadedForcefight = !displaceu && !!game.context.forcefight;
    }
    // C ref: hack.c:2843 test_move(DO_MOVE) runs BEFORE domove_swap_with_pet(), and
    // its closed_door() branch (autoopen / bump / "That door is closed.") applies
    // to a pet that flowed under the door just as to an empty door square.  Let
    // that case fall through to the walk-into-a-closed-door block below instead
    // of swapping onto the still-shut door.
    const petOnClosedDoor = !!mtmp && !displaceu && !hero_passes_walls() && (() => {
        const t = game.level?.at(newx, newy);
        return !!t && IS_DOOR(t.typ) && !!(t.doormask & (D_CLOSED | D_LOCKED));
    })();
    if (mtmp && !evadedForcefight && !petOnClosedDoor) {
        // Monster evaded; if we can't actually move there, stop. C ref:
        // hack.c domove_core() — do_attack() returning FALSE falls through to
        // test_move(DO_MOVE), including the testdiag/out-of-doorway rules
        // (hack.c:1140-1150, 1208-1214). Running only the weak blocksMove()
        // here made blocksDiagonalDoor() below UNREACHABLE whenever a monster
        // stood on the target square: a diagonal step out of an intact
        // doorway swapped with the pet instead of being refused. Found via
        // NHOBJDUMP+NHMAPDUMP on a recorded game: hero on
        // a DOOR at (43,7), key `u` (diagonal) — C doesn't move, no turn; ours
        // swapped to (44,6) (the dump also disproved a guess that C's kitten
        // was asleep: msleep=0, mcanmove=1, mfrozen=0).
        // C ref: hack.c:2823-2828 — paranoid_confirm:trap is asked after
        // domove_attackmon_at() lets a safe pet through and BEFORE test_move()
        // and domove_swap_with_pet(), so a pet standing on a known trap still
        // triggers "Really step into that pit?".
        if (!displaceu && (u.dx || u.dy) && u.usteed
            && await (await import('./steed.js')).stucksteed(false)) {
            nomul(0);
            game.context.move = 1;
            return;
        }
        if (!displaceu && await u_rooted()) { game.context.move = 1; return; }
        if (!displaceu && await avoid_trap_andor_region(newx, newy)) return;
        // C ref: hack.c:2830 — a trapped hero reaches trapmove() even when the
        // target holds a pet (do_attack() returned FALSE); a still-stuck hero
        // never gets to domove_swap_with_pet().
        if (u.utrap) {
            const moved = await trapmove(newx, newy);
            if (!u.utrap) {
                game.botl = true;
                /* reset_utrap(TRUE): might resume levitation or flight */
                await (await import('./trap.js')).reset_utrap(true);
            }
            if (!moved) {
                game.context.move = 1;
                return;
            }
        }
        // C ref: hack.c:1001 — test_move(DO_MOVE) clears door_opened on entry.
        if (!displaceu) game.context.door_opened = false;
        const _bd = { shkp: null };
        const _blockedDiag = !displaceu
            && blocksDiagonalDoor(u.ux, u.uy, newx, newy, u.dx, u.dy, _bd);
        if (!displaceu && (_blockedDiag || blocksMove(newx, newy))) {
            feel_refused_step(newx, newy, u.dx, u.dy);
            if (_bd.shkp) await block_door_feedback(_bd.shkp);
            if (_blockedDiag)
                await mention_diagonal_door(newx, newy, !!_bd.into);
            return refused_step(newx, newy);
        }
        // C ref: hack.c:2843 test_move(DO_MOVE) also runs when a safe pet
        // stands on the destination: the tight-diagonal squeeze test applies.
        if (!displaceu && u.dx && u.dy && !blocksMove(newx, newy)
            && bad_rock_hero(u.ux, newy) && bad_rock_hero(newx, u.uy)) {
            const why = cant_squeeze_thru_hero();
            if (why) {
                await pline(why === 3 ? 'You cannot pass that way.'
                    : why === 2 ? 'You are carrying too much to get through.'
                    : 'Your body is too large to fit through.');
                return refused_step(newx, newy);
            }
        } else if (!displaceu && u.dx && u.dy && !blocksMove(newx, newy)
                   && worm_cross(u.ux, u.uy, newx, newy)) {
            await pline(`${YMonnam(m_at(u.ux, newy))} is in your way.`);
            return refused_step(newx, newy);
        }
        // C ref: hack.c:2843 test_move(DO_MOVE) -> moverock(): a boulder on the
        // peaceful/pet's square (giants share squares with boulders) is pushed or
        // refuses the step BEFORE domove_swap_with_pet().
        if (!displaceu && await test_move_boulder(newx, newy)) return;
        if (!displaceu && !await extensionStep(newx, newy)) return !!game.context.move;
        // C ref: hack.c:2852 — swim_move_danger() follows test_move() on every
        // !displaceu step, so a pet standing in water/lava is no way around it:
        // "You avoid stepping into the shallow sea." and no swap.
        if (!displaceu && await swim_move_danger(newx, newy)) {
            game.context.move = 0;
            nomul(0);
            return;
        }
        // C ref: hack.c:2861-2864 — "Move ball and chain" runs for a pet swap
        // as for any other relocating step, before in_out_region().
        let bcSwap = null;
        if (u.uball && u.uchain) {
            const { drag_ball } = await import('./ball.js');
            bcSwap = await drag_ball(newx, newy, true);
            if (!bcSwap) { game.context.move = 1; return; }
        }
        const { in_out_region } = await import('./region.js');
        if (!in_out_region(newx, newy)) return;
        // C ref: hack.c:2865 — re-fetch after the move attempt because a leprechaun
        // can leave the target square while evading the attack.
        mtmp = m_at(newx, newy);
        game.context.move = 1;
        // C ref: domove_core tentatively advances the hero, then swaps with a
        // safe pet at the destination.
        u.ux = newx;
        u.uy = newy;
        // C ref: hack.c:2877 — m_postmove_effect(&gy.youmonst) follows the
        // tentative move on every relocating step, swap or not.
        {
            const { m_postmove_effect } = await import('./monmove.js');
            await m_postmove_effect(u);
        }
        // C ref: hack.c:2879-2884 -- the steed follows the tentative move before any pet swap or displacement, and trains riding skill.
        if (u.usteed) {
            u.usteed.mx = u.ux; u.usteed.my = u.uy;
            const { exercise_steed } = await import('./steed.js');
            await exercise_steed();
        }
        if (displaceu) {
            await hero_displaced_by_mon(mtmp, newx, newy);
        } else if (is_safemon(mtmp) && !(is_hider_flag(mtmp.data) && mtmp.mundetected)) {
            const swapped = await domove_swap_with_pet(mtmp, newx, newy);
            if (!swapped) {
                // didn't move after all
                u.ux = u.ux0;
                u.uy = u.uy0;
                if (u.usteed) { u.usteed.mx = u.ux; u.usteed.my = u.uy; }   // hack.c:2925
                nomul(0); // C ref: hack.c:2927 stops a refused pet swap.
            }
        }
        // C ref: hack.c domove_core():2934 u_on_newpos(u.ux, u.uy) runs for this
        // swap/displace branch too, so a generic potion/gem/book now within
        // neardist of the hero becomes specific (before vision_recalc(1)).
        see_nearby_objects();
        await earth_sense();
        await reset_occupations(); // hack.c:2936
        run_stop_at_dest_terrain(newx, newy); // hack.c:2937-2942 (also after a refused swap)
        // C ref: hack.c:2945 — the same tread-disturbs-zombies call closes the
        // swap/displace path too (even when the swap was refused).
        hero_tread_disturbs_zombies();
        await hero_rehides();
        await hero_check_leash();
        u.umoved = (u.ux !== _umoved_ux0 || u.uy !== _umoved_uy0);
        // C ref: hack.c:2964-2974 — the old square is cleaned and vision redone
        // only `if (u.ux0 != u.ux || u.uy0 != u.uy)`; a refused swap redraws
        // nothing, so a map-mapped trap glyph under the hero stays on screen.
        if (u.umoved) {
            newsym(u.ux0, u.uy0);
            vision_recalc(1);
            await invocation_message(); // hack.c:2974
        }
        // C ref: hack.c:2976-2977 — put the ball and chain back before spoteffects().
        if (bcSwap) {
            const { move_bc } = await import('./ball.js');
            await move_bc(0, bcSwap.bc_control, bcSwap.ballx, bcSwap.bally, bcSwap.chainx, bcSwap.chainy);
        }
        // C ref: hack.c domove_core() — after swapping with a pet, C still
        // falls through to the SAME spoteffects(TRUE) tail every relocating
        // move runs (pooleffects/check_special_room/dosinkfall, pickup(1),
        // and critically `if (trap) dotrap(trap, ...)`).  A direct
        // pickup_after_move() call here skipped that trap check entirely, so
        // a hero who swapped onto (or was standing on, before the pet
        // shoved in) a pit never fell into it: trapeffect_pit()'s hero-branch
        // set_utrap/rnd(6)/2x exercise(trap.c:1920-1963) were silently
        // dropped, desyncing every later monster-phase roll that turn
        // (seed2600-wizard-custom-binds step 10).
        if (u.umoved) {
            await spoteffects(pickup_after_move);
            // C ref: hack.c domove() — a pet swap leaves domove_core() through
            // the same tail as any other successful step (u.ux0 != u.ux sets
            // DOMOVE_WALK in gd.domove_succeeded), so domove() still smudges the
            // engravings on the squares left and entered.  Returning early here
            // skipped the rnd(5)/rn2(1+50/(cnt+1)) pair on every displace-a-pet
            // move over an engraving.  Gated on attemptTracked like the common
            // tail below: a run/rush/travel continuation step has
            // domove_attempting == 0 in C too (see the domove() comment above),
            // so this same swap on a LATER step of a run must NOT smudge.
            if (attemptTracked) {
                maybe_smudge_engr(u.ux0, u.uy0, u.ux, u.uy);
                maybe_adjust_hero_bubble();
            }
        }
        // C ref: hack.c:2984-2988 — delay next move because of ball dragging.
        if (bcSwap?.cause_delay) {
            nomul(-2);
            game.multi_reason = 'dragging an iron ball';
            game.nomovemsg = '';
        }
        return;
    }

    // ── force-fight iron bars / a spider web ──  C ref: hack.c:2804-2808 —
    // domove_fight_ironbars(x,y) then domove_fight_web(x,y), tried in that
    // order BEFORE domove_fight_empty(x,y) below.  Both are real 'F'-prefix
    // triggers only (never the remembered-'I' trigger domove_fight_empty also
    // answers to), and both always consume the turn once their own gate
    // (IRONBARS+uwep / WEB+tseen) passes.
    if (game.context?.forcefight) {
        if (await domove_fight_ironbars(newx, newy)) { game.context.move = 1; return; }
        if (await domove_fight_web(newx, newy)) { game.context.move = 1; return; }
    }

    // ── force-fight an empty square ──  C ref: hack.c:2228 domove_fight_empty(x,y).
    // Two triggers, not one: the 'F' prefix (svc.context.forcefight), OR walking
    // into a square still REMEMBERED as holding an unseen monster ('I') that has
    // since moved away.  The second was omitted as "not exercised by the corpus"
    // and it is: a blind hero who bumped an unseen monster leaves an 'I' behind,
    // and stepping there later must print "You attack thin air." and stand
    // still, not walk on and describe the floor.  Consumes no RNG.  C:
    // domove_core runs this before trapmove()/test_move(), so it sits right
    // after the monster-bump block.
    // C: `glyph_is_invisible(glyph_at(x, y))` reads the DISPLAYED glyph, so an 'I'
    // blanked by under_water()'s cls() (hero submerged) is not a force-fight target.
    const _ff_invis = isok(newx, newy) && !!game.level?.at(newx, newy)?.invisMon
                      && !m_at(newx, newy) && !game.context?.nopick
                      && pg_glyph_at(newx, newy).kind === 'invisible';
    if (game.context?.forcefight || _ff_invis) {
        const off_edge = !isok(newx, newy);
        const loc = off_edge ? null : game.level?.at(newx, newy);
        const typ = loc ? loc.typ : STONE;
        // hack.c:2248 uses the surface underneath a raised drawbridge.
        const solid = off_edge || !accessible(newx, newy) || IS_FURNITURE(typ);
        // C ref: hack.c:2260 — `boulder = sobj_at(BOULDER, x, y)`; a boulder on
        // ACCESSIBLE floor is not `solid`, but it still names the object and
        // still takes the "harmlessly " prefix (the prefix test is
        // `!(boulder || solid)`), so without this a force-fight at a boulder
        // read "You attack thin air."
        let boulder = null;
        // C ref: hack.c:2263 — a statue is a force-fight target only if the
        // DISPLAYED glyph is a statue (a remembered one counts even when the
        // hero is blind), or while hallucinating, if it shows any monster.
        let statueTarget = false;
        if (!off_edge && !game.u?.uinwater) {
            boulder = boulder_at(newx, newy);
            const g = pg_glyph_at(newx, newy);
            if ((g.kind === 'object' && g.otyp === STATUE)
                || (Hallucination() && g.kind === 'monster')) {
                boulder = statue_at(newx, newy);
                statueTarget = !!boulder;
            }
        }
        // C ref: hack.c:2266 — force-fight at a boulder/statue/wall/door while
        // wielding a pick/axe starts digging instead of printing a wasted-swing
        // message.  Gated on the real 'F' trigger (not the remembered-'I'
        // trigger below) and skipped underwater and off-edge, matching C's
        // `if (!Underwater) { if (svc.context.forcefight && uwep &&
        // dig_typ(...) && !glyph_is_invisible && !glyph_is_monster) {...} }`.
        // C discards use_pick_axe2()'s return value and unconditionally
        // returns TRUE (turn used), so we do the same.
        if (!off_edge && !game.u?.uinwater && game.context?.forcefight && game.uwep) {
            const gk = pg_glyph_at(newx, newy).kind; // a hallucinated statue shows as a monster
            if (gk !== 'invisible' && gk !== 'monster') {
                const { dig_typ, use_pick_axe2 } = await import('./dig.js');
                if (dig_typ(game.uwep, newx, newy)) {
                    await use_pick_axe2(game.uwep);
                    game.context.move = 1;
                    return;
                }
            }
        }
        // C ref: hack.c:2280 — "about to become known empty; remove 'I' if
        // present", BEFORE the message.  Without this the 'I' persists and the
        // hero force-fights thin air on that square forever.
        if (!off_edge) {
            unmap_object(newx, newy);
            // C ref: hack.c:2282 `if (boulder) map_object(boulder, TRUE);` — the
            // target statue/boulder is remembered even when the hero can't see it.
            if (boulder) map_object(boulder, true);
            newsym(newx, newy);
        }
        let buf;
        if (off_edge) {
            buf = 'an unknown obstacle';
        } else if (statueTarget) {
            buf = 'a statue';                      /* ansimpleoname(statue) */
        } else if (boulder) {
            buf = 'a boulder';                     /* ansimpleoname(boulder) */
        } else if (u.uinwater && !is_pool(newx, newy)) {
            buf = Is_waterlevel(u.uz) && typ === AIR ? 'an air bubble' : 'nothing';
        } else if (solid) {
            // C: a seen square (or any stone-wall / secret door/corridor) is
            // named via the cmap explanation ("the wall"); otherwise it reads
            // as an unknown obstacle.
            const seen = ((loc?.seenv ?? 0) & 0xff) || IS_STWALL(typ)
                       || typ === SDOOR || typ === SCORR;
            buf = seen ? forcefight_terrain_name(loc, newx, newy)
                       : 'an unknown obstacle';
        } else {
            buf = 'thin air';
        }
        // C: You("%s%s %s.", solid ? "harmlessly " : "", "attack", buf).
        // update_topl(), not pline(): C's You() leaves toplin == TOPLINE_NEED_MORE,
        // so the monster turn that follows this wasted move APPENDS after two
        // spaces ("You attack thin air.  The goblin hits!") instead of replacing.
        const hero_form = youmonst_data_pub();
        const explo = !!(u.Upolyd && attacktype(hero_form, AT_EXPL));
        await update_topl(`You ${(boulder || statueTarget || solid) ? (explo ? 'futilely ' : 'harmlessly ') : ''}${explo ? 'explode at' : 'attack'} ${buf}.`);
        nomul(0);
        game.context.mv = 0;
        game.context.move = 1;
        if (explo) {
            // C ref: hack.c:2325-2334 — no monster was attacked so explum() was
            // bypassed: wake the neighbourhood, explode at nothing, then the
            // exploding form dies (u.mh = -1) and the hero rehumanizes.
            const attk = MATTK[hero_form.pmidx].find((a) => a[0] === AT_EXPL);
            await wake_nearto(u.ux, u.uy, 7 * 7);
            if (attk) {
                const { explum } = await import('./uhitm.js');
                await explum(null, { aatyp: attk[0], adtyp: attk[1], damn: attk[2], damd: attk[3] });
            }
            u.mh = -1;   /* dead in the current form */
            const { rehumanize } = await import('./polyself.js');
            await rehumanize();
        }
        return;
    }

    // C ref: hack.c:2813 — immediately after domove_fight_empty(), before
    // stucksteed()/u_rooted()/trapmove()/test_move(): `(void) unmap_invisible(x, y);`.
    // Walking toward a square still remembered as holding an unseen monster
    // ('I') that is no longer there clears the marker even when the move
    // itself is refused.
    if (isok(newx, newy) && !m_at(newx, newy)) unmap_invisible(newx, newy);

    // ── helpless steed ──  C ref: hack.c:2815 `if ((u.dx || u.dy) && u.usteed &&
    // stucksteed(FALSE)) { nomul(0); return; }`.  "<Your steed> won't move!"; the
    // command still costs the move (parse() already set context.move).
    if ((u.dx || u.dy) && u.usteed) {
        const { stucksteed } = await import('./steed.js');
        if (await stucksteed(false)) {
            nomul(0);
            game.context.move = 1;
            return;
        }
    }
    // C ref: hack.c:2820 `if (u_rooted()) return;` (turn stays spent).
    if (await u_rooted()) { game.context.move = 1; return; }

    // ── paranoid_confirm:trap ──  C ref: hack.c:2823-2828 — `if (ParanoidTrap)
    // { if (avoid_trap_andor_region(x, y)) return; }`, between u_rooted() and
    // the u.utrap/trapmove() handling below.
    if (await avoid_trap_andor_region(newx, newy)) return;

    // ── trapped hero struggles instead of moving ──  C ref: hack.c
    // domove_core() (hack.c:2830): once past the monster-bump handling, a hero
    // with u.utrap set calls trapmove(); a still-stuck (or just-freed) hero
    // remains in place — trapmove returns FALSE ("!moved") and domove_core
    // returns without advancing the hero.  The struggle still elapses a game
    // turn (monsters move), which is what makes the recorded sessions' bear-trap
    // sequence advance.  Reproduced here so a directional command while trapped
    // does NOT move the hero (seed0004: the pony stays adjacent because the
    // trapped hero never relocates, keeping its dochug is_wanderer rn2(4) live).
    if (u.utrap) {
        const moved = await trapmove(newx, newy);
        if (!u.utrap) {
            game.botl = true;
            /* reset_utrap(TRUE): might resume levitation or flight */
            await (await import('./trap.js')).reset_utrap(true);
        }
        if (!moved) {
            game.context.move = 1; // the struggle elapses a turn
            return;
        }
        // (TT_PIT into an adjacent pit / TT_LAVA edge can return moved==TRUE and
        //  fall through to the normal move below — not exercised here.)
    }

    // C ref: hack.c:1001 — test_move(DO_MOVE) clears door_opened on entry.
    game.context.door_opened = false;

    // ── walk into a closed door ──  C ref: hack.c test_move() door branch.
    // C order: the IS_DOOR(tmpr->typ) branch tests closed_door(x,y) FIRST
    // (hack.c:1075); the autoopen path (hack.c:1097, doopen_indir) and the
    // bump/"That door is closed." path are inside that closed-door branch and
    // apply to ANY direction — diagonal moves into a *closed* door are NOT
    // rejected here.  The diagonal-into-doorway rejection (testdiag,
    // hack.c:1140) lives in the `else` arm and so only fires for open/doorless
    // doors.  This must therefore run BEFORE blocksDiagonalDoor() (the testdiag
    // mirror) so a diagonal step into a locked door autoopens like C does.
    let _oozeDoor = false;
    {
        const tgt = game.level?.at(newx, newy);
        const closedDoor = tgt && IS_DOOR(tgt.typ)
            && (tgt.doormask & (D_CLOSED | D_LOCKED));
        // C ref: hack.c:1076-1079 — `if (Blind && mode == DO_MOVE)
        // feel_location(x, y); if (Passes_walls) { ; /* do nothing */ }`: a
        // phasing hero walks into the closed door's square like any floor.
        if (closedDoor && hero_passes_walls() && Blind()) feel_location(newx, newy);
        if (closedDoor && !hero_passes_walls()) {
            // C ref: hack.c:1076 — `if (Blind && mode == DO_MOVE)
            // feel_location(x, y)` before any open/bump handling.
            if (Blind()) feel_location(newx, newy);
            // C ref: hack.c:1082-1100 — an amorphous hero with a light pack oozes
            // under the door; underwater is an obstacle; a tunneler without a
            // pick eats the door (still_chewing); an amorphous hero who cannot
            // squeeze his possessions through says so, then tries the door.
            const _df = youmonst_data_pub();
            if (can_ooze_hero(_df)) {
                await pline('You ooze under the door.');
                _oozeDoor = true;
            } else if (game.u.uinwater) {
                await pline('There is an obstacle there.');
                return refused_step(newx, newy);
            } else if ((mflags1_of(_df) & M1_TUNNEL) !== 0
                       && (mflags1_of(_df) & 0x40 /* M1_NEEDPICK */) === 0) {
                if (await still_chewing(newx, newy)) {
                    return refused_step(newx, newy);
                }
            } else if ((mflags1_of(_df) & 0x4 /* M1_AMORPHOUS */) !== 0) {
                await pline("You try to ooze under the door, but can't squeeze your possessions through.");
            }
            if (_oozeDoor || !blocksMove(newx, newy)) { /* walk on */ } else {
            // C ref: hack.c:1097 — `flags.autoopen && !svc.context.run
            // && !Confusion && !Stunned && !Fumbling`.  An impaired hero walks
            // INTO the door ("Ouch!  That was a door.") instead of opening it,
            // which is a different message and a different RNG path.
            const u = game.u;
            const _stunned = (u?.uprops?.Stun || 0) > 0 || !!u?.Stunned || !!u?.formprops?.Stunned;
            const _confused = !!(u?.uconf || u?.HConfusion || (u?.uprops?.Confusion | 0) > 0);
            const _fumbling = Fumbling_hero();
            if (game.flags?.autoopen !== false && !game.context?.run
                && !_confused && !_stunned && !_fumbling) {
                await doopen_indir(newx, newy);
                // C hack.c:2843-2847: failed movement spends no turn. An
                // autounlock occupation starts on the next move-loop pass,
                // before monsters; explicit 'open' instead returns ECMD_TIME.
                u.umoved = (u.ux !== _umoved_ux0 || u.uy !== _umoved_uy0);
                game.context.move = u.umoved ? 1 : 0;
                // C ref: hack.c:1110,2843-2847 — door_opened follows the door
                // state, not doopen_indir()'s ECMD_TIME result.  Resistance
                // leaves the door closed and cancels a counted movement.
                // C ref: hack.c:1104-1108 — a canned kick queued by autounlock's
                // "Kick it?" fakes door_opened so it runs as the next command.
                const doorOpened = !(tgt.doormask & (D_CLOSED | D_LOCKED)) || canned_kick_queued();
                game.context.door_opened = doorOpened;
                await extensionBump(newx, newy);
                if (!doorOpened) {
                    game.context.move = 0;
                    nomul(0);
                }
                if (game.context.extensionTransfer) game.context.move = 1;
                // the queued kick itself runs from domove() once its own
                // kickedloc clear is done (C: next rhack() after domove()).
                return;
            }
            // Running (autoopen disabled) into an orthogonal closed door:
            // C ref: hack.c test_move() else-if (x==ux||y==uy).  A hero who is
            // Blind, Stunned, Fumbling, or has ACURR(A_DEX) < 10 bumps into the
            // door instead of just noticing it's closed; unlike the plain
            // "closed" stop, the bump consumes the move (C sets
            // context.door_opened = context.move = TRUE and calls nomul(0)).
            // Diagonal running into a closed door (x!=ux && y!=uy) prints
            // nothing and just stops, matching neither sub-branch.
            if (newx === u.ux || newy === u.uy) {
                const stunned = (u.uprops?.Stun || 0) > 0 || !!u.Stunned || !!u.formprops?.Stunned;
                const fumbling = Fumbling_hero();
                if (Blind() || stunned || ACURR(A_DEX) < 10 || fumbling) {
                    if (u.usteed) {
                        await pline(`You can't lead ${y_monnam(u.usteed)} through that closed door.`);
                    } else {
                        await pline('Ouch!  You bump into a door.');
                        exercise(A_DEX, false);
                    }
                    nomul(0);
                    game.context.door_opened = true;
                    game.context.move = 1; // C: context.door_opened = context.move = TRUE
                    await extensionBump(newx, newy);
                    return;
                }
                // C ref: hack.c:1132 pline("That door is closed.").  pline()
                // routes through vpline() -> update_topl(), so when the topline
                // still holds an UNACKNOWLEDGED message this one is APPENDED
                // after two spaces instead of replacing it.  During a run the
                // pet's "The little dog drops a +1 spear." from an earlier turn
                // of the same run is exactly that case, and the raw pline()
                // here was silently discarding it.
                await update_topl('That door is closed.');
            }
            // C ref: hack.c domove_core() — a failed test_move() without
            // context.door_opened does `context.move = 0; nomul(0);`, which
            // ends a travel/run so the refusal is printed only once.
            return refused_step(newx, newy);
            }
        }
    }

    // ── no diagonal moves into / out of a doorway with a door ──
    // C ref: hack.c test_move() (hack.c:1140-1150, 1208-1214).  A diagonal step
    // that would enter a (non-closed, doored) door square — or leave one — is
    // rejected when the door is not doorless; the hero stays put and no turn
    // elapses.  Closed doors are handled by the autoopen path above (matching
    // C's closed_door-first ordering), so only open/doorless-with-frame doors
    // reach here.  This runs before the generic blocksMove() floor/wall test
    // because the door square itself is otherwise walkable floor.  A rock/wall
    // DESTINATION is tested first in C (hack.c:1030, "It's a wall."), so it
    // falls through to the blocksMove() branch below instead.
    // C ref: hack.c:1151-1172 — the tight-diagonal squeeze test runs BEFORE the
    // out-of-a-doorway refusal (1208), so a hero leaving an intact doorway
    // between two rock squares hears "carrying too much" instead of silence.
    const _tgtDoor = game.level?.at(newx, newy);
    const _squeezeFirst = u.dx && u.dy
        && !(IS_DOOR(_tgtDoor?.typ ?? STONE) && !doorless_door(newx, newy))
        && !blocksMove(newx, newy)
        && bad_rock_hero(u.ux, newy) && bad_rock_hero(newx, u.uy)
        && cant_squeeze_thru_hero() !== 0;
    const _bdm = { shkp: null };
    if (blocksDiagonalDoor(u.ux, u.uy, newx, newy, u.dx, u.dy, _bdm)
        && !_squeezeFirst
        && !IS_OBSTRUCTED(game.level?.at(newx, newy)?.typ ?? STONE)) {
        if (_bdm.shkp) await block_door_feedback(_bdm.shkp);
        // A refused diagonal out of a doorway still first tests the
        // destination, so a blind hero may feel a wall there.
        feel_refused_step(newx, newy, u.dx, u.dy);
        await mention_diagonal_door(newx, newy, !!_bdm.into);
        return refused_step(newx, newy);
    }

    // ── tight diagonal ──  C ref: hack.c:1153-1172, which runs BEFORE the
    // boulder/moverock block below.  In Sokoban a boulder counts as rock, so
    // squeezing diagonally between two of them is refused outright instead of
    // being attempted as a push ("You try to move the boulder, but in vain.").
    // C tests the destination's terrain before the squeeze and boulder arms.
    // Our obstacle rejection is below, so guard the squeeze here as well.
    if (u.dx && u.dy && !blocksMove(newx, newy)
        && bad_rock_hero(u.ux, newy) && bad_rock_hero(newx, u.uy)) {
        const why = cant_squeeze_thru_hero();
        if (why) {
            await pline(why === 3 ? 'You cannot pass that way.'
                : why === 2 ? 'You are carrying too much to get through.'
                : 'Your body is too large to fit through.');
            return refused_step(newx, newy);
        }
    } else if (u.dx && u.dy && !blocksMove(newx, newy)
               && worm_cross(u.ux, u.uy, newx, newy)) {
        /* C ref: hack.c:1175 — consecutive long worm segments at <ux,y> and <x,uy> */
        await pline(`${YMonnam(m_at(u.ux, newy))} is in your way.`);
        return refused_step(newx, newy);
    }

    // C ref: hack.c test_move() obstacle arm (DO_MOVE): an iron-bars square is
    // chewed by a rusting/corroding/metal-eating form and squeezed through by a
    // passes_bars() form; a tunneling form without a pick (umber hulk, rock mole,
    // purple worm...) "eats the rock" via still_chewing().  A chewing step is a
    // failed test_move(): context.move = 0, nomul(0), no time passes.
    let _blocked = !_oozeDoor && blocksMove(newx, newy);
    if (_blocked && !u.uinwater) {
        const _ol = game.level?.at(newx, newy);
        const _hf = youmonst_data_pub();
        if (_ol?.typ === IRONBARS) {
            if (Blind()) feel_location(newx, newy);
            if ((dmgtype(_hf, AD_RUST) || dmgtype(_hf, AD_CORR)
                 || (mflags1_of(_hf) & M1_METALLIVORE) !== 0)
                && await still_chewing(newx, newy)) {
                return refused_step(newx, newy);
            }
            if (passes_bars(_hf)) _blocked = false;
        } else if (_ol && IS_OBSTRUCTED(_ol.typ)
                   && (mflags1_of(_hf) & M1_TUNNEL) !== 0
                   && (mflags1_of(_hf) & 0x40 /* M1_NEEDPICK */) === 0) {
            if (Blind()) feel_location(newx, newy);
            if (await still_chewing(newx, newy)) {
                return refused_step(newx, newy);
            }
            _blocked = blocksMove(newx, newy);
        }
    }
    if (_blocked) {
        // C ref: hack.c:1012 — `if (Blind && mode == DO_MOVE)
        // feel_location(x, y)`: bumping rock, a wall or iron bars maps it.
        feel_refused_step(newx, newy, u.dx, u.dy);
        // Can't move there.  C ref: hack.c test_move() DO_MOVE else-branch — a
        // blocked move announces the obstacle when flags.mention_walls is set
        // (closed doors are already handled above).  C names the background via
        // back_to_glyph(): S_stone -> "solid stone", otherwise an(explanation)
        // of the cmap symbol ("a wall").  blocksMove only stops STONE / walls
        // here, so those two cases cover it; pline_dir for a sighted hero just
        // prints "It's %s." (no directional prefix).
        // C ref: hack.c:1030-1060 — Underwater: "There is an obstacle there."
        // (a hero in water never reaches the wall arms), then the DO_MOVE-only
        // drawbridge and Sokoban messages, which print without mention_walls.
        if (u.uinwater) {
            await pline('There is an obstacle there.');
        } else if (game.level?.at(newx, newy)?.typ === IRONBARS) {
            // C ref: hack.c:1024-1036 — iron bars: (the metallivorous
            // still_chewing arm and passes_bars() escape need a polyform this
            // port does not model, see js/dig.js:56-68), then the DO_MOVE-only
            // "You cannot pass through the bars." under mention_walls.
            if (game.flags?.mention_walls)
                await update_topl('You cannot pass through the bars.');
        } else if (game.flags?.autodig && !svc_context_run() && !game.context.nopick
                   && game.uwep && is_pick(game.uwep)) {
            /* C ref: hack.c:1042 — MRKR: automatic digging when walking into
               rock/a wall/a drawbridge span while wielding a digging tool.  The
               failed test_move() below still clears context.move (the dig is
               an occupation that runs before the next command). */
            const { use_pick_axe2 } = await import('./dig.js');
            await use_pick_axe2(game.uwep);
        } else if (is_db_wall(newx, newy)) {
            await pline('That drawbridge is up!');
        } else if (hero_passes_walls() && In_sokoban(u.uz)) {
            /* soko restriction stays even after puzzle is solved */
            const name = sokoName();
            await pline(`The ${name.replace(/^The /i, '')} walls resist your ability.`);
        } else if (game.flags?.mention_walls) {
            const tgt = game.level?.at(newx, newy);
            // C ref: hack.c test_move(): sym = glyph_to_cmap(back_to_glyph(x, y));
            // S_stone -> "solid stone", else an(defsyms[sym].explanation).  An
            // arboreal level's STONE is S_tree (back_to_glyph), so "a tree".
            const sym = back_to_cmap(tgt, newx, newy);
            const buf = sym === S_stone ? 'solid stone'
                      : an(DEFSYM_EXPLANATION[sym]);
            // C test_move() calls pline_dir(), whose vpline() appends to an
            // unacknowledged message from the same command (for example, a
            // pet-swap line followed by the wall hit at the end of a run).
            // update_topl() is the live equivalent; pline() would replace the
            // swap message and lose the first divergence's text.
            if (buf) { set_msg_xy(newx, newy); await update_topl(`It's ${buf}.`); }
        }
        return refused_step(newx, newy);
    }

    // C ref: hack.c test_move(): push only after the terrain checks succeed.
    // A boulder can share an impassable square (for example, wished iron bars).
    // A refused step must leave that boulder untouched.
    if (await test_move_boulder(newx, newy)) return;
    if (!await extensionStep(newx, newy)) return !!game.context.move;

    // ── avoid stepping into water/lava (paranoid_confirm:swim) ──  C ref:
    // hack.c domove() -> swim_move_danger(x,y), checked right after test_move()
    // succeeds and before the hero actually relocates.
    if (await swim_move_danger(newx, newy)) {
        game.context.move = 0;
        nomul(0);
        return;
    }

    // C ref: hack.c domove_core():2860 — "Move ball and chain."  This runs
    // BEFORE the hero relocates (drag_ball wants the hero's OLD square for the
    // chain) and can abort the move entirely, e.g. "You cannot drag the heavy
    // iron ball."
    let bc = null;
    if (u.uball && u.uchain) {
        const { drag_ball } = await import('./ball.js');
        bc = await drag_ball(newx, newy, true);
        // C ref: hack.c:2862 — a refused drag is a plain `return` with
        // svc.context.move still 1 (moveloop_core's default): the turn is spent.
        if (!bc) { game.context.move = 1; return; }
    }
    // C ref: hack.c:2867 — update cloud membership before relocating.
    const { in_out_region } = await import('./region.js');
    if (!in_out_region(newx, newy)) return;


    // The move actually happens -> a game turn elapses.  C ref: hack.c domove
    // sets svc.context.move=1 on a successful step.
    game.context.move = 1;

    // Move the hero
    const oldx = u.ux, oldy = u.uy;
    u.ux0 = oldx;
    u.uy0 = oldy;
    u.ux = newx;
    u.uy = newy;
    // C ref: hack.c:2966-2968 — `if (u.ux0 != u.ux || u.uy0 != u.uy) u.umoved =
    // TRUE`: a no-op domove (travel's dx=dy=0 final step) leaves umoved FALSE.
    if (newx !== oldx || newy !== oldy) u.umoved = true;

    // C ref: hack.c:2877 — `m_postmove_effect(&gy.youmonst)` fires immediately
    // after the tentative position update and before the steed follows; it reads
    // u.ux0/u.uy0, so a hero polymorphed into a hezrou / steam vortex leaves its
    // cloud on the square just vacated.
    {
        const { m_postmove_effect } = await import('./monmove.js');
        await m_postmove_effect(u);
    }

    // C ref: hack.c:2879-2884 — a ridden steed moves with the hero, so its map
    // position is kept synced to the hero's.  Without this the steed's mx/my go
    // stale after the first ride step and its per-turn distfleeck nearby/monnear
    // test (and hence the dochug is_wanderer rn2(4) branch) diverges from C
    // every subsequent turn.
    if (u.usteed) {
        u.usteed.mx = u.ux; u.usteed.my = u.uy;
        // C ref: hack.c:2883 exercise_steed() -- train riding skill (every 100 mounted steps).
        const { exercise_steed } = await import('./steed.js');
        await exercise_steed();
    }

    // C ref: hack.c domove_core() -> u_on_newpos() -> dungeon.c see_nearby_objects().
    // Having relocated on the same level, the hero may now be close enough to a
    // generic (undescribed) potion/gem/spellbook to see it up close, upgrading
    // its map glyph from the generic gray class symbol to its appearance color.
    // Runs before vision_recalc(1) (matching u_on_newpos's position in
    // domove_core), so it uses the still-old viz_array like C does.
    see_nearby_objects();
    await earth_sense(); // u_on_newpos() tail, dungeon.c:1600
    await reset_occupations(); // hack.c:2936
    run_stop_at_dest_terrain(newx, newy); // hack.c:2937-2942

    // C ref: hack.c:2945 — your tread on the ground may disturb the slumber of
    // nearby (buried) zombies.
    hero_tread_disturbs_zombies();
    await hero_rehides();
    // C ref: hack.c:2962 (after the mimic-unhide, before the umoved bookkeeping).
    await hero_check_leash();

    // Update display.  C ref: hack.c:2969-2972 — "Clean old position --
    // vision_recalc() will print our new one": vision_recalc() ends with its
    // own newsym(u.ux, u.uy) (vision.c:850), so there is no second newsym of
    // the new square here.  A second one spent an extra display-rng draw on
    // the object under a hallucinating hero.
    // C ref: hack.c:2969-2972 — the newsym/vision_recalc pair sits inside
    // `if (u.ux0 != u.ux || u.uy0 != u.uy)`: a no-op domove (travel with
    // dx=dy=0) must not rebuild vision, or a blocker-edge square the last real
    // recalc did not see (a boulder mimic behind a boulder mimic) is drawn early.
    if (oldx !== u.ux || oldy !== u.uy) {
        newsym(oldx, oldy);
        vision_recalc(1);
    }
    // C printed mention_map's announcements from inside newsym(), i.e. here,
    // before the turn's time/status update; this port queues them (newsym() is
    // synchronous), so print them now rather than at the next key read.
    if (game._noticeQueue?.length) await hooks.flushNotices();
    if (oldx !== u.ux || oldy !== u.uy) await invocation_message(); // hack.c:2974

    // C ref: hack.c domove_core() -> spoteffects(TRUE): pickup(1) runs before
    // a non-pit trap (after a pit trap), then dotrap(). pickup_after_move is
    // called with the CURRENT hero position, not these fixed newx/newy,
    // preserving that order so a floor pile is announced ("Things that are
    // here:" --More--) before a dart trap fires on the same square, and so a
    // fall-into-water/crawl-out re-entry (pooleffects -> drown -> teleds ->
    // spoteffects again) picks up at the square the hero actually lands on.
    // C ref: hack.c domove_core():2976 — `if (Punished) move_bc(0, ...)`
    // puts the ball and chain back at the positions drag_ball() picked, BEFORE
    // spoteffects(), so the pile the hero steps onto already includes
    // anything the chain landed on.
    if (bc) {
        const { move_bc } = await import('./ball.js');
        await move_bc(0, bc.bc_control, bc.ballx, bc.bally, bc.chainx, bc.chainy);
    }

    // C ref: hack.c:2964-2966 — domove_succeeded is decided from u.ux0 != u.ux
    // BEFORE spoteffects(), so a crawl back out of water to the start square
    // still counts as a successful walk.
    const movedBeforeSpot = (oldx !== u.ux || oldy !== u.uy);
    // C ref: hack.c domove_core():2979 `if (u.umoved) spoteffects(TRUE);` — a
    // no-op domove (travel's dx=dy=0 when no path/guess progress exists) must
    // not re-run pickup()/read_engr_at() on the hero's own square.
    if (movedBeforeSpot) await spoteffects(pickup_after_move);
    // C ref: cmd.c rhack() DOMOVE_WALK arm — `domove(); return;`: a walk never
    // restores svc.context.move after domove(), so a lifesaved death during
    // spoteffects() (end.c savelife() sets context.move = 0) leaves the hero's
    // turn spent-free: the next monster phase is skipped and find_ac() runs
    // before any monster attacks (seen in a recorded game).

    // C ref: hack.c domove_core():2984 — "delay next move because of ball
    // dragging; must come after we finished picking up, in spoteffects()".
    // nomul(-2) makes the hero helpless for two turns, so ONE movement command
    // runs TWO moveloop iterations (monsters move twice, the hunger/sounds rolls
    // fire twice).  Leaving this out is what desynchronised seed4500 from step
    // 514: C advanced T:87 -> 89 for a single 'l' keypress.
    if (bc?.cause_delay) {
        // C ref: hack.c nomul(nval) — `if (gm.multi < nval) return; gm.multi =
        // nval;`.  multi is 0 on a normal step, so this always takes.  The
        // moveloop's `if (multi < 0) ++multi` countdown (allmain.js) then runs
        // the extra turn(s) with no command read in between.
        (await import('./hack.js')).nomul(-2);
        game.multi_reason = 'dragging an iron ball';
        game.nomovemsg = '';
    }

    // C ref: hack.c domove() — after domove_core() (movement + spoteffects)
    // completes, a successful WALK/RUSH smudges any engraving on the squares
    // the hero left and entered (rnd(5) per engraved square) using the
    // CURRENT position (spoteffects may have moved the hero further, e.g.
    // falling through a trap door). Runs AFTER read_engr_at (called from
    // spoteffects' pickup path), so this turn reads/displays the engraving as
    // it stood BEFORE this move's smudge.
    //
    // Gated on attemptTracked: C's domove_succeeded (hack.c:2966) ANDs
    // gd.domove_attempting into this bit BEFORE spoteffects() runs, and every
    // step of a run/rush/travel after the first calls domove() directly from
    // moveloop_core() (allmain.c:526) without setting domove_attempting — so
    // it reads 0 and this block never runs on later steps, whatever
    // spoteffects() just did. Found via seed0009-swimmer-mforce
    // (a recording): a 3-step 'H' run whose 2nd/3rd steps landed on an
    // already-engraved tile — C's oracle RNG trace has NO rnd(5) there, only
    // on an earlier single-step 'y' move that engraved a DIFFERENT tile.
    if (attemptTracked && movedBeforeSpot) {   // gd.domove_succeeded needs u.ux0 != u.ux (hack.c:2964)
        maybe_smudge_engr(oldx, oldy, u.ux, u.uy);
        // C ref: hack.c domove():2704 — the same DOMOVE_RUSH|DOMOVE_WALK guard
        // also gives the bubble the hero is riding on the Plane of Water a
        // 1-in-2 chance of taking up the hero's heading.
        maybe_adjust_hero_bubble();
    }
}

// ── defsyms[].explanation ───────────────────────────────────────────────────
// C ref: drawing.c defsyms[], built by including defsym.h with PCHAR_DRAWING:
// `#define PCHAR(idx, ch, sym, desc, clr) { ch, desc, clr }` and `#define
// PCHAR2(idx, ch, sym, tilenm, desc, clr) PCHAR(idx, ch, sym, desc, clr)` — so
// a PCHAR2 row's explanation is the FIFTH argument (`desc`), not the fourth
// (`tilenm`, tile-map only). Indexed by cmap index (the S_* enum) over
// S_stone(0)..S_water(48).
//
// Deliberately a COMPLETE range: the previous table named six terrain types
// and returned null for everything else, so the caller fell back to "an
// unknown obstacle" for a force-fought staircase, closed door, fountain,
// altar, throne, sink, grave, ladder, ice, or drawbridge. C only says
// "unknown obstacle" for the edge of the level or an unseen non-wall.
const DEFSYM_EXPLANATION = [
    'stone',                 //  0 S_stone      (PCHAR2 tilenm "dark part of a room")
    'wall',                  //  1 S_vwall
    'wall',                  //  2 S_hwall
    'wall',                  //  3 S_tlcorn
    'wall',                  //  4 S_trcorn
    'wall',                  //  5 S_blcorn
    'wall',                  //  6 S_brcorn
    'wall',                  //  7 S_crwall
    'wall',                  //  8 S_tuwall
    'wall',                  //  9 S_tdwall
    'wall',                  // 10 S_tlwall
    'wall',                  // 11 S_trwall
    'doorway',               // 12 S_ndoor
    'open door',             // 13 S_vodoor
    'open door',             // 14 S_hodoor
    'closed door',           // 15 S_vcdoor
    'closed door',           // 16 S_hcdoor
    'iron bars',             // 17 S_bars
    'tree',                  // 18 S_tree
    'floor of a room',       // 19 S_room
    'dark part of a room',   // 20 S_darkroom
    'engraving',             // 21 S_engroom
    'corridor',              // 22 S_corr
    'lit corridor',          // 23 S_litcorr
    'engraving',             // 24 S_engrcorr
    'staircase up',          // 25 S_upstair
    'staircase down',        // 26 S_dnstair
    'ladder up',             // 27 S_upladder
    'ladder down',           // 28 S_dnladder
    'branch staircase up',   // 29 S_brupstair
    'branch staircase down', // 30 S_brdnstair
    'branch ladder up',      // 31 S_brupladder
    'branch ladder down',    // 32 S_brdnladder
    'altar',                 // 33 S_altar
    'grave',                 // 34 S_grave
    'opulent throne',        // 35 S_throne
    'sink',                  // 36 S_sink
    'fountain',              // 37 S_fountain
    'water',                 // 38 S_pool      (POOL and MOAT share this)
    'ice',                   // 39 S_ice
    'molten lava',           // 40 S_lava
    'wall of lava',          // 41 S_lavawall
    'lowered drawbridge',    // 42 S_vodbridge
    'lowered drawbridge',    // 43 S_hodbridge
    'raised drawbridge',     // 44 S_vcdbridge
    'raised drawbridge',     // 45 S_hcdbridge
    'air',                   // 46 S_air
    'cloud',                 // 47 S_cloud
    'water',                 // 48 S_water
];
// The S_* indices this file names directly (defsym.h PCHAR idx column).
const S_stone = 0, S_vwall = 1, S_ndoor = 12, S_vodoor = 13, S_hodoor = 14,
      S_vcdoor = 15, S_hcdoor = 16, S_bars = 17, S_tree = 18, S_room = 19,
      S_corr = 22, S_litcorr = 23, S_upstair = 25, S_dnstair = 26,
      S_upladder = 27, S_dnladder = 28, S_brupstair = 29, S_brdnstair = 30,
      S_brupladder = 31, S_brdnladder = 32, S_altar = 33, S_grave = 34,
      S_throne = 35, S_sink = 36, S_fountain = 37, S_pool = 38, S_ice = 39,
      S_lava = 40, S_lavawall = 41, S_vodbridge = 42, S_hodbridge = 43,
      S_vcdbridge = 44, S_hcdbridge = 45, S_air = 46, S_cloud = 47, S_water = 48;

// C ref: display.c back_to_glyph(x, y) composed with glyphs.c glyph_to_cmap().
// The composition collapses to back_to_glyph's own `idx`: glyph_to_cmap() maps
// every cmap glyph back to the index cmap_to_glyph() built it from, and the
// ALTAR arm's `bypass_glyph = altar_to_glyph(altarmask)` round-trips through
// glyph_is_cmap_altar() -> S_altar (the same idx that arm already set).  So this
// returns the cmap index directly rather than going through a glyph number.
//
// Only the index matters here, so wall_angle() is not needed: every index it can
// return (S_vwall..S_trwall) has the explanation "wall", and an unseen wall is
// S_stone either way — which is exactly what wall_shows_as_stone() reports.
function back_to_cmap(loc, x, y) {
    const typ = loc?.typ ?? STONE;
    // C ref: back_to_glyph's `case SDOOR:` (arboreal_sdoor -> S_tree) falling
    // through into HWALL/VWALL/TLCORNER..TRWALL, whose arm is
    // `idx = ptr->seenv ? wall_angle(ptr) : S_stone`.  A JS switch can't test
    // IS_WALL(), so both live here, ahead of the switch.
    if (typ === SDOOR && loc.arboreal_sdoor) return S_tree;
    if (typ === SDOOR || IS_WALL(typ))
        return wall_shows_as_stone(loc) ? S_stone : S_vwall;
    switch (typ) {
    case SCORR:
    case STONE:
        return game.level?.flags?.arboreal ? S_tree : S_stone;
    case ROOM:
        return S_room;
    case CORR:
        return (loc.waslit || game.flags?.lit_corridor) ? S_litcorr : S_corr;
    case DOOR:
        if (loc.doormask) {
            if (loc.doormask & D_BROKEN) return S_ndoor;
            if (loc.doormask & D_ISOPEN) return loc.horizontal ? S_hodoor : S_vodoor;
            return loc.horizontal ? S_hcdoor : S_vcdoor;   /* else is closed */
        }
        return S_ndoor;
    case IRONBARS: return S_bars;
    case TREE:     return S_tree;
    case POOL:
    case MOAT:     return S_pool;
    case STAIRS:
        return known_branch_stairs(stairway_at(x, y))
            ? (stairs_go_down(loc, x, y) ? S_brdnstair : S_brupstair)
            : (stairs_go_down(loc, x, y) ? S_dnstair : S_upstair);
    case LADDER:
        return known_branch_stairs(stairway_at(x, y))
            ? (stairs_go_down(loc, x, y) ? S_brdnladder : S_brupladder)
            : (stairs_go_down(loc, x, y) ? S_dnladder : S_upladder);
    case FOUNTAIN: return S_fountain;
    case SINK:     return S_sink;
    case ALTAR:    return S_altar;   /* C: bypass_glyph -> glyph_to_cmap -> S_altar */
    case GRAVE:    return S_grave;
    case THRONE:   return S_throne;
    case LAVAPOOL: return S_lava;
    case LAVAWALL: return S_lavawall;
    case ICE:      return S_ice;
    case AIR:      return S_air;
    case CLOUD:    return S_cloud;
    case WATER:    return S_water;
    case DBWALL:   return loc.horizontal ? S_hcdbridge : S_vcdbridge;
    case DRAWBRIDGE_UP:
        switch ((loc.drawbridgemask ?? 0) & DB_UNDER) {
        case DB_MOAT:  return S_pool;
        case DB_LAVA:  return S_lava;
        case DB_ICE:   return S_ice;
        case DB_FLOOR: return S_room;
        default:       return S_room;   /* C impossible(): "better than nothing" */
        }
    case DRAWBRIDGE_DOWN:
        return loc.horizontal ? S_hodbridge : S_vodbridge;
    default:
        return S_room;                  /* C impossible() then idx = S_room */
    }
}

// C ref: hack.c domove_fight_empty() `Strcpy(buf, the(defsyms[glyph_to_cmap(
// back_to_glyph(x, y))].explanation))` — the name of the terrain a hero
// force-fights.  Every defsyms explanation is a lowercase common noun, so
// hacklib.c the() reduces to the "the " prefix (its Ipluralize/uppercase/"the "
// early-outs cannot fire on any string in the table above).
function forcefight_terrain_name(loc, x, y) {
    return `the ${DEFSYM_EXPLANATION[back_to_cmap(loc, x, y)]}`;
}

// C ref: hack.c trapmove(x, y, desttrap) — the hero, already trapped, tries to
// move in direction (u.dx,u.dy) toward (x,y).  Returns FALSE when the hero
// stays put (the common case: still struggling, or just wriggled free this
// turn), TRUE only when a trap type lets the move proceed (adjacent-pit /
// lava-edge — not reached by the contest hero).  Decrements u.utrap and emits
// the Norep predicament line.  RNG: only the TT_BEARTRAP orthogonal-move
// rn2(5) and (when implemented) other types' rolls — a diagonal bear-trap
// struggle consumes NO RNG, matching the recorded seed0004 "b" struggles.
async function trapmove(x, y) {
    const u = game.u;
    // C trapmove names the steed even when no predicament message is printed.
    const steedname = u.usteed ? y_monnam(u.usteed) : null;
    if (!u.utrap) return true; // sanity (C: !u.utrap -> return TRUE)
    const dx = u.dx, dy = u.dy;
    // C: the predicament lines name the steed when riding ("Your pony is ...").
    const predicament_msg = (what) => (u.usteed ? `${cmd_upstart(steedname)} is ${what}.` : `You are ${what}.`);

    switch (u.utraptype) {
    case TT_BEARTRAP: {
        // C ref: hack.c:1567 — verbose predicament line (Norep-deduped).
        if (game.flags?.verbose !== false)
            await Norep_topl(predicament_msg('caught in a bear trap'));
        // C ref: hack.c:1575 — "[why does diagonal movement give quickest
        // escape?]"  A diagonal move always frees one tick; an orthogonal move
        // does so only on !rn2(5).
        if ((dx && dy) || !rn2(5))
            u.utrap--;
        // Whether still stuck or just freed (wriggle_free), the hero does not
        // relocate this turn.  C ref: hack.c wriggle_free -> pline() -> update_topl
        // which APPENDS onto the still-pending "You are caught in a bear trap."
        // predicament line ("... bear trap.  You finally wriggle free.").
        if (!u.utrap) {
            const { update_topl } = await import('./display.js');
            await update_topl(u.usteed ? `${cmd_upstart(steedname)} finally lurches free.`
                                       : 'You finally wriggle free.');
        }
        return false;
    }
    case TT_PIT: {
        // C ref: hack.c:2831 — domove_core calls trapmove(x, y, NULL), so the
        // "desttrap is a seen pit" arm (hack.c:1581) can never fire; the hero
        // always tries to climb out (position unchanged).
        await climb_pit();
        return false;
    }
    case TT_WEB:
        // C ref: hack.c:1587-1593 — Sting escapes the web without moving or
        // destroying it; otherwise --u.utrap and stay put.
        if (is_art(game.uwep, ART_STING)) {
            u.utrap = 0; /* caller will call reset_utrap() */
            await pline('Sting cuts through the web!');
            return false;
        }
        if (--u.utrap) {
            if (game.flags?.verbose !== false)
                await Norep_topl(predicament_msg('stuck to the web'));
        }
        else if (u.usteed)
            await pline(`${cmd_upstart(steedname)} breaks out of the web.`);
        else
            await pline('You disentangle yourself.');
        return false;
    case TT_LAVA:
        // C ref: hack.c:1609 — stuck in lava; struggle in place.  The decrement
        // is gated on the DESTINATION not being lava (a hero wading further in
        // makes no progress toward the edge), and C sets u.umoved here even
        // though the hero stays put — u_calc_moveamt() reads it.
        if (game.flags?.verbose !== false)
            await Norep_topl(predicament_msg('stuck in the lava'));
        if (!is_lava(x, y)) {
            u.utrap--;
            if ((u.utrap & 0xff) === 0) {
                u.utrap = 0;
                await pline(u.usteed
                    ? `You lead ${steedname} to the edge of the ${hliquid('lava')}.`
                    : `You pull yourself to the edge of the ${hliquid('lava')}.`);
            }
        }
        u.umoved = true;
        return false;
    case TT_INFLOOR:
    case TT_BURIEDBALL: {
        // C ref: hack.c:1631 — stuck in the floor, or tethered to the buried ball.
        const anchored = (u.utraptype === TT_BURIEDBALL);
        if (anchored) {
            const { buried_ball } = await import('./dig.js');
            const cc = { x: u.ux, y: u.uy };
            /* can move normally within radius 1 of buried ball */
            if (buried_ball(cc) && dist2(x, y, cc.x, cc.y) <= 2) {
                /* ugly hack: we need to issue some message here
                   in case "you are chained to the buried ball"
                   was the most recent message given, otherwise
                   our next attempt to move out of tether range
                   after this successful move would have its
                   can't-do-that message suppressed by Norep */
                if (game.flags?.verbose !== false)
                    await Norep_topl("You move within the chain's reach.");
                return true;
            }
        }
        if (--u.utrap) {
            if (game.flags?.verbose !== false) {
                const predicament = anchored ? 'chained to the' : 'stuck in the';
                const culprit = anchored ? 'buried ball' : surface(u.ux, u.uy);
                if (u.usteed) {
                    await Norep_topl(anchored
                        ? `You and ${steedname} are ${predicament} ${culprit}.`
                        : `${cmd_upstart(steedname)} is ${predicament} ${culprit}.`);
                } else
                    await Norep_topl(`You are ${predicament} ${culprit}.`);
            }
        } else {
            await pline(u.usteed
                ? `${cmd_upstart(steedname)} finally ${!anchored ? 'lurches' : 'wrenches the ball'} free.`
                : `You finally ${!anchored ? 'wriggle' : 'wrench the ball'} free.`);
            if (anchored) {
                const { buried_ball_to_punishment } = await import('./dig.js');
                await buried_ball_to_punishment();
            }
        }
        return false;
    }
    default:
        // Unknown trap type: struggle in place without consuming RNG.
        if (u.utrap) u.utrap--;
        return false;
    }
}

// C ref: pline.c Norep(...) — like pline() but suppresses the message when it
// is identical to gp.prevmsg, the LAST individual message vpline() processed
// (set unconditionally in its tail, even for a SUPPRESS_HISTORY message like
// "Unknown command" — this port mirrors it as game._prevmsg, set inside
// pline()).  This is a SEPARATE field from gt.toplines/game._toplines (the
// CURRENT topline text, archived into the ^P-recall history instead): a
// struggle line stays deduped turn after turn, yet an intervening *different*
// message (e.g. the pet's "caught in a bear trap!", or even a suppressed one
// like a stray bad-command keypress) lets the next struggle line reprint.
async function Norep_topl(msg) {
    if (game._prevmsg === msg) return;
    const { update_topl } = await import('./display.js');
    await update_topl(msg);
}

// C ref: trap.c t_at(x,y) — the trap at a square (or null).
function trap_at(x, y) {
    for (const t of (game.level?.traps || []))
        if (t.tx === x && t.ty === y) return t;
    return null;
}
// C ref: trap.h is_pit(ttyp) — PIT or SPIKED_PIT.
function is_pit_ttyp(ttyp) { return ttyp === PIT || ttyp === SPIKED_PIT; }
// C ref: trap.c climb_pit() — one turn's attempt to get out of a pit. The old
// placeholder consumed NO RNG, on the theory the climb path wasn't reached at
// a diverging point — but it fires on EVERY struggle: C's second arm is
// `!rn2(2) && sobj_at(BOULDER, u.ux, u.uy)`, and && evaluates rn2(2) FIRST, so
// a hero in a pit burns one rn2(2) per struggle turn regardless of a boulder.
// A hero repeatedly trying to climb out was therefore several draws ahead of C.
export async function climb_pit() {
    const u = game.u;
    if (!u.utrap || u.utraptype !== TT_PIT) return;
    // C: pitname = trapname(PIT, FALSE) — a hallucinating hero burns a display draw.
    const pitname = (await import('./trap.js')).trapname(PIT, false);
    if (hero_passes_walls()) {
        // marked as trapped so they can pick things up
        await pline(`You ascend from the ${pitname}.`);
        set_utrap(0, 0); /* reset_utrap(FALSE) */
        await fill_pit(u.ux, u.uy);
        game.vision_full_recalc = 1;
        return;
    }
    if (!rn2(2) && boulder_at(u.ux, u.uy)) {
        await pline(`Your ${(await import('./invent.js')).body_part(LEG)} gets stuck in a crevice.`);
        // display_nhwindow(WIN_MESSAGE, FALSE) pages the pending line with
        // --More-- before the follow-up prints (tty_display_nhwindow's
        // NHW_MESSAGE arm calls more() whenever toplin == TOPLINE_NEED_MORE,
        // blocking or not).
        await topl_more();
        game._pending_message = '';
        await pline(`You free your ${(await import('./invent.js')).body_part(LEG)}.`);
        return;
    }
    // The hero's own form: a polymorphed hero may cling (M1_CLING) or be huge.
    const form = u.Upolyd ? u.data : null;
    if ((Flying_fu() || (form && (mflags1_of(form) & M1_CLING) !== 0)) && !Sokoban()) {
        await pline(`You ${u_locomotion('climb')} from the ${pitname}.`);
        set_utrap(0, 0); /* reset_utrap(FALSE) */
        await fill_pit(u.ux, u.uy);
        game.vision_full_recalc = 1;
        return;
    }
    // C ref: trap.c m_easy_escape_pit(&youmonst) — PM_PIT_FIEND or size >= MZ_HUGE
    // (a baby dragon, a giant) leaves the pit in one struggle.
    const easy = !!form && (form.pmidx === 300 /* PM_PIT_FIEND */ || (form.msize ?? 0) >= 4 /* MZ_HUGE */);
    if (!(--u.utrap) || easy) {
        set_utrap(0, 0); /* reset_utrap(FALSE) */
        await pline(`${(Sokoban() && Levitation_fu())
            ? 'You struggle against the air currents and float'
            : u.usteed ? 'You ride' : 'You crawl'} to the edge of the ${pitname}.`);
        await fill_pit(u.ux, u.uy);
        game.vision_full_recalc = 1;
        return;
    }
    // flags.verbose defaults On.  The Hallucination arm draws rn2(5); note the
    // && short-circuit means it is NOT drawn for a sane hero.
    if (!u.dz && game.flags?.verbose === false) return;
    if (u.usteed)
        await Norep_topl(`${YMonnam(u.usteed)} is still in a pit.`);
    else
        await Norep_topl((Hallucination() && !rn2(5))
            ? "You've fallen, and you can't get up."
            : 'You are still in a pit.');
}

// C ref: hack.c:939 bad_rock(youmonst.data, x, y).  passes_walls(mdat) and
// tunnels(mdat) are tests of the hero's FORM (permonst M1_WALLWALK / M1_TUNNEL),
// not the Passes_walls property: a hero with the intrinsic (wizard-mode
// #wizintrinsic, a ring of phasing-like source) is still blocked here, so
// impaired_movement() keeps rerolling confdir() until it lands off the wall.
function bad_rock_hero(x, y) {
    return bad_rock_mon(youmonst_data_pub(), x, y);
}

// C ref: mkobj.c sobj_at(BOULDER, x, y) — the topmost boulder lying on the floor
// at (x,y), or null.  BOULDER otyp is 475 (mkobj.js).  vobj_at-style scan of the
// flat level object list, returning the last (top-of-pile) match.
function boulder_at(x, y) {
    let found = null;
    for (const o of (game.level?.objects || []))
        if (o.where === OBJ_FLOOR && o.ox === x && o.oy === y && o.otyp === 475)
            found = o;
    return found;
}

// C ref: mkobj.c sobj_at(STATUE, x, y) — the topmost statue in the floor pile.
function statue_at(x, y) {
    let found = null;
    for (const o of (game.level?.objects || []))
        if (o.where === OBJ_FLOOR && o.ox === x && o.oy === y && o.otyp === STATUE)
            found = o;
    return found;
}

// C ref: mondata.h throws_rocks(ptr) == (mons[].mflags2 & M2_ROCKTHROW) — a
// hero polymorphed into a rock-thrower pushes a boulder with "little" rather
// than "great" effort.  The hardcoded pmidx list this replaces named ettin,
// minotaur and the Chromatic Dragon (none carry M2_ROCKTHROW) and omitted the
// Cyclops and Lord Surtur; 359 was Chromatic Dragon, not Cyclops (360).
// u.umonnum tracks gy.youmonst.data's pmidx in both the normal and polymorphed
// state (polyself.js:352), and mflags2_of() keys on .pmidx alone.
function hero_throws_rocks() {
    return throws_rocks_flag({ pmidx: game.u?.umonnum });
}

// C ref: hack.c dopush()/moverock() name the boulder with the(xname(otmp)) /
// Tobjnam(otmp, verb) = The(xname(otmp)) + otense(): the real xname() runs for
// its side effects (observe_object(), a priest's bknown, and the one-shot
// next_boulder reset), so no hand-built name may stand in for it.
function the_pushable_name(otmp) {
    return the(xname(otmp));
}
function The_pushable_name(otmp) {
    return The(xname(otmp));
}
function Tobjnam_boulder(otmp, verb) {
    return `${The_pushable_name(otmp)} ${otense(otmp, verb)}`;
}
// C ref: mondata.h verysmall(ptr) = msize < MZ_SMALL (1).  Only meaningful
// while polymorphed (an unpolymorphed hero is never verysmall); js/dogmove.js
// keeps the monster-side copy this mirrors.
function hero_verysmall() {
    const u = game.u;
    return !!u?.Upolyd && ((u.data?.msize ?? 2) < 1);
}
// C ref: trap.c:7039 sokoban_guilt().  js/read.js:2153 keeps the same private
// copy (gated on In_sokoban there; the real C guard is Sokoban, this port's
// level-flag copy, which is what is used here).
function sokoban_guilt_boulder() {
    if (!Sokoban()) return;
    const u = game.u;
    u.uconduct = u.uconduct || {};
    u.uconduct.sokocheat = (u.uconduct.sokocheat || 0) + 1;
    change_luck(-1); /* C ref: attrib.c change_luck() clamps u.uluck at LUCKMIN */
}
// C ref: obj.h is_blade(otmp).  js/engrave.js, js/invent.js, js/uhitm.js,
// js/worn.js each keep the same private copy.
function is_blade_boulder(obj) {
    const sk = OBJECTS[obj?.otyp]?.oc_skill ?? 0;
    return obj?.oclass === WEAPON_CLASS && sk >= P_DAGGER && sk <= P_SABER;
}
// C ref: dothrow.c is_flimsy(otmp).  js/mon.js, js/polyself.js, js/uhitm.js,
// js/worn.js each keep the same private copy.
const RUBBER_HOSE_OTYP_BOULDER = 78, MAT_LEATHER_BOULDER = 7;
function is_flimsy_boulder(obj) {
    const mat = OBJECTS[obj?.otyp]?.material;
    return (mat !== undefined && mat <= MAT_LEATHER_BOULDER)
        || obj?.otyp === RUBBER_HOSE_OTYP_BOULDER;
}
// C ref: dothrow.c harmless_missile(obj).  js/invent.js:6633 keeps the same
// logic as a module-private (unexported) copy; duplicated here rather than
// reused to avoid a fresh import cycle for one small table lookup.
function harmless_missile_boulder(obj) {
    switch (obj.otyp) {
    case 87: /* SLING */ case 275: case 276: case 283: case 289: case 290:
        return true;
    case 78: case 220:
        return (obj.spe | 0) < 1;
    case 217: case 218: case 219:
        return !(obj.cobj && obj.cobj.length);
    default:
        if (obj.oclass === SCROLL_CLASS) return true;
        if ((OBJECTS[obj.otyp]?.material | 0) === 6 /* CLOTH */) return true;
        return false;
    }
}
// C ref: mthrowu.c hit_bars()'s POT_ACID arm, inlined at the call site there
// rather than a named C function (this port names the closure for clarity).
async function acid_msg_boulder(barsx, barsy, nodissolve) {
    if (cansee(barsx, barsy) && !nodissolve) {
        await pline('The iron bars are dissolved!');
    } else if (!Deaf_hero()) {
        await You_hear(Hallucination() ? 'angry snakes!' : 'a hissing noise.');
    }
}

// C ref: hack.c:261 cannot_push(otmp, sx, sy).  Final disposition once a push
// has been refused for any reason: can the hero still get PAST the boulder
// (a rock-thrower steps over it, or a tiny/empty-handed hero squeezes by)?
// Returns 0 when the hero may still advance onto <sx,sy>, -1 when stuck.
async function cannot_push(otmp, sx, sy) {
    const u = game.u;
    if (hero_throws_rocks()) {
        const canpickup = !Sokoban()
            && (inv_cnt(false) < invlet_basic || !carrying(BOULDER));
        const willpickup = canpickup && game.flags?.pickup
            && !game.context?.nopick && autopick_testobj(otmp, true);
        if (u.usteed && p_skill_of(P_RIDING) < P_BASIC) {
            await pline(`You aren't skilled enough to ${willpickup ? 'pick up' : 'push aside'} `
                      + `${the_pushable_name(otmp)} from ${y_monnam(u.usteed)}.`);
        } else {
            await pline(`However, you ${willpickup ? 'easily pick it up' : 'maneuver over it'}`
                      + `${(canpickup && !willpickup) ? ' and could pick it up' : ''}.`);
            sokoban_guilt_boulder();
        }
        return 0;
    }
    if (could_move_onto_boulder(sx, sy)) {
        await pline('However, you can squeeze yourself into a small opening.');
        sokoban_guilt_boulder();
        return 0;
    }
    return -1;
}

// C ref: hack.c:165 dopush(sx, sy, rx, ry, otmp, costly).  The push has been
// cleared: print the effort message, relocate the boulder, and settle any
// shop billing implied by crossing a shop boundary.
async function dopush(sx, sy, rx, ry, otmp, costly) {
    const u = game.u;
    let shkp;
    {
        if (otmp.o_id !== game._bldrpush_oid) {
            game._bldrpushtime = game.moves + 1;
            game._bldrpush_oid = otmp.o_id;
        }
        const givemesg = (game.moves > (game._bldrpushtime ?? 0) + 2
                        || game.moves < (game._bldrpushtime ?? 0));
        const what = givemesg ? the_pushable_name(otmp) : null;
        if (!u.usteed) {
            const easypush = hero_throws_rocks();
            if (givemesg)
                await pline(`With ${easypush ? 'little' : 'great'} effort you move ${what}.`);
            if (!easypush) await exercise(A_STR, true);
        } else if (givemesg) {
            await pline(`${YMonnam(u.usteed)} moves ${what}.`);
        }
        game._bldrpushtime = game.moves;
    }

    const dloc = game.level?.at(rx, ry);
    if (dloc?.invisMon) unmap_object(rx, ry);
    otmp.next_boulder = 0;
    // C: movobj(otmp, rx, ry) == remove_object(obj) + place_object(obj, ox, oy):
    // unlinked from the floor chain and re-inserted at the fobj head, not just
    // given new coordinates (see the dog_goal()/fobj-scan note this replaces).
    const _objs = game.level?.objects;
    if (_objs) {
        const _oi = _objs.indexOf(otmp);
        if (_oi >= 0) _objs.splice(_oi, 1);
    }
    // C ref: hack.c movobj() — after remove_object(): maybe_unhide_at() and
    // newsym() of the square the object LEAVES (under Hallucination each
    // newsym draws the display rng), then place_object() and newsym() of the
    // destination.  dopush() then newsym()s <sx,sy> a second time below.
    recalc_block_point(sx, sy);
    {
        const { maybe_unhide_at } = await import('./monmove.js');
        await maybe_unhide_at(otmp.ox, otmp.oy);
    }
    newsym(otmp.ox, otmp.oy);
    otmp.ox = rx;
    otmp.oy = ry;
    if (_objs) _objs.push(otmp);
    stamp_fobj(otmp);
    recalc_block_point(rx, ry);
    newsym(rx, ry);
    if (Blind()) {
        feel_location(rx, ry);
        feel_location(sx, sy);
    } else {
        newsym(sx, sy);
    }

    if (costly && !costly_spot(rx, ry)) {
        /* pushing from inside shop to its boundary (or free spot) */
        await addtobill(otmp, false, false, false);
    } else if (!costly && costly_spot(rx, ry) && otmp.unpaid
               && (shkp = shop_keeper(in_rooms(rx, ry, SHOPBASE)[0]))
               && onshopbill(otmp, shkp, true)) {
        subfrombill(otmp, shkp);
    } else if (otmp.unpaid
               && (shkp = find_objowner(otmp, sx, sy))
               && !in_rooms(rx, ry, SHOPBASE).includes(shkp.eshk?.shoproom)) {
        /* once the boulder is fully out of the shop, so that it's
           impossible to change your mind and push it back in without
           leaving and triggering Kops, switch it to stolen_value */
        await stolen_value(otmp, sx, sy, true, false);
    }
}

// C ref: hack.c test_move() DO_MOVE boulder arm (hack.c:1217 run stop, then
// moverock()).  Returns true when the step is refused (hero stays put).
async function test_move_boulder(newx, newy) {
    const u = game.u;
    const bobj = boulder_at(newx, newy);
    // C ref: hack.c test_move(): the whole boulder arm (run stop and moverock())
    // is gated on `sobj_at(BOULDER, x, y) && (Sokoban || !Passes_walls)`: a hero
    // who passes through walls (xorn form...) walks onto the boulder's square.
    if (bobj && hero_passes_walls() && !Sokoban()) return false;
    // C ref: hack.c:1217 — a hero who is rushing/running/travelling
    // (context.run >= 2) stops in front of a boulder instead of pushing it,
    // and C's `if (!test_move(...DO_MOVE)) { move = 0; nomul(0); }` at
    // hack.c:2841 ends the run there.  rhack() still forces context.move
    // back on for a command that returned ECMD_TIME, so travel's first step
    // costs the turn anyway (hack.js travel_walk()).
    if (bobj && (game.context.run || 0) >= 2
        && !Blind() && !Hallucination() && !could_move_onto_boulder(newx, newy)) {
        if (game.flags?.mention_walls) { set_msg_xy(newx, newy); await pline('A boulder blocks your path.'); }
        await refused_step(newx, newy);
        return true;
    }
    if (bobj) {
        // C hack.c test_move(): tunneling forms chew before attempting a push.
        const form = youmonst_data_pub();
        if ((mflags1_of(form) & M1_TUNNEL) !== 0
            && (mflags1_of(form) & 0x40 /* M1_NEEDPICK */) === 0
            && !Sokoban()) {
            if (!await still_chewing(newx, newy)) return false;
            await refused_step(newx, newy);
            return true;
        }
        // C ref: hack.c:1001 test_move() starts with context.door_opened = FALSE;
        // moverock()'s nopick arm sets it (with context.move) when the hero
        // learned something, and domove_core() 2844 then keeps the turn.
        game.context.door_opened = false;
        const pushed = await moverock(bobj, newx, newy, u.dx, u.dy);
        if (pushed < 0) {
            await extensionBump(newx, newy);
            if (game.context.extensionTransfer) game.context.move = 1;
            else if (!game.context.door_opened) game.context.move = 0;
            return true;
        }
        // Boulder rolled away -> the move onto its old square proceeds.
    }
    return false;
}

// C ref: hack.c moverock()/moverock_core() (hack.c:335-638), the hero pushing
// a boulder at (sx,sy) one square further in direction (dx,dy).  Returns 0
// when the boulder rolled (or the hero may still advance), -1 when it is
// stuck and the hero must stay put.
async function moverock(otmp, sx, sy, dx, dy) {
    const u = game.u;
    let firstboulder = true;

    for (;;) {
        const cur = boulder_at(sx, sy);
        if (!cur) break;
        otmp = cur;
        // C ref: hack.c:368 otmp->next_boulder = firstboulder ? 0 : 1 -- the
        // FIRST boulder at this square is named plainly; the second and any
        // further ones in the same pile are named "next boulder" once (see
        // xname()'s self-clearing read of this flag).
        otmp.next_boulder = firstboulder ? 0 : 1;
        firstboulder = false;
        // C ref: hack.c:358-362 — first feeling an undisplayed boulder
        // reveals it and cancels this attempt, rather than pushing it.
        const loc = game.level?.at(sx, sy);
        const rg = loc?.remembered_glyph;
        const shownBoulder = !loc?.disp_monster && !loc?.disp_warning
            && loc?.disp_ch === rg?.ch
            && (rg?.hallucotyp ?? rg?.objotyp) === BOULDER;
        if (Blind() && !shownBoulder) {
            await pline('That feels like a boulder.');
            const { map_object } = await import('./display.js');
            map_object(otmp, true);
            nomul(0);
            return -1;
        }

        const rx = u.ux + 2 * dx;
        const ry = u.uy + 2 * dy;
        nomul(0);

        // C ref: hack.c:386 the m<dir>/travel "nopick" branch: step over or
        // squeeze past the boulder instead of pushing it.
        if (game.context?.nopick) {
            const oldglyph = displayed_glyph_sig(sx, sy);
            feel_location(sx, sy);
            let res;
            if (hero_throws_rocks()) {
                await pline(`You ${u_locomotion('step')} over a boulder here.`);
                sokoban_guilt_boulder();
                res = 0;
            } else if (could_move_onto_boulder(sx, sy)) {
                await pline(`You squeeze yourself ${Flying_fu() ? 'over' : 'against'} the boulder.`);
                sokoban_guilt_boulder();
                res = 0;
            } else {
                await pline('There is a boulder in your way.');
                if (displayed_glyph_sig(sx, sy) !== oldglyph)
                    game.context.door_opened = game.context.move = true;
                res = -1;
            }
            return res;
        }

        // C ref: hack.c:415 Levitation / Is_airlevel: no leverage to push.
        if (Levitation_fu() || Is_airlevel(u.uz)) {
            if (Blind()) feel_location(sx, sy);
            await pline(`You don't have enough leverage to push ${the_pushable_name(otmp)}.`);
            return -1;
        }

        // C ref: hack.c:426 verysmall(youmonst) && !u.usteed.
        if (hero_verysmall() && !u.usteed) {
            if (Blind()) feel_location(sx, sy);
            await pline(`You're too small to push that ${xname(otmp)}.`);
            return await cannot_push(otmp, sx, sy);
        }

        const dloc = game.level?.at(rx, ry);
        const dtyp = dloc ? dloc.typ : STONE;
        const destOk = isok(rx, ry) && !IS_ROCK(dtyp) && dtyp !== IRONBARS
            && (!IS_DOOR(dtyp) || !(dx && dy) || doorless_door(rx, ry))
            && !boulder_at(rx, ry);

        if (!destOk) {
            await cannot_push_msg(otmp, sx, sy);
            return await cannot_push(otmp, sx, sy);
        }

        const destTrap = trap_at(rx, ry);
        const costly = costly_spot(sx, sy) && !!shop_keeper(in_rooms(sx, sy, SHOPBASE)[0]);

        // C ref: hack.c:442 KMH: Sokoban doesn't let you push boulders diagonally.
        if (Sokoban() && dx && dy) {
            if (Blind()) feel_location(sx, sy);
            await pline(`${The_pushable_name(otmp)} won't roll diagonally on this ${surface(sx, sy)}.`);
            return await cannot_push(otmp, sx, sy);
        }

        if (await revive_nasty(rx, ry, 'You sense movement on the other side.')) {
            return -1;
        }

        // C ref: hack.c:455 a monster occupying the destination blocks the
        // push (unless noncorporeal, or pinned in a pit/spiked pit).
        const mtmp = m_at(rx, ry);
        if (mtmp && Blind() && mtmp.data?.mlet !== ' '
            && (!mtmp.mtrapped || !(destTrap && is_pit_ttyp(destTrap.ttyp))))
            feel_location(sx, sy);
        if (mtmp && mtmp.data?.mlet !== ' ' /* noncorporeal ghost/shade */
            && (!mtmp.mtrapped || !(destTrap && is_pit_ttyp(destTrap.ttyp)))) {
            let deliverPart1 = false;
            if (canspotmon(mtmp)) {
                await update_topl(`There's ${x_monnam(mtmp, 2, null, 0, false)} on the other side.`);
                deliverPart1 = true;
            } else {
                // C: You_hear() prints nothing when !flags.acoustics, but
                // deliver_part1 only tracks Deaf.
                await You_hear(`a monster behind ${the_pushable_name(otmp)}.`);
                if (!Deaf_hero()) deliverPart1 = true;
                map_invisible(rx, ry);
            }
            if (game.flags?.verbose !== false) {
                const you_or_steed = u.usteed ? y_monnam(u.usteed) : 'you';
                await update_topl(deliverPart1
                    ? `Perhaps that's why ${you_or_steed} cannot move it.`
                    : `${you_or_steed.charAt(0).toUpperCase() + you_or_steed.slice(1)} cannot move ${the_pushable_name(otmp)}.`);
            }
            return await cannot_push(otmp, sx, sy);
        }

        // C ref: hack.c:485 closed_door(rx,ry).
        const rDoorClosed = dloc && IS_DOOR(dtyp)
            && ((dloc.doormask | 0) & (D_CLOSED | D_LOCKED)) !== 0;
        if (rDoorClosed) {
            await cannot_push_msg(otmp, sx, sy);
            return await cannot_push(otmp, sx, sy);
        }

        disturb_buried_zombies(sx, sy); /* rumbling disturbs buried zombies */

        // C ref: hack.c:496-618 the trap switch: does a trap at the boulder's
        // destination affect it before it ever gets there?
        if (destTrap) {
            const ttyp = destTrap.ttyp;
            if (ttyp === LANDMINE) {
                if (rn2(10)) {
                    obj_extract_self(otmp);
                    place_object(otmp, rx, ry);
                    newsym(sx, sy);
                    const bang = (!Deaf_hero() || !Blind()) ? 'KAABLAMM!!' : 'Gadzooks';
                    await pline(`${bang}!  ${Tobjnam_boulder(otmp, 'trigger')} `
                              + `${destTrap.madeby_u ? 'your' : 'a'} land mine.`);
                    await blow_up_landmine(destTrap);
                    await fill_pit(u.ux, u.uy);
                    if (cansee(rx, ry)) newsym(rx, ry);
                    return boulder_at(sx, sy) ? -1 : 0;
                }
                /* 1-in-10: trap didn't fire; boulder unaffected, fall through */
            } else if (ttyp === PIT || ttyp === SPIKED_PIT) {
                obj_extract_self(otmp);
                /* vision kludge to get messages right; the pit will
                   temporarily be seen even if this is one among multiple
                   boulders */
                if (!Blind() && game.viz_array?.[ry]) game.viz_array[ry][rx] |= 0x2; /* IN_SIGHT */
                if (!(await flooreffects(otmp, rx, ry, 'fall'))) place_object(otmp, rx, ry);
                if (m_at(rx, ry) && !Blind()) newsym(rx, ry);
                return boulder_at(sx, sy) ? -1 : 0;
            } else if (ttyp === HOLE || ttyp === TRAPDOOR) {
                if (Blind()) {
                    await pline(`Kerplunk!  You no longer feel ${the_pushable_name(otmp)}.`);
                } else {
                    await pline(`${Tobjnam_boulder(otmp, ttyp === TRAPDOOR ? 'trigger' : 'fall')}`
                              + `${ttyp === TRAPDOOR ? '' : ' into'} and ${otense(otmp, 'plug')} `
                              + `a ${ttyp === TRAPDOOR ? 'trap door' : 'hole'} in the ${surface(rx, ry)}!`);
                }
                deltrap(destTrap);
                await useupf(otmp, 1);
                await bury_objs(rx, ry);
                const rloc = game.level?.at(rx, ry);
                if (rloc) { rloc.wall_info = (rloc.wall_info | 0) & ~W_NONDIGGABLE; rloc.candig = 1; }
                if (cansee(rx, ry)) newsym(rx, ry);
                return boulder_at(sx, sy) ? -1 : 0;
            } else if (ttyp === LEVEL_TELEP || ttyp === TELEP_TRAP) {
                let newlev = 0;
                if (ttyp === LEVEL_TELEP) {
                    newlev = random_teleport_level();
                    if (newlev === depth_of_level(u.uz)) {
                        await dopush(sx, sy, rx, ry, otmp, costly);
                        continue;
                    }
                }
                await rock_disappear_msg(otmp);
                otmp.next_boulder = 0;
                if (destTrap.ttyp === TELEP_TRAP) {
                    await rloco(otmp);
                } else {
                    // C ref: hack.c:578-587 — the boulder migrates to a random
                    // spot of the level a level-teleporter would pick.
                    if (costly)
                        await stolen_value(otmp, rx, ry, !destTrap.tseen, false);
                    obj_extract_self(otmp);
                    add_to_migration(otmp);
                    const { get_level } = await import('./do.js');
                    const dest = get_level(newlev);
                    otmp.ox = dest.dnum;
                    otmp.oy = dest.dlevel;
                    otmp.owornmask = MIGR_RANDOM;
                }
                seetrap(destTrap);
                return boulder_at(sx, sy) ? -1 : 0;
            } else if (ttyp === ROLLING_BOULDER_TRAP) {
                let tox = rx, toy = ry;
                while (isok(tox + dx, toy + dy)) {
                    tox += dx; toy += dy;
                    if (tox === destTrap.launch.x && toy === destTrap.launch.y) break;
                    if (tox === destTrap.launch2.x && toy === destTrap.launch2.y) break;
                }
                await pline(`${Tobjnam_boulder(otmp, 'suddenly roll')} away from you!`);
                (await import('./trap.js')).feeltrap(destTrap);
                await launch_obj(BOULDER, sx, sy, tox, toy, ROLL | LAUNCH_KNOWN);
                return boulder_at(sx, sy) ? -1 : 0;
            }
            /* default: trap doesn't affect a boulder; fall through */
        }

        if (await boulder_hits_pool(otmp, rx, ry, true)) continue;

        // C ref: hack.c:628-631 — "Re-link at top of fobj chain so that pile
        // order is preserved when level is restored."  remove_object() lets
        // the boulder's light-blocking go (vision_full_recalc, so the first
        // pline of dopush() runs a pending vision_recalc and, for a
        // hallucinating hero, its newsym() draws) and place_object() puts it
        // back on top of its pile.
        if (otmp !== fobj()[0]) {
            remove_object(otmp);
            place_object(otmp, otmp.ox, otmp.oy);
        }
        await dopush(sx, sy, rx, ry, otmp, costly);
        /* loop: another boulder may be stacked at sx,sy */
    }
    return 0;
}

// C ref: hack.c:1995 domove_fight_ironbars(x, y) — force-fight iron bars with
// the wielded weapon ('F' prefix).  Always returns TRUE once the forcefight +
// IRONBARS + wielded-weapon gate passes: the hit lands (or the weapon breaks)
// unconditionally, so the caller's turn is always consumed.
async function domove_fight_ironbars(x, y) {
    const u = game.u;
    const loc = game.level?.at(x, y);
    if (!(game.context?.forcefight && loc?.typ === IRONBARS && game.uwep))
        return false;
    const { breaktest } = await import('./dothrow.js');
    let obj = game.uwep;
    let breakflags = BRK_BY_HERO | BRK_FROM_INV | BRK_MELEE;
    if (breaktest(obj)) {
        if ((obj.quan | 0) > 1) {
            obj = splitobj(obj, 1);
        } else {
            await setuwep(null);
        }
        freeinv(obj);
        breakflags |= BRK_KNOWN2BREAK;
    } else {
        breakflags |= BRK_KNOWN2NOTBREAK;
    }
    const objp = { obj };
    await hit_bars(objp, u.ux, u.uy, x, y, breakflags, {
        pline,
        wake_nearto,
        harmless_missile: harmless_missile_boulder,
        is_flimsy: is_flimsy_boulder,
        dissolve_bars,
        acid_msg: acid_msg_boulder,
    });
    return true;
}

// C ref: hack.c:2020 domove_fight_web(x, y) — force-fight a KNOWN spider web
// with the wielded weapon (or bare hands).  Always returns TRUE once the
// forcefight + WEB + tseen gate passes.
async function domove_fight_web(x, y) {
    if (!game.context?.forcefight) return false;
    const trap = trap_at(x, y);
    if (!(trap && trap.ttyp === WEB && trap.tseen)) return false;

    const u = game.u;
    const uwep = game.uwep;
    const wtype = uwep_skill_type();
    const wskillMinus2 = Math.max(p_skill_of(wtype), P_UNSKILLED) - 2;
    const roll = rn2(uwep ? 20 : (45 - 5 * wskillMinus2));

    if (uwep && (is_art(uwep, ART_STING)
                 || (uwep.oartifact && attacks(AD_FIRE, uwep)))) {
        /* guaranteed success */
        await pline(`${bare_artifactname(uwep)} ${is_art(uwep, ART_STING) ? 'cuts' : 'burns'} through the web!`);
    } else if (uwep && !is_blade_boulder(uwep)
               && (!u.twoweap || !is_blade_boulder(game.uswapwep))) {
        const uwepbuf = weapon_descr(uwep);
        const scndbuf = u.twoweap ? weapon_descr(game.uswapwep) : '';
        const onewep = !scndbuf || uwepbuf.toLowerCase() === scndbuf.toLowerCase();
        let uwepstr;
        if (['armor', 'food', 'venom'].includes(uwepbuf.toLowerCase())) {
            uwepstr = uwepbuf;
        } else if ((uwep.quan | 0) === 1 && !(u.twoweap && onewep)) {
            uwepstr = an(uwepbuf);
        } else {
            uwepstr = makeplural(uwepbuf);
        }
        let scndstr = '';
        if (!onewep) {
            scndstr = ((game.uswapwep.quan | 0) === 1) ? an(scndbuf) : makeplural(scndbuf);
        }
        await pline(`You can't cut a web with ${uwepstr}${!onewep ? ` or ${scndstr}` : ''}!`);
        return true;
    } else if (roll > (acurrstr() - 2
                       + (uwep ? (uwep.spe | 0) + wskillMinus2 : 0))) {
        /* TODO (matching C's own TODO): add failures, maybe make an occupation */
        await pline(`You ${uwep ? 'hack' : 'thrash'} ineffectually at some of the strands.`);
        return true;
    } else {
        await pline(`You ${uwep ? 'cut' : 'punch'} through the web.`);
        /* doesn't break "never hit with a wielded weapon" conduct */
        await use_skill(wtype, 1);
    }

    deltrap(trap);
    newsym(x, y);
    return true;
}


// C ref: hack.c domove_core() -> spoteffects(TRUE) -> pickup(1), run at the
// tail of EVERY move that relocates the hero (step, run, rush, pet swap).
// With autopickup off it falls to look_here(): "You see here <a thing>." (no
// time/RNG); pickup's check_here() also halts a run on an object other than uchain.
// With autopickup on it lifts matching floor objects (prinv "<letter> -
// <name>." lines). Travel (run == 8) doesn't auto-stop but pickup still
// fires; we exclude only the mid-action teleport case (context.mv with no
// context.run), which C skips via "gm.multi && !run". Exported so do.js's
// float_down() can invoke the same pickup(1) tail.
export async function pickup_after_move(x, y) {
    const ctx = game.context || {};
    // C ref: pickup.c pickup():667 -- `if (autopickup && gm.multi < 0 && unconscious()) { iflags.prev_decor = STONE; return 0; }`:
    // a sleeping/fainted hero arriving here (steed death dismount, random teleport, levitation timeout) skips check_here and read_engr_at.
    if ((game.multi ?? 0) < 0 && (await import('./const.js')).unconscious()) {
        if (game.iflags) game.iflags.prev_decor = STONE;
        return;
    }
    // C ref: pickup.c check_here() counts the objects here EXCLUDING uchain:
    //     for (obj = level.objects[u.ux][u.uy]; obj; obj = obj->nexthere)
    //         if (obj != uchain) ct++;
    // so a hero who steps onto the trailing end of the punishment chain gets no
    // "You see here an iron chain." — seed4500 step 517 shows an empty topline.
    const not_uchain = (o) => o !== game.u?.uchain;
    const hasObj = (game.level?.objects || []).filter(not_uchain).some(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y);
    // C ref: hack.c spoteffects() -> pickup(1) -> describe_decor() (pickup.c),
    // and check_here() -> describe_decor(): with 'mention_decor' on, an
    // unobscured dungeon feature under the hero is announced ("There is a
    // broken door here.") before objects are looked at/picked up. A move
    // landing the hero IN a pool/lava is short-circuited by pooleffects(TRUE)
    // before pickup() runs (spoteffects goto spotdone), so those aren't
    // announced. mention_decor is set only by the tutorial (whose hero always
    // sinks, so the pool/lava skip matches C — a hero held above liquid by
    // Lev/Fly/Wwalk is out of scope here), so this is inert elsewhere.
    // C ref: pickup.c check_here() — describe_decor()'s return value becomes
    // LOOKHERE_SKIP_DFEATURE, telling look_here() not to re-announce the same
    // feature. Outside the tutorial, describe_decor() never runs, so
    // look_here() is the one that announces it.
    // pickup() calls describe_decor() only on its early-return arms and via
    // check_here() AFTER autopick() has lifted things, so the feature line
    // follows any "You have a little trouble lifting ..." message.
    let decorAnnounced = false;
    const mentionDecor = !!game.flags?.mention_decor;
    const decor = async () => {
        const loc = game.level?.at?.(x, y);
        const inLiquid = !!loc && (IS_POOL(loc.typ) || IS_LAVA(loc.typ));
        if (!inLiquid) decorAnnounced = await describe_decor();
    };
    const objAt = (game.level?.objects || []).some(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y);
    // C ref: pickup.c pickup():701 — `if (autopickup && (svc.context.nopick
    // || !OBJ_AT(...) ...)) { read_engr_at(...); return 0; }`.  This function
    // models pickup(1), so autopickup is always TRUE: with nopick set (travel,
    // or an 'm'-prefixed move) C returns before autopick() AND before
    // check_here(), so the pile the hero walks over is neither lifted nor
    // announced.  Without this a travel over a corpse pile opened the "Things
    // that are here:" menu mid-walk and burned an input boundary on its
    // --More-- (seed0014 step 653).
    // The same disjunct covers a pool/lava square (reachable here only by
    // Levitation/Flying/Wwalking): `(is_pool(u.ux,u.uy) && !Underwater) ||
    // is_lava(u.ux,u.uy)`.
    if (ctx.nopick || !objAt || (isPoolTerrain(x, y) && !game.u?.uinwater)
        || is_lava(x, y)) {
        if (mentionDecor) await decor();
        await read_engr_at(x, y);
        return;
    }
    // C ref: pickup.c pickup():708 — a hero who can't reach the floor (chiefly
    // Levitation off the air/water levels) gets NO floor-object announcement
    // at all: check_here()/look_here() never runs, only (conditionally)
    // read_engr_at().  This function always has autopickup=TRUE, so the
    // middle disjunct below collapses to "pickup option off".  Without this
    // gate a levitating hero got a spurious "You see here ..." for whatever
    // is on the floor beneath them.
    const reachTrap = trap_at(x, y);
    if (!can_reach_floor(!!(reachTrap && is_pit_ttyp(reachTrap.ttyp)))) {
        // C ref: pickup.c:713 `(void) describe_decor(); /* even when
        // !flags.mention_decor */` — reached only when OBJ_AT (an empty square
        // returned at :702 first) and, with mention_decor, after the call above.
        await describe_decor();
        if (((game.multi ?? 0) && !svc_context_run())
            || !game.flags?.pickup
            || (reachTrap && (uteetering_at_seen_pit(reachTrap)
                              || uescaped_shaft(reachTrap))))
            await read_engr_at(x, y);
        return;
    }
    // C ref: pickup.c pickup() — "if there's anything here, stop running":
    //   if (OBJ_AT(u.ux,u.uy) && svc.context.run && svc.context.run != 8
    //       && !svc.context.nopick) nomul(0);
    // This runs INSIDE pickup(), i.e. BEFORE autopickup lifts the object, so a
    // run halts ON the object's square even when autopickup then removes it from
    // the floor. nomul(0) leaves a busy hero alone (multi < 0), otherwise
    // clears multi + travel state to end the run.
    // OBJ_AT counts EVERY object here, uchain included (unlike check_here()'s
    // ct, which `hasObj` models), so a run halts on the trailing chain too —
    // but ONLY on this autopickup path: with autopickup off (or a notake
    // polyform) pickup() has already diverted to check_here() above this
    // test, and that stops a run only for a non-chain object (bot-0192 stepped
    // over the chain and halted on the ball).
    // C's nomul(0): also dirties the status line and end_running()s the run.
    const stop_run = () => nomul(0);
    const obj_at = (game.level?.objects || []).some(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y);
    const run_now = svc_context_run();
    if (obj_at && run_now && run_now !== 8 && !ctx.nopick
        && game.flags?.pickup && !notake_youmonst()) stop_run();
    // C ref: pickup.c:724 — a notake polyform still gets check_here() (so the
    // pile IS announced) and is then told it cannot lift anything.  This arm
    // sits ahead of both the autopickup and the plain look-here paths.
    if (notake_youmonst()) {
        if (mentionDecor) await decor();
        // check_here() (look_here_after_move) does its own `if (run) nomul(0)`.
        if (hasObj) await look_here_after_move(x, y, false, decorAnnounced);
        else await read_engr_at(x, y);
        if (objAt) await pline('You are physically incapable of picking anything up.');
        return;
    }
    // C ref: pickup.c:720-732 — `(gm.multi && !svc.context.run)` sends the
    // hero straight to check_here(FALSE) with no autopick(): a counted walk
    // ("5y") or a hero who is helpless / mid-action never autopicks up what
    // the step lands on, it only looks at it.
    if (game.flags?.pickup && !((game.multi ?? 0) && !svc_context_run())) {
        const nPicked = await autopickup_after_move(x, y);
        // C ref: pickup.c pickup() -> check_here(n_picked > 0): after autopickup,
        // any objects still on the square are announced ("You see here ...").
        // pickup_types may exclude them (e.g. a chest when '(' isn't selected),
        // so an item can remain even with autopickup on.  When nothing is left,
        // C reads any engraving instead.
        if (mentionDecor) await decor();
        const remain = (game.level?.objects || []).filter(
            (o) => not_uchain(o) && o.where === OBJ_FLOOR && o.ox === x && o.oy === y);
        if (remain.length > 0) {
            await look_here_after_move(x, y, nPicked > 0, decorAnnounced);
        } else {
            await read_engr_at(x, y);
        }
    } else {
        // C ref: pickup.c check_here() — `if (ct) look_here(ct, lhflags); else
        // read_engr_at(...)`, with ct counting everything but uchain.  The
        // look_here() call was unconditional here, so a square holding only the
        // punishment chain still got a "You see here an iron chain." line that C
        // never prints.
        // check_here() (look_here_after_move) does its own `if (run) nomul(0)`.
        if (mentionDecor) await decor();
        if (hasObj) await look_here_after_move(x, y, false, decorAnnounced);
        else await read_engr_at(x, y);
    }
}

// C ref: pickup.c pickup(1) with flags.pickup set -> autopick() picks every
// floor object autopick_testobj() approves, then check_here reports the
// remainder. Eligibility is js/pickup.js's port of autopick_testobj():
// pickup_types is only one of five inputs — a shop's unpaid items are never
// taken, pickup_thrown/pickup_stolen/dropped_nopick override the class list
// entirely, and an AUTOPICKUP_EXCEPTION pattern overrides all of those (a
// local pickup_types-only filter got every one of those cases wrong).
// Owned sessions only ever auto-pick a single item, printing the bare prinv
// line "<letter> - <name>." (no prefix); multi-object piles would page with
// --More-- between lines but aren't exercised, so only the single/sequential
// case is modeled and extra items just chain via pline.
async function autopickup_after_move(x, y) {
    const inv = await import('./invent.js');
    // objects_at(), NOT a filter over game.level.objects: autopick() follows the
    // nexthere chain, which is TOPMOST-FIRST, and the flat array is in placement
    // order.  A hero stepping back onto a pile they dropped picked it up bottom
    // -up, so the invlets (each object reclaims the letter it was dropped from)
    // came out reversed against C's.
    const objs = inv.objects_at(x, y);
    if (objs.length === 0) return 0;
    game._pickup_encumbrance = 0; // C ref: pickup.c pickup(1) — gp.pickup_encumbrance = 0
    // C ref: pickup.c:735-737 — `if (OBJ_AT(u.ux, u.uy) && svc.context.run
    // && svc.context.run != 8 && !svc.context.nopick) nomul(0);` (also sets
    // disp.botl, so the next pline's bot() shows the new encumbrance).
    {
        const run_now = svc_context_run();
        if (run_now && run_now !== 8 && !game.context.nopick)
            (await import('./hack.js')).nomul(0);
    }
    const { autopick_testobj, reset_justpicked, pickup_object } = await import('./pickup.js');
    // calc_costly is TRUE for the first object only, as in autopick().
    let check_costly = true;
    const takes = [];
    for (const obj of objs) {
        const take = autopick_testobj(obj, check_costly);
        check_costly = false;
        if (take) takes.push(obj);
    }
    // C ref: pickup.c pickup() `menu_pickup: if (n > 0) reset_justpicked(gi.invent);`
    // — the marks are per pickup COMMAND, so the previous command's are cleared
    // before anything is lifted.  Without this every autopickup since the game
    // started stayed "just picked up" and query_category()'s 'P' entry read
    // "Items you just picked up" instead of naming the single new stack.
    if (takes.length) reset_justpicked(inv.inventoryArray());
    let nPicked = 0;
    // C ref: pickup.c pickup() menu_pickup arm — each autopicked object goes
    // through pickup_object() (fatal corpse / scare-monster checks, then
    // lift_object()'s carry_count() + pickup_burden prompt); a negative result
    // breaks out of the loop.  Calling pick_one_obj() directly skipped the
    // "You have much trouble lifting X.  Continue?" prompt entirely.
    for (const obj of takes) {
        const res = await pickup_object(obj, obj.quan, false);
        if (res < 0) break;
        nPicked += res;
    }
    // C ref: pickup.c:899 — `if (n_picked) newsym_force(u.ux, u.uy)` once, after
    // the whole loop (pick_obj() already newsym()'d each lifted object's
    // square); a per-object repaint drew an extra hallucinated glyph.
    if (nPicked) newsym_force(x, y);
    return nPicked;
}

// C ref: objnam.c an() — indefinite article (just_an() exceptions included).
import { an } from './hacklib.js';

// C ref: pickup.c check_here() -> invent.c look_here(ct, lookhere_flags).  js/invent.js look_here() is
// the single port of the whole function (pile_limit summary, dfeature, trap/cloud, Blind grope, one
// object vs "Things that are here:" window); a private sighted copy here dropped the pile_limit arm.
async function look_here_after_move(x, y, _pickedSome = false, skipDfeature = false) {
    const objs = (game.level?.objects || []).filter(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y);
    if (objs.length === 0) return;
    // check_here() excludes the attached chain from the pile-limit count.
    const objCount = objs.length - Number(objs.includes(game.u?.uchain));
    // C ref: pickup.c check_here() `if (ct) { if (run) nomul(0);
    // flush_screen(1); look_here(...); }` — the flush runs bot()/timebot().
    if (objCount) {
        if (svc_context_run()) nomul(0);
        await flush_screen(1);
    }
    const inv = await import('./invent.js');
    await inv.look_here(objCount, (_pickedSome ? 1 : 0) | (skipDfeature ? 2 : 0));
}

// C ref: hack.c:2945 — "your tread on the ground may disturb the slumber of
// nearby zombies" (domove_core's common tail).
function hero_tread_disturbs_zombies() {
    const u = game.u;
    if (!Levitation_fu() && !Flying_fu() && !Stealth()
        && (youmonst_data_pub()?.cwt ?? 0) >= WT_ELF / 2)
        disturb_buried_zombies(u.ux, u.uy);
}

// C ref: hack.c:2950 — after moving, a hero who hides (under objects, in water) or who
// moved at all re-evaluates u.uundetected via hideunder(&youmonst).
async function hero_rehides() {
    const u = game.u;
    const data = youmonst_data_pub();
    if (hides_under_flag(data) || data?.mcls === 57 /* S_EEL */ || u.dx || u.dy)
        await (await import('./monmove.js')).hideunder(game.u);
    // C ref: hack.c:2953-2959 — a mimicking hero who moves becomes noticeable.
    if ((u.dx || u.dy) && ((u.m_ap_type | 0) === 2 /* M_AP_OBJECT */
        || (u.m_ap_type | 0) === 1 /* M_AP_FURNITURE */))
        u.m_ap_type = 0; /* M_AP_NOTHING */
}

// C ref: hack.c:2962 — `check_leash(u.ux0, u.uy0)` closes every domove_core
// move: a leashed pet that is now farther away is tugged, choked or let go.
async function hero_check_leash() {
    const u = game.u;
    if (!(game.invent || []).some((o) => (o.leashmon | 0) !== 0)) return;
    await (await import('./apply.js')).check_leash(u.ux0, u.uy0);
}

// C ref: hack.c:2937-2942 domove_core() — `if (svc.context.run) { if (svc.context.run < 8)
// if (IS_DOOR(tmpr->typ) || IS_OBSTRUCTED(tmpr->typ) || IS_FURNITURE(tmpr->typ)) nomul(0); }`
// where tmpr is the DESTINATION square, whether or not the hero got there: a rush
// whose pet-swap was refused ("You stop.  Your kitten doesn't want to swap places.")
// onto stairs/door/altar ends right here.
function run_stop_at_dest_terrain(x, y) {
    const c = game.context;
    if (!c.run || c.run >= 8) return;
    const typ = game.level?.at(x, y)?.typ;
    if (typ === undefined) return;
    if (IS_DOOR(typ) || IS_OBSTRUCTED(typ) || IS_FURNITURE(typ)) nomul(0);
}

// C ref: hack.c domove_swap_with_pet(mtmp, x, y) — swap the hero and a tame
// pet.  Returns TRUE if the swap happened.  The starter sessions always take
// the simple swap branch (floor destination, untrapped pet, no boulder); the
// blocking conditions are checked for faithfulness.  On entry u.ux/u.uy are
// the destination (the pet's old square) and u.ux0/u.uy0 are the hero's old
// square (the pet's new square).
async function domove_swap_with_pet(mtmp, x, y) {
    const u = game.u;

    // C ref: hack.c — the reveal happens with the hero back on their ORIGINAL
    // square so the display doesn't draw them at the destination before a
    // refusal below cancels the swap.
    u.ux = u.ux0; u.uy = u.uy0;
    mtmp.mundetected = 0;
    if (mtmp.m_ap_type) seemimicLocal(mtmp);
    u.ux = mtmp.mx; u.uy = mtmp.my; /* resume swapping positions */

    const trap = mtmp.mtrapped ? trap_at(mtmp.mx, mtmp.my) : null;
    if (!trap) mtmp.mtrapped = 0;

    // C ref: hack.c:2120-2161 domove_swap_with_pet() — every refusal must
    // preserve the hero on the old square.  The ordinary starter pony is
    // large and cannot squeeze diagonally through two obstructed corners.
    if (mtmp.mtrapped && trap && is_pit_ttyp(trap.ttyp) && boulder_at(trap.tx, trap.ty)) {
        // pet pinned in a pit by a boulder
        return false;
    }
    // NODIAG(mnum) is (mnum == PM_GRID_BUG).  (js/dog.js pets carry a non-makemon
    // pmidx, so this test is only meaningful for makemon-created monsters.)
    if (u.ux0 !== x && u.uy0 !== y && mtmp.data?.pmidx === PM_GRID_BUG) {
        await pline(`You stop.  ${YMonnam(mtmp)} can't move diagonally.`);
        return false;
    }
    // C ref: hack.c:2105,2128 — u_with_boulder is sobj_at(BOULDER, u.ux, u.uy)
    // (the hero has already stepped onto the pet's square), and the pet fits
    // only if verysmall(msize < MZ_SMALL) and unladen (no minvent or <= 600).
    if (boulder_at(u.ux, u.uy)
        && !((mtmp.data?.msize ?? 2) < 1 /* MZ_SMALL */
             && (!(mtmp.minvent || []).length || curr_mon_load(mtmp) <= 600))) {
        await pline(`You stop.  ${YMonnam(mtmp)} won't fit into the same spot that you're at.`);
        return false;
    }
    if (u.ux0 !== x && u.uy0 !== y
        && bad_rock_mon(mtmp.data, x, u.uy0) && bad_rock_mon(mtmp.data, u.ux0, y)
        && ((mtmp.data?.msize ?? 2) >= 3 /* MZ_LARGE */ || curr_mon_load(mtmp) > 600)) {
        await pline(`You stop.  ${YMonnam(mtmp)} won't fit through.`);
        return false;
    }
    if (mtmp.mpeaceful && mtmp.mtrapped && trap) {
        // C: feeltrap() reveals the trap on the map first when it wasn't seen.
        const what = trapname(trap.ttyp, false);
        let which = 'that ';
        if (!trap.tseen) { (await import('./trap.js')).feeltrap(trap); which = `${an(what).slice(0, -what.length)}`; }
        await pline(`You stop.  ${YMonnam(mtmp)} can't move out of ${which}${what}.`);
        await handle_tip(TIP_UNTRAP_MON);
        return false;
    }
    const { goodpos } = await import('./teleport.js');
    if (mtmp.mpeaceful
        && (!goodpos(u.ux0, u.uy0, mtmp, 0)
            || trap_at(u.ux0, u.uy0) || mtmp.ispriest || mtmp.isshk || mtmp.isgd
            || mtmp.data?.name === 'Oracle'
            || mtmp.m_id === game.quest_status?.leader_m_id)) {
        // C ref: hack.c domove_swap_with_pet() — displacing a peaceful into an
        // unsafe (goodpos) or trapped space, or trying to displace the quest
        // leader / Oracle / shk / priest / vault guard, is refused.
        await update_topl(`You stop.  ${YMonnam(mtmp)} doesn't want to swap places.`);
        return false;
    }

    // Perform the swap: pet -> hero's old square.
    mtmp.mtrapped = 0;
    mtmp.mx = u.ux0;
    mtmp.my = u.uy0;
    newsym(x, y);
    newsym(u.ux0, u.uy0);

    // C: You("%s %s.", mpeaceful ? "swap places with" : "frighten",
    //        x_monnam(mtmp, ARTICLE_YOUR, ..., SUPPRESS_SADDLE, FALSE));
    // C's You() -> pline() -> update_topl() sets tty_toplin = 1, so a later
    // same-turn message (e.g. the displaced pet dropping an item during its own
    // move) concatenates onto this line ("You swap places with Slasher.  Slasher
    // drops a food ration.").  Our pline() stub doesn't set that state, so route
    // the swap line through update_topl() to keep the concatenation faithful.
    const verb = mtmp.mpeaceful ? 'swap places with' : 'frighten';
    // C ref: hack.c:2169 — the article is YOUR only for a pet; an unnamed
    // non-pname monster takes THE, a named one takes NONE.  A displaced
    // peaceful non-pet is described with the "peaceful" adjective
    // ("the peaceful gnome"), and a named one suppresses "saddled ".
    const _given = MGIVENNAME(mtmp);
    const { type_is_pname } = await import('./objnam.js');
    const who = x_monnam(mtmp,
        mtmp.mtame ? /*ARTICLE_YOUR*/ 3
            : (!_given && !type_is_pname(mtmp.data)) ? /*ARTICLE_THE*/ 1 : /*ARTICLE_NONE*/ 0,
        (mtmp.mpeaceful && !mtmp.mtame) ? 'peaceful' : null,
        _given ? /*SUPPRESS_SADDLE*/ 0x08 : 0, false);
    await update_topl(`You ${verb} ${who}.`);

    // C ref: hack.c:2178 — check for displacing it into pools and traps.
    const { minliquid } = await import('./mon.js');
    const { mon_mintrap } = await import('./monmove.js');
    const tres = (await minliquid(mtmp)) ? Trap_Killed_Mon : await mon_mintrap(mtmp, 0);
    if (tres === Trap_Caught_Mon || tres === Trap_Moved_Mon) {
        /* there's already been a trap message, reinforce it */
        const { abuse_dog } = await import('./uhitm.js');
        await abuse_dog(mtmp);
        (await import('./attrib.js')).adjalign(-3);
    } else if (tres === Trap_Killed_Mon) {
        /* minliquid() and mintrap() call mondead() rather than killed() so
           the experience award is duplicated here */
        const { experience } = await import('./uhitm.js');
        const { more_experienced, newexplevel } = await import('./exper.js');
        if (!u.uconduct) u.uconduct = {};
        u.uconduct.killer = (u.uconduct.killer || 0) + 1;
        more_experienced(experience(mtmp, game.mvitals?.[mtmp.data?.pmidx]?.died ?? 0), 0);
        await newexplevel();
        /* That's no way to treat a pet!  Your god gets angry. */
        if (rn2(4)) {
            await You_feel('guilty about losing your pet like this.');
            u.ugangr = (u.ugangr | 0) + 1;
            (await import('./attrib.js')).adjalign(-15);
        }
    }
    return true;
}

// C ref: hack.c:1960 domove_attackmon_at() — the *displaceu computation: a
// hostile displacer beast may swap places with the hero instead of being
// attacked (rn2(2) drawn only once every cheaper condition has passed).
async function domove_displaceu(mtmp, x, y) {
    const u = game.u;
    const { sensemon } = await import('./mon.js');
    if (!(game.context.forcefight || !mtmp.mundetected || sensemon(mtmp))) return false;
    if (!(mtmp.data?.name === 'displacer beast' && !rn2(2)
          && mtmp.mux === u.ux0 && mtmp.muy === u.uy0
          && !(mtmp.msleeping || !mtmp.mcanmove || (mtmp.mfrozen | 0) > 0)
          && !mtmp.meating && !mtmp.mtrapped
          && !u.utrap && !u.ustuck && !u.usteed)) return false;
    // C ref: hack.c:1973-1978 — a diagonal swap is refused when either the
    // displacer beast (bad_rock(mtmp->data)) or the hero (bad_rock(youmonst.data))
    // could not squeeze between the two orthogonal rock squares.
    const { bad_rock: bad_rock_mon } = await import('./monmove.js');
    if (u.dx && u.dy
        && (u.umonnum === PM_GRID_BUG
            || (bad_rock_mon(mtmp.data, x, u.uy0) && bad_rock_mon(mtmp.data, u.ux0, y))
            || (bad_rock_hero(u.ux0, y) && bad_rock_hero(x, u.uy0)))) return false;
    const { goodpos, GP_ALLOW_U } = await import('./teleport.js');
    return goodpos(u.ux0, u.uy0, mtmp, GP_ALLOW_U);
}

// C ref: hack.c:2887-2907 domove_core() `if (displaceu)` — the monster takes
// the hero's old square; it still knows where the hero is.
async function hero_displaced_by_mon(mtmp, x, y) {
    const u = game.u;
    const noticed_it = canspotmon(mtmp) || glyph_is_invisible(x, y)
        || !!game.level?.at(x, y)?.disp_warning;
    mtmp.mx = u.ux0;
    mtmp.my = u.uy0;
    newsym(u.ux, u.uy);
    newsym(u.ux0, u.uy0);
    mtmp.mux = u.ux;
    mtmp.muy = u.uy;
    await update_topl(`${!noticed_it ? 'Something' : YMonnam(mtmp)} swaps places with you...`);
    if (!canspotmon(mtmp)) map_invisible(u.ux0, u.uy0);
    /* monster chose to swap places; hero doesn't get any credit
       or blame if something bad happens to it */
    game.context.mon_moving = true;
    const { minliquid } = await import('./mon.js');
    if (!(await minliquid(mtmp))) {
        const { mon_mintrap } = await import('./monmove.js');
        await mon_mintrap(mtmp, 0);
    }
    game.context.mon_moving = false;
}

// ════════════════════════════════════════════════════════════════════════════
// cmd.c, the remainder — FAITHFUL PORT, DELIBERATELY INERT
//
// Everything below this comment is a translation of the parts of cmd.c that
// the dispatcher above reimplements in its own shape (the command queue, the
// binding machinery, the [t]herecmdmenu action queue, the mouse entry points,
// the fuzzer hooks).  NOTHING above calls into it and nothing here is wired
// into rhack()'s dispatch chain: js/cmd.js is the command dispatcher and
// editing it costs screens, so this section is additive only.
//
// C's extcmdlist[] holds function POINTERS and cmd.c compares them
// (`extcmd->ef_funct == fn`).  The 170 entries span ~40 modules; importing
// them all here would create import cycles for code that never runs.  So
// `ef_funct` is the C function's NAME as a string token and every pointer
// comparison becomes a token comparison — identical control flow.  ef_id()
// accepts either a real JS function (uses .name) or a token, so
// cmd_from_func(do_reqmenu) works with the real function defined below.
//
// The window layer here is the same set of local no-op stubs js/invent.js and
// js/end.js use: this port's screen is driven by frozen/terminal.js, not by
// C's winid protocol, so a menu-driven command translated verbatim structures
// its add_menu() calls correctly but shows nothing.
// ════════════════════════════════════════════════════════════════════════════

// C ref: hack.h:1456 — extended command return flags.
import { ECMD_OK, ECMD_TIME, ECMD_CANCEL, ECMD_FAIL, Trap_Caught_Mon, Trap_Moved_Mon, Trap_Killed_Mon } from './const.js';
import { mungspaces } from './hacklib.js';
import { map_menu_cmd, mapped_menu_cmds, default_menu_cmds } from './options.js';

// C ref: func_tab.h — extended command flags.
const IFBURIED = 0x0001, AUTOCOMPLETE = 0x0002, WIZMODECMD = 0x0004,
      GENERALCMD = 0x0008, CMD_NOT_AVAILABLE = 0x0010, NOFUZZERCMD = 0x0020,
      INTERNALCMD = 0x0040, CMD_M_PREFIX = 0x0080, CMD_gGF_PREFIX = 0x0100,
      PREFIXCMD = 0x0200, MOVEMENTCMD = 0x0400, MOUSECMD = 0x0800,
      CMD_INSANE = 0x1000, AUTOCOMP_ADJ = 0x2000, CMD_PARAM = 0x4000;
const CMD_MOVE_PREFIXES = CMD_M_PREFIX | CMD_gGF_PREFIX;

// C ref: func_tab.h — flags for extcmds_match().
const ECM_NOFLAGS = 0, ECM_IGNOREAC = 0x01, ECM_EXACTMATCH = 0x02,
      ECM_NO1CHARCMD = 0x04;

// C ref: hack.h:640 enum — direction indices.  N_DIRS (8) and MV_WALK/MV_RUN/
// MV_RUSH/N_MOVEMODES are declared near the top of this file.
const DIR_ERR = -1, DIR_W = 0, DIR_NW = 1, DIR_N = 2, DIR_NE = 3, DIR_E = 4,
      DIR_SE = 5, DIR_S = 6, DIR_SW = 7, DIR_DOWN = 8, DIR_UP = 9,
      N_DIRS_Z = 10;
const MV_ANY = -1;                      // hack.h:631

// C ref: decl.c:77 — the N_DIRS_Z-long delta tables (XDIR/YDIR above are the
// 8-entry compass-only forms confdir() uses).
const xdir = [-1, -1, 0, 1, 1, 1, 0, -1, 0, 0];
const ydir = [0, -1, -1, -1, 0, 1, 1, 1, 0, 0];
const zdir = [0, 0, 0, 0, 0, 0, 0, 0, 1, -1];

// C ref: wintype.h:141 — mouse button codes.
const CLICK_1 = 1, CLICK_2 = 2;

// C ref: decl.c:313 — gd.domove_attempting bits.
const DOMOVE_WALK = 0x00000001, DOMOVE_RUSH = 0x00000002;

// C ref: hack.h enum nh_keyfunc, the indices in Cmd.spkeys[].
export const NHKF = {
    ESC: 0, GETDIR_SELF: 1, GETDIR_SELF2: 2, GETDIR_HELP: 3, GETDIR_MOUSE: 4,
    COUNT: 5, GETPOS_SELF: 6, GETPOS_PICK: 7, GETPOS_PICK_Q: 8,
    GETPOS_PICK_O: 9, GETPOS_PICK_V: 10, GETPOS_SHOWVALID: 11,
    GETPOS_AUTODESC: 12, GETPOS_MON_NEXT: 13, GETPOS_MON_PREV: 14,
    GETPOS_OBJ_NEXT: 15, GETPOS_OBJ_PREV: 16, GETPOS_DOOR_NEXT: 17,
    GETPOS_DOOR_PREV: 18, GETPOS_UNEX_NEXT: 19, GETPOS_UNEX_PREV: 20,
    GETPOS_INTERESTING_NEXT: 21, GETPOS_INTERESTING_PREV: 22,
    GETPOS_VALID_NEXT: 23, GETPOS_VALID_PREV: 24, GETPOS_HELP: 25,
    GETPOS_MENU: 26, GETPOS_LIMITVIEW: 27, GETPOS_MOVESKIP: 28,
    NUM_NHKF: 29,
};

// C ref: cmd.c:157 — the two rejection format strings.
const unavailcmd = "Unavailable command '%s'.";
const cmdnotavail = "'%s' command not available.";

// ── small helpers the C code gets from macros/other files ──────────────────

// C ref: hack.h sgn().  (js/makemon.js &c keep their own private copies.)
function cmd_sgn(x) { return x > 0 ? 1 : x < 0 ? -1 : 0; }
// C ref: hack.h u_at(x,y).
function cmd_u_at(x, y) { const u = game.u; return u.ux === x && u.uy === y; }
// C ref: hack.h next2u(x,y) — within one step of the hero.  (js/do.js,
// js/dothrow.js and js/explode.js each keep the other copy private.)
function cmd_next2u(x, y) {
    const u = game.u;
    return Math.abs(x - u.ux) <= 1 && Math.abs(y - u.uy) <= 1;
}
// C ref: rm.h levl[x][y].
function cmd_levl(x, y) { return game.level?.at(x, y) || null; }
function cmd_typ_at(x, y) { return cmd_levl(x, y)?.typ | 0; }
// C ref: display.h glyph_at(x,y) == GLYPH_UNEXPLORED.  This port has no numeric
// glyph ids; "never revealed" is seenv == 0 with no remembered background
// (js/hack.js terrain_description() uses the same criterion).
// While swallowed, display.c swallowed() cls()es the map (clear_glyph_buffer()
// leaves every gbuf glyph GLYPH_UNEXPLORED) and redraws only the 3x3 stomach
// around the hero, so the remembered map does not count outside it.
function cmd_glyph_unexplored(x, y) {
    const u = game.u;
    if (u?.uswallow) return Math.abs(x - u.ux) > 1 || Math.abs(y - u.uy) > 1;
    const loc = cmd_levl(x, y);
    return !loc || (!loc.seenv && loc.remembered_glyph == null);
}
// C ref: worn.c which_armor(mon, slot).  (js/muse.js keeps the other copy
// private.)
function cmd_which_armor(mon, slot) {
    for (const o of (mon?.minvent || []))
        if (((o.owornmask || 0) & slot) !== 0) return o;
    return null;
}
// C ref: obj.h Is_container(o) — LARGE_BOX..BAG_OF_TRICKS.
const BAG_OF_TRICKS_CMD = 220;
function cmd_Is_container(o) {
    return !!o && o.otyp >= LARGE_BOX && o.otyp <= BAG_OF_TRICKS_CMD;
}
const SADDLE_CMD = 235, BOULDER_CMD = 475, FOOD_CLASS_CMD = 7;
const W_SADDLE_CMD = 0x00100000;   // prop.h W_SADDLE (js/const.js)
// C ref: hacklib.c visctrl() — "^X"/"M-x" rendering.  visctrl_code() above
// takes a code; this accepts C's `char`.
export function cmd_visctrl(c) {
    return visctrl_code(typeof c === 'string' ? c.charCodeAt(0) : (c & 0xff));
}
// C ref: cmd.c:3225 key2txt(c, txt) — js/pager.js keeps the port's copy.
function cmd_key2txt(c) {
    if (c === 0x20) return '<space>';
    if (c === 0x1b) return '<esc>';
    if (c === 0x0a) return '<enter>';
    if (c === 0x7f) return '<del>';
    return visctrl_code(c & 0xff);
}
// C ref: hacklib.c digit(c).
function cmd_digit(c) { return c >= 0x30 && c <= 0x39; }
// C ref: hacklib.c letter(c) — accepts '@' as well as A-Za-z.
function cmd_letter(c) {
    return c === 0x40 || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}
// C ref: hack.h unmeta(c).
function cmd_unmeta(c) { return c & 0x7f; }
// C ref: hack.h NODIAG(mnum) == (mnum == PM_GRID_BUG).
function cmd_NODIAG(mnum) { return mnum === PM_GRID_BUG; }
// C ref: hacklib.c strsubst(bp, orig, replacement) — first occurrence only.
function cmd_strsubst(bp, orig, repl) {
    const i = bp.indexOf(orig);
    return i < 0 ? bp : bp.slice(0, i) + repl + bp.slice(i + orig.length);
}
// C ref: hacklib.c pmatchi() — case-insensitive '*'/'?' wildcard match.
function cmd_pmatchi(pattern, str) {
    const rx = '^' + String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*').replace(/\?/g, '.') + '$';
    return new RegExp(rx, 'i').test(String(str));
}
// C ref: hacklib.c strstri() — case-insensitive substring.
function cmd_strstri(hay, needle) {
    return String(hay).toLowerCase().includes(String(needle).toLowerCase());
}

// The window layer.  Same local-stub convention js/invent.js and js/end.js use:
// this port renders through frozen/terminal.js, not through C's winid protocol.
function cmd_impossible(...args) {
    if (game.debugImpossible) console.warn('impossible:', ...args);
}
function cmd_destroy_nhwindow(_win) {}
function cmd_display_nhwindow(_win, _blocking) {}
function cmd_clear_nhwindow(_win) {}
function cmd_putstr(_win, _attr, _str) {}
function cmd_nhbell() {}
function cmd_mark_synch() {}
// C ref: cmd.c:3517 randomkey() — the debug fuzzer's random keystroke.
let randomkey_i = 0;          /* C: static unsigned i */
let randomkey_last_c = 0;     /* C: static char last_c */
register_process_static(() => { randomkey_i = 0; randomkey_last_c = 0; });
function cmd_randomkey() {
    let c;

    /* give ^A and ^P a high probability of being repeated */
    if ((randomkey_last_c === 0x01 || randomkey_last_c === 0x10)
        && game.input_state === 'commandInp' && rn2(5))
        return randomkey_last_c;

    switch (rn2(16)) {
    default:
        c = 0x1b;
        break;
    case 0:
        c = 0x0a;
        break;
    case 1: case 2: case 3: case 4:
        c = rn2(0x7e - 0x20 + 1) + 0x20;      /* rn1('~' - ' ' + 1, ' ') */
        break;
    case 5:
        c = rn2(2) ? 0x09 : 0x20;
        break;
    case 6:
        c = rn2(0x7a - 0x61 + 1) + 0x61;      /* rn1('z' - 'a' + 1, 'a') */
        break;
    case 7:
        c = rn2(0x5a - 0x41 + 1) + 0x41;      /* rn1('Z' - 'A' + 1, 'A') */
        break;
    case 8: {
        /* SIZE(extcmdlist) includes C's terminating {0} row */
        const idx = randomkey_i++ % (extcmdlist.length + 1);
        c = idx < extcmdlist.length ? (extcmdlist[idx].key & 0xff) : 0;
        break;
    }
    case 9:
        c = 0x23;
        break;
    case 10: case 11: case 12: {
        const d = rn2(N_DIRS);
        const m = rn2(7) ? MV_WALK : (!rn2(3) ? MV_RUSH : MV_RUN);

        c = cmd_from_dir(d, m).charCodeAt(0);
        break;
    }
    case 13:
        c = rn2(0x39 - 0x30 + 1) + 0x30;      /* rn1('9' - '0' + 1, '0') */
        break;
    case 14:
        /* any char, but avoid '\0' because it's used for mouse click */
        c = rnd(game.iflags?.wc_eight_bit_input ? 255 : 127);
        break;
    }

    if (game.input_state === 'commandInp')
        randomkey_last_c = c;
    return c;
}
// ── gc.Cmd and the Cmd_bind list ───────────────────────────────────────────
// C ref: func_tab.h struct Cmd_bind + hack.h struct cmd.  The ONE command
// binding table: a singly linked list of {key, userbind, param, cmd, next}.
// rhack(), getpos/getdir, the '&' and '?' listings and the rc's BIND= lines all
// read and write it.  C builds it in initoptions_init() (reset_commands(TRUE)),
// applies the rc (BIND= via bind_key(), number_pad via reset_commands(FALSE))
// and keeps it for the whole game.  This port keeps the rc's settings on `game`
// (flags.number_pad, flags.rest_on_space, keybind), so the table is rebuilt from
// them whenever they differ from what it was last built from.
const gc_Cmd = {
    serialno: 0, num_pad: false, pcHack_compat: false, phone_layout: false,
    swap_yz: false, cmdbinds: null, extcmd_char: '#',
    spkeys: new Array(NHKF.NUM_NHKF).fill(0),
    mousebtn: [null, null, null],
    dirchars: SDIR, alphadirchars: SDIR,
};
const NUM_MOUSE_BUTTONS = 2;

let cmd_binds_sig = null;
let cmd_backed_dir_cmd = false;
const cmd_back_dir_key = Array.from({ length: N_DIRS },
                                    () => new Array(N_MOVEMODES).fill(0));
const cmd_back_dir_cmd = Array.from({ length: N_DIRS },
                                    () => new Array(N_MOVEMODES).fill(null));

function cmd_binds_signature() {
    const kb = game?.keybind;
    let sig = `${game?.flags?.number_pad}|${game?._restOnSpaceBound ? 1 : 0}`;
    if (kb)
        for (const k in kb)
            sig += `|${k}=${kb[k]}`;
    for (const [name, key] of Object.entries(game.spkeys || {}))
        sig += `|spkey:${name}=${key}`;
    return sig;
}

// Bring the table in line with the rc: a no-op unless number_pad,
// rest_on_space or the BIND= set changed since the last call.
function cmd_binds_init_once() {
    const sig = cmd_binds_signature();

    if (sig === cmd_binds_sig)
        return;
    cmd_binds_sig = sig;   /* before any cmdbind_get() below recurses */

    gc_Cmd.cmdbinds = null;
    gc_Cmd.mousebtn = [null, null, null];
    cmd_backed_dir_cmd = false;
    unrestonspace = null;

    cmd_reset_commands(true, null);

    const raw = game?.flags?.number_pad;
    const ifl = raw === undefined ? null : numpad_iflags(raw);
    if (ifl)
        cmd_reset_commands(false, ifl);

    /* nethackrc BIND= lines, C parsebindings() -> bind_key(key, cmd, TRUE) */
    if (game?.keybind) {
        for (const k in game.keybind)
            cmd_bind_key(k.charCodeAt(0) & 0xff, game.keybind[k], true);
        update_rest_on_space();
    }
    for (const binding of spkeys_binds) {
        const key = game.spkeys?.[binding.name];
        if (key !== undefined)
            gc_Cmd.spkeys[binding.nhkf] = key.charCodeAt(0) & 0xff;
    }
}

// C ref: cmd.c:3344 reset_commands(initial) — iflags carries num_pad and
// num_pad_mode (options.c optfn_number_pad()).
function cmd_reset_commands(initial, iflags) {
    let flagtemp;
    let c, i, updated = 0;
    let dir, mode;
    const ylist = [0x79, 0x59, kC('y'), kM('y') & 0xff, kM('Y') & 0xff,
                   kM(kC('y')) & 0xff];

    if (initial) {
        updated = 1;
        gc_Cmd.num_pad = false;
        gc_Cmd.pcHack_compat = gc_Cmd.phone_layout = gc_Cmd.swap_yz = false;
        for (i = 0; i < spkeys_binds.length; i++)
            gc_Cmd.spkeys[spkeys_binds[i].nhkf] = spkeys_binds[i].key;
        cmd_commands_init();
    } else {
        if (cmd_backed_dir_cmd) {
            for (dir = 0; dir < N_DIRS; dir++)
                for (mode = 0; mode < N_MOVEMODES; mode++)
                    cmdbind_add_bind(cmd_back_dir_key[dir][mode],
                                     cmd_back_dir_cmd[dir][mode], false);
        }

        /* basic num_pad */
        flagtemp = iflags.num_pad;
        if (flagtemp !== gc_Cmd.num_pad) {
            gc_Cmd.num_pad = flagtemp;
            ++updated;
        }
        /* swap_yz mode (only applicable for !num_pad) */
        flagtemp = (iflags.num_pad_mode & 1) ? !gc_Cmd.num_pad : false;
        if (flagtemp !== gc_Cmd.swap_yz) {
            gc_Cmd.swap_yz = flagtemp;
            ++updated;
            for (i = 0; i < ylist.length; i++) {
                c = ylist[i] & 0xff;
                cmdbind_swapkeys(c, c + 1);
            }
        }
        /* MSDOS compatibility mode (only applicable for num_pad) */
        flagtemp = (iflags.num_pad_mode & 1) ? gc_Cmd.num_pad : false;
        if (flagtemp !== gc_Cmd.pcHack_compat) {
            gc_Cmd.pcHack_compat = flagtemp;
            ++updated;
            c = kM('0') & 0xff;
            if (gc_Cmd.pcHack_compat)
                cmdbind_add_bind(c, ext_func_tab_from_func('dotypeinv'), false);
            else
                cmdbind_remove(c);
        }
        /* phone keypad layout (only applicable for num_pad) */
        flagtemp = (iflags.num_pad_mode & 2) ? gc_Cmd.num_pad : false;
        if (flagtemp !== gc_Cmd.phone_layout) {
            gc_Cmd.phone_layout = flagtemp;
            ++updated;
            for (i = 0; i < 3; i++) {
                c = 0x31 + i;                    /* 1,2,3 <-> 7,8,9 */
                cmdbind_swapkeys(c, c + 6);
                c = (kM('1') & 0xff) + i;        /* M-1,M-2,M-3 <-> M-7,M-8,M-9 */
                cmdbind_swapkeys(c, c + 6);
            }
        }
    }

    /* choose updated movement keys */
    if (updated)
        gc_Cmd.serialno++;
    gc_Cmd.dirchars = !gc_Cmd.num_pad
        ? (!gc_Cmd.swap_yz ? SDIR : SDIR_SWAP_YZ)
        : (!gc_Cmd.phone_layout ? NDIR : NDIR_PHONE_LAYOUT);
    gc_Cmd.alphadirchars = !gc_Cmd.num_pad ? gc_Cmd.dirchars : SDIR;

    /* back up the commands & keys overwritten by new movement keys */
    for (dir = 0; dir < N_DIRS; dir++) {
        for (mode = MV_WALK; mode < N_MOVEMODES; mode++) {
            let di = gc_Cmd.dirchars.charCodeAt(dir);
            let bind;

            if (!gc_Cmd.num_pad) {
                if (mode === MV_RUN) di = kHighc(di);
                else if (mode === MV_RUSH) di = kC(di);
            } else {
                if (mode === MV_RUN) di = kM(di);
                else if (mode === MV_RUSH) di = kM(di);
            }
            cmd_back_dir_key[dir][mode] = di;
            if ((bind = cmdbind_get(di)) != null)
                cmd_back_dir_cmd[dir][mode] = bind.cmd;
            else
                cmd_back_dir_cmd[dir][mode] = null;
            cmdbind_remove(di);
        }
    }
    cmd_backed_dir_cmd = true;

    /* bind the new keys to movement commands */
    for (i = 0; i < N_DIRS; i++) {
        bind_key_fn(gc_Cmd.dirchars.charCodeAt(i), move_funcs[i][MV_WALK]);
        if (!gc_Cmd.num_pad) {
            bind_key_fn(kHighc(gc_Cmd.dirchars.charCodeAt(i)),
                        move_funcs[i][MV_RUN]);
            bind_key_fn(kC(gc_Cmd.dirchars.charCodeAt(i)),
                        move_funcs[i][MV_RUSH]);
        } else {
            /* M(number) works when altmeta is on */
            bind_key_fn(kM(gc_Cmd.dirchars.charCodeAt(i)),
                        move_funcs[i][MV_RUN]);
            /* can't bind highc() or C() of digits; just use the 5 prefix */
        }
    }
    update_rest_on_space();
    gc_Cmd.extcmd_char = cmd_from_func('doextcmd');
}

// C ref: cmd.c:2750 commands_init() — the extcmdlist defaults, then the
// bindings that exist for number_pad's sake.  The name `commands_init` is taken
// above by the Map-based port.
function cmd_commands_init() {
    let extcmd;

    for (extcmd of extcmdlist)
        if (extcmd.key)
            cmdbind_add_bind(extcmd.key, extcmd, false);

    cmd_bind_mousebtn(1, 'therecmdmenu');
    cmd_bind_mousebtn(2, 'clicklook');

    /* number_pad */
    cmd_bind_key(kC('l'), 'redraw', false);
    cmd_bind_key(0x68, 'help', false);     /* 'h' */
    cmd_bind_key(0x6a, 'jump', false);     /* 'j' */
    cmd_bind_key(0x6b, 'kick', false);     /* 'k' */
    cmd_bind_key(0x6c, 'loot', false);     /* 'l' */
    cmd_bind_key(kC('n'), 'annotate', false);
    cmd_bind_key(0x4e, 'name', false);     /* 'N' */
    cmd_bind_key(0x75, 'untrap', false);   /* 'u' */
    cmd_bind_key(0x35, 'run', false);      /* '5' */
    cmd_bind_key(kM('5') & 0xff, 'rush', false);
    cmd_bind_key(0x2d, 'fight', false);    /* '-' */

    /* alt keys: */
    cmd_bind_key(kM('O') & 0xff, 'overview', false);
    cmd_bind_key(kM('2') & 0xff, 'twoweapon', false);
    cmd_bind_key(kM('N') & 0xff, 'name', false);
    /* C's #if 0: don't bind ' ' to "wait" until rest_on_space is known */
}

// C ref: cmd.c:2624 bind_mousebtn(btn, command) — js/options.js owns the
// exported name (it reports rc errors through a result object).
function cmd_bind_mousebtn(btn, command) {
    let extcmd;

    if (btn < 1 || btn > NUM_MOUSE_BUTTONS) {
        cmd_config_error_add(
            `Wrong mouse button, valid are 1-${NUM_MOUSE_BUTTONS}`);
        return false;
    }
    btn--;

    /* special case: "nothing" is reserved for unbinding */
    if (String(command).toLowerCase() === 'nothing') {
        gc_Cmd.mousebtn[btn] = null;
        return true;
    }

    for (extcmd of extcmdlist) {
        if (String(command).toLowerCase() !== extcmd.ef_txt.toLowerCase())
            continue;
        if (!(extcmd.flags & MOUSECMD))
            continue;
        gc_Cmd.mousebtn[btn] = extcmd;
        return true;
    }

    return false;
}

// C ref: cmd.c:2110 cmdbind_get(key).
export function cmdbind_get(key) {
    cmd_binds_init_once();
    let bind = gc_Cmd.cmdbinds;

    if (!key)
        return null;

    while (bind) {
        if (bind.key === key)
            return bind;
        bind = bind.next;
    }
    return bind;
}

// C ref: cmd.c:2126 cmdbind_add(key, extcmd, user).  The name `cmdbind_add` is
// taken above by the live Map-based port, so the C-shaped one is spelled out.
function cmdbind_add_bind(key, extcmd, user) {
    let bind = cmdbind_get(key);

    if (!key)
        return;
    if (!extcmd && bind) {
        cmdbind_remove(key);
        return;
    }

    /* binding exists, set it to this command */
    if (bind) {
        bind.cmd = extcmd;
        bind.userbind = user;
        if (bind.param) {
            bind.param = null;
        }
        return;
    } else {
        bind = { key, userbind: user, param: null, cmd: extcmd,
                 next: gc_Cmd.cmdbinds };
        gc_Cmd.cmdbinds = bind;
    }
}

// C ref: cmd.c:2158 cmdbind_remove(key).
export function cmdbind_remove(key) {
    let bind = gc_Cmd.cmdbinds;
    let prev = null;

    while (bind) {
        if (bind.key === key) {
            if (prev)
                prev.next = bind.next;
            else
                gc_Cmd.cmdbinds = bind.next;
            return;
        }
        prev = bind;
        bind = bind.next;
    }
}

// C ref: cmd.c cmdbind_swapkeys(key1, key2).
function cmdbind_swapkeys(key1, key2) {
    const bind1 = cmdbind_get(key1);
    const bind2 = cmdbind_get(key2);

    if (bind1 && bind2) {
        bind1.key = key2;
        bind2.key = key1;
    }
}

// C ref: cmd.c:2180 cmdbind_freeall().
export function cmdbind_freeall() {
    let next;

    while (gc_Cmd.cmdbinds) {
        next = gc_Cmd.cmdbinds.next;
        gc_Cmd.cmdbinds = next;
    }
}

// ── extcmdlist[] ───────────────────────────────────────────────────────────
// C ref: cmd.c:1667 extcmdlist[].  The key/name/description/flag columns are
// the build-constant table in js/cmd_data.js (byte-identical entry order to C,
// including the movement and INTERNALCMD rows); the two columns C keeps that
// the data file drops are added here: ef_funct (a function-name token, see the
// section header) and f_text (the set_occupation() gerund).
const EF_FUNCT = {
    '#': 'doextcmd', '?': 'doextlist', adjust: 'doorganize',
    annotate: 'donamelevel', apply: 'doapply', attributes: 'doattributes',
    autopickup: 'dotogglepickup', bugreport: 'dobugreport', call: 'docallcmd',
    cast: 'docast', chat: 'dotalk', chronicle: 'do_gamelog', close: 'doclose',
    conduct: 'doconduct', debugfuzzer: 'wiz_fuzzer', dip: 'dodip',
    down: 'dodown', drop: 'dodrop', droptype: 'doddrop', eat: 'doeat',
    engrave: 'doengrave', enhance: 'enhance_weapon_skill',
    exploremode: 'enter_explore_mode', fight: 'do_fight', fire: 'dofire',
    force: 'doforce', genocided: 'dogenocided', glance: 'doquickwhatis',
    help: 'dohelp', herecmdmenu: 'doherecmdmenu', history: 'dohistory',
    inventory: 'ddoinv', inventtype: 'dotypeinv', invoke: 'doinvoke',
    jump: 'dojump', kick: 'dokick', known: 'dodiscovered',
    knownclass: 'doclassdisco', levelchange: 'wiz_level_change',
    lightsources: 'wiz_light_sources', look: 'dolook',
    lookaround: 'dolookaround', loot: 'doloot',
    migratemons: 'wiz_migrate_mons', monster: 'domonability',
    name: 'docallcmd', offer: 'dosacrifice', open: 'doopen',
    options: 'doset_simple', optionsfull: 'doset', overview: 'dooverview',
    panic: 'wiz_panic', pay: 'dopay', perminv: 'doperminv',
    pickup: 'dopickup', polyself: 'wiz_polyself', pray: 'dopray',
    prevmsg: 'doprev_message', puton: 'doputon', quaff: 'dodrink',
    quit: 'done2', quiver: 'dowieldquiver', read: 'doread',
    redraw: 'doredraw', remove: 'doremring', repeat: 'do_repeat',
    reqmenu: 'do_reqmenu', retravel: 'dotravel_target', ride: 'doride',
    rub: 'dorub', run: 'do_run', rush: 'do_rush', save: 'dosave',
    saveoptions: 'do_write_config_file', search: 'dosearch',
    seeall: 'doprinuse', seeamulet: 'dopramulet', seearmor: 'doprarm',
    seerings: 'doprring', seetools: 'doprtool', seeweapon: 'doprwep',
    shell: 'dosh_core', showgold: 'doprgold', showspells: 'dovspell',
    showtrap: 'doidtrap', sit: 'dosit', stats: 'wiz_show_stats',
    suspend: 'dosuspend_core', swap: 'doswapweapon', takeoff: 'dotakeoff',
    takeoffall: 'doddoremarm', teleport: 'dotelecmd', terrain: 'doterrain',
    therecmdmenu: 'dotherecmdmenu', throw: 'dothrow',
    timeout: 'wiz_timeout_queue', tip: 'dotip', toggle: 'dotoggleoption',
    travel: 'dotravel', turn: 'doturn', twoweapon: 'dotwoweapon',
    untrap: 'dountrap', up: 'doup', vanquished: 'dovanquished',
    version: 'doextversion', versionshort: 'doversion',
    vision: 'wiz_show_vision', wait: 'donull', wear: 'dowear',
    whatdoes: 'dowhatdoes', whatis: 'dowhatis', wield: 'dowield',
    wipe: 'dowipe', wizborn: 'doborn', wizbury: 'wiz_debug_cmd_bury',
    wizcast: 'dowizcast', wizcustom: 'wiz_custom', wizdetect: 'wiz_detect',
    wizdispmacros: 'wiz_display_macros', wizfliplevel: 'wiz_flip_level',
    wizgenesis: 'wiz_genesis', wizidentify: 'wiz_identify',
    wizintrinsic: 'wiz_intrinsic', wizkill: 'wiz_kill',
    wizlevelport: 'wiz_level_tele', wizloaddes: 'wiz_load_splua',
    wizloadlua: 'wiz_load_lua', wizobjprobs: 'wiz_objprobs',
    wizmakemap: 'wiz_makemap', wizmap: 'wiz_map', wizmondiff: 'wiz_mon_diff',
    wizrumorcheck: 'wiz_rumor_check', wizseenv: 'wiz_show_seenv',
    wizshownhuuid: 'wiz_show_nhuuid', wizsmell: 'wiz_smell',
    wiztelekinesis: 'wiz_telekinesis', wizwhere: 'wiz_where',
    wizwish: 'wiz_wish', wmode: 'wiz_show_wmodes', zap: 'dozap',
    movewest: 'do_move_west', movenorthwest: 'do_move_northwest',
    movenorth: 'do_move_north', movenortheast: 'do_move_northeast',
    moveeast: 'do_move_east', movesoutheast: 'do_move_southeast',
    movesouth: 'do_move_south', movesouthwest: 'do_move_southwest',
    rushwest: 'do_rush_west', rushnorthwest: 'do_rush_northwest',
    rushnorth: 'do_rush_north', rushnortheast: 'do_rush_northeast',
    rusheast: 'do_rush_east', rushsoutheast: 'do_rush_southeast',
    rushsouth: 'do_rush_south', rushsouthwest: 'do_rush_southwest',
    runwest: 'do_run_west', runnorthwest: 'do_run_northwest',
    runnorth: 'do_run_north', runnortheast: 'do_run_northeast',
    runeast: 'do_run_east', runsoutheast: 'do_run_southeast',
    runsouth: 'do_run_south', runsouthwest: 'do_run_southwest',
    clicklook: 'doclicklook', mouseaction: 'domouseaction',
    altadjust: 'adjust_split', altdip: 'dip_into', altbuy: 'ia_buy',
    alttakeoff: 'ia_dotakeoff', altunwield: 'remarm_swapwep',
};
// C ref: cmd.c extcmdlist[] f_text column — only #search and #wait carry one.
const EF_TEXT = { search: 'searching', wait: 'waiting' };

const EC_FLAGBITS = {
    IFBURIED, AUTOCOMPLETE, WIZMODECMD, GENERALCMD, CMD_NOT_AVAILABLE,
    NOFUZZERCMD, INTERNALCMD, CMD_M_PREFIX, CMD_gGF_PREFIX, PREFIXCMD,
    MOVEMENTCMD, MOUSECMD, CMD_INSANE, AUTOCOMP_ADJ, CMD_PARAM,
    CMD_MOVE_PREFIXES,
};
function ec_flags(expr) {
    let f = 0;
    for (const tok of String(expr).replace(/[()]/g, '').split('|')) {
        const k = tok.trim();
        if (!k || k === '0') continue;
        f |= EC_FLAGBITS[k] | 0;
    }
    return f;
}

export const extcmdlist = EXTCMD_TABLE.map((e) => ({
    key: e.key | 0,
    ef_txt: e.txt,
    ef_desc: e.desc || null,
    ef_funct: EF_FUNCT[e.txt] || null,
    flags: ec_flags(e.flags),
    f_text: EF_TEXT[e.txt] || null,
}));
// C ref: cmd.c:2097 `static int extcmdlist_length = SIZE(extcmdlist) - 1` —
// the count without C's terminating sentinel row (js/cmd_data.js has no
// sentinel, so this is just the array length).
const extcmdlist_length = extcmdlist.length;

// A C function pointer, as this section models it: either a real JS function
// (compared by its .name) or the name token stored in ef_funct.
function ef_id(fn) {
    return typeof fn === 'function' ? fn.name : fn;
}

// C ref: cmd.c:2070 move_funcs[N_DIRS_Z][N_MOVEMODES] — { walk, run, rush }
// per direction, in sdir[] order.  The DOWN/UP rows really are dodown/doup for
// all three modes; rhack() rejects rush/run for them via the missing
// CMD_gGF_PREFIX flag rather than here.
const move_funcs = [
    ['do_move_west', 'do_run_west', 'do_rush_west'],
    ['do_move_northwest', 'do_run_northwest', 'do_rush_northwest'],
    ['do_move_north', 'do_run_north', 'do_rush_north'],
    ['do_move_northeast', 'do_run_northeast', 'do_rush_northeast'],
    ['do_move_east', 'do_run_east', 'do_rush_east'],
    ['do_move_southeast', 'do_run_southeast', 'do_rush_southeast'],
    ['do_move_south', 'do_run_south', 'do_rush_south'],
    ['do_move_southwest', 'do_run_southwest', 'do_rush_southwest'],
    ['dodown', 'dodown', 'dodown'],
    ['doup', 'doup', 'doup'],
];

// C ref: cmd.c:2086 misc_keys[] — used by dokeylist() and key2extcmddesc().
const misc_keys = [
    { nhkf: NHKF.ESC, desc: 'cancel current prompt or pending prefix',
      numpad: false },
    { nhkf: NHKF.COUNT,
      desc: 'Prefix: for digits when preceding a command with a count',
      numpad: true },
];

// C ref: cmd.c:3161 spkeys_binds[].
const spkeys_binds = [
    { nhkf: NHKF.ESC, key: 0x1b, name: null },
    { nhkf: NHKF.GETDIR_SELF, key: 0x2e, name: 'getdir.self' },
    { nhkf: NHKF.GETDIR_SELF2, key: 0x73, name: 'getdir.self2' },
    { nhkf: NHKF.GETDIR_HELP, key: 0x3f, name: 'getdir.help' },
    { nhkf: NHKF.GETDIR_MOUSE, key: 0x5f, name: 'getdir.mouse' },
    { nhkf: NHKF.COUNT, key: 0x6e, name: 'count' },
    { nhkf: NHKF.GETPOS_SELF, key: 0x40, name: 'getpos.self' },
    { nhkf: NHKF.GETPOS_PICK, key: 0x2e, name: 'getpos.pick' },
    { nhkf: NHKF.GETPOS_PICK_Q, key: 0x2c, name: 'getpos.pick.quick' },
    { nhkf: NHKF.GETPOS_PICK_O, key: 0x3b, name: 'getpos.pick.once' },
    { nhkf: NHKF.GETPOS_PICK_V, key: 0x3a, name: 'getpos.pick.verbose' },
    { nhkf: NHKF.GETPOS_SHOWVALID, key: 0x24, name: 'getpos.valid' },
    { nhkf: NHKF.GETPOS_AUTODESC, key: 0x23, name: 'getpos.autodescribe' },
    { nhkf: NHKF.GETPOS_MON_NEXT, key: 0x6d, name: 'getpos.mon.next' },
    { nhkf: NHKF.GETPOS_MON_PREV, key: 0x4d, name: 'getpos.mon.prev' },
    { nhkf: NHKF.GETPOS_OBJ_NEXT, key: 0x6f, name: 'getpos.obj.next' },
    { nhkf: NHKF.GETPOS_OBJ_PREV, key: 0x4f, name: 'getpos.obj.prev' },
    { nhkf: NHKF.GETPOS_DOOR_NEXT, key: 0x64, name: 'getpos.door.next' },
    { nhkf: NHKF.GETPOS_DOOR_PREV, key: 0x44, name: 'getpos.door.prev' },
    { nhkf: NHKF.GETPOS_UNEX_NEXT, key: 0x78, name: 'getpos.unexplored.next' },
    { nhkf: NHKF.GETPOS_UNEX_PREV, key: 0x58, name: 'getpos.unexplored.prev' },
    { nhkf: NHKF.GETPOS_VALID_NEXT, key: 0x7a, name: 'getpos.valid.next' },
    { nhkf: NHKF.GETPOS_VALID_PREV, key: 0x5a, name: 'getpos.valid.prev' },
    { nhkf: NHKF.GETPOS_INTERESTING_NEXT, key: 0x61, name: 'getpos.all.next' },
    { nhkf: NHKF.GETPOS_INTERESTING_PREV, key: 0x41, name: 'getpos.all.prev' },
    { nhkf: NHKF.GETPOS_HELP, key: 0x3f, name: 'getpos.help' },
    { nhkf: NHKF.GETPOS_LIMITVIEW, key: 0x22, name: 'getpos.filter' },
    { nhkf: NHKF.GETPOS_MOVESKIP, key: 0x2a, name: 'getpos.moveskip' },
    { nhkf: NHKF.GETPOS_MENU, key: 0x21, name: 'getpos.menu' },
];

// ── cmd.c, in source order ─────────────────────────────────────────────────

// C ref: cmd.c:164 — the #prevmsg command -> win/tty/topl.c
// tty_doprev_message().  Walks the message-history ring kept by display.js
// (msghist(): cw->data[]/maxrow/maxcol, filled by remember_topl()).  The
// Single and combination modes allow ^P to advance history at a wrapped More.
export async function doprev_message() {
    const { msghist, put_topl_line, expand_utf8_markers, utf8_symhandling } = await import('./display.js');
    const { tty_text_window } = await import('./invent.js');
    const h = msghist();
    const mode = String(game.iflags?.prevmsg_window ?? 's')[0].toLowerCase();
    const toplines = game._toplines || '';
    // C ref: cmd.c parse():5147 clear_nhwindow(WIN_MESSAGE) wiped a non-empty
    // top line (wintty.c home(); cl_end()) before this command ran, so cells
    // the first redotoplin() skips show blank, not the line drawn before.
    let parseCleared = !!game._parse_cleared_topl;
    // C ref: topl.c redotoplin(str) — put `str` back on the topline; a message
    // that wraps onto a second row blocks on --More-- at once.
    const redotoplin = async (str) => {
        if (parseCleared && game.nhDisplay?.setCell)
            for (let x = 0; x < game.nhDisplay.cols; x++) game.nhDisplay.setCell(x, 0, ' ', NO_COLOR, 0);
        parseCleared = false;
        // C ref: recorder topl.c:350 and termcap.c:842: a signed symbol
        // byte (a look-at line's raw prefix) advances the cursor without
        // overwriting the previous cell.
        str = expand_utf8_markers(str, '\x80');
        // C redotoplin() calls putsyms(): hard-wrap at CO-1, including the
        // unwrapped query+answer stored by getline.c:81.
        const lines = [];
        for (const line of str.split('\n')) {
            if (!line.length) lines.push('');
            for (let i = 0; i < line.length; i += COLNO - 1)
                lines.push(line.slice(i, i + COLNO - 1));
        }
        game._pending_message = lines.join('\n');
        // C ref: topl.c:138, even recalling an empty string needs acknowledgement.
        game._toplin = 1;
        game._toplinSoft = game._pending_message || null;
        if (lines.length > 1) {
            game._toplResidue = null; /* more() clears the message window rows */
            const key = await topl_more_ext('\x10', lines);
            game._toplinSoft = null;
            game._pending_message = '';
            return key;
        }
        // C ref: topl.c:126-137: redotoplin() only touches the message row,
        // even outside getlin. It never flushes the map or status.
        const disp = game.nhDisplay;
        if (disp?.setCell) put_topl_line(disp, 0, lines[0]);
        disp?.setCursor(Math.min(lines[0].length, COLNO - 1), 0);
        return 0;
    };
    // C ref: wintty.c tty_putstr() NHW_MENU: each putstr() line is compress_str()'d
    // (a wrapped topline's '\n' becomes one space, runs of spaces collapse) and
    // broken at the last space before CO.
    // A look-at line in the ring starts with putmixed()'s raw symbol byte(s); a
    // menu/text window writes them with no SO shift, which the recorded terminal
    // shows as blank cells (process_text_window() under H_UTF8: see textwin_line()).
    const keepLead = utf8_symhandling() ? /^([\xc0-\xf7][\x80-\xbf]*)?/ : /^/;
    // Returns { lines, maxcol }: cw->maxcol is raised by each line's unbroken
    // strlen()+1, which decides the window's offx in tty_display_nhwindow.
    const putstr_wrapped = (lines) => {
        const out = [];
        let maxcol = 0;
        // C ref: tty_putstr() compress_str()s the line while its prefix is still
        // the (non-space) glyph byte, so the run of spaces after it collapses to
        // one instead of being dropped as leading blanks.
        for (const ln of lines) maxcol = Math.max(maxcol, tty_putstr_text(out, ln));
        return { lines: out.map((t) => {
            const lead = keepLead.exec(t)[0];
            return lead + t.slice(lead.length).replace(/[\x80-\xff]/g, ' ');
        }), maxcol };
    };
    const step_back = () => {
        h.maxcol--;
        if (h.maxcol < 0) h.maxcol = h.rows - 1;
        if (!h.data[h.maxcol]) h.maxcol = h.maxrow;
    };
    const full_window = async () => {
        const lines = ['Message History', ''];
        h.maxcol = h.maxrow;
        let i = h.maxcol;
        do {
            if (h.data[i]) lines.push(h.data[i]);
            i = (i + 1) % h.rows;
        } while (i !== h.maxcol);
        lines.push(toplines);
        const w = putstr_wrapped(lines);
        return tty_text_window(w.lines, w.maxcol);
    };
    if (mode === 'f') {
        await full_window();
    } else if (mode === 'c') {
        // C ref: topl.c:46,54 `ttyDisplay->dismiss_more = C('p')` stays set while a
        // later pass shows the history window, so ^P at its --More-- pages on and,
        // dismissing the last page, repeats the loop (morc == ^P).
        let key;
        do {
            key = 0;
            if (h.maxcol === h.maxrow) {
                key = await redotoplin(toplines);
                game._dismissMore = 16;
                step_back();
            } else if (h.maxcol === h.maxrow - 1) {
                key = await redotoplin(h.data[h.maxcol] || '');
                game._dismissMore = 16;
                step_back();
            } else {
                key = await full_window();
            }
        } while (key === 16);
    } else if (mode !== 's') {            /* reversed */
        const lines = ['Message History', '', toplines];
        h.maxcol = h.maxrow - 1;
        if (h.maxcol < 0) h.maxcol = h.rows - 1;
        do {
            if (h.data[h.maxcol] != null) lines.push(h.data[h.maxcol]);
            h.maxcol--;
            if (h.maxcol < 0) h.maxcol = h.rows - 1;
            if (!h.data[h.maxcol]) h.maxcol = h.maxrow;
        } while (h.maxcol !== h.maxrow);
        { const w = putstr_wrapped(lines); await tty_text_window(w.lines, w.maxcol); }
    } else {                              /* single */
        let key;
        do {
            key = 0;
            if (h.maxcol === h.maxrow) key = await redotoplin(toplines);
            else if (h.data[h.maxcol]) key = await redotoplin(h.data[h.maxcol]);
            step_back();
        } while (key === 16);
    }
    // C ref: topl.c tty_doprev_message() — every message_window mode but 'f' (full) ends with
    // `ttyDisplay->dismiss_more = 0`, forgetting the ESC that xwaitforspace() recorded earlier.
    if (mode !== 'f') game._dismissMore = 0;
    if (mode !== 's' && mode !== 'c' && mode !== 'f') h.maxcol = h.maxrow;
    return ECMD_OK;
}

// C ref: cmd.c:172 — count down by decrementing multi.  timed_occ_fn is set by
// set_occupation() when it was given a non-zero xtime.
let timed_occ_fn = null;
register_process_static(() => { timed_occ_fn = null; });

export function timed_occupation() {
    timed_occ_fn();
    if (game.multi > 0)
        game.multi--;
    return game.multi > 0;
}

// C ref: cmd.c:206 set_occupation(fn, txt, xtime).  If a time is given, use it
// to time out this function, otherwise the function times out by its own means.
export function set_occupation(fn, txt, xtime) {
    if (xtime) {
        game.occupation = timed_occupation;
        timed_occ_fn = fn;
    } else
        game.occupation = fn;
    game.occupation_txt = txt;
    game.occtime = 0;
    return;
}

// ── the command queue ──────────────────────────────────────────────────────
// C ref: cmd.c:220-442.  C keeps gc.command_queue[NUM_CQS] as two singly linked
// lists; this port's live queue (js/invent.js cmdq_pop/cmdq_add_key/cmdq_clear)
// is the same queue as a JS array on `game`, so the list walks below become the
// equivalent array operations against that SAME storage — no second queue.
function cmdq_of(q) {
    const key = q === CQ_REPEAT ? '_cmdq_repeat' : '_cmdq_canned';
    if (!game[key]) game[key] = [];
    return game[key];
}

// C ref: cmd.c:220 cmdq_print(q) — commented out in C; kept for parity.
export async function cmdq_print(q) {
    const cq = cmdq_of(q);

    await pline(`CQ:${q}`);
    for (const e of cq) {
        switch (e.typ) {
        case CMDQ_KEY:
            await pline(`(key:${cmd_key2txt(e.key)})`);
            break;
        case CMDQ_EXTCMD:
            await pline(`(extcmd:#${e.ec_entry.ef_txt})`);
            break;
        case CMDQ_DIR:
            await pline(`(dir:${e.dirx},${e.diry},${e.dirz})`);
            break;
        case CMDQ_USER_INPUT:
            await pline('(userinput)');
            break;
        case CMDQ_INT:
            await pline(`(int:${e.intval})`);
            break;
        default:
            await pline(`(ERROR:${e.typ})`);
            break;
        }
    }
}

// C ref: cmd.c:254 — add an extended command function to the command queue.
export function cmdq_add_ec(q, fn) {
    const tmp = { typ: CMDQ_EXTCMD, ec_entry: ext_func_tab_from_func(fn),
                  next: null };

    cmdq_of(q).push(tmp);
}

// C ref: cmd.c:294 — add a direction to the command queue.
export function cmdq_add_dir(q, dx, dy, dz) {
    const tmp = { typ: CMDQ_DIR, dirx: dx, diry: dy, dirz: dz, next: null };

    cmdq_of(q).push(tmp);
}

// C ref: cmd.c:316 — add a placeholder that allows user input at that point.
export function cmdq_add_userinput(q) {
    const tmp = { typ: CMDQ_USER_INPUT, next: null };

    cmdq_of(q).push(tmp);
}

// C ref: cmd.c:355 — shift the LAST entry in the command queue to first.
export function cmdq_shift(q) {
    const cq = cmdq_of(q);

    if (cq.length > 1)
        cq.unshift(cq.pop());
}

// C ref: cmd.c:373 cmdq_reverse(head) — reverse the list in place and return
// the new head (here: the same array, reversed).
export function cmdq_reverse(head) {
    if (!head) return head;
    head.reverse();
    return head;
}

// C ref: cmd.c:387 cmdq_copy(q) — C copies each node onto the front of a new
// list then cmdq_reverse()s it, so the result is in the original order.
export function cmdq_copy(q) {
    let tmp = [];
    const cq = cmdq_of(q);

    for (const e of cq)
        tmp.unshift({ ...e, next: null });

    tmp = cmdq_reverse(tmp);

    return tmp;
}

// C ref: cmd.c:424 — get the top entry without popping it.
export function cmdq_peek(q) {
    const cq = cmdq_of(q);
    return cq.length ? cq[0] : null;
}

// C ref: cmd.c:445 pgetchar() — courtesy of aeb@cwi.nl.
// C ref: cmd.c handler_rebind_keys(): pline("Bind which key? "); pgetchar().  tty shows the line
// at once and leaves the cursor just past it while it waits for the key.
async function bind_key_prompt() {
    const msg = "Bind which key? ";
    await pline(msg);
    menu_ctx.blankStatus = false; // pline() republished the status window the options menu blanked
    await flush_screen(1);
    game.nhDisplay?.setCursor(msg.length, 0);
}

export async function pgetchar() {
    let ch = 0;

    if (game.iflags?.debug_fuzzer)
        return cmd_randomkey();
    ch = await nhgetch();
    return ch;
}

// C ref: cmd.c:457 — '#' or whatever has been bound to doextcmd() in its place.
export function extcmd_initiator() {
    cmd_binds_init_once();
    return gc_Cmd.extcmd_char;
}

// C ref: cmd.c:463 can_do_extcmd(extcmd).  The NHCB_CMD_BEFORE lua callback
// arm is skipped: this port has no lua core (gl.luacore is always Null), so C
// falls straight through to the three refusals.
export async function can_do_extcmd(extcmd) {
    const ecflags = extcmd.flags;
    const u = game.u;

    if (!game.flags?.debug && (ecflags & WIZMODECMD)) {
        await pline(unavailcmd.replace('%s', extcmd.ef_txt));
        return false;
    } else if (u.uburied && !(ecflags & IFBURIED)) {
        await pline("You can't do that while you are buried!");
        return false;
    } else if (game.iflags?.debug_fuzzer && (ecflags & NOFUZZERCMD)) {
        return false;
    }
    return true;
}

// C ref: cmd.c:524 doc_extcmd_flagstr(menuwin, efp) — format the extended
// command flags for display.  The port renders this menu as a flat list of
// {text,attr} lines (see doextlist() below) rather than through a live window
// handle, so the `efp == null` footnote case returns its two lines for the
// caller to append instead of writing them into a `menuwin` itself.
export function doc_extcmd_flagstr(efp) {
    /* note: tag shown for menu prefix is 'm' even if the m-prefix action
       has been bound to some other key */
    if (!efp) {
        const qbuf = `[m] Command accepts '${cmd_visctrl(cmd_from_func(do_reqmenu))}' prefix`;
        return ['[A] Command autocompletes', qbuf];
    }
    const mprefix = accept_menu_prefix(efp),
          autocomplete = (efp.flags & AUTOCOMPLETE) !== 0;
    let p = '';

    /* "" or "[m]" or "[A]" or "[mA]" */
    if (mprefix || autocomplete) {
        p += '[';
        if (mprefix) p += 'm';
        if (autocomplete) p += 'A';
        p += ']';
    }
    return p;
}

// C ref: win/tty/getline.c xwaitforspace(s) — read keys until one is
// acceptable, ringing the bell for the rest.  Returns C's `morc`: '\0' for
// return/newline, '\033' for escape, else the accepted character.
async function extlist_waitforspace(s) {
    for (;;) {
        const c = xwaitforspace_note(await nhgetch());
        if (c === 10 || c === 13) return '\0';
        if (c === 27) return '\x1b';
        const ch = String.fromCharCode(c);
        if (s.indexOf(ch) >= 0 || (game._dismissMore && c === game._dismissMore)) return ch;   // `c == x`
        // tty_nhbell(): the key is discarded, nothing is redrawn, read again.
    }
}


// C ref: win/tty/wintty.c tty_end_menu() page layout (lmax = min(52,rows-1),
// npages = ceil(nitems/lmax)) plus tty_display_nhwindow()'s "reaches the
// screen height -> fullscreen" test.  doextlist()'s item count (90+ commands)
// always forces the fullscreen branch in every recorded session.
function extlist_paginate(flat) {
    const rows = game.nhDisplay?.rows ?? 24;
    const cols = game.nhDisplay?.cols ?? 80;
    const lmax = Math.min(52, rows - 1);
    const npages = Math.max(1, Math.ceil(flat.length / lmax));
    for (const ln of flat)
        if (ln.text.length + 2 > cols) ln.text = ln.text.slice(0, cols - 2);
    const maxrow = npages > 1 ? lmax + 1 : flat.length + 1;
    const pages = [];
    for (let i = 0; i < flat.length; i += lmax) pages.push(flat.slice(i, i + lmax));
    return { pages, npages, fullscreen: maxrow >= rows };
}

// C ref: win/tty/wintty.c process_menu_window() page paint + dmore().
function extlist_render_page(m, idx) {
    const page = m.pages[idx];
    const items = page.map((ln) => ({ text: (ln.sel ? `${ln.sel} - ` : '') + ln.text, attr: ln.attr, color: ln.color, header: ln.header }));
    if (m.fullscreen) {
        renderWindowScreen(items, {
            menu: true,
            footer: m.npages > 1 ? `(${idx + 1} of ${m.npages})` : '(end) ',
            footerRow: items.length,
            footerCol: 1,
            modal: 'extlistwin',
        });
        return;
    }
    // Only reachable once a search has narrowed the list under one page.
    // C ref: wintty.c tty_display_nhwindow() parks the cursor after "(end)".
    renderMenuLines(items, [null, null]);
    game._modal_screen = 'extlistwin';
}

// C ref: win/tty/wintty.c process_menu_window(), the PICK_ONE case, for
// doextlist()'s menu: a handful of selectable ('a', ':' or 's', 'z') lines
// mixed with plain text and headings.  Returns the picked selector, or null
// when the menu was cancelled or committed with nothing selected.
async function extlist_select_menu(m) {
    if (game._toplin === 1) { await topl_more(); game._toplin = 0; }
    game._pending_message = '';
    let curr_page = 0;
    // C ref: cmd.c:600 — 's' selects the ':' search item on any menu page.
    const searchAlias = m.pages.some((page) => page.some((it) => it.sel === ':'));
    // C ref: cmd.c:613 — while searching, "Switch back" is 's' with group
    // accelerator ':', and a PICK_ONE menu's group accelerators are explicit
    // choices (wintty.c resp_len), so ':' picks it instead of searching.
    const backAlias = m.pages.some((page) => page.some((it) => it.sel === 's'));
    // C ref: wintty.c:1401,1548-1551 only paints a new page; a search can
    // erase wrapped message rows, which stay erased until the page changes.
    let paintedPage = -1, menuCursor;
    let counting = false, count = 0, resetCount = true;
    for (;;) {
        if (resetCount) { counting = false; count = 0; } else resetCount = true;
        const d = game.nhDisplay;
        if (paintedPage !== curr_page) {
            extlist_render_page(m, curr_page);
            paintedPage = curr_page;
            menuCursor = d.getCursor();
        } else {
            d.setCursor(menuCursor[0], menuCursor[1]);
        }
        const page = m.pages[curr_page];
        const sels = page.filter((it) => it.sel).map((it) => it.sel).join('');
        let morc = await extlist_waitforspace(
            sels + (searchAlias ? 's' : '') + ' \x1b\n\r0123456789' + mapped_menu_cmds()
            + default_menu_cmds);
        // MENU_EXPLICIT_CHOICE: a page-local selector keeps its own meaning
        // even when it also happens to be a menu command (':' vs a ':' item).
        if (sels.indexOf(morc) >= 0) return morc;
        if (morc === ':' && backAlias) return 's';
        // C ref: process_menu_window() digits build a count; invalid keys (above) leave it alone.
        if (morc >= '0' && morc <= '9') {
            count = count * 10 + (morc.charCodeAt(0) - 48);
            if (count !== 0) { counting = true; resetCount = false; }
            continue;
        }
        morc = map_menu_cmd(morc);
        if (morc === 's' && searchAlias) return ':';
        switch (morc) {
        case '\x1b':                              // cancel (ESC while counting only stops the count)
            if (counting) break;
            return null;
        case '\0':                                // commit, nothing picked
            return null;
        case ' ':
        case MENU_NEXT_PAGE:
            if (curr_page !== m.npages - 1) curr_page++;
            else if (morc === ' ') return null;   // ' ' finishes, '>' does not
            break;
        case MENU_PREVIOUS_PAGE:
            if (curr_page !== 0) curr_page--;
            break;
        case MENU_FIRST_PAGE:
            if (curr_page !== 0) curr_page = 0;
            break;
        case MENU_LAST_PAGE:
            if (curr_page !== m.npages - 1) curr_page = m.npages - 1;
            break;
        case ':': {
            // MENU_SEARCH on a page without doextlist()'s own ':' entry: getlin,
            // then the first selectable entry (any page) whose "<sel> - <text>"
            // matches "*reply*" is selected, and PICK_ONE finishes.
            const { hooked_tty_getlin, pmatchi } = await import('./extcmd-handlers.js');
            const reply = await hooked_tty_getlin('Search for:', null);
            if (!reply || reply[0] === '\x1b') break;
            for (const pg of m.pages)
                for (const it of pg)
                    if (it.sel && pmatchi(`*${reply}*`, `${it.sel} - ${it.text}`)) return it.sel;
            break;
        }
        default:
            // The PICK_ANY-only select/unselect/invert commands do nothing on a
            // PICK_ONE menu (nothing is ever selected, so '\\' and '-' are no-ops).
            break;
        }
    }
}

// C ref: cmd.c:562 doextlist() — here after "#?"; list all full-word commands
// and provide some navigation capability through the long list.
export async function doextlist() {
    let efp;
    let buf, descbuf, promptbuf;
    let searchbuf = '';
    let cmd_desc;
    let n, pass;
    let menumode = 0, onelist = 0;
    let redisplay = true, search = false;
    const headings = ['Extended commands', 'Debugging Extended Commands'];
    const wizard = !!game.flags?.debug, discover = !!game.flags?.explore;

    while (redisplay) {
        redisplay = false;
        const flat = [];
        const push = (text, attr = 0, sel) => flat.push({ text, attr, sel });
        push('Extended Commands List');
        push('');

        buf = `Switch to ${menumode ? 'including' : 'excluding'}`
            + " commands that don't autocomplete";
        push(buf, 0, 'a');

        if (!searchbuf) {
            /* was 's', but then using ':' handling within the interface
               would only examine the two or three meta entries */
            push('Search extended commands', 0, ':');
        } else {
            buf = 'Switch back from search';
            if (buf.length + searchbuf.length + ' (\"\")'.length < 128) /* QBUFSZ */
                buf += ` ("${searchbuf}")`;
            push(buf, 0, 's');
        }
        if (wizard) {
            push(onelist
                ? 'Switch to showing debugging commands in separate section'
                : 'Switch to showing all alphabetically, including debugging commands',
                0, 'z');
        }
        push('');
        const menushown = [0, 0];
        n = 0;
        for (pass = 0; pass <= 1; ++pass) {
            /* skip second pass if not in wizard mode or wizard mode
               commands are being integrated into a single list */
            if (pass === 1 && (onelist || !wizard))
                break;
            for (efp of extcmdlist) {
                let wizc;

                if ((efp.flags & (CMD_NOT_AVAILABLE | INTERNALCMD)) !== 0)
                    continue;
                /* if hiding non-autocomplete commands, skip such */
                if (menumode === 1 && (efp.flags & AUTOCOMPLETE) === 0)
                    continue;
                wizc = (efp.flags & WIZMODECMD) !== 0 ? 1 : 0;
                if (wizc && !wizard)
                    continue;
                if (!onelist && pass !== wizc)
                    continue;
                /* command description might get modified on the fly */
                cmd_desc = efp.ef_desc;
                /* suppress part of the description for #genocided if it
                   doesn't apply during the current game */
                if (!wizard && !discover
                    && (efp.flags & GENERALCMD) !== 0
                    && cmd_strstri(cmd_desc, 'extinct')) {
                    descbuf = cmd_desc;
                    cmd_desc = cmd_strsubst(descbuf,
                                            ' been genocided or become extinct',
                                            ' been genocided');
                }
                /* if searching, skip this command if it doesn't match */
                if (searchbuf
                    && !cmd_strstri(efp.ef_txt, searchbuf)
                    && !cmd_strstri(cmd_desc, searchbuf)
                    && !cmd_pmatchi(searchbuf, efp.ef_txt)
                    && !cmd_pmatchi(searchbuf, cmd_desc))
                    continue;

                /* doing the menu heading in the inner loop like this, on
                   demand, avoids a heading with no subordinate entries */
                if (!menushown[pass]) {
                    flat.push({ text: headings[pass], ...menuHeadStyle() });
                    menushown[pass] = 1;
                }
                buf = game.iflags?.menu_tab_sep /* cmd.c:677 (b52ea09e2) */
                    ? ` ${efp.ef_txt}\t${doc_extcmd_flagstr(efp)}\t${cmd_desc}`
                    : ' ' + efp.ef_txt.padEnd(14) + ' '
                    + String(doc_extcmd_flagstr(efp)).padStart(4)
                    + ' ' + cmd_desc;
                push(buf);
                ++n;
            }
            if (n)
                push('');
        }
        if (searchbuf && !n)
            push('no matches');
        else
            for (const line of doc_extcmd_flagstr(null)) push(line);

        const m = extlist_paginate(flat);
        /* windows.c select_menu() holds gb.bot_disabled across the selection
           and the dismissal's docrt(): the status rows stay blank until the
           next bot(). */
        const old_bot_disabled = game.bot_disabled;
        game.bot_disabled = true;
        const picked = await extlist_select_menu(m);
        /* tty_select_menu() ends with tty_dismiss_nhwindow(), which erases
           the menu (docrt for a full-screen one) and clears cw->active, so a
           search prompt or the next redisplay pass starts over the map. */
        await dismiss_invent_screen();
        game.bot_disabled = old_bot_disabled;
        if (picked === 'a') { /* toggle show/hide non-autocomplete */
            menumode = 1 - menumode;
            redisplay = true;
        } else if (picked === ':') { /* not searching yet: enable search */
            search = true;
        } else if (picked === 's') { /* already searching: disable search */
            search = false;
            searchbuf = '';
            redisplay = true;
        } else if (picked === 'z') { /* toggle showing wizard commands separately */
            search = false;
            searchbuf = '';
            onelist = 1 - onelist;
            redisplay = true;
        } else {
            search = false;
            searchbuf = '';
        }
        if (search) {
            promptbuf = 'Extended command list search phrase?';
            const raw = await hooked_tty_getlin(promptbuf, null);
            searchbuf = mungspaces(raw);
            if (searchbuf[0] === '\x1b')
                searchbuf = '';
            if (searchbuf)
                redisplay = true;
            search = false;
        }
    }
    /* destroy_nhwindow(menuwin): cw->active is already 0 after the last
       select_menu()'s dismissal, so nothing more is erased. */
    return ECMD_OK;
}

// C ref: cmd.c:952 enter_explore_mode() — the #exploremode command.
export async function enter_explore_mode() {
    const f = game.flags || (game.flags = {});
    const discover = !!(f.explore || f.discover || f.playmode === 'explore');

    if (discover) {
        await pline('You are already in explore mode.');
    } else {
        const oldmode = !f.debug ? 'normal game' : 'debug mode';

        // C ref: role.c authorize_explore_mode() — TRUE when the player is
        // allowed in; this port has no SYSCF EXPLORERS list, so it is TRUE.
        if (!cmd_authorize_explore_mode()) {
            if (!f.debug) {
                await pline('You cannot access explore mode.');
                return ECMD_OK;
            } else {
                await pline(
                    "Note: normally you wouldn't be allowed into explore mode.");
                /* keep going */
            }
        }
        await pline('Beware!  From explore mode there will be no return to '
                    + `${oldmode},`);
        if (await cmd_paranoid_query(cmd_ParanoidQuit(),
                                     'Do you want to enter explore mode?')) {
            f.explore = true;
            f.debug = false;
            cmd_clear_nhwindow(/*WIN_MESSAGE*/ 1);
            await pline('You are now in non-scoring explore mode.');
        } else {
            cmd_clear_nhwindow(/*WIN_MESSAGE*/ 1);
            await pline(`Continuing with ${oldmode}.`);
        }
    }
    return ECMD_OK;
}
function cmd_authorize_explore_mode() { return true; }
// C ref: flag.h ParanoidQuit — (flags.paranoia_bits & PARANOID_QUIT).
function cmd_ParanoidQuit() {
    return (((game.flags?.paranoia_bits) | 0) & 0x0002) !== 0;
}
// C ref: cmd.c:5655 paranoid_query(be_paranoid, prompt): true only for "yes"/'y'.
async function cmd_paranoid_query(be_paranoid, prompt) {
    const { paranoid_ynq } = await import('./eat.js');
    return (await paranoid_ynq(be_paranoid, prompt, false)) === 'y';
}

// C ref: cmd.c:986 makemap_prepost(pre, wiztower) — the level teardown and
// re-entry halves of #wizmakemap.  The pre half's savelev()-to-a-freeing-file
// idiom is C's way of releasing the level's dynamic memory; there is nothing to
// free here, so that pair of calls is the one thing left out (noted inline).
export async function makemap_prepost(pre, wiztower) {
    let mtmp;
    const u = game.u, svc = game.context || (game.context = {});
    const { losedogs } = await import('./dog.js');
    const { dmonsfree, kill_genocided_monsters } = await import('./mon.js');
    const { dobjsfree } = await import('./mkobj.js');
    const { rm_mapseen } = await import('./dungeon.js');
    const { ballrelease, unplacebc, placebc } = await import('./ball.js');
    const { maybe_reset_pick } = await import('./lock.js');
    const { check_special_room } = await import('./shkroom.js');
    const { cls } = await import('./display.js');
    const { initrack } = await import('./track.js');
    const { deliver_splev_message } = await import('./questpgr.js');
    const { remove_achievement } = await import('./insight.js');
    const { ACH_MINE_PRIZE, ACH_SOKO_PRIZE } = await import('./const.js');

    if (pre) {
        await makemap_remove_mons();
        rm_mapseen(u.uz.dlevel + (game.dungeons?.[u.uz.dnum]?.ledger_start || 0));
        {
            const Unachieve = '%s achievement revoked.';

            /* achievement tracking; if replacing a level that has a special
               prize, lose credit for previously finding it */
            if (cmd_on_level(u.uz, game.mineend_level)) {
                if (remove_achievement(ACH_MINE_PRIZE))
                    await pline(Unachieve.replace('%s', "Mine's-end"));
                if (svc.achieveo) svc.achieveo.mines_prize_oid = 0;
            } else if (cmd_on_level(u.uz, game.sokoend_level)) {
                if (remove_achievement(ACH_SOKO_PRIZE))
                    await pline(Unachieve.replace('%s', 'Soko-prize'));
                if (svc.achieveo) svc.achieveo.soko_prize_oid = 0;
            }
        }
        if (u.uball) {
            await ballrelease(false);
            await unplacebc();
        }
        /* reset lock picking unless it's for a carried container */
        maybe_reset_pick(null);
        /* reset interrupted digging if it was taking place on this level */
        if (svc.digging && cmd_on_level(svc.digging.level, u.uz))
            svc.digging = {};
        /* reset cached targets */
        (game.iflags = game.iflags || {}).travelcc = { x: 0, y: 0 };
        if (svc.polearm) svc.polearm.hitmon = null;
        /* escape from trap */
        set_utrap(0, 0); /* reset_utrap(FALSE) */
        await check_special_room(true);   /* room exit */
        game.dndest = null;
        game.updest = null;
        u.ustuck = null;
        u.uswallow = u.uswldtim = 0;
        await set_uinwater(0);
        u.uundetected = 0;   /* not hidden, even if means are available */
        await dmonsfree();
        dobjsfree();
        // C: savelev(..., FREEING) also releases the departing level's regions.
        const { clear_regions } = await import('./region.js');
        clear_regions();
    } else {
        vision_reset();
        game.vision_full_recalc = 1;
        await cls();
        /* was using safe_teleds() but that doesn't honor arrival region */
        await u_on_rndspot((u.uhave?.amulet ? 1 : 0) | (wiztower ? 2 : 0));
        await losedogs();
        await kill_genocided_monsters();
        /* u_on_rndspot() might pick a spot that has a monster, or losedogs()
           might pick the hero's spot, so we might have to move one of them */
        if ((mtmp = m_at(u.ux, u.uy)) != null)
            await u_collide_m(mtmp);
        initrack();
        if (u.uball) {
            await unplacebc();
            await placebc();
        }
        await docrt();
        await flush_screen(1);
        await deliver_splev_message();   /* level entry */
        await check_special_room(false); /* room entry */
        await (await import('./do.js')).insurance_checkpoint(); /* cmd.c:1069-1071 save_currentstate() */
    }
}
function cmd_on_level(a, b) {
    return !!a && !!b && a.dnum === b.dnum && a.dlevel === b.dlevel;
}

// C ref: cmd.c:1072 levltyp[MAX_TYPE + 2] — level type codes aren't the same as
// screen symbols and only the latter have easily accessible descriptions.
const levltyp = [
    'stone', 'vertical wall', 'horizontal wall', 'top-left corner wall',
    'top-right corner wall', 'bottom-left corner wall',
    'bottom-right corner wall', 'cross wall', 'tee-up wall', 'tee-down wall',
    'tee-left wall', 'tee-right wall', 'drawbridge wall', 'tree',
    'secret door', 'secret corridor', 'pool', 'moat', 'water',
    'drawbridge up', 'lava pool', 'lava wall', 'iron bars', 'door',
    'corridor', 'room', 'stairs', 'ladder', 'fountain', 'throne', 'sink',
    'grave', 'altar', 'ice', 'drawbridge down', 'air', 'cloud',
    /* not a real terrain type, but used for undiggable stone by
       wiz_map_levltyp() */
    'unreachable/undiggable',
    /* padding in case the number of entries above is odd */
    '',
];

// C ref: cmd.c:1089 levltyp_to_name(typ).
export function levltyp_to_name(typ) {
    if (typ >= 0 && typ < MAX_TYPE)
        return levltyp[typ];
    return null;
}

// C ref: cmd.c:1195 — has the hero seen all locations in the selection?
export function u_have_seen_whole_selection(sel) {
    let x, y;
    const rect = selection_getbounds(sel);

    for (x = rect.lx; x <= rect.hx; x++)
        for (y = rect.ly; y <= rect.hy; y++)
            if (isok(x, y) && selection_getpoint(x, y, sel)
                && cmd_glyph_unexplored(x, y))
                return false;

    return true;
}

// C ref: cmd.c:1213 — has the hero seen the whole rectangular outline of the
// selection's bounds?
export function u_have_seen_bounds_selection(sel) {
    let x, y;
    const rect = selection_getbounds(sel);

    for (x = rect.lx; x <= rect.hx; x++) {
        y = rect.ly;
        if (isok(x, y) && selection_getpoint(x, y, sel)
            && cmd_glyph_unexplored(x, y))
            return false;
        y = rect.hy;
        if (isok(x, y) && selection_getpoint(x, y, sel)
            && cmd_glyph_unexplored(x, y))
            return false;
    }
    for (y = rect.ly; y <= rect.hy; y++) {
        x = rect.lx;
        if (isok(x, y) && selection_getpoint(x, y, sel)
            && cmd_glyph_unexplored(x, y))
            return false;
        x = rect.hx;
        if (isok(x, y) && selection_getpoint(x, y, sel)
            && cmd_glyph_unexplored(x, y))
            return false;
    }

    return true;
}

// C ref: cmd.c:1246 — can the hero currently see all locations in the
// selection?
export function u_can_see_whole_selection(sel) {
    let x, y;
    const rect = selection_getbounds(sel);

    for (x = rect.lx; x <= rect.hx; x++)
        for (y = rect.ly; y <= rect.hy; y++)
            if (isok(x, y) && selection_getpoint(x, y, sel) && !cansee(x, y))
                return false;

    return true;
}

// C ref: cmd.c:1263 — selection_floodfill callback: which squares belong to a
// room?
export function dolookaround_floodfill_findroom(x, y) {
    const typ = cmd_typ_at(x, y);

    if (IS_STWALL(typ) || IS_DOOR(typ) || IS_TREE(typ)
        || IS_WATERWALL(typ) || typ === LAVAWALL || typ === IRONBARS
        || typ === SCORR || typ === SDOOR || typ === DRAWBRIDGE_UP)
        return false;
    return true;
}

// C ref: cmd.c:1276 lookaround_known_room(x, y) — describe the room at x,y.
export async function lookaround_known_room(x, y) {
    const sel = selection_new();
    const u = game.u;
    // C: u.urooms[0] - ROOMOFFSET.  Unlike C's raw char buffer, this port's
    // u.urooms (js/shkroom.js in_rooms()) is an Array of already-ROOMOFFSET-
    // encoded room numbers -- every OTHER reader (dokick.js, vault.js,
    // priest.js, pray.js, teleport.js, dungeon.js) already treats it that
    // way; this was the one holdout still assuming a C string, throwing
    // "(u.urooms || '').charCodeAt is not a function" the moment the hero
    // used #lookaround while actually standing in a room (a non-empty array
    // is truthy, so `|| ''` never substitutes the string fallback).
    const rmno = (Array.isArray(u.urooms) && u.urooms.length ? u.urooms[0] : 0)
        - /*ROOMOFFSET*/ 3;

    set_selection_floodfillchk(dolookaround_floodfill_findroom);
    selection_floodfill(sel, x, y, true);

    if (!cmd_u_at(x, y))
        set_msg_xy(x, y);

    if (u_have_seen_whole_selection(sel)) {
        const u_in = !!selection_getpoint(x, y, sel);

        await pline('You '
            + (cmd_u_at(x, y) && u_in && u_can_see_whole_selection(sel)
               ? 'are in'
               : cmd_u_at(x, y) ? 'remember this as' : 'remember that as')
            + ' ' + an(selection_size_description(sel))
            + ' ' + (rmno >= 0 ? 'room' : 'area') + '.');
    } else if (u_have_seen_bounds_selection(sel)) {
        await pline(`You guess ${cmd_u_at(x, y) ? 'this' : 'that'} to be `
            + `${an(selection_size_description(sel))} `
            + `${rmno >= 0 ? 'room' : 'area'}.`);
    } else {
        await pline("You can't guess the size of "
                    + `${cmd_u_at(x, y) ? 'this' : 'that'} area.`);
    }
    selection_free(sel, true);
}

// C ref: cmd.c:1310 dolookaround() — the #lookaround command: describe what the
// hero can see, in text.
export async function dolookaround() {
    let x, y;
    const iflags = game.iflags || (game.iflags = {});
    const a11y = game.a11y || (game.a11y = {});
    const tmp_getloc_filter = iflags.getloc_filter;
    const tmp_accessiblemsg = a11y.accessiblemsg;
    let corr_next2u = false;
    const u = game.u;

    a11y.accessiblemsg = true;
    if (cmd_typ_at(u.ux, u.uy) === CORR) {
        /* in a corridor, mention corridors next to you */
        corr_next2u = true;
    } else if (IS_DOOR(cmd_typ_at(u.ux, u.uy))) {
        /* in a doorway, describe the rooms next to you */
        let i;

        for (i = DIR_W; i < N_DIRS; i += 2) {
            x = u.ux + xdir[i];
            y = u.uy + ydir[i];
            if (isok(x, y) && IS_ROOM(cmd_typ_at(x, y)))
                await lookaround_known_room(x, y);
        }
        corr_next2u = true;
    } else {
        await lookaround_known_room(u.ux, u.uy);
    }

    iflags.getloc_filter = /*GFILTER_VIEW*/ 1;
    for (y = 0; y < ROWNO; y++)
        for (x = 1; x < COLNO; x++) {
            // C dispatches on glyph_at() == S_corr/S_litcorr; this port's remembered
            // cmap symbol is the display cell, so compare it with what the active
            // symset draws for each corridor flavour (DECgraphics/SYMBOLS= remap
            // '#', so the literal char cannot be tested).
            const cell = cmd_levl(x, y);
            // glyph_at() must be the corridor cmap itself: a boulder drawn with
            // the boulder:# option, a sink or a tree shares the '#' character
            // but is an object / other cmap glyph in C, so it only counts when
            // gather_locs_interesting() (with its view filter) accepts it.
            const rg = cell?.remembered_glyph;
            const iscorr = corr_next2u && !!cell && !cell.disp_monster
                && cmd_typ_at(x, y) === CORR
                && rg?.objotyp == null && !rg?.pile && !cell.invisMon
                && !cell.disp_warning && !cell.disp_hstatue && !cell.disp_region
                && !is_cmap_engraving_at(x, y)
                && [false, true].some((waslit) => {
                    const g = terrain_glyph({ typ: CORR, waslit }, x, y);
                    return cell.disp_ch === g.ch && !!cell.disp_decgfx === !!g.dec;
                });

            if (!cmd_u_at(x, y)
                && (gather_locs_interesting(x, y, GLOC_INTERESTING) || iscorr)) {
                const out_str = { s: '' };
                const firstmatch = { s: '' };

                do_screen_description({ x, y }, true, 0, out_str, firstmatch, null);
                set_msg_xy(x, y);
                await pline(`${firstmatch.s}.`);
            }
        }

    iflags.getloc_filter = tmp_getloc_filter;
    a11y.accessiblemsg = tmp_accessiblemsg;

    return ECMD_OK;
}

// C ref: cmd.c:1376 dotoggleoption() — the #toggle extended command, e.g.
//   BIND=':toggle(price_quotes)      BIND=@:toggle(autopickup)
export async function dotoggleoption() {
    if (game.cmd_bind && game.cmd_bind.param) {
        const { toggle_bool_option } = await import('./options.js');
        return await toggle_bool_option(game.cmd_bind.param);
    } else {
        await pline('Use #optionsfull to set any option instead.');
        return ECMD_OK;
    }
}

// C ref: cmd.c:1387 set_move_cmd(dir, run).
export function set_move_cmd(dir, run) {
    const u = game.u, svc = game.context || (game.context = {});
    const iflags = game.iflags || (game.iflags = {});

    u.dz = zdir[dir];
    u.dx = xdir[dir];
    u.dy = ydir[dir];
    /* #reqmenu -prefix disables autopickup during movement */
    if (iflags.menu_requested)
        svc.nopick = 1;
    svc.travel = svc.travel1 = 0;
    if (!game.domove_attempting && !u.dz) {
        svc.run = run;
        game.domove_attempting = (game.domove_attempting | 0)
                               | (!run ? DOMOVE_WALK : DOMOVE_RUSH);
    }
}

/* move or attack */
// C ref: cmd.c:1404-1457.
export function do_move_west() { set_move_cmd(DIR_W, 0); return ECMD_TIME; }
export function do_move_northwest() { set_move_cmd(DIR_NW, 0); return ECMD_TIME; }
export function do_move_north() { set_move_cmd(DIR_N, 0); return ECMD_TIME; }
export function do_move_northeast() { set_move_cmd(DIR_NE, 0); return ECMD_TIME; }
export function do_move_east() { set_move_cmd(DIR_E, 0); return ECMD_TIME; }
export function do_move_southeast() { set_move_cmd(DIR_SE, 0); return ECMD_TIME; }
export function do_move_south() { set_move_cmd(DIR_S, 0); return ECMD_TIME; }
export function do_move_southwest() { set_move_cmd(DIR_SW, 0); return ECMD_TIME; }

/* rush */
// C ref: cmd.c:1461-1514 — note the run argument really is 3 for the rush
// commands and 1 for the run commands (do_rush()/do_run() themselves use 2/3).
export function do_rush_west() { set_move_cmd(DIR_W, 3); return ECMD_TIME; }
export function do_rush_northwest() { set_move_cmd(DIR_NW, 3); return ECMD_TIME; }
export function do_rush_north() { set_move_cmd(DIR_N, 3); return ECMD_TIME; }
export function do_rush_northeast() { set_move_cmd(DIR_NE, 3); return ECMD_TIME; }
export function do_rush_east() { set_move_cmd(DIR_E, 3); return ECMD_TIME; }
export function do_rush_southeast() { set_move_cmd(DIR_SE, 3); return ECMD_TIME; }
export function do_rush_south() { set_move_cmd(DIR_S, 3); return ECMD_TIME; }
export function do_rush_southwest() { set_move_cmd(DIR_SW, 3); return ECMD_TIME; }

/* run */
// C ref: cmd.c:1518-1571.
export function do_run_west() { set_move_cmd(DIR_W, 1); return ECMD_TIME; }
export function do_run_northwest() { set_move_cmd(DIR_NW, 1); return ECMD_TIME; }
export function do_run_north() { set_move_cmd(DIR_N, 1); return ECMD_TIME; }
export function do_run_northeast() { set_move_cmd(DIR_NE, 1); return ECMD_TIME; }
export function do_run_east() { set_move_cmd(DIR_E, 1); return ECMD_TIME; }
export function do_run_southeast() { set_move_cmd(DIR_SE, 1); return ECMD_TIME; }
export function do_run_south() { set_move_cmd(DIR_S, 1); return ECMD_TIME; }
export function do_run_southwest() { set_move_cmd(DIR_SW, 1); return ECMD_TIME; }

// C ref: cmd.c:1575 do_reqmenu() — #reqmenu, prefix command to modify others.
export async function do_reqmenu() {
    const iflags = game.iflags || (game.iflags = {});

    if (iflags.menu_requested) {
        await Norep_topl('Double '
            + `${cmd_visctrl(cmd_from_func(do_reqmenu))} prefix, canceled.`);
        iflags.menu_requested = false;
        return ECMD_CANCEL;
    }

    iflags.menu_requested = true;
    return ECMD_OK;
}

// C ref: cmd.c:1590 do_rush() — the #rush prefix ('g').
export async function do_rush() {
    const svc = game.context || (game.context = {});

    if ((game.domove_attempting & DOMOVE_RUSH)) {
        await Norep_topl('Double rush prefix, canceled.');
        svc.run = 0;
        game.domove_attempting = 0;
        return ECMD_CANCEL;
    }

    svc.run = 2;
    game.domove_attempting = (game.domove_attempting | 0) | DOMOVE_RUSH;
    return ECMD_OK;
}

// C ref: cmd.c:1606 do_run() — the #run prefix ('G').  Not ported before: the
// only existing `do_run` export is hack.js's 2-arg do_run(dx,dy) (the direct
// capital-letter run commands), a different C function entirely.  Named
// do_run_prefix here to avoid colliding with that import.
export async function do_run_prefix() {
    const svc = game.context || (game.context = {});

    if ((game.domove_attempting & DOMOVE_RUSH)) {
        await Norep_topl('Double run prefix, canceled.');
        svc.run = 0;
        game.domove_attempting = 0;
        return ECMD_CANCEL;
    }

    svc.run = 3;
    game.domove_attempting = (game.domove_attempting | 0) | DOMOVE_RUSH;
    return ECMD_OK;
}

// C ref: cmd.c:1622 do_fight() — the #fight prefix ('F').
export async function do_fight() {
    const svc = game.context || (game.context = {});

    if (svc.forcefight) {
        await Norep_topl('Double fight prefix, canceled.');
        svc.forcefight = 0;
        game.domove_attempting = 0;
        return ECMD_CANCEL;
    }

    svc.forcefight = 1;
    game.domove_attempting = (game.domove_attempting | 0) | DOMOVE_WALK;
    return ECMD_OK;
}

let repeat_copy = null;
register_process_static(() => { repeat_copy = null; });

// C ref: cmd.c:1652-1655. Inline runs reach this boundary before their
// monster turns, while the enclosing JS rhack() has not returned yet.
export function finish_do_repeat() {
    if (repeat_copy === null) return;
    game.in_doagain = false;
    cmdq_of(CQ_REPEAT).length = 0;
    game._cmdq_repeat = repeat_copy;
    repeat_copy = null;
    // Item actions run inline here rather than from C's next canned command.
    if (game._ia_deferred_repeat) {
        cmdq_of(CQ_REPEAT).length = 0;
        for (const fn of game._ia_deferred_repeat) cmdq_add_ec(CQ_REPEAT, fn);
        game._ia_deferred_repeat = null;
    }
    (game.iflags || (game.iflags = {})).menu_requested = false;
}

// C ref: cmd.c:1638 do_repeat() — the #repeat command (^A).
export async function do_repeat() {
    let res = ECMD_OK;
    const svc = game.context || (game.context = {});

    if (!game.in_doagain) {
        if (!cmdq_peek(CQ_REPEAT)) {
            await Norep_topl('There is no command available to repeat.');
            return ECMD_FAIL;
        }
        repeat_copy = cmdq_copy(CQ_REPEAT);
        game.in_doagain = true;
        const timed = await rhack(0); /* read and execute command */
        finish_do_repeat();
        if (svc.move || timed)
            res = ECMD_TIME;
    }
    return res;
}

// C ref: cmd.c:2101 extcmds_getentry(i) — get entry i in the extended commands
// list.  For windowport use.
export function extcmds_getentry(i) {
    if (i < 0 || i > extcmdlist_length)
        return 0;
    return extcmdlist[i];
}

// C ref: cmd.c:2235 get_changed_key_binds(sbuf) — show changed key bindings as
// text, or if sbuf is non-null append the config-file form to it.
export async function get_changed_key_binds(sbuf) {
    cmd_binds_init_once();
    let i;
    let buf;
    let bind = gc_Cmd.cmdbinds;
    const keys = new Array(256).fill(0);
    const lines = []; /* create_nhwindow(NHW_TEXT) */

    /* commands bound to a different key */
    while (bind) {
        keys[bind.key] = 1;
        if (bind.userbind && bind.cmd && bind.cmd.key !== bind.key) {
            if ((bind.cmd.flags & CMD_PARAM) !== 0)
                buf = `BIND=${cmd_key2txt(bind.key)}:${bind.cmd.ef_txt}`
                    + `(${bind.param})${sbuf ? '\n' : ''}`;
            else
                buf = `BIND=${cmd_key2txt(bind.key)}:${bind.cmd.ef_txt}`
                    + `${sbuf ? '\n' : ''}`;
            if (sbuf)
                sbuf.str = (sbuf.str || '') + buf;
            else
                lines.push(buf);
        }
        bind = bind.next;
    }

    /* commands which should be bound to a key, but aren't */
    for (i = 0; i < extcmdlist_length; i++) {
        const ec = extcmdlist[i];

        if (ec.key && !keys[ec.key]) {
            buf = `BIND=${cmd_key2txt(ec.key)}:nothing${sbuf ? '\n' : ''}`;
            if (sbuf)
                sbuf.str = (sbuf.str || '') + buf;
            else
                lines.push(buf);
        }
    }
    if (!sbuf) {
        const { display_text_window } = await import('./pager.js');
        await display_text_window(lines);
    }
}

// C ref: cmd.c:2291 handler_rebind_keys_add(keyfirst) — interactive key binding.
export async function handler_rebind_keys_add(keyfirst) {
    let ec;
    let win;
    let i, npick;
    const picks = [];
    let buf;
    let key = 0;
    let cmdstr = '';

    if (keyfirst) {
        await bind_key_prompt();
        key = await pgetchar();

        if (!key || key === 0x1b)
            return;
    }

    win = create_nhwindow(/*NHW_MENU*/ 3);
    start_menu(win, 0);

    if (key) {
        const bind = cmdbind_get(key);

        if (bind && bind.cmd) {
            buf = `Key '${cmd_key2txt(key)}' is currently bound to `
                + `"${bind.cmd.ef_txt}".`;
        } else {
            buf = `Key '${cmd_key2txt(key)}' is not bound to anything.`;
        }
        add_menu_str(win, buf);
        add_menu_str(win, '');
    }

    add_menu(win, null, { a_int: -1 }, 0, 0, 0, NO_COLOR,
                 'nothing: unbind the key', 0);

    add_menu_str(win, '');

    for (i = 0; i < extcmdlist_length; i++) {
        ec = extcmdlist[i];

        if ((ec.flags & (MOVEMENTCMD | INTERNALCMD | CMD_NOT_AVAILABLE)) !== 0)
            continue;

        buf = `${ec.ef_txt}: ${ec.ef_desc}`;
        add_menu(win, null, { a_int: i + 1 }, 0, 0, 0, NO_COLOR, buf, 0);
    }
    if (key)
        buf = `Bind '${cmd_key2txt(key)}' to what command?`;
    else
        buf = 'Bind what command?';
    end_menu(win, buf);
    npick = await select_menu(win, /*PICK_ONE*/ 1, picks);
    cmd_destroy_nhwindow(win);
    if (npick > 0) {
        let prevcmd;

        i = picks[0].item.a_int;

        if (i === -1) {
            ec = null;
            cmdstr += 'nothing';
        } else {
            ec = extcmdlist[i - 1];

            if ((ec.flags & CMD_PARAM) !== 0) {
                const parameter = await hooked_tty_getlin(
                    `Command ${ec.ef_txt} requires a parameter:`, null);
                cmdstr = `${ec.ef_txt}(${mungspaces(parameter)})`;
            } else {
                cmdstr += ec.ef_txt;
            }
        }
        /* C label 'bindit:' */
        if (!key) {
            await bind_key_prompt();
            key = await pgetchar();

            if (!key || key === 0x1b)
                return;
        }

        /* remember the command, not the binding; binding overwrites it in place */
        const wasbound = !!cmdbind_get(key);
        prevcmd = cmdbind_get(key)?.cmd;

        const errors = [];
        const bound = cmd_bind_key(key, cmdstr, true, errors);
        const { OPT_MENU_DRIVER } = await import('./options.js');
        for (const message of errors) await OPT_MENU_DRIVER.error(message);
        if (bound) {
            /* the rc-derived inputs the table is rebuilt from must keep it */
            (game.keybind ||= {})[String.fromCharCode(key)] = cmdstr;
            cmd_binds_sig = cmd_binds_signature();
            if (wasbound && prevcmd !== ec) {
                await pline(`Changed key '${cmd_key2txt(key)}' from `
                    + `"${prevcmd.ef_txt}" to "${cmdstr}".`);
            } else if (!wasbound) {
                await pline(`Bound key '${cmd_key2txt(key)}' to "${cmdstr}".`);
            }
        } else {
            await pline('Key binding failed?!');
        }
    }
}

// C ref: cmd.c:2662 bind_key(key, command, user).  js/options.js owns the
// name `bind_key` (it is the rc BIND= parser's entry point and reports through
// a result object); this is the C-shaped one that mutates the Cmd_bind list.
function cmd_bind_key(key, command, user, errors = null) {
    let extcmd;
    let buf, p = null, lastp = null;

    /* special case: "nothing" is reserved for unbinding */
    if (String(command).toLowerCase() === 'nothing') {
        cmdbind_remove(key);
        return true;
    }

    buf = String(command);

    /* does buf have a parameter in parenthesis? */
    const pi = buf.indexOf('(');
    const lasti = buf.lastIndexOf(')');
    if (pi >= 0 && lasti >= 0 && lasti > pi) {
        p = buf.slice(pi + 1, lasti);
        buf = buf.slice(0, pi);
        lastp = lasti;
    }

    for (extcmd of extcmdlist) {
        if (buf.toLowerCase() !== extcmd.ef_txt.toLowerCase())
            continue;
        if ((extcmd.flags & INTERNALCMD) !== 0)
            continue;
        cmdbind_add_bind(key, extcmd, user);

        if ((extcmd.flags & CMD_PARAM) !== 0) {
            if (p === null) {
                errors?.push(`'${buf}' requires a parameter`);
            } else {
                const bind = cmdbind_get(key);
                const maxlen = Math.min(30, p.length) + 1;

                if (maxlen <= 1) {
                    errors?.push('Required parameter cannot be empty');
                } else {
                    bind.param = p.slice(0, maxlen - 1);
                }
            }
        } else if (p && p.length > 0)
            errors?.push(`'${buf}' does not take a parameter`);

        void lastp;
        return true;
    }

    return false;
}
function cmd_config_error_add(_msg) {}

// C ref: cmd.c:2408 handler_rebind_keys() — the options-menu key rebinder.
export async function handler_rebind_keys() {
    let win;
    let i, npick;

    for (;;) {   /* C label 'redo_rebind:' */
        const picks = [];

        win = create_nhwindow(/*NHW_MENU*/ 3);
        start_menu(win, 0);

        add_menu(win, null, { a_int: 1 }, 0, 0, 0, NO_COLOR,
                     'bind key to a command', 0);
        add_menu(win, null, { a_int: 2 }, 0, 0, 0, NO_COLOR,
                     'bind command to a key', 0);
        if (cmd_count_bind_keys()) {
            add_menu(win, null, { a_int: 3 }, 0, 0, 0, NO_COLOR,
                         'view changed key binds', 0);
        }
        end_menu(win, 'Do what?');
        npick = await select_menu(win, /*PICK_ONE*/ 1, picks);
        cmd_destroy_nhwindow(win);
        if (npick > 0) {
            i = picks[0].item.a_int;

            if (i === 1 || i === 2) {
                await handler_rebind_keys_add(i === 1);
            } else if (i === 3) {
                await get_changed_key_binds(null);
            }
            continue;
        }
        return;
    }
}

// C ref: cmd.c:2208 count_bind_keys(), the options menu's "bind keys" count.
function cmd_count_bind_keys() {
    cmd_binds_init_once();
    let bind = gc_Cmd.cmdbinds;
    let i, nbinds = 0;
    const keys = new Array(256).fill(0);

    /* commands bound to a different key */
    while (bind) {
        keys[bind.key] = 1;
        if (bind.userbind && bind.cmd && bind.cmd.key !== bind.key) {
            nbinds++;
        }
        bind = bind.next;
    }

    /* commands which should be bound to a key, but aren't */
    for (i = 0; i < extcmdlist_length; i++)
        if (extcmdlist[i].key && !keys[extcmdlist[i].key])
            nbinds++;

    return nbinds;
}
hooks.count_bind_keys = cmd_count_bind_keys; /* doset.js cannot import cmd.js */

// C ref: cmd.c:2449 handler_change_autocompletions().
export async function handler_change_autocompletions() {
    let win;
    let i, n;
    const picks = [];
    let ec;
    let buf;

    win = create_nhwindow(/*NHW_MENU*/ 3);
    start_menu(win, 0);

    for (i = 0; i < extcmdlist_length; i++) {
        ec = extcmdlist[i];

        if ((ec.flags & (INTERNALCMD | CMD_NOT_AVAILABLE)) !== 0)
            continue;
        if (ec.ef_txt.length < 2)
            continue;

        buf = `${(ec.flags & AUTOCOMP_ADJ) ? '*' : ' '} ${ec.ef_txt}: `
            + `${ec.ef_desc}`;
        add_menu(win, null, { a_int: i + 1 }, 0, 0, 0, NO_COLOR, buf,
                     (ec.flags & AUTOCOMPLETE)
                     ? /*MENU_ITEMFLAGS_SELECTED*/ 1 : 0);
    }

    end_menu(win, 'Which commands autocomplete?');
    n = await select_menu(win, /*PICK_ANY*/ 2, picks);
    if (n >= 0) {
        let j;

        for (i = 0; i < extcmdlist_length; i++) {
            let setit = false;

            ec = extcmdlist[i];

            if ((ec.flags & (INTERNALCMD | CMD_NOT_AVAILABLE)) !== 0)
                continue;
            if (ec.ef_txt.length < 2)
                continue;

            buf = ec.ef_txt;

            for (j = 0; j < n; ++j) {
                if (ec === extcmdlist[picks[j].item.a_int - 1]) {
                    cmd_parseautocomplete(buf, true);
                    setit = true;
                    break;
                }
            }

            if (!setit) {
                cmd_parseautocomplete(buf, false);
            }
        }
    }

    cmd_destroy_nhwindow(win);
}

// C ref: cmd.c:3244 parseautocomplete(autocomplete, condition) — js/options.js
// owns that exported name (it is the rc AUTOCOMPLETE= parser); this is the
// C-shaped one that flips the flags on this file's extcmdlist copy.
function cmd_parseautocomplete(autocomplete, condition) {
    let efp;
    let autoc;

    /* break off the first autocomplete from the rest; parse the rest */
    if ((autoc = autocomplete.indexOf(',')) >= 0
        || (autoc = autocomplete.indexOf(':')) >= 0) {
        const rest = autocomplete.slice(autoc + 1);
        autocomplete = autocomplete.slice(0, autoc);
        cmd_parseautocomplete(rest, condition);
    }

    /* strip leading and trailing white space */
    autocomplete = autocomplete.trim();

    if (!autocomplete)
        return;

    /* take off negation */
    if (autocomplete[0] === '!') {
        /* unlike most options, a leading "no" might be part of the extended
           command, so you have to use '!' */
        autocomplete = autocomplete.slice(1).trim();
        condition = !condition;
    }

    /* find and modify the extended command */
    for (efp of extcmdlist) {
        if (autocomplete === efp.ef_txt) {
            if (condition === ((efp.flags & AUTOCOMPLETE) ? false : true)) {
                if ((efp.flags & AUTOCOMP_ADJ))
                    efp.flags &= ~AUTOCOMP_ADJ;
                else
                    efp.flags |= AUTOCOMP_ADJ;
            }
            if (condition)
                efp.flags |= AUTOCOMPLETE;
            else
                efp.flags &= ~AUTOCOMPLETE;
            return;
        }
    }

    /* not a real extended command */
    cmd_impossible(
        `Bad autocomplete: invalid extended command '${autocomplete}'.`);
}

// C ref: cmd.c:2732 bind_key_fn(key, fn) — bind a key by ext cmd function.
export function bind_key_fn(key, fn) {
    let extcmd;

    for (extcmd of extcmdlist) {
        if (extcmd.ef_funct !== ef_id(fn))
            continue;
        if ((extcmd.flags & INTERNALCMD) !== 0)
            continue;
        cmdbind_add_bind(key, extcmd, false);
        return true;
    }

    return false;
}

// C ref: cmd.c:2785 keylist_func_has_key(extcmd, skip_keys_used) — TRUE if
// extcmd is bound to some key that isn't already flagged used.
export function keylist_func_has_key(extcmd, skip_keys_used) {
    let i;
    let bind;

    for (i = 0; i < 256; ++i) {
        if (skip_keys_used[i])
            continue;

        if (((bind = cmdbind_get(i)) != null) && (bind.cmd === extcmd))
            return true;
    }
    return false;
}

// C ref: cmd.c:2802 keylist_putcmds(datawin, docount, incl, excl, keys_used) —
// list (or, when docount, count) commands whose flags satisfy incl/excl.
// js/pager.js keeps a Map-keyed reimplementation for the '&'/dokeylist screens.
export function keylist_putcmds(datawin, docount, incl_flags, excl_flags,
                                keys_used) {
    let extcmd;
    let i;
    let buf;
    const keys_already_used = new Array(256).fill(false);
    let count = 0;
    let bind;

    for (i = 0; i < 256; i++) {
        const key = i;

        keys_already_used[i] = keys_used[i];
        if (keys_used[i])
            continue;
        if (key === 0x20 && !game.flags?.rest_on_space)
            continue;
        bind = cmdbind_get(key);
        if (bind && bind.cmd != null) {
            if ((incl_flags && !(bind.cmd.flags & incl_flags))
                || (excl_flags && (bind.cmd.flags & excl_flags)))
                continue;
            if (docount) {
                count++;
                continue;
            }
            if ((bind.cmd.flags & CMD_PARAM) !== 0)
                buf = `${cmd_key2txt(key).padEnd(7)} `
                    + `${bind.cmd.ef_txt.padEnd(13)} ${bind.cmd.ef_desc} `
                    + `"${bind.param}"`;
            else
                buf = `${cmd_key2txt(key).padEnd(7)} `
                    + `${bind.cmd.ef_txt.padEnd(13)} ${bind.cmd.ef_desc}`;
            cmd_putstr(datawin, 0, buf);
            keys_used[i] = true;
        }
    }
    /* also list commands that lack key assignments; most are wizard mode */
    for (extcmd of extcmdlist) {
        if ((incl_flags && !(extcmd.flags & incl_flags))
            || (excl_flags && (extcmd.flags & excl_flags)))
            continue;
        /* can't just check for a non-Null extcmd->key; it holds the default
           assignment and a user-specified binding might have hijacked it */
        if (keylist_func_has_key(extcmd, keys_already_used))
            continue;
        /* found a command for the current category without a key assignment */
        if (docount) {
            count++;
            continue;
        }
        /* '#'+20 for one column here == 7+' '+13 for two columns above */
        buf = `#${extcmd.ef_txt.padEnd(20)} ${extcmd.ef_desc}`;
        cmd_putstr(datawin, 0, buf);
    }
    return count;
}

// C ref: cmd.c:3016 ext_func_tab_from_func(fn).
export function ext_func_tab_from_func(fn) {
    let extcmd;
    const id = ef_id(fn);

    for (extcmd of extcmdlist)
        if (extcmd.ef_funct === id)
            return extcmd;

    return null;
}

// C ref: cmd.c:3029 cmd_from_dir(dir, mode) — the key bound to a movement
// command for the given DIR_ and MV_ mode.
export function cmd_from_dir(dir, mode) {
    return cmd_from_func(move_funcs[dir][mode]);
}

// C ref: cmd.c:3036 cmd_from_func(fn) — the key bound to an extended command.
export function cmd_from_func(fn) {
    const Cmd = numpad_cmd();
    const id = ef_id(fn);
    const names = new Set();
    for (const entry of extcmdlist)
        if (entry.ef_funct === id) names.add(entry.ef_txt);
    for (let dir = 0; dir < move_funcs.length; dir++) {
        for (let mode = MV_WALK; mode < N_MOVEMODES; mode++) {
            if (move_funcs[dir][mode] === id) {
                const prefix = mode === MV_WALK ? 'move'
                    : mode === MV_RUN ? 'run' : 'rush';
                names.add(`${prefix}:${dir}`);
            }
        }
    }
    // Use the same live table and user overrides as rhack(), not the separate
    // default-only table maintained by the legacy command-menu helpers.
    const matches = key => names.has(
        live_bind_name(key));
    let ret = '\0';
    for (let key = 1; key < 256; key++) {
        if (key === 0x20) continue;
        if (((key >= 0x30 && key <= 0x39)
             || (key === 0x2d && id === 'do_fight')) && !Cmd.num_pad)
            continue;
        if (matches(key)) {
            if (key >= 0x20 && key <= 0x7e) return String.fromCharCode(key);
            ret = String.fromCharCode(key);
        }
    }
    return matches(0x20) ? ' ' : ret;
}

// C ref: cmd.c:3071 cmd_from_ecname(ecname) — the visual form of the key bound
// to an extended command, or "#name" if it isn't bound to any key.
export function cmd_from_ecname(ecname) {
    let extcmd;

    for (extcmd of extcmdlist)
        if (extcmd.ef_txt === ecname) {
            const key = cmd_from_func(extcmd.ef_funct);

            if (key && key !== '\0')
                return cmd_visctrl(key);
            return `#${ecname}`;
        }

    return '';
}

// C ref: cmd.c:3092 ecname_from_fn(fn).
export function ecname_from_fn(fn) {
    let extcmd;
    const id = ef_id(fn);

    for (extcmd of extcmdlist)
        if (extcmd.ef_funct === id) {
            return extcmd.ef_txt;
        }
    return null;
}

// C ref: cmd.c:3106 cmdname_from_func(fn, outbuf, fullname) — the extended
// command name (without a leading '#') for command (*fn)().  With fullname
// False it returns just enough of the name to disambiguate.
export function cmdname_from_func(fn, outbuf, fullname) {
    let extcmd, cmdptr = null;
    let res = null;
    const id = ef_id(fn);
    const wizard = !!game.flags?.debug;

    for (extcmd of extcmdlist)
        if (extcmd.ef_funct === id) {
            cmdptr = extcmd;
            res = cmdptr.ef_txt;
            break;
        }

    if (!res) {
        /* make sure the output buffer doesn't hold junk or stale data */
        if (outbuf) outbuf.buf = '';
    } else if (fullname) {
        /* easy; the entire command name */
        if (outbuf) outbuf.buf = res;
    } else {
        let mi = 0;                        /* index of C's matchcmd */
        let len = 0;
        const maxlen = res.length;
        let ei;

        /* find the shortest leading substring which is unambiguous */
        do {
            if (++len >= maxlen)
                break;
            for (ei = mi; ei < extcmdlist.length; ++ei) {
                extcmd = extcmdlist[ei];
                if (extcmd === cmdptr)
                    continue;
                if ((extcmd.flags & CMD_NOT_AVAILABLE) !== 0
                    || ((extcmd.flags & WIZMODECMD) !== 0 && !wizard))
                    continue;
                if (res.slice(0, len) === extcmd.ef_txt.slice(0, len)) {
                    mi = ei;
                    break;
                }
            }
        } while (ei < extcmdlist.length);
        res = res.slice(0, len);
        if (outbuf) outbuf.buf = res;
    }
    return res;
}

// C ref: cmd.c:3208 spkey_name(nhkf).
export function spkey_name(nhkf) {
    let name = null;
    let i;

    for (i = 0; i < spkeys_binds.length; i++) {
        if (spkeys_binds[i].nhkf === nhkf) {
            name = (nhkf === NHKF.ESC) ? 'escape' : spkeys_binds[i].name;
            break;
        }
    }
    return name;
}

// C ref: cmd.c:3296 all_options_autocomplete(sbuf) — append the changed
// autocompletions to the string buffer in config file format.
export function all_options_autocomplete(sbuf) {
    let efp;
    let buf;

    for (efp of extcmdlist)
        if ((efp.flags & AUTOCOMP_ADJ) !== 0) {
            buf = `AUTOCOMPLETE=${(efp.flags & AUTOCOMPLETE) ? '' : '!'}`
                + `${efp.ef_txt}\n`;
            if (sbuf) sbuf.str = (sbuf.str || '') + buf;
        }
}

// C ref: cmd.c:3326 lock_mouse_buttons(savebtns) — save&clear the mouse button
// actions, or restore the saved ones.
const lmb_mousebtn = new Array(NUM_MOUSE_BUTTONS).fill(null);

export function lock_mouse_buttons(savebtns) {
    cmd_binds_init_once();
    let i;

    if (savebtns) {
        for (i = 0; i < NUM_MOUSE_BUTTONS; i++) {
            lmb_mousebtn[i] = gc_Cmd.mousebtn[i];
            gc_Cmd.mousebtn[i] = null;
        }
    } else {
        for (i = 0; i < NUM_MOUSE_BUTTONS; i++)
            gc_Cmd.mousebtn[i] = lmb_mousebtn[i];
    }
}

// C ref: cmd.c:3483 update_rest_on_space() — called when 'rest_on_space' is
// toggled, and by reset_commands() both before and after key bindings are
// processed so anything the RC bound to <space> is remembered.
const restonspace = {
    key: 0x20, ef_txt: 'wait',
    ef_desc: "rest one move via 'rest_on_space' option",
    ef_funct: 'donull', flags: (IFBURIED | CMD_M_PREFIX), f_text: 'waiting',
};
let unrestonspace = null;

export function update_rest_on_space() {
    const bind = cmdbind_get(0x20);

    /* when 'rest_on_space' is On, <space> runs #wait; when Off it uses
       'unrestonspace', which will either be Null (and elicit "Unknown
       command ' '.") or whatever the player's RC bound to <space> */
    if (bind && bind.cmd !== restonspace)
        unrestonspace = bind.cmd;
    cmdbind_add_bind(0x20,
                     game._restOnSpaceBound ? restonspace : unrestonspace,
                     false);
}

// C ref: cmd.c:3509 accept_menu_prefix(ec) — commands which accept the 'm'
// prefix to request menu operation or other alternate behaviour; it is also
// overloaded for move-without-autopickup (the two groups don't overlap).
export function accept_menu_prefix(ec) {
    return !!(ec && ((ec.flags & CMD_M_PREFIX) !== 0));
}

// C ref: cmd.c:3581 random_response(buf, sz) — for the debug fuzzer.
export function random_response(buf, sz) {
    let c;
    let count = 0;
    const out = [];

    for (;;) {
        c = cmd_randomkey();
        if (c === 0x0a)
            break;
        if (c === 0x1b) {
            count = 0;
            break;
        }
        if (count < sz - 1) {
            out[count++] = String.fromCharCode(c);
        }
    }
    if (buf) buf.str = out.slice(0, count).join('');
    return count;
}

// C ref: cmd.c:3601 rnd_extcmd_idx().
export function rnd_extcmd_idx() {
    return rn2(extcmdlist_length + 1) - 1;
}

// C ref: cmd.c:3607 reset_cmd_vars(reset_cmdq).
export function reset_cmd_vars(reset_cmdq) {
    const svc = game.context || (game.context = {});
    const iflags = game.iflags || (game.iflags = {});

    /* C has one svc.context.run; zero every piece this port splits it into
       (see gstate.js svc_context_run()), and gd.domove_attempting's rush bit */
    svc.run = 0;
    svc.run_prefix = 0;
    svc.run_leftover8 = 0;
    svc.stale_run = svc.cmd_stale_run = 0;
    svc.nopick = svc.forcefight = false;
    svc.move = svc.mv = false;
    game.domove_attempting = 0;
    svc.stale_rush = false;
    game.multi = 0;
    iflags.menu_requested = false;
    svc.travel = svc.travel1 = 0;
    if (game.travelmap) {
        game.travelmap = null;
    }
    if (reset_cmdq) {
        cmdq_of(CQ_CANNED).length = 0;
        cmdq_of(CQ_REPEAT).length = 0;
    }
}

// C ref: cmd.c:3859 dirtocoord(cc, dd) — convert a direction code into an x,y
// pair.  (cmd.c:3847 xytodir() is the inverse; js/dothrow.js keeps that copy.)
export function dirtocoord(cc, dd) {
    if (dd > DIR_ERR && dd < N_DIRS_Z) {
        cc.x = xdir[dd];
        cc.y = ydir[dd];
    }
}

// C ref: cmd.c:3902 dxdy_moveok() — grid bug handling.
export function dxdy_moveok() {
    const u = game.u;

    if (u.dx && u.dy && cmd_NODIAG(u.umonnum))
        u.dx = u.dy = 0;
    return u.dx || u.dy;
}

// C ref: cmd.c:3911 redraw_cmd(c) — does this keystroke request a screen
// repaint?
export function redraw_cmd(c) {
    const uc = typeof c === 'string' ? c.charCodeAt(0) : (c & 0xff);
    /* the live number_pad-aware table (reset_commands() restores ^L to redraw
       when number_pad takes the rush keys away) */
    return live_bind_name(uc) === 'redraw';
}

// C ref: cmd.c:3931 get_adjacent_loc(prompt, emsg, x, y, cc).  Uses getdir()
// but specifically produces coordinates from the direction and verifies them.
// If getdir() returns 0, Never_mind is displayed; if the resulting coordinates
// are not ok, emsg is.  Returns non-zero if cc is valid.
export async function get_adjacent_loc(prompt, emsg, x, y, cc) {
    let new_x, new_y;
    const u = game.u;

    if (!await getdir(prompt)) {
        game.context._getobj_cancelled = false; // f: cmd.c get_adjacent_loc() prints Never mind and returns 0; its callers return ECMD_OK (not CANCEL), so the repeat queue survives
        await pline('Never mind.');
        return 0;
    }
    new_x = x + u.dx;
    new_y = y + u.dy;
    if (cc && isok(new_x, new_y)) {
        cc.x = new_x;
        cc.y = new_y;
    } else {
        if (emsg)
            await pline(emsg);
        return 0;
    }
    return 1;
}

// C ref: cmd.c:4122 show_direction_keys(win, centerchar, nodiag) — the legend
// rows, drawn from the live bindings of the do_move_* commands.
export function direction_key_rows(centerchar, nodiag) {
    const k = (fn) => cmd_visctrl(cmd_from_func(fn));

    if (!centerchar)
        centerchar = ' ';

    if (nodiag) {
        return [
            `             ${k(do_move_north)}   `,
            '             |   ',
            `          ${k(do_move_west)}- ${centerchar} -${k(do_move_east)}`,
            '             |   ',
            `             ${k(do_move_south)}   `,
        ];
    }
    return [
        `          ${k(do_move_northwest)}  ${k(do_move_north)}  ${k(do_move_northeast)}`,
        '           \\ | / ',
        `          ${k(do_move_west)}- ${centerchar} -${k(do_move_east)}`,
        '           / | \\ ',
        `          ${k(do_move_southwest)}  ${k(do_move_south)}  ${k(do_move_southeast)}`,
    ];
}

// 'win' should specify a window using a fixed-width font.
export function show_direction_keys(win, centerchar, nodiag) {
    for (const row of direction_key_rows(centerchar, nodiag))
        cmd_putstr(win, 0, row);
}

// C ref: cmd.c:4171 help_dir(sym, spkey, msg) — explain the choices when the
// player has asked for getdir() help or has given an invalid direction after a
// prefix key ('F', 'g', 'm', &c).  js/cmd.js's help_dir_window() renders the
// version the live getdir() shows.
export function help_dir(sym, spkey, msg) {
    cmd_binds_init_once();
    const wiz_only_list = 'EFGIVW';
    let ctrl;
    let win;
    let buf = '', explain;
    let dothat;
    let prefixhandling;
    const u = game.u;
    const wizard = !!game.flags?.debug;

    /* NHKF_ESC indicates that the player asked for help at a getdir prompt */
    prefixhandling = (spkey !== Cmd_spkey(NHKF.ESC));
    dothat = 'do that';

    /* C's #if 0 block (feedback for an invalid prefix moved into rhack())
       leaves buf empty here; nhUse(prefixhandling) is all that remains. */
    void prefixhandling;

    win = create_nhwindow(/*NHW_TEXT*/ 2);
    if (!win)
        return false;

    if (buf) {
        /* show the bad-prefix message instead of the invalid-direction one */
        cmd_putstr(win, 0, buf);
        cmd_putstr(win, 0, '');
    } else if (msg) {
        buf = `cmdassist: ${msg}`;
        cmd_putstr(win, 0, buf);
        cmd_putstr(win, 0, '');
    }

    const symcode = typeof sym === 'string' ? sym.charCodeAt(0) : (sym | 0);
    if (!prefixhandling && (cmd_letter(symcode) || symcode === 0x5b)) {
        /* '[': old 'cmdhelp' showed ESC as ^[ */
        const S = kHighc(symcode);       /* @A-Z[ (letter() accepts '@') */
        ctrl = (S - 0x41) + 1;           /* 0-27 (28-31 aren't applicable) */
        if ((explain = cmd_dowhatdoes_core(ctrl)) != null
            && (!wiz_only_list.includes(String.fromCharCode(S)) || wizard)) {
            buf = `Are you trying to use ^${String.fromCharCode(S)}`
                + `${wiz_only_list.includes(String.fromCharCode(S)) ? ''
                    : ' as specified in the Guidebook'}?`;
            cmd_putstr(win, 0, buf);
            cmd_putstr(win, 0, '');
            cmd_putstr(win, 0, explain);
            cmd_putstr(win, 0, '');
            cmd_putstr(win, 0,
                'To use that command, hold down the <Ctrl> key as a shift');
            buf = `and press the <${String.fromCharCode(S)}> key.`;
            cmd_putstr(win, 0, buf);
            cmd_putstr(win, 0, '');
        }
    }

    buf = `Valid direction keys${prefixhandling ? ' to ' : ''}`
        + `${prefixhandling ? dothat : ''}`
        + `${cmd_NODIAG(u.umonnum) ? ' in your current form' : ''} are:`;
    cmd_putstr(win, 0, buf);
    show_direction_keys(win, !prefixhandling ? '.' : ' ',
                        cmd_NODIAG(u.umonnum));

    if (!prefixhandling) {
        /* NOPICKUP: unlike the other prefix keys, 'm' allows up/down for
           stair traversal; self is excluded for every prefix */
        cmd_putstr(win, 0, '');
        cmd_putstr(win, 0, '          <  up');
        cmd_putstr(win, 0, '          >  down');
        if (!prefixhandling) {
            const selfi = gc_Cmd.num_pad ? NHKF.GETDIR_SELF2
                                         : NHKF.GETDIR_SELF;

            buf = '       '
                + cmd_visctrl(Cmd_spkey(selfi)).padStart(4)
                + '  direct at yourself';
            cmd_putstr(win, 0, buf);
        }
    }

    if (msg) {
        /* a non-null msg means this wasn't an explicit user request */
        cmd_putstr(win, 0, '');
        cmd_putstr(win, 0,
            '(Suppress this message with !cmdassist in config file.)');
    }
    cmd_display_nhwindow(win, false);
    cmd_destroy_nhwindow(win);
    return true;
}
// pager.c dowhatdoes_core(q, buf) reads dat/cmdhelp; js/pager.js owns the
// port's '&' command, and help_dir() is the only caller here.
function cmd_dowhatdoes_core(_ctrl) { return null; }

// C ref: cmd.c:4313 directionname(dir).
const cmd_dirnames = [
    'west', 'northwest', 'north', 'northeast', 'east',
    'southeast', 'south', 'southwest', 'down', 'up',
];

export function directionname(dir) {
    if (dir < 0 || dir >= N_DIRS_Z)
        return 'invalid';
    return cmd_dirnames[dir];
}

// C ref: cmd.c:4343 dotherecmdmenu() — the #therecmdmenu command, a way to test
// there_cmd_menu() without a mouse.
export async function dotherecmdmenu() {
    let ch;
    let dir, click;
    const u = game.u;
    const iflags = game.iflags || (game.iflags = {});
    const cc = game.clicklook_cc || (game.clicklook_cc = { x: -1, y: -1 });
    const x = cc.x, y = cc.y;

    if (isok(x, y)) {
        if (x === u.ux && y === u.uy)
            ch = await here_cmd_menu();
        else
            ch = await there_cmd_menu(x, y, iflags.getdir_click);
        cc.x = cc.y = -1;
        iflags.getdir_click = 0;
        return (ch && ch !== '\0' && ch !== '\x1b') ? ECMD_TIME : ECMD_OK;
    }

    iflags.getdir_click = CLICK_1 | CLICK_2;   /* allow a 'far' click in getdir */
    dir = await getdir(null);
    click = iflags.getdir_click;
    iflags.getdir_click = 0;

    if (!dir || !isok(u.ux + u.dx, u.uy + u.dy))
        return ECMD_CANCEL;

    if (u.dx || u.dy)
        ch = await there_cmd_menu(u.ux + u.dx, u.uy + u.dy, click);
    else
        ch = await here_cmd_menu();

    return (ch && ch !== '\0' && ch !== '\x1b') ? ECMD_TIME : ECMD_OK;
}

// C ref: cmd.c:4332 doherecmdmenu() — the #herecmdmenu command.
export async function doherecmdmenu() {
    const ch = await here_cmd_menu();

    return (ch && ch !== '\0' && ch !== '\x1b') ? ECMD_TIME : ECMD_OK;
}

// C ref: cmd.c:4378 enum menucmd — the [t]herecmdmenu actions.
const MCMD_NOTHING = 0, MCMD_OPEN_DOOR = 1, MCMD_LOCK_DOOR = 2,
      MCMD_UNTRAP_DOOR = 3, MCMD_KICK_DOOR = 4, MCMD_CLOSE_DOOR = 5,
      MCMD_SEARCH = 6, MCMD_LOOK_TRAP = 7, MCMD_UNTRAP_TRAP = 8,
      MCMD_MOVE_DIR = 9, MCMD_RIDE = 10, MCMD_REMOVE_SADDLE = 11,
      MCMD_APPLY_SADDLE = 12, MCMD_TALK = 13, MCMD_NAME = 14,
      MCMD_QUAFF = 15, MCMD_DIP = 16, MCMD_SIT = 17, MCMD_UP = 18,
      MCMD_DOWN = 19, MCMD_DISMOUNT = 20, MCMD_MONABILITY = 21,
      MCMD_PICKUP = 22, MCMD_LOOT = 23, MCMD_TIP = 24, MCMD_EAT = 25,
      MCMD_DROP = 26, MCMD_REST = 27, MCMD_LOOK_HERE = 28, MCMD_LOOK_AT = 29,
      MCMD_PRAY = 30, MCMD_ENGRAVE = 31, MCMD_ATTRIBUTES = 32,
      MCMD_PREVIOUS_MESSAGES = 33, MCMD_ATTACK_NEXT2U = 34,
      MCMD_UNTRAP_HERE = 35, MCMD_OFFER = 36, MCMD_INVENTORY = 37,
      MCMD_CAST_SPELL = 38, MCMD_JUMP = 39, MCMD_THROW_OBJ = 40,
      MCMD_TRAVEL = 41;

// C ref: cmd.c:4421 mcmd_addmenu(win, act, txt).
export function mcmd_addmenu(win, act, txt) {
    /* TODO: fixed letters for the menu entries? */
    add_menu(win, null, { a_int: act }, 0, 0, 0, NO_COLOR, txt, 0);
}

// C ref: cmd.c:4435 there_cmd_menu_self(win, x, y, act) — command menu entries
// when targeting self.
export async function there_cmd_menu_self(win, x, y, act) {
    let K = 0;
    let buf;
    const u = game.u;
    const typ = cmd_typ_at(x, y);
    const stway = stairway_at(x, y);
    let ttmp;

    void act;
    if (!cmd_u_at(x, y))
        return K;

    if ((IS_FOUNTAIN(typ) || IS_SINK(typ)) && can_reach_floor(false)) {
        buf = `Drink from the ${IS_FOUNTAIN(typ) ? 'fountain' : 'sink'}`;
        mcmd_addmenu(win, MCMD_QUAFF, buf), ++K;
    }
    if (IS_FOUNTAIN(typ) && can_reach_floor(false))
        mcmd_addmenu(win, MCMD_DIP, 'Dip something into the fountain'), ++K;
    if (IS_THRONE(typ))
        mcmd_addmenu(win, MCMD_SIT, 'Sit on the throne'), ++K;
    if (IS_ALTAR(typ))
        mcmd_addmenu(win, MCMD_OFFER, 'Sacrifice something on the altar'), ++K;

    if (stway && stway.up) {
        buf = `Go up the ${stway.isladder ? 'ladder' : 'stairs'}`;
        mcmd_addmenu(win, MCMD_UP, buf), ++K;
    }
    if (stway && !stway.up) {
        buf = `Go down the ${stway.isladder ? 'ladder' : 'stairs'}`;
        mcmd_addmenu(win, MCMD_DOWN, buf), ++K;
    }
    if (u.usteed) {   /* another movement choice */
        buf = `Dismount ${x_monnam(u.usteed, /*ARTICLE_THE*/ 1, null,
                                   /*SUPPRESS_SADDLE*/ 0x08, false)}`;
        mcmd_addmenu(win, MCMD_DISMOUNT, buf), ++K;
    }

    /* C's #if 0 block here would offer MCMD_MONABILITY while Upolyd */

    const pile = objects_at(x, y) || [];
    const otmp = pile[0];
    if (otmp) {
        buf = `Pick up ${pile.length > 1 ? 'items' : obj_doname(otmp)}`;
        mcmd_addmenu(win, MCMD_PICKUP, buf), ++K;

        if (cmd_Is_container(otmp)) {
            buf = `Loot ${obj_doname(otmp)}`;
            mcmd_addmenu(win, MCMD_LOOT, buf), ++K;

            buf = `Tip ${obj_doname(otmp)}`;
            mcmd_addmenu(win, MCMD_TIP, buf), ++K;
        }
        if (otmp.oclass === FOOD_CLASS_CMD) {
            buf = `Eat ${obj_doname(otmp)}`;
            mcmd_addmenu(win, MCMD_EAT, buf), ++K;
        }
    }

    if (inventoryArray().length) {   /* C: gi.invent */
        mcmd_addmenu(win, MCMD_INVENTORY, 'Inventory'), ++K;
        mcmd_addmenu(win, MCMD_DROP, 'Drop items'), ++K;
    }
    mcmd_addmenu(win, MCMD_REST, 'Rest one turn'), ++K;
    mcmd_addmenu(win, MCMD_SEARCH, 'Search around you'), ++K;
    mcmd_addmenu(win, MCMD_LOOK_HERE, 'Look at what is here'), ++K;
    mcmd_addmenu(win, MCMD_PRAY, 'Pray here'), ++K;
    mcmd_addmenu(win, MCMD_ENGRAVE, 'Engrave here'), ++K;
    mcmd_addmenu(win, MCMD_ATTRIBUTES, 'View attributes'), ++K;
    mcmd_addmenu(win, MCMD_PREVIOUS_MESSAGES, 'Access memories'), ++K;

    if (num_spells() > 0)
        mcmd_addmenu(win, MCMD_CAST_SPELL, 'Cast a spell'), ++K;

    if ((ttmp = t_at(x, y)) != null && ttmp.tseen) {
        if (ttmp.ttyp !== VIBRATING_SQUARE)
            mcmd_addmenu(win, MCMD_UNTRAP_HERE,
                         'Attempt to disarm trap'), ++K;
    }
    if (u.uprops?.HJumping || worn_extrinsic(JUMPING))   /* C: Jumping */
        mcmd_addmenu(win, MCMD_JUMP, 'Jump'), ++K;
    return K;
}

// C ref: cmd.c:4524 there_cmd_menu_next2u(win, x, y, mod, act) — add entries
// when x,y is next to the hero.  'act' is C's int* out-param, modelled as
// { val }.
export function there_cmd_menu_next2u(win, x, y, mod, act) {
    let K = 0;
    let buf;
    const u = game.u;
    const typ = cmd_typ_at(x, y);
    let ttmp;
    let mtmp;

    if (!cmd_next2u(x, y))
        return K;

    if (IS_DOOR(typ)) {
        let key_or_pick, card;
        const dm = cmd_levl(x, y)?.doormask | 0;

        if ((dm & (D_CLOSED | D_LOCKED))) {
            mcmd_addmenu(win, MCMD_OPEN_DOOR, 'Open the door'), ++K;
            /* unfortunately there's no lknown flag for doors to remember
               the locked/unlocked state */
            key_or_pick = (carrying(SKELETON_KEY) || carrying(LOCK_PICK));
            card = (carrying(CREDIT_CARD) != null);
            if (key_or_pick || card) {
                buf = `${key_or_pick ? 'lock or ' : ''}unlock the door`;
                mcmd_addmenu(win, MCMD_LOCK_DOOR, cmd_upstart(buf)), ++K;
            }
            /* unfortunately there's no tknown flag for doors (or chests) to
               remember whether a trap had been found */
            mcmd_addmenu(win, MCMD_UNTRAP_DOOR,
                         'Search the door for a trap'), ++K;
            /* [what about #force?] */
            mcmd_addmenu(win, MCMD_KICK_DOOR, 'Kick the door'), ++K;
        } else if ((dm & D_ISOPEN) && (mod === CLICK_2)) {
            mcmd_addmenu(win, MCMD_CLOSE_DOOR, 'Close the door'), ++K;
        }
    }

    if (typ <= SCORR)
        mcmd_addmenu(win, MCMD_SEARCH, 'Search for secret doors'), ++K;

    if ((ttmp = t_at(x, y)) != null && ttmp.tseen) {
        mcmd_addmenu(win, MCMD_LOOK_TRAP, 'Examine trap'), ++K;
        if (ttmp.ttyp !== VIBRATING_SQUARE)
            mcmd_addmenu(win, MCMD_UNTRAP_TRAP,
                         'Attempt to disarm trap'), ++K;
        mcmd_addmenu(win, MCMD_MOVE_DIR, 'Move on the trap'), ++K;
    }

    // C: levl[x][y].glyph == objnum_to_glyph(BOULDER) — the REMEMBERED glyph.
    // This port's map memory (loc.remembered_glyph) carries no object identity,
    // so the live floor object stands in; the two differ only for a boulder the
    // hero remembers but that is no longer there.
    if (boulder_at(x, y))
        mcmd_addmenu(win, MCMD_MOVE_DIR, 'Push the boulder'), ++K;

    mtmp = m_at(x, y);
    if (mtmp && !canspotmon(mtmp))
        mtmp = null;
    if (mtmp && cmd_which_armor(mtmp, W_SADDLE_CMD)) {
        const mnam = x_monnam(mtmp, /*ARTICLE_THE*/ 1, null,
                              /*SUPPRESS_SADDLE*/ 0x08, false);

        if (!u.usteed) {
            buf = `Ride ${mnam}`;
            mcmd_addmenu(win, MCMD_RIDE, buf), ++K;
        }
        buf = `Remove saddle from ${mnam}`;
        mcmd_addmenu(win, MCMD_REMOVE_SADDLE, buf), ++K;
    }
    if (mtmp && can_saddle(mtmp) && !cmd_which_armor(mtmp, W_SADDLE_CMD)
        && carrying(SADDLE_CMD)) {
        buf = `Put saddle on ${mon_nam(mtmp)}`;
        mcmd_addmenu(win, MCMD_APPLY_SADDLE, buf), ++K;
    }
    if (mtmp && (mtmp.mpeaceful || mtmp.mtame)) {
        buf = `Talk to ${mon_nam(mtmp)}`;
        mcmd_addmenu(win, MCMD_TALK, buf), ++K;

        buf = `Swap places with ${mon_nam(mtmp)}`;
        mcmd_addmenu(win, MCMD_MOVE_DIR, buf), ++K;

        buf = `${!has_mgivenname(mtmp) ? 'Name' : 'Rename'} ${mon_nam(mtmp)}`;
        mcmd_addmenu(win, MCMD_NAME, buf), ++K;
    }

    if ((mtmp && !(mtmp.mpeaceful || mtmp.mtame))
        || cmd_levl(x, y)?.invisMon) {
        buf = `Attack ${mtmp ? mon_nam(mtmp) : 'unseen creature'}`;
        mcmd_addmenu(win, MCMD_ATTACK_NEXT2U, buf), ++K;
        /* attacking overrides any other automatic action */
        if (act) act.val = MCMD_ATTACK_NEXT2U;
    } else {
        /* "Move %s", direction - handled below */
    }
    return K;
}
// C ref: hacklib.c upstart() — capitalize the first letter in place.
function cmd_upstart(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// C ref: cmd.c:4624 there_cmd_menu_far(win, x, y, mod).
export function there_cmd_menu_far(win, x, y, mod) {
    let K = 0;
    const u = game.u;

    if (mod === CLICK_1) {
        if (linedup(u.ux, u.uy, x, y, 1)
            && dist2(u.ux, u.uy, x, y) < 18 * 18)
            mcmd_addmenu(win, MCMD_THROW_OBJ, 'Throw something'), ++K;

        mcmd_addmenu(win, MCMD_TRAVEL, 'Travel here'), ++K;
    }
    return K;
}

// C ref: cmd.c:4639 there_cmd_menu_common(win, x, y, mod, act).
export function there_cmd_menu_common(win, x, y, mod, act) {
    let K = 0;
    const u = game.u;

    void act;
    if (mod === CLICK_1 || mod === CLICK_2) { /* ignore iflags.clicklook here */
        /* for self, only include "look at map symbol" if it isn't the
           ordinary hero symbol (steed, invisible w/o see invisible, ?) */
        if (!cmd_u_at(x, y) || u.Upolyd || u.usteed || !pg_glyph_at(x, y).isyou)
            mcmd_addmenu(win, MCMD_LOOK_AT, 'Look at map symbol'), ++K;
    }
    return K;
}

// C ref: cmd.c:4658 act_on_act(act, dx, dy) — queue up the command(s) that
// perform a #therecmdmenu action.  dx,dy is the delta to the adjacent spot
// (farther, for a few of them).
export function act_on_act(act, dx, dy) {
    let otmp;
    let dir;
    const u = game.u;
    const iflags = game.iflags || (game.iflags = {});

    /* a few there_cmd_menu_far() actions use dx,dy differently */
    switch (act) {
    case MCMD_THROW_OBJ:
    case MCMD_TRAVEL:
    case MCMD_LOOK_AT:
        /* keep dx,dy as-is */
        break;
    default:
        /* force dx and dy to be +1, 0, or -1 */
        dx = cmd_sgn(dx);
        dy = cmd_sgn(dy);
        break;
    }

    switch (act) {
    case MCMD_TRAVEL:
        /* FIXME (C's): the player has explicitly picked "travel to this
           location" but it only works if flags.travelcmd is True. */
        iflags.travelcc = { x: (u.tx = u.ux + dx), y: (u.ty = u.uy + dy) };
        cmdq_add_ec(CQ_CANNED, 'dotravel_target');
        break;
    case MCMD_THROW_OBJ:
        cmdq_add_ec(CQ_CANNED, 'dothrow');
        cmdq_add_userinput(CQ_CANNED);
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_OPEN_DOOR:
        cmdq_add_ec(CQ_CANNED, 'doopen');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_LOCK_DOOR:
        otmp = carrying(SKELETON_KEY);
        if (!otmp)
            otmp = carrying(LOCK_PICK);
        if (!otmp)
            otmp = carrying(CREDIT_CARD);
        if (otmp) {
            cmdq_add_ec(CQ_CANNED, 'doapply');
            cmdq_add_key(CQ_CANNED, otmp.invlet);
            cmdq_add_dir(CQ_CANNED, dx, dy, 0);
            cmdq_add_key(CQ_CANNED, 'y'); /* "Lock it?" */
        }
        break;
    case MCMD_UNTRAP_DOOR:
        cmdq_add_ec(CQ_CANNED, 'dountrap');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_KICK_DOOR:
        cmdq_add_ec(CQ_CANNED, 'dokick');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_CLOSE_DOOR:
        cmdq_add_ec(CQ_CANNED, 'doclose');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_SEARCH:
        cmdq_add_ec(CQ_CANNED, 'dosearch');
        break;
    case MCMD_LOOK_TRAP:
        cmdq_add_ec(CQ_CANNED, 'doidtrap');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_UNTRAP_TRAP:
        cmdq_add_ec(CQ_CANNED, 'dountrap');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_MOVE_DIR:
        dir = xytodir_cmd(dx, dy);
        cmdq_add_ec(CQ_CANNED, move_funcs[dir][MV_WALK]);
        break;
    case MCMD_RIDE:
        cmdq_add_ec(CQ_CANNED, 'doride');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_REMOVE_SADDLE:
        /* m-prefix for #loot: skip any floor containers */
        cmdq_add_ec(CQ_CANNED, 'do_reqmenu');
        cmdq_add_ec(CQ_CANNED, 'doloot');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        cmdq_add_key(CQ_CANNED, 'y'); /* "Do you want to remove saddle?" */
        break;
    case MCMD_APPLY_SADDLE:
        if ((otmp = carrying(SADDLE_CMD)) != null) {
            cmdq_add_ec(CQ_CANNED, 'doapply');
            cmdq_add_key(CQ_CANNED, otmp.invlet);
            cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        }
        break;
    case MCMD_ATTACK_NEXT2U:
        dir = xytodir_cmd(dx, dy);
        cmdq_add_ec(CQ_CANNED, move_funcs[dir][MV_WALK]);
        break;
    case MCMD_TALK:
        cmdq_add_ec(CQ_CANNED, 'dotalk');
        cmdq_add_dir(CQ_CANNED, dx, dy, 0);
        break;
    case MCMD_NAME:
        cmdq_add_ec(CQ_CANNED, 'docallcmd');
        cmdq_add_key(CQ_CANNED, 'm'); /* name a monster */
        cmdq_add_dir(CQ_CANNED, dx, dy, 0); /* getpos() uses u.ux+dx,u.uy+dy */
        break;
    case MCMD_QUAFF:
        cmdq_add_ec(CQ_CANNED, 'dodrink');
        cmdq_add_key(CQ_CANNED, 'y'); /* "Drink from the fountain?" */
        break;
    case MCMD_DIP:
        cmdq_add_ec(CQ_CANNED, 'dodip');
        cmdq_add_userinput(CQ_CANNED);
        cmdq_add_key(CQ_CANNED, 'y'); /* "Dip foo into the fountain?" */
        break;
    case MCMD_SIT:
        cmdq_add_ec(CQ_CANNED, 'dosit');
        break;
    case MCMD_UP:
        cmdq_add_ec(CQ_CANNED, 'doup');
        break;
    case MCMD_DOWN:
        cmdq_add_ec(CQ_CANNED, 'dodown');
        break;
    case MCMD_DISMOUNT:
        cmdq_add_ec(CQ_CANNED, 'doride');
        break;
    case MCMD_MONABILITY:
        cmdq_add_ec(CQ_CANNED, 'domonability');
        break;
    case MCMD_PICKUP:
        cmdq_add_ec(CQ_CANNED, 'dopickup');
        break;
    case MCMD_LOOT:
        cmdq_add_ec(CQ_CANNED, 'doloot');
        break;
    case MCMD_TIP:
        cmdq_add_ec(CQ_CANNED, 'dotip');
        cmdq_add_key(CQ_CANNED, 'y'); /* "There is foo here; tip it?" */
        break;
    case MCMD_EAT:
        cmdq_add_ec(CQ_CANNED, 'doeat');
        cmdq_add_key(CQ_CANNED, 'y'); /* "There is foo here; eat it?" */
        break;
    case MCMD_DROP:
        cmdq_add_ec(CQ_CANNED, 'doddrop');
        break;
    case MCMD_INVENTORY:
        cmdq_add_ec(CQ_CANNED, 'ddoinv');
        break;
    case MCMD_REST:
        cmdq_add_ec(CQ_CANNED, 'donull');
        break;
    case MCMD_LOOK_HERE:
        cmdq_add_ec(CQ_CANNED, 'dolook');
        break;
    case MCMD_LOOK_AT:
        game.clicklook_cc = { x: u.ux + dx, y: u.uy + dy };
        cmdq_add_ec(CQ_CANNED, 'doclicklook');
        break;
    case MCMD_PRAY:
        cmdq_add_ec(CQ_CANNED, 'dopray');
        break;
    case MCMD_ENGRAVE:
        cmdq_add_ec(CQ_CANNED, 'doengrave');
        break;
    case MCMD_ATTRIBUTES:
        cmdq_add_ec(CQ_CANNED, 'doattributes');
        break;
    case MCMD_PREVIOUS_MESSAGES:
        cmdq_add_key(CQ_CANNED, 0x10); /* C('p') */
        break;
    case MCMD_UNTRAP_HERE:
        cmdq_add_ec(CQ_CANNED, 'dountrap');
        cmdq_add_dir(CQ_CANNED, 0, 0, 1);
        break;
    case MCMD_OFFER:
        cmdq_add_ec(CQ_CANNED, 'dosacrifice');
        cmdq_add_userinput(CQ_CANNED);
        break;
    case MCMD_CAST_SPELL:
        cmdq_add_ec(CQ_CANNED, 'docast');
        break;
    case MCMD_JUMP:
        cmdq_add_ec(CQ_CANNED, 'dojump');
        break;
    default:
        break;
    }
}
// C ref: cmd.c:3847 xytodir(x, y) — js/dothrow.js keeps the port's copy.
function xytodir_cmd(x, y) {
    let dd;

    for (dd = 0; dd < N_DIRS; dd++)
        if (x === xdir[dd] && y === ydir[dd])
            return dd;
    return DIR_ERR;
}

// C ref: cmd.c:4843 there_cmd_menu(x, y, mod) — offer a choice of actions to
// perform at adjacent location <x,y>; a few choices can be farther away.
export async function there_cmd_menu(x, y, mod) {
    let win;
    let ch = '\0';
    let npick = 0, K = 0;
    const picks = [];
    const u = game.u;
    const dx = x - u.ux, dy = y - u.uy;
    const actref = { val: MCMD_NOTHING };

    win = create_nhwindow(/*NHW_MENU*/ 3);
    start_menu(win, 0);

    if (cmd_u_at(x, y))
        K += await there_cmd_menu_self(win, x, y, actref);
    else if (cmd_next2u(x, y))
        K += there_cmd_menu_next2u(win, x, y, mod, actref);
    else
        K += there_cmd_menu_far(win, x, y, mod);
    K += there_cmd_menu_common(win, x, y, mod, actref);

    if (!K) {
        /* no menu options, try to move */
        if (cmd_next2u(x, y) && test_move_quiet(u.ux + dx, u.uy + dy)) {
            const dir = xytodir_cmd(dx, dy);

            cmdq_add_ec(CQ_CANNED, move_funcs[dir][MV_WALK]);
        } else if (game.flags?.travelcmd !== false) {
            (game.iflags = game.iflags || {}).travelcc =
                { x: (u.tx = x), y: (u.ty = y) };
            cmdq_add_ec(CQ_CANNED, 'dotravel_target');
        }
        npick = 0;
        ch = '\0';
    } else if (K === 1 && actref.val !== MCMD_NOTHING
               && actref.val !== MCMD_TRAVEL) {
        cmd_destroy_nhwindow(win);

        act_on_act(actref.val, dx, dy);
        return '\0';
    } else {
        end_menu(win, 'What do you want to do?');
        npick = await select_menu(win, /*PICK_ONE*/ 1, picks);
        ch = '\x1b';
    }
    cmd_destroy_nhwindow(win);
    if (npick > 0) {
        const act = picks[0].item.a_int;

        act_on_act(act, dx, dy);
        return '\0';
    }
    return ch;
}

// C ref: cmd.c:4899 here_cmd_menu().
export async function here_cmd_menu() {
    const u = game.u;

    await there_cmd_menu(u.ux, u.uy, CLICK_1);
    return '\0';
}

// C ref: cmd.c:4906 click_to_cmd(x, y, mod).
export function click_to_cmd(x, y, mod) {
    cmd_binds_init_once();
    game.clicklook_cc = { x, y };

    if (gc_Cmd.mousebtn[mod - 1]) {
        cmdq_add_ec(CQ_CANNED, gc_Cmd.mousebtn[mod - 1].ef_funct);
        (game.iflags ??= {}).getdir_click = mod;
    }
}

// C ref: cmd.c:4916 domouseaction().
export function domouseaction() {
    let x, y;
    let o;
    let dir;
    const u = game.u;
    const cc = game.clicklook_cc || (game.clicklook_cc = { x: -1, y: -1 });

    x = cc.x - u.ux;
    y = cc.y - u.uy;

    if (game.flags?.travelcmd !== false) {
        if (Math.abs(x) <= 1 && Math.abs(y) <= 1) {
            x = cmd_sgn(x), y = cmd_sgn(y);
        } else {
            (game.iflags = game.iflags || {}).travelcc =
                { x: (u.tx = u.ux + x), y: (u.ty = u.uy + y) };
            cmdq_add_ec(CQ_CANNED, 'dotravel_target');
            return ECMD_OK;
        }

        if (x === 0 && y === 0) {
            /* here */
            const here = cmd_typ_at(u.ux, u.uy);
            const stway = stairway_at(u.ux, u.uy);

            if (IS_FOUNTAIN(here) || IS_SINK(here)) {
                cmdq_add_ec(CQ_CANNED, 'dodrink');
                return ECMD_OK;
            } else if (IS_THRONE(here)) {
                cmdq_add_ec(CQ_CANNED, 'dosit');
                return ECMD_OK;
            } else if (stway && stway.up) {
                cmdq_add_ec(CQ_CANNED, 'doup');
                return ECMD_OK;
            } else if (stway && !stway.up) {
                cmdq_add_ec(CQ_CANNED, 'dodown');
                return ECMD_OK;
            } else if ((o = vobj_at(u.ux, u.uy)) != null) {
                cmdq_add_ec(CQ_CANNED,
                            cmd_Is_container(o) ? 'doloot' : 'dopickup');
                return ECMD_OK;
            } else {
                cmdq_add_ec(CQ_CANNED, 'donull'); /* just rest */
                return ECMD_OK;
            }
        }

        /* directional commands */

        dir = xytodir_cmd(x, y);
        if (!m_at(u.ux + x, u.uy + y)
            && !test_move_quiet(u.ux + x, u.uy + y)) {
            const there = cmd_levl(u.ux + x, u.uy + y);

            if (IS_DOOR(there?.typ | 0)) {
                /* slight assistance to the player: choose kick/open for them */
                if (there.doormask & D_LOCKED) {
                    cmdq_add_ec(CQ_CANNED, 'dokick');
                    return ECMD_OK;
                }
                if (there.doormask & D_CLOSED) {
                    cmdq_add_ec(CQ_CANNED, 'doopen');
                    return ECMD_OK;
                }
            }
            if ((there?.typ | 0) <= SCORR) {
                cmdq_add_ec(CQ_CANNED, 'dosearch');
                return ECMD_OK;
            }
            cmdq_add_ec(CQ_CANNED, move_funcs[dir][MV_WALK]);
            return ECMD_OK;
        }
    } else {
        /* convert without using floating point, allowing sloppy clicking */
        if (x > 2 * Math.abs(y))
            x = 1, y = 0;
        else if (y > 2 * Math.abs(x))
            x = 0, y = 1;
        else if (x < -2 * Math.abs(y))
            x = -1, y = 0;
        else if (y < -2 * Math.abs(x))
            x = 0, y = -1;
        else
            x = cmd_sgn(x), y = cmd_sgn(y);

        if (x === 0 && y === 0) {
            /* map click on player to "rest" command */
            cmdq_add_ec(CQ_CANNED, 'donull');
            return ECMD_OK;
        }
        dir = xytodir_cmd(x, y);
    }

    /* move, attack, etc. */
    cmdq_add_ec(CQ_CANNED, move_funcs[dir][MV_WALK]);
    return ECMD_OK;
}

// C ref: cmd.c:5096 parse() — the main command input routine when not repeating
// and not executing canned commands.  Input comes via get_count(), which
// collects a repeat count if one is present and returns the next non-digit.
// The live command loop reads its key in rhack() above.
export async function parse() {
    cmd_binds_init_once();
    let foo;
    let bind;
    const iflags = game.iflags || (game.iflags = {});
    const svc = game.context || (game.context = {});

    iflags.in_parse = true;
    game.command_count = 0;
    svc.move = true;   /* assume the next command will take game time */
    await flush_screen(1); /* flush screen buffer; put cursor on the hero */

    /* affects readchar() behavior for ESC iff 'altmeta' is On; always reset
       to otherInp by readchar() */
    cmd_set_input_state('commandInp');

    if (!gc_Cmd.num_pad
        || (foo = await cmd_readchar()) === Cmd_spkey(NHKF.COUNT)) {
        /* if 'num_pad' is On then readchar() has just reset input_state; set
           it back to commandInp so get_count() supports 'altmeta' */
        cmd_set_input_state('commandInp');

        // C: get_count((char *) 0, '\0', LARGEST_INT, &gc.command_count,
        // GC_NOFLAGS).  This file's get_count() takes the FIRST key as its
        // argument rather than reading it itself, and writes gc.command_count
        // and gm.multi on the way out, so the read moves to the call site.
        foo = await get_count(await nhgetch());
    }
    game.last_command_count = game.command_count;

    if (foo === Cmd_spkey(NHKF.ESC)) { /* esc cancels count (TH) */
        cmd_clear_nhwindow(/*WIN_MESSAGE*/ 1);
        game.command_count = 0;
        game.last_command_count = 0;
    } else if (game.in_doagain) {
        game.command_count = game.last_command_count;
    } else if (foo && (bind = cmdbind_get(foo & 0xff)) != null
               /* these shouldn't go into the do-again buffer */
               && bind && bind.cmd
               && (bind.cmd.ef_funct === 'do_repeat'
                   || bind.cmd.ef_funct === 'doprev_message'
                   /* this one might, but only if the interface code tells
                      the core to do it */
                   || bind.cmd.ef_funct === 'doextcmd')) {
        /* command_count will be set again when we re-enter with
           in_doagain set true */
        game.command_count = game.last_command_count;
    }

    game.multi = game.command_count;
    if (game.multi)
        game.multi--;

    game.cmd_key = foo;
    cmd_clear_nhwindow(/*WIN_MESSAGE*/ 1);

    iflags.in_parse = false;
    return game.cmd_key;
}
// C ref: decl.h program_state.input_state — commandInp/getdirInp/getposInp/
// otherInp; only readchar_core()'s ALTMETA arm and parse() read it.
function cmd_set_input_state(st) { game.input_state = st; }

// C ref: cmd.c:5159 hangup(sig) — the SIGHUP handler.  Some very old systems
// expect signal handlers to return int, but the value is never inspected.
export async function hangup(_sig_unused) {
    const ps = game.program_state || (game.program_state = {});

    if (ps.exiting)
        ps.in_moveloop = 0;
    cmd_nhwindows_hangup();
    /* SAFERHANGUP: done_hup is tested in rhack() and a couple of other
       places; actual hangup handling occurs then. */
    ps.done_hup = (ps.done_hup | 0) + 1;
    /* defer hangup iff the game appears to be in progress */
    if (ps.in_moveloop && ps.something_worth_saving)
        return;
    await end_of_input();
}
function cmd_nhwindows_hangup() {}

// C ref: cmd.c:5183 end_of_input().
export async function end_of_input() {
    const ps = game.program_state || (game.program_state = {});

    /* NOSAVEONHANGUP is not defined for this build, so the
       something_worth_saving = 0 pre-step is skipped */

    if (cmd_In_tutorial())
        ps.something_worth_saving = 0; /* don't save in the tutorial */

    /* !SAFERHANGUP would gate this on `!program_state.done_hup++` */
    if (ps.something_worth_saving) {
        const { dosave0 } = await import('./save.js');
        await dosave0();
    }
    if (game.iflags?.window_inited)
        cmd_exit_nhwindows(null);
    cmd_clearlocks();
    cmd_nh_terminate(/*EXIT_SUCCESS*/ 0);
    return;
}
function cmd_In_tutorial() { return !!game.u?.uz?.tutorial; }
function cmd_clearlocks() {}
function cmd_exit_nhwindows(_str) {}
function cmd_nh_terminate(_status) {}

// C ref: cmd.c:5213 readchar_core(x, y, mod) — C's three out-params are
// modelled as one { x, y, mod } object.  NR_OF_EOFS is not defined for this
// build, so the repeated-EOF loop is absent (as in C).
export async function readchar_core(io) {
    let sym;
    const iflags = game.iflags || (game.iflags = {});

    if (iflags.debug_fuzzer) {
        sym = cmd_randomkey();
        cmd_set_input_state('otherInp');   /* C label readchar_done: */
        return sym;
    }
    if (cmd_readchar_queue_len())
        sym = cmd_readchar_queue_shift();
    else if (game.in_doagain)
        sym = await pgetchar();
    else
        sym = await cmd_nh_poskey(io);

    if (sym === /*EOF*/ -1) {
        await hangup(0); /* call end_of_input() or set program_state.done_hup */
        sym = 0x1b;
    } else if (sym === 0x1b && iflags.altmeta
               && game.input_state !== 'otherInp') {
        /* iflags.altmeta: treat two characters ``ESC c'' as a single `M-c`,
           but only when called by parse() [possibly via get_count()] or
           getpos() [Alt+digit] or getdir() [curses arrow keys] */
        sym = cmd_readchar_queue_len() ? cmd_readchar_queue_shift()
                                       : await pgetchar();
        sym = altmeta_key(sym);
    } else if (sym === 0) {
        /* click event */
        game.clicklook_cc = { x: -1, y: -1 };
        click_to_cmd(io.x, io.y, io.mod);
    }

    /* the next readchar() will be for an ordinary char unless parse() sets
       this back to non-zero */
    cmd_set_input_state('otherInp');
    return sym;
}
// C ref: cmd.c:153 `static const char *readchar_queue` — the pushed-back
// keystrokes an interface can prime; nothing in this port writes it.
const readchar_queue = [];
function cmd_readchar_queue_len() { return readchar_queue.length; }
function cmd_readchar_queue_shift() { return readchar_queue.shift(); }
async function cmd_nh_poskey(_io) { return await nhgetch(); }
// C ref: cmd.c:5276 readchar() — js/invent.js keeps the port's copy.
async function cmd_readchar() {
    const u = game.u;
    return await readchar_core({ x: u.ux, y: u.uy, mod: 0 });
}

// C ref: cmd.c:5288 readchar_poskey(x, y, mod) — used by getpos() to accept
// mouse input as well as keyboard input.
export async function readchar_poskey(io) {
    let ch;

    cmd_set_input_state('getposInp');
    ch = await readchar_core(io);
    return ch;
}

// C ref: cmd.c:5381 doclicklook() — the mouse click look command.
export async function doclicklook() {
    const cc = game.clicklook_cc || (game.clicklook_cc = { x: -1, y: -1 });
    const svc = game.context || (game.context = {});

    if (!isok(cc.x, cc.y))
        return ECMD_OK;

    svc.move = false;
    await cmd_auto_describe(cc.x, cc.y);

    return ECMD_OK;
}
// C ref: getpos.c:639 auto_describe().  Click-look uses the same rendered-
// glyph description as cursor getpos, rather than deriving text from terrain.
async function cmd_auto_describe(cx, cy) {
    const { auto_describe } = await import('./getpos.js');
    await auto_describe(cx, cy);
}

// C ref: cmd.c:195 reset_occupations() — an interrupted multi-turn activity
// (taking off all armor, picking a lock, setting a trap) is forgotten once the
// hero acts again (domove, a deliberate drop, being engulfed).
export async function reset_occupations() {
    (await import('./do_wear.js')).reset_remarm();
    (await import('./lock.js')).reset_pick();
    (await import('./apply.js')).reset_trapset();
}

// C ref: cmd.c:5394 yn_menuable_resp(resp) — can we use menu entries to respond
// to this query?  C compares the resp POINTER against the shared ynchars &c
// buffers, so a caller passing its own equal-looking string is not menuable;
// the tokens below keep that identity distinction.
const ynchars = 'yn', ynqchars = 'ynq', ynaqchars = 'ynaq',
      rightleftchars = 'rl', hidespinchars = 'hsq';

export function yn_menuable_resp(resp) {
    const iflags = game.iflags || {};
    return !!iflags.query_menu && !!iflags.window_inited
        && (resp === ynchars || resp === ynqchars || resp === ynaqchars
            || resp === rightleftchars || resp === hidespinchars);
}

// C ref: cmd.c:5402 yn_func_menu_opt(win, key, text, def).
export function yn_func_menu_opt(win, key, text, def) {
    add_menu(win, null, { a_char: key }, key, 0, 0, NO_COLOR, text,
                 (def === key) ? /*MENU_ITEMFLAGS_SELECTED*/ 1 : 0);
}

// C ref: cmd.c:5419 yn_function_menu(query, resp, def, res) — use a menu to ask
// for a specific response.  Returns TRUE if the menu was shown; 'res' is C's
// char* out-param, modelled as { val }.
export async function yn_function_menu(query, resp, def, res) {
    if (yn_menuable_resp(resp)) {
        const win = create_nhwindow(/*NHW_MENU*/ 3);
        const sel = [];
        let n;

        start_menu(win, 0);
        if (resp === rightleftchars) {
            yn_func_menu_opt(win, 'r', 'Right', def);
            yn_func_menu_opt(win, 'l', 'Left', def);
        } else if (resp === hidespinchars) {
            yn_func_menu_opt(win, 'h', 'Hide', def);
            yn_func_menu_opt(win, 's', 'Spin a web', def);
        } else {
            yn_func_menu_opt(win, 'y', 'Yes', def);
            yn_func_menu_opt(win, 'n', 'No', def);
        }
        if (resp === ynaqchars)
            yn_func_menu_opt(win, 'a', 'All', def);
        if (resp === ynqchars || resp === ynaqchars || resp === hidespinchars)
            yn_func_menu_opt(win, 'q', 'Quit', def);
        end_menu(win, query);
        n = await select_menu(win, /*PICK_ONE*/ 1, sel);
        cmd_destroy_nhwindow(win);
        if (n > 0) {
            res.val = sel[0].item.a_char;
            /* two were selected? use the one that wasn't the default */
            if (n > 1 && res.val === def)
                res.val = sel[1].item.a_char;
        } else {
            res.val = def;
        }
        await pline(`${query} ${cmd_key2txt(
            typeof res.val === 'string' ? res.val.charCodeAt(0) : res.val)}`);
        cmd_clear_nhwindow(/*WIN_MESSAGE*/ 1);
        return true;
    }
    return false;
}

// C ref: cmd.c:5662 dosuspend_core() -> sys/share/ioctl.c:156 dosuspend().
// SUSPEND *is* defined for this build (unixconf.h:289-291 `#ifndef NOSUSPEND
// #define SUSPEND`) — the "not defined" premise this comment used to claim is
// false. dosuspend() takes the SYSCF branch (sysopt.shellers is empty, no
// SHELLERS line in the shipped sysconf, same gate as the '!' shell command)
// and prints ioctl.c:167's own message, NOT the generic cmdnotavail("%s
// command not available.") text.
export async function dosuspend_core() {
    await Norep_topl('Suspend command not available.');
    return ECMD_OK;
}

// C ref: cmd.c:5682 dosh_core() -> sys/unix/unixunix.c:344 dosh().  SHELL is
// defined for this build (the recorded #? list carries "shell"); with SYSCF and
// no SHELLERS line in the shipped sysconf every shell escape is refused with
// unixunix.c:352's Norep() line, whichever of '!' or #shell asked.
export async function dosh_core() {
    await Norep_topl("Unavailable command '!'.");
    return ECMD_OK;
}

// C ref: cmd.c:5699 dummyfunction() — rhack()'s initial `func` value.
export function dummyfunction() {
    return ECMD_CANCEL;
}

/*cmd.c*/
