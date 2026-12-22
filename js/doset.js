// doset.js — the interactive 'O' options menu (options.c doset()).
//
// C ref: src/options.c doset() (line ~8758) — "changing options via menu by
// Per Liboriussen".  Builds an NHW_MENU listing every option:
//   * non-modifiable booleans (indented, no accelerator)
//   * modifiable booleans (a..z accelerators, selecting toggles)
//   * compound options ("selecting will prompt for new value")
//   * "Other settings:" (autopickup exceptions, bind keys, &c.)
// then select_menu(PICK_ANY).  On confirm, each picked boolean is toggled
// (parseoptions -> "'NAME' option toggled on.") and each picked compound runs
// its handler (pickup_types pops the object-class "Autopickup what?" menu).
//
// The tty menu is full-screen (offx=0): a leading space at column 0 and the
// item body at column 1.  Selectable items render as "<accel> <-|+> <body>".
// Section titles/headings carry ATR_INVERSE (menu_headings = no-color&inverse).
// The page footer is "(N of M)" (or "(end) " on a single page), with the
// cursor placed one past it.  Pagination is (rows-1) = 23 entries per page.
//
// This module is data-driven from the exact option list NetHack emits for a
// fresh game (defaults plus this run's role/race/gender for the compounds).
// It consumes no PRNG, matching C: opening/navigating the options menu never
// touches the dungeon RNG.

import { game, hooks } from './gstate.js';
import { nhgetch } from './input.js';
import { vision_recalc } from './vision.js';
import { update_topl, pline, topl_more, render_map_to_grid, docrt, reglyph_darkroom, reglyph_remembered_terrain, rogue_symset, tty_preference_update, blank_status_rows } from './display.js';
import { NO_COLOR, ATR_INVERSE } from './terminal.js';
import { menuHeadAttr, menuHeadColor, menuHeadStyle } from './menuattr.js';
import { menu_ctx } from './windows.js';
import { paintMenuLine } from './invent.js';
import { display_file } from './pager.js';
import { MENU_TRADITIONAL, MENU_COMBINATION } from './const.js';
import { OPTMENUHELP } from './pager_data.js';
import { color_attr_to_str } from './coloratt.js';
import * as OPTS from './options.js';
import { OPT_MENU_DRIVER, handler_number_pad,
         handler_autounlock, autounlock_val, handler_autopickup_exception,
         handler_menu_colors, handler_statuslines, paranoid_confirmation_val, scores_val } from './options.js';
import { count_status_hilites, count_cond } from './botl.js';
import { status_version_str } from './botl.js';
import { PERMINV_MODE_DESCR } from './options.js';
import { mungspaces } from './hacklib.js';
import { get_sortdisco } from './o_init.js';

// C ref: dat/symbols "Handling:" lines per symset `start:` block — game.symset
// (jsmain.js) stores only the selected symset NAME (no handling struct, unlike
// symbols.c's gs.symset[PRIMARYSET]), so this mirrors the file's per-set
// Handling: value for the "handler=" suffix optfn_symset() prints (get_val,
// options.c:4200-4209).  Names without a Handling: line (plain/Blank/
// AmigaFont) correctly have no entry here -> no handler= suffix, matching C's
// handling==H_UNK(0) skip.
const SYMSET_HANDLING = {
    ibmgraphics: 'IBM', ibmgraphics_1: 'IBM', ibmgraphics_2: 'IBM',
    rogueibm: 'IBM', rogueepyx: 'IBM', roguewindows: 'IBM',
    curses: 'DEC', decgraphics: 'DEC',
    macgraphics: 'MAC',
    enhanced1: 'UTF8', enhanced2: 'UTF8',
};

// C ref: symbols.c:938-1005. The tty build excludes MAC handling and filters
// primary/rogue restrictions before assigning the menu's automatic letters.
const SYMBOL_SETS = [
    { name: 'plain', desc: "same as default symbols, except '+' for corner walls" },
    { name: 'Blank', desc: 'completely blank symbols' },
    { name: 'IBMgraphics', desc: 'special line-drawing characters used for walls' },
    { name: 'IBMGraphics_1' },
    { name: 'IBMGraphics_2' },
    { name: 'RogueIBM', rogue: true },
    { name: 'RogueEpyx', rogue: true, desc: 'rogue level color symbol set like Epyx Rogue' },
    { name: 'RogueWindows', rogue: true },
    { name: 'curses', primary: true, desc: 'approximation of IBMgraphics using DECgraphics' },
    { name: 'DECgraphics', primary: true, desc: 'special line-drawing characters used for walls' },
    { name: 'Enhanced1', primary: true, desc: 'Enhanced with Unicode glyphs and 24-bit color' },
    { name: 'Enhanced2', primary: true, desc: 'Enhanced with more Unicode glyphs and 24-bit color' },
    { name: 'AmigaFont', desc: 'Amiga hack.font line-drawing and effect characters' },
];

async function runSymbolSetHandler(rogue = false) {
    const { select_command_menu, dismiss_invent_screen } = await import('./invent.js');
    const { PICK_ONE } = await import('./const.js');
    const sets = SYMBOL_SETS.filter(set => rogue ? !set.primary : !set.rogue);
    const key = rogue ? 'roguesymset' : 'symset';
    const name = game.flags?.[`${key}_name`] ?? game[key] ?? '';
    const oldDrawingSet = game[key] || '';
    const width = game.iflags?.menu_tab_sep ? 0
        : Math.max('Default Symbols'.length, ...sets.map(set => set.name.length)) + 2;
    const entries = [
        { text: `Select ${rogue ? 'rogue level ' : ''}symbol set:`, ...menuHeadStyle() },
        { text: '' },
        { text: 'Default Symbols', item: { value: '', selected: !name } },
        ...sets.map(set => ({
            text: set.name.padEnd(width) + ' ' + (set.desc || ''),
            item: { value: set.name, selected: set.name.toLowerCase() === name.toLowerCase() },
        })),
    ];
    const committed = await select_command_menu(entries, {
        how: PICK_ONE, blankStatus: menu_ctx.active && menu_ctx.blankStatus,
    });
    await dismiss_invent_screen();
    if (!committed) return;
    const picks = entries.filter(entry => entry.item?.selected);
    // PICK_ONE may return both the preselection and a newly selected entry.
    const pick = picks.find(entry => entry.item.value.toLowerCase() !== name.toLowerCase())
        || picks[0];
    game[key] = pick?.item.value ?? name;
    (game.flags ||= {})[`${key}_name`] = game[key];
    // C ref: symbols.c load_symset()/assign_graphics() -> reset_glyphmap(gm_symchange)
    delete game._glyphmapUseColor;
    reglyph_remembered_terrain(rogue, oldDrawingSet, game.flags?.customcolors, undefined, game.flags?.customsymbols);
    await docrt();
}

const COLS = 80;
const ROWS = 24;
const PER_PAGE = ROWS - 1; // process_menu_window: lmax = min(52, rows-1)

// ---------------------------------------------------------------------------
// doset_simple() — the user-friendly '#options' / 'O' menu (options.c
// doset_simple_menu(), line ~8535).  Unlike doset() (#optionsfull), this is a
// PICK_ONE menu titled "Options" that groups options by section
// (General/Behavior/Map/Status; OptS_Advanced is excluded).  Picking a boolean
// toggles it; picking a compound with a handler runs the handler (pickup_types
// pops the "Autopickup what?" object-class menu); after each pick the menu is
// torn down and immediately re-shown with updated values (the do/while loop in
// doset_simple()).  <return>/ESC with no pick returns 0 and exits to the map.
//
// Layout (offx == 0 full-screen menu): leading space at col 0, item body at
// col 1.  Selectable lines render " <accel> - <body>"; the body is
// "<name padded to NAMEW> [<value>]" with optional "  (for autopickup)" suffix
// on pickup_types/pickup_thrown/pickup_stolen/dropped_nopick.  Section headings
// are " %-30s " (32 wide) carrying ATR_INVERSE.  Footer is "(N of M)" / "(end)".
//
// NAMEW = longest_option_name(set_gameview, set_in_game) for this build = 23;
// the fmtstr is "%-23s [%s]" so the value column begins at body offset 24.
const NAMEW = 23;

// The Options-menu option list for a fresh game, in section order, exactly as
// NetHack 5.0 emits for this build (DECgraphics, tty).  Values are read live
// where they change during the recorded run (autopickup booleans, pickup_types).
// `kind`: 'bool' toggles; 'compound' runs a handler (only pickup_types is
// exercised); 'other' compound-like (autopickup exceptions &c.).  `apsuffix`
// adds "  (for autopickup)".  Page 1 (a..p) is the only page the sessions show.
// C ref: options.c allopt[] default values — booleans, keyed by option name.
// TRUE = "X" (on) by default, FALSE = " " (off).  Used by both the display
// (boolStr) and the toggle logic (toggleSimpleBool) so they stay consistent.
const SIMPLE_BOOL_DEFAULT = {
    // off by default
    price_quotes: false, autodig: false, autoquiver: false, pushweapon: false,
    hilite_pet: false, hilite_pile: false, showrace: false, showexp: false,
    time: false, hitpointbar: false,
    // on by default
    autoopen: true, cmdassist: true, dropped_nopick: true, fireassist: true,
    pickup_stolen: true, pickup_thrown: true,
    bgcolors: true, color: true, customcolors: true, customsymbols: true,
    sparkle: true,
    // autopickup (&flags.pickup) is handled specially (defaults Off)
};

// C ref: options.c set_option's opt_need_redraw cases — toggling one of these
// map-display booleans forces flush_screen(1)/docrt() to redraw the level, so a
// stationary pet or object pile picks up (or drops) its highlight immediately.
const REDRAW_ON_TOGGLE = new Set([
    'hilite_pet', 'hilite_pile', 'showrace', 'color', 'hitpointbar',
    'wizmgender', 'use_inverse', 'perm_invent', 'ascii_map', 'tiled_map',
    'customcolors', 'customsymbols',
]);

// C ref: options.c doset_simple_menu() — the four displayed sections
// (OptS_General..OptS_Status; OptS_Advanced is excluded), each option in
// allopt[] order.  Accelerators are NOT fixed here: process_menu_window /
// tty_end_menu assigns a..z fresh on every page, so a page-2 option starts at
// 'a' again.  See buildSimpleFlat()/paginateSimple().
const SIMPLE_SECTIONS = [
    { name: 'General', items: [
        { name: 'fruit',        kind: 'compound', val: () => fruitStr() },
        { name: 'number_pad',   kind: 'compound', val: () => numberPadStr() },
        { name: 'price_quotes', kind: 'bool',     val: () => boolStr('price_quotes', false) },
    ] },
    { name: 'Behavior', items: [
        { name: 'autodig',               kind: 'bool',     val: () => boolStr('autodig', false) },
        { name: 'autoopen',              kind: 'bool',     val: () => boolStr('autoopen', true) },
        { name: 'autopickup',            kind: 'bool',     val: () => boolStr('autopickup', autopickupOn()) },
        { name: 'autopickup exceptions', kind: 'other',    val: () => currentlySet((game.apelist || []).length) },
        { name: 'autoquiver',            kind: 'bool',     val: () => boolStr('autoquiver', false) },
        { name: 'autounlock',            kind: 'compound', val: autounlock_val },
        { name: 'cmdassist',             kind: 'bool',     val: () => boolStr('cmdassist', true) },
        { name: 'dropped_nopick',        kind: 'bool',     val: () => boolStr('dropped_nopick', true), apsuffix: true },
        { name: 'fireassist',            kind: 'bool',     val: () => boolStr('fireassist', true) },
        { name: 'pickup_stolen',         kind: 'bool',     val: () => boolStr('pickup_stolen', true), apsuffix: true },
        { name: 'pickup_thrown',         kind: 'bool',     val: () => boolStr('pickup_thrown', true), apsuffix: true },
        { name: 'pickup_types',          kind: 'compound', val: () => pickupTypesStr(), apsuffix: true },
        { name: 'pushweapon',            kind: 'bool',     val: () => boolStr('pushweapon', false) },
    ] },
    { name: 'Map', items: [
        { name: 'bgcolors',      kind: 'bool',     val: () => boolStr('bgcolors', true) },
        { name: 'color',         kind: 'bool',     val: () => boolStr('color', true) },
        { name: 'customcolors',  kind: 'bool',     val: () => boolStr('customcolors', true) },
        { name: 'customsymbols', kind: 'bool',     val: () => boolStr('customsymbols', true) },
        { name: 'hilite_pet',    kind: 'bool',     val: () => boolStr('hilite_pet', false) },
        { name: 'hilite_pile',   kind: 'bool',     val: () => boolStr('hilite_pile', false) },
        { name: 'showrace',      kind: 'bool',     val: () => boolStr('showrace', false) },
        { name: 'sparkle',       kind: 'bool',     val: () => boolStr('sparkle', true) },
        { name: 'symset',        kind: 'compound', val: () => symsetStr() },
    ] },
    { name: 'Status', items: [
        { name: 'hitpointbar',             kind: 'bool',     val: () => boolStr('hitpointbar', false) },
        { name: 'menu colors',             kind: 'other',    val: () => `(${(game.menucolors || []).length} currently set)` },
        { name: 'showexp',                 kind: 'bool',     val: () => boolStr('showexp', false) },
        { name: 'status condition fields', kind: 'other',    val: () => `(${count_cond()} currently set)` },
        { name: 'status highlight rules',  kind: 'other',    val: () => `(${count_status_hilites()} currently set)` },
        { name: 'statuslines',             kind: 'compound', val: () => ((game.iflags?.wc2_statuslines | 0) < 3 ? '2' : '3') },
        { name: 'time',                    kind: 'bool',     val: () => boolStr('time', false) },
    ] },
];

// C ref: optlist.h allopt[].descr, shown by options.c:8635-8638.
const SIMPLE_DESCRIPTIONS = {
    fruit: 'name of a fruit you enjoy eating',
    number_pad: 'use the number pad for movement',
    price_quotes: 'display prices you have seen for unidentified objects',
    autodig: 'dig if moving and wielding a digging tool',
    autoopen: 'walking into a door attempts to open it',
    autopickup: 'automatically pick up objects',
    'autopickup exceptions': 'edit autopickup exceptions',
    autoquiver: 'fill empty quiver automatically when firing',
    autounlock: 'action to take when encountering locked door or chest',
    cmdassist: 'give help for errors on direction input',
    dropped_nopick: "don't autopickup dropped items",
    fireassist: 'fire-command tries to be helpful',
    pickup_stolen: 'autopickup stolen items',
    pickup_thrown: 'autopickup thrown items',
    pickup_types: 'types of objects to pick up automatically',
    pushweapon: 'previous weapon goes to secondary slot',
    bgcolors: 'use background color for some map hilighting',
    color: 'use color in map',
    customcolors: 'use custom colors in map',
    customsymbols: 'use custom utf8 symbols in map',
    hilite_pet: 'use highlight for pets',
    hilite_pile: 'highlight piles of items',
    showrace: 'show your character by race rather than role',
    sparkle: 'display sparkly effect when resisting magic',
    symset: 'load a set of display symbols from symbols file',
    hitpointbar: 'show colored bar for hit points',
    'menu colors': 'change colors used in menus',
    showexp: 'show experience points in status line',
    'status condition fields': 'change status condition highlighting',
    'status highlight rules': 'change status line highlighting',
    statuslines: '2 or 3 lines for status display',
    time: 'display game turns in status line',
};

// The storage key a boolean option's value actually lives under, when it
// isn't just game.flags[name].  C ref: options.c set_bool_via_field() &c —
// the same handful of names js/options.js's set_boolean() (options.js:1421)
// redirects to a different field for.  Shared by doset_simple's boolStr
// below and doset()'s full-menu live values so both menus read the one
// place an rc line or a prior toggle actually wrote.
function rawBoolValue(name) {
    game.flags = game.flags || {};
    switch (name) {
    case 'autopickup': return game.flags.pickup;
    case 'fixinv':     return game.flags.invlet_constant;
    case 'ascii_map': return game.iflags?.wc_ascii_map ?? game.flags.ascii_map;
    case 'tiled_map': return game.iflags?.wc_tiled_map ?? game.flags.tiled_map;
    case 'cmdassist':  return game.iflags?.cmdassist;
    case 'altmeta':    return game.iflags?.altmeta;
    case 'autodescribe': return game.iflags?.autodescribe;
    case 'price_quotes': return game.iflags?.pricequotes;
    case 'query_menu': return game.iflags?.query_menu;
    case 'perm_invent': return game.iflags?.perm_invent;
    case 'undo': return game.iflags?.undo;
    case 'mon_movement': return game.a11y?.mon_movement;
    default:
        if (WIZ_IFLAGS_FIELD[name]) {
            const v = game.iflags?.[WIZ_IFLAGS_FIELD[name]];
            return v === undefined ? game.flags[name] : v;
        }
        return game.flags[name];
    }
}

export function booleanOptionValue(name) {
    const value = rawBoolValue(name);
    if (value !== undefined) return !!value;
    const entry = OPT_MENU_ENTRIES.find(e => e.name === name);
    if (entry) return /\[(true|on)\]$/.test(entry.body || entry.text);
    // optlist.h defaults for booleans absent from the tty options menu.
    return name === 'ascii_map' || name === 'guicolor';
}

// Boolean display value: "X" when on, " " when off.  Tracks any toggles made
// during this menu session via game.flags.
function boolStr(name, dflt) {
    let v = rawBoolValue(name);
    if (v === undefined) v = dflt;
    return v ? 'X' : ' ';
}

// C ref: options.c optfn_symset()/optfn_roguesymset() get_val.
function symsetStr(rogue = false) {
    const key = rogue ? 'roguesymset' : 'symset';
    const name = game.flags?.[`${key}_name`] ?? game[key] ?? '';
    let s = name || 'default';
    if (name) {
        if (rogue === rogue_symset()) s += ', active';
        const h = SYMSET_HANDLING[name.toLowerCase()];
        if (!rogue && h) s += `, handler=${h}`;
    }
    return s;
}

// C ref: options.c optfn_fruit() get_val — the live svp.pl_fruit, which
// initoptions()/fruitadd() seeds from the rc's `fruit:` value (jsmain.js) and
// runFruitHandler() replaces when the player retypes it.
function fruitStr() {
    return game.svp?.pl_fruit || 'slime mold';
}

// C ref: options.c optfn_number_pad() get_val — numpadmodes[] indexed off
// gc.Cmd.num_pad / phone_layout / pcHack_compat / swap_yz, which optfn's
// do_set half derives from iflags.num_pad + iflags.num_pad_mode (bit 0 =
// MSDOS/PC-Hack compatibility, bit 1 = phone layout; with num_pad off, a
// nonzero mode means the German y/z swap).
function numberPadStr() {
    const ifl = game.iflags || {};
    const mode = ifl.num_pad_mode | 0;
    if (ifl.num_pad)
        return (mode & 2) ? ((mode & 1) ? '4=on, phone layout, MSDOS compatible'
                                        : '3=on, phone-style layout')
                          : ((mode & 1) ? '2=on, MSDOS compatible' : '1=on');
    return mode ? '-1=off, y & z swapped' : '0=off';
}

function autopickupOn() {
    game.flags = game.flags || {};
    // C ref: optlist.h NHOPTB(autopickup, ..., Off, ...) — the autopickup
    // boolean (&flags.pickup) defaults to Off.  Movement/pickup already treats
    // an unset game.flags.pickup as falsy; match that in the menu display too.
    return game.flags.pickup === undefined ? false : !!game.flags.pickup;
}

// The pickup_types value string: "all" when unrestricted, else the selected
// class symbols in canonical class order (e.g. '$"?+!=/').
function pickupTypesStr() {
    game.flags = game.flags || {};
    const s = game.flags.pickup_types;
    return (s && s.length) ? s : 'all';
}

const OPT_MENU_ENTRIES = [
    {"t":"x","text":" Set what options?","inv":true},
    {"t":"x","text":""},
    {"t":"x","text":"     For a brief explanation of how this works, type '?' to select"},
    {"t":"x","text":"     the next menu choice, then press <enter> or <return>."},
    {"t":"a","a":"?","body":"view help for options menu","kind":"help"},
    {"t":"x","text":"     [To suppress this menu help, toggle off the 'cmdassist' option.]"},
    {"t":"x","text":""},
    {"t":"x","text":" Booleans (selecting will toggle value):","inv":true},
    {"t":"x","text":"     blind                   [false]","name":"blind"},
    {"t":"x","text":"     bones                   [true]","name":"bones"},
    {"t":"x","text":"     deaf                    [false]","name":"deaf"},
    {"t":"x","text":"     legacy                  [true]","name":"legacy"},
    {"t":"x","text":"     news                    [false]","name":"news"},
    {"t":"x","text":"     nudist                  [false]","name":"nudist"},
    {"t":"x","text":"     pauper                  [false]","name":"pauper"},
    {"t":"x","text":"     reroll                  [false]","name":"reroll"},
    {"t":"x","text":"     selectsaved             [true]","name":"selectsaved"},
    {"t":"x","text":"     status_updates          [true]","name":"status_updates"},
    {"t":"x","text":"     tutorial                [true]","name":"tutorial"},
    {"t":"x","text":"     use_darkgray            [true]","name":"use_darkgray"},
    {"t":"x","text":"     use_truecolor           [false]","name":"use_truecolor"},
    {"t":"x","text":"     voices                  [excluded from build]","name":"voices"},
    {"t":"a","a":"a","body":"accessiblemsg           [false]","name":"accessiblemsg","kind":"bool"},
    {"t":"a","a":"a","body":"acoustics               [true]","name":"acoustics","kind":"bool"},
    {"t":"a","a":"b","body":"altmeta                 [false]","name":"altmeta","kind":"bool"},
    {"t":"a","a":"c","body":"armorstatus             [false]","name":"armorstatus","kind":"bool"},
    {"t":"a","a":"d","body":"autodescribe            [true]","name":"autodescribe","kind":"bool"},
    {"t":"a","a":"e","body":"autodig                 [false]","name":"autodig","kind":"bool"},
    {"t":"a","a":"f","body":"autoopen                [true]","name":"autoopen","kind":"bool"},
    {"t":"a","a":"g","body":"autopickup              [false]","name":"autopickup","kind":"bool"},
    {"t":"a","a":"h","body":"autoquiver              [false]","name":"autoquiver","kind":"bool"},
    {"t":"a","a":"i","body":"bgcolors                [on]","name":"bgcolors","kind":"bool"},
    {"t":"a","a":"j","body":"checkpoint              [true]","name":"checkpoint","kind":"bool"},
    {"t":"a","a":"k","body":"cmdassist               [true]","name":"cmdassist","kind":"bool"},
    {"t":"a","a":"l","body":"color                   [true]","name":"color","kind":"bool"},
    {"t":"a","a":"m","body":"confirm                 [true]","name":"confirm","kind":"bool"},
    {"t":"a","a":"n","body":"customcolors            [true]","name":"customcolors","kind":"bool"},
    {"t":"a","a":"o","body":"customsymbols           [true]","name":"customsymbols","kind":"bool"},
    {"t":"a","a":"p","body":"dark_room               [true]","name":"dark_room","kind":"bool"},
    {"t":"a","a":"q","body":"dropped_nopick          [true]","name":"dropped_nopick","kind":"bool"},
    {"t":"a","a":"r","body":"eight_bit_tty           [false]","name":"eight_bit_tty","kind":"bool"},
    {"t":"a","a":"s","body":"extmenu                 [false]","name":"extmenu","kind":"bool"},
    {"t":"a","a":"t","body":"fireassist              [true]","name":"fireassist","kind":"bool"},
    {"t":"a","a":"u","body":"fixinv                  [true]","name":"fixinv","kind":"bool"},
    {"t":"a","a":"v","body":"force_invmenu           [false]","name":"force_invmenu","kind":"bool"},
    {"t":"a","a":"w","body":"goldX                   [false]","name":"goldX","kind":"bool"},
    {"t":"a","a":"a","body":"help                    [true]","name":"help","kind":"bool"},
    {"t":"a","a":"b","body":"herecmd_menu            [false]","name":"herecmd_menu","kind":"bool"},
    {"t":"a","a":"c","body":"hilite_pet              [false]","name":"hilite_pet","kind":"bool"},
    {"t":"a","a":"d","body":"hilite_pile             [false]","name":"hilite_pile","kind":"bool"},
    {"t":"a","a":"e","body":"hitpointbar             [false]","name":"hitpointbar","kind":"bool"},
    {"t":"a","a":"f","body":"idlecheckpoint          [off]","name":"idlecheckpoint","kind":"bool"},
    {"t":"a","a":"g","body":"ignintr                 [false]","name":"ignintr","kind":"bool"},
    {"t":"a","a":"h","body":"implicit_uncursed       [true]","name":"implicit_uncursed","kind":"bool"},
    {"t":"a","a":"i","body":"lit_corridor            [false]","name":"lit_corridor","kind":"bool"},
    {"t":"a","a":"j","body":"lootabc                 [false]","name":"lootabc","kind":"bool"},
    {"t":"a","a":"k","body":"mail                    [true]","name":"mail","kind":"bool"},
    {"t":"a","a":"l","body":"mention_decor           [false]","name":"mention_decor","kind":"bool"},
    {"t":"a","a":"m","body":"mention_map             [false]","name":"mention_map","kind":"bool"},
    {"t":"a","a":"n","body":"mention_walls           [false]","name":"mention_walls","kind":"bool"},
    {"t":"a","a":"o","body":"menu_overlay            [true]","name":"menu_overlay","kind":"bool"},
    {"t":"a","a":"p","body":"menucolors              [false]","name":"menucolors","kind":"bool"},
    {"t":"a","a":"q","body":"mon_movement            [false]","name":"mon_movement","kind":"bool"},
    {"t":"a","a":"r","body":"null                    [true]","name":"null","kind":"bool"},
    {"t":"a","body":"perm_invent             [off]","name":"perm_invent","kind":"bool"},
    {"t":"a","a":"s","body":"pickup_stolen           [true]","name":"pickup_stolen","kind":"bool"},
    {"t":"a","a":"t","body":"pickup_thrown           [true]","name":"pickup_thrown","kind":"bool"},
    {"t":"a","a":"u","body":"price_quotes            [false]","name":"price_quotes","kind":"bool"},
    {"t":"a","a":"v","body":"pushweapon              [false]","name":"pushweapon","kind":"bool"},
    {"t":"a","a":"w","body":"query_menu              [false]","name":"query_menu","kind":"bool"},
    {"t":"a","a":"a","body":"quick_farsight          [false]","name":"quick_farsight","kind":"bool"},
    {"t":"a","a":"b","body":"rest_on_space           [false]","name":"rest_on_space","kind":"bool"},
    {"t":"a","a":"c","body":"safe_pet                [true]","name":"safe_pet","kind":"bool"},
    {"t":"a","a":"d","body":"safe_wait               [true]","name":"safe_wait","kind":"bool"},
    {"t":"a","a":"e","body":"showdamage              [false]","name":"showdamage","kind":"bool"},
    {"t":"a","a":"f","body":"showexp                 [false]","name":"showexp","kind":"bool"},
    {"t":"a","a":"g","body":"showrace                [false]","name":"showrace","kind":"bool"},
    {"t":"a","a":"h","body":"showvers                [false]","name":"showvers","kind":"bool"},
    {"t":"a","a":"i","body":"silent                  [true]","name":"silent","kind":"bool"},
    {"t":"a","a":"j","body":"sortpack                [true]","name":"sortpack","kind":"bool"},
    {"t":"a","a":"k","body":"sounds                  [off]","name":"sounds","kind":"bool"},
    {"t":"a","a":"l","body":"sparkle                 [true]","name":"sparkle","kind":"bool"},
    {"t":"a","a":"m","body":"spot_monsters           [false]","name":"spot_monsters","kind":"bool"},
    {"t":"a","a":"n","body":"standout                [false]","name":"standout","kind":"bool"},
    {"t":"a","a":"o","body":"terrainstatus           [false]","name":"terrainstatus","kind":"bool"},
    {"t":"a","a":"p","body":"time                    [false]","name":"time","kind":"bool"},
    {"t":"a","a":"q","body":"tips                    [true]","name":"tips","kind":"bool"},
    {"t":"a","a":"r","body":"tombstone               [true]","name":"tombstone","kind":"bool"},
    {"t":"a","a":"s","body":"toptenwin               [false]","name":"toptenwin","kind":"bool"},
    {"t":"a","a":"t","body":"travel                  [true]","name":"travel","kind":"bool"},
    {"t":"a","body":"undo                    [true]","name":"undo","kind":"bool"},
    {"t":"a","a":"u","body":"use_inverse             [true]","name":"use_inverse","kind":"bool"},
    {"t":"a","a":"v","body":"verbose                 [true]","name":"verbose","kind":"bool"},
    {"t":"a","a":"w","body":"weaponstatus            [false]","name":"weaponstatus","kind":"bool"},
    {"t":"a","a":"a","body":"whatis_menu             [false]","name":"whatis_menu","kind":"bool"},
    {"t":"a","a":"b","body":"whatis_moveskip         [false]","name":"whatis_moveskip","kind":"bool"},
    {"t":"x","text":""},
    {"t":"x","text":" Compounds (selecting will prompt for new value):","inv":true},
    {"t":"x","text":"     windowtype              [tty]"},
    {"t":"x","text":"     playmode                [normal]","name":"playmode"},
    {"t":"x","text":"     name                    [Septor]","name":"name"},
    {"t":"x","text":"     role                    [Rogue]","name":"role"},
    {"t":"x","text":"     race                    [orc]","name":"race"},
    {"t":"x","text":"     gender                  [male]","name":"gender"},
    {"t":"x","text":"     alignment               [chaotic]","name":"alignment"},
    {"t":"x","text":"     catname                 [(none)]","name":"catname"},
    {"t":"x","text":"     dogname                 [(none)]","name":"dogname"},
    {"t":"x","text":"     horsename               [(none)]","name":"horsename"},
    {"t":"x","text":"     msghistory              [20]","name":"msghistory"},
    {"t":"x","text":"     pettype                 [random]","name":"pettype"},
    {"t":"x","text":"     soundlib                [nosound]"},
    {"t":"a","a":"c","body":"autounlock              [apply-key]","name":"autounlock","kind":"compound"},
    {"t":"a","a":"d","body":"boulder                 [`]","name":"boulder","kind":"compound"},
    {"t":"a","a":"e","body":"crash_email             [unknown]","name":"crash_email","kind":"compound"},
    {"t":"a","a":"f","body":"crash_name              [unknown]","name":"crash_name","kind":"compound"},
    {"t":"a","a":"g","body":"crash_urlmax            [-1]","name":"crash_urlmax","kind":"compound"},
    {"t":"a","a":"h","body":"disclose                [ni na nv ng nc no]","name":"disclose","kind":"compound"},
    {"t":"a","a":"a","body":"fruit                   [slime mold]","name":"fruit","kind":"compound"},
    {"t":"a","a":"b","body":"glyph                   [(to be done)]","name":"glyph","kind":"compound"},
    {"t":"a","a":"c","body":"hilite_status           [(none)]","name":"hilite_status","kind":"compound"},
    {"t":"a","a":"d","body":"menu_headings           [no-color&inverse]","name":"menu_headings","kind":"compound"},
    {"t":"a","a":"e","body":"menu_objsyms            [conditional]","name":"menu_objsyms","kind":"compound"},
    {"t":"a","a":"f","body":"menuinvertmode          [1]","name":"menuinvertmode","kind":"compound"},
    {"t":"a","a":"g","body":"menustyle               [full]","name":"menustyle","kind":"compound"},
    {"t":"a","a":"h","body":"msg_window              [single]","name":"msg_window","kind":"compound"},
    {"t":"a","a":"i","body":"number_pad              [0=off]","name":"number_pad","kind":"compound"},
    {"t":"a","a":"j","body":"packorder               [$\")[%?+!=/(*`0_]","name":"packorder","kind":"compound"},
    {"t":"a","a":"k","body":"paranoid_confirmation   [pray trap swim]","name":"paranoid_confirmation","kind":"compound"},
    {"t":"a","body":"perminv_mode            [none]","name":"perminv_mode","kind":"compound"},
    {"t":"a","a":"l","body":"petattr                 [inverse]","name":"petattr","kind":"compound"},
    {"t":"a","a":"m","body":"pickup_burden           [stressed]","name":"pickup_burden","kind":"compound"},
    {"t":"a","a":"n","body":"pickup_types            [all]","name":"pickup_types","kind":"compound"},
    {"t":"a","a":"o","body":"pile_limit              [5]","name":"pile_limit","kind":"compound"},
    {"t":"a","a":"p","body":"roguesymset             [default]","name":"roguesymset","kind":"compound"},
    {"t":"a","a":"q","body":"runmode                 [run]","name":"runmode","kind":"compound"},
    {"t":"a","a":"r","body":"scores                  [3 top/2 around]","name":"scores","kind":"compound"},
    {"t":"a","a":"s","body":"sortdiscoveries         [by order of discovery within each class]","name":"sortdiscoveries","kind":"compound"},
    {"t":"a","a":"t","body":"sortloot                [loot]","name":"sortloot","kind":"compound"},
    {"t":"a","a":"u","body":"sortvanquished          [t: traditional: by monster level]","name":"sortvanquished","kind":"compound"},
    {"t":"a","a":"v","body":"statushilites           [0 (off: don't highlight status fields)]","name":"statushilites","kind":"compound"},
    {"t":"a","a":"w","body":"statuslines             [2]","name":"statuslines","kind":"compound"},
    {"t":"a","a":"a","body":"suppress_alert          [(none)]","name":"suppress_alert","kind":"compound"},
    {"t":"a","a":"b","body":"symset                  [DECgraphics, active, handler=DEC]","name":"symset","kind":"compound"},
    {"t":"a","a":"c","body":"versinfo                [1: number (5.0.0)]","name":"versinfo","kind":"compound"},
    {"t":"a","a":"d","body":"whatis_coord            [none]","name":"whatis_coord","kind":"compound"},
    {"t":"a","a":"e","body":"whatis_filter           [none]","name":"whatis_filter","kind":"compound"},
    {"t":"x","text":""},
    {"t":"x","text":" Other settings:","inv":true},
    {"t":"a","a":"f","body":"autocompletions         [(0 currently set)]","name":"autocompletions","kind":"other"},
    {"t":"a","a":"g","body":"autopickup exceptions   [(0 currently set)]","name":"autopickup exceptions","kind":"other"},
    {"t":"a","a":"h","body":"bind keys               [(0 currently set)]","name":"bind keys","kind":"other"},
    {"t":"a","a":"i","body":"menu colors             [(0 currently set)]","name":"menu colors","kind":"other"},
    {"t":"a","a":"j","body":"message types           [(0 currently set)]","name":"message types","kind":"other"},
    {"t":"a","a":"k","body":"status condition fields [(16 currently set)]","name":"status condition fields","kind":"other"},
    {"t":"a","a":"l","body":"status highlight rules  [(0 currently set)]","name":"status highlight rules","kind":"other"},
];

// C ref: options.c doset() — allopt[] rows whose setwhere is set_wizonly or
// set_wiznofuz are skipped entirely in a normal game (`endpass = wizard ?
// set_wiznofuz : set_in_game`, plus the two explicit `continue`s), so in
// wizard/debug mode ten extra modifiable booleans join the list in allopt[]'s
// alphabetical order.  Second field = the option this one sorts in front of
// (null = after the last boolean, i.e. just before the "Compounds" heading).
const WIZ_ONLY_BOOLS = [
    ['debug_hunger', 'dropped_nopick'],
    ['debug_mongen', 'dropped_nopick'],
    ['debug_overwrite_stairs', 'dropped_nopick'],
    ['menu_tab_sep', 'menucolors'],
    ['monpolycontrol', 'null'],
    ['montelecontrol', 'null'],
    ['sanity_check', 'showdamage'],
    ['travel_debug', 'undo'],
    ['wizmgender', null],
    ['wizweight', null],
];

// C: optlist.h NHOPTB bp column for the wizard-only booleans -- the iflags.*
// field behind each option (same storage as options.js set_boolean()).
const WIZ_IFLAGS_FIELD = {
    debug_hunger: 'debug_hunger', debug_mongen: 'debug_mongen',
    debug_overwrite_stairs: 'debug_overwrite_stairs',
    menu_tab_sep: 'menu_tab_sep', monpolycontrol: 'mon_polycontrol',
    montelecontrol: 'mon_telecontrol', sanity_check: 'sanity_check',
    travel_debug: 'trav_debug', wizmgender: 'wizmgender', wizweight: 'wizweight',
};

// C: optlist.h `has_handler` compounds that doset() dispatches through
// optfn(do_handler); the handler lives in options.js.
const FULL_MENU_HANDLERS = {
    align_message: 'handler_align_misc', align_status: 'handler_align_misc',
    disclose: 'handler_disclose', menu_headings: 'handler_menu_headings',
    menustyle: 'handler_menustyle', msg_window: 'handler_msg_window',
    perminv_mode: 'handler_perminv_mode', petattr: 'handler_petattr',
    pickup_burden: 'handler_pickup_burden', runmode: 'handler_runmode',
    sortloot: 'handler_sortloot', versinfo: 'handler_versinfo',
    whatis_coord: 'handler_whatis_coord', whatis_filter: 'handler_whatis_filter',
    windowborders: 'handler_windowborders', menu_objsyms: 'handler_menu_objsyms',
    paranoid_confirmation: 'handler_paranoid_confirmation',
    msgtype: 'handler_msgtype', 'message types': 'handler_msgtype',
};

// doset()'s fmtstr_doset is "%s%-*s [%s]" with the width from
// longest_option_name(), 23 for this build ("status condition fields").
function fmtOptBody(name, value) { return name.padEnd(NAMEW, ' ') + ` [${value}]`; }

function flagStr(name, dflt) {
    const v = game.flags?.[name];
    return (v === undefined || v === null || v === '') ? dflt : String(v);
}

// C ref: options.c the per-option `get_val` arms.  Each entry answers what the
// menu's "[...]" shows for one compound/other option in THIS game; anything not
// listed keeps the value baked into OPT_MENU_ENTRIES (which is already the
// build default).
const OPT_VALUE = {
    // optfn_playmode(): wizard -> "debug", discover -> "explore", else "normal"
    playmode: () => (game.flags?.debug ? 'debug'
                     : game.flags?.explore ? 'explore' : 'normal'),
    name: () => game.plname || '',
    role: () => game.urole?.name?.m || '',
    race: () => game.urace?.noun || '',
    gender: () => (game.flags?.female ? 'female' : 'male'),
    alignment: () => ({ 1: 'lawful', 0: 'neutral', '-1': 'chaotic' })[game.u?.ualign?.type] || 'neutral',
    catname: () => flagStr('catname', '(none)'),
    dogname: () => flagStr('dogname', '(none)'),
    horsename: () => flagStr('horsename', '(none)'),
    // optfn_msghistory(): "%u" of iflags.msg_history (default 20).
    msghistory: () => String(game.iflags?.msg_history ?? 20),
    // optfn_pettype(): gp.preferred_pet 'c'/'d'/'h'/'n', else "random".
    pettype: () => ({ c: 'cat', d: 'dog', h: 'horse', n: 'none' })[game.preferred_pet] || 'random',
    fruit: () => fruitStr(),
    perminv_mode: () => {
        const mode = game.iflags?.perminv_mode ?? 0;
        let text = PERMINV_MODE_DESCR[mode] || PERMINV_MODE_DESCR[0];
        if (mode && !game.iflags?.perm_invent)
            text = mode === 8 ? text.replace(' currently', '') + ' (Off)'
                              : text.replace(' inventory', ' invent') + " ('perm_invent' is Off)";
        return text;
    },
    versinfo: () => {
        const bits = game.flags?.versinfo ?? 1;
        const names = [bits & 2 && 'name', bits & 4 && 'branch', bits & 1 && 'number'].filter(Boolean);
        return `${bits}: ${names.join('+')} (${status_version_str(false)})`;
    },
    number_pad: () => numberPadStr(),
    autounlock: autounlock_val,
    symset: () => symsetStr(),
    roguesymset: () => symsetStr(true),
    // C ref: options.c:4151-4157 and hack.h FEATURE_NOTICE_VER_*.
    suppress_alert: () => {
        const v = game.flags?.suppress_alert || 0;
        return v ? `${v >>> 24}.${(v >>> 16) & 255}.${(v >>> 8) & 255}` : '(none)';
    },
    pickup_types: () => pickupTypesStr(),
    // optfn_msg_window(): iflags.prevmsg_window s/c/f, anything else reversed.
    msg_window: () => ({ s: 'single', c: 'combination', f: 'full' }
        [lowFirst(game.iflags?.prevmsg_window, 's')] || 'reversed'),
    // optfn_menustyle(): menutype[flags.menu_style][0]; 'n' means traditional.
    menustyle: () => ({ n: 'traditional', t: 'traditional', c: 'combination',
                        f: 'full', p: 'partial' }[lowFirst(game.flags?.menustyle, 'f')] || 'full'),
    // optfn_runmode(): runmodes[flags.runmode].
    runmode: () => flagStr('runmode', 'run'),
    // optfn_pickup_burden(): burdentype[flags.pickup_burden].
    pickup_burden: () => pickupBurdenStr(),
    scores: scores_val,
    // optfn_sortloot(): sortltype[] entry whose first letter matches.
    sortloot: () => ({ n: 'none', l: 'loot', f: 'full' }[lowFirst(game.flags?.sortloot, 'l')] || 'loot'),
    // optfn_sortdiscoveries() get_val: get_sortdisco() (o_init.c).
    sortdiscoveries: () => get_sortdisco('', false),
    // optfn_statushilites() get_val.
    statushilites: () => {
        const d = game.iflags?.hilite_delta | 0;
        return d ? `${d} (on: highlight status for ${d} turns)`
                 : "0 (off: don't highlight status fields)";
    },
    statuslines: () => ((game.iflags?.wc2_statuslines | 0) < 3 ? '2' : '3'),
    pile_limit: () => String(game.flags?.pile_limit ?? 5),
    // optfn_menu_headings()/optfn_menu_objsyms() get_val: color_attr_to_str(&iflags.menu_headings) / objsymvals[iflags.menuobjsyms].nam.
    menu_headings: () => color_attr_to_str(game.iflags?.menu_headings || { attr: 7, color: 8 }).replace(/ /g, '-'),
    menu_objsyms: () => ['none', 'headers', 'entries', 'both', 'conditional', 'one-or-other'][game.iflags?.menuobjsyms ?? 4],
    // optfn_paranoid_confirmation() get_val: flags.paranoia_bits (default PRAY|SWIM|TRAP).
    paranoid_confirmation: () => paranoid_confirmation_val(game.flags?.paranoia_bits ?? 0x0c20,
                                                            !!(game.flags?.debug || game.wizard)),
    // optfn_hilite_status() get_val.
    hilite_status: () => (count_status_hilites() ? '(see "status highlight rules" below)' : '(none)'),
    menuinvertmode: () => String(game.iflags?.menuinvertmode ?? 1),
    // optfn_whatis_coord()/optfn_whatis_filter() get_val.
    whatis_coord: () => ({ m: 'map', c: 'compass', f: 'full compass', s: 'screen' }
        [game.iflags?.getpos_coords] || 'none'),
    whatis_filter: () => ({ 1: 'view', 2: 'area' }[game.iflags?.getloc_filter] || 'none'),
    // optfn_disclose() get_val: each flags.end_disclose[] setting followed by
    // its disclosure_options[] letter, space separated.
    disclose: () => {
        const letters = 'iavgco';
        const end = game.flags?.end_disclose || letters.split('').map(() => 'n');
        return letters.split('').map((c, i) => `${end[i] || 'n'}${c}`).join(' ');
    },
    // optfn_packorder() get_val: oc_to_str(flags.inv_order).
    packorder: () => (game.flags?.inv_order || DEF_INV_ORDER_OC)
        .map((oc) => OC_SYMS[oc] || '').join(''),
    // optfn_boulder() get_val: the override symbol, else the ROCK class symbol.
    boulder: () => flagStr('boulder', '`'),
    // The "Other settings:" rows all read "(N currently set)".
    autocompletions: () => currentlySet((game.autocomplete || []).length),
    'autopickup exceptions': () => currentlySet((game.apelist || []).length),
    'bind keys': () => currentlySet(hooks.count_bind_keys()),
    'menu colors': () => currentlySet((game.menucolors || []).length),
    'message types': () => currentlySet((game.msgtypes || []).length),
    'status condition fields': () => currentlySet(count_cond()),
    'status highlight rules': () => currentlySet(count_status_hilites()),
};

function currentlySet(n) { return `(${n} currently set)`; }
function lowFirst(v, dflt) {
    const s = (v === undefined || v === null || v === '') ? dflt : String(v);
    return s[0].toLowerCase();
}
// C ref: options.c burdentype[] indexed by flags.pickup_burden; the rc parser
// keeps the typed word, so map either form.
const BURDENTYPE = ['unencumbered', 'burdened', 'stressed', 'strained',
                    'overtaxed', 'overloaded'];
function pickupBurdenStr() {
    const v = game.flags?.pickup_burden;
    if (typeof v === 'number') return BURDENTYPE[v] || 'stressed';
    if (!v) return 'stressed';
    const idx = { u: 0, b: 1, s: 2, n: 3, o: 4, t: 4, l: 5 }[String(v)[0].toLowerCase()];
    return BURDENTYPE[idx ?? 2];
}
// C ref: options.c def_inv_order[] + drawing.c def_oc_syms[].sym.
const DEF_INV_ORDER_OC = [12, 5, 2, 3, 7, 9, 10, 8, 4, 11, 6, 13, 14, 15, 16];
const OC_SYMS = ['\0', ']', ')', '[', '=', '"', '(', '%', '!', '?',
                 '+', '/', '$', '*', '`', '0', '_', '.'];

// Build doset()'s live entry list: the baked skeleton plus wizard-only
// booleans, with every bracketed value refreshed from this game's state and
// fresh per-page a..z/A..Z accelerators (tty_end_menu() assigns them at
// display time, so inserting entries renumbers everything after them).
function buildFullEntries(skiphelp = false) {
    const list = OPT_MENU_ENTRIES.map((e) => ({ ...e }));
    // C ref: options.c doset() `skiphelp = !iflags.cmdassist` — without it the
    // five helptext rows (two lines, the '?' choice, the cmdassist note and the
    // blank after it) are never added; they are rows 2..6 of the skeleton.
    if (skiphelp) list.splice(2, 5);
    if (game.flags?.debug) {
        const compoundsAt = () =>
            list.findIndex((e) => e.t === 'x' && e.inv && /^ Compounds/.test(e.text));
        for (const [name, before] of WIZ_ONLY_BOOLS) {
            const idx = before ? list.findIndex((e) => e.name === before)
                               : compoundsAt() - 1;
            if (idx >= 0) list.splice(idx, 0, { t: 'a', name, kind: 'bool',
                                                body: fmtOptBody(name, 'false') });
        }
    }
    for (const e of list) {
        const live = e.name && OPT_VALUE[e.name];
        if (!live) continue;
        const body = fmtOptBody(e.name, live());
        if (e.t === 'a') e.body = body;
        else e.text = '     ' + body;
    }
    // C ref: options.c doset() — with iflags.menu_tab_sep, fmtstr_doset is
    // "%s%s\t[%s]" (no name padding) and the non-selectable Booleans lose their
    // 4-space indent.  The raw tab is dropped by the capture but still advances
    // the cursor one column, so render a single space (see the simple menu).
    if (game.iflags?.menu_tab_sep) {
        let inBooleans = false;
        for (const e of list) {
            if (e.t === 'x' && e.inv) inBooleans = /^ Booleans/.test(e.text);
            const src = e.t === 'a' ? e.body : e.text;
            const m = e.t === 'a' || (e.t === 'x' && !e.inv)
                ? /^ *(\S.*?) +(\[.*)$/.exec(src || '') : null;
            if (!m) continue;
            const body = `${m[1]} ${m[2]}`;
            if (e.t === 'a') e.body = body;
            else e.text = (inBooleans ? ' ' : '     ') + body;
        }
    }
    // tty_end_menu(): menu_ch resets to 'a' on every page and only advances
    // for selectable items that have no explicit selector (the '?' help row).
    let menu_ch = 'a';
    for (let i = 0; i < list.length; i++) {
        if (i % PER_PAGE === 0) menu_ch = 'a';
        const e = list[i];
        if (e.t !== 'a' || e.kind === 'help') continue;
        e.a = menu_ch;
        menu_ch = nextMenuCh(menu_ch);
    }
    return list;
}

// "Autopickup what?" object-class menu (options.c oc_to_str()/wildcard menu used
// by the pickup_types handler).  Each item: accelerator, class symbol, label.
// Both the accelerator letter and the class symbol toggle the item.
const PICKUP_CLASSES = [
    {a:'a', sym:'$', label:'pile of coins'},
    {a:'b', sym:'"', label:'amulet'},
    {a:'c', sym:')', label:'weapon'},
    {a:'d', sym:'[', label:'suit or piece of armor'},
    {a:'e', sym:'%', label:'piece of food'},
    {a:'f', sym:'?', label:'scroll'},
    {a:'g', sym:'+', label:'spellbook'},
    {a:'h', sym:'!', label:'potion'},
    {a:'i', sym:'=', label:'ring'},
    {a:'j', sym:'/', label:'wand'},
    {a:'k', sym:'(', label:'useful item (pick-axe, key, lamp...)'},
    {a:'l', sym:'*', label:'gem or rock'},
    {a:'m', sym:'`', label:'boulder or statue'},
    {a:'n', sym:'0', label:'iron ball'},
    {a:'o', sym:'_', label:'iron chain'},
];
const WIZARD_PICKUP_CLASSES = [...PICKUP_CLASSES,
    {a:'p', sym:'.', label:'splash of venom'}];
// C ref: options.c optfn_pickup_types(): choose_classes_menu() gets `ocl` = oc_to_str(flags.inv_order)
// (so packorder reorders the menu and the selectors are assigned by position), plus VENOM_SYM
// only in wizard mode.
function pickupClasses() {
    const order = (game.flags?.inv_order || DEF_INV_ORDER_OC).map((oc) => OC_SYMS[oc]).filter(Boolean);
    if (game.flags?.debug && !order.includes('.')) order.push('.');
    return order.map((sym, i) => ({
        a: String.fromCharCode(97 + i), sym,
        label: WIZARD_PICKUP_CLASSES.find((c) => c.sym === sym)?.label ?? sym,
    }));
}

// OPT_MENU_ENTRIES's bracketed value for every plain-boolean line (both the
// non-modifiable "Booleans" list and the a..z-accelerated ones) is a snapshot
// baked from ONE authoring game (name Septor, role Rogue, race orc, legacy
// and tutorial both explicitly on) — see the module comment.  A boolean whose
// value that authoring run happened to share with a true optlist.h default is
// still right for any other run today; one it set non-default (legacy,
// tutorial — and anything a different session's own rc/menu touches) is not.
// Recompute the bracket from this run's actual game.flags/iflags (falling
// back to the baked word when this run never touched the option), reusing
// rawBoolValue so both this and doset_simple's boolStr read the identical
// storage location per name.  Rewrites a trailing "[true]"/"[false]",
// "[on]"/"[off]" or the Term_Build pair "[included]"/"[excluded from build]"
// (options.c term_for_boolean()).
function liveOptValue(name, bakedText) {
    const m = bakedText.match(/\[(true|false|on|off|included|excluded from build)\]\s*$/);
    if (!m) return { text: bakedText, on: null };
    const [onWord, offWord] = (m[1] === 'true' || m[1] === 'false') ? ['true', 'false']
        : (m[1] === 'on' || m[1] === 'off') ? ['on', 'off']
        : ['included', 'excluded from build'];
    const bakedOn = (m[1] === onWord);
    let v = name ? rawBoolValue(name) : undefined;
    if (v === undefined) v = bakedOn;
    const word = v ? onWord : offWord;
    const text = bakedText.slice(0, m.index) + `[${word}]` + bakedText.slice(m.index + m[0].length);
    return { text, on: !!v };
}

function disp() { return game.nhDisplay; }

// Clear a row from `from` to end of line.
function clearRow(d, from, row) {
    for (let c = from; c < COLS; c++) d.setCell(c, row, ' ', NO_COLOR, 0);
}

// Render a single full-screen options-menu page (offx == 0).
// `entries` is the flat menu list; `page` is the 0-based page index;
// `npages` the page count; `selected` is a Set of entry indices.
function renderOptionsPage(entries, page, npages, selected, counts = null, plus = null) {
    const d = disp();
    if (!d) return { row: 0 };
    d.clearScreen();
    const start = page * PER_PAGE;
    const end = Math.min(start + PER_PAGE, entries.length);
    let r = 0;
    for (let i = start; i < end; i++, r++) {
        clearRow(d, 0, r);
        const e = entries[i];
        if (e.t === 'x') {
            // Verbatim line; headings/title carry ATR_INVERSE on the text only
            // (the leading space stays plain — C draws the inversion over the
            // option text via menu_headings = no-color&inverse).
            const text = e.name ? liveOptValue(e.name, e.text).text : e.text;
            if (text) {
                const lead = text.match(/^ */)[0].length;
                d.putstr(0, r, text.slice(0, lead), NO_COLOR, 0);
                if (e.inv)
                    d.putstr(lead, r, text.slice(lead), menuHeadColor(), menuHeadAttr());
                else
                    paintMenuLine(d, 1, r, { text: text.slice(1) }, true);
            }
        } else {
            // Selectable: " <accel> <-|+> <body>" at col 0 (leading space + text
            // at col 1).  '?' help item is never selectable-marked here.
            // C ref: wintty.c set_item_state() repaints a toggled item '+' (or '#') in
            // place, but a full page paint (process_menu_window) shows a selected
            // item as '*' (or '#').
            const mark = selected.has(i) ? (counts?.has(i) ? '#' : plus?.has(i) ? '+' : '*') : '-';
            const body = e.kind === 'bool' ? liveOptValue(e.name, e.body).text : e.body;
            /* wintty.c process_menu_window(): ++curx < cols stops before the last column */
            d.putstr(0, r, ' ', NO_COLOR, 0);
            paintMenuLine(d, 1, r,
                { text: `${e.a} ${mark} ${body}`.slice(0, 78) }, true);
        }
    }
    // Page footer (morestr): "(N of M)" with no trailing space when paged,
    // "(end) " (trailing space) on a single page.  Cursor is placed one past
    // the full footer string.  C ref: process_menu_window().
    clearRow(d, 0, r);
    const morestr = npages > 1 ? `(${page + 1} of ${npages})` : '(end) ';
    d.putstr(1, r, morestr, NO_COLOR, 0);
    d.setCursor(1 + morestr.length, r);
    return { row: r };
}

// Build the "Autopickup what?" object-class menu line list, in tty display
// order (prompt, blank, class rows, blank, "All classes", note, toggle-hint).
// C ref: windows.c choose_classes_menu() — the trailing hint line depends on
// flags.pickup ("Toggle off ... to not pick up anything." when autopickup is
// on, else "Toggle on ... to automatically pick these things up.").
function buildPickupLines(selected, preselected, counts) {
    const lines = [];
    lines.push({ text: 'Autopickup what?', inv: true });
    lines.push({ text: '' });
    for (const cls of pickupClasses()) {
        const mark = selected.has(cls.a)
            ? (counts?.has(cls.a) ? '#' : preselected.has(cls.a) ? '*' : '+') : '-';
        lines.push({ text: `${cls.a} ${mark} ${cls.sym}  ${cls.label}` });
    }
    lines.push({ text: '' });
    lines.push({ text: `A ${selected.has('A') ? (counts?.has('A') ? '#' : '+') : '-'}    All classes of objects` });
    lines.push({ text: 'Note: when no choices are selected, "all" is implied.' });
    lines.push({ text: autopickupOn()
        ? "Toggle off 'autopickup' to not pick up anything."
        : "Toggle on 'autopickup' to automatically pick these things up." });
    return lines;
}

// C ref: wintty.c tty_end_menu() + tty_display_nhwindow() — a menu window's
// overlay column is  offx = max(10, COLNO - maxcol - 1)  where maxcol is the
// widest item (strlen+2, "extra space at beg & end") or the "(end) " morestr.
// offx == 10, a full-height menu (maxrow >= rows), or !menu_overlay all force
// full-screen (offx 0).  The pickup menu's width — and thus its column — grows
// when the longer "Toggle on ..." hint is shown (autopickup off), shifting the
// overlay left from col 25 (offx 24) to col 17 (offx 16).
function pickupMenuOffx(lines) {
    let maxcol = '(end) '.length;
    for (const l of lines) { const len = l.text.length + 2; if (len > maxcol) maxcol = len; }
    let offx = Math.max(10, 80 - maxcol - 1);
    if (offx < 0) offx = 0;
    const overlay = game.flags?.menu_overlay ?? game.iflags?.menu_overlay;
    if (offx === 10 || (lines.length + 1) >= 24 || overlay === false) offx = 0;
    return offx;
}

// Render the centered "Autopickup what?" object-class menu (offx > 0 overlay).
function renderPickupMenu(selected, preselected, searchBlankTop, blankStatus, counts) {
    const d = disp();
    if (!d) return;
    const lines = buildPickupLines(selected, preselected, counts);
    const offx = pickupMenuOffx(lines);
    const morestr = '(end) ';
    // Parent dismissal restores the map. A preceding pline/More can have
    // republished status, which the child menu then leaves intact.
    if (blankStatus || offx === 0) d.clearScreen();
    else for (let r = 0; r < 22; r++) clearRow(d, 0, r);
    if (offx !== 0) {   // offx 0: process_menu_window() term_clear_screen()
        render_map_to_grid();
        if (blankStatus) blank_status_rows(d);
    }
    for (let r = 0; r < lines.length; r++) {
        clearRow(d, offx, r);
        const l = lines[r];
        if (l.text)
            paintMenuLine(d, offx + 1, r, {
                text: l.text, header: l.inv,
                color: l.inv ? menuHeadColor() : NO_COLOR,
                attr: l.inv ? menuHeadAttr() : 0,
            }, true);
    }
    if (searchBlankTop) clearRow(d, 0, 0);
    const footRow = lines.length;
    clearRow(d, offx, footRow);
    d.putstr(offx + 1, footRow, morestr, NO_COLOR, 0);
    d.setCursor(offx + 1 + morestr.length, footRow);
}

// PICK_ANY object-class menu for pickup_types.  Returns the set of selected
// class symbols (or 'all' when none / 'A' chosen), or null on ESC cancel.
async function pickupTypesMenu(blankStatus) {
    // offx is computed per-render from the menu width (see pickupMenuOffx).
    // C ref: windows.c:1696-1704 — preserve the current pickup class choices.
    const selected = new Set(pickupClasses()
        .filter(cls => (game.flags?.pickup_types || '').includes(cls.sym))
        .map(cls => cls.a));
    const preselected = new Set(selected);
    let searchBlankTop = false;
    const byAccel = new Map(pickupClasses().map(c => [c.a, c]));
    const menuClasses = [...pickupClasses(),
        { a: 'A', sym: ' ', label: 'All classes of objects' }];
    const bySym = new Map(pickupClasses().map(c => [c.sym, c]));
    // C ref: wintty.c process_menu_window() count prefix and toggle_menu_curr(): digits
    // build a count, a selection made under a count records it (marker '#'), and
    // ESC while counting only abandons the count.
    const counts = new Map();
    let counting = false, count = 0, resetCount = true;
    const toggle = (cls) => {
        if (selected.has(cls.a)) {
            if (counting && count > 0) counts.set(cls.a, count);
            else { selected.delete(cls.a); counts.delete(cls.a); }
        } else if (counting && count > 0) {
            counts.set(cls.a, count);
            selected.add(cls.a);
        } else if (!counting) selected.add(cls.a);
        preselected.delete(cls.a);
    };
    for (;;) {
        if (resetCount) { counting = false; count = 0; } else resetCount = true;
        renderPickupMenu(selected, preselected, searchBlankTop, blankStatus, counts);
        game._modal_screen = 'optmenu';
        const c = await nhgetch();
        delete game._modal_screen;
        const ch = String.fromCharCode(c);
        // C ref: wintty.c process_menu_window() — xwaitforspace(resp) swallows
        // any key outside resp (this page's selectors, group accelerators,
        // " 0123456789\033\n\r", mapped and default menu commands), so an
        // invalid key never reaches the switch and leaves a pending count alone.
        const isGroupAccel = bySym.has(ch);
        if (!(byAccel.has(ch) || ch === 'A' || isGroupAccel || ' \r\n\x1b'.includes(ch)
              || (ch >= '0' && ch <= '9') || OPTS.default_menu_cmds.includes(ch)
              || OPTS.mapped_menu_cmds().includes(ch))) {
            resetCount = false;
            continue;
        }
        // '0' is also the iron ball class: "if (!counting && strchr(gacc, morc))
        // goto group_accel" ahead of the count digits.
        if (ch >= '0' && ch <= '9' && !(!counting && isGroupAccel)) {
            count = count * 10 + (c - 48);
            if (count) counting = true;
            resetCount = false;
            continue;
        }
        if (c === 27) game._dismissMore = 1;       // xwaitforspace(): ESC leaves dismiss_more == 1
        if (c === 27 && counting) continue;        // ESC while counting: stop the count only
        if (c === 27) return null;                 // ESC: cancel
        if (c === 13 || c === 10 || ch === ' ') break; // confirm
        if (ch === ':') {
            // C ref: wintty.c process_menu_window(), MENU_SEARCH.
            const { hooked_tty_getlin, pmatchi } = await import('./extcmd-handlers.js');
            const reply = await hooked_tty_getlin('Search for:', null);
            searchBlankTop = true;
            if (!reply || reply[0] === '\x1b') continue;
            for (const cls of menuClasses) {
                if (!pmatchi(`*${reply}*`, `${cls.a} - ${cls.sym}  ${cls.label}`)) continue;
                toggle(cls);
            }
            continue;
        }
        if (ch === 'A') {
            toggle(menuClasses[menuClasses.length - 1]);
            continue;
        }
        // C ref: process_menu_window(): an explicit selector letter wins, then a
        // mapped menu command (so '.' selects all even though '.' is also the
        // group accelerator of the "splash of venom" class), then group accelerators.
        const cls = byAccel.get(ch);
        if (cls) {
            toggle(cls);
            continue;
        }
        // C ref: wintty.c:1650-1698; windows.c:1562,1715 — bulk changes
        // obey the All classes entry's SKIPINVERT flag.
        if (![',', '.', '\\', '-', '~', '@'].includes(ch) && bySym.get(ch)) {
            // C ref: wintty.c invert_all_on_page(acc, count): a group accelerator INVERTS its
            // items; a pending count is only recorded when the item becomes selected.
            const gc = bySym.get(ch);
            if (selected.has(gc.a)) { selected.delete(gc.a); counts.delete(gc.a); }
            else {
                selected.add(gc.a);
                if (counting && count > 0) counts.set(gc.a, count);
            }
            preselected.delete(gc.a);
            continue;
        }
        if ([',', '.', '\\', '-', '~', '@'].includes(ch)) {
            for (const cls of menuClasses) {
                const wasSelected = selected.has(cls.a);
                const mode = game.iflags?.menuinvertmode ?? 1;
                if (cls.a === 'A' && (mode === 2 || (mode === 1 && !wasSelected)))
                    continue;
                const nowSelected = ch === ',' || ch === '.' ? true
                    : ch === '\\' || ch === '-' ? false : !wasSelected;
                if (wasSelected === nowSelected) continue;
                if (nowSelected) selected.add(cls.a);
                else selected.delete(cls.a);
                counts.delete(cls.a); // invert_all_on_page(count -1)/unset: curr->count = -1
                preselected.delete(cls.a);
            }
        }
    }
    if (selected.has('A') || selected.size === 0) return 'all';
    return new Set(selected);
}

// Run the "Autopickup what?" menu and commit the result into
// game.flags.pickup_types as the canonical class-symbol string ('' = all).
// C ref: optfn_pickup_types() do_handler path.
async function runPickupTypesHandler() {
    game.flags = game.flags || {};
    // tty_display_nhwindow pages the previous message before the class menu.
    // It may be a toggle confirmation or a monster noticed on menu dismissal.
    const blankStatus = !game._toplin;
    if (game._toplin && !game._winStop) {
        await topl_more();
        game._toplin = 0;
        game._pending_message = '';
    }
    // C ref: options.c optfn_pickup_types() do_set via handler_pickup_types():
    // menustyle Traditional/Combination prompt with getlin() first; only 'm' (or
    // any other menustyle) goes on to choose_classes_menu().
    const { menu_style } = await import('./pickup.js');
    const ms = menu_style();
    if (ms === MENU_TRADITIONAL || ms === MENU_COMBINATION) {
        const tbuf = game.flags.pickup_types || '';
        const ocl = (game.flags.inv_order || DEF_INV_ORDER_OC).map((oc) => OC_SYMS[oc] || '').join('');
        let useMenu = false;
        await runOptionsHandler(async () => {
            const qbuf = `New pickup_types: [${ocl} am] (${tbuf || 'all'})`;
            const abuf = await OPT_MENU_DRIVER.getlin(qbuf);
            const wasspace = abuf[0] === ' '; /* before mungspaces */
            let op = mungspaces(abuf);
            if (wasspace && !op) {
                /* one or more spaces will remove old value */
            } else if (!op || op[0] === '\x1b') {
                op = tbuf; /* restore */
            } else if (op[0] === 'm') {
                useMenu = true;
                return;
            }
            game.flags.pickup_types = '';
            let i = 0;
            while (op[i] === ' ') i++;
            if (op[i] !== 'a' && op[i] !== 'A') {
                let bad = false, out = '';
                for (; i < op.length; i++) {
                    if (OC_SYMS.indexOf(op[i], 1) > 0 && !out.includes(op[i])) out += op[i];
                    else bad = true;
                }
                game.flags.pickup_types = out;
                /* C prints `op` after the scan loop advanced it past the end: always empty. */
                if (bad) await OPT_MENU_DRIVER.error("Unknown pickup_types parameter ''");
            }
        });
        if (!useMenu) return;
    }
    const result = await pickupTypesMenu(blankStatus);
    if (result === null) return;          // ESC: leave value unchanged
    if (result === 'all') {
        game.flags.pickup_types = '';
    } else {
        const syms = pickupClasses().filter(c => result.has(c.a)).map(c => c.sym).join('');
        game.flags.pickup_types = syms;
    }
}

// Run the fruit compound option: a `compound`-without-handler entry, so
// doset_simple_menu() prompts "Set %s to what?" via getlin() and passes the
// answer back through parseoptions ("fruit:mango").  C ref: options.c
// doset_simple_menu() lines 8663-8683.
//
// Before the top-line getlin prompt is drawn, the full-screen "Options" menu is
// torn down and the map is restored (tty repaints the glyph/map window); the
// status line is NOT repainted here (bot() is not called), so it stays blank
// until the menu fully exits.  We reproduce that: clear the menu, redraw just
// the map rows from the current glyph buffer (no dungeon RNG, no state change),
// blank the status rows, then run getlin() over the top line.
async function runFruitHandler() {
    const d = disp();
    if (d?.setCell) {
        d.clearScreen();
        render_map_to_grid();
        // The getlin-over-menu redraw restores the map only; the status window
        // is left blank (see step-237 capture: rows 22-23 are empty).
        blank_status_rows(d);
    }
    const { hooked_tty_getlin } = await import('./extcmd-handlers.js');
    const ans = await hooked_tty_getlin('Set fruit to what?', null);
    // C ref: optfn_fruit() do_set: string_for_opt(opts, FALSE) yields the empty
    // string for "fruit:" and the option returns optn_err, keeping the old fruit.
    if (ans !== '\x1b' && ans !== '') {
        // parseoptions("fruit:<name>") -> optfn_fruit() do_set: mungspaces,
        // sanitize_name, store in svp.pl_fruit (empty -> "slime mold"), then
        // fruitadd() registers the named fruit.  doset_simple() runs with
        // give_opt_msg FALSE, so C prints no "Fruit is now ..." line here.
        const { set_pl_fruit } = await import('./options.js');
        set_pl_fruit(ans);
    }
}

// C ref: windows.c select_menu() dismisses under bot_disabled, with a full
// menu's docrt()+flush_screen() completed before any option is changed.
async function dismissOptionsMenu() {
    const { dismiss_invent_screen } = await import('./invent.js');
    const wasDisabled = game.bot_disabled;
    game.bot_disabled = true;
    game._modal_screen = 'optmenu';
    game._menuOffx = 0;
    try {
        await dismiss_invent_screen();
    } finally {
        game.bot_disabled = wasDisabled;
    }
}

// C ref: options.c do_handler runs after tty dismisses the parent menu.  The
// handler's menus are windows.js select_menu() calls; menu_ctx tells them the
// parent menu's docrt() left the status window blank.
export async function runOptionsHandler(handler, { pageAtEnd = true } = {}) {
    const { hooked_tty_getlin } = await import('./extcmd-handlers.js');
    // The status window stays blank only until the next bot(): the full menu's
    // "toggled" plines (and an earlier handler's messages) repaint it.
    let blankStatus = !game._optStatusPainted;
    // tty_display_nhwindow(WIN_MESSAGE) returns early on WIN_CANCELLED (==
    // WIN_STOP, set by an ESC'd --More--), so no more() is raised then.
    if ((game._toplin === 1 || game._yn_need_more) && !game._winStop) {
        await topl_more();
        blankStatus = false; // the --More-- repainted the status window
    }
    game._pending_message = '';
    game._toplin = 0;
    game._yn_need_more = false;
    // select_menu() already dismissed the parent.  A second synthetic
    // dismissal would redraw unchanged map cells under pending option values.
    const savedGetlin = OPT_MENU_DRIVER.getlin;
    const savedError = OPT_MENU_DRIVER.error;
    const savedCtx = { ...menu_ctx };
    menu_ctx.active = true;
    menu_ctx.blankStatus = blankStatus;
    OPT_MENU_DRIVER.getlin = (prompt) => {
        if (menu_ctx.blankStatus) blank_status_rows(disp());
        return hooked_tty_getlin(prompt, null);
    };
    // C ref: cfgfiles.c config_erradd(): pline(msg); wait_synch().  tty_wait_synch() never
    // forces a --More--: a second error's pline pages the first (tty update_topl), and the
    // last one is paged when the options menu is next displayed (the check after handler()).
    OPT_MENU_DRIVER.error = async (message) => {
        const punct = '.!?'.includes(message.at(-1)) ? '' : '.';
        await update_topl(message + punct);
        menu_ctx.blankStatus = false; // pline() republished the status window.
    };
    try {
        const res = await handler();
        if (game._toplin && pageAtEnd) {
            menu_ctx.blankStatus = false; // the handler's pline republished the status
            // tty_display_nhwindow(WIN_MESSAGE) returns at once on WIN_CANCELLED
            // (== WIN_STOP, set by an ESC'd --More--): no further --More--.
            if (!game._winStop) await topl_more();
            game._toplin = 0;
            game._pending_message = '';
        }
        return res;
    } finally {
        game._optStatusPainted = !menu_ctx.blankStatus;
        OPT_MENU_DRIVER.getlin = savedGetlin;
        OPT_MENU_DRIVER.error = savedError;
        Object.assign(menu_ctx, savedCtx);
    }
}

// C ref: options.c doset_simple_menu():8685-8688 and doset():8956-8958 — after
// a compound option's value is parsed, preference_update(name) tells the
// window port (tty_preference_update: new_status_window() + newclipping()),
// unless the getlin was ESCaped; optfn_statuslines() only asks for a redraw
// (opt_need_redraw) when the value was accepted.
async function runStatuslinesHandler() {
    const accepted = await runOptionsHandler(handler_statuslines, { pageAtEnd: false });
    if (accepted === null) return;
    tty_preference_update('statuslines');
    if (accepted) await docrt();
}

// --- doset_simple() "Options" menu rendering ---------------------------------

// Build the flat menu-item list exactly as C assembles it: doset_simple_menu()
// adds the help entry then, per section, a blank + inverse heading + the option
// lines; tty_end_menu() then reverses and prepends a blank and the "Options"
// title.  So the final order is: title, blank, help, then for each section
// (blank, heading, items...).  Each entry:
//   { type:'title'|'blank'|'heading'|'item', ... }
// selectable items carry {selectable:true, kind, name, item, body}; the help
// entry is selectable with an explicit '?' selector.  Bodies are recomputed on
// each build so toggled booleans / pickup_types show current values.
function buildSimpleFlat() {
    const items = [];
    const showHelp = !!game._simple_options_help;
    if (showHelp)
        items.push({ type: 'text', body: "Use command '#optionsfull' to get the complete options list." });
    // help '?': explicit selector (never auto-lettered).
    items.push({ type: 'item', selectable: true, sel: '?', explicit: true,
                 kind: 'help', body: showHelp ? 'hide help' : 'show help' });
    for (const sec of SIMPLE_SECTIONS) {
        items.push({ type: 'blank' });
        items.push({ type: 'heading', name: sec.name });
        for (const it of sec.items) {
            // C ref: options.c doset_simple_menu() -- fmtstr is "%-Ns [%s]"
            // normally but literally "%s\t[%s]" (no padding) when
            // iflags.menu_tab_sep is set.  Verified against a real recorder
            // build (patches/006-nomux-capture.patch's nomux_putch(): "if
            // (... ch < 32) return;" -- a raw tab byte is < 32, so it is
            // silently dropped by the shadow-buffer writer while wintty's
            // own per-char loop still advances curx by one; the net visible
            // effect on the 80x24 capture is exactly ONE blank column, never
            // a real tab stop jump) -- so render one literal space here,
            // not '\t', to match the captured screen byte-for-byte.
            const rogueSymbols = it.name === 'symset' && rogue_symset();
            const optName = rogueSymbols ? 'roguesymset' : it.name;
            const value = rogueSymbols ? symsetStr(true) : it.val();
            let body = game.iflags?.menu_tab_sep
                ? `${optName} [${value}]`
                : optName.padEnd(NAMEW, ' ') + ' [' + value + ']';
            if (it.apsuffix) body += '  (for autopickup)';
            items.push({ type: 'item', selectable: true, kind: it.kind,
                         name: it.name, item: it, body });
            if (showHelp && SIMPLE_DESCRIPTIONS[it.name]) {
                items.push({ type: 'text', body: '    ' + SIMPLE_DESCRIPTIONS[it.name] });
                items.push({ type: 'blank' });
            }
        }
    }
    // tty_end_menu(): prepend a blank, then the title (added in that order so
    // the reversed-then-prepended list starts with the title).
    items.unshift({ type: 'blank' });
    items.unshift({ type: 'title', name: 'Options' });
    return items;
}

// process_menu_window's accelerator for the next auto-lettered item: 'a'..'z'
// then 'A'..'Z'.  C ref: tty_end_menu() menu_ch advance.
function nextMenuCh(ch) {
    if (ch === 'z') return 'A';
    return String.fromCharCode(ch.charCodeAt(0) + 1);
}

// Split the flat item list into tty pages and assign fresh a..z accelerators
// per page to auto-lettered (non-explicit) selectable items.  C ref:
// tty_end_menu(): lmax = min(52, rows-1); npages = (nitems + lmax-1)/lmax;
// menu_ch resets to 'a' at each page boundary and only advances for selectable
// items whose selector isn't already set (so the explicit '?' is skipped).
function paginateSimple(items) {
    const lmax = ROWS - 1; // min(52, 24-1) = 23
    const pages = [];
    let menu_ch = 'a';
    for (let n = 0; n < items.length; n++) {
        const pageIdx = Math.floor(n / lmax);
        if (n % lmax === 0) { menu_ch = 'a'; pages[pageIdx] = { items: [] }; }
        const it = items[n];
        if (it.selectable && !it.explicit) {
            it.sel = menu_ch;
            menu_ch = nextMenuCh(menu_ch);
        }
        pages[pageIdx].items.push(it);
    }
    return pages;
}

// Render one full-screen (offx == 0) "Options" page.  PICK_ONE draws no
// selection markers, so option lines are " <accel> - <body>".  The footer is
// "(N of M)" (or "(end) " for a single page), drawn at col 1 with a plain
// leading space at col 0, and the cursor placed one past it.  C ref:
// process_menu_window() line drawing + dmore() morestr placement.
function renderSimpleMenuPage(page, pageIdx, npages) {
    const d = disp();
    if (!d) return;
    d.clearScreen();
    let r = 0;
    for (const it of page.items) {
        clearRow(d, 0, r);
        if (it.type === 'title') {
            // "Options" title: no leading space, inverse, at col 1.
            d.putstr(0, r, ' ', NO_COLOR, 0);
            d.putstr(1, r, it.name, menuHeadColor(), menuHeadAttr());
        } else if (it.type === 'heading') {
            // Section heading: C only paints " <name>" inverse (ESC[7m General
            // ESC[24C ESC[0m — the 24-column pad to the 32-wide field is a
            // cursor-forward past cells the earlier clearRow() already left
            // default, never a rewrite), not the whole 32-wide padded field.
            // col 0 is the plain menu leading space.
            const head = ' ' + it.name;
            d.putstr(0, r, ' ', NO_COLOR, 0);
            d.putstr(1, r, head, menuHeadColor(), menuHeadAttr());
        } else if (it.type === 'item') {
            // C ref: windows.c:1803 and wintty.c:1437: color the body,
            // leaving the selector and selection indicator unstyled.
            d.putstr(0, r, ' ', NO_COLOR, 0);
            paintMenuLine(d, 1, r,
                { text: `${it.sel} - ${it.body}`.slice(0, 78) }, true);
        } else if (it.type === 'text') {
            d.putstr(0, r, ' ', NO_COLOR, 0);
            paintMenuLine(d, 1, r, { text: it.body.slice(0, 78) }, true);
        }
        // 'blank' rows need no drawing (already cleared).
        r++;
    }
    // Footer at row = number of item lines on this page.
    clearRow(d, 0, r);
    const morestr = npages > 1 ? `(${pageIdx + 1} of ${npages})` : '(end) ';
    d.putstr(0, r, ' ' + morestr, NO_COLOR, 0);
    d.setCursor(1 + morestr.length, r);
}

// C ref: options.c doset_simple()/doset_simple_menu() — the 'O' command.
// PICK_ONE loop: build+show the "Options" menu, act on one pick (toggle bool /
// run compound handler), then tear it down and re-build+re-show with updated
// values until the player exits with <return>/ESC or space past the last page
// (no pick).  Each select_menu round starts on page 1; the player pages with
// space/'>' (forward) and '<' (back); a letter picks that page's option and
// ends the round.  Consumes no dungeon RNG.
// C ref: options.c doset_simple(): give_opt_msg = FALSE for the run, TRUE after
// (which also re-enables the toggled messages idlecheckpoint turned off).
export async function dosetSimple() {
    try { return await dosetSimpleLoop(); } finally { game.flags.give_opt_msg_off = false; }
}

async function dosetSimpleLoop() {
    for (;;) { // doset_simple_menu() loop — one select_menu round per iteration
        game._optStatusPainted = false;
        // tty_display_nhwindow() clears WIN_MESSAGE when raising the parent
        // menu, including any error a compound option just acknowledged; a
        // message still waiting (toplin NEED_MORE) is paged first.
        if ((game._toplin === 1 || game._yn_need_more) && !game._winStop) await topl_more();
        game._pending_message = '';
        game._toplin = 0;
        game._yn_need_more = false;
        const items = buildSimpleFlat();
        const pages = paginateSimple(items);
        const npages = pages.length;
        OPTS.clear_option_visual_flags(true);   // doset_simple_menu(): after end_menu()
        let page = 0;
        let pick = null;
        let cancelled = false;
        let count = 0;
        // C ref: wintty.c process_menu_window() MENU_SEARCH: the "Search for:"
        // getlin ends by clearing WIN_MESSAGE (the title row) and a ^P history
        // window opened from it is erased with docorner(); nothing repaints
        // the page until it changes.
        let searchSnap = null;

        // select_menu(PICK_ONE): show the current page and read one response.
        for (;;) {
            renderSimpleMenuPage(pages[page], page, npages);
            if (searchSnap) searchSnap.forEach((r, y) => r.forEach((cell, x) => Object.assign(disp().grid[y][x], cell)));
            game._modal_screen = 'optmenu';
            let c = await nhgetch();
            delete game._modal_screen;
            let ch = String.fromCharCode(c);
            // C ref: wintty.c:1563-1615 — ESC cancels a numeric menu count
            // before it can cancel the menu.  Invalid input is swallowed by
            // xwaitforspace(), so it leaves that count pending.
            if (ch >= '0' && ch <= '9') {
                count = count * 10 + (c - 48);
                continue;
            }
            if (c === 27) game._dismissMore = 1;   // xwaitforspace(): ESC leaves dismiss_more == 1
            if (c === 27 && count) { count = 0; continue; }
            const hit = pages[page].items.find(it => it.selectable && it.sel === ch);
            if (!hit && !' \r\n\x1b'.includes(ch) && !OPTS.default_menu_cmds.includes(ch)
                && !OPTS.mapped_menu_cmds().includes(ch)
            && !(game._dismissMore && c === game._dismissMore)) continue;   // xwaitforspace() `c == x`
            if (!hit) {   /* a selector outranks a mapped menu command */
                ch = OPTS.map_menu_cmd(ch);
                c = ch.charCodeAt(0);
            }
            count = 0;

            if (c === 27) { cancelled = true; break; }    // ESC: cancel
            if (c === 13 || c === 10) break;              // <return>: finish, no pick
            if (ch === ' ') {                             // space: next page, else finish
                if (page < npages - 1) { page++; searchSnap = null; continue; }
                break;
            }
            if (ch === '>') { if (page < npages - 1) { page++; searchSnap = null; } continue; }
            if (ch === '<') { if (page > 0) { page--; searchSnap = null; } continue; }
            // C ref: process_menu_window() MENU_FIRST_PAGE '^' / MENU_LAST_PAGE '|'
            if (ch === '^') { if (page !== 0) { page = 0; searchSnap = null; } continue; }
            if (ch === '|') { if (page !== npages - 1) { page = npages - 1; searchSnap = null; } continue; }
            // C ref: wintty.c:1700-1730 — PICK_ONE searches every menu page
            // and immediately selects the first matching entry.
            if (ch === ':') {
                const { hooked_tty_getlin, pmatchi } = await import('./extcmd-handlers.js');
                const reply = await hooked_tty_getlin('Search for:', null);
                clearRow(disp(), 0, 0);
                searchSnap = disp().grid.map((r) => r.map((cell) => ({ ...cell })));
                if (!reply || reply[0] === '\x1b') continue;
                pick = items.find(it => it.selectable
                    && pmatchi(`*${reply}*`, `${it.sel} - ${it.body}`));
                if (pick) break;
                continue;
            }
            // A letter selects that page's option (PICK_ONE ends the round).
            if (hit) { pick = hit; break; }
            // unknown accelerator: ignore (tty rings the bell)
        }

        // C ref: tty_dismiss_nhwindow() -> erase_menu_or_text() docrt() for the
        // full-screen menu (see doset()).
        await dismissOptionsMenu();
        if (game._noticeQueue?.length) await hooks.flushNotices();
        if (cancelled) return 0;
        if (!pick) return 0;                              // no pick: exit menu

        if (pick.kind === 'help') {
            game._simple_options_help = !game._simple_options_help;
            continue;
        }
        const it = pick.item;
        if (it.kind === 'bool') {
            // PICK_ONE boolean: parseoptions toggles it.  The simple menu emits
            // no top-line "toggled" message (give_opt_msg is FALSE) — the menu
            // simply re-renders with the new value.
            const wasCustomColors = game.flags?.customcolors;
            const wasCustomSymbols = game.flags?.customsymbols;
            toggleSimpleBool(it.name);
            // C ref: options.c reset_needed_visuals() -> reset_customcolors(),
            // reset_customsymbols()
            if (it.name === 'customcolors' || it.name === 'customsymbols')
                reglyph_remembered_terrain(false, game.symset, wasCustomColors, undefined, wasCustomSymbols);
            // C ref: options.c doset_simple() — after each pick, if the toggled
            // option set go.opt_need_redraw (hilite_pet & other map-display
            // options), flush_screen(1) redraws the map.  Recompute the cell
            // glyph state now so the post-menu map reflects e.g. hilite_pet on a
            // stationary pet (newsym alone only refreshes cells that change).
            // (reset_needed_visuals(): reglyph_darkroom() before docrt().)
            if (REDRAW_ON_TOGGLE.has(it.name)) {
                delete game._glyphmapUseColor;
                reglyph_darkroom();
                await docrt();
            }
        } else if (it.name === 'pickup_types') {
            await runPickupTypesHandler();
        } else if (it.name === 'fruit') {
            await runFruitHandler();
        } else if (it.name === 'number_pad') {
            await runOptionsHandler(handler_number_pad);
        } else if (it.name === 'autounlock') {
            await runOptionsHandler(() => handler_autounlock('autounlock', false));
        } else if (it.name === 'autopickup exceptions') {
            await runOptionsHandler(handler_autopickup_exception);
        } else if (it.name === 'menu colors') {
            await runOptionsHandler(handler_menu_colors);
        } else if (it.name === 'status highlight rules') {
            const { status_hilite_menu } = await import('./botl.js');
            await runOptionsHandler(status_hilite_menu);
        } else if (it.name === 'status condition fields') {
            const { cond_menu } = await import('./botl.js');
            await runOptionsHandler(cond_menu);
        } else if (it.name === 'symset') {
            await runOptionsHandler(() => runSymbolSetHandler(rogue_symset()));
        } else if (it.name === 'statuslines') {
            await runStatuslinesHandler();
        }
        // C ref: options.c doset_simple(): reset_needed_visuals() after every pick,
        // for the redraw flags the handlers in options.js set (opt_need_redraw).
        await OPTS.reset_needed_visuals();
        if (game._noticeQueue?.length) await hooks.flushNotices();
        // Rebuild the parent menu with the updated option values.
    }
}

// Toggle a boolean tracked in game.flags for the simple menu, using the shared
// SIMPLE_BOOL_DEFAULT table so display (boolStr) and toggle agree.
function toggleSimpleBool(name) {
    game.flags = game.flags || {};
    if (name === 'autopickup') {
        // C ref: optlist.h autopickup defaults Off; toggling an unset value on.
        const cur = game.flags.pickup === undefined ? false : !!game.flags.pickup;
        game.flags.pickup = !cur;
        return;
    }
    if (name === 'cmdassist') {
        game.iflags = game.iflags || {};
        const cur = game.iflags.cmdassist === undefined
            ? SIMPLE_BOOL_DEFAULT.cmdassist : !!game.iflags.cmdassist;
        game.iflags.cmdassist = !cur;
        return;
    }
    if (name === 'price_quotes') {   // C: &iflags.pricequotes
        applyBooleanToggle(name, rawBoolValue(name) !== true);
        return;
    }
    if (name === 'color') {
        applyBooleanToggle(name, !(rawBoolValue(name) ?? SIMPLE_BOOL_DEFAULT[name]));
        return;
    }
    if (name === 'hitpointbar' || name === 'showexp' || name === 'time') {
        applyBooleanToggle(name, !game.flags[name]);
        return;
    }
    const dflt = SIMPLE_BOOL_DEFAULT[name] ?? false;
    const cur = game.flags[name] === undefined ? dflt : !!game.flags[name];
    game.flags[name] = !cur;
}

// C ref: options.c doset() — the 'O' command.  Runs the full options menu,
// applies the picks, and reports toggled booleans / runs compound handlers.
// C ref: options.c doset() `rerun:` — when '?' is the only choice picked, the
// menu is shown again without the help rows.
export async function doset() {
    const cmdassist_on = game.iflags?.cmdassist === undefined
        ? SIMPLE_BOOL_DEFAULT.cmdassist : !!game.iflags.cmdassist;
    let skiphelp = !cmdassist_on;
    while (await dosetPass(skiphelp) === 'rerun') skiphelp = true;
    return 0;
}

async function dosetPass(skiphelp) {
    // C ref: wintty.c:1921-1922 pages notices from a dismissed help window.
    await (await import('./display.js')).page_topline_before_window();
    const entries = buildFullEntries(skiphelp);
    OPTS.clear_option_visual_flags(false);      // doset(): after end_menu()
    const npages = Math.ceil(entries.length / PER_PAGE);
    const selected = new Set(); // entry indices
    const counts_sel = new Map(); // entry index -> count it was selected with ('#' marker)
    const plus = new Set(); // entries repainted in place since the page was last painted

    // Map of accelerator char -> entry index for the *current* page only.
    let page = 0;
    let cancelled = false;
    // tty_getlin("Search for:") ends with clear_nhwindow(WIN_MESSAGE), wiping the
    // menu's own title row; only a page change repaints it.
    let blankTop = false;
    let count = 0, counting = false;
    // C ref: wintty.c toggle_menu_curr() repaints only the item's indicator character (window
    // column 4) in place.  When the item is the page's first row and the "Search for:" getlin
    // has blanked that row, the indicator is all that is left of the line.
    let prev0 = null, prevPage = -1, row0Repaint = null;
    const mark0 = () => {
        const e0 = entries[page * PER_PAGE];
        if (!e0 || e0.t !== 'a') return null;
        const i0 = page * PER_PAGE;
        return selected.has(i0) ? (counts_sel.has(i0) ? '#' : '+') : '-';
    };
    for (;;) {
        const m0 = mark0();
        if (page !== prevPage || !blankTop) row0Repaint = null;
        else if (prev0 !== null && m0 !== prev0) row0Repaint = m0;
        prev0 = m0; prevPage = page;
        renderOptionsPage(entries, page, npages, selected, counts_sel, plus);
        if (blankTop) {
            for (let x = 0; x < COLS; x++) disp().setCell(x, 0, ' ', NO_COLOR, 0);
            if (row0Repaint) disp().putstr(3, 0, row0Repaint, NO_COLOR, 0);
        }
        game._modal_screen = 'optmenu';
        let c = await nhgetch();
        delete game._modal_screen;
        let ch = String.fromCharCode(c);
        // C ref: process_menu_window() count prefix: digits accumulate and ESC
        // while counting only abandons the count; any other key consumes it.
        if (ch >= '0' && ch <= '9') { count = count * 10 + (c - 48); if (count) counting = true; continue; }
        if (c === 27) game._dismissMore = 1;      // xwaitforspace(): ESC leaves dismiss_more == 1
        if (c === 27 && counting) { count = 0; counting = false; continue; }
        // xwaitforspace(resp) bells on anything outside the page selectors and
        // menu commands without returning, so a pending count survives it.
        const isSelector = entries.slice(page * PER_PAGE, (page + 1) * PER_PAGE).some(e => e.t === 'a' && e.a === ch);
        if (!isSelector && !' \r\n\x1b'.includes(ch) && !OPTS.default_menu_cmds.includes(ch)
            && !OPTS.mapped_menu_cmds().includes(ch)) continue;
        if (!isSelector) {   /* a selector outranks a mapped menu command */
            ch = OPTS.map_menu_cmd(ch);
            c = ch.charCodeAt(0);
        }
        const useCount = counting, useN = count;
        counting = false; count = 0;
        if (c === 27) { cancelled = true; break; }    // ESC: cancel whole menu
        if (c === 13 || c === 10) break;               // confirm
        // C ref: wintty.c process_menu_window() case ' '/MENU_NEXT_PAGE —
        // both advance a page, but only ' ' finishes the menu once there is
        // no next page ("' ' finishes menus here, but stop '>' doing the
        // same"), so '>' on the last page is a no-op.
        if (ch === ' ' || ch === '>') {
            if (page < npages - 1) { page++; blankTop = false; plus.clear(); continue; }
            if (ch === ' ') break;
            continue;
        }
        if (ch === '<') { if (page > 0) { page--; blankTop = false; plus.clear(); } continue; }
        if (ch === '^') { if (page !== 0) { page = 0; blankTop = false; plus.clear(); } continue; }
        if (ch === '|') { if (page !== npages - 1) { page = npages - 1; blankTop = false; plus.clear(); } continue; }
        // C ref: wintty.c process_menu_window() MENU_SELECT_PAGE ',',
        // MENU_UNSELECT_PAGE '\\', MENU_INVERT_PAGE '~', MENU_SELECT_ALL '.',
        // MENU_UNSELECT_ALL '-', MENU_INVERT_ALL '@'.  Every options.c entry is
        // MENU_ITEMFLAGS_SKIPINVERT and menuinvertmode defaults to 1
        // (windows.c menuitem_invert_test): bulk select never turns an entry On,
        // while invert/deselect may only turn a selected entry Off.
        if (',\\~.-@'.includes(ch)) {
            if (ch === ',' || ch === '.') continue;
            const pageOnly = ch === '\\' || ch === '~';
            const from = pageOnly ? page * PER_PAGE : 0;
            const to = pageOnly ? Math.min(from + PER_PAGE, entries.length) : entries.length;
            for (let i = from; i < to; i++) { selected.delete(i); counts_sel.delete(i); }
            continue;
        }
        // C ref: process_menu_window() MENU_SEARCH — getlin "Search for:", then
        // toggle every selectable entry whose "<sel> - <text>" matches "*pat*".
        if (ch === ':') {
            const { hooked_tty_getlin, pmatchi } = await import('./extcmd-handlers.js');
            const reply = await hooked_tty_getlin('Search for:', null);
            blankTop = true;
            if (!reply || reply[0] === '\x1b') continue;
            // (searches every page, not just the displayed one)
            for (let i = 0; i < entries.length; i++) {
                const e = entries[i];
                if (e.t !== 'a') continue;
                const body = e.kind === 'bool' ? liveOptValue(e.name, e.body).text : e.body;
                if (!pmatchi(`*${reply}*`, `${e.a} - ${body}`)) continue;
                if (selected.has(i)) { selected.delete(i); counts_sel.delete(i); } else selected.add(i);
                if (i >= page * PER_PAGE && i < (page + 1) * PER_PAGE) plus.add(i);
            }
            continue;
        }
        // Toggle the entry on this page whose accelerator matches.
        const start = page * PER_PAGE;
        const end = Math.min(start + PER_PAGE, entries.length);
        for (let i = start; i < end; i++) {
            const e = entries[i];
            if (e.t === 'a' && e.a === ch) {
                // C ref: wintty.c toggle_menu_curr(): a selected item with a
                // positive count just takes the new count; a selected item
                // otherwise deselects; an unselected one selects (with its
                // count under a positive count; counting a bare 0 does nothing).
                if (selected.has(i)) {
                    if (useCount && useN > 0) counts_sel.set(i, useN);
                    else { selected.delete(i); counts_sel.delete(i); }
                } else if (!useCount) selected.add(i);
                else if (useN > 0) { selected.add(i); counts_sel.set(i, useN); }
                plus.add(i);
                break;
            }
        }
    }

    // C ref: tty_dismiss_nhwindow() -> erase_menu_or_text(): the full-screen
    // (offx == 0) menu is torn down with docrt(), which runs vision_recalc(2)
    // then (0), so spot_monsters re-announces what the hero can see.
    await dismissOptionsMenu();
    game._optStatusPainted = false;
    if (game._noticeQueue?.length) await hooks.flushNotices();
    if (cancelled) return 0;

    // Apply picks in menu order (select_menu returns picks in menu order).
    const picks = [...selected].sort((a, b) => a - b).map(i => entries[i]);
    let gavehelp = false;
    for (const e of picks) {
        if (e.kind === 'help') {
            // C ref: doset() HELP_IDX: display_file(OPTMENUHELP).
            await display_file(OPTMENUHELP);
            gavehelp = true;
        } else if (e.kind === 'bool') {
            // parseoptions toggles the boolean; the displayed value is the
            // pre-toggle one, so a [false]/[off] option turns "on".  Read
            // that pre-toggle value LIVE (liveOptValue), not off the entry's
            // static baked body — the body can be stale for any run whose
            // rc/menu already set this option away from the snapshot's value.
            if (e.name === 'idlecheckpoint') {
                // C ref: options.c optfn_boolean() `#ifndef IDLECHECKPOINT`: pline the
                // missing-support note, force it back off, give_opt_msg = FALSE.
                game._optStatusPainted = true;
                game.flags.give_opt_msg_off = true;   /* give_opt_msg = FALSE, sticky */
                await update_topl("There is no underlying support for 'idlecheckpoint' compiled in.");
                continue;
            }
            const wasOff = !liveOptValue(e.name, e.body).on;
            const wasCustomColors = game.flags?.customcolors;
            const wasCustomSymbols = game.flags?.customsymbols;
            applyBooleanToggle(e.name, wasOff);
            if (e.name === 'customcolors' || e.name === 'customsymbols')
                reglyph_remembered_terrain(false, game.symset, wasCustomColors, undefined, wasCustomSymbols);
            game._optStatusPainted = true;
            if (REDRAW_ON_TOGGLE.has(e.name)) game._optNeedRedraw = true;
            if (!game.flags.give_opt_msg_off)
                await update_topl(`'${e.name}' option toggled ${wasOff ? 'on' : 'off'}.`);
        } else if (e.name === 'pickup_types') {
            await runPickupTypesHandler();
        } else if (e.name === 'number_pad') {
            await runOptionsHandler(handler_number_pad);
        } else if (e.name === 'autounlock') {
            await runOptionsHandler(() => handler_autounlock('autounlock', true));
        } else if (e.name === 'autopickup exceptions') {
            await runOptionsHandler(handler_autopickup_exception);
        } else if (e.name === 'menu colors') {
            await runOptionsHandler(handler_menu_colors);
        } else if (e.name === 'status highlight rules') {
            const { status_hilite_menu } = await import('./botl.js');
            await runOptionsHandler(status_hilite_menu);
        } else if (e.name === 'status condition fields') {
            const { cond_menu } = await import('./botl.js');
            await runOptionsHandler(cond_menu);
        } else if (e.name === 'symset' || e.name === 'roguesymset') {
            await runOptionsHandler(() => runSymbolSetHandler(e.name === 'roguesymset'));
        } else if (e.name === 'statuslines') {
            await runStatuslinesHandler();
        } else if (e.name === 'autocompletions' || e.name === 'bind keys') {
            // C ref: options.c doset() 'other' entries: handler_change_autocompletions()
            // / handler_rebind_keys() (cmd.c).
            const cmd = await import('./cmd.js');
            await runOptionsHandler(e.name === 'bind keys' ? cmd.handler_rebind_keys
                                    : cmd.handler_change_autocompletions);
        } else if (e.name === 'sortdiscoveries') {
            const { choose_disco_sort } = await import('./o_init.js');
            await runOptionsHandler(() => choose_disco_sort(0));
        } else if (e.name === 'sortvanquished') {
            // C ref: options.c optfn_sortvanquished() do_handler.
            await runOptionsHandler(async () => {
                const { set_vanq_order, vanqorders } = await import('./insight.js');
                const prev = game.flags.vanq_sortmode | 0;
                await set_vanq_order(true);
                const cur = game.flags.vanq_sortmode | 0;
                await pline(`'sortvanquished' ${cur === prev ? 'not changed, still'
                    : 'changed to'} "${vanqorders[cur][0]}: ${vanqorders[cur][1]}".`);
            });
        } else if (FULL_MENU_HANDLERS[e.name]) {
            // C ref: options.c doset() -- `allopt[k].has_handler` compounds
            // run their optfn(do_handler) menu.
            const h = OPTS[FULL_MENU_HANDLERS[e.name]];
            await runOptionsHandler(() => h(e.name));
        } else if (e.kind === 'compound') {
            // C ref: options.c doset(): a compound without has_handler prompts
            // "Set %s to what?" and passes the answer to parseoptions().
            await runOptionsHandler(() => OPTS.handler_compound_getlin(e.name),
                                    { pageAtEnd: false });
        }
    }
    if (picks.length === 1 && gavehelp) return 'rerun';
    if (game._optNeedRedraw) {
        delete game._glyphmapUseColor;
        // C ref: options.c reset_needed_visuals(): reglyph_darkroom(); docrt().
        reglyph_darkroom();
        await docrt();
    }
    game._optNeedRedraw = false;
    // C ref: options.c doset(): reset_needed_visuals() before returning.
    await OPTS.reset_needed_visuals();
    game._optStatusPainted = false;
    return 0;
}

// Mirror the gameplay-affecting side of the toggled booleans we model.  Most
// boolean options are pure display/UI; the ones that change the recorded
// screens are showexp/time (status line) and autopickup (auto-lift on move).
export function applyBooleanToggle(name, turnOn) {
    game.flags = game.flags || {};
    // C ref: options.c:5437 toggling rest_on_space rebinds <space> too.
    if (name === 'rest_on_space') game._restOnSpaceBound = turnOn;
    switch (name) {
    case 'autopickup': game.flags.pickup = turnOn; break;
    // C ref: js/options.js:1421 set_boolean() — the same two names that
    // land under a different field than game.flags[name] when set from an
    // rc line; the interactive menu must write the same place.
    case 'fixinv': game.flags.invlet_constant = turnOn; break;
    case 'perm_invent':
        (game.iflags = game.iflags || {}).perm_invent = turnOn;
        if (turnOn && !game.iflags.perminv_mode) game.iflags.perminv_mode = 1;
        break;
    case 'undo': (game.iflags = game.iflags || {}).undo = turnOn; break;
    case 'altmeta': (game.iflags = game.iflags || {}).altmeta = turnOn; break;
    // C: optlist.h NHOPTB bp column (same storage as options.js set_boolean()).
    case 'autodescribe': (game.iflags = game.iflags || {}).autodescribe = turnOn; break;
    case 'price_quotes': (game.iflags = game.iflags || {}).pricequotes = turnOn; break;
    case 'query_menu': (game.iflags = game.iflags || {}).query_menu = turnOn; break;
    case 'mon_movement': (game.a11y = game.a11y || {}).mon_movement = turnOn; break;
    case 'cmdassist':  (game.iflags = game.iflags || {}).cmdassist = turnOn; break;
    case 'color':
        game._glyphmapUseColor ??= game.iflags?.use_color !== false;
        game.flags.color = turnOn;
        (game.iflags = game.iflags || {}).use_color = turnOn;
        break;
    case 'ascii_map':
    case 'tiled_map': {
        const ascii = name === 'ascii_map' ? turnOn : !turnOn;
        game.flags.ascii_map = ascii;
        game.flags.tiled_map = !ascii;
        (game.iflags ||= {}).wc_ascii_map = ascii;
        game.iflags.wc_tiled_map = !ascii;
        break;
    }
    case 'armorstatus':
    case 'terrainstatus':
    case 'weaponstatus':
    case 'showscore':
    case 'showexp':
    case 'showvers':
    case 'time':
        game.flags[name] = turnOn;
        // options.c optfn_boolean: status_initialize(REASSESS_ONLY), then botl.
        game.botl = game.botlx = game._statusUpdateAll = game._engineUpdateAll = true;
        game._ttyPolyFields = !!game.u?.Upolyd;
        break;
    case 'hitpointbar':
        // options.c: status_initialize(REASSESS_ONLY) and opt_need_redraw.
        game.flags[name] = turnOn;
        game.botlx = game._statusUpdateAll = game._engineUpdateAll = game._optNeedRedraw = true;
        break;
    case 'verbose':    game.flags.verbose = turnOn; break;
    case 'hilite_pet':
        // C ref: options.c opt_hilite_pet: enabling it with no petattr set
        // makes petattr ATR_INVERSE.
        game.flags[name] = turnOn;
        game.iflags = game.iflags || {};
        if (turnOn && !game.iflags.wc2_petattr) game.iflags.wc2_petattr = 7;
        break;
    case 'lit_corridor':
    case 'dark_room':
        // C ref: options.c optn_boolean opt_lit_corridor/opt_dark_room: shut
        // down vision now, recalc is delayed (vpline() runs it before the
        // "toggled" message); opt_need_redraw with color on.
        game.flags[name] = turnOn;
        vision_recalc(2);
        game.vision_full_recalc = 1;
        if (game.iflags?.use_color !== false) game._optNeedRedraw = true;
        break;
    default:
        game.flags[name] = turnOn;
        OPTS.set_boolean_ingame(name, turnOn);
        if (WIZ_IFLAGS_FIELD[name]) (game.iflags = game.iflags || {})[WIZ_IFLAGS_FIELD[name]] = turnOn;
        break;
    }
}
