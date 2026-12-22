// display.js — Map rendering and terminal output.
// C ref: display.c — newsym, show_glyph, docrt, cls, flush_screen.

import { has_innate } from './exper.js';
import { mimic_obj_corpsenm, H_UNK, H_IBM, H_DEC, H_UTF8 } from './const.js';
import { Blind_telepat, Detect_monsters_hero, Deaf_hero, Invis_hero, See_invisible_hero, Levitation_hero, Flying_hero } from './youprop.js';
import { game, hooks, register_process_static } from './gstate.js';
import { undo_roots, undo_vars, undo_levels_changed } from './undo.js';

import { SYMBOL_BYTES, UTF8_SYMBOLS, SYMSET_META } from './symset-data.js';
import { cansee, couldsee, Blind, Infravision, vision_recalc,
         block_point, unblock_point } from './vision.js';
import { nhgetch } from './input.js';
import {
    COLNO, ROWNO, STONE, ROOM, CORR, DOOR, STAIRS,
    HWALL, VWALL, TLCORNER, TRCORNER, BLCORNER, BRCORNER,
    CROSSWALL, TUWALL, TDWALL, TLWALL, TRWALL, isok,
    SDOOR, SCORR, FOUNTAIN, SINK, ALTAR, GRAVE, THRONE, ICE,
    db_under_typ, POOL, MOAT, WATER, LAVAPOOL, LAVAWALL, IRONBARS, TREE,
    D_NODOOR, D_ISOPEN, D_CLOSED, D_LOCKED, D_BROKEN,
    SV0, SV1, SV2, SV3, SV4, SV5, SV6, SV7,
    WM_MASK, WM_C_OUTER, WM_C_INNER,
    WM_X_TL, WM_X_TR, WM_X_BL, WM_X_BR, WM_X_TLBR, WM_X_BLTR,
    In_quest,
    In_endgame,
    ARROW_TRAP, DART_TRAP, ROCKTRAP, SQKY_BOARD, BEAR_TRAP, LANDMINE,
    ROLLING_BOULDER_TRAP, SLP_GAS_TRAP, RUST_TRAP, FIRE_TRAP, PIT, SPIKED_PIT,
    HOLE, TRAPDOOR, TELEP_TRAP, LEVEL_TELEP, MAGIC_PORTAL, WEB, STATUE_TRAP,
    MAGIC_TRAP, ANTI_MAGIC, POLY_TRAP, VIBRATING_SQUARE, TRAPPED_DOOR,
    TRAPPED_CHEST,
    LADDER, LA_DOWN, DBWALL, DRAWBRIDGE_UP, DRAWBRIDGE_DOWN, AIR, CLOUD,
    DB_UNDER, DB_MOAT, DB_LAVA, DB_ICE,
    AM_MASK, AM_LAWFUL, AM_NEUTRAL, AM_CHAOTIC, AM_SANCTUM,
    TT_LAVA, SICK_VOMITABLE, SICK_NONVOMITABLE,
    // used only by the inert display.c glyph-layer port at the end of this file
    DB_FLOOR, MAX_TYPE, MAXTCHARS, MAXEXPCHARS, BOLT_LIM,
    M_AP_NOTHING, M_AP_FURNITURE, M_AP_OBJECT, M_AP_MONSTER, M_AP_TYPMASK,
    In_mines, Is_waterlevel, is_pool, is_pool_or_lava as is_pool_or_lava_d, is_ice as is_ice_d,
    GPCOORDS_NONE, GPCOORDS_COMFULL, Unaware, MON_DETACH, MON_STILL_ARRIVING,
} from './const.js';
import {
    NO_COLOR, CLR_BLACK, CLR_GRAY, CLR_BROWN, CLR_WHITE, CLR_YELLOW,
    CLR_CYAN, CLR_BRIGHT_BLUE, CLR_BRIGHT_CYAN, CLR_BLUE, CLR_RED,
    CLR_ORANGE, CLR_GREEN, CLR_MAGENTA, CLR_BRIGHT_GREEN, CLR_BRIGHT_MAGENTA,
    DEC_TO_UNICODE, ATR_INVERSE, ATR_BOLD, ATR_UNDERLINE,
} from './terminal.js';
import { monster_by_pmidx, infravisible, pmname_of_pmidx, name_to_pmidx } from './makemon.js';
import { recalc_telepat_range } from './worn.js';
import { mindless, mflags2_of, mflags1_of, M1_FLY } from './monflags_data.js';
import { random_monster, random_object, rn2_on_display_rng, NUMMONS } from './disprng.js';
import { objects, fobj } from './mkobj.js';
import { MAXOCLASSES } from './mkobj.js';
import { engr_at, can_reach_floor } from './engrave.js';
import { depth as depth_of_level } from './hacklib.js';
import { visible_region_at, show_region, region_is_poisoncloud } from './region.js';
import { ACCESSIBLE, IS_ROOM, IS_POOL, IS_LAVA, IS_OBSTRUCTED, IS_DOOR, In_sokoban,
         Is_knox_level, Is_rogue_level, OBJ_FREE, OBJ_FLOOR } from './const.js';
import { u_at } from './const.js';
import { In_hell, endgamelevelname } from './dungeon.js';
import { observe_object } from './o_init.js';
import { xlev_to_rank } from './exper.js';
import { acurr_eff } from './attrib.js';

const COIN_CLASS = 12;
const S_EEL_CLS = 57;            // monsym.h S_EEL
const ROCK_CLASS = 14;
const STATUE_OTYP = 476;
const BOULDER_OTYP = 475;

// ── Object class display symbols ──
// C ref: drawing.c def_oc_syms (defsym.h OBJCLASS table).  Index by oclass.
const OC_SYM = {
    1: ']',  // ILLOBJ
    2: ')',  // WEAPON
    3: '[',  // ARMOR
    4: '=',  // RING
    5: '"',  // AMULET
    6: '(',  // TOOL
    7: '%',  // FOOD
    8: '!',  // POTION
    9: '?',  // SCROLL
    10: '+', // SPBOOK
    11: '/', // WAND
    12: '$', // COIN (GOLD_SYM)
    13: '*', // GEM
    14: '`', // ROCK
    15: '0', // BALL
    16: '_', // CHAIN
    17: '.', // VENOM
};

// C ref: drawing.c def_r_oc_syms — the Rogue level's object-class symbols.
// Only four differ from def_oc_syms; the rest reuse the primary *_SYM macros.
const OC_SYM_ROGUE = { ...OC_SYM, 3: ']', 5: ',', 7: ':', 12: '*' };
// C ref: symbols.c — a primary/rogue symset (or SYMBOLS= line) can replace the
// per-class object symbols (S_weapon .. S_venom, defsym.h OBJCLASS rows).
const OC_SYM_NAME = { 2: 'S_weapon', 3: 'S_armor', 4: 'S_ring', 5: 'S_amulet',
    6: 'S_tool', 7: 'S_food', 8: 'S_potion', 9: 'S_scroll', 10: 'S_book',
    11: 'S_wand', 12: 'S_coin', 13: 'S_gem', 14: 'S_rock', 15: 'S_ball',
    16: 'S_chain', 17: 'S_venom' };
function oc_sym(oclass) {
    const nm = OC_SYM_NAME[oclass];
    return (nm && symOverrideChar(nm, true))
        || (rogue_symset() ? OC_SYM_ROGUE : OC_SYM)[oclass];
}

// C ref: include/color.h — HI_* material-color aliases.
const HI_BY_MATERIAL = {
    1: CLR_GRAY,        // LIQUID
    2: CLR_WHITE,       // WAX
    3: CLR_BROWN,       // VEGGY  (HI_ORGANIC)
    4: CLR_BROWN,       // FLESH  (HI_ORGANIC)
    5: CLR_WHITE,       // PAPER  (HI_PAPER)
    6: CLR_BROWN,       // CLOTH  (HI_CLOTH)
    7: CLR_BROWN,       // LEATHER(HI_LEATHER)
    8: CLR_BROWN,       // WOOD   (HI_WOOD)
    9: CLR_WHITE,       // BONE
    10: CLR_GRAY,       // DRAGON_HIDE
    11: CLR_CYAN,       // IRON   (HI_METAL)
    12: CLR_CYAN,       // METAL  (HI_METAL)
    13: CLR_YELLOW,     // COPPER (HI_COPPER)
    14: CLR_GRAY,       // SILVER (HI_SILVER)
    15: CLR_YELLOW,     // GOLD   (HI_GOLD)
    16: CLR_WHITE,      // PLATINUM
    17: CLR_CYAN,       // MITHRIL
    18: CLR_BROWN,      // PLASTIC
    19: CLR_BRIGHT_CYAN,// GLASS  (HI_GLASS)
    20: CLR_GRAY,       // GEMSTONE
    21: CLR_GRAY,       // MINERAL(HI_MINERAL)
};

// C ref: display.c reset_glyphmap — `#define obj_color(n) objects[n].oc_color`.
// Each object's declared color is ported into the shared OBJECT_DATA table
// (mkobj.js OC_COLOR, verbatim from include/objects.h).  Coins always show as
// CLR_YELLOW (GLYPH_OBJ_PILETOP / has_rogue_color branch never fires here).
const AMULET_CLASS = 5;
const FOOD_CLASS = 7;
const POTION_CLASS = 8;
const CORPSE_OTYP = 265;
// C ref: include/objects.h FIRST_REAL_GEM..LAST_GLASS_GEM and FIRST_SPELL..
// LAST_SPELL (the otyp ranges that obj_is_generic hides until seen up close).
const FIRST_SPELL = 366, LAST_SPELL = 407;        // SPE_DIG..SPE_BLANK_PAPER
const FIRST_REAL_GEM = 439, LAST_GLASS_GEM = 469; // DILITHIUM_CRYSTAL..WORTHLESS_VIOLET_GLASS
// C ref: include/objects.h GENERIC() macro — every generic class placeholder
// object (otyp 1..MAXOCLASSES-1) is declared with oc_color = CLR_GRAY, so a
// generic-object glyph always renders as CLR_GRAY (which the contest tty's
// has_color() suppresses to NO_COLOR).
const GENERIC_OBJ_COLOR = CLR_GRAY;

// C ref: include/display.h obj_is_generic — an *undescribed* (dknown == 0)
// potion, real/glass gem, or spellbook is drawn as its generic class glyph
// (e.g. an unidentified potion seen from afar is "a potion", gray, with no
// distinguishing appearance color) until the hero gets close enough to see it
// (map_object / see_nearby_objects then set dknown via observe_object).
export function obj_is_generic(otmp) {
    if (!otmp || otmp.dknown) return false;
    const otyp = otmp.otyp;
    return otmp.oclass === POTION_CLASS
        || (otyp >= FIRST_REAL_GEM && otyp <= LAST_GLASS_GEM)
        || (otyp >= FIRST_SPELL && otyp <= LAST_SPELL);
}

// C ref: display.h generic_obj_to_glyph() — the REMEMBERED object glyph of an
// object the hero has not seen up close (!dknown potion/gem/spellbook) is the
// class's generic object, not its type: object_from_map() then finds no
// matching sobj_at()/buried object and mksobj()s a stand-in.  This port stores
// the real type in remembered_glyph.objotyp and flags the generic glyph by its
// gray colour (obj_color()), so recover the stand-in's otyp (the class) here.
export function remembered_glyph_otyp(rg) {
    const o = objects[rg.objotyp];
    if (o && rg.color === GENERIC_OBJ_COLOR
        && obj_is_generic({ otyp: rg.objotyp, oclass: o.oclass, dknown: 0 }))
        return o.oclass;
    return rg.objotyp;
}

function obj_color(otmp) {
    if (!otmp) return NO_COLOR;
    if (otmp.oclass === COIN_CLASS) return CLR_YELLOW;
    // C ref: reset_glyphmap GLYPH_OBJ branch — a generic object glyph uses
    // obj_color(oclass) = objects[oclass].oc_color = CLR_GRAY.
    if (obj_is_generic(otmp)) return GENERIC_OBJ_COLOR;
    const obj = objects[objects[otmp.otyp]?.mod_like ?? otmp.otyp];
    if (obj && obj.oc_color != null) return obj.oc_color;
    return NO_COLOR;
}

// Glyph (symbol + color) for a single floor object.
// C ref: display.h obj_to_glyph + display.c reset_glyphmap.
export function object_glyph(otmp) {
    if (!otmp) return null;
    // Statues display as the petrified monster's class symbol.
    if (otmp.otyp === STATUE_OTYP) {
        const mon = monster_by_pmidx(otmp.corpsenm);
        const sym = mon ? mlet_sym(mon, oc_sym(ROCK_CLASS)) : oc_sym(ROCK_CLASS);
        // C ref: display.c GLYPH_STATUE_* branch — obj_color(STATUE) = CLR_WHITE.
        return { ch: sym, color: CLR_WHITE, dec: false, corpsenm: otmp.corpsenm,
                 female: (otmp.spe & 0x03) === 1 /* CORPSTAT_FEMALE */ };
    }
    // C ref: display.c GLYPH_BODY_* branch — a corpse is drawn with the dead
    // monster's color (mon_color(corpsenm)), NOT the corpse object's material
    // (e.g. a red mold's corpse is red, not the FLESH/brown default).
    if (otmp.otyp === CORPSE_OTYP && otmp.corpsenm != null && otmp.corpsenm >= 0) {
        const mon = monster_by_pmidx(otmp.corpsenm);
        return { ch: oc_sym(FOOD_CLASS), color: mon?.mcolor ?? NO_COLOR, dec: false, corpsenm: otmp.corpsenm };
    }
    // C ref: display.c reset_glyphmap — a boulder's symbol is
    // showsyms[SYM_BOULDER], i.e. an S_boulder override / `boulder:` option /
    // symset entry; absent that it falls back to the rock class symbol.
    if ((objects[otmp.otyp]?.mod_like ?? otmp.otyp) === BOULDER_OTYP) {
        const ov = symOverrideChar('S_boulder');
        if (ov) return { ch: ov, color: obj_color(otmp), dec: false };
    }
    // A generic object keeps its class symbol (potion '!', gem '*', book '+');
    // only the color is suppressed to the generic gray.
    const sym = oc_sym(otmp.oclass) || oc_sym(1);
    return { ch: sym, color: obj_color(otmp), dec: false };
}

// C ref: display.h random_obj_to_glyph(rng) — one random_object() draw, plus a
// SECOND random_monster() draw when that lands on CORPSE (the body glyph needs
// a species).  The `go.otg_temp` global in C exists only to keep those two
// draws in that order.
function random_obj_glyph() {
    const otyp = random_object(NUM_OBJECTS_D);
    if (otyp === CORPSE_OTYP) {
        const mon = monster_by_pmidx(random_monster());
        return { ch: oc_sym(FOOD_CLASS), color: mon?.mcolor ?? NO_COLOR, dec: false, hallucotyp: otyp,
                 glyph: (mon?.pmidx | 0) + GLYPH_BODY_OFF };
    }
    const o = objects[otyp];
    // C ref: display.c reset_glyphmap GLYPH_OBJ branch — a random object that
    // lands on BOULDER is drawn with showsyms[SYM_BOULDER] (the `boulder:`
    // option / symset entry), exactly like a real boulder.
    const bsym = (otyp === BOULDER_OTYP) ? symOverrideChar('S_boulder') : null;
    // C ref: display.c reset_glyphmap GLYPH_OBJ branch — sym from
    // objects[otyp].oc_class, colour from obj_color(otyp) with no dknown/
    // generic-object filtering (random_object never returns a generic).
    return { ch: bsym || oc_sym(o?.oc_class) || oc_sym(1), dec: false, hallucotyp: otyp,
             color: (o?.oc_color != null) ? o.oc_color : NO_COLOR, glyph: otyp + GLYPH_OBJ_OFF };
}

// C ref: display.h statue_to_glyph(obj, rng) Hallucination arm — a statue is
// seen as a random monster, and the gender pick is a second draw even though
// it only chooses between two glyph offsets that render identically.
function halluc_statue_glyph() {
    const mon = monster_by_pmidx(random_monster());
    const female = rn2_on_display_rng(2);
    return { ch: mlet_sym(mon, 'x'), color: mon?.mcolor ?? NO_COLOR, dec: false, hstatue: true,
             glyph: (mon?.pmidx | 0) + (female ? GLYPH_MON_FEM_OFF : GLYPH_MON_MALE_OFF) };
}

// C ref: display.h obj_to_glyph(obj, rn2_on_display_rng) as passed to
// tmp_at(DISP_FLASH, ...) for a flying missile: while hallucinating the flash
// is a freshly drawn random object (or monster, for a statue), costing the
// same display-RNG draws as map_object().  Returns a display cell.
export function flash_obj_glyph(otmp) {
    if (!otmp) return null;
    if (Hallucination_u())
        return (otmp.otyp === STATUE_OTYP) ? halluc_statue_glyph() : random_obj_glyph();
    const cell = object_glyph(otmp);
    cell.objotyp = otmp.otyp;
    cell.glyph = seen_obj_to_glyph(otmp);
    return cell;
}

// C ref: display.c tmp_at(DISP_FLASH | DISP_TETHER, glyph) / tmp_at(x, y) /
// tmp_at(DISP_END, 0 | BACKTRACK) as a closure.  `obj` is passed through
// obj_to_glyph() ONCE up front (so a hallucinating hero pays its display-RNG
// draws exactly once per flight).
// DISP_FLASH: step(x, y) newsym()s the previously flashed cell (a hallucinated
//   object pile re-rolls its display RNG there), then flashes the glyph on the
//   new square only when the hero can see it.  end(): restore the last cell.
// DISP_TETHER keeps visible tether cells until end(); BACKTRACK only draws
// and delays at visible locations, matching C's shown_on_map bookkeeping.
async function backtrack_tether(saved, count, draw) {
    for (let i = count - 1; i > 0; i--) {
        const p = saved[i], prev = saved[i - 1];
        if (p.shown) {
            newsym(p.x, p.y);
            p.shown = false;
        }
        if (cansee(prev.x, prev.y)) {
            prev.shown = true;
            draw(prev.x, prev.y);
            await flush_screen(0);
            await nh_delay_output();
        }
    }
}

export function tmp_at_flash(obj, tethered = false) {
    return tmp_at_flash_cell(flash_obj_glyph(obj), tethered);
}

// Same machinery for a caller-supplied display cell {ch, color, dec} (a cmap
// glyph such as boomhit()'s S_boomleft/S_boomright).  change(cell) is
// tmp_at(DISP_CHANGE, glyph).
export function tmp_at_flash_cell(glyph, tethered = false, always = false) {
    let fx = -1, fy = -1;
    const saved = [];
    const draw = (x, y) => {
        if (glyph) show_bg_glyph(x, y, glyph);
    };
    return {
        change(cell) { glyph = cell; },
        async step(x, y) {
            if (tethered) {
                if (saved.length >= TMP_AT_MAX_GLYPHS) return;
                let suppress = false;
                if (saved.length) {
                    const p = saved[saved.length - 1];
                    p.shown = cansee(p.x, p.y);
                    if (p.shown) {
                        const { show_beam_cell } = await import('./zap.js');
                        const u = game.u;
                        show_beam_cell(p.x, p.y, sgn_d(u.ux - p.x), sgn_d(u.uy - p.y), 2);
                    } else suppress = true;
                }
                const shown = cansee(x, y);
                saved.push({ x, y, shown });
                if (shown && !suppress)
                    draw(x, y);
                await flush_screen(0);
                return;
            }
            if (fx >= 0) { newsym(fx, fy); fx = fy = -1; }
            /* DISP_ALWAYS shows the glyph whether or not the hero can see <x,y> */
            if (!glyph || (!always && !cansee(x, y))) return;
            draw(x, y);
            fx = x; fy = y;
            await flush_screen(0); /* C ref: display.c:1292 make sure it shows up */
        },
        async end(backtrack = false) {
            if (tethered) {
                if (backtrack && saved.length > 1) {
                    await backtrack_tether(saved, saved.length, draw);
                    saved.length = 1;
                }
                for (const p of saved) if (p.shown) newsym(p.x, p.y);
                saved.length = 0;
                return;
            }
            if (fx >= 0) { newsym(fx, fy); fx = fy = -1; }
        },
    };
}

// C ref: display.h mon_to_glyph(&youmonst, rn2_on_display_rng) as a display
// cell: the hero's current form, or a fresh display-RNG species while
// Hallucinating.
export function youmonst_glyph_cell(form, female) {
    const mon = Hallucination_u() ? monster_by_pmidx(random_monster()) : form;
    return { ch: mlet_sym(mon, 'x'), color: (mon?.mcolor != null) ? mon.mcolor : NO_COLOR,
             dec: false, attr: female_attr(female) };
}

// C ref: display.h what_mon(monsndx(mon->data), rng) — while Hallucination
// every monster (pet, detected, worm tail, mimic) is redrawn as a fresh
// random species.
function halluc_mon_glyph() {
    const mon = monster_by_pmidx(random_monster());
    return { ch: mlet_sym(mon, 'x'), color: mon?.mcolor ?? NO_COLOR, dec: false };
}

// C ref: display.c map_object + see_nearby_objects — an undescribed potion/
// gem/spellbook within distu(x,y) <= neardist (a small rounded square around
// the hero) is observed: dknown is set, upgrading its glyph from generic
// class symbol to specific (real color).  Skipped while hallucinating
// (objects are randomized then).  observe_object() also does the
// '\'-discoveries bookkeeping (oc_encountered); consumes no RNG.
function maybe_observe_near_object(x, y) {
    const obj = vobj_at(x, y);
    if (!obj || obj.dknown || !obj_is_generic(obj)) return;
    if (game.u?.uhallu) return; // C ref: map_object's !Hallucination guard
    if (!cansee(x, y)) return; // C ref: map_object's `cansee(x, y)` guard (felt, remembered or detected objects are not observed)
    // C ref: display.c _map_location() — map_object() only runs when
    // !covers_objects(x, y); a pool/lava square hides what lies beneath.
    if (covers_objects(game.level?.at(x, y))) return;
    const ux = game.u?.ux, uy = game.u?.uy;
    if (ux == null || uy == null) return;
    const xr = game.u?.xray_range ?? 0;
    const r = (xr > 2) ? xr : 2;
    const neardist = (r * r) * 2 - r;
    const distu = (x - ux) * (x - ux) + (y - uy) * (y - uy);
    if (distu > neardist) return;
    obj.dknown = 1;
    observe_object(obj);
}

// C ref: display.c see_nearby_objects() — called from u_on_newpos() whenever
// the hero relocates (not Blind/Hallucinating/Swallowed): observes each
// nearby stack's top object and redisplays it if it was showing generic, so
// an object merely walked *near* (no newsym on its own tile) still upgrades.
// Same neardist scan as the hero's square; no RNG.  Unlike map_object(), the
// OBSERVE itself has no generic-object guard — every nearby unseen pile-top
// is observed (how e.g. a venom splat reaches the '\' list); only the
// REDISPLAY is gated on the glyph having been generic.
export function see_nearby_objects() {
    const u = game.u;
    if (!u || u.ux == null || u.uy == null) return;
    // C ref: dungeon.c u_on_newpos guard — !Blind && !Hallucination && !uswallow.
    if (Blind() || u.uhallu || u.uswallow) return;
    const x = u.ux, y = u.uy;
    const xr = u.xray_range ?? 0;
    const r = (xr > 2) ? xr : 2;
    const neardist = (r * r) * 2 - r;
    for (let iy = y - r; iy <= y + r; iy++) {
        for (let ix = x - r; ix <= x + r; ix++) {
            if (!isok(ix, iy)) continue;
            const obj = vobj_at(ix, iy);
            // skip if no object or already seen up close
            if (!obj || obj.dknown) continue;
            // skip if the spot can't be seen or is too far (diagonal)
            if (!cansee(ix, iy)) continue;
            const distu = (ix - x) * (ix - x) + (iy - y) * (iy - y);
            if (distu > neardist) continue;
            // C: "operate on remembered glyph rather than current one" -- a
            // trap/other glyph remembered over the object (e.g. after magic
            // mapping) is not generic, so no redisplay.
            // C: glyph_is_generic_object(levl[ix][iy].glyph)
            const rg = glyph_parts(game.level?.at(ix, iy)?.glyph);
            const wasGeneric = rg?.kind === 'object' && rg.otyp < MAXOCLASSES;
            obj.dknown = 1;
            observe_object(obj);
            if (wasGeneric) newsym(ix, iy);
        }
    }
}

// Topmost visible object at (x, y).  C ref: display.h vobj_at.
// C ref: you.h:411 — u.bc_felt bit masks (duplicated from ball.js, which
// imports this module).
const BC_BALL_D = 0x01, BC_CHAIN_D = 0x02;

export function vobj_at(x, y) {
    const objs = game.level?.objects;
    if (!objs) return null;
    let top = null;
    for (const o of objs) {
        if (o.where === OBJ_FLOOR && o.ox === x && o.oy === y) top = o;
    }
    return top;
}

// C ref: display.h obj_is_piletop(obj) — the topmost floor object at (x,y) is a
// "pile top" when there is at least one more object beneath it in the tile's
// nexthere chain, with the boulder exception: a boulder hides the pile beneath
// it (so it is only a pile top when the object directly under it is also a
// boulder).  A pile-top object glyph carries MG_OBJPILE, which the tty draws in
// reverse video when iflags.hilite_pile (and use_inverse) are set.  `top` must
// be the topmost object at its tile (as returned by vobj_at).
export function obj_is_piletop(top) {
    if (!top || top.where !== OBJ_FLOOR) return false;
    const objs = game.level?.objects;
    if (!objs) return false;
    let beneath = null;
    for (const o of objs) {
        if (o.where === OBJ_FLOOR && o.ox === top.ox && o.oy === top.oy && o !== top)
            beneath = o; // last-seen colocated non-top object == directly beneath the top
    }
    if (!beneath) return false;
    if (top.otyp === BOULDER_OTYP && beneath.otyp !== BOULDER_OTYP) return false;
    return true;
}

// C ref: win/tty/wintty.c tty_print_glyph — `term_start_attr(iflags.wc2_petattr)`
// for an MG_PET glyph under iflags.hilite_pet.  wc2_petattr holds wintype.h's
// numbering (bold 1, dim 2, italic 3, uline 4, blink 5, inverse 7, default
// ATR_INVERSE); the cell grid uses terminal.js's bits, and this tty has no
// dim/italic/blink capability, so those draw plain.
function pet_attr() {
    const a = game.iflags?.wc2_petattr;
    if (a === undefined) return ATR_INVERSE;
    return a === 1 ? ATR_BOLD : a === 4 ? ATR_UNDERLINE : a === 7 ? ATR_INVERSE : 0;
}

// C ref: win/tty/wintty.c tty_print_glyph — a pile-top object glyph (MG_OBJPILE)
// is drawn with ATR_INVERSE when iflags.hilite_pile && iflags.use_inverse.
// use_inverse defaults On (only toggled via the Advanced options which the
// recorded sessions never touch), so an unset flag counts as on.
function pile_attr(pile) {
    return (pile && game.flags?.hilite_pile && game.flags?.use_inverse !== false)
        ? ATR_INVERSE : 0;
}

// C ref: win/tty/wintty.c tty_print_glyph — a MG_FEMALE glyph (female monster,
// pet, steed, or the hero) is drawn ATR_INVERSE when `wizard && iflags.wizmgender`
// and use_inverse.  A pet with hilite_pet takes the petattr arm first.
export function female_attr(female) {
    return (female && game.flags?.debug && game.iflags?.wizmgender
            && game.flags?.use_inverse !== false) ? ATR_INVERSE : 0;
}

// C ref: win/tty/wintty.c tty_print_glyph — MG_BW_ENGR (a corridor engraving
// whose glyph collides with plain corridor's, see engraving_glyph() above)
// draws ATR_INVERSE under the same use_inverse gate as MG_OBJPILE, but is NOT
// additionally gated on hilite_pile.
export function bg_attr(bg) {
    return pile_attr(bg?.pile)
        || ((bg?.bwEngr && game.flags?.use_inverse !== false) ? ATR_INVERSE : 0)
        || female_attr(bg?.female);
}

// show_glyph() of a background_glyph() result.  A hallucinated STATUE is drawn
// as a random MONSTER glyph (display.h statue_to_glyph), which C's glyph_at()
// then reports as glyph_is_monster() although no monster stands there (getpos
// 'm' jumps to it, farlook names it with rndmonnam()): disp_hstatue records it.
function show_bg_glyph(x, y, bg) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    const glyph = (bg.objotyp || bg.hallucotyp || bg.hstatue) ? bg.glyph : undefined;
    // display.c:2072: distinct object glyphs repaint even if the cells match.
    if (glyph !== undefined && loc.disp_objglyph !== undefined && loc.disp_objglyph !== glyph)
        loc._gchg = true;
    show_glyph_cell(x, y, bg.ch, bg.color, bg.dec, bg.attr ?? bg_attr(bg), false, false, !!bg.pile);
    loc.disp_objglyph = glyph;
    loc.disp_hstatue = !!bg.hstatue;
    loc.disp_trap = !!bg.trap;
    loc.disp_objotyp = bg.objotyp || 0;
    loc.disp_hallucobj = bg.hallucotyp ?? 0;
}

// The long worm whose TAIL segment stands on (x,y), if any.  C ref: worm.c
// place_worm_seg() writes the worm's own pointer into svl.level.monsters[x][y]
// for every tail square, so this is one half of C's single monster grid; this
// port keeps the segments in a side list on the level (worm.js
// place_worm_seg()).  Defined here, next to m_at(), because worm.js already
// imports display.js and the reverse edge would close a module cycle through
// makemon.js.
export function worm_seg_owner_at(x, y) {
    for (const s of game.level?.wormsegs || [])
        if (s.x === x && s.y === y) return s.worm;
    return null;
}

// Monster at (x, y).  C ref: rm.h m_at(x,y) = svl.level.monsters[x][y].
// A ridden steed has been removed from the map grid (remove_monster in
// mount_steed) but remains in the fmon chain, so it must NOT be reported by the
// grid lookup even though it is still a live level monster colocated with the
// hero.
//
// A long worm's TAIL squares are part of that same grid and hold the worm
// itself: worm.c place_worm_seg() assigns svl.level.monsters[x][y] = worm for
// each segment.  Reporting only the head made every tail square read as empty,
// so hack.c monster_nearby() found nothing next to the hero and the safe_wait
// guard let `s`/`.` spend a turn C refuses (seed0360 step 154, and from there
// the whole rest of the session).  Callers distinguish the two the way C does,
// by comparing (x,y) against the returned monster's own mx/my.
export function m_at(x, y) {
    const mons = game.level?.monsters;
    if (!mons) return worm_seg_owner_at(x, y);
    for (const m of mons) {
        if (m.mridden || m.mgridoff || ((m.mstate || 0) & MON_DETACH)) continue;
        if (m.mx === x && m.my === y) return m;
    }
    return worm_seg_owner_at(x, y);
}

// Glyph (symbol + color) for a monster.  C ref: display.c mon_color /
// def_monsyms: symbol = monster class char, color = mons[].mcolor.
// A disguised monster (m_ap_type set, e.g. a mimic appearing as an object or
// furniture, or stock_room's chest-mimics) renders as its disguise, not its
// own class letter — exactly like C's display.c mon_to_glyph / map_object,
// which calls obj_to_glyph(mappearance) / cmap_to_glyph(mappearance).
function monster_glyph(mon, reveal = false) {
    if (!mon) return null;
    const apt = reveal ? M_AP_NOTHING : M_AP_TYPE(mon);
    // C ref: display.c display_monster() M_AP_FURNITURE arm — show_glyph(x, y,
    // cmap_to_glyph(mappearance)).  No what_mon(), so no hallucination re-roll:
    // a mimic posing as a throne shows the throne even while hallucinating.
    if (apt === M_AP_FURNITURE && mon.mappearance != null)
        return furniture_mimic_glyph(mon.mappearance | 0);
    // C ref: display.c display_monster() — the whole function funnels through
    // what_mon()/map_object(), so while Hallucination the species (and, for an
    // M_AP_OBJECT mimic, the fake object) is re-rolled off the display rng on
    // EVERY draw.  One draw per rendered monster, in newsym()'s call order.
    if (Hallucination_u()) {
        if (apt === M_AP_OBJECT && mon.mappearance != null) {
            if (mon.mappearance !== STATUE_OTYP) return random_obj_glyph();
            /* display_monster() map_object(): obj_to_glyph -> statue_to_glyph,
               then the hero_memory arm remembers a hallucinated STATUE as a
               second, independently drawn random object (`levl[x][y].glyph =
               random_obj_to_glyph()`), while the monster glyph is only what is
               shown.  `mem` carries that remembered glyph, as background_glyph()
               does for a real statue. */
            const sg = halluc_statue_glyph();
            if (game.level?.flags?.hero_memory) sg.mem = random_obj_glyph();
            return sg;
        }
        return halluc_mon_glyph();
    }
    // C ref: display.c display_monster() M_AP_MONSTER arm —
    // monnum_to_glyph(what_mon(mappearance), gender).
    if (apt === M_AP_MONSTER && mon.mappearance != null) {
        const md = monster_by_pmidx(mon.mappearance | 0);
        if (md) {
            const colorType = mon.data?.mod_like === md.pmidx ? mon.data : md;
            return { ch: mlet_sym(md, 'x'), color: colorType.mcolor ?? NO_COLOR,
                     dec: false,
                         female: !!mon.female };
        }
    }
    if (apt === M_AP_OBJECT && mon.mappearance != null)
        return mimic_object_glyph(mon).glyph;
    const d = mon.data || {};
    const sym = mlet_sym(d, 'x');
    const color = (d.mcolor != null) ? d.mcolor : NO_COLOR;
    return { ch: sym, color, dec: false, female: !!mon.female };
}

// Appear as an object: same glyph the floor object would draw.  C ref:
// display.c map_object/obj_to_glyph(mappearance) for an M_AP_OBJECT mon.
// Returns { glyph, otyp }, otyp being what that glyph decodes back to
// (glyph_to_obj), which pager.c object_from_map() names.
//
// C's fake `obj` (cg.zeroobj copy) never sets oclass, so it stays 0 —
// obj_is_generic()'s oclass==POTION_CLASS test can't fire (a mimicked
// potion always shows true), but its otyp-keyed gem/glass/spellbook
// tests still do.  The resulting "generic" glyph then collides with
// STRANGE_OBJECT (otyp 0)'s own glyph, decoding to ILLOBJ_CLASS (']')
// and falling outside glyph_is_generic_object()'s bound — so the
// close-range observe-upgrade never applies either: a mimic disguised
// as a gem/glass-gem or spellbook ALWAYS shows as a plain strange
// object, at any distance, discovered or not.
export function mimic_object_glyph(mon) {
    const ap = mon.mappearance;
    if ((ap >= FIRST_REAL_GEM && ap <= LAST_GLASS_GEM)
        || (ap >= FIRST_SPELL && ap <= LAST_SPELL)) {
        return { otyp: 0, glyph: object_glyph({ otyp: 0, oclass: 1 /* ILLOBJ_CLASS */,
                                                corpsenm: -1, dknown: 1 }) };
    }
    return { otyp: ap, glyph: object_glyph({
        otyp: ap,
        oclass: objects[ap]?.oclass ?? 1,
        corpsenm: mimic_obj_corpsenm(mon),
        dknown: 1,
    }) };
}

// C ref: display.c display_monster()'s worm_tail arm — a tail square draws the
// PM_LONG_WORM_TAIL pseudo-monster (monnum_to_glyph/petnum_to_glyph), NOT the
// worm's own 'w'.  mons[PM_LONG_WORM_TAIL] carries mlet S_WORM_TAIL ('~') and
// mcolor CLR_BROWN, which is exactly what the recorded tty stream shows next to
// a long worm.  Hallucination is handled by the caller: C runs the tail number
// through what_mon() too, so it takes monster_glyph()'s halluc arm instead.
let _worm_tail_data;
function worm_tail_glyph() {
    if (_worm_tail_data === undefined) {
        const idx = name_to_pmidx('long worm tail');
        _worm_tail_data = (idx != null && idx >= 0) ? monster_by_pmidx(idx) : null;
    }
    const d = _worm_tail_data || {};
    return { ch: mlet_sym(d, '~'),
             color: (d.mcolor != null) ? d.mcolor : CLR_BROWN, dec: false };
}

// C ref: display.c display_monster() M_AP_FURNITURE — cmap_to_glyph(sym) drawn
// as the terrain that cmap index stands for.  cmap_to_glyph(S_altar) is
// altar_to_glyph(AM_NEUTRAL), and no stairway lookup is made: the disguise
// carries its own up/down/branch variant in the index.
export function furniture_mimic_glyph(sym) {
    const dec = useDECgraphics('S_upladder');
    if (sym <= S_trwall) return wall_cmap_glyph(sym);
    if (sym >= S_upstair && sym <= S_brdnladder) {
        const down = ((sym - S_upstair) & 1) === 1;
        const branch = sym >= S_brupstair;
        const ladder = sym === S_upladder || sym === S_dnladder
            || sym === S_brupladder || sym === S_brdnladder;
        if (ladder) {
            const color = branch ? CLR_YELLOW : CLR_BROWN;
            return { ch: dec ? (down ? 'z' : 'y') : (down ? '>' : '<'), color, dec: !!dec };
        }
        const ch = (rogue_symset() && !branch) ? '%' : down ? '>' : '<';
        return { ch, color: branch ? CLR_YELLOW : NO_COLOR, dec: false };
    }
    const fake = {
        typ: cmap_to_type_d(sym),
        horizontal: (sym === S_hodoor || sym === S_hcdoor) ? 1 : 0,
        doormask: (sym === S_vodoor || sym === S_hodoor) ? D_ISOPEN
            : (sym === S_vcdoor || sym === S_hcdoor) ? D_CLOSED : D_NODOOR,
        altarmask: AM_NEUTRAL,
        drawbridgemask: 0,
        waslit: sym === S_litcorr,
    };
    return native_terrain_glyph(fake, 0, 0);
}

// C ref: display.c display_monster() — a mimic seen PHYSICALLY_SEEN posing as
// an object (map_object) or furniture (`lev->glyph = glyph`) overwrites the
// hero's memory of the square with its disguise, and is not displayed as a
// monster.  m_ap_type is a string in this port's live paths, numeric elsewhere.
function mimics_an_object(mon) {
    if (mon?.mappearance == null) return false;
    const t = M_AP_TYPE(mon);
    return t === M_AP_OBJECT || t === M_AP_FURNITURE;
}

// C ref: display.c display_monster() `sensed` — a disguised monster the hero
// senses (telepathy, Detect_monsters, Protection_from_shape_changers) shows
// as itself.
function mimic_sensed(mon) {
    return M_AP_TYPE(mon) !== M_AP_NOTHING
        && !!(_prot_shape_changers() || _sensemon(mon));
}

// C ref: display.h see_with_infrared(mon) = (!Blind && Infravision &&
// infravisible(mon->data) && couldsee(mon->mx, mon->my)).  TRUE when a
// warm-blooded monster sits in the hero's line of sight but on a square too
// dark to physically see; the hero's infravision reveals it.
export function see_with_infrared(mon) {
    return !!mon && !Blind() && Infravision()
        && infravisible(mon.data) && couldsee(mon.mx, mon.my);
}

// C ref: hack.h MATCH_WARN_OF_MON(mon) — Warn_of_mon (a wielded Sting/Orcrist
// = svc.context.warntype.obj; a vampire hero's polysense() = warntype.polyd;
// a purple worm hero's shrieker = warntype.species) senses matching monsters
// at any distance, like telepathy, drawing the real monster glyph.
export function match_warn_of_mon(mon) {
    if (!mon?.data) return false;
    const u = game.u, p = u?.uprops || {};
    if (!((p.HWarn_of_mon | 0) || (p.EWarn_of_mon | 0)
          || ((u?.uprops_extrinsic || {})[32 /* WARN_OF_MON */] | 0))) return false;
    const wt = game.context?.warntype || {};
    const m2 = mflags2_of(mon.data);
    return (((wt.obj | 0) & m2) !== 0)
        || (((wt.polyd | 0) & m2) !== 0)
        || (!!wt.species && wt.species.pmidx === mon.data.pmidx);
}

// C ref: display.h _tp_sensemon(mon) — telepathy senses any monster with a mind:
// unconditionally while blind and telepathic, otherwise only inside the range a
// worn ESP source confers (worn.c recalc_telepat_range()).  This port has no
// source of INTRINSIC telepathy yet, so the HTelepat reads below are inert.
export function tp_sensemon(mtmp) {
    if (!mtmp || mindless(mtmp.data)) return false;
    const u = game.u || {}, p = u.uprops || {};
    // C: `Unblind_telepat && mdistu(mon) <= u.unblind_telepat_range` — with no
    // ESP source the range is -1, which fails the distance test on its own.
    const range = recalc_telepat_range();
    // C: Blind_telepat == HTelepat || ETelepat, and it ignores the range.
    if (Blind() && (Blind_telepat() || range > 0)) return true;
    const dx = mtmp.mx - (u.ux ?? 0), dy = mtmp.my - (u.uy ?? 0);
    return dx * dx + dy * dy <= range;
}

// C ref: display.h canseemon(mon) — (cansee(mx,my) || see_with_infrared(mon))
// && mon_visible(mon).  The infravision arm is NOT optional: an infravision
// race (dwarf/elf/gnome/orc) spots a warm monster on an unlit square in line of
// sight, which is exactly where a dark-corridor arrival/attack message comes
// from.  mon_visible: (!minvis || See_invisible) && !mundetected.
export function canseemon_shared(mtmp) {
    if (!mtmp) return false;
    // C ref: display.h _canseemon() — a long worm is seen if any segment is.
    if (mtmp.wormno) {
        if (!(hooks.worm_known?.(mtmp))) return false;
    } else if (!(cansee(mtmp.mx, mtmp.my) || see_with_infrared(mtmp))) return false;
    return mon_visible(mtmp);
}

hooks.canseemon = canseemon_shared;

// C ref: display.h _mon_visible(mon) — (!minvis || See_invisible) && !mundetected.
// Assumes the caller has established that the hero can see the SQUARE; newsym()
// relies on this to decide whether to draw the monster glyph at all.
function mon_visible(mtmp) {
    if (!mtmp) return false;
    if (mtmp.minvis && !See_invisible_hero()) return false;
    return !mtmp.mundetected;
}

// True when the active symset uses VT100 line-drawing (DECgraphics).  C ref:
// drawing.c symset[] / dat/symbols — without it the default ASCII glyphs
// (defsym.h PCHAR) are used for walls/floor/doorways.
export function useDECgraphics(symbol) {
    if (rogue_symset()) return false;
    const name = String(game.symset || '');
    if (/^dec/i.test(name)) return true;
    // dat/symbols: curses uses DEC handling but leaves doors, ladders,
    // water, altars, and the top/bottom swallow edges at their defaults.
    return /^curses$/i.test(name) && (!symbol || CURSES_DEC_SYMBOLS.has(symbol));
}

const CURSES_DEC_SYMBOLS = new Set([
    'S_vwall', 'S_hwall', 'S_tlcorn', 'S_trcorn', 'S_blcorn', 'S_brcorn',
    'S_crwall', 'S_tuwall', 'S_tdwall', 'S_tlwall', 'S_trwall', 'S_ndoor',
    'S_bars', 'S_tree', 'S_room', 'S_corr', 'S_litcorr', 'S_engrcorr',
    'S_ice', 'S_vodbridge', 'S_hodbridge', 'S_vbeam', 'S_hbeam',
    'S_sw_ml', 'S_sw_mr', 'S_expl_ml', 'S_expl_mr',
]);

// C ref: do.c:1666 `assign_graphics(Is_rogue_level(newlevel) ? ROGUESET : ...)`.
// symbols.c init_rogue_symbols() builds ROGUESET from the plain ASCII defsyms[]
// (a symset file whose Restrictions line says "primary" — which DECgraphics is —
// never reaches it), then overrides three door cmaps to '+' and both staircases
// to '%', and swaps four object classes (drawing.c def_r_oc_syms: armor ']',
// amulet ',', food ':', coin '*').  Monster symbols and every colour are
// unchanged: the rogue-colour paths in reset_glyphmap all require
// HAS_ROGUE_IBM_GRAPHICS, i.e. SYMHANDLING(H_IBM), which a DEC/ASCII build is
// not.
export function rogue_symset() {
    return game._rogueSet ?? Is_rogue_level(game.u?.uz);
}

// ── Terrain to display character + color + DEC flag ──
// C ref: defsym.h S_* cmap symbol indices for walls.
const S_stone = 0, S_vwall = 1, S_hwall = 2, S_tlcorn = 3, S_trcorn = 4,
    S_blcorn = 5, S_brcorn = 6, S_crwall = 7, S_tuwall = 8, S_tdwall = 9,
    S_tlwall = 10, S_trwall = 11;

// C ref: display.c wall_angle support tables — all results expressed for a
// tdwall (T walls rotated) / bottom-right (single crosswalls rotated).
const wall_matrix = [
    /* T_d (tdwall) */ [S_stone, S_tlcorn, S_trcorn, S_hwall, S_tdwall],
    /* T_l (tlwall) */ [S_stone, S_trcorn, S_brcorn, S_vwall, S_tlwall],
    /* T_u (tuwall) */ [S_stone, S_brcorn, S_blcorn, S_hwall, S_tuwall],
    /* T_r (trwall) */ [S_stone, S_blcorn, S_tlcorn, S_vwall, S_trwall],
];
const T_stone = 0, T_tlcorn = 1, T_trcorn = 2, T_hwall = 3, T_tdwall = 4;
const T_d = 0, T_l = 1, T_u = 2, T_r = 3;

const cross_matrix = [
    /* C_bl */ [S_brcorn, S_blcorn, S_tlcorn, S_tuwall, S_trwall, S_crwall],
    /* C_tl */ [S_blcorn, S_tlcorn, S_trcorn, S_trwall, S_tdwall, S_crwall],
    /* C_tr */ [S_tlcorn, S_trcorn, S_brcorn, S_tdwall, S_tlwall, S_crwall],
    /* C_br */ [S_trcorn, S_brcorn, S_blcorn, S_tlwall, S_tuwall, S_crwall],
];
const C_bl = 0, C_tl = 1, C_tr = 2, C_br = 3;
const C_trcorn = 0, C_brcorn = 1, C_blcorn = 2, C_tlwall = 3, C_tuwall = 4, C_crwall = 5;

// C ref: display.c — `only(sv, bits)` macro.
function _only(sv, bits) { return ((sv & bits) && !(sv & ~bits)); }

// C ref: display.c wall_angle(lev) — choose the wall cmap index from wall
// type, wall mode (WM_MASK), and the seen vector.  Assumes seenv != 0.
export function wall_angle(lev) {
    let seenv = lev.seenv & 0xff;
    const wm = lev.wall_info & WM_MASK;
    let row, col, idx;
    switch (lev.typ) {
    case TUWALL:
        row = wall_matrix[T_u];
        seenv = (seenv >> 4 | seenv << 4) & 0xff; /* rotate to tdwall */
        return do_twall(lev, row, seenv, wm);
    case TLWALL:
        row = wall_matrix[T_l];
        seenv = (seenv >> 2 | seenv << 6) & 0xff;
        return do_twall(lev, row, seenv, wm);
    case TRWALL:
        row = wall_matrix[T_r];
        seenv = (seenv >> 6 | seenv << 2) & 0xff;
        return do_twall(lev, row, seenv, wm);
    case TDWALL:
        row = wall_matrix[T_d];
        return do_twall(lev, row, seenv, wm);

    case SDOOR:
        if (lev.horizontal) return hwall_angle(seenv, wm);
        /* falls through to VWALL */
    case VWALL:
        switch (wm) {
        case 0:  idx = seenv ? S_vwall : S_stone; break;
        case 1:  idx = (seenv & (SV1 | SV2 | SV3 | SV4 | SV5)) ? S_vwall : S_stone; break;
        case 2:  idx = (seenv & (SV0 | SV1 | SV5 | SV6 | SV7)) ? S_vwall : S_stone; break;
        default: idx = S_stone; break;
        }
        return idx;

    case HWALL:
        return hwall_angle(seenv, wm);

    case TLCORNER:
        return set_corner(lev, S_tlcorn, (SV3 | SV4 | SV5), SV4, seenv, wm);
    case TRCORNER:
        return set_corner(lev, S_trcorn, (SV5 | SV6 | SV7), SV6, seenv, wm);
    case BLCORNER:
        return set_corner(lev, S_blcorn, (SV1 | SV2 | SV3), SV2, seenv, wm);
    case BRCORNER:
        return set_corner(lev, S_brcorn, (SV7 | SV0 | SV1), SV0, seenv, wm);

    case CROSSWALL:
        return crosswall_angle(seenv, wm);

    default:
        return S_stone;
    }
}

function hwall_angle(seenv, wm) {
    switch (wm) {
    case 0:  return seenv ? S_hwall : S_stone;
    case 1:  return (seenv & (SV3 | SV4 | SV5 | SV6 | SV7)) ? S_hwall : S_stone;
    case 2:  return (seenv & (SV0 | SV1 | SV2 | SV3 | SV7)) ? S_hwall : S_stone;
    default: return S_stone;
    }
}

function do_twall(lev, row, seenv, wm) {
    let col;
    switch (wm) {
    case 0:
        if (seenv === SV4) col = T_tlcorn;
        else if (seenv === SV6) col = T_trcorn;
        else if ((seenv & (SV3 | SV5 | SV7)) || ((seenv & SV4) && (seenv & SV6))) col = T_tdwall;
        else if (seenv & (SV0 | SV1 | SV2)) col = (seenv & (SV4 | SV6)) ? T_tdwall : T_hwall;
        else col = T_stone;
        break;
    case 1: /* WM_T_LONG */
        if ((seenv & (SV3 | SV4)) && !(seenv & (SV5 | SV6 | SV7))) col = T_tlcorn;
        else if ((seenv & (SV6 | SV7)) && !(seenv & (SV3 | SV4 | SV5))) col = T_trcorn;
        else if ((seenv & SV5) || ((seenv & (SV3 | SV4)) && (seenv & (SV6 | SV7)))) col = T_tdwall;
        else col = T_stone; /* only SV0|SV1|SV2 */
        break;
    case 2: /* WM_T_BL */
        if (_only(seenv, SV4 | SV5)) col = T_tlcorn;
        else if ((seenv & (SV0 | SV1 | SV2 | SV7)) && !(seenv & (SV3 | SV4 | SV5))) col = T_hwall;
        else if (_only(seenv, SV6)) col = T_stone;
        else col = T_tdwall;
        break;
    case 3: /* WM_T_BR */
        if (_only(seenv, SV5 | SV6)) col = T_trcorn;
        else if ((seenv & (SV0 | SV1 | SV2 | SV3)) && !(seenv & (SV5 | SV6 | SV7))) col = T_hwall;
        else if (_only(seenv, SV4)) col = T_stone;
        else col = T_tdwall;
        break;
    default:
        col = T_stone;
        break;
    }
    return row[col];
}

// C ref: display.c set_corner macro.
function set_corner(lev, which, outer, inner, seenv, wm) {
    switch (wm) {
    case 0:           return which;
    case WM_C_OUTER:  return (seenv & outer) ? which : S_stone;
    case WM_C_INNER:  return (seenv & ~inner) ? which : S_stone;
    default:          return S_stone;
    }
}

function crosswall_angle(seenv, wm) {
    let row, col, idx;
    switch (wm) {
    case 0:
        if (seenv === SV0) idx = S_brcorn;
        else if (seenv === SV2) idx = S_blcorn;
        else if (seenv === SV4) idx = S_tlcorn;
        else if (seenv === SV6) idx = S_trcorn;
        else if (!(seenv & ~(SV0 | SV1 | SV2)) && ((seenv & SV1) || seenv === (SV0 | SV2))) idx = S_tuwall;
        else if (!(seenv & ~(SV2 | SV3 | SV4)) && ((seenv & SV3) || seenv === (SV2 | SV4))) idx = S_trwall;
        else if (!(seenv & ~(SV4 | SV5 | SV6)) && ((seenv & SV5) || seenv === (SV4 | SV6))) idx = S_tdwall;
        else if (!(seenv & ~(SV0 | SV6 | SV7)) && ((seenv & SV7) || seenv === (SV0 | SV6))) idx = S_tlwall;
        else idx = S_crwall;
        return idx;
    case WM_X_TL:
        row = cross_matrix[C_tl]; seenv = (seenv >> 4 | seenv << 4) & 0xff;
        return do_crwall(row, seenv);
    case WM_X_TR:
        row = cross_matrix[C_tr]; seenv = (seenv >> 6 | seenv << 2) & 0xff;
        return do_crwall(row, seenv);
    case WM_X_BL:
        row = cross_matrix[C_bl]; seenv = (seenv >> 2 | seenv << 6) & 0xff;
        return do_crwall(row, seenv);
    case WM_X_BR:
        row = cross_matrix[C_br];
        return do_crwall(row, seenv);
    case WM_X_TLBR:
        if (_only(seenv, SV1 | SV2 | SV3)) return S_blcorn;
        if (_only(seenv, SV5 | SV6 | SV7)) return S_trcorn;
        if (_only(seenv, SV0 | SV4)) return S_stone;
        return S_crwall;
    case WM_X_BLTR:
        if (_only(seenv, SV0 | SV1 | SV7)) return S_brcorn;
        if (_only(seenv, SV3 | SV4 | SV5)) return S_tlcorn;
        if (_only(seenv, SV2 | SV6)) return S_stone;
        return S_crwall;
    default:
        return S_stone;
    }
}

function do_crwall(row, seenv) {
    if (seenv === SV4) return S_stone;
    seenv = seenv & ~SV4; /* strip SV4 */
    let col;
    if (seenv === SV0) col = C_brcorn;
    else if (seenv & (SV2 | SV3)) {
        if (seenv & (SV5 | SV6 | SV7)) col = C_crwall;
        else if (seenv & (SV0 | SV1)) col = C_tuwall;
        else col = C_blcorn;
    } else if (seenv & (SV5 | SV6)) {
        if (seenv & (SV1 | SV2 | SV3)) col = C_crwall;
        else if (seenv & (SV0 | SV7)) col = C_tlwall;
        else col = C_trcorn;
    } else if (seenv & SV1) {
        col = (seenv & SV7) ? C_crwall : C_tuwall;
    } else if (seenv & SV7) {
        col = (seenv & SV1) ? C_crwall : C_tlwall;
    } else {
        col = C_crwall;
    }
    return row[col];
}

// C ref: display.c back_to_glyph + drawing.c defsyms.  Walls follow the
// active symset: DECgraphics VT100 line-drawing, else default ASCII.
// Map an S_* wall cmap index to a glyph descriptor.
const _WALL_DEC = {
    [S_vwall]: 'x', [S_hwall]: 'q', [S_tlcorn]: 'l', [S_trcorn]: 'k',
    [S_blcorn]: 'm', [S_brcorn]: 'j', [S_crwall]: 'n', [S_tuwall]: 'v',
    [S_tdwall]: 'w', [S_tlwall]: 'u', [S_trwall]: 't',
};
const _WALL_ASCII = {
    [S_vwall]: '|', [S_hwall]: '-', [S_tlcorn]: '-', [S_trcorn]: '-',
    [S_blcorn]: '-', [S_brcorn]: '-', [S_crwall]: '-', [S_tuwall]: '-',
    [S_tdwall]: '-', [S_tlwall]: '|', [S_trwall]: '|',
};
const _WALL_NAME = {
    [S_vwall]: 'S_vwall', [S_hwall]: 'S_hwall', [S_tlcorn]: 'S_tlcorn', [S_trcorn]: 'S_trcorn',
    [S_blcorn]: 'S_blcorn', [S_brcorn]: 'S_brcorn', [S_crwall]: 'S_crwall', [S_tuwall]: 'S_tuwall',
    [S_tdwall]: 'S_tdwall', [S_tlwall]: 'S_tlwall', [S_trwall]: 'S_trwall',
};
// C ref: display.c clear_glyph_buffer()/show_glyph(GLYPH_UNEXPLORED) — the
// S_unexplored symbol (blank unless SYMBOLS=S_unexplored:c).
function unexplored_ch() {
    return symOverrideChar('S_unexplored') || ' ';
}
// C ref: display.c back_to_glyph S_stone — the seen-but-solid cell, which
// SYMBOLS=S_stone:c may draw as something other than a blank.
function stone_glyph() {
    return { ch: symOverrideChar('S_stone') || ' ', color: NO_COLOR, dec: false };
}
function wall_cmap_glyph(idx) {
    if (idx === S_stone || idx == null) return stone_glyph();
    const ov = symOverrideChar(_WALL_NAME[idx]);
    if (ov) return { ch: ov, color: wall_cmap_color(), dec: false, wall: true };
    // C ref: dat/symbols plain changes only the nine corner/junction walls.
    if (/^plain$/i.test(game.symset || '') && idx >= S_tlcorn && idx <= S_trwall)
        return { ch: '+', color: wall_cmap_color(), dec: false, wall: true };
    const dec = useDECgraphics();
    const ch = dec ? _WALL_DEC[idx] : _WALL_ASCII[idx];
    return { ch: ch ?? (dec ? 'q' : '-'), color: wall_cmap_color(), dec, wall: true };
}

// C ref: display.h cmap_walls_to_glyph() + display.c reset_glyphmap's
// wall_color(): picks a wall's glyph/colour from the per-branch
// GLYPH_CMAP_*_OFF range, checked in this priority — mines, hell, knox,
// sokoban, main.  wallcolors[] defaults to CLR_GRAY everywhere; only a
// loaded symset's `G_<wall>_<region>: /col` lines override it, and
// dat/symbols' DECgraphics set (used by these recordings) gives /brown to
// the mines, /red to Gehennom, /yellow to Knox, /blue to Sokoban, leaving
// the main dungeon gray — which emits no tty escape and records as NO_COLOR.
function wall_cmap_color() {
    const uz = game.u?.uz;
    if (!uz) return NO_COLOR;
    // C ref: display.c:2677 — those per-region colours exist only inside a
    // symset's IBMgraphics/curses/DECgraphics/Enhanced blocks; a session with
    // no `symset:` option keeps the gray defaults (NO_COLOR).
    if (!/^(dec|ibm|curses|enhanced)/i.test(String(game.symset || ''))) return NO_COLOR;
    // C ref: glyphs.c apply_customizations() `if (iflags.customcolors && ...)` and
    // reset_customcolors() — with the option off the G_ colours are cleared.
    if (game.flags?.customcolors === false || game.iflags?.customcolors === false) return NO_COLOR;
    if (game.mines_dnum != null && uz.dnum === game.mines_dnum) return CLR_BROWN;
    if (In_hell(uz)) return CLR_RED;
    if (Is_knox_level(uz)) return CLR_YELLOW;
    if (In_sokoban(uz)) return CLR_BLUE;
    return NO_COLOR;
}

// Render a wall/SDOOR cell, applying wall_angle (mode + seenv) so walls only
// show from the angles C would draw them.  C ref: back_to_glyph wall case:
//   idx = ptr->seenv ? wall_angle(ptr) : S_stone;
function wall_glyph_for(loc) {
    const idx = wall_cmap_index(loc);
    return wall_cmap_glyph(idx);
}

// Semantic counterpart to wall_glyph_for() for messages which name the
// projected background rather than drawing it.
export function wall_shows_as_stone(loc) {
    return wall_cmap_index(loc) === S_stone;
}

function wall_cmap_index(loc) {
    return loc.seenv ? wall_angle(loc) : S_stone;
}

// C ref: stairs.c stairway_at — find the stairway node at (x,y).  mklev builds
// gs.stairs as a `next`-linked list; sp_lev's own stair/ladder makers push onto
// a plain array instead, so walk whichever shape is present (walking an array
// as a list silently found nothing, which made known_branch_stairs() answer
// FALSE on every special level).
export function stairway_at(x, y) {
    const head = game.stairs;
    if (Array.isArray(head)) {
        for (const s of head) if (s && s.sx === x && s.sy === y) return s;
        return null;
    }
    for (let s = head; s; s = s.next)
        if (s.sx === x && s.sy === y) return s;
    return null;
}

// C ref: stairs.c stairway_find_dir(up) — first stairway going the given way
// (same list-or-array tolerance as stairway_at above).
export function stairway_find_dir(up) {
    const head = game.stairs;
    if (Array.isArray(head)) {
        for (const s of head) if (s && !!s.up === !!up) return s;
        return null;
    }
    for (let s = head; s; s = s.next)
        if (!!s.up === !!up) return s;
    return null;
}

// C ref: back_to_glyph STAIRS/LADDER — `ptr->ladder & LA_DOWN` picks the
// down-variant.  rm.h aliases `ladder` onto struct rm's shared `flags`, and only
// mklev's stair makers stamp it in this port (sp_lev's create_stairs path never
// does), so fall back to the stairway record and finally to level.upstair.
// Using level.upstair alone is wrong on a level that carries a branch
// up-staircase as well as the main one — mklev's branch maker overwrites
// level.upstair with the branch, leaving the real upstair drawn as '>'.
export function stairs_go_down(loc, x, y) {
    if (loc.ladder) return !!(loc.ladder & LA_DOWN);
    const sway = stairway_at(x, y);
    if (sway) return !sway.up;
    return !(game.level?.upstair?.x === x && game.level?.upstair?.y === y);
}

// C ref: stairs.c known_branch_stairs — True if 'sway' is a branch staircase
// (leads to a different dungeon) and the hero has traversed it.
export function known_branch_stairs(sway) {
    return !!(sway && sway.tolev
        && sway.tolev.dnum !== (game.u?.uz?.dnum ?? 0)
        && sway.u_traversed);
}

// C ref: wintty.c g_putch() as the NOMUX_CAPTURE recorder sees it, for one
// symbol byte under symset handling `handling`.  A control byte writes no
// capture cell (NUL_CELL when the caller models C's untouched cell); a meta
// byte under H_IBM, or with eight_bit_tty outside DEC lower-case, goes out raw
// and the recorder strips its meta bit; any other meta byte switches the
// terminal to DEC graphics (graph_on()) before the stripped char.
function g_putch_cell(byte, handling, keepCtl) {
    const ch = byte & 0x7f;
    if (ch < 32) return keepCtl ? NUL_CELL : ' ';
    if (byte < 0x80) return String.fromCharCode(ch);
    const eight_bit_tty = !!(game.flags?.eight_bit_tty || game.iflags?.wc_eight_bit_input);
    if (handling === H_IBM || (eight_bit_tty && (handling !== H_DEC || ch < 0x60)))
        return String.fromCharCode(ch);
    return decgfxMapChar(String.fromCharCode(ch), true);
}

// C ref: symbols.c update_ov_primary_symset() — a SYMBOLS= rc line replaces
// just the display character for one cmap symbol; the symbol's base color is
// untouched.  The override byte reaches the terminal through g_putch() like
// any symset byte, so \m. or \xNN meta bytes and ^X control bytes get the
// same capture treatment.  A control byte leaves the terminal cell as it was,
// so an override always yields NUL_CELL for it.
export function override_cell(val, keepCtl = true) {
    const set = String((rogue_symset() ? game.roguesymset : game.symset) || '').toLowerCase();
    const handling = SYMSET_META[set]?.handling ?? H_UNK;
    if (handling === H_UTF8) return val;
    return g_putch_cell(val.charCodeAt(0) & 0xff, handling, keepCtl);
}

// The status line prints the gold symbol through putstr(), not g_putch(), so
// it gets the override byte unchanged.
export function symOverrideRaw(name) {
    const ov = rogue_symset() ? game.roguesymoverride : game.symoverride;
    return (ov && ov[name]) ? ov[name] : symOverrideChar(name);
}

export function symOverrideChar(name, keepCtl = false) {
    const set = String((rogue_symset() ? game.roguesymset : game.symset) || '').toLowerCase();
    // C ref: wintty.c tty_print_glyph() — a UTF8-handling set's U+ symbols go
    // out through g_pututf8(), which writes no capture cell (see utf8_marker).
    // !customsymbols leaves glyphmap[].u unset (utf8map.c:211, glyphs.c:737),
    // so tty prints the default ASCII symbol instead.
    if (UTF8_SYMBOLS[set]?.[name] != null && game.flags?.customsymbols !== false) return utf8_marker(name);
    const ov = rogue_symset() ? game.roguesymoverride : game.symoverride;
    if (ov && ov[name]) return override_cell(ov[name]);
    if (set === 'blank') return ' ';
    const byte = SYMBOL_BYTES[set]?.[name];
    // C ref: wintty.c g_putch(), NOMUX_CAPTURE: the recorder strips the
    // meta bit and ignores control bytes, just like the existing DEC path.
    if (byte == null) return null;
    const ch = byte & 0x7f;
    /* keepCtl: the caller models C's untouched cell (see NUL_CELL) */
    if (ch < 32) return keepCtl ? NUL_CELL : ' ';
    // MAC handling is neither H_IBM nor H_UTF8, so g_putch() switches the
    // terminal to DEC graphics (graph_on()) before the stripped char: the
    // capture shows its line-drawing rendition.
    if (byte >= 0x80 && SYMSET_META[set]?.handling === 4)
        return decgfxMapChar(String.fromCharCode(ch), true);
    return String.fromCharCode(ch);
}
// C ref: symbols.c gs.showsyms[] under a meta-bit symset (IBMGraphics): the
// real symbol byte (>= 0x80) that pager.c do_screen_description() compares
// against, while symOverrideChar() models only the stripped 7-bit char the
// recorder's terminal shows.  Null when the symset gives none (or a SYMBOLS=
// override / Rogue set replaces it).
export function symsetHighByte(name) {
    if (rogue_symset()) return null;
    if (game.symoverride?.[name]) return null;
    const set = String(game.symset || '').toLowerCase();
    const byte = SYMBOL_BYTES[set]?.[name];
    return (byte != null && byte >= 0x80) ? byte : null;
}
// A control-byte symbol (e.g. \x01 S_human, \x0f S_coin) writes nothing on the
// recorder's terminal: the cell keeps whatever it showed before.
const NUL_CELL = '\x00';

// SYMHANDLING(H_UTF8) for the symset currently in effect (the Rogue level
// uses its own).
function utf8_symset() {
    const set = String((rogue_symset() ? game.roguesymset : game.symset) || '').toLowerCase();
    return UTF8_SYMBOLS[set] || null;
}
export function utf8_symhandling() {
    return !!utf8_symset();
}
// Inside the port a UTF8 set's U+ symbol is a private-use code point, one per
// symbol name: glyph comparisons stay exact, and the renderers know the cell
// holds a symbol the recorder's capture never sees (show_glyph_cell keeps the
// cell's previous captured content in disp_utf8term).
const UTF8_MARK_BASE = 0xE000;
const UTF8_MARK_NAMES = [...new Set(Object.values(UTF8_SYMBOLS).flatMap(Object.keys))];
function utf8_marker(name) {
    return String.fromCharCode(UTF8_MARK_BASE + UTF8_MARK_NAMES.indexOf(name));
}
export function is_utf8_marker(ch) {
    if (typeof ch !== 'string' || ch.length !== 1) return false;
    const c = ch.charCodeAt(0) - UTF8_MARK_BASE;
    return c >= 0 && c < UTF8_MARK_NAMES.length;
}
// Byte count of the UTF-8 sequence tty sends for a marker.  topl_putsym() and
// process_text_window() advance the cursor per byte, and the capture drops
// every byte (nomux_putch() rejects a negative char).
function utf8_marker_len(ch) {
    const cp = utf8_symset()?.[UTF8_MARK_NAMES[ch.charCodeAt(0) - UTF8_MARK_BASE]] ?? 0;
    return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
}
// Text as the capture shows it: each marker becomes one blank per byte.
export function expand_utf8_markers(text, skippedByte = ' ') {
    if (typeof text !== 'string' || !utf8_symhandling()) return text;
    let out = '';
    for (const c of text) out += is_utf8_marker(c) ? skippedByte.repeat(utf8_marker_len(c)) : c;
    return out;
}
// C ref: utf8map.c mixed_to_utf8(): the UTF-8 bytes putmixed() copies into the
// line for a marker's symbol, one byte-valued code point each; null for any
// other character.
export function utf8_marker_bytes(ch) {
    if (!utf8_symhandling() || !is_utf8_marker(ch)) return null;
    const cp = utf8_symset()[UTF8_MARK_NAMES[ch.charCodeAt(0) - UTF8_MARK_BASE]];
    return String.fromCharCode(...new TextEncoder().encode(String.fromCodePoint(cp)));
}

// C ref: topl.c:136 and recorder topl.c:350: putsyms() advances over signed
// bytes which nomux_putch() does not capture. Only cl_end(), after the text,
// erases cells. GameDisplay.putstr() preserves those skipped cells.
export function put_topl_line(display, row, text) {
    text = expand_utf8_markers(text, '\x80');
    display.putstr(0, row, text, NO_COLOR, 0);
    for (let x = text.length; x < display.cols; x++)
        display.setCell(x, row, ' ', NO_COLOR, 0);
}
// C ref: topl.c redotoplin() `home(); putsyms(str); cl_end();` and addtopl()
// write a message over the terminal's row 0 from column `from`; nomux_putch()
// drops each signed high byte, so its cell keeps what row 0 showed just
// before: the current top line (gt.toplines as drawn, blank once cleared),
// itself possibly holding kept cells.  Remember those cells for
// _buildScreenOutput() while `text` is the message line.
// redotoplin() of a putmixed() line (ttyDisplay->mixed) sends a high first
// byte through g_putch() instead: note_dec_prefix_msg() names the cell it draws.
let toplGlyph = null;
export function note_dec_prefix_msg(cell) { toplGlyph = cell; }
function note_topl_cells(text, from) {
    const cur = game._pending_message || '';
    const prev = game._toplCells?.text === cur ? game._toplCells.cells : [];
    // C ref: topl.c:237-240 docorner() can erase a wrapped --More-- before
    // redotoplin() writes the next message. Use the terminal, not gt.toplines.
    const under = (c) => ({ ...(game.nhDisplay?.grid?.[0]?.[c]
        ?? { ch: ' ', color: NO_COLOR, attr: 0 }) });
    const cells = prev.filter(([c]) => c < from);
    for (let c = from; c < text.length && c < CO; c++) {
        const code = text.charCodeAt(c);
        if (code >= 0x80 && code <= 0xff)
            cells.push([c, c === 0 && toplGlyph ? { ch: toplGlyph, color: NO_COLOR, attr: 0 } : under(c)]);
    }
    toplGlyph = null;
    game._toplCells = cells.length ? { text, cells } : null;
}
// C ref: wintty.c process_text_window() — under H_UTF8 the first byte of each
// line goes out through g_putch(), whose capture lands one column right (curx
// was already advanced) with its meta bit stripped; the next byte's capture
// then overwrites it unless it is a UTF-8 continuation byte, which the capture
// drops.  So the line's first cell stays blank.  A recalled look-at line
// starts with its symbol's raw UTF-8 bytes rather than a marker.
export function textwin_line(text) {
    if (!text || !utf8_symhandling()) return text;
    const raw = /^[\xc0-\xf7][\x80-\xbf]+/.exec(text)?.[0];
    if (raw) return ' ' + String.fromCharCode(raw.charCodeAt(0) ^ 0x80)
        + ' '.repeat(raw.length - 2) + expand_utf8_markers(text.slice(raw.length));
    const first = text[0];
    if (is_utf8_marker(first)) {
        const cp = utf8_symset()[UTF8_MARK_NAMES[first.charCodeAt(0) - UTF8_MARK_BASE]];
        const n = utf8_marker_len(first);
        const lead = n === 1 ? cp : n === 2 ? 0xC0 | (cp >> 6)
            : n === 3 ? 0xE0 | (cp >> 12) : 0xF0 | (cp >> 18);
        const shown = n === 1 ? ' ' : String.fromCharCode(lead ^ 0x80) + ' '.repeat(n - 2);
        return ' ' + shown + expand_utf8_markers(text.slice(1));
    }
    text = expand_utf8_markers(text);
    return ' ' + (text.length > 1 ? text.slice(1) : text);
}

// C ref: symbols.c update_ov_primary_symset() — SYMBOLS=S_<CLASS>:c replaces the
// showsyms[] character of a whole monster class (def_monsyms), and a symset may
// replace S_human.  `d` is a mons[] record: `mlet` the default class char,
// `mcls` the class index.
const MCLS_SYMNAME = `S_ANT S_BLOB S_COCKATRICE S_DOG S_EYE S_FELINE S_GREMLIN
S_HUMANOID S_IMP S_JELLY S_KOBOLD S_LEPRECHAUN S_MIMIC S_NYMPH S_ORC S_PIERCER
S_QUADRUPED S_RODENT S_SPIDER S_TRAPPER S_UNICORN S_VORTEX S_WORM S_XAN
S_LIGHT S_ZRUTY S_ANGEL S_BAT S_CENTAUR S_DRAGON S_ELEMENTAL S_FUNGUS S_GNOME
S_GIANT S_invisible S_JABBERWOCK S_KOP S_LICH S_MUMMY S_NAGA S_OGRE S_PUDDING
S_QUANTMECH S_RUSTMONST S_SNAKE S_TROLL S_UMBER S_VAMPIRE S_WRAITH S_XORN
S_YETI S_ZOMBIE S_HUMAN S_GHOST S_GOLEM S_DEMON S_EEL S_LIZARD S_WORM_TAIL
S_MIMIC_DEF`.split(/\s+/);
const S_HUMAN_CLASS = 53;
function mlet_sym(d, dflt) {
    const ch = d?.mlet || dflt;
    const nm = d?.mcls >= 1 ? MCLS_SYMNAME[d.mcls - 1] : null;
    if (!nm) return ch;
    const ov = (rogue_symset() ? game.roguesymoverride : game.symoverride)?.[nm];
    if (ov) return override_cell(ov);
    return d.mcls === S_HUMAN_CLASS ? (symOverrideChar('S_human', true) ?? ch) : ch;
}

// S_tree, shared by TREE terrain and an arboreal level's STONE/SCORR.
function tree_glyph(dec) {
    const ov = symOverrideChar('S_tree');
    if (ov) return { ch: ov, color: CLR_GREEN, dec: false };
    return dec ? { ch: 'g', color: CLR_GREEN, dec: true }
               : { ch: '#', color: CLR_GREEN, dec: false };
}

// S_pool/S_water/S_lava/S_lavawall: '}' or, in DECgraphics, the VT100 diamond.
function liquid_glyph(sym, color, decFull) {
    const ov = symOverrideChar(sym);
    if (ov) return { ch: ov, color, dec: false };
    return decFull ? { ch: '`', color, dec: true } : { ch: '}', color, dec: false };
}

// C ref: pager.c do_screen_description() dispatches on glyph_at(), the
// REMEMBERED glyph: a door the hero last saw closed (or felt) still reads
// "closed door" after it was opened out of sight.  Returns the doormask the
// displayed door character stands for: the real one when it matches what is
// drawn, else the first of closed/open/doorless that draws the same character.
export function displayed_doormask(loc) {
    const real = loc.doormask | 0;
    if (loc.disp_ch == null || loc.disp_ch === ' ') return real;
    const draws = (mask) => {
        const g = terrain_glyph({ ...loc, doormask: mask }, 0, 0);
        return g.ch === loc.disp_ch && !!g.dec === !!loc.disp_decgfx;
    };
    if (draws(real)) return real;
    for (const m of [D_CLOSED, D_ISOPEN, D_NODOOR, D_BROKEN])
        if (draws(m)) return m;
    return real;
}

export function terrain_glyph(loc, x, y) {
    const base = native_terrain_glyph(loc, x, y);
    const desc = game.level?.mapDescriptions?.[`${x},${y}`];
    if (!desc || loc.typ !== game.level.at(x, y)?.typ) return base;
    let glyph = base;
    if (desc.glyph?.startsWith('S_')) {
        const symbols = game.extensions.symbols, idx = symbols[desc.glyph];
        const override = symOverrideChar(desc.glyph, true);
        // The DEC and Rogue terrain variants are drawn by the furniture painter.
        // Traps and effects have cmap symbols, but no corresponding terrain type.
        const symbol = override != null ? { ch: override, dec: false }
            : _CMAP_TO_TYPE[idx] !== undefined && (useDECgraphics() || rogue_symset())
                ? furniture_mimic_glyph(idx) : { ch: symbols.defsyms[idx].sym, dec: false };
        glyph = { ...base, ch: symbol.ch, dec: symbol.dec };
    } else if (desc.glyph) glyph = { ...base, ch: desc.glyph, dec: false };
    if (desc.color && game.iflags?.use_color !== false) {
        const color = game.extensions.matchColor(desc.color, true);
        glyph = { ...glyph, color: color === 0 ? CLR_BLACK : color };
    }
    return glyph;
}

function native_terrain_glyph(loc, x, y) {
    const typ = loc.typ;
    const dec = useDECgraphics();
    const decFull = useDECgraphics('S_pool');
    switch (typ) {
    // C ref: back_to_glyph SCORR/STONE — `idx = svl.level.flags.arboreal
    // ? S_tree : S_stone` (an arboreal level's undug rock is forest).
    case STONE:
    case SCORR:
        if (game.level?.flags?.arboreal) return tree_glyph(dec);
        return stone_glyph();
    case ROOM: {
        const ov = symOverrideChar('S_room');
        if (ov) return { ch: ov, color: NO_COLOR, dec: false };
        return dec ? { ch: '~', color: NO_COLOR, dec: true } : { ch: '.', color: NO_COLOR, dec: false };
    }
    case CORR: {
        // C ref: display.c back_to_glyph CORR — idx = (ptr->waslit ||
        // flags.lit_corridor) ? S_litcorr : S_corr.  Both S_corr and S_litcorr
        // are '#' with defsym color CLR_GRAY, but reset_glyphmap (display.c
        // ~2934) bumps S_litcorr to CLR_WHITE when its symbol matches the dark
        // corridor symbol (always true: both '#'), to give a visible
        // difference.  CLR_GRAY emits no tty escape (records as NO_COLOR=8),
        // CLR_WHITE records as bright white (15).  lit_corridor defaults off.
        return corr_glyph_cell(!!(loc.waslit || (game.flags && game.flags.lit_corridor)));
    }
    case SDOOR:
        // Secret door shows as the wall it hides in, via wall_angle.
        // C ref: back_to_glyph — SDOOR falls through to the wall case, unless
        // a garden theme room's tree wall made it an arboreal_sdoor (S_tree).
        if (loc.arboreal_sdoor) return tree_glyph(dec);
        return wall_glyph_for(loc);
    case DOOR:
        // C ref: symbols.c init_rogue_symbols() — ROGUESET forces S_vodoor,
        // S_hodoor and S_ndoor all to '+', so on the Rogue level every doorway
        // (broken/open/doorless, as well as the already-'+' closed one) draws
        // the same.  Colour still comes from the normal cmap path.
        if (rogue_symset())
            return { ch: '+',
                     color: (loc.doormask & (D_ISOPEN | D_CLOSED | D_LOCKED))
                            ? CLR_BROWN : NO_COLOR,
                     dec: false };
        // C ref: display.c back_to_glyph DOOR case — an open or closed door uses
        // the horizontal/vertical cmap variant per loc.horizontal (S_hodoor '-'
        // / S_vodoor '|' when open; S_hcdoor / S_vcdoor '+' when closed); broken
        // or doorless openings use S_ndoor ('.').
        if (loc.doormask & D_BROKEN) {
            const ov = symOverrideChar('S_ndoor');
            if (ov) return { ch: ov, color: NO_COLOR, dec: false };
            return dec ? { ch: '~', color: NO_COLOR, dec: true } : { ch: '.', color: NO_COLOR, dec: false };
        }
        if (loc.doormask & D_ISOPEN) {
            // C ref: include/defsym.h — in ASCII, S_vodoor ("vertical open door",
            // a door in a VERTICAL wall, loc.horizontal == 0) draws as '-' and
            // S_hodoor (loc.horizontal == 1) draws as '|'.  The names are
            // counter-intuitive: the glyph shows the open gap, perpendicular to
            // the wall it sits in.  The DECgraphics symset draws both open-door
            // orientations with the same line-drawing glyph ('a').
            const ov = symOverrideChar(loc.horizontal ? 'S_hodoor' : 'S_vodoor');
            if (ov) return { ch: ov, color: CLR_BROWN, dec: false };
            if (useDECgraphics('S_vodoor'))
                return { ch: 'a', color: CLR_BROWN, dec: true };
            return loc.horizontal
                ? { ch: '|', color: CLR_BROWN, dec: false }
                : { ch: '-', color: CLR_BROWN, dec: false };
        }
        if (loc.doormask & (D_CLOSED | D_LOCKED))
            return { ch: symOverrideChar(loc.horizontal ? 'S_hcdoor' : 'S_vcdoor') || '+', color: CLR_BROWN, dec: false };
        {
            const ov = symOverrideChar('S_ndoor');
            if (ov) return { ch: ov, color: NO_COLOR, dec: false };
            return dec ? { ch: '~', color: NO_COLOR, dec: true } : { ch: '.', color: NO_COLOR, dec: false };  // D_NODOOR
        }
    case STAIRS: {
        // C ref: display.c back_to_glyph STAIRS case — a *known branch*
        // staircase uses S_brupstair/S_brdnstair (CLR_YELLOW); an ordinary
        // staircase uses S_upstair/S_dnstair (CLR_GRAY).  CLR_GRAY's tty
        // hilite is nilstring (termcap.c init_hilite) so it emits no color
        // escape and records as the default (NO_COLOR) cell, matching how
        // walls/floors are handled here.
        const branch = known_branch_stairs(stairway_at(x, y));
        // C ref: symbols.c init_rogue_symbols() — ROGUESET sets S_upstair and
        // S_dnstair to '%'.  The BRANCH pair (S_brupstair/S_brdnstair) is left
        // at the defsyms default, so a known branch staircase still draws '<'/'>'.
        const down = stairs_go_down(loc, x, y);
        const sov = symOverrideChar(branch ? (down ? 'S_brdnstair' : 'S_brupstair')
                                           : (down ? 'S_dnstair' : 'S_upstair'));
        const ch = sov || ((rogue_symset() && !branch) ? '%' : down ? '>' : '<');
        return { ch, color: branch ? CLR_YELLOW : NO_COLOR, dec: false };
    }
    case LADDER: {
        // C ref: back_to_glyph LADDER — S_upladder/S_dnladder (CLR_BROWN) or
        // the branch pair (CLR_YELLOW).  dat/symbols DECgraphics maps both to
        // meta-y / meta-z, which tty shifts out as VT100 'y'/'z'.
        const down = stairs_go_down(loc, x, y);
        const color = known_branch_stairs(stairway_at(x, y)) ? CLR_YELLOW : CLR_BROWN;
        if (useDECgraphics('S_upladder')) return { ch: down ? 'z' : 'y', color, dec: true };
        return { ch: down ? '>' : '<', color, dec: false };
    }
    // C ref: back_to_glyph POOL/MOAT -> S_pool, WATER -> S_water, LAVAPOOL ->
    // S_lava, LAVAWALL -> S_lavawall, ICE -> S_ice.  ASCII glyphs (defsym.h):
    // '}' for pool/water/lava/lavawall, '.' for ice.  In DECgraphics these are
    // the meta-'\' diamond (VT100 '`') and, for ice, meta-'~' (VT100 '~').
    // Colors: S_pool CLR_BLUE, S_water CLR_BRIGHT_BLUE, S_lava CLR_RED,
    // S_lavawall CLR_ORANGE, S_ice CLR_CYAN.
    case POOL:
    case MOAT:      return liquid_glyph('S_pool', CLR_BLUE, decFull);
    case WATER:     return liquid_glyph('S_water', CLR_BRIGHT_BLUE, decFull);
    case LAVAPOOL:  return liquid_glyph('S_lava', CLR_RED, decFull);
    case LAVAWALL:  return liquid_glyph('S_lavawall', CLR_ORANGE, decFull);
    case ICE: {
        const ov = symOverrideChar('S_ice');
        if (ov) return { ch: ov, color: CLR_CYAN, dec: false };
        return dec ? { ch: '~', color: CLR_CYAN, dec: true } : { ch: '.', color: CLR_CYAN, dec: false };
    }
    // C ref: defsym.h PCHAR(17, '#', S_bars, HI_METAL) — HI_METAL is CLR_CYAN,
    // not the gray this used to claim.  dat/symbols DECgraphics remaps S_bars to
    // \xfc (meta-'|', "not-equals").
    case IRONBARS: {
        const ov = symOverrideChar('S_bars');
        return { ch: ov || (dec ? '|' : '#'), color: CLR_CYAN, dec: !ov && !!dec, bars: true };
    }
    // C ref: dat/symbols DECgraphics S_tree = \xe7 (meta-g, plus-or-minus).
    // The default (non-DEC) symset draws a tree as '#'.
    case TREE:      return tree_glyph(dec);
    case FOUNTAIN:  return { ch: symOverrideChar('S_fountain') || '{', color: CLR_BRIGHT_BLUE, dec: false };
    // C ref: defsym.h PCHAR(36, '{', S_sink, CLR_WHITE).
    case SINK:      return { ch: symOverrideChar('S_sink') || '{', color: CLR_WHITE, dec: false };
    case GRAVE:     return { ch: symOverrideChar('S_grave') || '|', color: CLR_WHITE, dec: false };
    case THRONE:    return { ch: symOverrideChar('S_throne') || '\\', color: CLR_YELLOW, dec: false };
    // C ref: back_to_glyph ALTAR — the glyph is altar_to_glyph(altarmask), and
    // display.c altarcolors[] gives it a per-alignment colour.  Without
    // USE_GENERAL_ALTAR_COLORS (undefined in this build) lawful/neutral/chaotic
    // are all CLR_GRAY, but an *unaligned* altar (amask & AM_MASK not one of
    // the three, e.g. the "noalign" altars .lua files stamp) is CLR_RED and
    // Moloch's Sanctum (AM_SANCTUM) is CLR_BRIGHT_MAGENTA.
    // dat/symbols DECgraphics remaps S_altar to \xfb (meta-'{'); the default
    // symset draws it as '_'.
    case ALTAR: {
        const amask = loc.altarmask ?? loc.flags ?? 0;
        const acolor = (amask & AM_SANCTUM) ? CLR_BRIGHT_MAGENTA
            : ((amask & AM_MASK) === AM_LAWFUL || (amask & AM_MASK) === AM_NEUTRAL
               || (amask & AM_MASK) === AM_CHAOTIC) ? CLR_GRAY
            : CLR_RED;
        const ov = symOverrideChar('S_altar');
        if (ov) return { ch: ov, color: acolor, dec: false };
        return useDECgraphics('S_altar') ? { ch: '{', color: acolor, dec: true }
                   : { ch: '_', color: acolor, dec: false };
    }
    // C ref: back_to_glyph DBWALL — the raised-drawbridge portcullis, S_hcdbridge
    // / S_vcdbridge ('#', CLR_BROWN; not remapped by DECgraphics).
    case DBWALL:    return { ch: '#', color: CLR_BROWN, dec: false };
    // C ref: back_to_glyph DRAWBRIDGE_DOWN — S_hodbridge / S_vodbridge, which
    // DECgraphics remaps to \xfe (meta-'~', the centered dot).  Both share the
    // same IBMgraphics override char, so either name works as the lookup key.
    case DRAWBRIDGE_DOWN: {
        const ov = symOverrideChar('S_hodbridge');
        if (ov) return { ch: ov, color: CLR_BROWN, dec: false };
        return dec ? { ch: '~', color: CLR_BROWN, dec: true }
                   : { ch: '.', color: CLR_BROWN, dec: false };
    }
    // C ref: back_to_glyph DRAWBRIDGE_UP — the square the raised bridge covers
    // shows whatever is underneath (drawbridgemask & DB_UNDER).
    case DRAWBRIDGE_UP:
        switch (loc.drawbridgemask & DB_UNDER) {
        case DB_MOAT:  return liquid_glyph('S_pool', CLR_BLUE, decFull);
        case DB_LAVA:  return liquid_glyph('S_lava', CLR_RED, decFull);
        case DB_ICE:   return dec ? { ch: '~', color: CLR_CYAN, dec: true }
                                  : { ch: '.', color: CLR_CYAN, dec: false };
        default:       return dec ? { ch: '~', color: NO_COLOR, dec: true }
                                  : { ch: '.', color: NO_COLOR, dec: false };
        }
    // C ref: defsym.h S_air (' ', CLR_CYAN) / S_cloud ('#', CLR_GRAY).
    case AIR:       return { ch: symOverrideChar('S_air') || ' ', color: CLR_CYAN, dec: false };
    case CLOUD:     return { ch: symOverrideChar('S_cloud') || '#', color: CLR_GRAY, dec: false };
    case HWALL:
    case VWALL:
    case TLCORNER:
    case TRCORNER:
    case BLCORNER:
    case BRCORNER:
    case CROSSWALL:
    case TUWALL:
    case TDWALL:
    case TLWALL:
    case TRWALL:
        return wall_glyph_for(loc);
    // C ref: back_to_glyph default — impossible() then `idx = S_room`
    // ("something is better than nothing"), NOT a literal '?'.
    default:
        return dec ? { ch: '~', color: NO_COLOR, dec: true }
                   : { ch: '.', color: NO_COLOR, dec: false };
    }
}

// C ref: explode.c:413,445 — each blast glyph uses its S_expl_* symbol.
const EXPLOSION_SYMS = [
    'S_expl_tl', 'S_expl_tc', 'S_expl_tr', 'S_expl_ml', 'S_expl_mc',
    'S_expl_mr', 'S_expl_bl', 'S_expl_bc', 'S_expl_br',
];
export function show_expl_leftover(x, y, expltype, idx) {
    const sym = EXPLOSION_SYMS[idx];
    let ch = symOverrideChar(sym);
    let dec = false;
    if (!ch) {
        ch = '/-\\| |\\-/'[idx];
        const decCh = ' o x x s '[idx];
        if (decCh !== ' ' && useDECgraphics(sym)) {
            ch = decCh;
            dec = true;
        }
    }
    show_glyph_cell(x, y, ch,
        game.iflags?.use_color === false ? NO_COLOR : explodecolors[expltype], dec);
}

// The physical screen was just cleared (cls()/docrt()): a later control-byte
// symbol, which writes nothing, falls back to a blank cell.
function blank_terminal_snapshot() {
    if (!game.level) return;
    for (let y = 0; y < ROWNO; y++)
        for (let x = 1; x < COLNO; x++) {
            const l = game.level.at(x, y);
            if (l) { l._termDirty = true; l._term = null; }
        }
}

// C ref: display.c reset_glyphmap() cmap B arm + wintty.c tty_print_glyph() — with
// color off, lava drawn with the pool/water symbol (MG_BW_LAVA), ice drawn with the
// floor symbol (MG_BW_ICE) and a sink drawn with the fountain symbol (MG_BW_SINK)
// are printed ATR_INVERSE (use_inverse).  The flag follows the glyph, so it is
// derived here from the displayed character instead of being baked in when the
// cell was first seen (toggling `color` redraws from map memory).
function bw_terrain_attr(loc, x, y, ch) {
    if (game.flags?.use_inverse === false) return 0;
    let typ = loc.typ;
    if (typ === DRAWBRIDGE_UP)
        typ = (loc.drawbridgemask & DB_UNDER) === DB_LAVA ? LAVAPOOL
            : (loc.drawbridgemask & DB_UNDER) === DB_ICE ? ICE : typ;
    const dec = useDECgraphics();
    const decFull = useDECgraphics('S_pool');
    const pool = symOverrideChar('S_pool') || (decFull ? '`' : '}');
    const water = symOverrideChar('S_water') || (decFull ? '`' : '}');
    switch (typ) {
    case LAVAPOOL: case LAVAWALL:
        return (ch === terrain_glyph(loc, x, y).ch && (ch === pool || ch === water))
            ? ATR_INVERSE : 0;
    case ICE: {
        const room = symOverrideChar('S_room') || (dec ? '~' : '.');
        const dark = symOverrideChar('S_darkroom') || (dec ? '~' : '.');
        return (ch === terrain_glyph(loc, x, y).ch && (ch === room || ch === dark))
            ? ATR_INVERSE : 0;
    }
    case SINK: {
        // gs.showsyms[S_fountain]: a UTF8 set's U+ fountain is a glyph
        // customization only (symbols.c:638), so the sink still shares '{'.
        const f = symOverrideChar('S_fountain');
        return (ch === terrain_glyph(loc, x, y).ch
                && ch === (f && !is_utf8_marker(f) ? f : '{')) ? ATR_INVERSE : 0;
    }
    default: return 0;
    }
}

// C ref: display.c _map_location()/newsym() `show_region(reg, x, y)` — a visible
// gas cloud is drawn over the map square by show_glyph() ONLY (levl[x][y].glyph
// keeps the underlying memory), so glyph_at() is S_cloud/S_poisoncloud until the
// square is next redrawn.  `disp_region` records that the displayed glyph is the
// region's, since '#' alone cannot tell a cloud from a corridor, and which cmap
// it is ('poison' for S_poisoncloud, 'vapor' for S_cloud): without color both
// draw as the same '#'.
function show_region_glyph(x, y, reg) {
    const rg = show_region(reg);
    show_glyph_cell(x, y, rg.ch, rg.color, false);
    const loc = game.level?.at(x, y);
    if (loc) loc.disp_region = region_is_poisoncloud(reg) ? 'poison' : 'vapor';
}

// ── show_glyph_cell ──
export function show_glyph_cell(x, y, ch, color = NO_COLOR, decgfx = false, attr = 0, keepColor = false, dark = false, pile = false) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    /* C ref: display.c show_glyph() writes gbuf only; while goto_level()'s
       flush_screen(-1) holds the departing frame, remember which cells the
       new level has written (commit_stale_glyph_buffer()). */
    if (game._staleFrame) {
        (game._staleFrame.written ??= new Set()).add(y * COLNO + x);
        game._staleFrame.departed?.delete(y * COLNO + x);
    }
    /* The recorder's terminal only sees the glyph buffer at flush time: keep
       what the cell showed at the last build (blank if never drawn) so a
       symbol that writes nothing can fall back to it. */
    if (!loc._termDirty) {
        loc._termDirty = true;
        loc._term = reuse_equal(loc._term, loc.disp_ch === undefined ? null
            : loc.disp_utf8 ? (loc.disp_utf8term ?? null)
            : { ch: loc.disp_ch, color: loc.disp_color, decgfx: loc.disp_decgfx,
                attr: loc.disp_attr, dark: loc.disp_dark, monster: loc.disp_monster, warning: loc.disp_warning });
    }
    // A UTF8 set's U+ symbol, or a control byte (NUL_CELL), writes no capture
    // cell: the glyph buffer holds it (disp_ch is its marker) while the
    // captured cell keeps what it showed at the last build, until a clear
    // blanks it.
    loc.disp_utf8 = is_utf8_marker(ch) || ch === NUL_CELL;
    loc.disp_utf8term = loc.disp_utf8 ? loc._term : null;
    if (String((rogue_symset() ? game.roguesymset : game.symset) || '').toLowerCase() === 'blank') {
        ch = ' ';
        decgfx = false;
    }
    // C keeps glyphmap colors until reset_needed_visuals(), even though the
    // tty's use_color flag changes immediately.  A vision recalc must not dirty
    // an unchanged door or object just because a color toggle is still pending.
    const colorOn = game.iflags?.use_color !== false;
    const glyphColorOn = game._glyphmapUseColor ?? colorOn;
    if (!attr && !glyphColorOn) attr = bw_terrain_attr(loc, x, y, ch);
    // C ref: display.c show_glyph() sets gbuf[y][x].gnew whenever the glyph
    // differs from the stored one, and flush_screen() clears it only by writing
    // the cell: a glyph that changed and changed back between two flushes is
    // still rewritten (over any status text sitting there).
    const newColor = keepColor && colorOn ? color : has_color_or_default(color, glyphColorOn);
    // S_room and S_darkroom are different glyphs even when they print the same
    // symbol (DECgraphics), so a lit/dark flip is gnew too.
    const newDark = (dark && !rogue_symset()) || (!keepColor && glyphColorOn
                    && !rogue_symset() && color === CLR_BLACK && newColor === NO_COLOR);
    // C ref: display.c:2031 show_glyph(): GLYPH_UNEXPLORED and S_stone
    // are distinct glyphs, although both use a blank terminal character.
    const unexplored = ch === unexplored_ch() && !loc.remembered_glyph;
    // C ref: display.c:2072, display.h:943 — pile-top and single-object glyphs
    // differ even with hilite_pile off, so their replacement still moves the tty cursor.
    if (loc.disp_ch !== ch || (loc.disp_glyph_color ?? loc.disp_color) !== newColor
        || !!loc.disp_decgfx !== !!decgfx || (loc.disp_attr | 0) !== (attr | 0)
        || !!loc.disp_dark !== !!newDark
        || !!loc.disp_pile !== pile
        || (ch === ' ' && (loc.disp_unexplored ?? true) !== unexplored))
        loc._gchg = true;
    loc.disp_unexplored = unexplored;
    loc.disp_ch = ch;
    loc.disp_warning = false;
    loc.disp_monster = false;
    loc.disp_hstatue = false;
    loc.disp_trap = false;
    loc.disp_objotyp = 0;
    loc.disp_objglyph = undefined;
    if (loc.disp_reflection != null) loc.disp_reflection = undefined;
    loc.disp_hallucobj = 0;
    loc.disp_pet = false;
    loc.disp_region = false;
    loc.disp_swallow = undefined;
    loc.disp_glyph_color = newColor;
    // tty_print_glyph() suppresses color for newly written glyphs immediately.
    // Unchanged glyphs retain the color already on the physical terminal.
    if (game._glyphmapUseColor === undefined || loc._gchg || game._inDocrt)
        loc.disp_color = colorOn ? newColor : NO_COLOR;
    /* has_color_or_default() folds CLR_BLACK into NO_COLOR, and the remembered
       dark-room floor (S_darkroom, CLR_BLACK) is stored with its lit colour,
       but the recorder's shadow buffer keeps both as bright-black
       (nomux_set_fg wc2_darkgray). */
    loc.disp_dark = newDark;
    loc.disp_pile = pile;
    loc.disp_decgfx = !!decgfx;
    loc.disp_attr = attr | 0;
    loc.gnew = 1;
}

// C ref: display.c reset_glyphmap tail — `if (!has_color(color)) color =
// NO_COLOR`.  In the contest's tty build has_color() is false for CLR_BLACK
// and CLR_GRAY (hilites[] entries are 0, so black renders via the default/dim
// foreground rather than SGR 30/37) — confirmed by the recorded C screens,
// which never emit ESC[30m or ESC[37m (e.g. a goblin/Uruk-hai 'o' shows as
// terminal default).  Map both to NO_COLOR here rather than touch the frozen
// terminal serializer.
function has_color_or_default(color, colorOn = game.iflags?.use_color !== false) {
    // C ref: display.c reset_glyphmap tail — "Turn off color if no color
    // defined, or rogue level w/o PC graphics": every glyph on the Rogue level
    // loses its colour unless HAS_ROGUE_IBM_GRAPHICS (SYMHANDLING(H_IBM)),
    // which neither the ASCII nor the DECgraphics build is.
    if (rogue_symset() || !colorOn) return NO_COLOR;
    if (color === CLR_BLACK || color === CLR_GRAY) return NO_COLOR;
    return color;
}

// The colour a map cell is printed in.  has_color_or_default() folds CLR_BLACK
// into NO_COLOR and leaves loc.disp_dark set; tty prints that glyph with
// term_start_color(CLR_BLACK), which use_darkgray turns into bright black
// (006-nomux-capture.patch nomux_set_fg), so it is not the default colour.
export function disp_cell_color(loc) {
    return loc.disp_dark && game.iflags?.use_color !== false
        ? CLR_BLACK : (loc.disp_color ?? NO_COLOR);
}

// C ref: wintty.c process_menu_window() — a menu item's object symbol is
// glyphinfo.gm.sym.color, i.e. the glyphmap color AFTER reset_glyphmap()'s
// "no color defined, or rogue level w/o PC graphics" strip.  `og` is a cell from
// object_glyph()/flash_obj_glyph(); returns {ch, color} or null.
export function menu_glyph_sym(og) {
    if (!og) return null;
    const color = og.color === CLR_BLACK && !rogue_symset()
        && game.iflags?.use_color !== false ? CLR_BLACK : has_color_or_default(og.color);
    return { ch: og.ch, color };
}

// C ref: include/engrave.h spot_shows_engravings(x,y) — an engraving is only
// drawn over CORR / ICE / ROOM terrain.
function spot_shows_engravings(loc) {
    const typ = loc?.typ;
    return typ === CORR || typ === ICE || typ === ROOM;
}

// Glyph for an engraving.  C ref: include/engrave.h engraving_to_defsym +
// defsym.h — a corridor engraving shows as '#' (S_engrcorr), any other (room
// or ice) as '`' (S_engroom); both are CLR_BRIGHT_BLUE.
export function engraving_glyph(loc) {
    const isCorr = loc?.typ === CORR;
    const ov = symOverrideChar(isCorr ? 'S_engrcorr' : 'S_engroom');
    const dec = !ov && isCorr && useDECgraphics('S_engrcorr')
        && !useDECgraphics('S_pool');
    const ch = ov || (dec ? 'a' : isCorr ? '#' : '`');
    // C ref: display.c reset_glyphmap() sets MG_BW_ENGR whenever a corridor
    // engraving's rendered char collides with plain corridor's/lit-corridor's
    // (true for every built-in symset, since none give S_engrcorr a distinct
    // glyph); win/tty/wintty.c then draws any MG_BW_ENGR glyph in ATR_INVERSE
    // whenever iflags.use_inverse, independent of color mode.
    const bwEngr = isCorr
        && (ch === (symOverrideChar('S_corr') || (dec ? 'a' : '#'))
            || ch === (symOverrideChar('S_litcorr') || (dec ? 'a' : '#')));
    return { ch, color: CLR_BRIGHT_BLUE, dec, bwEngr };
}

// C ref: display.h covers_objects(x,y) — a liquid cell hides objects/traps:
// (is_pool && !Underwater) || LAVAPOOL || LAVAWALL.  is_pool = POOL|MOAT|WATER.
export function covers_objects(loc) {
    const typ = loc?.typ;
    // dbridge.c is_pool()/is_lava() also count the square under a raised
    // drawbridge whose DB_UNDER is moat or lava.
    const underwater = !!game.u?.uinwater;
    if (typ === DRAWBRIDGE_UP) {
        const u = loc.drawbridgemask & DB_UNDER;
        return (u === DB_MOAT && !underwater) || u === DB_LAVA;
    }
    return ((typ === POOL || typ === MOAT || typ === WATER) && !underwater)
        || typ === LAVAPOOL || typ === LAVAWALL;
}

// Glyph (sym char + color) for a seen trap.  C ref: display.h
// trap_to_glyph(trap) -> cmap_to_glyph(trap_to_defsym(ttyp)); rm.h
// trap_to_defsym(t) = S_arrow_trap + (t) - 1.  The sym char and color come
// from drawing.c defsyms[] (defsym.h PCHAR entries), keyed here by ttyp
// (ARROW_TRAP..TRAPPED_CHEST = 1..25).  HI_METAL=CLR_CYAN, HI_ZAP=CLR_BRIGHT_BLUE.
const trap_defsym = {
    [ARROW_TRAP]: { ch: '^', color: CLR_CYAN },            // HI_METAL
    [DART_TRAP]: { ch: '^', color: CLR_CYAN },             // HI_METAL
    [ROCKTRAP]: { ch: '^', color: CLR_GRAY },              // falling rock trap
    [SQKY_BOARD]: { ch: '^', color: CLR_BROWN },
    [BEAR_TRAP]: { ch: '^', color: CLR_CYAN },             // HI_METAL
    [LANDMINE]: { ch: '^', color: CLR_RED },               // land mine
    [ROLLING_BOULDER_TRAP]: { ch: '^', color: CLR_GRAY },
    [SLP_GAS_TRAP]: { ch: '^', color: CLR_BRIGHT_BLUE },   // HI_ZAP (sleeping gas)
    [RUST_TRAP]: { ch: '^', color: CLR_BLUE },
    [FIRE_TRAP]: { ch: '^', color: CLR_ORANGE },
    [PIT]: { ch: '^', color: CLR_BLACK },
    [SPIKED_PIT]: { ch: '^', color: CLR_BLACK },
    [HOLE]: { ch: '^', color: CLR_BROWN },
    [TRAPDOOR]: { ch: '^', color: CLR_BROWN },             // trap door
    [TELEP_TRAP]: { ch: '^', color: CLR_MAGENTA },         // teleportation trap
    [LEVEL_TELEP]: { ch: '^', color: CLR_MAGENTA },        // level teleporter
    [MAGIC_PORTAL]: { ch: '^', color: CLR_BRIGHT_MAGENTA },
    [WEB]: { ch: '"', color: CLR_GRAY },
    [STATUE_TRAP]: { ch: '^', color: CLR_GRAY },
    [MAGIC_TRAP]: { ch: '^', color: CLR_BRIGHT_BLUE },     // HI_ZAP
    [ANTI_MAGIC]: { ch: '^', color: CLR_BRIGHT_BLUE },     // HI_ZAP (anti magic trap)
    [POLY_TRAP]: { ch: '^', color: CLR_BRIGHT_GREEN },     // polymorph trap
    [VIBRATING_SQUARE]: { ch: '~', color: CLR_MAGENTA },
    [TRAPPED_DOOR]: { ch: '^', color: CLR_ORANGE },
    [TRAPPED_CHEST]: { ch: '^', color: CLR_ORANGE },
};
export function trap_glyph(trap) {
    const d = trap_defsym[trap.ttyp];
    // Unknown ttyp: fall back to the arrow-trap sym/color (defsyms[] default).
    if (!d) return { ch: '^', color: CLR_CYAN, dec: false, trap: true, ttyp: trap.ttyp };
    return { ch: d.ch, color: d.color, dec: false, trap: true, ttyp: trap.ttyp };
}

// C ref: getpos.c getpos() else-branch — the matching[] build loop.  For every
// cmap index that is not a wall / room floor / corridor / doorway (those whole
// classes are skipped, along with S_ndoor), the pressed key matches when it
// equals that symbol's default char, defsyms[sidx].sym.  One match is enough to
// trigger the map scan, which reports "Can't find dungeon feature '%c'." when
// the feature is nowhere on the map; a key matching no index at all falls
// through to "Unknown direction".
//
// C also matches gs.showsyms[sidx], but that half is deliberately NOT modelled:
// under a symset this port stores the DISPLAY character in game.symoverride
// (IBMGRAPHICS_CHARS above holds wintty's high-bit-stripped 'D' for S_hwall's
// \xc4), whereas C's showsyms holds the raw \xc4 that no keystroke can equal.
// Matching our transformed values instead made 'w'/'t'/'p'/'q' feature keys on
// every IBMgraphics session and cost 20 screens across our recordings.
//
// This is the COMPLETE non-skipped range of drawing.c defsyms[] (defsym.h PCHAR
// rows 17..104), deliberately: the previous version listed 18 chars by hand and
// omitted the beam / swallow / explosion glyphs, so '/' (S_rslant), '-'
// (S_hbeam), '@' (S_ss3) and '`' (S_engroom) each wrongly reported "Unknown
// direction" where C reports "Can't find dungeon feature".
const GP_CMAP_DEFSYMS = [
    { name: 'S_bars', ch: '#' },                  //  17
    { name: 'S_tree', ch: '#' },                  //  18
    { name: 'S_engroom', ch: '`' },               //  21
    { name: 'S_engrcorr', ch: '#' },              //  24
    { name: 'S_upstair', ch: '<' },               //  25
    { name: 'S_dnstair', ch: '>' },               //  26
    { name: 'S_upladder', ch: '<' },              //  27
    { name: 'S_dnladder', ch: '>' },              //  28
    { name: 'S_brupstair', ch: '<' },             //  29
    { name: 'S_brdnstair', ch: '>' },             //  30
    { name: 'S_brupladder', ch: '<' },            //  31
    { name: 'S_brdnladder', ch: '>' },            //  32
    { name: 'S_altar', ch: '_' },                 //  33
    { name: 'S_grave', ch: '|' },                 //  34
    { name: 'S_throne', ch: '\\' },               //  35
    { name: 'S_sink', ch: '{' },                  //  36
    { name: 'S_fountain', ch: '{' },              //  37
    { name: 'S_pool', ch: '}' },                  //  38
    { name: 'S_ice', ch: '.' },                   //  39
    { name: 'S_lava', ch: '}' },                  //  40
    { name: 'S_lavawall', ch: '}' },              //  41
    { name: 'S_vodbridge', ch: '.' },             //  42
    { name: 'S_hodbridge', ch: '.' },             //  43
    { name: 'S_vcdbridge', ch: '#' },             //  44
    { name: 'S_hcdbridge', ch: '#' },             //  45
    { name: 'S_air', ch: ' ' },                   //  46
    { name: 'S_cloud', ch: '#' },                 //  47
    { name: 'S_water', ch: '}' },                 //  48
    { name: 'S_arrow_trap', ch: '^' },            //  49
    { name: 'S_dart_trap', ch: '^' },             //  50
    { name: 'S_falling_rock_trap', ch: '^' },     //  51
    { name: 'S_squeaky_board', ch: '^' },         //  52
    { name: 'S_bear_trap', ch: '^' },             //  53
    { name: 'S_land_mine', ch: '^' },             //  54
    { name: 'S_rolling_boulder_trap', ch: '^' },  //  55
    { name: 'S_sleeping_gas_trap', ch: '^' },     //  56
    { name: 'S_rust_trap', ch: '^' },             //  57
    { name: 'S_fire_trap', ch: '^' },             //  58
    { name: 'S_pit', ch: '^' },                   //  59
    { name: 'S_spiked_pit', ch: '^' },            //  60
    { name: 'S_hole', ch: '^' },                  //  61
    { name: 'S_trap_door', ch: '^' },             //  62
    { name: 'S_teleportation_trap', ch: '^' },    //  63
    { name: 'S_level_teleporter', ch: '^' },      //  64
    { name: 'S_magic_portal', ch: '^' },          //  65
    { name: 'S_web', ch: '"' },                   //  66
    { name: 'S_statue_trap', ch: '^' },           //  67
    { name: 'S_magic_trap', ch: '^' },            //  68
    { name: 'S_anti_magic_trap', ch: '^' },       //  69
    { name: 'S_polymorph_trap', ch: '^' },        //  70
    { name: 'S_vibrating_square', ch: '~' },      //  71
    { name: 'S_trapped_door', ch: '^' },          //  72
    { name: 'S_trapped_chest', ch: '^' },         //  73
    { name: 'S_vbeam', ch: '|' },                 //  74
    { name: 'S_hbeam', ch: '-' },                 //  75
    { name: 'S_lslant', ch: '\\' },               //  76
    { name: 'S_rslant', ch: '/' },                //  77
    { name: 'S_digbeam', ch: '*' },               //  78
    { name: 'S_flashbeam', ch: '!' },             //  79
    { name: 'S_boomleft', ch: ')' },              //  80
    { name: 'S_boomright', ch: '(' },             //  81
    { name: 'S_ss1', ch: '0' },                   //  82
    { name: 'S_ss2', ch: '#' },                   //  83
    { name: 'S_ss3', ch: '@' },                   //  84
    { name: 'S_ss4', ch: '*' },                   //  85
    { name: 'S_poisoncloud', ch: '#' },           //  86
    { name: 'S_goodpos', ch: '$' },               //  87
    { name: 'S_sw_tl', ch: '/' },                 //  88
    { name: 'S_sw_tc', ch: '-' },                 //  89
    { name: 'S_sw_tr', ch: '\\' },                //  90
    { name: 'S_sw_ml', ch: '|' },                 //  91
    { name: 'S_sw_mr', ch: '|' },                 //  92
    { name: 'S_sw_bl', ch: '\\' },                //  93
    { name: 'S_sw_bc', ch: '-' },                 //  94
    { name: 'S_sw_br', ch: '/' },                 //  95
    { name: 'S_expl_tl', ch: '/' },               //  96
    { name: 'S_expl_tc', ch: '-' },               //  97
    { name: 'S_expl_tr', ch: '\\' },              //  98
    { name: 'S_expl_ml', ch: '|' },               //  99
    { name: 'S_expl_mc', ch: ' ' },               // 100
    { name: 'S_expl_mr', ch: '|' },               // 101
    { name: 'S_expl_bl', ch: '\\' },              // 102
    { name: 'S_expl_bc', ch: '-' },               // 103
    { name: 'S_expl_br', ch: '/' },               // 104
];
// defsym.h cmap index of each GP_CMAP_DEFSYMS entry: 17, 18, 21 and 24 stand
// alone (S_room/S_darkroom/S_corr/S_litcorr between them are never matched),
// then S_upstair (25) onward is contiguous.
const GP_CMAP_SIDX = [17, 18, 21, 24];
for (let i = GP_CMAP_SIDX.length; i < GP_CMAP_DEFSYMS.length; i++)
    GP_CMAP_SIDX.push(25 + i - 4);
// C ref: getpos.c `matching[glyph_to_cmap(glyph_at(tx, ty))]` for a furniture
// mimic currently drawn at (tx, ty): its mappearance IS the cmap index shown.
function gp_furniture_mimic_matches(mon, ch) {
    const i = GP_CMAP_SIDX.indexOf(mon.mappearance | 0);
    return i >= 0 && GP_CMAP_DEFSYMS[i].ch === ch;
}
const GP_FEATURE_SYMS = new Set(GP_CMAP_DEFSYMS.map((e) => e.ch));
export function getpos_is_feature_sym(ch) { return GP_FEATURE_SYMS.has(ch); }

// C ref: rm.h is_cmap_wall/is_cmap_room/is_cmap_corr/is_cmap_door + getpos.c's
// explicit S_ndoor skip — the terrain classes getpos's feature search never
// matches against (walls, room floor, corridors, every doorway variant).
const GP_EXCLUDED_TYP = new Set([
    STONE, VWALL, HWALL, TLCORNER, TRCORNER, BLCORNER, BRCORNER, CROSSWALL,
    TUWALL, TDWALL, TLWALL, TRWALL, SDOOR, ROOM, CORR, SCORR, DOOR,
]);

// The typs whose terrain_glyph() can return a `dec: true` DEC-charset
// encoding artifact (see getpos_find_feature below), mapped to their own
// canonical default char — reusing GP_CMAP_DEFSYMS rather than a new table.
const _gpDefCh = (name) => GP_CMAP_DEFSYMS.find((e) => e.name === name).ch;
const GP_DEC_DEFAULT_CH = new Map([
    [ALTAR, _gpDefCh('S_altar')],
    [ICE, _gpDefCh('S_ice')],
    [DRAWBRIDGE_DOWN, _gpDefCh('S_hodbridge')],
]);

const GP_META_DEFAULT_CH = new Map([
    [POOL, _gpDefCh('S_pool')], [MOAT, _gpDefCh('S_pool')],
    [WATER, _gpDefCh('S_water')], [LAVAPOOL, _gpDefCh('S_lava')],
    [LAVAWALL, _gpDefCh('S_lavawall')], [TREE, _gpDefCh('S_tree')],
    [IRONBARS, _gpDefCh('S_bars')],
]);

// C ref: getpos.c getpos() else-branch feature search — scans outward from
// the cursor (just past the current spot to the bottom-right, then wrapping
// from the top-left back to the current spot) for a map cell whose
// remembered/displayed terrain or trap glyph matches the pressed key.  Object
// piles are never matched: in C they use a separate glyph namespace (SYM_OC)
// that glyph_is_cmap() rejects outright, regardless of the object's printed
// character.  Returns the first {x,y} match, or null if the feature is
// nowhere on the (explored) map.
export function getpos_find_feature(ch, cx, cy) {
    const tryCell = (tx, ty) => {
        const loc = game.level?.at(tx, ty);
        // C ref: detect.c reveal_terrain() TER_FULL paints back_to_glyph() (seenv forced
        // to SVALL) into gbuf for every square, so getpos matches unexplored terrain.
        const terrainFull = ((game.iflags?.terrainmode || 0) & 0x10 /* TER_FULL */) !== 0;
        if (!loc || !(terrainFull || loc.seenv || loc.remembered_glyph)) return false;
        // C ref: getpos.c:1075 first looks at glyph_at(): a visible mimic posing
        // as furniture (staircase, altar, ...) is a cmap glyph that matches.
        const seen = m_at(tx, ty);
        if (seen && M_AP_TYPE(seen) === M_AP_FURNITURE && seen.mappearance != null
            && canseemon_shared(seen) && gp_furniture_mimic_matches(seen, ch)) return true;
        const tg = terrain_glyph(loc, tx, ty);
        // C ref: getpos.c matches defsyms[sidx].sym, the compile-time default
        // symbol — never the live symset's rendering.  A `dec: true` result
        // is a DEC-charset encoding artifact (no symbol identity of its own:
        // e.g. ALTAR's DEC glyph reuses FOUNTAIN's real default char '{'),
        // so fall back to the type's own default char via GP_DEC_DEFAULT_CH.
        const typ = (loc.typ === DRAWBRIDGE_UP)
            ? db_under_typ(loc.drawbridgemask) : loc.typ;
        // The meta symbols (pool/lava diamond, tree, bars, ...) reach the recorder's
        // terminal as a bare backtick/letter that the symset's real nhsym never
        // equals, so only the type's default symbol is typeable.
        const matchCh = GP_META_DEFAULT_CH.get(typ)
            ?? (tg.dec ? GP_DEC_DEFAULT_CH.get(typ) : tg.ch);
        // C ref: getpos.c matching[] also holds defsyms[sidx].sym, so a staircase
        // drawn with a symset char (Rogue level's '%') still answers '<' / '>'.
        const stairCh = (loc.typ === STAIRS || loc.typ === LADDER)
            ? (stairs_go_down(loc, tx, ty) ? '>' : '<') : null;
        // C getpos.c:1057-1060 also matches S_engroom's displayed symbol to
        // corridor engravings; they render as S_engrcorr but share this key.
        const engravingSym = symOverrideChar('S_engroom') || '`';
        // C getpos.c:1075-1088 rejects an object/pile glyph before consulting
        // the map memory, so a hidden engraving cannot win this search.
        const remembered = loc.remembered_glyph;
        // C ref: getpos.c:1075-1088. Mapped trap glyphs survive after the
        // live trap disappears (including webs removed by monsters).
        if (loc.mapped_trap_ttyp) {
            const tg = trap_glyph({ ttyp: loc.mapped_trap_ttyp });
            const displayed = loc.disp_ch === tg.ch && !loc.disp_monster
                && !loc.disp_objotyp && !loc.disp_hallucobj;
            const memorized = game.level.flags.hero_memory && !game.iflags?.terrainmode
                && remembered?.ch === tg.ch && !remembered.objotyp && !remembered.pile;
            if ((displayed || memorized) && (tg.ch === ch || ch === '^'))
                return true;
        }
        const engraving = ch === engravingSym && !remembered?.objotyp
            && !remembered?.pile && is_cmap_engraving_at(tx, ty);
        if (((terrainFull || loc.seenv) && !GP_EXCLUDED_TYP.has(loc.typ)
             && (matchCh === ch || stairCh === ch)) || engraving)
            return true;
        const trap = game.level?.traps?.find((t) => t.tx === tx && t.ty === ty);
        // C ref: getpos.c:1075-1087 matches displayed or remembered glyphs,
        // never tseen alone.  A discovered trap can be remembered as floor.
        if (trap?.tseen) {
            const tg = trap_glyph(trap);
            const displayed = loc.disp_trap && loc.disp_ch === tg.ch;
            const memorized = game.level.flags.hero_memory && !game.iflags?.terrainmode
                && remembered?.ch === tg.ch && remembered.color === tg.color
                && !remembered.decgfx && !remembered.objotyp && !remembered.pile;
            if ((displayed || memorized) && (tg.ch === ch || ch === '^'))
                return true;
        }
        return false;
    };
    for (let ty = cy; ty <= ROWNO - 1; ty++) {
        const loX = (ty === cy) ? cx + 1 : 1;
        for (let tx = loX; tx <= COLNO - 1; tx++) if (tryCell(tx, ty)) return { x: tx, y: ty };
    }
    for (let ty = 0; ty <= cy; ty++) {
        const hiX = (ty === cy) ? cx : COLNO - 1;
        for (let tx = 1; tx <= hiX; tx++) if (tryCell(tx, ty)) return { x: tx, y: ty };
    }
    return null;
}

// The "background" glyph for a cell: the topmost non-monster thing the
// hero would remember.  C ref: display.c _map_location —
// priority object > trap > engraving > terrain.
export function background_glyph(loc, x, y) {
    const obj = vobj_at(x, y);
    // C ref: display.h covers_objects(x,y) — a pool/moat/water (when not
    // Underwater) or lava cell HIDES any object/trap on it (the object is
    // submerged), so the terrain is drawn instead.  _map_location only shows the
    // object when !covers_objects.
    if (obj && !covers_objects(loc)) {
        // C ref: display.c map_object() Hallucination arms — obj_to_glyph()
        // re-rolls the object (a STATUE becomes a random MONSTER), and when
        // hero_memory is on a hallucinated statue is REMEMBERED as a second,
        // independently drawn random object.  Both draws happen inside
        // map_object, i.e. whether or not the caller asked to show anything.
        if (Hallucination_u()) {
            const og = (obj.otyp === STATUE_OTYP)
                ? halluc_statue_glyph() : random_obj_glyph();
            if (obj.otyp === STATUE_OTYP && game.level?.flags?.hero_memory)
                og.mem = random_obj_glyph();
            og.objotyp = 0;             /* remember_bg(): an OBJECT glyph (random one) */
            return og;
        }
        const og = object_glyph(obj);
        if (og) {
            // C ref: display.h obj_to_glyph — a stack of 2+ floor objects makes
            // the top glyph a pile-top glyph (MG_OBJPILE), highlighted by the tty
            // when hilite_pile is on.  Same sym/color as the plain object glyph;
            // only the pile flag (rendered as ATR_INVERSE) is added.
            if (obj_is_piletop(obj)) og.pile = true;
            og.objotyp = obj.otyp;      /* remember_bg(): the glyph is an OBJECT glyph */
            og.glyph = seen_obj_to_glyph(obj);
            return og;
        }
    }
    const trap = game.level?.traps?.find((t) => t.tx === x && t.ty === y);
    if (trap?.tseen && !covers_objects(loc))
        return { ...trap_glyph(trap), glyph: trap_to_glyph(trap) };
    // C ref: _map_location — a revealed engraving on engraving-showing terrain
    // is drawn above the bare terrain.  display.c:463 gates this arm on
    // `!covers_traps(x, y)` too (display.h:222 covers_traps == covers_objects),
    // so a liquid square hides its engraving the same way it hides objects.
    if (spot_shows_engravings(loc) && !covers_objects(loc)) {
        const ep = engr_at(x, y);
        if (ep && ep.erevealed) return { ...engraving_glyph(loc), glyph: engraving_to_glyph(ep) };
    }
    return { ...terrain_glyph(loc, x, y), glyph: back_to_glyph(x, y) };
}

// C ref: display.c magic_map_background — the terrain-only background a cell
// shows after magic mapping (objects/traps are layered on by the caller).
export function terrain_background_glyph(loc, x, y) {
    return terrain_glyph(loc, x, y);
}

// ── newsym ──
// C ref: display.c newsym — draw the glyph stack for one cell with the
// hero-memory + visibility semantics.  Display priority is
// monster > (remembered background: object > trap > terrain).
// C ref: attrib.c *_abil[] — the experience level at which each role gains
// intrinsic Warning (HWarning).  Roles absent from this map never gain it.
// Keyed by role mnum, matching allmain.js's FAST_AT_LEVEL table.
const WARNING_AT_LEVEL = Object.freeze({
    2: 15,   // Caveman (cav_abil)
    3: 15,   // Healer  (hea_abil)
    5: 7,    // Monk    (mon_abil)
    6: 15,   // Priest  (pri_abil)
    12: 15,  // Wizard  (wiz_abil)
});

// C ref: hack.h Warning — HWarning|EWarning.  Only the role-granted intrinsic
// is modelled; the extrinsic (ring of warning, warned-of-monster artifacts) is
// not, so MATCH_WARN_OF_MON never applies either.
export function have_warning() {
    const u = game.u;
    const p = u?.uprops;
    if (p?.HWarning || p?.Warning || p?.EWarning
        || ((u?.uprops_extrinsic || {})[WARNING_PROP] | 0)) return true;
    const lvl = WARNING_AT_LEVEL[game.urole?.mnum];
    if (lvl == null) return false;
    return (u?.ulevel ?? 1) >= lvl;
}
const WARNING_PROP = 31; // prop.h WARNING

// C ref: display.h _mon_warning(mon) —
//   Warning && !mon->mpeaceful && mdistu(mon) < 100
//     && ((int)(mon->m_lev / 4)) >= svc.context.warnlevel
// svc.context.warnlevel is set to 1 by newgame() (allmain.c:774) and nothing
// in a normal game changes it.
const WARNLEVEL = 1;
function mon_warning(mon) {
    if (!mon || mon.mpeaceful) return false;
    if (!have_warning()) return false;
    const dx = mon.mx - (game.u?.ux ?? 0), dy = mon.my - (game.u?.uy ?? 0);
    if (dx * dx + dy * dy >= 100) return false;
    return Math.trunc((mon.m_lev || 0) / 4) >= WARNLEVEL;
}

// C ref: display.c see_monsters() — redraw every live monster's square (and the
// hero's).  A warning glyph is a property of the HERO's current position
// (mdistu(mon) < 100), so without this pass a '2' drawn when the hero was
// adjacent stayed on screen after they stepped away.  newsym() draws no RNG
// unless the hero is hallucinating, and C's Hallucination arm is a different
// branch.
//
// The monster loop shared by the async see_monsters() and the synchronous
// see_monsters_sync(); returns new_warn_obj_cnt (the number of monsters a
// wielded Sting/Orcrist/Grimtooth warns of), or -1 when defer_see_monsters
// made C return early.  A generator: it yields each monster whose position
// fails isok() (C newsym()'s impossible("newsym: attempting screen update for
// <%d,%d>"), e.g. a bubble-moved monster parked at <0,0> in fmon) so the async
// caller can print that message at the point C does, mid-loop.
function* see_monsters_loop() {
    // C ref: display.c see_monsters() `if (gd.defer_see_monsters) return;` —
    // restgamestate() sets it so docrt() during a restore does not paint
    // sensed/telepathic monsters before moveloop_preamble() releases it.
    if (game.defer_see_monsters) return -1;
    /* steed and unseen engulfer/holder/holdee are recognized via touch even
       if they aren't going to be rendered (display.c see_monsters()) */
    if (game.u?.usteed) game.u.usteed.meverseen = 1;
    if (game.u?.ustuck) game.u.ustuck.meverseen = 1;
    // C ref: makemon.c m_initweap-era `mtmp->nmon = fmon; fmon = mtmp` — fmon is
    // a PREPEND list, so C walks the level's monsters newest-first.  This port's
    // level.monsters[] is append-ordered, i.e. exactly the reverse.  The order
    // is invisible in a normal game (each newsym() paints its own square) but
    // fixes which display-rng draw each hallucinated monster gets.
    const lev = game.level;
    const mons = lev?.monsters || [];
    // C: Warn_of_mon is HWarn_of_mon || EWarn_of_mon; the count is of monsters
    // whose m2 flags match svc.context.warntype.obj.
    const up = game.u?.uprops || {};
    const warn_of_mon = !!((up.HWarn_of_mon | 0) || (up.EWarn_of_mon | 0)
        || ((game.u?.uprops_extrinsic || {})[32 /* WARN_OF_MON */] | 0));
    const warn_obj = game.context?.warntype?.obj | 0;
    let new_warn_obj_cnt = 0;
    for (let i = mons.length - 1; i >= 0; i--) {
        const mon = mons[i];
        // C ref: display.c see_monsters() (d13eceb28) skips DEADMONSTER and
        // PARKEDMONSTER, a vault guard waiting at <0,0>.
        if (!mon || (mon.mhp != null && mon.mhp <= 0) || (mon.isgd && !mon.mx)) continue;
        // C ref: display.c see_monsters() `(mon->mstate & MON_STILL_ARRIVING)
        // continue`.  mon_arrive() returns early for u.usteed without clearing
        // the bit, so a steed that came along on a level change is never drawn
        // here (nor is the hero's square, via the `!u.usteed` tail) — docrt()
        // at end-of-game disclosure leaves the remembered floor glyph.
        if ((mon.mstate || 0) & MON_STILL_ARRIVING) continue;
        // C: a steed dismounted before losedogs() (the hero fell down the stairs)
        // is place_monster()ed on the map grid but still linked on mydogs, not
        // fmon, so this fmon walk never reaches it.
        if (game.mydogs?.length && game.mydogs.includes(mon)) continue;
        if (isok(mon.mx, mon.my)) newsym(mon.mx, mon.my);
        else yield mon;
        // C ref: worm.c see_wsegs(mon) — every tail segment short of the
        // hidden one under the head.  Inlined: worm.js imports this module.
        if (mon.wormno && lev.wtails)
            for (let seg = lev.wtails[mon.wormno]; seg && seg !== lev.wheads[mon.wormno];
                 seg = seg.nseg)
                newsym(seg.wx, seg.wy);
        if (warn_of_mon && (warn_obj & mflags2_of(mon.data)) !== 0)
            new_warn_obj_cnt++;
    }
    return new_warn_obj_cnt;
}

// C ref: pline.c vpline():209-225 — a message longer than BUFSZ-1 (255) is
// kept to its first 249 characters, "...", then its final three:
// "___ extremely long text" -> "___ extremely l...ext".
function vpline_clip(line) {
    if (typeof line === 'string' && line.length > 256 - 1)
        return line.slice(0, 256 - 1 - 6) + '...' + line.slice(line.length - 3);
    return line;
}

// Drive see_monsters_loop() to completion; `bad` is called for each yielded monster.
function run_see_monsters_loop(bad) {
    const it = see_monsters_loop();
    for (let r = it.next(); ; r = it.next()) {
        if (r.done) return r.value;
        bad?.(r.value);
    }
}

export async function see_monsters() {
    await flush_sting_effects();
    const it = see_monsters_loop();
    let r;
    while (!(r = it.next()).done)
        await impossible(`newsym: attempting screen update for <${r.value.mx},${r.value.my}>`);
    const new_warn_obj_cnt = r.value;
    if (new_warn_obj_cnt < 0) return;
    /* Make Sting glow blue or stop glowing if required. */
    if (new_warn_obj_cnt !== (game.warn_obj_cnt | 0)) {
        const { Sting_effects } = await import('./artifact.js');
        await Sting_effects(new_warn_obj_cnt);
        game.warn_obj_cnt = new_warn_obj_cnt;
    }
    /* when mounted, hero's location gets caught by monster loop */
    if (!game.u?.usteed) newsym(game.u?.ux, game.u?.uy);
}

// see_monsters() for the synchronous worn.c setworn() -> artifact.c
// set_artifact_intrinsic_core() chain, which cannot await Sting_effects()'s
// pline.  The count is committed now; the message is queued and given by
// flush_sting_effects() at the async boundary that follows the setworn().
export function see_monsters_sync() {
    const new_warn_obj_cnt = run_see_monsters_loop(null);
    if (new_warn_obj_cnt < 0) return;
    if (new_warn_obj_cnt !== (game.warn_obj_cnt | 0)) {
        (game._pending_sting_effects ||= []).push(
            { orc_count: new_warn_obj_cnt, old: game.warn_obj_cnt | 0, weapon: game.uwep });
        game.warn_obj_cnt = new_warn_obj_cnt;
    }
    if (!game.u?.usteed) newsym(game.u?.ux, game.u?.uy);
}

export async function flush_sting_effects() {
    const q = game._pending_sting_effects;
    if (!q?.length) return;
    game._pending_sting_effects = null;
    const { Sting_effects } = await import('./artifact.js');
    for (const { orc_count, old, weapon } of q) await Sting_effects(orc_count, old, weapon);
}

// C ref: display.c see_objects() — newsym() every square whose top floor
// object is this one, walking the fobj chain.  fobj is prepend-ordered by
// placement (mkobj.js fobj()), NOT by pile order: a hallucinating hero's cell
// draws display-rng picks in this order (seed d308-gd87 step 894: two corpses
// placed in a kill sequence, the later one landing under a boulder's pile slot).
export function see_objects() {
    for (const obj of fobj()) {
        if (!obj || obj.where !== OBJ_FLOOR) continue;
        if (vobj_at(obj.ox, obj.oy) === obj) newsym(obj.ox, obj.oy);
    }
}

// C ref: display.c see_traps() — newsym() every square whose glyph_at() is a
// trap glyph (a trap under an object or a monster is not redrawn).  The glyph
// kind is tracked (disp_trap), not inferred from the character: a hallucinated
// amulet glyph '"' is the same character as a web.
export function see_traps() {
    const traps = game.level?.traps || [];
    for (let i = traps.length - 1; i >= 0; i--) {
        const trap = traps[i];
        if (!trap) continue;
        const loc = game.level?.at(trap.tx, trap.ty);
        if (!loc || !trap.tseen) continue;
        if (loc.disp_trap) newsym(trap.tx, trap.ty);
    }
}

// C ref: drawing.c def_warnsyms[] — the six warning levels, '0'..'5'.
const WARNSYMS = [
    { ch: '0', color: CLR_WHITE }, { ch: '1', color: CLR_RED },
    { ch: '2', color: CLR_RED }, { ch: '3', color: CLR_RED },
    { ch: '4', color: CLR_MAGENTA }, { ch: '5', color: CLR_BRIGHT_MAGENTA },
];
const WARNCOUNT = 6;

// C ref: display.c display_warning() / warning_of() — a warning glyph floats
// above the map wherever an unseen threatening monster is sensed.  Only RNG
// while Hallucination, which replaces the level with rn2(WARNCOUNT-1)+1 (so
// never '0') off the display rng.
function display_warning(mon, x, y) {
    const tmp = Math.trunc((mon.m_lev || 0) / 4);
    const wl = Hallucination_u()
        ? rn2_on_display_rng(WARNCOUNT - 1) + 1
        : ((tmp > WARNCOUNT - 1) ? WARNCOUNT - 1 : tmp);
    const sym = WARNSYMS[wl];
    clear_invisible_memory(x, y);
    show_glyph_cell(x, y, sym.ch, sym.color, false);
    game.level.at(x, y).disp_warning = true;
}

// C ref: display.h canspotself() — canseeself() || senseself(), where
//   canseeself() = Blind || u.uswallow || (!Invisible && !u.uundetected)
//   senseself()  = Unblind_telepat || Detect_monsters
// and youprop.h Invisible = ((HInvis || EInvis) && !BInvis) && !See_invisible.
// A blind hero still "sees" itself (touch); an invisible one does not, and its
// square shows the terrain/object underneath instead of '@'.
export function canspotself() {
    const u = game.u || {};
    if (Blind() || u.uswallow) return true;
    const p = u.uprops || {};
    if (!(Invis_hero() && !See_invisible_hero()) && !u.uundetected) return true;
    /* senseself(): Unblind_telepat is ETelepat (worn helm of telepathy / amulet
       of ESP live in the extrinsic store), Detect_monsters either half */
    const ex = u.uprops_extrinsic || {};
    return !!(p.ETelepat || u.ETelepat || (ex[30 /* TELEPAT */] | 0)
        || Detect_monsters_hero());
}

// C ref: display.c swallowed(first) — while u.uswallow the map window shows
// only the engulfer's "stomach": a 3x3 box of S_sw_* symbols around the hero.
// first==1 does cls() (clear_glyph_buffer blanks the WHOLE map buffer) first;
// first==0 only blanks the previous 3x3 (the engulfer can walk while holding
// the hero).  The eight symbols carry the ENGULFER's mcolor (mapglyph.c:
// `color = mons[offset >> 3].mcolor`), not the terrain's.
//
// C ref: dat/symbols [DECgraphics] — that symset overrides only the four edge
// cells (tc/ml/mr/bc -> DEC 'o' / 'x' / 'x' / 's'); the corners keep defsyms'
// plain ASCII '/' and '\'.
// C ref: youprop.h Hallucination — HHallucination && !Halluc_resistance.
// (potion.js set_hallucination() writes the timer to several aliases.)
export function Hallucination_u() {
    const u = game.u || {};
    const t = (u.uprops?.Hallucination || 0) || (u.uprops?.HHallucination || 0)
        || (u.HHallucination || 0) || (u.uhallu ? 1 : 0);
    const res = u.formprops?.Halluc_resistance || u.HHalluc_resistance
        || u.uprops?.HHalluc_resistance || u.uprops?.EHalluc_resistance
        || u.uprops_extrinsic?.[24 /* HALLUC_RES */];
    return t > 0 && !res;
}
const SWALLOW_SYMS = [
    { ch: '/', dec: false },   // S_sw_tl
    { ch: 'o', dec: true, asc: '-' },    // S_sw_tc  (DEC scan line 1)
    { ch: '\\', dec: false },  // S_sw_tr
    { ch: 'x', dec: true, asc: '|' },    // S_sw_ml  (DEC vertical rule)
    { ch: 'x', dec: true, asc: '|' },    // S_sw_mr
    { ch: '\\', dec: false },  // S_sw_bl
    { ch: 's', dec: true, asc: '-' },    // S_sw_bc  (DEC scan line 9)
    { ch: '/', dec: false },   // S_sw_br
];
export async function swallowed(first) {
    const u = game.u;
    if (!u?.ustuck || !game.level) return;
    if (first) {
        // C ref: display.c swallowed():`if (first) { cls(); bot(); }` and
        // cls():2196 — `display_nhwindow(WIN_MESSAGE, FALSE)` pages the pending
        // topline through its --More--, then `clear_nhwindow(WIN_MAP)` blanks
        // the WHOLE tty (top line included).  Same pair docrt() already does;
        // without it the engulf message stayed on screen after the --More--.
        // C's toplin == TOPLINE_NEED_MORE always implies a non-empty topline,
        // so an already-paged one must not --More-- a second time.
        if (game._pending_message) await display_nhwindow_message();
        game._pending_message = '';
        for (let y = 0; y < ROWNO; y++)
            for (let x = 1; x < COLNO; x++) {
                show_glyph_cell(x, y, ' ', NO_COLOR, false, 0);
                // C ref: display.c clear_glyph_buffer() — nul_gbuf.gnew is 0, so
                // nothing but the stomach drawn below is printed over the status.
                const l = game.level.at(x, y);
                if (l) {
                    l._gchg = false;
                    l.disp_unexplored = true;
                }
            }
        blank_terminal_snapshot();
        // C ref: cls() sets disp.botlx; swallowed() then runs bot() before any map
        // glyph is flushed, and (unlike docrt()'s memory loop) marks no cell gnew.
        game._statusDocrt = false;
        game.botlx = true;
        game._statusSnap = null;
        await bot();
    } else {
        const lx = game._swallow_lastx ?? u.ux, ly = game._swallow_lasty ?? u.uy;
        for (let y = ly - 1; y <= ly + 1; y++)
            for (let x = lx - 1; x <= lx + 1; x++)
                if (isok(x, y)) show_glyph_cell(x, y, ' ', NO_COLOR, false, 0);
    }
    // C ref: display.c swallow_to_glyph() — `what_mon(mnum, rn2_on_display_rng)`,
    // i.e. while Hallucination EVERY cell picks its own random_monster() and
    // shows that species' mcolor ("a patchwork monster", per the comment there).
    // One DISP draw per rendered cell, in tl,tc,tr, ml, mr, bl,bc,br order.
    const halluc = Hallucination_u();
    const put = (x, y, idx) => show_swallow_cell(x, y, idx, halluc ? random_monster() : u.ustuck.data.pmidx);
    const left_ok = isok(u.ux - 1, u.uy), rght_ok = isok(u.ux + 1, u.uy);
    if (isok(u.ux, u.uy - 1)) {
        if (left_ok) put(u.ux - 1, u.uy - 1, 0);
        put(u.ux, u.uy - 1, 1);
        if (rght_ok) put(u.ux + 1, u.uy - 1, 2);
    }
    if (left_ok) put(u.ux - 1, u.uy, 3);
    { const hg = hero_glyph(); show_glyph_cell(u.ux, u.uy, hg.ch, hg.color, false, hg.attr, hg.keepColor); }
    if (rght_ok) put(u.ux + 1, u.uy, 4);
    if (isok(u.ux, u.uy + 1)) {
        if (left_ok) put(u.ux - 1, u.uy + 1, 5);
        put(u.ux, u.uy + 1, 6);
        if (rght_ok) put(u.ux + 1, u.uy + 1, 7);
    }
    game._swallow_lastx = u.ux; game._swallow_lasty = u.uy;
}

// One square of the stomach box: S_sw_* symbol `idx` (tl,tc,tr,ml,mr,bl,bc,br)
// in species `pm`'s color; the species stays on the square (disp_swallow) for
// the Livesnap presentation's drawn glyphs.
export function show_swallow_cell(x, y, idx, pm) {
    const s = SWALLOW_SYMS[idx];
    /* defsyms' ASCII '-' '|' unless the DECgraphics symset is active */
    const dec = s.dec && useDECgraphics(idx === 1 ? 'S_sw_tc' : idx === 6 ? 'S_sw_bc' : 'S_sw_ml');
    /* any other symset or SYMBOLS= entry (an Enhanced1 U+ block never reaches the capture) */
    const ov = !dec && symOverrideChar(['S_sw_tl', 'S_sw_tc', 'S_sw_tr', 'S_sw_ml', 'S_sw_mr', 'S_sw_bl', 'S_sw_bc', 'S_sw_br'][idx]);
    show_glyph_cell(x, y, dec ? s.ch : (ov || s.asc || s.ch), monster_by_pmidx(pm)?.mcolor ?? NO_COLOR, dec, 0);
    game.level.at(x, y).disp_swallow = pm;
}

// C ref: display.c map_object — `levl[x][y].glyph = glyph`, except for the
// hallucinated-statue case where the remembered glyph is its own random object
// (background_glyph hands that back as bg.mem).
function remember_bg(loc, bg, glyph = (bg.mem || bg).glyph) {
    loc.glyph = glyph;
    // levl[x][y].glyph is a single field: mapping any background/object/trap
    // glyph replaces a remembered 'I' (glyph_is_invisible) on the square.
    loc.invisMon = false;
    const m = bg.mem || bg;
    // levl[x][y].glyph is overwritten, so a detect/trap-reveal stamp is stale
    // (unless the new glyph IS a trap glyph: map_trap() stamps its ttyp).
    loc.mapped_trap_ttyp = (!bg.mem && bg.trap && bg.ttyp) ? bg.ttyp : 0;
    loc.remembered_glyph = { ch: m.ch, color: m.color, decgfx: m.dec, pile: !!bg.pile, bwEngr: !!bg.bwEngr, female: !!m.female,
                             objotyp: bg.mem ? 0 : bg.objotyp, hallucotyp: m.hallucotyp, corpsenm: m.corpsenm,
                             /* the remembered glyph is a wall cmap glyph (S_vwall..S_trwall) */
                             wall: !!m.wall, bars: !!m.bars };
}

// C ref: rm.h levl[x][y].glyph — the hero's memory of a square.  This port
// draws it from loc.remembered_glyph and keeps the glyph number beside it in
// loc.glyph (js/livesnap.js saves and restores it).
export function remember_glyph(loc, cell, glyph) {
    loc.remembered_glyph = cell;
    loc.glyph = glyph;
}

// `next`, or `old` when it has the same keys and values: a display record
// rewritten unchanged keeps its object, so the square holding it is unchanged
// to undo.js, whose snapshots share an unchanged object's saved contents (a
// new record every turn copied the square into every snapshot).
export function reuse_equal(old, next) {
    if (!old || !next) return next;
    const a = Object.keys(old), b = Object.keys(next);
    return a.length === b.length && b.every((k, i) => a[i] === k && old[k] === next[k]) ? old : next;
}

// Value identity of loc.remembered_glyph, standing in for C's `lev->glyph`
// integer comparison (lock.c doopen/doclose/pick_lock: `door->glyph != oldglyph`).
// Glyph records come from several constructors, with different defaults.
// Color is identity where it is the only thing separating two cmap glyphs:
// S_litcorr versus S_corr, which a felt corridor switches between.  A dark
// room record already carries its S_darkroom identity in `darkroom`, and only
// its rendering color changes when a mapped dark room is felt.
export function remembered_glyph_sig(loc) {
    const r = loc?.remembered_glyph;
    if (!r) return null;
    return JSON.stringify([r.ch, r.darkroom ? null : r.color, !!r.decgfx, !!r.pile,
        !!r.bwEngr, !!r.female, !!r.darkroom, !!r.nothing, r.objotyp || 0, r.hallucotyp || 0,
        r.corpsenm ?? null]);
}

// Value identity of what the cell currently DISPLAYS, standing in for C's
// `glyph_at(x, y)` integer comparison (hack.c moverock: `glyph_at(sx, sy) !=
// oldglyph`).  gbuf's glyphinfo.glyph is not maintained by this port's
// char-cell model, so the drawn symbol/colour/attributes are compared instead:
// a hallucinated boulder is redrawn as a different random object glyph.
export function displayed_glyph_sig(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return null;
    return JSON.stringify([loc.disp_ch, loc.disp_color, !!loc.disp_decgfx, loc.disp_attr | 0,
        !!loc.disp_dark, !!loc.disp_monster, !!loc.disp_warning]);
}

// C ref: display.c:3357 seenv_matrix[3][3] — shared with vision.c.
const SEENV_MATRIX_D = [
    [SV2, SV1, SV0],
    [SV3, 0xff /* SVALL */, SV7],
    [SV4, SV5, SV6],
];
// C ref: display.c:3369 set_seenv(lev, x0, y0, x, y).
function set_seenv(lev, x0, y0, x, y) {
    const dx = x - x0, dy = y0 - y;
    const sgn = (z) => (z < 0 ? -1 : (z !== 0 ? 1 : 0));
    lev.seenv = (lev.seenv | 0) | SEENV_MATRIX_D[sgn(dy) + 1][sgn(dx) + 1];
}

// C ref: display.c map_location(x, y, FALSE) — update the hero's memory of one
// square without drawing it.  background_glyph() makes the same display-rng
// draws C's map_object() does while Hallucinating (u_on_newpos() arrival).
export function map_location(x, y, show = false) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    if (show) maybe_observe_near_object(x, y);   // _map_location(x, y, 1) -> map_object()
    const bg = background_glyph(loc, x, y);
    if (game.level?.flags?.hero_memory) {
        loc.invisMon = false; /* levl[x][y].glyph is overwritten, 'I' included */
        remember_bg(loc, bg);
    }
    update_lastseentyp(x, y);
    if (show) {
        show_bg_glyph(x, y, bg);
        // C ref: display.c _map_location() tail — `if (show && !Blind &&
        // (reg = visible_region_at(x, y))) show_region()`.
        if (!Blind()) {
            const reg = visible_region_at(x, y);
            if (reg) {
                show_region_glyph(x, y, reg);
            }
        }
    }
}

// C ref: display.c feel_newsym(x, y) — "when hero knows what happened to
// location, even when blind": feel_location() if Blind, else newsym().
export function feel_newsym(x, y) {
    if (Blind()) feel_location(x, y);
    else newsym(x, y);
}

// ── feel_location ──
// C ref: display.c:822 feel_location(x, y) — "feel the location: the hero
// cannot see it, but is touching it".  Drives blind searching, blind movement
// and the blind pick-lock probe.  Consumes NO RNG; what it does is write the
// square's MAP MEMORY, which is why leaving it out froze a blind hero's map at
// whatever was there when the lights went out.
// C ref: display.c feel_location() — "Corridors are never felt as lit (unless
// remembered that way)": a felt CORR whose map memory is S_litcorr but whose
// square is not remembered lit (lit_corridor option only) is shown and
// remembered as the dark S_corr.
function darken_felt_litcorr(loc, x, y) {
    const rg = loc.remembered_glyph;
    if (loc.typ !== CORR || loc.waslit || !rg || rg.pile || rg.bwEngr || rg.objotyp
        || !is_litcorr_cell(rg)) return;
    const dark = corr_glyph_cell(false);
    remember_bg(loc, dark, cmap_to_glyph(S_corr));
    show_glyph_cell(x, y, dark.ch, dark.color, dark.dec);
}

function feel_location_terrain(x, y) {
    if (!isok(x, y)) return false;
    const loc = game.level?.at(x, y);
    if (!loc) return false;
    // C ref: display.c:836 — an accurate 'I' memory is left alone so a repeated
    // search doesn't re-detect the same unseen monster every turn.
    if (loc.invisMon && m_at(x, y)) return false;
    const u = game.u;
    // C ref: display.c:769 — the hero can't feel non-pool locations while
    // underwater except for lava and ice.
    if (u?.uinwater && !Is_waterlevel(u.uz) && !is_pool_or_lava_d(x, y) && !is_ice_d(x, y))
        return false;
    set_seenv(loc, u?.ux ?? x, u?.uy ?? y, x, y);

    if (!can_reach_floor_disp()) {
        // C ref: display.c:793-870 — feeling terrain from above ("Levitation
        // Rules").  An open room or water square is normally left alone: the
        // remembered glyph is touched only to get rid of a remembered boulder or
        // 'I', or when it is a plain S_stone..S_room cmap symbol.  A square the
        // hero has never seen (GLYPH_UNEXPLORED, remembered_glyph null) and any
        // remembered object/trap/darkroom glyph are left exactly as they are, so
        // a blind #close/#open at such a square learns nothing and costs no turn.
        const rg = loc.remembered_glyph;
        // C ref: display.c feel_location() Levitation Rules: "Boulders are felt
        // because they are large enough".  After stone/walls/closed doors (which
        // map_background) and BEFORE doorways, room/water and hallways, a boulder
        // on the square is what the hero feels.
        if (!(IS_OBSTRUCTED(loc.typ)
              || (IS_DOOR(loc.typ) && (loc.doormask & (D_LOCKED | D_CLOSED))))) {
            let boulder = null;
            for (const o of game.level?.objects || [])
                if (o.where === OBJ_FLOOR && o.ox === x && o.oy === y && o.otyp === BOULDER_OTYP)
                    boulder = o; /* last in the array = first in C's nexthere chain */
            if (boulder) {
                loc.invisMon = false;
                map_object(boulder, true);
                return true;
            }
        }
        if (IS_ROOM(loc.typ) || IS_POOL(loc.typ)) {
            let do_room_glyph = false;
            let map_bg = false;
            const remBoulder = !!rg && (rg.objotyp === BOULDER_OTYP || rg.hallucotyp === BOULDER_OTYP);
            if (remBoulder || loc.invisMon) {
                if (loc.typ !== ROOM && loc.seenv) map_bg = true;
                else do_room_glyph = true;
            } else if (rg && rg.objotyp == null && !rg.darkroom && !rg.nothing) {
                const floor = terrain_glyph(loc, x, y);
                do_room_glyph = rg.ch === ' '
                    || (loc.typ === ROOM && rg.ch === floor.ch && !!rg.decgfx === !!floor.dec
                        && rg.color === floor.color && !rg.pile && !rg.bwEngr);
            }
            if (map_bg) {
                loc.invisMon = false;
                const bg = terrain_glyph(loc, x, y);
                if (game.level?.flags?.hero_memory) remember_bg(loc, bg, back_to_glyph(x, y));
                show_glyph_cell(x, y, bg.ch, bg.color, bg.dec);
            } else if (do_room_glyph) {
                loc.invisMon = false;
                const bg = terrain_glyph({ typ: ROOM }, x, y);
                if (game.flags?.dark_room && game.iflags?.use_color && !Is_rogue_level(game.u?.uz)) {
                    remember_bg(loc, bg, cmap_to_glyph(S_darkroom));
                    loc.remembered_glyph.darkroom = true;
                } else if (loc.waslit) {
                    remember_bg(loc, bg, cmap_to_glyph(S_room));
                } else if (mapDescAt(x, y)?.glyph) {
                    loc.remembered_glyph = darkroomCell(x, y, bg);
                    loc.glyph = cmap_to_glyph(S_darkroom);
                } else {
                    remember_glyph(loc, { ch: ' ', color: NO_COLOR, decgfx: false }, cmap_to_glyph(S_stone));
                }
                const m = loc.remembered_glyph;
                show_glyph_cell(x, y, m.ch, m.color, m.decgfx, 0, false, darkroomIsDark(x, y, m));
            }
            return true;
        }
        loc.invisMon = false;
        const bg = terrain_glyph(loc, x, y);
        if (game.level?.flags?.hero_memory) remember_bg(loc, bg, back_to_glyph(x, y));
        show_glyph_cell(x, y, bg.ch, bg.color, bg.dec);
        darken_felt_litcorr(loc, x, y);
        return true;
    }

    // C ref: display.c:900 — feeling a square reveals an engraving on it, but
    // engr_can_be_felt() only holds for engraved/burned/headstone text (dust,
    // marker and blood are not felt).
    const ep = engr_at(x, y);
    if (ep && (ep.engr_type === 2 /*ENGRAVE*/ || ep.engr_type === 3 /*BURN*/
               || ep.engr_type === 6 /*HEADSTONE*/))
        ep.erevealed = 1;

    // _map_location(x, y, 1): object > trap > engraving > terrain.  Mapping the
    // square overwrites levl[x][y].glyph, so a remembered 'I' for a monster
    // that has since moved away is forgotten (C display.c feel_location).
    loc.invisMon = false;
    // C ref: display.c _map_location(x, y, 1) -> map_object(): a generic object the
    // hero can see within neardist (e.g. searching through a gas cloud) is observed.
    maybe_observe_near_object(x, y);
    const bg = background_glyph(loc, x, y);
    if (game.level?.flags?.hero_memory) remember_bg(loc, bg);
    show_bg_glyph(x, y, bg);
    // C ref: display.c feel_location tail — a felt plain ROOM floor that isn't
    // remembered as lit becomes S_darkroom (S_stone without dark_room), even on
    // the Rogue level, where newsym() later only blanks a remembered S_room.
    let darkroom_shown = false;
    if (game.level?.flags?.hero_memory && loc.typ === ROOM
        && (!loc.waslit || (game.flags?.dark_room && game.iflags?.use_color))) {
        const rg = loc.remembered_glyph, floor = terrain_glyph(loc, x, y);
        if (rg && rg.ch === floor.ch && !!rg.decgfx === !!floor.dec
            && rg.color === floor.color && !rg.pile && !rg.bwEngr) {
            // C ref: display.c reglyph_darkroom() — S_darkroom's symbol aliases S_room
            // only with `dark_room && use_color`, else it is the blank "nothing" symbol
            // (newsym's S_darkroom arm below does the same for remembered floor).
            if (game.flags?.dark_room) {
                if (game.iflags?.use_color) rg.darkroom = true;
                else if (mapDescAt(x, y)?.glyph) loc.remembered_glyph = darkroomCell(x, y, floor);
                else loc.remembered_glyph = { ch: ' ', color: NO_COLOR, decgfx: false, darkroom: true };
                loc.glyph = cmap_to_glyph(S_darkroom);
            } else if (mapDescAt(x, y)?.glyph) {
                loc.remembered_glyph = darkroomCell(x, y, floor);
                loc.glyph = cmap_to_glyph(S_darkroom);
            } else remember_glyph(loc, { ch: ' ', color: NO_COLOR, decgfx: false }, cmap_to_glyph(S_stone));
            darkroom_shown = true;
            // C: show_glyph(x, y, lev->glyph = S_darkroom / S_stone) draws the new glyph
            const m = loc.remembered_glyph;
            show_glyph_cell(x, y, m.ch, m.color, m.decgfx, bg_attr(m), false, darkroomIsDark(x, y, m));
        }
    }
    // C ref: display.c _map_location() tail (via feel_location's can-reach-floor
    // arm) — `if (show && !Blind && (reg = visible_region_at(x, y))) show_region()`:
    // a visible gas cloud is drawn over what was just mapped, while the memory
    // keeps the object/terrain.  C does this BEFORE feel_location's own darkroom
    // fixup above, whose show_glyph() then draws over the cloud again.
    if (!darkroom_shown && !Blind()) {
        const reg = visible_region_at(x, y);
        if (reg) {
            show_region_glyph(x, y, reg);
        }
    }

    update_lastseentyp(x, y); // _map_location() -> update_lastseentyp()
    if (!darkroom_shown) darken_felt_litcorr(loc, x, y);

    // C ref: display.c:912 — which of the ball/chain the hero is touching.
    if (u?.uball && u?.uchain) {
        const top = vobj_at(x, y);
        u.bc_felt = (u.bc_felt | 0);
        if (top === u.uchain) u.bc_felt |= BC_CHAIN_D; else u.bc_felt &= ~BC_CHAIN_D;
        if (top === u.uball) u.bc_felt |= BC_BALL_D; else u.bc_felt &= ~BC_BALL_D;
    }
    return true;
}

// C ref: display.c feel_location() tail — "draw monster on top if we can sense
// it".  Reached from BOTH the can_reach_floor arms (only the early `return`s
// skip it), and display_monster() draws off the display rng while hallucinating.
export function feel_location(x, y) {
    if (!feel_location_terrain(x, y)) return;
    const u = game.u;
    if (u && u.ux === x && u.uy === y) return;
    const mon = m_at(x, y);
    if (mon && _sensemon(mon))
        display_sensed_monster(x, y, mon, tp_sensemon(mon) || match_warn_of_mon(mon));
}

// engrave.c can_reach_floor(FALSE).
function can_reach_floor_disp() { return can_reach_floor(false); }

// C ref: display.c display_monster() as reached from newsym()'s out-of-sight arm
// and feel_location()'s tail: a sensed monster is drawn over the square.
// `see_it` is sightflags PHYSICALLY_SEEN (true) vs DETECTED (false).  Does NOT
// call _map_location or set waslit, so remembered background is untouched.
function display_sensed_monster(x, y, mon, see_it) {
    const loc = game.level?.at(x, y);
    const u = game.u || {}, props = u.uprops || {};
    const detect_monsters = Detect_monsters_hero();
    const dark_worm_tail = x !== mon.mx || y !== mon.my;
    // C ref: display.c display_monster() — sightflags is never PHYSICALLY_SEEN
    // here, so a mimicking monster (e.g. the Wizard's double) is drawn only when
    // `sensed` (Protection_from_shape_changers or sensemon); otherwise neither
    // arm runs and the cell keeps what it showed.
    if (M_AP_TYPE(mon) !== M_AP_NOTHING && !mimic_sensed(mon)) return;
    clear_invisible_memory(x, y);
    // C ref: display.c:1054 — this arm passes is_worm_tail(mon) too.
    const mg = (dark_worm_tail && !Hallucination_u())
        ? worm_tail_glyph() : monster_glyph(mon, detect_monsters || mimic_sensed(mon));
    // C ref: display.c:1046 see_it (tp_sensemon / infravision) picks
    // PHYSICALLY-seen-style 0; otherwise DETECTED -> MG_DETECT ->
    // ATR_INVERSE (wintty.c tty_print_glyph), pets excepted.
    const petAttr = (mon.mtame && !Hallucination_u() && M_AP_TYPE(mon) === M_AP_NOTHING)
        ? (game.flags?.hilite_pet ? pet_attr() : female_attr(mg.female))
        : ((!see_it && game.flags?.use_inverse !== false) ? ATR_INVERSE : 0)
            || female_attr(mg.female);
    show_glyph_cell(x, y, mg.ch, mg.color, mg.dec, petAttr);
    if (loc) loc.disp_pet = !!(game.flags?.hilite_pet && mon.mtame && !Hallucination_u() && M_AP_TYPE(mon) === M_AP_NOTHING);
    if (loc) loc.disp_monster = detect_monsters || mimic_sensed(mon) || !mimics_an_object(mon);
    if (M_AP_TYPE(mon) === M_AP_NOTHING || mimic_sensed(mon)) mon.meverseen = 1;
}

// C ref: display.c show_glyph() `a11y.glyph_updates` (mention_map): the glyph
// buffer here is the live display cell, so the old-glyph test is made around
// newsym_core() and the announcement is queued (newsym() is synchronous; the
// queue drains before the next topline message or key read, as notice_mon's).
const DISP_FIELDS = ['disp_pet', 'disp_ch', 'disp_color', 'disp_decgfx', 'disp_attr', 'disp_dark',
                     'disp_monster', 'disp_warning', 'disp_hstatue', 'disp_trap', 'disp_objotyp',
                     'disp_hallucobj', 'disp_region', 'disp_objglyph', 'disp_reflection'];
function snapDisp(loc) {
    const s = {};
    for (const f of DISP_FIELDS) s[f] = loc[f];
    return s;
}
export function applyDisp(loc, snap) { for (const f of DISP_FIELDS) loc[f] = snap[f]; }

export function newsym(x, y) {
    const loc = game.level?.at(x, y);
    if (!game.flags?.mention_map || game.a11y?.mon_notices_blocked
        || game._inDocrt || game.program_state?.gameover
        || game.program_state?.in_getlev || game.program_state?.stopprint
        || !hooks.mentionMap || !loc) {
        newsym_core(x, y);
        if (game.extensions?.reflections) extensionReflection(x,y,true);
        if (loc) loc._dispHero = game.u?.ux === x && game.u?.uy === y;
        return;
    }
    const sigOf = (l) => `${l.disp_ch}|${l.disp_color}|${l.disp_decgfx}|${l.disp_attr}|${l.disp_monster}|${l.disp_dark}`;
    const before = sigOf(loc);
    /* old glyph GLYPH_NOTHING/GLYPH_UNEXPLORED: a never-drawn or blank cell */
    const oldUnexplored = loc.disp_ch === undefined || loc.disp_ch === ' ';
    /* glyph_is_monster(oldglyph) includes the hero's own glyph */
    const oldMonster = !!loc.disp_monster || !!loc._dispHero;
    const pending = !!loc._gchg;
    const snapBefore = snapDisp(loc);
    newsym_core(x, y);
    if (game.extensions?.reflections) extensionReflection(x,y,true);
    loc._dispHero = game.u?.ux === x && game.u?.uy === y;
    /* C printed each announcement inside newsym(), so the --More-- screen shows
       only the cells drawn up to that point: log later changes to undo them
       while an earlier queued announcement is on screen (hack.js flush). */
    if (game._noticeQueue?.some((n) => n.a11y) && sigOf(loc) !== before)
        (game._lagLog ||= []).push({ loc, qlen: game._noticeQueue.length,
                                     before: snapBefore, after: snapDisp(loc) });
    if (_suppress_map_output() || !(pending || sigOf(loc) !== before)) return;
    const text = hooks.mentionMap(x, y, oldUnexplored, oldMonster);
    if (text) (game._noticeQueue ||= []).push({
        text, x, y, a11y: true, origin: { ux: game.u.ux, uy: game.u.uy },
    });
}

// C ref: display.c:1904. Redraw even when the glyph itself did not change.
export function newsym_force(x, y) {
    newsym(x, y);
    const loc = game.level?.at(x, y);
    if (loc) loc._gchg = true;
}

function newsym_core(x, y) {
    // C ref: display.c:925 — don't try to produce map output when the level is
    // in a state of flux (mklev, save, restore).
    if (_suppress_map_output()) return;
    const loc = game.level?.at(x, y);
    if (!loc) return;
    const u = game.u || {}, props = u.uprops || {};
    const detect_monsters = Detect_monsters_hero();

    // C ref: display.c newsym():"only permit updating the hero when swallowed".
    // Everything else on the map is frozen behind the stomach view, so a pet
    // stepping around outside must NOT repaint its old/new square.
    if (game.u?.uswallow) {
        if (game.u.ux === x && game.u.uy === y) {
            const hg = hero_glyph();
            show_glyph_cell(x, y, hg.ch, hg.color, false, hg.attr, hg.keepColor);
        }
        return;
    }
    // C ref: display.c:944 — when underwater, don't do anything unless <x,y>
    // is an adjacent water, lava or ice position.
    if (game.u?.uinwater && !Is_waterlevel(game.u.uz)) {
        if (!(is_pool_or_lava_d(x, y) || is_ice_d(x, y))
            || Math.abs(x - game.u.ux) > 1 || Math.abs(y - game.u.uy) > 1)
            return;
    }

    if (game.u?.ux === x && game.u?.uy === y) {
        // C ref: display.c newsym() — unseen hero squares are mapped by touch,
        // which updates seenv as well as the remembered glyph.
        if (!cansee(x, y)) {
            feel_location(x, y);
            if (canspotself()) {
                const hg = hero_glyph();
                show_glyph_cell(x, y, hg.ch, hg.color, false, hg.attr, hg.keepColor);
            }
            return;
        }
        // The visible hero square remembers its current lighting.
        loc.waslit = loc.lit ? 1 : 0;
        // Hero — drawn live; remember the background underneath.  Standing on
        // an engraved spot reveals it.  C ref: display.c newsym:970
        // `if ((ep = engr_at(x, y)) != 0) ep->erevealed = 1;` — NOT gated on
        // spot_shows_engravings ("even when covered by objects or a monster");
        // only the _map_location draw is.
        {
            const ep = engr_at(x, y);
            if (ep) ep.erevealed = 1;
        }
        // C ref: display.c newsym — within the cansee(x,y) branch (only:
        // the !cansee/feel_location half has no such check), a visible
        // region (e.g. a gas cloud) at the hero's own square is drawn
        // INSTEAD of the hero's glyph unless a monster here overrides it.
        // A des.gas_cloud{selection=...} with no explicit ttl defaults to
        // permanent (region.c create_region()'s ttl=-1), so this can
        // persist on the hero's square for the rest of the game.
        const reg = visible_region_at(x, y);
        if (reg && (ACCESSIBLE(loc.typ) || (reg.visible && (IS_POOL(loc.typ) || IS_LAVA(loc.typ))))
            && !mon_overrides_region(m_at(x, y), x, y)) {
            show_region_glyph(x, y, reg);
            return;
        }
        // C ref: display.c newsym u_at branch —
        //   int see_self = canspotself();
        //   _map_location(x, y, !see_self);
        //   if (see_self) display_self();
        // An INVISIBLE hero without see-invisible is not drawn at all: the
        // square shows (and is remembered as) the background under it.
        // C ref: display.c _map_location(x, y, !see_self) -> map_object(): the object under the hero is
        // observed (dknown) whether or not the hero is drawn over it, so an invisible hero's square
        // shows the pile top in its real appearance color, not the generic class color.
        maybe_observe_near_object(x, y);
        const bg = background_glyph(loc, x, y);
        if (canspotself()) {
            // C ref: display.c display_self() — a mounted hero is drawn as the
            // steed's glyph (the hero is "on" the steed), not '@'.
            const hg = hero_glyph();
            show_glyph_cell(x, y, hg.ch, hg.color, false, hg.attr, hg.keepColor);
        } else {
            show_bg_glyph(x, y, bg);
            // C ref: display.c _map_location(x, y, show=1) tail: `if (show &&
            // !Blind && (reg = visible_region_at(x, y))) show_region(reg, x, y)`
            // draws a visible gas cloud over what was just mapped.
            const reg_over = !Blind() ? visible_region_at(x, y) : null;
            if (reg_over) show_region_glyph(x, y, reg_over);
        }
        // C ref: map_background()/map_object()/map_trap() store `levl[x][y].glyph`
        // only `if (svl.level.flags.hero_memory)`; the Planes of Water and Air clear
        // it (mkmaze.c fixup_special), so the hero's own square stays remembered as
        // the level's base element (setup_waterlevel / water_pos) while he stands on it.
        if (game.level?.flags?.hero_memory) {
            remember_bg(loc, bg);
            // C ref: _map_location() overwrites levl[x][y].glyph, so a remembered
            // 'I' under the hero is gone (it must not reappear when he steps off).
            loc.invisMon = false;
        }
        update_lastseentyp(x, y); // _map_location() -> update_lastseentyp()
        return;
    }

    if (cansee(x, y)) {
        // C ref: display.c newsym — remember the lit condition while the cell
        // is visible: lev->waslit = (lev->lit != 0).  back_to_glyph then uses
        // waslit to pick S_litcorr (lit corridor, CLR_WHITE) vs S_corr.
        loc.waslit = loc.lit ? 1 : 0;
        // C ref: display.c map_object — a generic object glyph (an undescribed
        // potion/gem/spellbook) becomes specific once the hero is close enough
        // to see it up close.  observe_object() sets dknown so obj_color() then
        // returns the real appearance color instead of the generic gray.
        // (Only the arms below that run _map_location() reach map_object(): a gas
        // cloud, warning glyph or remembered 'I' draws without observing.)
        // C ref: display.c newsym:970 — seeing the square reveals any engraving
        // on it, whatever the terrain and whatever is drawn on top.
        {
            const ep = engr_at(x, y);
            if (ep) ep.erevealed = 1;
        }
        // A visible monster takes precedence over the background.  C ref:
        // display.c newsym -> mon_visible(mon): an mundetected hider (e.g. a
        // giant eel submerged in water) is NOT shown; the background shows
        // through instead.
        const mon = m_at(x, y);
        // C ref: display.c:500 `#define is_worm_tail(mon) ((mon) && ((x !=
        // (mon)->mx) || (y != (mon)->my)))` — m_at() reports the worm itself on
        // every one of its tail squares, and only the coordinate comparison
        // tells the two apart.
        const worm_tail = !!mon && (x !== mon.mx || y !== mon.my);
        const see_it = mon && (mon_visible(mon)
            || (!worm_tail && (tp_sensemon(mon) || match_warn_of_mon(mon))));
        const detected = mon && !worm_tail && detect_monsters;
        // C ref: display.c newsym:1015 — "if monster is in a physical trap, you
        // see trap too".  Runs BEFORE _map_location, so the trap this reveals is
        // what the square is remembered as once the monster steps off.  Purely
        // RNG-free state, but a remembered trap changes what unmap_object() and
        // every later redraw draw here.
        if (mon && (see_it || detected) && mon.mtrapped) {
            const mtrap = game.level?.traps?.find((t) => t.tx === x && t.ty === y);
            const tt = mtrap ? mtrap.ttyp : 0;
            if (tt === BEAR_TRAP || tt === PIT || tt === SPIKED_PIT || tt === WEB)
                mtrap.tseen = 1;
        }
        // C ref: display.c newsym — only three of the five arms below reach
        // _map_location(); region/warning/remembered-invisible return without
        // mapping the square.  While Hallucinating, map_object() draws off
        // the display rng, so precomputing the background up front (as this
        // used to) would spend a draw C never makes.
        // C ref: display.c newsym — a visible gas-cloud region draws over the
        // background UNLESS a directly-occupying monster overrides it
        // (mon_overrides_region()).  A prior version substituted a simplified
        // "any normally-visible monster here" test, dropping
        // mon_overrides_region()'s distu(mx,my) <= r*(r+1) range check (r
        // defaults to 1) — so a monster more than one step away showed its
        // own glyph through the cloud instead of the cloud glyph (a fog
        // cloud's own permanent vapor region showed as 'v' forever instead of
        // '#').  Match the hero's-square arm above: call the full function
        // here too.
        const reg = visible_region_at(x, y);
        if (reg && (ACCESSIBLE(loc.typ) || (reg.visible && (IS_POOL(loc.typ) || IS_LAVA(loc.typ))))
            && !mon_overrides_region(mon, x, y)) {
            show_region_glyph(x, y, reg);
            return;
        }
        // C ref: display.c newsym:1014 — `see_it = mon && (mon_visible(mon)
        // || (!worm_tail && (tp_sensemon(mon) || MATCH_WARN_OF_MON(mon))))`;
        // a telepathically sensed monster shows even on a square whose own
        // occupant the hero cannot make out (invisible, hiding).
        if (see_it || detected) {
            maybe_observe_near_object(x, y);     // _map_location(x, y, 0) -> map_object()
            // Remember the background (not the monster — monsters move).
            const bg = background_glyph(loc, x, y);   // _map_location(x, y, FALSE)
            if (game.level?.flags?.hero_memory) {
                remember_bg(loc, bg);
            }
            update_lastseentyp(x, y); // _map_location(x, y, 0) -> update_lastseentyp()
            // C ref: display.c newsym — showing an actual monster here "also
            // gets rid of any invisibility glyph".
            loc.invisMon = false;
            // C ref: display.c display_monster()'s worm_tail arm — a tail
            // square draws PM_LONG_WORM_TAIL, never the worm's own letter.
            let mg = (worm_tail && !Hallucination_u())
                ? worm_tail_glyph() : monster_glyph(mon, detected && !see_it);
            // C ref: display.c:531 display_monster() — "We must do the mimic
            // check first.  If the mimic is mimicking something, and the
            // location is in sight, we have to change the hero's memory so that
            // when the position is out of sight, the hero remembers what the
            // mimic was mimicking."  M_AP_OBJECT reaches `levl[x][y].glyph =
            // glyph` through map_object() (display.c:354, gated on
            // level.flags.hero_memory).  Remembering only the background left a
            // mimic's square remembered as bare floor, so leaving the level and
            // returning redrew floor where C redraws the disguise.
            if (see_it && mimics_an_object(mon) && game.level?.flags?.hero_memory)
                remember_bg(loc, mg, mimic_glyph(mon, mg));
            // C ref: win/tty/wintty.c tty_print_glyph — a pet glyph (MG_PET)
            // is drawn with iflags.wc2_petattr (default ATR_INVERSE) when
            // iflags.hilite_pet is set.  Only the attribute is changed, not the
            // monster's color.
            // C ref: display.c display_monster — `mon->mtame && !Hallucination`:
            // a hallucinated pet takes the plain mon_to_glyph arm, so it carries
            // no MG_PET and loses the highlight along with its own species.
            // C ref: wintty.c tty_print_glyph — a DETECTED (not physically
            // seen) non-pet monster carries MG_DETECT, drawn ATR_INVERSE when
            // iflags.use_inverse; display_monster picks the pet glyph first.
            const petAttr = (mon.mtame && !Hallucination_u() && M_AP_TYPE(mon) === M_AP_NOTHING)
                ? (game.flags?.hilite_pet ? pet_attr() : female_attr(mg.female))
                : ((!see_it && game.flags?.use_inverse !== false) ? ATR_INVERSE : 0)
                    || female_attr(mg.female);
            // C ref: display.c display_monster() — "We must do the mimic check
            // first.  If the mimic is mimicking something, and the location is
            // in sight, we have to change the hero's memory so that when the
            // position is out of sight, the hero remembers what the mimic was
            // mimicking."  When see_it selects PHYSICALLY_SEEN, the
            // M_AP_OBJECT case runs map_object(), whose
            // `levl[x][y].glyph = glyph` OVERWRITES the _map_location() memory
            // written just above.  Without this a shop's disguised mimics
            // reverted to bare floor the moment the hero left the level and came
            // back, losing one remembered cell per mimic for the rest of the game.
            if (see_it && game.level?.flags?.hero_memory && mimics_an_object(mon)) {
                const mm = mg.mem || mg;
                // C ref: display_monster() M_AP_FURNITURE: `levl[x][y].glyph = glyph` is a
                // cmap glyph, so the disguise is NOT an object memory (objotyp unset):
                // magic_map_background() overwrites it (glyph_is_cmap) with the real terrain.
                const glyph = mimic_glyph(mon, mg);
                loc.remembered_glyph = { ch: mm.ch, color: mm.color, decgfx: mm.dec,
                    objotyp: M_AP_TYPE(mon) !== M_AP_OBJECT ? undefined
                        : ((mg.mem || mm.hallucotyp != null) ? 0 : (mon.mappearance | 0)),
                    hallucotyp: mm.hallucotyp, corpsenm: mm.corpsenm };
                loc.glyph = glyph;
            }
            // Detection reveals a mimic but preserves its visible disguise in map memory.
            if (detected && see_it && M_AP_TYPE(mon) !== M_AP_NOTHING)
                mg = monster_glyph(mon, true);
            // C ref: display.c display_monster() `sensed = mon_mimic &&
            // (Protection_from_shape_changers || sensemon(mon))` — a mimic the
            // hero senses (telepathy) is drawn as itself, not its disguise.
            if (mimic_sensed(mon)) mg = monster_glyph(mon, true);
            const detAttr = (detected && !see_it && !worm_tail
                             && !(mon.mtame && !Hallucination_u())
                             && game.flags?.use_inverse !== false) ? ATR_INVERSE : 0;
            show_glyph_cell(x, y, mg.ch, mg.color, mg.dec, petAttr || detAttr);
            loc.disp_pet = !!(game.flags?.hilite_pet && mon.mtame && !Hallucination_u() && M_AP_TYPE(mon) === M_AP_NOTHING);
            loc.disp_monster = detected || mimic_sensed(mon) || !mimics_an_object(mon);
            /* display_monster() M_AP_OBJECT arm: map_object() shows the disguise,
               an object glyph in gbuf even when hero_memory (no remembering) is off */
            if (see_it && !detected && !mimic_sensed(mon) && M_AP_TYPE(mon) === M_AP_OBJECT
                && !mg.mem && mg.hallucotyp == null)
                loc.disp_objotyp = mon.mappearance | 0;
            /* display_monster(): `mon->meverseen = 1` once drawn as itself */
            if (M_AP_TYPE(mon) === M_AP_NOTHING || mimic_sensed(mon)) mon.meverseen = 1;
        } else if (mon && mon_warning(mon) && !worm_tail) {
            // C ref: display.c newsym:1030 — `else if (mon && mon_warning(mon)
            // && !worm_tail) display_warning(mon)`.
            display_warning(mon, x, y);
        } else if (loc.invisMon) {
            // C ref: display.c newsym — else if (glyph_is_invisible(lev->glyph))
            // map_invisible(x,y): a square remembered as holding a sensed-but-
            // unseen monster keeps showing 'I' even once back in the hero's
            // sight, until the monster itself is actually seen there.
            map_invisible(x, y);
        } else {
            maybe_observe_near_object(x, y);     // _map_location(x, y, 1) -> map_object()
            // Remember the background (not the monster — monsters move).
            const bg = background_glyph(loc, x, y);   // _map_location(x, y, 1)
            if (game.level?.flags?.hero_memory) {
                remember_bg(loc, bg);
            }
            update_lastseentyp(x, y); // _map_location(x, y, 1) -> update_lastseentyp()
            show_bg_glyph(x, y, bg);
            // C ref: display.c _map_location() tail — `if (show && !Blind &&
            // (reg = visible_region_at(x, y))) show_region()`, with no ACCESSIBLE
            // test: a gas cloud covers even a wall square the hero can see.
            if (!Blind()) {
                const reg = visible_region_at(x, y);
                if (reg) {
                    show_region_glyph(x, y, reg);
                }
            }
        }
    } else {
        // Can't physically see <x,y>.  C ref: display.c newsym "Can't see the
        // location" branch.
        const mon = m_at(x, y);
        // C ref: display.c:500 is_worm_tail(mon) — see the cansee() arm above.
        const dark_worm_tail = !!mon && (x !== mon.mx || y !== mon.my);
        // C ref: display.c newsym:1046 — `see_it = tp_sensemon(mon)
        // || MATCH_WARN_OF_MON(mon) || (see_with_infrared(mon)
        // && mon_visible(mon))`.  Telepathy reaches monsters the hero has no
        // line of sight to at all, which is what keeps a warning glyph off a
        // sensed one (display.c takes this arm before the mon_warning arm).
        if (mon && (tp_sensemon(mon) || match_warn_of_mon(mon)
                    || (mon_visible(mon) && see_with_infrared(mon))
                    || (detect_monsters && !dark_worm_tail))) {
            // A warm monster within the hero's line of sight but on a square too
            // dark to see is revealed by infravision (see_with_infrared &&
            // mon_visible).  display_monster draws the normal monster glyph; it
            // does NOT call _map_location or set waslit, so remembered
            // background/lit memory is untouched (the glyph is erased later by
            // the monster-move / vision redraw when it is no longer sensed).
            display_sensed_monster(x, y, mon,
                tp_sensemon(mon) || match_warn_of_mon(mon)
                || (mon_visible(mon) && see_with_infrared(mon)));
        } else if (mon && mon_warning(mon) && !dark_worm_tail) {
            // C ref: display.c newsym:1055 — the out-of-sight arm of the same
            // rule: a threatening monster the hero cannot see still shows its
            // warning glyph, on top of whatever the square is remembered as.
            display_warning(mon, x, y);
        } else if (loc.remembered_glyph) {
            // C ref: display.c newsym else-branch (~1087) — a cell out of sight
            // remembered as a lit corridor (S_litcorr) re-darkens to S_corr when
            // `!lev->waslit || (flags.dark_room && iflags.use_color)`.  The
            // dark_room option (dark_room [true] in doset.js) defaults on for
            // every covered session, so out-of-sight lit corridors re-darken
            // on EVERY redraw regardless of waslit, not only once waslit itself
            // flips false (that only happens via a separate couldsee-gated
            // branch in vision_recalc that a permanently-lit corridor cell
            // never takes).  Mutate the remembered glyph so subsequent redraws
            // stay consistent (C overwrites lev->glyph likewise).
            // The Rogue-level arm (display.c:1076) re-darkens a lit corridor
            // unconditionally and only blanks a remembered ROOM that was not lit.
            const rogue_lvl = Is_rogue_level(game.u?.uz);
            const rgc = loc.remembered_glyph;
            if (loc.typ === CORR
                && (rogue_lvl || !loc.waslit
                    || (game.flags?.dark_room && game.iflags?.use_color))
                && !rgc.objotyp && !rgc.pile && !rgc.bwEngr && is_litcorr_cell(rgc)) {
                const dark = corr_glyph_cell(false);
                rgc.ch = dark.ch;
                rgc.color = dark.color;
                rgc.decgfx = dark.dec;
                loc.glyph = cmap_to_glyph(S_corr);
            }
            // C ref: display.c:1087-1091 — unseen plain ROOM memory becomes
            // DARKROOMSYM.  Keep the glyph identity as well as its rendering;
            // blind doclose() uses that identity to decide if a turn was spent.
            if (loc.typ === ROOM && (!loc.waslit
                    || (!rogue_lvl && game.flags?.dark_room && game.iflags?.use_color))
                && !loc.invisMon && !loc.remembered_glyph.darkroom) {
                const rg = loc.remembered_glyph, floor = terrain_glyph(loc, x, y);
                if (rg.ch === floor.ch && !!rg.decgfx === !!floor.dec
                    && rg.color === floor.color && !rg.pile && !rg.bwEngr) {
                    if (rogue_lvl)
                        remember_glyph(loc, { ch: ' ', color: NO_COLOR, decgfx: false }, cmap_to_glyph(S_stone));
                    else if (!game.flags?.dark_room || !game.iflags?.use_color) {
                        if (mapDescAt(x, y)?.glyph) {
                            rg.darkroom = true;
                            loc.glyph = cmap_to_glyph(S_darkroom);
                        } else
                            remember_glyph(loc, { ch: ' ', color: NO_COLOR, decgfx: false, darkroom: true }, cmap_to_glyph(S_darkroom));
                    } else {
                        rg.darkroom = true;
                        loc.glyph = cmap_to_glyph(S_darkroom);
                    }
                }
            }
            // Out of sight but remembered — show remembered background.  A
            // remembered pile-top keeps its MG_OBJPILE highlight (drawn via the
            // current hilite_pile setting), matching C's stored pile-top glyph.
            draw_remembered_cell(x, y, loc.remembered_glyph);
        } else {
            // C ref: display.c newsym show_mem — an out-of-sight cell with
            // nothing remembered shows lev->glyph, which for an unmapped square
            // is S_stone (blank).  This erases any stale live glyph, e.g. a warm
            // monster shown here via infravision that has since moved away (its
            // dark square was never mapped, so remembered_glyph is null).
            show_glyph_cell(x, y, unexplored_ch(), NO_COLOR, false);
        }
    }
}
// Late-bound entry point (see gstate.js hooks / js/light.js precedent):
// makemon.js needs to call newsym() synchronously, in the middle of makemon()
// itself (right where C's byyou block does), and a static import would cycle
// back through display.js's own imports from makemon.js-adjacent modules.
hooks.newsym = newsym;

// C ref: display.c map_invisible(x,y) — make the hero remember that a square
// holds a monster it can sense but cannot see (drawn as the 'I' invisible-mon
// glyph, NO_COLOR).  Never drawn on the hero's own tile.  The remembered glyph
// is stored so subsequent redraws keep the 'I' until unmap_invisible/newsym.
export function map_invisible(x, y) {
    if (x === game.u?.ux && y === game.u?.uy) return;
    const loc = game.level?.at(x, y);
    if (!loc) return;
    if (game.level?.flags?.hero_memory) {
        remember_glyph(loc, { ch: 'I', color: NO_COLOR, decgfx: false }, GLYPH_INVISIBLE);
        loc.invisMon = true;
    }
    show_glyph_cell(x, y, 'I', NO_COLOR, false);
}

// C ref: display.c unmap_object(x,y) — remove something from the map's
// memory when the hero realizes it's not there anymore (most commonly the
// 'I' invisible-monster notation).  Replaces the remembered glyph with a
// known trap, then a revealed engraving, then plain terrain — deliberately
// NEVER a remembered floor object (a caller that just placed/moved a real
// object there follows up with newsym(), which fills the object back in).
export function unmap_object(x, y) {
    if (!game.level?.flags?.hero_memory) return;
    const loc = game.level?.at(x, y);
    if (!loc) return;
    const trap = game.level?.traps?.find((t) => t.tx === x && t.ty === y);
    let g, glyph = cmap_to_glyph(S_stone);
    if (trap && trap.tseen && !covers_objects(loc)) {
        g = trap_glyph(trap);
        glyph = trap_to_glyph(trap);
    } else if (loc.seenv) {
        // C ref: display.c unmap_object — a spot that shows engravings and has
        // one (even an unrevealed one; revealed now if cansee) is remembered
        // via map_engraving(); otherwise map_background(), terrain ONLY.
        const ep = spot_shows_engravings(loc) && !covers_objects(loc)
            ? engr_at(x, y) : null;
        if (ep) {
            if (cansee(x, y)) ep.erevealed = 1;
            g = engraving_glyph(loc);
            glyph = engraving_to_glyph(ep);
        } else {
            g = terrain_glyph(loc, x, y);
            glyph = back_to_glyph(x, y);
        }
        // C: "turn remembered dark room squares dark" — a room floor glyph
        // picked above for a square that isn't currently lit re-darkens to
        // blank, same as an unlit room square that was never specially seen.
        if (!ep && !loc.waslit && loc.typ === ROOM) {
            g = { ch: ' ', color: NO_COLOR, dec: false };
            glyph = cmap_to_glyph(S_stone);
        }
    } else {
        g = { ch: ' ', color: NO_COLOR, dec: false };
    }
    loc.invisMon = false;
    loc.remembered_glyph = { ch: g.ch, color: g.color, decgfx: g.dec, pile: false, bwEngr: !!g.bwEngr, wall: !!g.wall, bars: !!g.bars };
    loc.glyph = glyph;
}

// ── docrt ──
// C ref: display.c docrt — recompute the live glyph for every cell so the
// monster/object/terrain stack and hero are all redrawn from current state.
export async function docrt() {
    /* C ref: display.c docrt_flags() `if (!u.ux || program_state.in_docrt)
       return;` -- display isn't ready yet, or a redraw is already running */
    if (!game.u?.ux || game._inDocrt) return;
    // C ref: display.c docrt_flags() `program_state.in_docrt` -- show_glyph()'s
    // mention_map announcements are suppressed for the whole redraw.
    const was = game._inDocrt;
    game._inDocrt = true;
    try {
        await docrt_live();
    } finally {
        game._inDocrt = was;
    }
}

async function docrt_live() {
    if (!game.level) return;
    /* show_glyph() compares glyphflags, not the attribute: a changed petattr
       leaves an unchanged pet cell as it was drawn */
    const pets = [];
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++) {
            const l = game.level.at(x, y);
            if (l?.disp_pet) pets.push([l, l.disp_ch, l.disp_attr]);
        }
    // C ref: display.c:1747 docrt_flags -> cls(), and cls() (display.c:2196)
    // opens with `display_nhwindow(WIN_MESSAGE, FALSE)` — pending toplines are
    // flushed (with their --More--) BEFORE the map is cleared and repainted.
    // Skipping that let the map repaint under a message the C side was still
    // holding at a --More-- (seed0383 step 171, the expel from a stomach).
    // C's `if (u.uswallow) { swallowed(1); goto post_map; }` runs first and
    // never reaches cls(), so a swallowed hero gets no flush.
    const flushTopForCls = async () => {
        await display_nhwindow_message();
        // C ref: display.c cls():2199 `clear_nhwindow(WIN_MAP)` — the tty port
        // answers that with clear_screen(), which blanks the WHOLE terminal,
        // top line included.  Paging the message without also wiping it left
        // the just-acknowledged line standing on every frame after an engulf or
        // an expel (seed0383 steps 172/174/177).
        game._pending_message = '';
    };
    if (!game.u?.uswallow && game.u?.uinwater && !Is_waterlevel(game.u.uz))
        await flushTopForCls();
    // C ref: display.c cls():2197 / docrt_flags() post_map — `disp.botlx =
    // TRUE` on every path; the caller's next flush_screen()/bot() redraws.
    game.botlx = true;
    game._statusSnap = null;
    game._terrainStatusWipe = false;
    blank_terminal_snapshot();
    // docrt() marks every map cell gnew, so flush_screen() prints them (blanks
    // included) over whatever bot() just drew on the shared row.
    game._statusDocrt = true;
    // C ref: display.c:1740/1757 — docrt_flags() shuts vision down
    // (vision_recalc(2)), repaints from map memory, then recomputes it
    // (vision_recalc(0)) before see_monsters().  Without the recompute a hero
    // who was just released from a stomach kept the blanked viz_array, so every
    // monster in the room rendered as a warning glyph instead of itself.
    if (game.u?.uswallow) {
        // C ref: display.c docrt_flags() `if (u.uswallow) { swallowed(1); ...}`
        // — redraws the stomach (eight display-rng picks while Hallucinating).
        await swallowed(1);
        return;
    }
    // C ref: display.c:1730 `if (Underwater && !Is_waterlevel(&u.uz))
    // { under_water(1); goto post_map; }`.
    if (game.u?.uinwater && !Is_waterlevel(game.u.uz)) {
        await under_water(1);
        return;
    }
    const { vision_recalc } = await import('./vision.js');
    vision_recalc(2);
    // C ref: display.c:1740-1748 — vision_recalc(2) (its newsym()s draw the
    // display rng) runs BEFORE cls(), whose display_nhwindow(WIN_MESSAGE)
    // pages the pending topline; so the flush follows the shutdown pass.
    await flushTopForCls();
    // C ref: display.c docrt_flags — cls() blanks the glyph buffer, then the
    // "display memory" loop reposts levl[x][y].glyph for EVERY square with no
    // recomputation, and only then does vision_recalc(0) + see_monsters()
    // newsym() the squares that are actually seen or hold a monster.  Calling
    // newsym() on all 21x79 cells instead (what this used to do) draws each
    // visible square twice, which is invisible in a normal game but doubles
    // every hallucinated map_object()/what_mon() display-rng draw.
    for (let x = 1; x < COLNO; x++) {
        for (let y = 0; y < ROWNO; y++) {
            const loc = game.level.at(x, y);
            const rg = loc?.remembered_glyph;
            if (rg) draw_remembered_cell(x, y, rg);
            else show_glyph_cell(x, y, unexplored_ch(), NO_COLOR, false, 0);
            // C ref: display.c:1747-1754: cls() resets gbuf to unexplored.
            // Reposting a remembered S_stone is a write even though both
            // glyphs print a space. An unexplored square is not a write.
            loc._gchg = !!rg;
        }
    }
    vision_recalc(0);
    // C ref: vision.c:856 notice_all_mons() prints before docrt_flags()
    // overlays monsters.  A paged notice must show the vision-pass glyphs,
    // not see_monsters()'s next hallucinated glyphs.
    if (game._noticeQueue?.length) await hooks.flushNotices();
    // C ref: display.c docrt -> see_monsters(), whose tail newsym()s the hero's
    // own square (which honours canspotself()).
    await see_monsters();
    // A petattr of none also turns hilite_pet off (options.c handler_petattr()),
    // but the cell still holds the same MG_PET glyph, so C leaves it as drawn.
    for (const [l, ch, attr] of pets)
        if ((l.disp_pet || game.iflags?.wc2_petattr === 0) && l.disp_ch === ch) l.disp_attr = attr;
}

// C ref: role.c races[].mnum — PM_HUMAN, PM_ELF, PM_DWARF, PM_GNOME, PM_ORC,
// indexed by js/role.js races[] order (which is C's races[] order).
const RACE_PM = [260, 264, 44, 165, 72];

// C ref: display.c display_self() — the glyph drawn at the hero's tile.  When
// riding a steed the steed's glyph is shown instead of the hero's '@'.
function hero_female_attr() {
    return female_attr(Ugender() === FEMALE_D);
}
export function hero_glyph() {
    const u = game.u;
    const st = u?.usteed;
    // C ref: display.h maybe_display_usteed(): the steed's glyph only when mon_visible(u.usteed).
    if (st && mon_visible(st)) {
        // C ref: display.h ridden_mon_to_glyph(mon, rn2_on_display_rng) -> what_mon(): a hallucinating hero's steed is a fresh random species per draw.
        const d = (Hallucination_u() ? monster_by_pmidx(random_monster())
            : st.data?.mod_like != null ? monster_by_pmidx(st.data.mod_like) : st.data) || {};
        return { ch: mlet_sym(d, 'u'), color: (d.mcolor != null) ? d.mcolor : CLR_WHITE,
                 attr: female_attr(st.female) };
    }
    // C ref: display.h display_self() — U_AP_TYPE == M_AP_FURNITURE / M_AP_OBJECT
    // draws cmap_to_glyph / objnum_to_glyph(mappearance) (a hero who ate a mimic
    // corpse shows as a pile of gold).  The hero's disguise lives on game.u.
    const ap = u;
    if (M_AP_TYPE(ap) === M_AP_FURNITURE && ap.mappearance != null)
        return { ...furniture_mimic_glyph(ap.mappearance | 0), attr: undefined };
    if (M_AP_TYPE(ap) === M_AP_OBJECT && ap.mappearance != null) {
        const otyp = ap.mappearance | 0;
        return object_glyph({ otyp, oclass: objects[otyp]?.oclass ?? 1, corpsenm: -1, dknown: 1 });
    }
    // C ref: display.h display_self() — U_AP_TYPE == M_AP_MONSTER (e.g. the
    // slime countdown's "mimic green slime" hack) draws monnum_to_glyph(mappearance).
    if (M_AP_TYPE(u) === M_AP_MONSTER && u.mappearance != null) {
        const md = monster_by_pmidx(u.mappearance | 0);
        if (md) return { ch: mlet_sym(md, '@'), color: (md.mcolor != null) ? md.mcolor : CLR_WHITE,
                         attr: female_attr(u.mfemale) };
    }
    // C ref: display.c display_self() — while Upolyd, monnum_to_glyph(u.umonnum)
    // is shown instead of '@'.  mons[u.umonnum], not youmonst.data (u.data):
    // they differ after nhlua.c nhl_gamestate()'s tutorial restore.
    const form = u?.Upolyd ? monster_by_pmidx(u.umonnum) : null;
    const pd = form?.mod_like != null ? monster_by_pmidx(form.mod_like) : form;
    if (pd) {
        return { ch: mlet_sym(pd, '@'), color: (pd.mcolor != null) ? pd.mcolor : CLR_WHITE,
                 attr: female_attr(u.mfemale) };
    }
    // C ref: display.h hero_glyph — with 'showrace' a non-poly'd hero is drawn
    // as their RACE's monster (mons[gu.urace.mnum]) rather than their role's,
    // so a dwarf shows 'h' and a gnome 'G'.  display.c map_glyphinfo() then
    // puts the color back to HI_DOMESTIC, i.e. the same white as the '@'.
    if (game.flags?.showrace) {
        // RACE_PM is indexed by RACE NUMBER, and game.urace carries only
        // `adj` -- allmain.c's `g.urace = { adj: ... }` never sets mnum, so
        // `urace.mnum | 0` was always 0 and every race rendered as human '@'.
        // game.initrace is the race index (0 human, 1 elf, 2 dwarf, 3 gnome,
        // 4 orc).
        const rd = monster_by_pmidx(RACE_PM[game.initrace | 0]);
        // map_glyphinfo()'s HI_DOMESTIC tweak runs after reset_glyphmap()'s
        // rogue-level NO_COLOR strip, so it survives there (keepColor).
        if (rd) return { ch: mlet_sym(rd, '@'), color: CLR_WHITE, attr: hero_female_attr(), keepColor: true };
    }
    return { ch: mlet_sym({ mlet: '@', mcls: S_HUMAN_CLASS }, '@'), color: CLR_WHITE, attr: hero_female_attr() };
}

// The symbol currently DRAWN on the hero's square.  hero_glyph() re-rolls a
// random species on every call while a hallucinating hero rides a visible
// steed (display.h ridden_mon_to_glyph(.., rn2_on_display_rng)), which both
// advances the display RNG and yields a char that is not the one on screen, so
// callers that only need to know what is drawn read the map cell instead.
export function hero_drawn_char() {
    const u = game.u;
    if (u?.usteed && mon_visible(u.usteed) && Hallucination_u()) {
        const dc = game.level?.at(u.ux, u.uy)?.disp_ch;
        if (dc != null && dc !== ' ') return dc;
    }
    return hero_glyph().ch;
}

// C ref: display.c `show_glyph(mon->mx, mon->my, mon_to_glyph(mon, rn2_on_display_rng))`
// followed by display_self() — the post-cls() "this monster and me" frame that
// muse.c you_aggravate() shows.  Plain (non-detected) glyph attribute: only the
// wizmgender female mark applies.  display.h display_self() is an unconditional
// show_glyph(u.ux, u.uy, ...): an engulfed hero is drawn too.
export function show_monster_and_self(mon) {
    // mon_to_glyph() is the species glyph: a disguise (m_ap_type) is ignored.
    const mg = monster_glyph(mon, true);
    show_glyph_cell(mon.mx, mon.my, mg.ch, mg.color, mg.dec, female_attr(mg.female));
    const u = game.u;
    if (u?.ux > 0) {
        const hg = hero_glyph();
        show_glyph_cell(u.ux, u.uy, hg.ch, hg.color, false, hg.attr, hg.keepColor);
    }
}

// ── Status lines ──
// C ref: botl.h enum statusfields — the field ids bot_via_windowport() fills
// and wintty.c render_status() walks in fieldorder[] order.
const BL_TITLE = 0, BL_STR = 1, BL_DX = 2, BL_CO = 3, BL_IN = 4, BL_WI = 5,
      BL_CH = 6, BL_ALIGN = 7, BL_SCORE = 8, BL_CAP = 9, BL_GOLD = 10,
      BL_ENE = 11, BL_ENEMAX = 12, BL_XP = 13, BL_AC = 14, BL_HD = 15,
      BL_TIME = 16, BL_HUNGER = 17, BL_HP = 18, BL_HPMAX = 19,
      BL_LEVELDESC = 20, BL_EXP = 21, BL_CONDITION = 22, BL_WEAPON = 23,
      BL_ARMOR = 24, BL_TERRAIN = 25, BL_VERS = 26, MAXBLSTATS = 27;
const BL_FLUSH = -1;
const MAX_STATUS_ROWS = 3;
// wins[WIN_STATUS]->cols; tty_putstatusfield() refuses to write at cols-1.
const STATUS_COLS = 80;
const CLR_MAX = 16;
// limit of the player's name in the status window (botl.h BOTL_NSIZ)
const BOTL_NSIZ = 16;
// config.h ships SCORE_ON_BOTL commented out, so BL_SCORE is compiled out of
// the status window entirely and 'showscore' is not even a known option.
const SCORE_ON_BOTL = false;

// C ref: botl.c initblstats[].fldfmt, indexed by field id.  (initblstats[] is
// ordered by declaration, and its last four entries do NOT line up with their
// fld ids — version sits at slot 23 while BL_VERS is 26 — but all four carry
// " %s" so status_enablefield() ends up with the same table either way.)
const BL_FLDFMT = [
    '%s',     ' St:%s', ' Dx:%s', ' Co:%s', ' In:%s', ' Wi:%s', ' Ch:%s',
    ' %s',    ' S:%s',  ' %s',    ' %s',    ' Pw:%s', '(%s)',   ' Xp:%s',
    ' AC:%s', ' HD:%s', ' T:%s',  ' %s',    ' HP:%s', '(%s)',   '%s',
    '/%s',    '%s',     ' %s',    ' %s',    ' %s',    ' %s',
];

// C ref: wintty.c twolineorder[]/threelineorder[].  Three lines is not "two
// lines plus one": align moves from row 0 to row 1, and leveldesc/time/
// conditions/version move from row 1 to row 2.
const TWOLINEORDER = [
    [BL_TITLE, BL_STR, BL_DX, BL_CO, BL_IN, BL_WI, BL_CH, BL_ALIGN,
     BL_SCORE, BL_FLUSH],
    [BL_LEVELDESC, BL_GOLD, BL_HP, BL_HPMAX, BL_ENE, BL_ENEMAX,
     BL_AC, BL_XP, BL_EXP, BL_HD, BL_TIME, BL_HUNGER, BL_CAP,
     BL_CONDITION, BL_WEAPON, BL_ARMOR, BL_TERRAIN, BL_VERS, BL_FLUSH],
    [BL_FLUSH],
];
const THREELINEORDER = [
    [BL_TITLE, BL_STR, BL_DX, BL_CO, BL_IN, BL_WI, BL_CH, BL_SCORE, BL_FLUSH],
    [BL_ALIGN, BL_GOLD, BL_HP, BL_HPMAX, BL_ENE, BL_ENEMAX,
     BL_AC, BL_XP, BL_EXP, BL_HD, BL_HUNGER, BL_CAP, BL_FLUSH],
    /* cd2f5acbf: conditions follow weapon/armor/terrain, since render_status()
       may indent them to line up with hunger and only version may follow */
    [BL_LEVELDESC, BL_TIME, BL_WEAPON, BL_ARMOR, BL_TERRAIN, BL_CONDITION,
     BL_VERS, BL_FLUSH],
];

// C ref: options.c optfn_statuslines() — anything but 2 or 3 is rejected at
// parse time, so the runtime value is only ever 2 or 3.
// C ref: wintty.c StatusRows().
export function StatusRows() {
    const raw = game.iflags?.wc2_statuslines ?? game.flags?.statuslines;
    return (parseInt(raw, 10) === 3) ? MAX_STATUS_ROWS : 2;
}

// Hero name as shown on the status line. In debug (wizard) mode the C
// game forces plname to "wizard"; status capitalizes the first letter.
function _statusPlname() {
    let name = game.flags?.debug ? 'wizard' : (game.plname || 'Hero');
    if (name && name[0] >= 'a' && name[0] <= 'z')
        name = name[0].toUpperCase() + name.slice(1);
    return name;
}

// C ref: botl.c get_strength_str — STR encoded 3..18 normal, 19..118 as 18/xx.
function _strengthStr(st) {
    const STR18_100 = 118;
    if (st > 18) {
        if (st > STR18_100) return String(st - 100);
        if (st < STR18_100) return `18/${String(st - 18).padStart(2, '0')}`;
        return '18/**';
    }
    return String(st);
}

// C ref: pray.c critically_low_hp(only_if_injured) — drives the hitpointbar's
// "repad with dashes" rendering.  Duplicated here rather than imported from
// pray.js (which imports display.js) to keep the module graph acyclic.
function _criticallyLowHp(curhp, maxhp) {
    const u = game.u || {};
    const ulevel = u.ulevel || 1;
    if (!(curhp < maxhp)) return false; /* only_if_injured */
    const hplim = 15 * ulevel;
    if (maxhp > hplim) maxhp = hplim;
    const rank = xlev_to_rank(ulevel);
    const divisor = rank <= 1 ? 5 : rank <= 3 ? 6 : rank <= 5 ? 7
                    : rank <= 7 ? 8 : 9;
    return curhp <= 5 || curhp * divisor <= maxhp;
}

// C ref: botl.c repad_with_dashes() — the hitpointbar's trailing padding is
// re-drawn as alternating "- " when HP is critically low.
function _repadWithDashes(s) {
    const b = s.split('');
    let p = b.length;
    while (p >= 2 && b[p - 1] === ' ' && b[p - 2] === ' ') {
        b[p - 1] = '-';
        p -= 2;
    }
    return b.join('');
}

// C ref: botl.c bot_via_windowport() — "Name the Rank" (or the capitalized
// monster name while polymorphed), truncated to 30 characters by shortening
// the name, then padded out to a flat 30 with "%-30s".
function _botTitle() {
    const u = game.u || {};
    let name = _statusPlname();
    // C ref: botl.c:991 `titl = !Upolyd ? rank() : pmname(&mons[u.umonnum],
    // Ugender)`, with you.h:555 Ugender == (Upolyd ? u.mfemale : flags.female).
    // mons[].name is pmnames[NEUTRAL], so a female hero polymorphed into a
    // NAMS() species read "the Gnome Leader" where C shows "the Gnome Lady".
    const titl = u.Upolyd
        ? pmname_of_pmidx(u.umonnum, !!u.mfemale)
            .replace(/(^|\s)([a-z])/g, (_m, sp, c) => sp + c.toUpperCase())
        : status_held('rank', game.urole?.rank?.m || game.urole?.name?.m || 'Adventurer');
    let i = name.length + ' the '.length + titl.length;
    if (i > 30) {
        i = 30 - (' the '.length + titl.length);
        name = name.slice(0, Math.max(i, BOTL_NSIZ));
    }
    return `${name} the ${titl}`.padEnd(30);
}

// C ref: botl.c bot_via_windowport() condtests[]/cond_idx[] — the words in the
// order wintty.c render_status() emits them.  NOT bot2()'s order: the tty takes
// the fielded status path and walks cond_idx[], which botl.c condopt() sorts by
// conditions[].ranking then case-insensitively by condtests[].useroption.
// botl.c:781 rankings for the default-enabled (opt_out) set are
//   2 grab | 4 strngl | 6 foodPois,slime,stone,termIll | 8 lava
//   | 10 blind,conf,deaf,fly,hallucinat,levitate,ride,stun | 15 iron
// so everything below ranking 10 prints BEFORE Blind.  bl_elf_iron's test is
// hardcoded FALSE (botl.c:1204), so Iron never shows.
function _botConditions() {
    const u = game.u;
    const out = [];
    if (!u) return out;
    // C ref: botl.c:1164 — grab == held by a sea monster (S_EEL) and about to
    // be drowned; the plain "held" arm is opt_in, hence off by default.
    const stuck = u.ustuck;
    if (stuck && !u.uswallow && stuck.data?.mcls === S_EEL_CLS) out.push('Grab');
    // C ref: youprop.h Strangled — u.uprops[STRANGLED].
    // timeout.c:579 done_timeout() ORs I_SPECIAL into the property while done() runs,
    // so Strangled stays nonzero (status keeps "Strngl") at the fatal expiry's prompt.
    if ((u.uprops?.Strangled || 0) > 0 || game._i_special_props?.has(19 /* STRANGLED */)) out.push('Strngl');
    // C ref: botl.c:1149 — Sick splits by u.usick_type: SICK_VOMITABLE is food
    // poisoning ("FoodPois"), SICK_NONVOMITABLE is illness ("TermIll"); both
    // bits can be set at once, and then both conditions show.
    const sickTime = status_held('sick', (u.uprops?.Sick || 0) || (u.sick ? 1 : 0)
        || (game._i_special_props?.has(17 /* SICK */) ? 1 : 0));
    const sickType = status_held('sicktype', u.usick_type | 0);
    if (sickTime > 0 && (sickType & SICK_VOMITABLE)) out.push('FoodPois');
    // C ref: timeout.c nh_timeout() STONED/SLIMED — the fatal expiry runs its
    // plines before any bot(), so the status still shows the condition.
    if (status_held('slimed', (u.uprops?.Slimed || 0) > 0)) out.push('Slime');
    if (status_held('stoned', (u.uprops?.Stoned || 0) > 0)) out.push('Stone');
    if (sickTime > 0 && (sickType & SICK_NONVOMITABLE)) out.push('TermIll');
    // C ref: botl.c:1154 — u.utrap with utraptype == TT_LAVA; the generic
    // "trap" condition is opt_in, so a pit/bear trap shows nothing.
    if (u.utrap && u.utraptype === TT_LAVA) out.push('InLava');
    // status_hold('blind', false): polyself.c polyman() re-arms HBlinded = 1 and make_blinded()
    // prints "You can see again." with it still set, but botl is clean there, so
    // the --More-- frame keeps the bot() published at "You return to ... form!".
    // C ref: youprop.h Blind — a worn blindfold/towel counts, lenses do not, and
    // the Eyes of the Overworld (BBlinded) override everything.
    // status_hold('blind', v): the Blind condition bot() last published, kept until the next bot()
    // (Blindf_on/Blindf_off: setworn() changes Blind well before toggle_blindness() sets disp.botl).
    const blindHeld = status_held('blind', null);
    if (blindHeld === true || (blindHeld !== false && Blind())) out.push('Blind');
    if (status_held('confusion', (u.uprops?.Confusion || 0) > 0)) out.push('Conf');
    // C ref: youprop.h Deaf — HDeaf || EDeaf (mon.js Deaf()).
    // _deafPending: incr_itimeout(&HDeaf) happens INSIDE the drum's pline, so
    // the --More-- frame that carries "You beat a deafening row!" still shows
    // the pre-drum status; bot() clears the flag at the next real refresh.
    if (Deaf_hero() && !game._deafPending) out.push('Deaf');
    // C ref: youprop.h Flying/Levitation, including all source and blocker words.
    const flyHeld = status_held('fly', null);
    if (flyHeld === true || (flyHeld !== false && Flying_hero())) out.push('Fly');
    // C ref: youprop.h Hallucination — HHallucination && !Halluc_resistance.
    // potion.js set_hallucination() writes the timer to four aliases at once.
    if (status_held('hallucination', Hallucination_u())) out.push('Hallu');
    if (Levitation_hero()) out.push('Lev');
    // steed.c mount_steed()/dismount_steed() flip u.usteed ahead of the "You aren't
    // stealthy anymore." / "You seem less noisy now." plines and set disp.botl
    // only afterwards, so those frames keep the Ride state bot() last published.
    const rideHeld = status_held('ride', null);
    if (rideHeld === true || (rideHeld !== false && u.usteed)) out.push('Ride');
    // C ref: youprop.h Stunned — HStun (timeout.js STUNNED entry) incl. the
    // FROMFORM bit set_uasmon() puts on a stalker or bat form.
    if ((u.uprops?.Stun || 0) > 0 || u.Stunned || u.formprops?.Stunned) out.push('Stun');
    return out;
}

// C ref: botl.c bot_via_windowport() — fill in every field's raw value, then
// windows.c/wintty.c tty_status_update() wraps it in initblstats[].fldfmt.
// js/botl.js statically imports FROM display.js (pline/impossible), so a
// static top-level `import ... from './botl.js'` here throws
// "Cannot access 'objects' before initialization" at load (same TDZ hazard
// class as [[mktrap-victim-tdz-is-real]]).  _botFields()/_renderStatus()/
// botl_lines() are called synchronously from many hot rendering call sites,
// so making the whole chain async to allow a per-call dynamic import isn't
// practical either — instead, warm this cache ONCE via warmupBotlStatusFns()
// (called from jsmain.js's runSegment() before any game logic runs).
let _botlStatusFns = null;
export async function warmupBotlStatusFns() {
    if (!_botlStatusFns) _botlStatusFns = await import('./botl.js');
}

// Returns { val[], active[], lth[], cond[], hpPct, critHp }.
function _botFields(order, transient = null) {
    const u = game.u || {};
    const raw = new Array(MAXBLSTATS).fill('');
    const active = new Array(MAXBLSTATS).fill(true);

    // C ref: botl.c status_initialize() fldenabl.  tty keeps the XP/EXP/HD
    // enable state it was given there (polyself.js set_uasmon() reassesses it);
    // a `struct u` memcpy that clears Upolyd (nhlua.c nhl_gamestate() leaving
    // the tutorial) leaves "HD:n" on the line, because evaluate_and_notify_
    // windowport() skips BL_HD while !Upolyd and tty ignores inactive BL_XP.
    const polyFields = game._ttyPolyFields ?? !!u.Upolyd;
    active[BL_SCORE] = SCORE_ON_BOTL && !!game.flags?.showscore;
    active[BL_TIME] = !!game.flags?.time;
    active[BL_EXP] = !!game.flags?.showexp && !polyFields;
    active[BL_XP] = !polyFields;
    active[BL_HD] = polyFields;
    active[BL_VERS] = !!game.flags?.showvers;
    active[BL_WEAPON] = !!game.flags?.weaponstatus;
    active[BL_ARMOR] = !!game.flags?.armorstatus;
    active[BL_TERRAIN] = !!game.flags?.terrainstatus;
    // C ref: botl.c bot() calling weapon_status()/armor_status() only when
    // the respective flag is set.  These were ported faithfully into
    // js/botl.js but never wired into the live render path — see
    // warmupBotlStatusFns() above for why this is a cached dynamic import
    // rather than a static one.
    if (active[BL_WEAPON]) raw[BL_WEAPON] = transient ? transient.weapon : status_held('weapon', _botlStatusFns?.weapon_status() ?? '');
    if (active[BL_ARMOR]) raw[BL_ARMOR] = transient ? transient.armor : status_held('armor', _botlStatusFns?.armor_status() ?? '');
    if (active[BL_TERRAIN]) raw[BL_TERRAIN] = _botlStatusFns?.terrain_status() ?? '';
    if (active[BL_VERS]) raw[BL_VERS] = _botlStatusFns?.status_version_str(false) ?? '';

    raw[BL_TITLE] = _botTitle();

    // C ref: botl.c bot1() — each field is ACURR(x) == attrib.c acurr(x);
    // acurr.a is stored in attribute order [STR, INT, WIS, DEX, CON, CHA]
    // (A_STR..A_CHA); the status line displays St Dx Co In Wi Ch.
    raw[BL_STR] = _strengthStr(status_held('str', acurr_eff(0)));
    raw[BL_DX] = String(status_held('dex', acurr_eff(3)));
    raw[BL_CO] = String(status_held('con', acurr_eff(4)));
    raw[BL_IN] = String(status_held('int', acurr_eff(1)));
    raw[BL_WI] = String(status_held('wis', acurr_eff(2)));
    raw[BL_CH] = String(status_held('cha', acurr_eff(5)));
    raw[BL_ALIGN] = u.ualign?.type === 0 ? 'Neutral'
                    : u.ualign?.type > 0 ? 'Lawful' : 'Chaotic';
    raw[BL_SCORE] = '0';

    // C ref: botl.c bot() — `if (u.uhp != -1 && ...)` guards the whole status
    // redraw.  u.uhp==-1 is dosave()'s "game's over" sentinel (save.c:58); a
    // hit whose damage lands HP exactly on -1 collides with it, so bot()
    // silently skips the redraw and disp.botl is cleared unrendered — the
    // displayed HP freezes at its last drawn value until uhp next becomes
    // something other than -1 (e.g. done() forcing it to 0 for the death
    // prompt).  Our status line is rebuilt live every frame, so reproduce the
    // freeze by caching the last shown value and holding it while uhp===-1.
    // C ref: botl.c bot1() — hp = Upolyd ? u.mh : u.uhp; hpmax likewise u.mhmax.
    const curHp = status_held('hp', u.Upolyd ? u.mh : u.uhp);
    const curHpMax = (status_held('hpmax', u.Upolyd ? u.mhmax : u.uhpmax)) || 0;
    // botl.c:259 guards on u.uhp alone: a polymorphed hero whose u.mh is -1
    // is still redrawn (and shown clamped to 0).
    const hpShown = (u.uhp === -1 && curHp === -1)
        ? (game._botlHpShown ?? 0)
        : (game._botlHpShown = Math.max(0, curHp || 0));
    raw[BL_HP] = String(Math.min(hpShown, 9999));
    raw[BL_HPMAX] = String(Math.min(curHpMax, 9999));
    // C ref: botl.c percentage() — 100*hp/hpmax on the un-truncated values.
    let hpPct = curHpMax ? Math.trunc((100 * hpShown) / curHpMax) : 0;
    /* ...and never let truncation turn a non-zero input into a zero result */
    if (hpPct === 0 && hpShown !== 0) hpPct = 1;

    raw[BL_LEVELDESC] = status_held('leveldesc', _describeLevel());
    // C ref: botl.c do_statusline2:131 — the gold field's label is the ENCODED
    // GOLD_PIECE glyph, i.e. the live showsyms[COIN_CLASS], so the Rogue level's
    // ROGUESET (drawing.c def_r_oc_syms: coin shares GEM_SYM) prints "*:0".
    const goldSym = symOverrideRaw('S_coin') ?? (rogue_symset() ? '*' : '$'); /* NUL cell: stays blank */
    // C ref: botl.c bot_via_windowport() `money_cnt(gi.invent)`: read live.
    let money = 0;
    for (const o of (game.invent || []))
        if (o.oclass === COIN_CLASS) { money = o.quan || 0; break; }
    raw[BL_GOLD] = `${goldSym}:${Math.min(Math.max(status_held('gold', money), 0), 999999)}`;
    raw[BL_ENE] = String(Math.min(status_held('uen', u.uen) || 0, 9999));
    raw[BL_ENEMAX] = String(Math.min(status_held('uenmax', u.uenmax) || 0, 9999));
    raw[BL_AC] = String(transient ? transient.uac : u.uac ?? 0);
    if (u.Upolyd) game._ttyHD = String(u.data?.mlevel ?? 0);
    raw[BL_HD] = u.Upolyd ? game._ttyHD : (game._ttyHD ?? String(u.data?.mlevel ?? 0));
    raw[BL_XP] = String(status_held('xl', u.ulevel || 1));
    raw[BL_EXP] = String(u.uexp || 0);
    // C ref: allmain.c:262-263 `if (flags.time && !svc.context.run)
    // disp.time_botl = TRUE;` — while a run/travel is armed, moveloop() does not
    // republish the turn counter; allmain.js moveloop_core() ports that gate
    // (svc_context_run()), and hack.js runmode_delay_output()/end_running() are
    // the only things that put time_botl back.  The T: field therefore lags
    // during a run UNLESS something else dirties disp.botl, because bot()
    // repaints every field including T:.  One such trigger is a levitating
    // hero: hack.c spoteffects() calls switch_terrain() on every step (while
    // iflags.terrain_typ stays MAX_TYPE, i.e. without terrainstatus), whose
    // `else if (BFlying)` arm runs float_vs_flight() and its unconditional
    // disp.botl = TRUE.  That needs BFlying|I_SPECIAL, which polyself.js
    // float_vs_flight() sets only if it sees every Levitation source,
    // including worn boots/rings (invent.js worn_extrinsic()).
    // C ref: botl.c bot()/timebot() are the only writers of BL_TIME, so the
    // field shows `moves` as of the last bot()/timebot() (game._shownMoves,
    // refreshed by botl_flush()/timebot_sync()), not the live counter.
    raw[BL_TIME] = String(game._shownMoves != null ? game._shownMoves : (game.moves || 1));
    // C ref: botl.c bot_via_windowport — hu_stat[] (eat.c) = {Satiated, "",
    // Hungry, Weak, Fainting, Fainted, Starved}; NOT_HUNGRY(1) shows nothing.
    const HU_STAT = ['Satiated', '', 'Hungry', 'Weak', 'Fainting', 'Fainted', 'Starved'];
    // C ref: eat.c newuhs() updates u.uhs mid-meal WITHOUT disp.botl, so the
    // status keeps the hunger word of the last bot() until one runs.
    const uhs = status_held('uhs', u.uhs ?? 1);
    raw[BL_HUNGER] = (uhs !== 1 && HU_STAT[uhs]) ? HU_STAT[uhs] : '';
    // C ref: botl.c bot_via_windowport()/enc_stat[].  botl.c:1106 recomputes
    // near_capacity() inside bot(), and bot() only runs when disp.botl is
    // dirty, but that dirty bit gates WHEN the redraw happens, not what
    // value it shows: game._curcap is kept in lockstep with near_capacity()
    // by display.js's botl_flush(), which runs on every pline/flush_screen
    // point regardless of which earlier event set game.botl.
    const ENC_STAT = ['', 'Burdened', 'Stressed', 'Strained', 'Overtaxed', 'Overloaded'];
    raw[BL_CAP] = ENC_STAT[game._curcap | 0] || '';

    const cond = _botConditions();

    // C ref: wintty.c tty_status_update() — apply initblstats[].fldfmt, minus
    // its leading blank for whichever field starts a row.
    const firstOnRow = [order[0][0], order[1][0], order[2][0]];
    const val = new Array(MAXBLSTATS).fill('');
    for (let i = 0; i < MAXBLSTATS; i++) {
        let fmt = BL_FLDFMT[i];
        if (fmt[0] === ' ' && firstOnRow.includes(i)) fmt = fmt.slice(1);
        val[i] = fmt.replace('%s', () => raw[i]);
        // "The core botl engine sends a single blank ... Let's suppress that"
        if (val[i] === ' ') val[i] = '';
    }
    // "The core sends trailing blanks for some fields" (BL_LEVELDESC/BL_HUNGER)
    val[BL_LEVELDESC] = val[BL_LEVELDESC].replace(/ +$/, '');
    val[BL_HUNGER] = val[BL_HUNGER].replace(/ +$/, '');
    val[BL_CONDITION] = '';

    const lth = val.map((s) => s.length);
    // C ref: wintty.c tty_status_update BL_TITLE — with hitpointbar the field
    // occupies a fixed 30 columns plus the '[' and ']' brackets.
    if (game.flags?.hitpointbar) lth[BL_TITLE] = 30 + 2;
    // C ref: wintty.c set_condition_length() — 1 leading blank per word.
    lth[BL_CONDITION] = cond.reduce((n, w) => n + 1 + w.length, 0);

    return { val, active, lth, cond, hpPct, critHp: _criticallyLowHp(hpShown, curHpMax) };
}

// C ref: botl.c describe_level() — the BL_LEVELDESC value.
function _describeLevel() {
    const u = game.u || {};
    // "Tutorial:n" while In_tutorial(&u.uz), else "Dlvl:n"; the level number is
    // the depth within the tutorial branch (1 for tut-1).
    const inTut = (u.uz?.dnum != null && u.uz.dnum === game.tutorial_dnum);
    // The displayed level number is depth(&u.uz), the ledger depth across
    // branches (so the Gnomish Mines show Dlvl:3, not the mines-relative 1).
    const dlvlNum = inTut ? (u.uz?.dlevel || 1) : depth_of_level(u.uz);
    // In_quest levels display "Home <dunlev>" (the quest-branch-relative
    // level, u.uz.dlevel), with no "Dlvl:" prefix.  In_endgame uses
    // endgamelevelname(depth) with the "Plane of " prefix stripped, so the
    // Plane of Fire shows "Fire" (and the Astral Plane "Astral Plane").
    // C ref: botl.c:449 — Fort Ludios shows its dungeon name.
    if (game.knox_level && u.uz?.dnum === game.knox_level.dnum
        && u.uz.dlevel === game.knox_level.dlevel)
        return game.dungeons?.[u.uz.dnum]?.dname ?? 'Fort Ludios';
    if (In_quest(u.uz)) return `Home ${u.uz?.dlevel || 1}`;
    if (In_endgame(u.uz)) {
        const nm = endgamelevelname(dlvlNum);
        return nm.startsWith('Plane of ') ? nm.slice('Plane of '.length) : nm;
    }
    return `${inTut ? 'Tutorial' : 'Dlvl'}:${dlvlNum}`;
}

// C ref: wintty.c tty_putstatusfield() writes text into the status window's
// row starting at 1-based column x, and never touches the final column.
function _putStatusField(cells, text, x, attr, color = NO_COLOR) {
    for (let i = 0; i < text.length; i++) {
        const n = i + x;
        if (n >= STATUS_COLS) break;
        cells[n - 1] = { ch: text[i], attr: attr | 0, color };
    }
}

// C ref: wintty.c Begin_Attr(): HL_* mask to the terminal attribute bits the
// recordings can express (bold, underline, inverse).
function _hlAttr(mask) {
    return ((mask & 0x02) ? 2 : 0) | ((mask & 0x10) ? 4 : 0) | ((mask & 0x40) ? 1 : 0);
}
// The contest's tty has no color escape for black or gray (hilites[] is empty
// for both), so those render in the terminal default like NO_COLOR.
function _hlColor(c) {
    return (c == null || c < 0 || c > 15 || c === NO_COLOR || c === CLR_GRAY
            || c === CLR_BLACK) ? NO_COLOR : c;
}

// C ref: wintty.c encvals[][] -- the encumbrance word at shrink levels 0..2.
const ENCVALS = [
    ['', 'Burdened', 'Stressed', 'Strained', 'Overtaxed', 'Overloaded'],
    ['', 'Burden', 'Stress', 'Strain', 'Overtax', 'Overload'],
    ['', 'Brd', 'Strs', 'Strn', 'Ovtx', 'Ovld'],
];

// The tty status window's persistent state: what shrink_enc()/shrink_dlvl()
// left in status_vals[] stays there until the field is next updated.
function _ttyStatusState() {
    return (game._ttyStatus ??= {
        init: false, capVal: '', prevCap: null, enclev: 0, enc_shrinklvl: 0,
        levVal: '', prevLev: null, dlvl_shrinklvl: 0,
    });
}
// C ref: restore.c dorecover() — a restored process never ran newgame()'s
// pre-u_init_inventory() bot(), so _renderStatus() must not replay it: the
// first status pass is the restored hero's, under status_initialize()'s
// update_all.
export function status_restored_init() {
    _ttyStatusState().init = true;
    game._engineUpdateAll = true;
}

// C ref: wintty.c set_condition_length()/render_status(): the words for the
// condition bits, in cond_idx[] order, at one shrink level.
function _condWords(bits, shrinklvl) {
    const out = [];
    const fns = _botlStatusFns;
    if (!bits || !fns) return out;
    for (let c = 0; c < fns.conditions.length; ++c) {
        const cnd = fns.conditions[fns.cond_idx[c]];
        if ((bits & cnd.mask) !== 0) out.push({ mask: cnd.mask, text: cnd.text[shrinklvl] });
    }
    return out;
}

// C ref: wintty.c tty_status_update() for BL_CAP/BL_LEVELDESC -- a changed
// field gets its full text back and its shrink level reset.
function _ttyFieldUpdates(st, val, lth) {
    const cap = game._curcap | 0;
    if (st.prevCap !== cap) {
        st.prevCap = cap;
        st.enclev = cap;
        st.enc_shrinklvl = 0;
        st.capVal = val[BL_CAP] === ' ' ? '' : val[BL_CAP];
    }
    if (st.prevLev !== val[BL_LEVELDESC]) {
        st.prevLev = val[BL_LEVELDESC];
        st.dlvl_shrinklvl = 0;
        st.levVal = val[BL_LEVELDESC];
    }
    val[BL_CAP] = st.capVal;
    val[BL_LEVELDESC] = st.levVal;
    lth[BL_CAP] = st.capVal.length;
    lth[BL_LEVELDESC] = st.levVal.length;
}

// C ref: wintty.c make_things_fit().  Shrinks conditions, the encumbrance word
// and Dlvl: until the last row fits; returns whether truncation is expected.
function _makeThingsFit(st, order, nrows, active, val, lth, condBits) {
    const condrow = nrows - 1;
    let cond_shrinklvl = 0;
    const setCondLth = () => {
        lth[BL_CONDITION] = _condWords(condBits, cond_shrinklvl)
            .reduce((n, w) => n + 1 + w.text.length, 0);
    };
    const shrinkEnc = (lvl) => {
        if (lvl <= 2) {
            st.enc_shrinklvl = lvl;
            st.capVal = ' ' + ENCVALS[lvl][st.enclev];
        }
        val[BL_CAP] = st.capVal;
        lth[BL_CAP] = st.capVal.length;
    };
    const shrinkDlvl = (lvl) => {
        const p = st.levVal.indexOf(':');
        if (p >= 0) {
            st.dlvl_shrinklvl = lvl;
            st.levVal = (lvl === 0 ? 'Dlvl' : 'Dl') + st.levVal.slice(p);
        }
        val[BL_LEVELDESC] = st.levVal;
        lth[BL_LEVELDESC] = st.levVal.length;
    };
    const rowEnd = () => {
        let col = 1;
        for (const idx of order[condrow]) {
            if (idx === BL_FLUSH) break;
            if (active[idx]) col += lth[idx];
        }
        return col;
    };
    if (st.enc_shrinklvl > 0 && nrows === 2) shrinkEnc(0);
    if (st.dlvl_shrinklvl > 0) shrinkDlvl(0);
    setCondLth();
    let fitting = 0, otheroptions = 0;
    for (let trycnt = 0; trycnt < 6 && !fitting; ++trycnt) {
        const requirement = rowEnd() - 1;
        if (requirement <= STATUS_COLS - 1) {
            fitting = requirement;
            break;
        }
        if (trycnt < 2) {
            if (cond_shrinklvl < trycnt + 1) {
                cond_shrinklvl = trycnt + 1;
                setCondLth();
            }
            continue;
        }
        if (cond_shrinklvl >= 2) {
            if (otheroptions < 2) {
                if (nrows === 2) shrinkEnc(otheroptions + 1);
            } else if (otheroptions === 2) {
                shrinkDlvl(1);
            } else {
                break; /* truncation_expected */
            }
            ++otheroptions;
        }
    }
    return cond_shrinklvl;
}

// C ref: wintty.c check_fields() + render_status().  Returns one array of
// { ch, attr, color } cells per status row (index 0 = topmost status row).
function _renderStatus() {
    const nrows = StatusRows();
    /* C ref: botl.c bot()/timebot() publish nothing while !iflags.status_updates
       (a config-only boolean), so the status window stays blank forever. */
    if (game.flags?.status_updates === false)
        return Array.from({ length: nrows }, () => new Array(STATUS_COLS).fill(null));
    const order = nrows === MAX_STATUS_ROWS ? THREELINEORDER : TWOLINEORDER;
    const st = _ttyStatusState();
    const fns = _botlStatusFns;
    if (!st.init && fns && game.u) {
        /* C ref: the first bot() of a new game runs before u_init_inventory():
           no weapon, no armor, u.uac still 0.  Its render may overflow and
           leave shrunk text behind in status_vals[]. */
        const tr = { uac: 0, weapon: 'Bare-hnds', armor: 'Naked' };
        fns.status_hilite_poll(tr);
        const f0 = _botFields(order, tr);
        _ttyFieldUpdates(st, f0.val, f0.lth);
        _makeThingsFit(st, order, nrows, f0.active, f0.val, f0.lth,
                       fns.tty_hl.condbits);
        st.init = true;
    }
    const hl = game._statusHold && 'hl' in game._statusHold ? game._statusHold.hl
        : fns ? fns.status_hilite_poll(null) : null;
    const hlOn = !!(hl && game.iflags?.hilite_delta);
    const { val, active, lth, hpPct, critHp } = _botFields(order);
    /* the drum's Deaf lands inside its own pline, before bot() runs again */
    let condBits = hl ? (game._deafPending ? hl.condbits & ~0x10 : hl.condbits) : 0;
    /* polyman()'s HBlinded=1 probe runs before the bot() that toggle_blindness() sets */
    if (status_held('blind', null) === false) condBits &= ~0x2; /* BL_MASK_BLIND */
    else if (status_held('blind', null) === true) condBits |= 0x2;
    /* timeout.c STONED expiry: its plines run before the bot() that drops Stone */
    if (status_held('stoned', false) === true) condBits |= 0x00100000; /* BL_MASK_STONE */
    /* timeout.c SLIMED expiry: polymon()'s plines run before the bot() that drops Slime */
    if (status_held('slimed', false) === true) condBits |= 0x00040000; /* BL_MASK_SLIME */
    /* timeout.c GLIB expiry: make_glib(0) finds Glib already 0 and leaves botl alone */
    if (status_held('glib', false) === true) condBits |= 0x00080000; /* BL_MASK_SLIPPERY */
    /* steed.c mount/dismount: u.usteed flips before the stealth plines, disp.botl after */
    if (status_held('ride', null) === false) condBits &= ~0x00010000; /* BL_MASK_RIDE */
    else if (status_held('ride', null) === true) condBits |= 0x00010000;
    // wizcmds.c:184 temporarily clears these without publishing new status.
    if (status_held('hallucination', null) === false) condBits &= ~0x00000400;
    else if (status_held('hallucination', null) === true) condBits |= 0x00000400;
    if (status_held('confusion', null) === false) condBits &= ~0x00000008;
    else if (status_held('confusion', null) === true) condBits |= 0x00000008;
    /* potion.c make_sick() cure: its message is printed before disp.botl is set */
    if (game._statusHold && 'sicktype' in game._statusHold) {
        const st = game._statusHold.sicktype | 0;
        condBits = (condBits & ~(0x00000080 | 0x01000000)) /* FOODPOIS | TERMILL */
            | (st & SICK_VOMITABLE ? 0x00000080 : 0) | (st & 2 ? 0x01000000 : 0);
    }
    _ttyFieldUpdates(st, val, lth);
    const cond_shrinklvl = _makeThingsFit(st, order, nrows, active, val, lth, condBits);
    const cond = _condWords(condBits, cond_shrinklvl);
    return _ttyRenderStatus({
        st, order, nrows, active, val, lth, cond, condBits, hl, hlOn, hpPct, critHp,
    });
}

// C ref: wintty.c tty_status[NOW|BEFORE][], cw->data[][] (the status window's
// text, which survives clear_nhwindow() of the map and cl_end()), finalx[][]
// and the last values handed to tty_status_update().  `phys` holds what the
// terminal shows: null = never drawn since the last full redraw.
function _newTtyField() {
    return { x: 0, y: 0, lth: 0, color: NO_COLOR, attr: 0, dirty: false, redraw: false };
}
function _newTtyWin(nrows) {
    return {
        nrows,
        dat: Array.from({ length: MAX_STATUS_ROWS }, () => new Array(STATUS_COLS - 1).fill(' ')),
        phys: Array.from({ length: MAX_STATUS_ROWS }, () => new Array(STATUS_COLS).fill(null)),
        now: Array.from({ length: MAXBLSTATS }, _newTtyField),
        before: Array.from({ length: MAXBLSTATS }, _newTtyField),
        finalx: Array.from({ length: MAX_STATUS_ROWS }, () => [0, 0]),
        vals: new Array(MAXBLSTATS).fill(null),
        bits: null,
    };
}
function _cloneTtyWin(w) {
    return {
        nrows: w.nrows,
        dat: w.dat.map((r) => r.slice()),
        phys: w.phys.map((r) => r.slice()),
        now: w.now.map((f) => ({ ...f })),
        before: w.before.map((f) => ({ ...f })),
        finalx: w.finalx.map((r) => r.slice()),
        vals: w.vals.slice(),
        bits: w.bits,
    };
}

// C ref: wintty.c tty_putstatusfield().
function _ttyPutStatusField(w, text, x, y, attr = 0, color = NO_COLOR) {
    if (x >= STATUS_COLS || y >= w.nrows) return;
    const commit = game._ttyCommit;
    if (commit) commit.cursor = [Math.min(x + text.length, STATUS_COLS) - 1, y];
    for (let i = 0; i < text.length; i++) {
        const n = i + x;
        if (n < STATUS_COLS) {
            w.dat[y][n - 1] = text[i];
            // nomux_putch() drops control bytes and signed high bytes: the
            // cell keeps its old contents while the cursor moves on.
            const code = text.charCodeAt(i);
            if (code >= 32 && (code < 0x80 || code > 0xff))
                w.phys[y][n - 1] = { ch: text[i], attr: attr | 0, color };
        }
    }
}

// C ref: wintty.c tty_status_update() (marking NOW fields dirty), check_fields()
// and render_status(), run against the persistent window state.  The state is
// advanced only when botl_flush() runs bot() (game._ttyCommit); any other call
// is a live preview of what that flush would draw over the last committed one.
function _ttyRenderStatus(c) {
    const { st, order, nrows, active, val, lth, cond, condBits, hl, hlOn, hpPct, critHp } = c;
    const commit = game._ttyCommit;
    const force = commit ? commit.force : !!game.botlx;
    if (!st.win || st.win.nrows !== nrows) st.win = _newTtyWin(nrows);
    const w = _cloneTtyWin(st.win);
    const { now, before, dat, finalx } = w;
    const hpbar = !!game.flags?.hitpointbar;
    /* C ref: tty_status_update(BL_RESET) only forces every field to be
       re-rendered; it never blanks the status rows.  The blanking here models a
       menu/text window having obliterated them, which done()'s botlx does not. */
    const keepPhys = commit ? commit.keepPhys : !!game._botlxKeepScreen;
    if (force && !keepPhys) for (const r of w.phys) r.fill(null);

    /* tty_status_update(): every field whose value, color or attribute
       changed since the last flush is dirty. */
    for (let idx = 0; idx < MAXBLSTATS; idx++) {
        if (!active[idx]) continue;
        const n = now[idx], b = before[idx];
        n.lth = lth[idx];
        n.color = hl && idx !== BL_CONDITION ? (hl.color[idx] ?? NO_COLOR) : NO_COLOR;
        n.attr = hl && idx !== BL_CONDITION ? (hl.attr[idx] | 0) : 0;
        /* C ref: wintty.c tty_status_update() sets a field's color/attr only when
           bot() sends the field.  While losexp() has the rank title held (its
           level-loss plines run before disp.botl), the live poll already sees the
           new title but no HP update, which would reset the hitpointbar's inverse
           attr on BL_TITLE; the screen still shows the last bot()'s highlight. */
        if (idx === BL_TITLE && status_held('rank', null) !== null) {
            n.color = b.color;
            n.attr = b.attr;
        }
        n.dirty = idx === BL_CONDITION
            ? w.bits !== condBits
            : (w.vals[idx] !== val[idx] || n.color !== b.color || n.attr !== b.attr);
    }
    if (hpbar && active[BL_TITLE] && active[BL_HP] && now[BL_HP].dirty) now[BL_TITLE].dirty = true;
    /* botl.c sends BL_FLUSH only when some field changed (or botlx forced a
       BL_RESET); with nothing to send the window keeps what it shows.
       timebot()'s stat_update_time() always sends it (botl.c:1296), and
       render_status() still walks every row. */
    if (!force && !commit?.timeOnly && !now.some((f, idx) => active[idx] && f.dirty))
        return st.win.phys.slice(0, nrows).map((r) => r.slice());

    /* check_fields() */
    for (let row = 0; row < nrows; row++) {
        let col = 1, updateRight = false;
        for (let i = 0; order[row][i] !== BL_FLUSH; ++i) {
            const idx = order[row][i];
            if (!active[idx]) continue;
            const n = now[idx], b = before[idx];
            n.redraw = false;
            n.y = row;
            n.x = col;
            if (n.x + n.lth !== b.x + b.lth) updateRight = true;
            else if (n.lth !== b.lth || n.x !== b.x) n.redraw = true;
            else updateRight = false;
            let matchprev = false;
            if (!updateRight && !force && !n.redraw
                && idx !== BL_CONDITION && n.color === b.color && n.attr === b.attr) {
                matchprev = true;
                if (n.dirty) {
                    const nb = val[idx];
                    let k = 0, cc = col - 1;
                    while (k < nb.length && cc < STATUS_COLS) {
                        if (nb[k] !== (dat[row][cc] ?? '\0')) break;
                        k++;
                        cc++;
                    }
                    if (k < nb.length) matchprev = false;
                }
            }
            if (force || updateRight || (n.dirty && !matchprev)) n.redraw = true;
            col += n.lth;
        }
    }

    /* render_status() */
    for (let row = 0; row < nrows; row++) {
        if (commit) commit.cursor = [0, row];   /* tty_curs(WIN_STATUS, 1, y) */
        const fields = order[row];
        for (let i = 0; fields[i] !== BL_FLUSH; ++i) {
            const idx = fields[i];
            if (!active[idx]) continue;
            const n = now[idx];
            let x = n.x;
            const tlth = n.lth;
            if (n.redraw) {
                if (idx === BL_CONDITION) {
                    if (row === MAX_STATUS_ROWS - 1 && condBits !== 0) {
                        let lastCol = STATUS_COLS, cstart;
                        if (active[BL_VERS] && fields[i + 1] === BL_VERS)
                            lastCol -= now[BL_VERS].lth;
                        if (before[BL_HUNGER].y < row && x < before[BL_HUNGER].x
                            && before[BL_HUNGER].x + tlth < lastCol - 1)
                            cstart = before[BL_HUNGER].x;
                        else if (x + tlth < STATUS_COLS - 1)
                            cstart = lastCol - tlth;
                        else
                            cstart = x;
                        if (x < cstart) {
                            do {
                                if (dat[row][x - 1] !== ' ') _ttyPutStatusField(w, ' ', x, row);
                            } while (++x < cstart);
                            n.x = x;
                            if (commit) commit.cursor = [x - 1, row];
                        }
                    }
                    for (const wd of cond) {
                        _ttyPutStatusField(w, ' ', x++, row);
                        let cattr = 0, ccolor = NO_COLOR;
                        if (hlOn) {
                            const cm = hl.colormasks;
                            if (cm) {
                                const bits = [[CLR_MAX + 2, 0x02], [CLR_MAX + 3, 0x04],
                                              [CLR_MAX + 4, 0x08], [CLR_MAX + 5, 0x10],
                                              [CLR_MAX + 6, 0x20], [CLR_MAX + 7, 0x40]];
                                for (const [k, m] of bits)
                                    if ((wd.mask & cm[k]) !== 0) cattr |= m;
                                for (let k = 0; k < CLR_MAX; ++k)
                                    if ((wd.mask & cm[k]) !== 0) { ccolor = k; break; }
                            }
                        }
                        _ttyPutStatusField(w, wd.text, x, row, _hlAttr(cattr), _hlColor(ccolor));
                        x += wd.text.length;
                    }
                    if (x > STATUS_COLS) x = STATUS_COLS;
                } else if (idx === BL_TITLE && hpbar) {
                    // C ref: render_status() "Title with Hitpoint Bar" -- the title
                    // is forced to exactly 30 columns inside [ ], and the leading
                    // hpbar_percent% of it is drawn in inverse video.
                    let bar = val[BL_TITLE].slice(0, 30).padEnd(30);
                    if (critHp) bar = _repadWithDashes(bar);
                    const barLen = bar.length;
                    let barPos = barLen;
                    if (hpPct < 100) {
                        barPos = Math.trunc((barLen * hpPct) / 100);
                        if (barPos < 1 && hpPct > 0) barPos = 1;
                        if (barPos >= barLen) barPos = barLen - 1;
                    }
                    const part1 = bar.slice(0, barPos), part2 = bar.slice(barPos);
                    const battr = hl ? _hlAttr(n.attr) : ATR_INVERSE;
                    const bcolor = hlOn ? _hlColor(n.color) : NO_COLOR;
                    _ttyPutStatusField(w, '[', x++, row);
                    if (part1) {
                        _ttyPutStatusField(w, part1, x, row, battr, bcolor);
                        x += part1.length;
                    }
                    if (part2) {
                        _ttyPutStatusField(w, part2, x, row, 0);
                        x += part2.length;
                    }
                    _ttyPutStatusField(w, ']', x++, row);
                } else {
                    // C ref: render_status() BL_VERS arm: right justify version
                    // when it is last on its row.  `dat[x - 1]` is the status
                    // window's persistent text, so cells an earlier render drew
                    // (a longer "Shield" under a shorter "Naked", indented
                    // condition words) are blanked too.
                    if (idx === BL_VERS && fields[i + 1] === BL_FLUSH) {
                        /* C: x is out of synch after indented conditions */
                        const vx = before[BL_CONDITION].x + before[BL_CONDITION].lth;
                        if (i > 0 && fields[i - 1] === BL_CONDITION && x !== vx) x = vx;
                        const vstart = STATUS_COLS - n.lth;
                        if (x < vstart) {
                            do {
                                if (dat[row][x - 1] !== ' ') _ttyPutStatusField(w, ' ', x, row);
                            } while (++x < vstart);
                            n.x = x;
                        }
                    }
                    let text = val[idx];
                    if (hlOn) {
                        while (text[0] === ' ') {
                            _ttyPutStatusField(w, ' ', x++, row);
                            text = text.slice(1);
                        }
                        if (text[0] === '/' && idx === BL_EXP) {
                            _ttyPutStatusField(w, '/', x++, row);
                            text = text.slice(1);
                        }
                        _ttyPutStatusField(w, text, x, row, _hlAttr(hl.attr[idx]),
                                           _hlColor(hl.color[idx]));
                    } else {
                        _ttyPutStatusField(w, text, x, row, 0);
                    }
                    x += text.length;
                }
            } else {
                x += tlth;
            }
            finalx[row][0] = x - 1;
            n.dirty = false;
            n.redraw = false;
            w.vals[idx] = val[idx];
            before[idx] = { ...n };
        }
        const fx = finalx[row][0];
        if ((fx < finalx[row][1] || !finalx[row][1]) && fx + 1 < STATUS_COLS) {
            for (let cc = fx; cc < STATUS_COLS; cc++) w.phys[row][cc] = null; /* cl_end() */
            if (commit) commit.cursor = [fx, row];
        }
        finalx[row][1] = fx;
    }
    w.bits = condBits;
    if (commit) {
        st.win = w;
        // wintty.c:5015 render_status() moves the tty cursor to each row's
        // start; only writes (wintty.c:4808, 5259) move it further.
        if (commit.cursor) {
            const [col, row] = commit.cursor;
            const disp = game.nhDisplay;
            disp?.setCursor?.(col, (disp.rows ?? 24) - nrows + row);
        }
    }
    return w.phys.slice(0, nrows).map((r) => r.slice());
}

// Every recorded session (public and held-out alike) is encoded by an ANSI
// run-length pass that rewrites any run of 5 or more spaces as a bare
// "ESC[<n>C" cursor-forward — which skips those cells instead of painting
// them, so whatever SGR state was active over the run is lost.  Runs of 4 or
// fewer stay literal and keep their attributes.  Only the hitpointbar paints
// attributed blanks (the "%-30s" padding inside its inverse span), so mirror
// the encoder here or a 30-column bar behind a short title reports 11 inverse
// cells the recording cannot contain.
const ANSI_RLE_MIN_RUN = 5;
function _dropAttrOnBlankRuns(cells) {
    let run = 0;
    const clear = (end) => {
        if (run < ANSI_RLE_MIN_RUN) return;
        for (let i = end - run; i < end; i++) if (cells[i]) cells[i].attr = 0;
    };
    // The encoder sees the SGR escapes the terminal emits where attribute or
    // color changes, and those break a run of literal spaces, so only blanks
    // sharing one rendition count toward ANSI_RLE_MIN_RUN.
    const style = (cell) => (cell ? `${cell.attr || 0}/${cell.color ?? ''}` : '0/');
    let runStyle = '';
    for (let c = 0; c <= cells.length; c++) {
        const blank = c < cells.length && (!cells[c] || cells[c].ch === ' ');
        if (blank) {
            const st = style(cells[c]);
            if (run > 0 && st !== runStyle) { clear(c); run = 0; }
            runStyle = st;
            run++;
            continue;
        }
        clear(c);
        run = 0;
    }
    return cells;
}

// The plain text of a rendered status row (trailing blanks dropped).
function _statusRowText(cells) {
    let s = '';
    for (let c = 0; c < cells.length; c++) s += cells[c] ? cells[c].ch : ' ';
    return s.replace(/ +$/, '');
}

export function statusLine1Text() {
    const rows = botl_lines();
    return _statusRowText(rows[rows.length - 2] || []);
}
export function statusLine2Text() {
    const rows = botl_lines();
    return _statusRowText(rows[rows.length - 1] || []);
}

// Write status line 1 or 2 (the last two status rows) onto the display at
// screen row `row`, with its highlight colors and attributes, stopping at
// column `cut` when one is given.  Used by the menu/text windows that redraw
// the status rows underneath themselves.
export function putStatusRow(display, which, row, cut = null) {
    const rows = botl_lines();
    const cells = rows[rows.length - 3 + which] || [];
    let n = cells.length;
    while (n > 0 && (!cells[n - 1] || cells[n - 1].ch === ' ')) n--;
    const end = cut == null ? n : Math.min(n, cut);
    for (let c = 0; c < end; c++) {
        const cell = cells[c];
        display.setCell(c, row, cell ? cell.ch : ' ', cell?.color ?? NO_COLOR, (cell?.attr | 0));
    }
}

// C ref: wintty.c docorner(xmin, ymax) -- tearing down a corner window sweeps
// cl_end() from its left edge over every terminal row 0..ymax (ymax = the
// window's last row + 1), so a window whose content reaches within one row of
// the status window wrecks the status tail.  game._statusCuts records, per
// terminal row, the first column that sweep blanked; the record stands until
// bot() repaints (_buildScreenOutput clears it).  With statuslines:3 the status
// window starts at row 21, which docorner's row_refresh then refills with the
// map's last row.  `lastRow` is the dismissed window's last content row.
// docorner() also runs `disp.botlx = TRUE; bot();` when ymax >= the status
// window's offy, one row sooner than the sweep itself reaches a status row
// (the loop is y < ymax): game._statusSweepBotlx records that for the dismissal.
export function status_sweep(xcut, lastRow) {
    game._sweepLastRow = lastRow;
    // The same docorner() blanks the map under the window: a symbol the
    // capture never sees is gone once the window is torn down.
    note_corner_window(xcut, lastRow + 1);
    const rows = game.nhDisplay?.rows ?? 24;
    const cuts = (game._statusCuts ??= {});
    for (let r = rows - StatusRows(); r < rows && r <= lastRow + 1; r++)
        cuts[r] = Math.min(cuts[r] ?? xcut, xcut);
    if (lastRow + 2 >= rows - StatusRows()) game._statusSweepBotlx = true;
}

// True when the window just drawn will, once torn down by docorner(), run
// `disp.botlx = TRUE; bot();`.
export function status_sweep_reached() {
    return !!game._statusSweepBotlx;
}

// The recorded sweep (a copy), or null when no status row was reached.
export function status_cuts_snapshot() {
    const cuts = game._statusCuts;
    return cuts && Object.keys(cuts).length ? { ...cuts } : null;
}

// Re-establish a sweep captured by status_cuts_snapshot() after a repaint
// dropped it, minimised against any newer one.
export function status_cuts_restore(snap) {
    if (!snap) return;
    const cuts = (game._statusCuts ??= {});
    for (const [r, c] of Object.entries(snap)) cuts[r] = Math.min(cuts[r] ?? c, c);
}

// docorner() also runs `disp.botlx = TRUE; bot();` when its sweep reached the
// status window.  bot() is a no-op while select_menu() holds gb.bot_disabled,
// leaving disp.botlx pending: the next bot() rewrites every status field.
export function status_sweep_botlx() {
    game.botlx = true;
    game._statusSnap = null;
    if (game.disp) game.disp.botlx = true;
    game._statusSweepBotlx = false;
}

// Paint a recorded (or given) sweep onto the grid: blank each swept status row
// from its cut column, and refill the map cells docorner's row_refresh redraws
// on a row the status window shares with the map.  `skip` = {col, lastRow}: a
// window drawn afterwards owns that rectangle.
export function apply_status_cuts(display, skip = null, cuts = game._statusCuts) {
    if (!cuts || !display?.setCell) return;
    for (const [rs, cut] of Object.entries(cuts)) {
        const r = +rs;
        const free = (c) => !(skip && r <= skip.lastRow && c >= skip.col);
        for (let c = cut; c < display.cols; c++)
            if (free(c)) display.setCell(c, r, ' ', NO_COLOR, 0);
        if (_mapRowAtScreen(r) >= 0) render_map_row_to_grid(r, cut, free);
    }
}

// C ref: wintty.c tty_clear_nhwindow(WIN_STATUS) — blank the status window's
// own rows: the last StatusRows() terminal rows.  A row the map also draws on
// (an unclipped 3-line window's first row) keeps the map cells docrt() drew.
export function blank_status_rows(display) {
    for (let r = display.rows - StatusRows(); r < display.rows; r++) {
        for (let c = 0; c < display.cols; c++) display.setCell(c, r, ' ', NO_COLOR, 0);
        if (_mapRowAtScreen(r) >= 0) render_map_row_to_grid(r);
    }
}

// ── Serialize terminal grid for screen comparison ──
export function serialize_terminal_grid(display) {
    let output = '';
    let lastRow = 0;
    for (let r = 0; r < display.rows; r++) {
        for (let c = 0; c < display.cols; c++) {
            if (display.grid[r][c].ch !== ' ') { lastRow = r; break; }
        }
    }
    for (let r = 0; r <= lastRow; r++) {
        let lastCol = -1;
        for (let c = display.cols - 1; c >= 0; c--) {
            if (display.grid[r][c].ch !== ' ') { lastCol = c; break; }
        }
        if (lastCol < 0) { if (r < lastRow) output += '\n'; continue; }
        let firstCol = 0;
        for (let c = 0; c <= lastCol; c++) {
            if (display.grid[r][c].ch !== ' ') { firstCol = c; break; }
        }
        if (firstCol > 4) output += `\x1b[${firstCol}C`;
        else if (firstCol > 0) output += ' '.repeat(firstCol);
        for (let c = firstCol; c <= lastCol; c++) output += display.grid[r][c].ch;
        if (r < lastRow) output += '\n';
    }
    return output;
}

// Resolve a DEC-graphics map char to the glyph the screen shows: a code tty
// printed while shifted out (SO) is drawn from the VT100 special graphics set.
export function decgfxMapChar(ch, decgfx) {
    return decgfx ? (DEC_TO_UNICODE[ch] || ch) : ch;
}

// ── Map clipping (wintty.c setclipped/tty_cliparound) ──
// The map is 21 rows but the terminal only has LI-1-statuslines rows left for
// it, so a runtime 'statuslines:3' (newclipping) turns CLIPPING on and the
// visible band scrolls with the hero.  With CO == COLNO the horizontal arms
// can never move clipx off 0.
let clipx = 0, clipy = 0, clipxmax = COLNO, clipymax = ROWNO;
let clipping = false;

// Whether the tty is clipping is window state, decided by exactly two C
// events and otherwise persistent (game._ttyClipping):
//   termcap.c tty_startup(): `if (CO < COLNO || LI < ROWNO + 3) setclipped()`
//     with a LITERAL 3.  An rc-file 'statuslines:3' is parsed before
//     iflags.window_inited, so the status-line count never reaches it: a
//     24-row tty stays unclipped and the map's last row is drawn over the
//     first status row.
//   wintty.c newclipping(): the same test against the live
//     iflags.wc2_statuslines, run by tty_preference_update("statuslines").
function _startupClipping() {
    const d = game?.nhDisplay;
    return ((d?.cols ?? 80) < COLNO) || ((d?.rows ?? 24) < ROWNO + 3);
}

// C ref: wintty.c newclipping().
export function newclipping(x, y) {
    const d = game?.nhDisplay;
    if ((d?.cols ?? 80) < COLNO || (d?.rows ?? 24) < 1 + ROWNO + StatusRows()) {
        game._ttyClipping = true;
        setclipped();
        if (x) cliparound(x, y);
    } else {
        game._ttyClipping = false;
        clipping = false;
        clipx = clipy = 0;
    }
}

// C ref: wintty.c new_status_window() — destroy and recreate the status
// window.  Everything a previous window had drawn or tracked is gone and
// tty_clear_nhwindow(WIN_STATUS) leaves disp.botlx set, so the next bot()
// rewrites every field.
function new_status_window() {
    game._statusPrevCells = null;
    game._statusPrevArr = null;
    game._statusFresh = null;
    game._statusFinalx = null;
    game._statusSnap = null;
    game._statusSnapLevel = null;
    game.botlx = game._statusUpdateAll = game._engineUpdateAll = true;
    if (game._ttyStatus) game._ttyStatus.win = null;
}

// C ref: wintty.c tty_preference_update() — the tty answer to options.c
// preference_update("statuslines") once the window system is up (always true
// for the in-game 'O' menu; an rc-file value is applied before it is).
export function tty_preference_update(pref) {
    if (pref !== 'statuslines') return;
    new_status_window();
    newclipping(game.u?.ux, game.u?.uy);
}

// C ref: wintty.c setclipped().
function setclipped() {
    clipping = true;
    clipx = clipy = 0;
    clipxmax = game?.nhDisplay?.cols ?? 80;
    clipymax = (game?.nhDisplay?.rows ?? 24) - 1 - StatusRows();
}

// C ref: wintty.c tty_cliparound() — recentre the visible band on (x,y).
export function cliparound(x, y) {
    if (!clipping) return;
    const CO = game?.nhDisplay?.cols ?? 80, LI = game?.nhDisplay?.rows ?? 24;
    if (x < clipx + 5) {
        clipx = Math.max(0, x - 20);
        clipxmax = clipx + CO;
    } else if (x > clipxmax - 5) {
        clipxmax = Math.min(COLNO, clipxmax + 20);
        clipx = clipxmax - CO;
    }
    if (y < clipy + 2) {
        clipy = Math.max(0, y - Math.trunc((clipymax - clipy) / 2));
        clipymax = clipy + (LI - 1 - StatusRows());
    } else if (y > clipymax - 2) {
        clipymax = Math.min(ROWNO, clipymax + Math.trunc((clipymax - clipy) / 2));
        clipy = clipymax - (LI - 1 - StatusRows());
    }
}

// C ref: allmain.c moveloop() cliparound(u.ux, u.uy) — keep the clip window on
// the hero.  tty_cliparound() is idempotent for a fixed position, so running it
// once per frame is the same as running it on every hero move.
function _syncClipping() {
    if (game._ttyClipping === undefined) {
        game._ttyClipping = _startupClipping();
        if (game._ttyClipping) setclipped();
        else { clipping = false; clipx = clipy = 0; clipxmax = COLNO; clipymax = ROWNO; }
    }
    if (!game._ttyClipping) return;
    if (game.u?.ux) cliparound(game.u.ux, game.u.uy);
}

// C ref: getpos.c:851 and :1146 cliparound(cx, cy) — the getpos cursor scrolls
// a clipped map just as the hero does.
export function getpos_cliparound(x, y) {
    _syncClipping();
    cliparound(x, y);
}

// C ref: wintty.c tty_curs(WIN_MAP, x, y) — a map cell's terminal position,
// shifted by the clip window.
export function curs_map(x, y) {
    game.nhDisplay?.setCursor?.(x - 1 - clipx, y + 1 - clipy);
}

// C ref: do.c goto_level():1720 `flush_screen(-1)  /* ensure all map flushes
// are postponed */` .. do.c:1841 `flush_screen(-1)`: while the new level is
// being set up, no map/status flush reaches the tty, so a --More-- raised by an
// arrival message (the Plane of Fire's fumaroles "You hear a whoosh!") still
// shows the level being LEFT, status line included.  Our renderer rebuilds
// every frame from live state, so goto_level() freezes the departing screen
// capture_screen_for_level_change() records the last published map cells,
// freeze_screen_for_level_change() holds them while C postpones flushes, and
// docrt()'s thaw lifts the hold.
// Signature of what a map cell displays, for renderStatusLines' record of which
// cells the status text owns.  A frozen departing-level cell carries the
// signature its live cell had when it was captured.
function _mapSigOf(l) {
    // C ref: display.c show_glyph() only sets gnew when the glyph differs.  The
    // remembered-glyph flags ('g': levl.glyph no longer GLYPH_UNEXPLORED, 'd':
    // S_darkroom memory) describe the BACKGROUND glyph, so they only matter
    // while the cell shows it: a monster symbol already in gbuf is the same
    // glyph whether or not the square got remembered (an infravision-seen
    // monster that vision_recalc() then newsym()s must not be reprinted over
    // the status text).
    if (!l?.disp_ch) return '';
    const bg = !l.disp_monster;
    return `${l.disp_ch}|${l.disp_color}|${l.disp_attr | 0}|${bg && l.remembered_glyph?.darkroom ? 'd' : ''}|${bg && l.remembered_glyph ? 'g' : ''}`;
}

// A space can still carry tty color, highlighting, or a graphics-set switch.
// The recorder serializes those bytes even when the glyph itself is invisible.
function _mapCellIsBlank(loc) {
    return !loc?.disp_ch || (loc.disp_ch === ' ' && !loc.disp_attr
        && (loc.disp_color == null || loc.disp_color === NO_COLOR || loc.disp_color === CLR_GRAY)
        && !loc.disp_dark && !loc.disp_decgfx);
}

// One captured map cell of a frozen frame, or undefined for a blank unremembered
// square.
function _frame_cell(loc) {
    if (_mapCellIsBlank(loc)) {
        // a blank but remembered square still owns its screen cell
        // (renderStatusLines' mapWins test), though it draws nothing
        if (loc?.remembered_glyph) return { remembered_glyph: loc.remembered_glyph, sig: _mapSigOf(loc) };
        return undefined;
    }
    return { disp_ch: loc.disp_ch, disp_decgfx: loc.disp_decgfx,
        disp_color: loc.disp_color, disp_attr: loc.disp_attr, disp_dark: loc.disp_dark,
        sig: _mapSigOf(loc) };
}

export function capture_screen_for_level_change() {
    const cells = new Array(COLNO * ROWNO);
    for (let y = 0; y < ROWNO; y++)
        for (let x = 1; x < COLNO; x++) {
            const loc = game.level?.at(x, y);
            // C ref: dog.c:755 -> worm.c:321,146-160. Removing a follower's
            // worm segments changes gbuf, not the physical screen. The stairs
            // message precedes docrt()'s clear and still shows the last flush.
            const t = loc?._term;
            const c = _frame_cell(loc?._termDirty ? t && {
                disp_ch: t.ch, disp_color: t.color, disp_decgfx: t.decgfx,
                disp_attr: t.attr, disp_dark: t.dark, disp_monster: t.monster,
                remembered_glyph: loc.remembered_glyph,
            } : loc);
            if (c) cells[y * COLNO + x] = c;
        }
    game._staleCapture = { cells, status: botl_lines() };
}

// C ref: do.c goto_level() keepdogs() / vision_recalc(2): both newsym() the
// DEPARTING level, rewriting the glyph buffer (a monster no longer in sight
// falls back to the remembered square) before flush_screen(-1) holds the tty.
// Record every cell whose glyph now differs from the captured physical frame
// so a corner window's docorner() replay shows it (commit_stale_glyph_buffer).
export function note_departing_glyph_writes() {
    const stale = game._staleCapture;
    if (!stale) return;
    const departed = new Map();
    for (let y = 0; y < ROWNO; y++)
        for (let x = 1; x < COLNO; x++) {
            const idx = y * COLNO + x;
            const now = _frame_cell(game.level?.at(x, y));
            if (JSON.stringify(now) !== JSON.stringify(stale.cells[idx])) departed.set(idx, now);
        }
    stale.departed = departed;
}

// C ref: wintty.c docorner(xmin, ymax) -> display.c row_refresh(): the physical
// screen under a dismissed corner window is repainted from the glyph buffer,
// not from the departing frame goto_level()'s flush_screen(-1) keeps showing.
// Cells the new level's newsym() wrote since the freeze (show_glyph_cell()
// records them in _staleFrame.written) live only in the glyph buffer until
// then, so a swept cell takes the new level's glyph; a swept cell the buffer
// holds blank is blank.  Covers screen columns >= minCol on rows 0..lastRow.
export function commit_stale_glyph_buffer(minCol, lastRow) {
    const stale = game._staleFrame;
    if (!stale?.written?.size && !stale?.departed?.size) return;
    _syncClipping();
    for (const idx of [...(stale.departed?.keys() ?? [])]) {
        const x = idx % COLNO, y = Math.trunc(idx / COLNO);
        const sr = _mapRowOnScreen(y);
        if (sr < 0 || sr > lastRow) continue;
        if (clipping && (x <= clipx || x >= clipxmax)) continue;
        if (x - 1 - clipx < minCol) continue;
        stale.cells[idx] = stale.departed.get(idx);
        stale.departed.delete(idx);
    }
    for (const idx of [...(stale.written ?? [])]) {
        const x = idx % COLNO, y = Math.trunc(idx / COLNO);
        const sr = _mapRowOnScreen(y);
        if (sr < 0 || sr > lastRow) continue;
        if (clipping && (x <= clipx || x >= clipxmax)) continue;
        if (x - 1 - clipx < minCol) continue;
        stale.cells[idx] = _frame_cell(game.level?.at(x, y));
        stale.written.delete(idx);
    }
}
export function freeze_screen_for_level_change() {
    game._staleFrame = game._staleCapture;
    delete game._staleCapture;
}
export function thaw_screen_for_level_change() {
    delete game._staleFrame;
    delete game._staleCapture;
}
// The displayed cell at (x, y): the frozen departing-level frame while one is
// held, else the live level's cell.
function _displayed_loc(x, y) {
    const stale = game._staleFrame;
    return stale ? stale.cells[y * COLNO + x] : game.level?.at(x, y);
}

// C ref: wintty.c tty_print_glyph() — glyphs outside the clip window are
// dropped; tty_curs() then maps map row y to terminal row y + offy - clipy.
function _mapRowOnScreen(y) {
    if (clipping && (y < clipy || y >= clipymax)) return -1;
    return y + 1 - clipy;
}

// Inverse of _mapRowOnScreen: the map row the tty draws on terminal row `sr`,
// or -1.  A status row can only share cells with a map row that is really on
// screen, so a clipped-away last map row (statuslines:3 on 24 lines) owns none.
function _mapRowAtScreen(sr) {
    const y = sr - 1 + clipy;
    if (y < 0 || y >= ROWNO || (clipping && y >= clipymax)) return -1;
    return y;
}

// C ref: wintty.c docorner(1, cury+1, 0) — after a multi-row top line is
// cleared, each screen row it spilled onto is blanked and its map cells are
// redrawn from the remembered map (row_refresh).  Redraw screen row `sy` only.
// Return the tty column after the last glyph written, or null for an empty row.
export function render_map_row_to_grid(sy, minCol = 0, free = null) {
    const display = game?.nhDisplay;
    if (!display?.setCell || !display.grid) return null;
    _syncClipping();
    let cursorCol = null;
    for (let y = 0; y < ROWNO; y++) {
        if (_mapRowOnScreen(y) !== sy) continue;
        for (let x = 1; x < COLNO; x++) {
            if (clipping && (x <= clipx || x >= clipxmax)) continue;
            if (x - 1 - clipx < minCol || (free && !free(x - 1 - clipx))) continue;
            const loc = _displayed_loc(x, y);
            // A symbol the capture never sees: the cl_end() before this
            // row_refresh() blanked the cell and the reprint writes nothing,
            // though the tty cursor still advances past it.
            if (loc?.disp_utf8) {
                loc.disp_utf8term = null;
                cursorCol = x - clipx;
                continue;
            }
            if (_mapCellIsBlank(loc)) continue;
            const ch = decgfxMapChar(loc.disp_ch, loc.disp_decgfx);
            if (ch === NUL_CELL) continue;
            // row_refresh() really reprints these cells, so the tty's current
            // color option applies even before the cached glyphmap is reset.
            if (game.iflags?.use_color === false) loc.disp_color = NO_COLOR;
            display.setCell(x - 1 - clipx, sy, ch, disp_cell_color(loc), framed_attr(x, y, loc.disp_attr ?? 0));
            cursorCol = x - clipx;
        }
    }
    return cursorCol;
}

// A UTF8 marker cell puts on the grid only what the capture kept there.
function put_utf8term(display, col, row, loc) {
    const t = loc.disp_utf8term;
    if (t) display.setCell(col, row, decgfxMapChar(t.ch, t.decgfx),
        t.dark ? CLR_BLACK : (t.color ?? NO_COLOR), t.attr ?? 0);
}

// C ref: wintty.c docorner(xmin, ymax) — a corner window torn down without
// row_refresh() through render_map_row_to_grid(): its cl_end() blanked screen
// columns >= minCol on rows 0..lastRow, and a symbol the capture never sees
// leaves them blank when the map is reprinted.
export function forget_nul_cells(minCol, lastRow) {
    _syncClipping();
    for (let y = 0; y < ROWNO; y++) {
        const sy = _mapRowOnScreen(y);
        if (sy < 0 || sy > lastRow) continue;
        for (let x = 1; x < COLNO; x++) {
            if (x - 1 - clipx < minCol) continue;
            const loc = game.level?.at(x, y);
            if (loc?.disp_utf8) loc.disp_utf8term = null;
        }
    }
}

// A corner window's docorner() region (columns >= minCol, rows 0..lastRow),
// forgotten once the window is gone: at the next plain-gameplay build, an
// explicit teardown, or when a different window records its own region (the
// earlier one was torn down by then).
export function note_corner_window(minCol, lastRow) {
    const p = game._utf8Forget;
    if (p && (p.minCol !== minCol || p.lastRow !== lastRow)) forget_nul_cells(p.minCol, p.lastRow);
    game._utf8Forget = { minCol, lastRow };
}
export function apply_utf8_forget() {
    const p = game._utf8Forget;
    if (!p) return;
    game._utf8Forget = null;
    forget_nul_cells(p.minCol, p.lastRow);
}

// Draw the map and the status rows onto the grid without touching row 0 (the
// message line) or clearing the grid first.  Used by the menu/window overlay
// renderers so a partial-width NHW_MENU shows the underlying map in the
// columns/rows it does not cover — matching C's tty behaviour
// (tty_display_nhwindow overwrites only the window's own cells).
// changedOnly models flush_screen() while a menu is up: publish gnew cells
// without clearing the overlay or repainting status.
// C ref: display.c flush_screen() walks the glyph buffer row by row and tty
// print_glyph()s every gnew cell, so the tty cursor is left one column past the
// LAST (highest row, then highest column) pending cell.  Returns that terminal
// [col,row], or null when no map cell is pending.  Call it BEFORE the flush.
export function pending_glyph_cursor() {
    _syncClipping();
    let last = null;
    for (let y = 0; y < ROWNO; y++) {
        const sy = _mapRowOnScreen(y);
        if (sy < 0) continue;
        for (let x = 1; x < COLNO; x++) {
            if (clipping && (x <= clipx || x >= clipxmax)) continue;
            const loc = _displayed_loc(x, y);
            if (!loc?._gchg) continue;
            if (decgfxMapChar(loc.disp_ch, loc.disp_decgfx) === NUL_CELL) continue;
            last = [x - clipx, sy];
        }
    }
    return last;
}

export function render_map_to_grid(changedOnly = false) {
    const display = game?.nhDisplay;
    if (!display?.setCell || !display.grid) return;
    _syncClipping();
    // _screenBlank: ball.c drag_down()'s cls() cleared the physical screen and
    // no docrt() has repainted it (e.g. the hero died inside drag_down()), so a
    // corner window drawn now sits over a blank map.  (The glyph buffer is blank
    // too, apart from the hero placebc() newsym()s; _screenBlankCorner draws that
    // once the window is dismissed.)
    for (let y = 0; (changedOnly || game._screenBlank !== true) && y < ROWNO; y++) {
        const sy = _mapRowOnScreen(y);
        if (sy < 0) continue;
        for (let x = 1; x < COLNO; x++) {
            if (clipping && (x <= clipx || x >= clipxmax)) continue;
            const loc = _displayed_loc(x, y);
            if (changedOnly ? !loc?._gchg : _mapCellIsBlank(loc)) continue;
            if (loc.disp_utf8) {
                if (!changedOnly) put_utf8term(display, x - 1 - clipx, sy, loc);
                else { loc._gchg = false; loc._termDirty = false; }
                continue;
            }
            const ch = decgfxMapChar(loc.disp_ch, loc.disp_decgfx);
            if (ch === NUL_CELL) continue;
            display.setCell(x - 1 - clipx, sy, ch, disp_cell_color(loc), framed_attr(x, y, loc.disp_attr ?? 0));
            if (changedOnly) {
                loc._gchg = false;
                loc._termDirty = false;
            }
        }
    }
    if (changedOnly) return;
    if (game._screenBlank === true) {
        if (game._screenBlankStatus) renderStatusLines(display, game._screenBlankStatus);
    } else renderStatusLines(display);
}

// C ref: display.c get_bkglyph_and_framecolor() + wintty.c tty_print_glyph():
// while getpos_sethilite() is active (bgcolors On), every valid target spot
// carries a frame (background) colour, which takes precedence over the
// pet/pile/detect/engraving inverse attribute in tty_print_glyph's else-if chain.
function framed_attr(x, y, attr) {
    const valid = game._getposFrameValid;
    return (game.iflags?.use_color !== false && attr && valid
        && isok(x, y) && valid(x, y)) ? 0 : attr;
}

// The screen rows the pending top line occupies, as _buildScreenOutput() draws
// it: tty_yn_function() prompts go out through custompline(SUPPRESS_HISTORY)
// -> tty_putstr -> show_topl(), which skips update_topl()'s word-wrap, so
// topl_putsym() hard-wraps them at column CO-1.  The prompt is `query [yn] (n) `
// WITH its trailing space (_pending_message is trimmed): an 80-char prompt
// wraps its last char onto row 1, which tty then clears, so row 1 is a message
// row (blank) there.  Other messages wrap like update_topl() (topl.c:284-297).
export function topl_screen_lines(msg = game._pending_message || '') {
    const promptText = (game._toplPromptFull && game._toplPromptFull.trimEnd() === msg)
        ? game._toplPromptFull : msg;
    return (game._toplPromptMsg === msg && msg) ? hard_wrap_topl(promptText) : topl_rows(msg);
}

// ── Build screen output ──
function _buildScreenOutput(refreshReflections = true) {
    const display = game?.nhDisplay;
    if (!display) return;
    if (refreshReflections) for (const key in game.extensions?.reflections) {
        const [x,y] = key.split(',').map(Number);
        extensionReflection(x,y);
    }

    // A normal (non-modal) screen build is a genuine full bot(): any status
    // truncation a prior chained corner window (draw_corner_window) needs to
    // carry forward no longer applies once we're back to plain gameplay.
    game._statusCuts = null;
    apply_utf8_forget();
    game._statusSweepBotlx = false;
    game._menuTruncCarry = null;

    _syncClipping();
    // Also write to grid for serialize_terminal_grid
    if (display.grid) {
        display.clearScreen();
        // the terminal has now seen every glyph drawn so far (see show_glyph_cell)
        if (game.level) for (let y = 0; y < ROWNO; y++) for (let x = 1; x < COLNO; x++) {
            const l = game.level.at(x, y);
            if (l) l._termDirty = false;
        }
        // Message line(s): a topline wider than the screen wraps onto row 1+
        // exactly as the tty's update_topl() does (C ref topl.c:284-297).
        const msg = game._pending_message || '';
        const mlines = topl_screen_lines(msg);
        // WIN_MESSAGE's cury: the rows this top line now covers on the terminal,
        // which stay there after the line is answered until something erases them.
        game._toplRowsShown = mlines.length;
        for (let li = 0; li < mlines.length; li++) {
            const ln = mlines[li];
            display.putstr(0, li, ln, NO_COLOR, 0);
            // C ref: topl.c redotoplin(): cells under a dropped high byte keep
            // what the terminal showed when this line was written (note_topl_cells).
            if (li === 0 && game._toplCells?.text === msg)
                for (const [c, v] of game._toplCells.cells)
                    if (c < ln.length) display.setCell(c, 0, v.ch, v.color, v.attr);
        }
        // C ref: topl.c redotoplin() `home(); putsyms(str); cl_end();` touches only
        // row 0, so while a wrapped yn prompt is being recalled with ^P the prompt's
        // later rows stay on the terminal (game._toplResidue holds rows 1..n).
        if (game._toplResidue) {
            for (let r = 0; r < game._toplResidue.length; r++) {
                if (r + 1 < mlines.length) continue;
                const ln = game._toplResidue[r];
                for (let c = 0; c < Math.min(ln.length, display.cols); c++)
                    display.setCell(c, r + 1, ln[c], NO_COLOR, 0);
            }
        }
        // Map — write characters to grid (DEC → Unicode for browser display).
        // A multi-line topline obscures the map rows it overlaps (grid rows
        // 0..mlines.length-1); skip those map rows so the message stays visible,
        // matching the tty topline window overlay.
        // _screenBlank: ball.c drag_down()'s cls() has cleared the PHYSICAL
        // screen and goto_level's docrt() has not flushed yet, so the frames in
        // between show only the topline (no map, no status).
        const msgRows = Math.max(mlines.length, game._toplResidue ? game._toplResidue.length + 1 : 0);
        // A corner menu dismissed over that blank screen (docorner()) has
        // row_refresh()ed the glyph buffer back over its rows from its left edge.
        const blankCorner = game._screenBlank === true ? game._screenBlankCorner : null;
        for (let y = 0; (game._screenBlank !== true || blankCorner) && y < ROWNO; y++) {
            const sy = _mapRowOnScreen(y);
            if (sy < 0 || sy < msgRows) continue;
            if (blankCorner && sy > blankCorner.lastRow + 1) continue;
            for (let x = 1; x < COLNO; x++) {
                if (clipping && (x <= clipx || x >= clipxmax)) continue;
                if (blankCorner && x - 1 - clipx < blankCorner.cutCol) continue;
                // docrt()'s cls() emptied the glyph buffer and redrew it from the
                // new level, so the replay reads the live level, not the held frame.
                const loc = blankCorner ? game.level?.at(x, y) : _displayed_loc(x, y);
                if (_mapCellIsBlank(loc)) continue;
                if (loc.disp_utf8) { put_utf8term(display, x - 1 - clipx, sy, loc); continue; }
                const ch = decgfxMapChar(loc.disp_ch, loc.disp_decgfx);
                if (ch === NUL_CELL) continue;
                display.setCell(x - 1 - clipx, sy, ch, disp_cell_color(loc), framed_attr(x, y, loc.disp_attr ?? 0));
            }
        }
        // Status rows
        if (game._screenBlank !== true) {
                    renderStatusLines(display, null, true);
            if (game.level) for (let y = 0; y < ROWNO; y++) for (let x = 1; x < COLNO; x++) {
                const l = game.level.at(x, y);
                if (l) l._gchg = false;
            }
        } else if (game._screenBlankStatus) {
            renderStatusLines(display, game._screenBlankStatus);
            if (blankCorner) apply_status_cuts(display, null, blankCorner.cuts);
        }
        // Cursor at hero
        if (game.u?.ux > 0)
            display.setCursor(game.u.ux - 1 - clipx, game.u.uy + 1 - clipy);
    }
}

// Write the two status lines (rows 22-23) to the terminal grid. Used by
// the legend/welcome startup rendering, which overlays a window region
// but must keep the status visible underneath.
// C ref: botl.c:253 bot() — rows 22/23 are only rewritten when bot() runs.  We
// rebuild them live every frame instead, equivalent while the game is running
// (moveloop_core calls bot() each turn) but NOT after done(): end.c:1071 forces
// u.uhp to 0 and sets disp.botl WITHOUT calling bot() again, so the rows keep
// whatever the last real bot() drew.  freeze_botl() captures that.
function botl_lines() {
    if (game._staleFrame) return game._staleFrame.status;
    if (game._botlFrozen) return game._botlFrozen;
    if (game.u?.uhp === -1 && game._botlLast)
        return game._botlLast;
    game._botlLast = _renderStatus();
    return game._botlLast;
}

// C ref: end.c:1048 `disp.botlx = TRUE; bot();` — the last bot() of the game.
// When u.uhp is exactly -1 (botl.c:259's dosave() sentinel, which a hit landing
// HP on -1 collides with) that bot() draws NOTHING, so the frozen text is the
// previous status until a later bot() publishes the forced zero HP.
export function freeze_botl() {
    bot_snapshot(true);
    game._botlFrozen = game._botlLast || null;
    /* the game is over: a departing-level frame goto_level() was still holding
       (death inside drag_down()) no longer outranks the final bot() */
    if (game._staleFrame && game._botlLast) game._staleFrame.status = game._botlLast;
}

// C ref: botl.c:252. Publish status pixels now unless HP is the save sentinel.
export function bot_snapshot(direct = false) {
    if (game.u?.uhp !== -1) {
        if (game._statusClsBlank) game._statusDocrt = false; // status repaints AFTER the map
        delete game._statusClsBlank;
        // A direct bot() (not via the postponed flush_screen()) publishes the LIVE
        // status even while goto_level() holds the departing frame.
        const rows = direct && game._staleFrame ? (game._botlLast = _renderStatus()) : botl_lines();
            renderStatusLines(game.nhDisplay, rows);
        if (game._screenBlank) game._screenBlankStatus = rows;
    }
}

// C ref: wintty.c check_fields() -- the status line's fields: the title, then
// each "St:", "Dx:", ... attribute.  Returns the column ranges that must be
// rewritten when a row changes from prevCells to cells (null: all of them).
function status_field_spans(cells) {
    const text = cells.map((c) => (c ? c.ch : ' ')).join('');
    const spans = [];
    // each field's text starts with the format's leading space (" St:%s"), which
    // is part of the field that tty_putstatusfield() rewrites.
    const re = / ?(St|Dx|Co|In|Wi|Ch):\S+/g;
    let m, first = -1;
    while ((m = re.exec(text))) {
        if (first < 0) first = m.index;
        spans.push({ key: m[1], s: m.index, e: m.index + m[0].length });
    }
    // C ref: botl.c bot_via_windowport() pads the title to 30 columns, so the
    // title field (and tty_putstatusfield()'s rewrite) runs up to the first attribute's blank.
    if (first >= 0)
        spans.unshift({ key: 'title', s: 0, e: first });
    return spans;
}
function status_dirty_ranges(prevCells, cells) {
    const ps = status_field_spans(prevCells), ns = status_field_spans(cells);
    if (!ps.length || !ns.length) return null;
    const same = (c) => {
        const a = prevCells[c], b = cells[c];
        return (a ? a.ch : ' ') === (b ? b.ch : ' ')
            && (a?.color ?? NO_COLOR) === (b?.color ?? NO_COLOR) && ((a?.attr | 0) === (b?.attr | 0));
    };
    const ranges = [];
    const inSpan = new Set();
    for (const n of ns) {
        const p = ps.find((x) => x.key === n.key);
        let dirty = !p || p.s !== n.s || p.e !== n.e;
        for (let c = n.s; c < n.e; c++) { inSpan.add(c); if (!same(c)) dirty = true; }
        if (dirty) ranges.push([n.s, n.e]);
    }
    for (let c = 0; c < Math.max(cells.length, prevCells.length); c++)
        if (!inSpan.has(c) && !same(c)) ranges.push([c, c + 1]);
    return ranges;
}

// C ref: wintty.c new_status_window() — the status window's offy is
// rows - statuslines, so 3 status rows start one row higher and steal the
// map's last row (which CLIPPING then hides).
export function renderStatusLines(display, rows = null, rebuild = false) {
    if (!display?.setCell) return;
    // docrt()'s cls() blanked the status window; nothing repaints it until bot().
    if (game._statusClsBlank) return;
    rows ??= botl_lines();
    const top = (display.rows ?? 24) - rows.length;
    // C ref: wintty.c tty_status_update() — only CHANGED status fields are
    // rewritten.  With an unclipped 3-line status window the map's last row
    // (y == ROWNO-1) shares screen row 21 with status line 1, so a map glyph
    // drawn there survives until that status line is repainted.  The frame is
    // rebuilt from scratch here, so a status row identical to the one last
    // painted leaves already-drawn map cells on it alone.
    const prev = game._statusPrevCells;
    const cur = {};
    for (let r = 0; r < rows.length; r++) {
        const cells = rows[r] || [];
        const sigs = [];
        for (let c = 0; c < Math.min(cells.length, display.cols); c++) {
            const cell = cells[c];
            if (cell) sigs.push(`${c}:${cell.ch}|${cell.color ?? NO_COLOR}|${cell.attr | 0}`);
        }
        const rowSig = sigs.join(',');
        cur[top + r] = rowSig;
        // A row repainted by this flush's bot() is rebuilt once more by
        // _buildScreenOutput(); that rebuild must still write every dirty field
        // (C's render_status() drew them AFTER the stale map glyphs there).
        // C ref: wintty.c check_fields(): only DIRTY fields are rewritten, and a
        // field whose position moved dirties everything to its right; BL_RESET
        // (disp.botlx, i.e. prev === null) rewrites them all.
        const my = _mapRowAtScreen(top + r);
        const sharedRow = my >= 0;
        const freshV = game._statusFresh?.[top + r];
        const fresh = !!freshV;
        const unchanged = !fresh && prev && prev[top + r] === rowSig && sharedRow;
        let ranges = Array.isArray(freshV) ? freshV : null; // null: every cell
        if (!fresh && sharedRow && prev && prev[top + r] !== rowSig && game._statusPrevArr?.[top + r])
            ranges = status_dirty_ranges(game._statusPrevArr[top + r], cells);
        if (!rebuild && !game._statusDocrt && (!prev || prev[top + r] !== rowSig) && sharedRow) {
            const was = game._statusFresh?.[top + r];
            (game._statusFresh ??= {})[top + r] =
                (!prev || was === true || ranges === null) ? true
                    : (was ? was.concat(ranges) : ranges);
            if (was === true || !prev) ranges = null;
        } else if (fresh && rebuild) delete game._statusFresh[top + r];
        const inRanges = (c) => ranges === null || ranges.some(([a, b]) => c >= a && c < b);
        // Signature of the map glyph on a status cell, recorded when the status
        // text was painted over it: while it is unchanged the status text still
        // owns the cell (tty only rewrites a map cell whose glyph changed).
        // The 'g' flag marks a cell whose glyph buffer entry is no longer
        // GLYPH_UNEXPLORED: back_to_glyph() turns a freshly seen STONE into
        // S_stone, a changed glyph that flush_screen() prints (a blank) over
        // the status text although both symbols are ' '.
        const mapSig = (c) => {
            if (my < 0 || my >= ROWNO) return '';
            const l = _displayed_loc(c + 1 + clipx, my);
            return l ? (l.sig ?? _mapSigOf(l)) : '';
        };
        // A held departing frame (goto_level's postponed flushes) still shows the
        // OLD level, so its snapshot of what owns each status cell stays valid.
        if (game._statusSnapLevel !== game.level && !game._staleFrame) {
            game._statusSnap = null;
            game._statusSnapLevel = game.level;
        }
        if (game._statusMapOwn && game._statusMapOwn.level !== game.level && !game._staleFrame) game._statusMapOwn = null;
        const snap = sharedRow && game._statusSnap ? game._statusSnap : null;
        const owned = (c) => !!snap && (top + r) in snap && snap[top + r][c] !== undefined
            && snap[top + r][c] === mapSig(c)
            && !(my >= 0 && my < ROWNO && _displayed_loc(c + 1 + clipx, my)?._gchg);
        const written = [];
            for (let c = 0; c < Math.min(cells.length, display.cols); c++) {
            const cell = cells[c];
            const terrain = sharedRow && game._terrainStatusWipe?.[c];
            if (terrain) {
                // flush_screen() renders status before map.  This model rebuilds
                // map before status, so replay just the gnew map cells here.
                display.setCell(c, top + r, decgfxMapChar(terrain.ch, terrain.decgfx), terrain.color ?? NO_COLOR, terrain.attr | 0);
                continue;
            }
            if (!cell) continue;
            // flush_screen() runs bot() BEFORE it writes the map: a cell whose glyph
            // changed since the last flush (gnew) is drawn over the status text.
            if (rebuild && sharedRow && _displayed_loc(c + 1 + clipx, my)?._gchg) {
                if (game._statusSnap?.[top + r]) game._statusSnap[top + r][c] = undefined;
                // C ref: wintty.c flush_screen(): a blank (S_stone) map write owns the cell until status text repaints it
                ((game._statusMapOwn ??= { level: game.level })[top + r] ??= new Set()).add(c);
                continue;
            }
            const mapOwn = game._statusMapOwn?.[top + r];
            if ((unchanged || (sharedRow && !inRanges(c))) && !owned(c)) {
                const have = display.grid?.[top + r]?.[c];
                const mapWins = (have && have.ch && have.ch !== ' ') || !!mapOwn?.has(c)
                    || (my >= 0 && my < ROWNO
                        && (game._staleFrame
                            ? game._staleFrame.cells[my * COLNO + c + 1 + clipx]
                            : game.level?.at?.(c + 1 + clipx, my)?.remembered_glyph));
                if (mapWins) {
                    // the map owns this cell until the status row is repainted
                    if (game._statusSnap?.[top + r]) game._statusSnap[top + r][c] = undefined;
                    continue;
                }
            } else if (!unchanged && sharedRow && rebuild && ranges === null) written[c] = true;
            else if (!unchanged && sharedRow && rebuild && inRanges(c)) written[c] = true;
            mapOwn?.delete(c);
            display.setCell(c, top + r, cell.ch, cell.color ?? NO_COLOR, cell.attr | 0);
        }
        if (sharedRow && rebuild && !unchanged) {
            game._statusSnapLevel = game.level;
            const s = ((game._statusSnap ??= {})[top + r] ??= []);
            for (let c = 0; c < Math.min(cells.length, display.cols); c++)
                if (cells[c] && written[c]) s[c] = mapSig(c);
        }
        // C ref: wintty.c render_status() -- when the row now ends before
        // where it ended last time (finalx[NOW] < finalx[BEFORE], or nothing
        // was ever drawn), cl_end() blanks the rest of the line so a longer
        // earlier status does not leave its tail behind.
        let finalx = 0;
        for (let c = Math.min(cells.length, display.cols) - 1; c >= 0; c--)
            if (cells[c]) { finalx = c + 1; break; }
        const beforeFx = game._statusFinalx?.[top + r] | 0;
        // The cl_end() blank is a one-off write: the frame is rebuilt from the
        // map every time, so the swept cells are re-blanked on later rebuilds
        // for as long as their glyph is unchanged (game._statusSnap['cl<row>']).
        const clKey = 'cl' + (top + r);
        if (!unchanged && (finalx < beforeFx || !beforeFx) && finalx < display.cols) {
            for (let c = finalx; c < display.cols; c++)
                display.setCell(c, top + r, ' ', NO_COLOR, 0);
            if (sharedRow) (game._statusSnap ??= {})[clKey] = { from: finalx, sig: [] };
        }
        const cl = game._statusSnap?.[clKey];
        if (cl && finalx > cl.from) cl.from = finalx;
        if (cl && sharedRow && rebuild)
            for (let c = cl.from; c < display.cols; c++) {
                if (cl.sig[c] === null) continue;
                const sig = mapSig(c);
                if (_displayed_loc(c + 1 + clipx, my)?._gchg || (cl.sig[c] !== undefined && cl.sig[c] !== sig)) {
                    cl.sig[c] = null;
                    continue;
                }
                cl.sig[c] = sig;
                display.setCell(c, top + r, ' ', NO_COLOR, 0);
            }
        (game._statusFinalx ??= {})[top + r] = finalx;
    }
    game._statusPrevCells = cur;
    game._statusPrevArr = Object.fromEntries(rows.map((cells, r) => [top + r, cells || []]));
    if (rebuild) game._statusDocrt = false;
}

// ── flush_screen ──
// C ref: display.c flush_screen(cursor_on_u) — tty print_glyph()s every gnew
// cell, leaving the cursor one column past the last one written; only a
// nonzero cursor_on_u moves it back to the hero (curs_on_u()).
export async function flush_screen(mode, refreshReflections = true) {
    if (game._modal_screen) return;
    const disp = game.nhDisplay;
    // C ref: display.c flush_screen() runs bot()/timebot() before the map.
    await botl_flush();
    const keep = mode === 0 && disp?.setCursor
        ? (pending_glyph_cursor() ?? [disp.cursorCol, disp.cursorRow]) : null;
    _buildScreenOutput(refreshReflections);
    if (keep) disp.setCursor(keep[0], keep[1]);
}

export function extensionReflection(x, y, underlyingRedrawn = false) {
    const source = game.extensions?.reflections?.[`${x},${y}`];
    if (!source) return false;
    const [sx, sy] = source;
    let glyph;
    if (u_at(sx, sy)) {
        glyph = Hallucination_u() ? monnum_to_glyph(random_monster(), Ugender()) : hero_glyph_num();
    } else {
        const mon = m_at(sx, sy);
        if (mon && mon.mhp > 0) glyph = mon_to_glyph(mon);
        else {
            const obj = vobj_at(sx, sy);
            if (obj) glyph = obj_to_glyph(obj);
        }
    }
    if (glyph == null) {
        if (game.level.at(x, y).disp_reflection != null && !underlyingRedrawn) newsym_core(x, y);
        return false;
    }
    paintReflectionGlyph(x, y, glyph);
    return true;
}

// The image belongs to the display buffer, never to levl[x][y].glyph.
// A Livesnap reader paints the already chosen glyph without rerolling it.
export function paintReflectionGlyph(x, y, glyph) {
    const p = glyph_parts(glyph), cell = remembered_cell(glyph, x, y, p);
    if (p.kind === 'monster' && !Hallucination_u() && !u_at(x, y)) {
        const target = m_at(x, y)?.data;
        if (target?.mod_like === p.pm) cell.color = target.mcolor;
    }
    show_glyph_cell(x, y, cell.ch, cell.color, cell.decgfx, bg_attr(p), false, false, !!p.pile);
    game.level.at(x, y).disp_reflection = glyph;
}

// ── cls ──
// C ref: display.c cls() — display_nhwindow(WIN_MESSAGE, FALSE) first, which
// pages a still-unacknowledged topline (TOPLINE_NEED_MORE) with --More-- before
// the map is wiped.  Unacknowledged is _toplin === 1 or the text-keyed
// _toplinSoft that update_topl() leaves behind every pline().
export async function cls_flush_messages() {
    if (game._pending_message && !game._winStop
        && (game._toplin === 1 || game._toplinSoft === game._pending_message)) {
        await topl_more();
        game._toplin = 0;
        game._toplinSoft = null;
    }
}
// C ref: display.c:2189 cls() — clear_nhwindow(WIN_MAP) blanks the physical
// screen and clear_glyph_buffer() resets the third screen to unexplored, so a
// later flush_screen() shows only what was drawn since.  This port's third
// screen is the per-cell loc.disp_* (what _buildScreenOutput paints), so it is
// blanked here too; remembered glyphs (levl[x][y].glyph) are untouched.
export function blank_glyph_cells() {
    clear_glyph_buffer();
    if (game.level)
        for (let y = 0; y < ROWNO; y++)
            for (let x = 1; x < COLNO; x++)
                show_glyph_cell(x, y, unexplored_ch(), NO_COLOR, false, 0);
}
export async function cls() {
    game._statusSnap = null;
    await cls_flush_messages();
    game.botlx = true; /* C ref: display.c cls() `disp.botlx = TRUE` — force update of botl window */
    game._toplin = 0;
    game._toplinSoft = null;
    const display = game?.nhDisplay;
    if (display?.clearScreen) display.clearScreen();
    game._pending_message = '';
    blank_glyph_cells();
    /* clear_glyph_buffer() leaves gnew 0 and the terminal is blank, so no map
       glyph is printed over the status rows until it changes again */
    if (game.level)
        for (let y = 0; y < ROWNO; y++)
            for (let x = 1; x < COLNO; x++) game.level.at(x, y)._gchg = false;
    game._statusMapOwn = null;
    blank_terminal_snapshot();
}

// C ref: hit points the core changes WITHOUT setting disp.botl (e.g. mhitu.c
// passiveum() AD_COLD `u.mh += ...; u.mhmax = ...`) stay unpublished: the status
// line keeps the HP bot() last drew until some later botl-dirtying event.  Call
// this just before such a silent change; the held pair is dropped by the next
// full bot() (botl_flush(), via status_hold()).  A change made while botl is already dirty is
// published by that pending bot() anyway, so nothing is held then.
export function hold_botl_hp() {
    const u = game.u;
    if (!u || game.botl || game.botlx) return;
    status_hold('hp', u.Upolyd ? u.mh : u.uhp);
    status_hold('hpmax', (u.Upolyd ? u.mhmax : u.uhpmax) || 0);
}

// C ref: wield.c uwepgone() empties the weapon slot WITHOUT setting disp.botl
// (unlike setuwep()), so losing Ogresmasher (steal.c remove_worn_item(): "She
// stole ...") leaves the Con bonus on the status line until a later bot().
// Call just before the slot is emptied; nothing is held when a pending bot()
// would publish the new value anyway.
export function hold_botl_con() {
    if (game.botl || game.botlx) return;
    status_hold('con', acurr_eff(4));
}

// C ref: fountain.c dipfountain() case 28 shrinks the carried coin stack's
// `quan` in place (no freeinv(), so no disp.botl) and prints "You lost some of
// your gold in the fountain!" before any bot(): that --More-- still shows the
// gold the last bot() published.  Call just before such a silent change;
// nothing is held when a pending bot() would publish it anyway.
export function hold_botl_gold() {
    if (game.botl || game.botlx) return;
    let money = 0;
    for (const o of (game.invent || []))
        if (o.oclass === COIN_CLASS) { money = o.quan || 0; break; }
    status_hold('gold', money);
}

// C ref: exper.c losexp() lowers u.ulevel (and, via adjabil(), may pline an
// intrinsic-loss message) BEFORE its final `disp.botl = TRUE`, so that message's
// --More-- still shows the pre-drain Xp and rank title.  Call just before the
// level changes; nothing is held when a pending bot() would publish it anyway.
export function hold_botl_xl() {
    const u = game.u;
    if (!u || game.botl || game.botlx) return;
    status_hold('xl', u.ulevel || 1);
    status_hold('rank', game.urole?.rank?.m || game.urole?.name?.m || 'Adventurer');
}

// C ref: polyself.c polymon()/polyman()/change_sex() flip flags.female without setting
// disp.botl, so a pline before the next bot() still shows the title the last bot()
// published (rank() reads flags.female only when bot() runs).  This port caches the
// title in urole.rank.m (exper.js update_rank): call just before the flip + update_rank();
// nothing is held when a pending bot() would publish the new title anyway.
export function hold_botl_rank() {
    const u = game.u;
    if (!u || game.botl || game.botlx) return;
    status_hold('rank', game.urole?.rank?.m || game.urole?.name?.m || 'Adventurer');
}

// ── bot ──
// C ref: botl.c bot() is only ever reached through allmain.c moveloop_core()'s
// `if (disp.botl || disp.botlx) { bot(); curs_on_u(); }` (line 473, once per
// player input) or vpline()'s own flush_screen() (line 2236-2237, once per
// pline()).  Both call sites are gated on disp.botl and CLEAR it once bot()
// runs.  This port's per-frame renderer rebuilds every other status field
// live, so the only thing bot() needs to actually do is the one snapshot
// field (BL_CAP/game._curcap) and drop the dirty flag — exactly what
// botl_flush() already does for the per-pline call sites.  Without also
// wiring it here, a botl-dirtying event that happens to fall on a turn with
// no accompanying message (e.g. a jackal bite's HP loss) left game.botl
// stuck true across player inputs until some LATER, unrelated message
// finally flushed it — at which point encumber_msg()'s "was botl already
// dirty when I started?" check misfired, publishing the NEW capacity one
// pline early (onto an still-pending EARLIER message's own --More--, e.g.
// an autopickup's "You have a little trouble lifting..." line).
export async function bot() {
    // C bot() publishes status immediately, without repainting the map.
    delete game._deafPending;
    await botl_flush(true);
    // C ref: botl.c:259 bot() — `if (u.uhp != -1 && ...)` draws nothing for the
    // dosave() sentinel HP, which a fatal hit landing on exactly -1 collides with:
    // a screen cleared by cls() (drag_down()) then stays without status rows.
    if (!game._modal_screen && game.u?.uhp !== -1) renderStatusLines(game.nhDisplay);
}

// C ref: pline.c vpline():266-274 — `if (gv.vision_full_recalc) vision_recalc(0);`
// runs BEFORE flush_screen(), so any pending vision change (a boulder rolling
// off its square, a door opening, a light source dying) is already applied to
// the map that a mid-turn --More-- freezes.  Without it the recalc waits for the
// moveloop tail (allmain.c:542) and the paused frame shows stale shadows.
// RNG-free: vision_recalc() draws nothing.
export function pline_vision_flush() {
    if (game.vision_full_recalc) {
        vision_recalc(0);
        game.vision_full_recalc = 0;
    }
}

// C ref: include/hack.h MSGTYP_*.
const MSGTYP_NOREP = 1, MSGTYP_NOSHOW = 2, MSGTYP_STOP = 3;

// C ref: pline.c vpline():229-243 — a MSGTYPE=hide pattern drops the message
// entirely (no vision flush, no flush_screen, no putmesg, no prevmsg update),
// and MSGTYPE=norep drops it when it repeats the previous one.  Both topline
// writers in this port stand in for C's single vpline(), so both consult this.
// js/options.js publishes msgtype_type() on `game` rather than exporting it
// for import here: options.js -> pickup.js -> display.js is already a cycle and
// closing it changes module init order.
function msgtype_suppressed(msg) {
    if (!game.msgtypes) return false;   /* no MSGTYPE= line in the config */
    const typ = game.msgtype_type(msg, false);
    return typ === MSGTYP_NOSHOW
           || (typ === MSGTYP_NOREP && msg === game._prevmsg);
}
// C ref: pline.c vpline() tail — `if (msgtyp == MSGTYP_STOP) display_nhwindow(WIN_MESSAGE, TRUE)`:
// a MSGTYPE=stop message pages itself with --More-- once it is on the top line.
function msgtype_is_stop(msg) {
    return !!game.msgtypes && game.msgtype_type(msg, false) === MSGTYP_STOP;
}

// ── tty message history ring ──
// C ref: win/tty/wintty.c tty_create_nhwindow(NHW_MESSAGE) / topl.c
// remember_topl() — the circular buffer behind ^P.  cw->rows is
// iflags.msg_history clamped to 20..MAX_MSG_HISTORY (128); cw->maxrow is the
// slot the NEXT remembered line is written to and cw->maxcol is ^P's read
// cursor (reset to maxrow by every remember_topl()).  Slots never written stay
// undefined (C's NULL data[i]).
export function msghist() {
    if (!game._msghist) {
        const want = game.iflags?.msg_history ?? 20;
        game._msghist = { rows: Math.max(20, Math.min(128, want)),
                          data: [], maxrow: 0, maxcol: 0, locked: false };
    }
    return game._msghist;
}

// C ref: topl.c:169 remember_topl() — flush gt.toplines into the ring and
// blank it.  update_topl() calls this just before it overwrites gt.toplines;
// a SUPPRESS_HISTORY putstr and tty_yn_function's prompt call it too.
// C topl.c:284-297 stores normal messages already word-wrapped; getlin and
// yn_function instead leave their raw query+answer in gt.toplines.
// The ring also keeps each line's starting move (FIELDS.md 12.2 MessageEntry):
// a line remember_topl() makes room for starts at the current move, one a
// prompt or putmsghistory() places has none.
export function remember_topl() {
    const h = msghist();
    if (game.program_state?.in_checkpoint) {
        // topl.c:186-190: a checkpoint copies the live top line into the next
        // slot, leaving it pending and the slot unadvanced.
        if (!h.locked && game._toplines) {
            h.data[h.maxrow] = game._toplines;
            (h.moves ??= [])[h.maxrow] = game._toplines_move ?? null;
        }
        return;
    }
    const move = game._toplines_move ?? null;
    game._toplines_move = game.moves;
    if (h.locked || !game._toplines) return;
    h.data[h.maxrow] = game._toplines;
    (h.moves ??= [])[h.maxrow] = move;
    game._toplines = '';
    h.maxcol = h.maxrow = (h.maxrow + 1) % h.rows;
}

// C ref: topl.c:553 `static char **snapshot_mesgs` and msghistory_snapshot() —
// copy the ring into a sequential oldest-first array.  A passive snapshot
// (save) locks the ring so later remember_topl() calls cannot clobber what the
// walker still reads; a purging one (restore) empties the ring as it copies.
let snapshot_mesgs = null;

function msghistory_snapshot(purge) {
    const cw = msghist();

    /* flush gt.toplines[], moving most recent message to history */
    remember_topl();

    if (!purge)
        cw.locked = true; /* WIN_LOCKHISTORY */

    snapshot_mesgs = [];
    let inidx = cw.maxrow;
    for (let i = 0; i < cw.rows; ++i) {
        const mesg = cw.data[inidx];
        if (mesg) {
            snapshot_mesgs.push(mesg);
            if (purge)
                cw.data[inidx] = undefined;
        }
        inidx = (inidx + 1) % cw.rows;
    }

    /* for a destructive snapshot, history is now completely empty */
    if (purge)
        cw.maxcol = cw.maxrow = 0;
}

// C ref: topl.c:605 free_msghistory_snapshot(); `purged` is TRUE when the
// strings were taken out of the ring (restore), FALSE when merely cloned.
function free_msghistory_snapshot(purged) {
    if (snapshot_mesgs) {
        snapshot_mesgs = null;
        /* history can resume being updated at will now... */
        if (!purged)
            msghist().locked = false;
    }
}

// C ref: topl.c:637 tty_getmsghistory() — called by save.c save_msghistory():
// one ring string per call, oldest first, then null.  The history is collected
// at the init call, so messages issued afterwards are not part of the output.
let getmsghistory_nxtidx = 0;
export function getmsghistory(init) {
    let result = null;

    if (init) {
        msghistory_snapshot(false);
        getmsghistory_nxtidx = 0;
    }

    if (snapshot_mesgs) {
        const nextmesg = snapshot_mesgs[getmsghistory_nxtidx++];
        if (nextmesg !== undefined)
            result = nextmesg;
        else
            free_msghistory_snapshot(false);
    }
    return result;
}

// C ref: topl.c:677 tty_putmsghistory() — restore.c restore_msghistory() sends
// the saved messages oldest first, then a null to finish; files.c, cmd.c,
// invent.c and questpgr.c send a one-line text straight into the ring.
// Restored messages go BEHIND whatever this process already issued
// ("Restoring save file..."), because they logically precede it: the first
// restoring call parks the current history in the snapshot and the closing
// null pushes it back after the restored ones.
// (C also feeds gs.saved_plines[] through dumplogmsg() here.  This port's
// pline() never fills that ring, so there is nothing to reset or extend.)
let putmsghistory_initd = false;
export function putmsghistory(msg, restoring_msghist) {
    if (restoring_msghist && !putmsghistory_initd) {
        msghistory_snapshot(true);
        putmsghistory_initd = true;
    }

    if (msg != null) {
        /* Caller is asking us to remember a top line that needed more. */
        if (game._toplin === TOPLIN_NEED_MORE)
            game._toplin = 0; /* TOPLINE_NON_EMPTY */

        /* move most recent message to history, make this become most recent */
        remember_topl();
        game._toplines = msg;
        game._toplines_move = null;
    } else if (snapshot_mesgs) {
        /* done putting arbitrary messages in; put the snapshot ones back */
        for (const mesg of snapshot_mesgs) {
            remember_topl();
            game._toplines = mesg;
            game._toplines_move = null;
        }
        /* now release the snapshot */
        free_msghistory_snapshot(true);
        putmsghistory_initd = false; /* reset */
    }
}

// C ref: topl.c tty_yn_function() clean_up: — `Sprintf(gt.toplines, "%s%s",
// prompt, key2txt(q))`.  The prompt itself was shown with SUPPRESS_HISTORY (so
// the old topline went into the ring and gt.toplines was blanked); only the
// answered prompt text lands in gt.toplines afterwards.  `prompt` already has
// its trailing space.
export function yn_prompt_history(prompt, answer) {
    game._toplines = prompt + answer;
    game._toplines_move = null;
}

// C ref: cmd.c key2txt() and hacklib.c visctrl().
export function key2txt(c) {
    if (c === 27) return '<esc>';
    if (c === 32) return '<space>';
    if (c === 10) return '<enter>';
    if (c === 127) return '<del>';
    const prefix = (c & 0x80) ? 'M-' : '';
    c &= 0x7f;
    if (c < 32) return `${prefix}^${String.fromCharCode(c | 0x40)}`;
    if (c === 127) return `${prefix}^?`;
    return prefix + String.fromCharCode(c);
}

// ── pline ──
// C ref: pline.c custompline(SUPPRESS_HISTORY, ...) — used by cmd.c's
// "Unknown command '%s'." and similarly-flagged callers, printed WITHOUT
// touching gt.toplines/the ^P history ring: topl.c remember_topl() (called
// from inside update_topl(), just before gt.toplines is overwritten) is what
// archives the PRIOR topline into the recall ring, and a SUPPRESS_HISTORY
// message skips that entirely — so game._toplines (our gt.toplines mirror)
// must stay unchanged.  Without this, a bad-command message became
// recallable via ^P even though C's history ring never captured it (C shows
// blank there instead, since the ring slot was never written).
// A message written straight onto game._pending_message (bypassing pline())
// still lands in gt.toplines/the ^P ring: returns `msg` so a call site can
// wrap its right-hand side.
export function note_topl(msg) {
    remember_topl();
    game._toplines = wrap_topl(msg).join('\n');
    game._prevmsg = msg; // pline.c vpline():282 gp.prevmsg, which Norep() compares against
    game.last_msg = 0; // pline.c:281 PLNMSG_UNKNOWN
    return msg;
}

// C ref: pline.c vpline():162-190 -- when a11y.accessiblemsg is set and
// set_msg_xy()/pline_mon()/pline_xy() left a valid location for THIS message,
// prefix it with a direction string ("(north): ...") and reset the location.
// The reset runs unconditionally, exactly like C's, so a stale location can
// never leak into a later unrelated message.  Both topline writers (pline()
// and update_topl()) pass through here because C has only one (vpline).  The
// rc option lands on game.flags.accessiblemsg (options.js set_boolean's default
// arm); #lookaround forces a11y.accessiblemsg on around its scan (js/cmd.js).
async function a11y_location_prefix(msg) {
    const a11y = game.a11y;
    const savedMsgLoc = a11y?.msg_loc;
    if (a11y) a11y.msg_loc = { x: 0, y: 0 };
    if ((a11y?.accessiblemsg ?? game.flags?.accessiblemsg) && savedMsgLoc
        && isok(savedMsgLoc.x, savedMsgLoc.y) && msg) {
        const { coord_desc } = await import('./getpos.js');
        const gpc = game.iflags?.getpos_coords;
        const cmode = (gpc === undefined || gpc === GPCOORDS_NONE)
            ? GPCOORDS_COMFULL : gpc;
        return `${coord_desc(savedMsgLoc.x, savedMsgLoc.y, '', cmode, savedMsgLoc.origin)}: ${msg}`;
    }
    return msg;
}

// C ref: pline.c verbalize(line) — pline() of the line wrapped in double quotes.
export async function verbalize(line) { await pline(`"${line}"`); }

export async function pline(msg, opts = {}) {
    const ctx = {};
    await pline_core(msg, opts, ctx);
    if (ctx.stop) await display_nhwindow_message();
}
async function pline_core(msg, opts, ctx) {
    if (game._pending_impossibles?.length) await flush_impossibles();
    msg = await a11y_location_prefix(msg);
    msg = vpline_clip(msg);
    const suppressHistory = !!opts.suppressHistory;
    if (msgtype_suppressed(msg)) return;
    ctx.stop = msgtype_is_stop(msg);
    // C ref: win/tty/topl.c update_topl() `skip`: once a --More-- was
    // dismissed with ESC (WIN_STOP), every later message until the next
    // input is accumulated into gt.toplines but never drawn.
    if (game._winStop) return update_topl(msg);
    // C ref: pline.c vpline():266-274 — vision_recalc() FIRST, then
    // flush_screen(), which is what runs bot() when disp.botl is set.
    pline_vision_flush();
    if (game._noticeQueue?.length) await hooks.flushNotices();
    await botl_flush();
    _buildScreenOutput();
    const cur = game._pending_message || '';
    const softPending = !!cur && game._toplinSoft === cur;
    const needsMore = game._toplin === TOPLIN_NEED_MORE || softPending;
    // C ref: win/tty/topl.c update_topl():273-299 — a second message in the
    // same still-unacknowledged turn merges onto the pending line with two
    // spaces IF it fits in CO-8 columns (e.g. flip_through_book's two plines);
    // otherwise the pending line must page via --More-- first, exactly like
    // update_topl()'s branch below. redotoplin() can leave NEED_MORE even for
    // an empty recalled message (topl.c:138), without any _toplinSoft text.
    // C ref: pline.c vpline():280 `strncpy(gp.prevmsg, line, BUFSZ)` — runs
    // UNCONDITIONALLY in vpline()'s tail, regardless of pflags (so even a
    // SUPPRESS_HISTORY message like "Unknown command" still updates it).
    // gp.prevmsg is a SEPARATE field from gt.toplines (this port previously
    // conflated the two, using game._toplines as both the ^P-recall text AND
    // the Norep_topl() dedup reference — that coupling is what the
    // suppressHistory guards above/below would otherwise have broken).
    game._prevmsg = msg;
    game.last_msg = 0; // C vpline(): PLNMSG_UNKNOWN after a new message.
    /* text shown without history (SUPPRESS_HISTORY) isn't in gt.toplines, so
       don't append to it; the length test wouldn't count it */
    if (needsMore && game._toplines
        && !msg.startsWith('You die') && msg.length + cur.length + 3 < CO - 8) {
        note_topl_cells(cur + '  ' + msg, cur.length + 2);
        game._pending_message = cur + '  ' + msg;
        game._toplinSoft = game._pending_message;
        game._yn_need_more = true;
        if (!suppressHistory) game._toplines = wrap_topl(game._pending_message).join('\n');
        set_topl_cursor(game._pending_message);
        return;
    }
    if (needsMore) await topl_more();
    game._toplinStale = null; // a new line replaces any stale one (toplin EMPTY -> NEED_MORE)
    note_topl_cells(msg, 0);
    game._pending_message = msg;
    // C ref: pline -> vpline -> update_topl sets gt.toplines.
    // C ref: topl.c update_topl() calls remember_topl() before overwriting
    // gt.toplines; tty_putstr()'s SUPPRESS_HISTORY arm calls it and then
    // show_topl()s without setting gt.toplines.
    remember_topl();
    if (!suppressHistory) game._toplines = wrap_topl(msg).join('\n');
    // C ref: topl.c update_topl() — pline() leaves toplin == TOPLINE_NEED_MORE,
    // so a message printed later in the SAME command (before the next nhgetch
    // demotes it) is appended after two spaces instead of replacing the line:
    // "You drop a +1 club.  The jackal bites!".  Recorded as the exact text
    // rather than in game._toplin because every OTHER _toplin===1 reader treats
    // the flag as "owe a --More--" and firing those cost -191 public; keying on
    // the text self-clears the moment any writer (rhack's per-command reset,
    // a prompt, a menu) replaces the pending line.
    game._toplinSoft = msg;
    game._yn_need_more = true;
    // C ref: topl.c redotoplin()/addtopl() leave the tty cursor after the text.
    set_topl_cursor(msg);
    // C ref: win/tty/topl.c redotoplin():139 — a message that word-wraps onto
    // a second display row blocks on --More-- IMMEDIATELY, no second logical
    // message required (e.g. a long welcome greeting).
    if (topl_rows(msg).length > 1) {
        await topl_more();
        game._toplin = 0;
        game._toplinSoft = null;
        game._pending_message = '';
    }
}

// C ref: pline.c impossible():584-616 — a failed internal invariant prints the
// offending text, then "Program in disorder!" (+ the save hint, because
// program_state.something_worth_saving is set during play), then the report-to
// line.  DEVTEAM_EMAIL is devteam@nethack.org and the recorder's sysconf sets
// no SUPPORT, so the chain is exactly these three toplines — verified against
// the C binary by replaying seed0012 with extra keys (its steps 308-310).
// It is the SECOND line's arrival that turns whatever was already on the
// topline into a --More--, which is the only part scored so far.
export async function impossible(msg) {
    await urgent_topl(msg); // pline.c impossible(): gp.pline_flags = URGENT_MESSAGE
    // C ref: pline.c:606 — `if (program_state.in_sanity_check) { ...; return; }`
    // skips the "Program in disorder!" + report-to-devteam lines when this
    // impossible() came from inside sanity_check() (the wizard-mode
    // 'sanity_check' option's per-turn audit): only the offending line itself
    // is shown.
    if (game.program_state?.in_sanity_check) return;
    // C ref: pline.c:613 and end.c:1146: the save hint is absent after death.
    await update_topl('Program in disorder!' + (game.program_state?.gameover
        ? '' : '  (Saving and reloading may fix this problem.)'));
    await update_topl('Please report these messages to devteam@nethack.org.');
}

// impossible() is async here, so a SYNC caller (doname()'s unpaid_cost(),
// addinv_core1()) queues its report.  In C the report is printed while the
// caller's message is still being built (doname() runs as pline()'s
// argument), so the next pline()/update_topl() prints the queue first.
export function queue_impossible(msg) { (game._pending_impossibles ||= []).push(msg); }
export async function flush_impossibles() {
    const msgs = game._pending_impossibles;
    if (!msgs?.length) return;
    game._pending_impossibles = null;
    for (const m of msgs) await impossible(m);
}

// C ref: win/tty/topl.c update_topl():284-297 — word-wrap a topline that is
// wider than the screen (CO=80) by replacing the last space within each CO-wide
// window with a newline (scan back from column CO-1; if the token is huge, split
// at the next space).  Returns the message split into one string per display
// row.  Matches the tty's multi-line topline so a long "You read: ..." message
// (graffiti etc.) lands on the same rows the recorder captured.
export function hard_wrap_topl(msg) {
    const lines = [];
    for (let i = 0; i < msg.length; i += CO - 1) lines.push(msg.slice(i, i + CO - 1));
    return lines;
}
export function wrap_topl(msg) {
    const CO_W = 80;
    const s = String(msg || '');
    if (s.length < CO_W) return [s]; // C topl.c: `for (tl = gt.toplines; n0 >= CO; )` — n0 == CO wraps
    const arr = s.split('');
    const lines = [];
    let segStart = 0;
    let pos = 0;
    while (arr.length - pos >= CO_W) {
        const otl = pos;
        let found = -1;
        for (let i = otl + CO_W - 1; i > otl; i--) {
            if (arr[i] === ' ') { found = i; break; }
        }
        if (found < 0) {
            // Huge token: split after it (at the next space).
            const sp = arr.indexOf(' ', otl);
            if (sp < 0) break; // no choice but to emit it whole
            found = sp;
        }
        lines.push(arr.slice(segStart, found).join(''));
        pos = found + 1;
        segStart = found + 1;
    }
    lines.push(arr.slice(segStart).join(''));
    return lines;
}

// C ref: win/tty/topl.c update_topl() + topl_putsym() — the rows a topline
// really occupies on the tty.  update_topl()'s word-wrap (wrap_topl) leaves a
// token wider than the screen whole ("Eek!  A huge token.", e.g. a 100-char
// engraving in `You read: "..."`), and redotoplin()'s putsyms() then hard-wraps
// it: a normal character is never put at column CO-1, so a row holds at most
// CO-1 characters.  An exact CO-1 row followed by the word-wrap '\n' does not
// add an empty row (the '\n' case of topl_putsym() takes no wrap of its own).
// gt.toplines keeps only the word-wrap newlines, so history uses wrap_topl().
export function topl_rows(msg) {
    const rows = [];
    const lines = wrap_topl(msg);
    for (const ln of msg?.includes('\n') ? lines.flatMap(s => s.split('\n')) : lines) {
        if (ln.length < CO) { rows.push(ln); continue; }
        for (let i = 0; i < ln.length; i += CO - 1) rows.push(ln.slice(i, i + CO - 1));
    }
    return rows;
}

// C ref: win/tty/topl.c update_topl() -> redotoplin() write a message to the
// physical top line at once, while this port paints it at the next screen
// build.  An animation frame (tty_delay_output) is captured between the two,
// so it shows the current topline over the terminal.  Returns the undo.
export function overlay_topline(term) {
    const rows = topl_rows(game._pending_message || '');
    const n = Math.min(Math.max(rows.length, 1), term.rows);
    const saved = [];
    for (let r = 0; r < n; r++) {
        saved.push(term.grid[r].map((c) => ({ ch: c.ch, color: c.color, attr: c.attr })));
        term.clearRow(r);
        if (rows[r]) term.putstr(0, r, rows[r], NO_COLOR, 0);
    }
    return () => {
        for (let r = 0; r < n; r++)
            for (let c = 0; c < saved[r].length; c++)
                term.setCell(c, r, saved[r][c].ch, saved[r][c].color, saved[r][c].attr);
    };
}

// Draw "--More--" for the current top-line message and block until the
// user presses space/return/escape.  C ref: win/tty/topl.c more() +
// win/tty/getline.c xwaitforspace().  The current message is assumed to
// already be on the grid (drawn by _buildScreenOutput / flush_screen);
// the map + status underneath are likewise already present.
const DEFMORESTR = '--More--';
const CO = 80;

// C ref: win/tty/topl.c more() — `if (iflags.debug_fuzzer) return;` before
// anything is drawn or read (yn_function() sets debug_fuzzer to
// fuzzer_impossible_continue around its impossible()).
export async function topl_more() {
    if (game.iflags?.debug_fuzzer) return;
    await topl_more_ext('');
}

// C ref: wintty.c tty_display_nhwindow(WIN_MESSAGE, FALSE).
// WIN_CANCELLED suppresses the display. A pending line (TOPLINE_NEED_MORE) is
// paged with --More--, then tty_clear_nhwindow(WIN_MESSAGE) wipes the message
// window, so nothing of the acknowledged text stays on the top line.
export async function display_nhwindow_message() {
    if (game._winStop) return; // WIN_CANCELLED and WIN_STOP share the same flag.
    // pline() leaves toplin == TOPLINE_NEED_MORE in C; this port tracks a
    // pline()d line by its text (_toplinSoft), which is just as unacknowledged.
    const cur = game._pending_message || '';
    if (game._toplin !== TOPLIN_NEED_MORE && !(cur && game._toplinSoft === cur)) {
        // C ref: tty_display_nhwindow() NHW_MESSAGE `else toplin = TOPLINE_EMPTY`:
        // an acknowledged (NON_EMPTY) line is NOT erased, only forgotten.  Its text
        // stays on screen and the next parse() clear_nhwindow(WIN_MESSAGE) finds
        // toplin already empty and leaves it until a new message replaces it.
        game._toplinStale = cur || null;
        return;
    }
    await topl_more();
    game._toplin = 0;
    game._toplinSoft = null;
    game._pending_message = '';
    game.nhDisplay?.setCursor(0, 0);
}

// C ref: wintty.c:1921 tty_display_nhwindow() NHW_MENU/NHW_TEXT —
// `if (ttyDisplay->toplin == TOPLINE_NEED_MORE) tty_display_nhwindow(WIN_MESSAGE,
// TRUE)`: a message still pending when a menu or text window opens (e.g.
// doextcmd()'s "'m' prefix has no effect ...") is paged with --More-- first.
export async function page_topline_before_window() {
    const cur = game._pending_message || '';
    if (!game._winStop && (game._toplin === TOPLIN_NEED_MORE || (cur && game._toplinSoft === cur)))
        await display_nhwindow_message();
}

// C ref: win/tty/getline.c xwaitforspace(s) — like topl_more(), but also
// accepts the chars in `extraChars` as dismiss keys (win/tty/wintty.c
// tty_message_menu() sets ttyDisplay->dismiss_more to a single such char, the
// selected item's own invlet, so pressing it at the --More-- both dismisses
// and picks that item).  Any other key rings the bell and leaves --More-- up.
// Returns the key code that ended the wait (so callers can tell the extra
// dismiss key apart from a plain space/return/escape).
export async function topl_more_ext(extraChars, prewrapped = null) {
    const disp = game?.nhDisplay;
    if (!disp?.setCell) return 0;

    const msg = game._pending_message || '';
    // The message may already span multiple rows (topl.c word-wrap); --More--
    // follows the end of the LAST wrapped row.
    const mlines = prewrapped ?? topl_rows(msg);
    // C more() only writes the message window. A later vision or timer
    // change must not repaint map or status pixels before this pager ends.
    for (let y = 0; y < mlines.length; y++) {
        if (prewrapped) put_topl_line(disp, y, mlines[y]);
        else {
            for (let x = 0; x < disp.cols; x++) disp.setCell(x, y, ' ', NO_COLOR, 0);
            disp.putstr(0, y, mlines[y], NO_COLOR, 0);
            if (y === 0 && game._toplCells?.text === msg)
                for (const [c, v] of game._toplCells.cells)
                    if (c < mlines[0].length) disp.setCell(c, 0, v.ch, v.color, v.attr);
        }
    }
    let cury = mlines.length - 1;
    let curx = mlines[cury].length;   // 0-based column one past the last line
    // C more(): if there's no room for "--More--" on the line, wrap first.
    if (curx >= CO - 8) {
        curx = 0;
        cury += 1;
        /* topl_putsym('\n') ends with `if (cw->curx == 0) cl_end();`, which
           blanks the whole new row before "--More--" is written on it. */
        if (cury < disp.rows)
            for (let x = 0; x < disp.cols; x++) disp.setCell(x, cury, ' ', NO_COLOR, 0);
    }
    for (let i = 0; i < DEFMORESTR.length && curx + i < CO; i++)
        disp.setCell(curx + i, cury, DEFMORESTR[i], NO_COLOR, 0);
    disp.setCursor(Math.min(curx + DEFMORESTR.length, CO - 1), cury);

    // C ref: win/tty/topl.c more():237 — after xwaitforspace,
    //   `if (ttyDisplay->toplin && cw->cury) {
    //        docorner(1, cw->cury + 1, 0); cw->curx = cw->cury = 0; home(); }`
    // wintty.c docorner() blanks rows 0..cury and row_refresh()es the map rows
    // underneath them (ymax stays well above the status window, so no bot()).
    // Without this a --More-- that word-wrapped onto row 1 survived onto the
    // next frame whenever the following draw repaints only row 0 — which is
    // exactly what getline.c's prompt does.
    const clear_wrapped_rows = () => {
        if (cury <= 0) return;
        for (let r = 0; r <= cury && r < ROWNO + 1; r++) {
            for (let x = 0; x < CO; x++) disp.setCell(x, r, ' ', NO_COLOR, 0);
            const my = r - 1; // map row under screen row r (map offy == 1)
            if (my < 0 || my >= ROWNO) continue;
            for (let x = 1; x < COLNO; x++) {
                const loc = game.level?.at(x, my);
                if (_mapCellIsBlank(loc)) continue;
                if (loc.disp_utf8) { loc.disp_utf8term = null; continue; }
                const mch = decgfxMapChar(loc.disp_ch, loc.disp_decgfx);
                if (mch === NUL_CELL) continue;
                disp.setCell(x - 1, r, mch, disp_cell_color(loc), loc.disp_attr ?? 0);
            }
        }
        disp.setCursor(0, 0);
    };

    // xwaitforspace: read keys until space / return / escape / an extra char.
    // C ref: topl.c more():246 — `ttyDisplay->toplin = TOPLINE_EMPTY;` on every
    // exit path, so a paged line is acknowledged: the next message starts a
    // fresh line instead of being appended to it.
    // C ref: getline.c xwaitforspace() `c == x` with x = ttyDisplay->dismiss_more:
    // ESC leaves dismiss_more == 1 (^A) behind, so a later ^A also dismisses.
    // tty_message_menu() resets it to 0 once its own --More-- is done.
    const done = (v) => { if (extraChars) game._dismissMore = 0; return v; };
    for (;;) {
        let c = await nhgetch();
        game._toplinSoft = null;
        // C ref: tty_message_menu()/tty_doprev_message() overwrite ttyDisplay->dismiss_more with their
        // own char (an invlet / ^P) for the duration of this wait, so the stale ESC value (^A) is out.
        if (c === 32 || c === 13 || c === 10 || c === 27
            || (!extraChars && game._dismissMore && c === game._dismissMore)) {
            if (c === 27) game._dismissMore = 1;
            else if (c !== 32 && c !== 13 && c !== 10) c = 32;
            // C ref: win/tty/topl.c more() — `if (morc == '\033') cw->flags |=
            // WIN_STOP;`.  Dismissing a --More-- with ESC (as opposed to space/
            // return) suppresses every further topline message until the next
            // yn_function-style prompt (getdir/y_n), which both checks-and-more()s
            // and then unconditionally clears the flag.  Space/return leave
            // messages flowing normally.
            if (c === 27 && !game._winNoStop) game._winStop = true;
            // C more():237-245 — the docorner() and the ESC cl_end() arms are
            // an if/else: the corner clear only runs with cw->cury != 0, so a
            // one-row topline dismissed with ESC takes the cl_end() arm and the
            // message line is WIPED (space/return leave it standing).
            if (cury > 0) clear_wrapped_rows();
            else if (c === 27) {
                // C ref: topl.c:241-244 `home(); cl_end();` blanks the terminal's row 0.
                for (let x = 0; x < disp.cols; x++) disp.setCell(x, 0, ' ', NO_COLOR, 0);
                game._pending_message = ''; game._toplin = 0;
                disp.setCursor(0, 0);
            }
            return done(c);
        }
        if (extraChars && extraChars.includes(String.fromCharCode(c))) {
            clear_wrapped_rows();
            return done(c);
        }
    }
}

// C ref: win/tty/topl.c update_topl(bp) — append a message to the top line,
// or fire --More-- and start a fresh line when there is no room.  When a
// previous message is still unacknowledged (toplin == NEED_MORE) and there is
// room ("len(bp) + len(toplines) + 3 < CO - 8"), the new message is appended
// after two spaces on the same line; otherwise the pending line is shown with
// --More-- (a blocking nhgetch, captured as its own screen frame) before the
// new message replaces it.  Used by the level-gain cascade (exper.js pluslvl).
//
// toplin state is tracked in game._toplin (0 = empty, 1 = NEED_MORE); the
// accumulated line lives in game._pending_message, matching the rest of the
// rendering pipeline.
const TOPLIN_NEED_MORE = 1; // game._toplin: 0 = empty, 1 = NEED_MORE

// C ref: display.c flush_screen():`if (disp.botl || disp.botlx) bot();` — and
// pline.c vpline() calls flush_screen() BEFORE putmesg(), so every message
// republishes the status rows first and bot() CLEARS disp.botl.  disp.botl
// is a gate on WHETHER bot() runs at all, not just on what it shows: a plain
// `,` pickup's own "k - a foo." message runs BEFORE pickup.c's encumber_msg()
// (called from allmain.c moveloop_core() once the whole turn's actions are
// done), so disp.botl is still FALSE at that message and its flush_screen()
// does nothing — the status line keeps the OLD capacity until encumber_msg()
// itself sets disp.botl and prints its own load message later that turn.
// Only when something EARLIER in the same turn already set disp.botl (gold
// landing in inventory, invent.c addinv():963 `disp.botl = TRUE;`, or a
// freeinv() loss, invent.c:1358-1360) does an UNRELATED later message's own
// bot() pick up the new, already-changed near_capacity() for free — e.g.
// seed0014 step 55's "You have a little trouble lifting e - an orc corpse.
// f - 6 rocks." --More-- shows "Burdened" because an earlier gold pickup
// that same turn already flagged disp.botl.  Dropping this gate entirely
// made BL_CAP track inventory weight live on every pline (seed0399 step 435
// then showed "Burdened" one pline early, on a throw's --More-- after the
// thrown object already left invent) — the gate must stay; the real gap was
// addinv_core1()/freeinv_core() not setting game.botl for gold, fixed there.
// Backstop for C disp.botl sites this port has not ported: the rendered
// status text minus T:.  Every other field still renders live, and C sets
// disp.botl wherever a displayed field changes, so a changed signature at a
// flush point means C's bot() ran there and published `moves` too.
function _statusSig() {
    return _renderStatus().map((r) => _statusRowText(r).replace(/ T:\d+/, '')).join('|');
}

// C sites that change a displayed stat and only set disp.botl (or run bot())
// AFTER a pline leave the status line showing the stat's previous value at
// that pline's --More--.  The status renders live, so status_hold() records the
// value the last bot() published; the next bot() (botl_flush) drops the hold.
export function status_hold(key, publishedValue) {
    game._statusHold ??= {};
    if (!(key in game._statusHold)) game._statusHold[key] = publishedValue;
}
// teleport.c level_tele(): the hero survives a fatal destination (Die? declined,
// life saving) and u.uz is restored to the real level with no disp.botl, so the
// status keeps showing the surface/heaven Dlvl that done()'s bot() published.
export function status_hold_leveldesc() { status_hold('leveldesc', _describeLevel()); }
function status_held(key, live) {
    const h = game._statusHold;
    return h && key in h ? h[key] : live;
}

async function botl_flush(direct = false) {
    // C has ONE disp.botl.  Several ported sites (set_ustuck, explode, music,
    // steal, teleport, ...) record it on game.disp.botl while the rest write
    // game.botl; fold the former in so bot() runs for either.
    if (game.disp?.botl) game.botl = true;
    // C ref: display.c flush_screen():2236 `if (disp.botl || disp.botlx) bot();
    // else if (disp.time_botl) timebot();` — both publish the current `moves`.
    // goto_level postpones flush_screen() during drag_down; direct bot() still runs.
    if (game._screenBlank && !direct) return;
    // C ref: botl.c bot()/timebot() return at once while gb.bot_disabled (set
    // by windows.c select_menu()/getlin()), leaving disp.botl/botlx pending.
    if (game.bot_disabled) return;
    if (!game.botl && !game.botlx) {
        const sig = game.flags?.time ? _statusSig() : null;
        if (sig !== null && sig !== game._pubSig) {
            game._pubSig = sig;
            game.time_botl = true;
        }
        timebot_sync();
        return;
    }
    // C ref: botl.c bot() with disp.botlx (after docrt()/cls()) repaints every
    // status field, covering any map glyph drawn on the status rows.
    // C ref: botl.c:259 bot() does nothing at all while u.uhp == -1 (the dosave()
    // sentinel, also lava_effects()'s "burn to a crisp" HP): no status_update(),
    // so no BL_RESET and the tty's per-field state survives.
    if (game.botlx && game.u?.uhp !== -1) {
        game._statusPrevCells = null;
        // C ref: botl.c evaluate_and_notify_windowport() — disp.botlx alone only
        // triggers status_update(BL_RESET) (make_things_fit(FORCE_RESET)); a field
        // is resent only when its value changed (or gu.update_all, set just by
        // status_initialize()/reset_status_hilites()).  So the " " that
        // shrink_enc(0) leaves in status_vals[BL_CAP] survives a docrt().
    }
    // C ref: botl.c evaluate_and_notify_windowport() ends with
    // gu.update_all = FALSE.  While it was set (status_initialize(), reached
    // from polyself.c set_uasmon()), every field went through
    // tty_status_update() again: BL_CAP and BL_LEVELDESC come back at full
    // length with their shrink levels reset, and a lone " " in BL_CAP is
    // suppressed to length 0 instead of surviving as shrink_enc(0)'s blank.
    if (game._statusUpdateAll) {
        const tst = _ttyStatusState();
        tst.prevCap = null;
        tst.prevLev = null;
        delete game._statusUpdateAll;
    }
    const botlxForce = !!game.botlx;
    game.botl = game.botlx = false;
    if (game.disp) game.disp.botl = false;
    if (game._statusClsBlank) game._statusDocrt = false; // status repaints AFTER the map
    delete game._statusClsBlank;
    game.time_botl = false;
    // bot() publishes the live values: drop the status_hold() overrides BEFORE
    // taking the signature, or the poll's next _statusSig() mismatches this
    // one and invents a time_botl (T: advancing with no bot() in C).
    delete game._statusHold;
    game._shownMoves = game.moves || 1;
    if (game.u?.uhp !== -1)
        delete game._botlFrozen;
    const { near_capacity } = await import('./invent.js');
    game._curcap = near_capacity();
    if (game.flags?.time) game._pubSig = _statusSig();
    game._ttyCommit = { force: botlxForce, keepPhys: !!game._botlxKeepScreen };
    try {
        bot_snapshot(direct);
    } finally {
        delete game._ttyCommit;
    }
}

// C ref: botl.c timebot() — republish the move counter when only
// disp.time_botl is pending.
export function timebot_sync() {
    if (!game.time_botl) return;
    game.time_botl = false;
    game._shownMoves = game.moves || 1;
    /* timebot() flushes the tty status window too */
    if (game.flags?.time && game.u && !game._staleFrame && !game._botlFrozen
        && game.u.uhp !== -1 && !game._statusClsBlank) {
        game._ttyCommit = { force: false, timeOnly: true };
        try {
            game._botlLast = _renderStatus();
        } finally {
            delete game._ttyCommit;
        }
    }
}

// C ref: pline.c Norep(line, ...) — pline() with PLINE_NOREPEAT: the message is
// dropped when it is identical to gp.prevmsg, the last INDIVIDUAL message
// (game._prevmsg here), not the concatenated top row.
export async function Norep(msg) {
    if (game._prevmsg === msg) return;
    await update_topl(msg);
}

// C ref: pline.c:138 pline_mon(mtmp, ...) — the set_msg_xy(mtmp->mx, mtmp->my)
// half: the next message is about that monster's square, so accessiblemsg
// prefixes it with the direction ("(3south,4east): ").  Callers keep their
// own pline()/update_topl() call right after it.
export function set_msg_mon(mtmp) {
    if (mtmp && mtmp !== game.u)
        (game.a11y || (game.a11y = {})).msg_loc = { x: mtmp.mx, y: mtmp.my };
}

export async function update_topl(bp) {
    const ctx = {};
    await update_topl_core(bp, ctx);
    if (ctx.stop) await display_nhwindow_message();
}
// C ref: wintty.c tty_putstr(WIN_MESSAGE): putstr()/putmixed() reach
// update_topl() without vpline(), so gp.prevmsg and iflags.last_msg keep the
// last pline's values (pline.c:281-282).
export async function putstr_message(bp) {
    const { _prevmsg, last_msg } = game;
    await update_topl(bp);
    game._prevmsg = _prevmsg; game.last_msg = last_msg;
}
async function update_topl_core(bp, ctx) {
    if (game._pending_impossibles?.length) await flush_impossibles();
    bp = await a11y_location_prefix(bp);
    bp = vpline_clip(bp);
    if (msgtype_suppressed(bp)) return;
    ctx.stop = msgtype_is_stop(bp);
    // C ref: pline.c vpline():129 `strncpy(gp.prevmsg, line, BUFSZ)` — the LAST
    // INDIVIDUAL message, which is what Norep()'s dedup compares against.  It is
    // NOT gt.toplines: that holds the whole CONCATENATED top row, so a Norep
    // line that had another message merged in front of it would never dedup.
    game._prevmsg = bp;
    game.last_msg = 0; // C vpline(): PLNMSG_UNKNOWN after a new message.
    // C ref: pline.c vpline():266 — update_topl() is only ever reached THROUGH
    // vpline(), which flushes a pending vision recalc and then flush_screen()
    // (i.e. bot()); this port calls update_topl() directly at many of C's
    // pline() sites, so both happen here too, in that order.
    pline_vision_flush();
    if (game._noticeQueue?.length) await hooks.flushNotices();
    await botl_flush();
    _buildScreenOutput();
    const n0 = bp.length;
    const cur = game._pending_message || '';
    // C ref: win/tty/topl.c update_topl():257 `skip = (flags & (WIN_STOP |
    // WIN_NOSTOP)) == WIN_STOP` — after a --More-- dismissed with ESC the line
    // is still accumulated into gt.toplines but is neither drawn nor more()d.
    // The flag dies at the very next nhgetch (input.js), so this window is one
    // command long; an earlier attempt with a longer lifetime measured -172.
    // While the window is open, gt.toplines (game._toplines) keeps growing
    // with every suppressed message — it is the hidden append base, NOT the
    // frozen on-screen text (game._pending_message), which C only touches via
    // addtopl()/redotoplin(), both skipped while `skip` holds.  Using the
    // visible text here made a whole chain of skipped messages (amulet of
    // life saving's "The medallion crumbles to dust!" through the deferred
    // "You survived that attempt on your life.") overwrite the still-visible
    // "You feel much better!" instead of silently accumulating behind it.
    const hiddenCur = game._toplines || '';
    // C ref: topl.c update_topl():273-299.  `notdied` is assigned inside the
    // normal append test, so an ESC-stopped full topline short-circuits before
    // it ever compares against "You die".  In that case WIN_STOP survives and
    // tty_yn_function replaces the hidden death line directly with "Die?".
    // Only the short, one-line case reaches the comparison, clears STOP, and
    // redraws the death line for its own --More--.
    // `notdied` is only ASSIGNED when all three conditions ahead of the strncmp
    // hold, so every "You die" special case is gated on the same three.
    const dieTestReached = (game._toplin === TOPLIN_NEED_MORE || game._winStop)
        && hiddenCur
        && wrap_topl(hiddenCur).length === 1
        && n0 + hiddenCur.length + 3 < CO - 8;
    const isDeathMsg = dieTestReached && bp.startsWith('You die');
    const deathClearsStop = game._winStop && isDeathMsg;
    if (deathClearsStop) {
        game._winStop = false;
        game._toplin = 0;   // the skipped arm never more()s the pending line
        // The suppressed message was never actually acknowledged by a real
        // --More--, but C's own state has nothing resembling _toplinSoft to
        // leave dangling here either: clearing WIN_STOP/toplin without also
        // clearing this made the death message's softPending check below
        // see the STALE prior text as still "fresh", forcing a spurious
        // extra --More-- for it that consumed a keystroke C never needed.
        game._toplinSoft = null;
    }
    if (game._winStop) {
        // C updates gt.toplines even while WIN_STOP suppresses the redraw.
        // Keep the hidden text as the next append base: its final length is
        // observable when a later message (notably "You die...") decides
        // whether STOP gets cleared.  game._pending_message (the visible
        // line) is deliberately left untouched — see hiddenCur comment above.
        const skipped = !bp.startsWith('You die')
            && hiddenCur
            && n0 + hiddenCur.length + 3 < CO - 8
            ? `${hiddenCur}  ${bp}`
            : bp;
        if (skipped === bp) remember_topl();   /* not appended: new line */
        game._toplines = wrap_topl(skipped).join('\n');
        return;
    }
    // A line put there by pline() is equally unacknowledged (toplin ==
    // TOPLINE_NEED_MORE in C); see pline() for why that is tracked by text.
    // topl.c update_topl(): show_topl() draws no-history text without
    // setting gt.toplines. Page that text instead of appending to it.
    const softPending = !!cur && game._toplinSoft === cur;
    if ((game._toplin === TOPLIN_NEED_MORE || softPending)
        && hiddenCur
        && n0 + cur.length + 3 < CO - 8
        && !bp.startsWith('You die')) {
        note_topl_cells(cur + '  ' + bp, cur.length + 2);
        game._pending_message = cur + '  ' + bp;
        // Whatever got us into this branch, the merged text is now the fresh,
        // unacknowledged line — same as pline()'s equivalent append (which sets
        // this unconditionally); leaving it stale here missed the ^P case below.
        game._toplinSoft = game._pending_message;
        game._toplin = TOPLIN_NEED_MORE;
        game._yn_need_more = true;
        // C ref: topl.c gt.toplines — the persistent last-topline text (used by
        // Norep dedup), which is NOT blanked when the command prompt clears the
        // displayed message line.
        game._toplines = wrap_topl(game._pending_message).join('\n');
        set_topl_cursor(game._pending_message);
        return;
    }
    // C ref: topl.c update_topl():273 — `notdied` is ASSIGNED INSIDE the append
    // test above, so it stays non-zero whenever an earlier term short-circuits;
    // only a "You die" line that reached the strncmp makes it 0.
    const notdied = !((game._toplin === TOPLIN_NEED_MORE || softPending)
        && hiddenCur
                      && n0 + cur.length + 3 < CO - 8
                      && bp.startsWith('You die'));
    // A soft pline is just as unacknowledged as a hard topline in C.  The
    // distinction only prevents unrelated command handling from paging it;
    // when a second message cannot fit, update_topl() must page either form
    // before replacing it.
    if (game._toplin === TOPLIN_NEED_MORE || softPending) {
        await topl_more();
        // C ref: topl.c update_topl():297 `if (!notdied) cw->flags &= ~WIN_STOP,
        // skip = FALSE;` — it runs AFTER the more() above, so a "You die" line
        // also clears a WIN_STOP that this very more() just set by being
        // ESC-dismissed ("avoid suppressing mesg").  deathClearsStop above only
        // sees STOP that was already set on ENTRY, so it cannot cover this:
        // without the clear, the death line stayed hidden and tty_yn_function
        // put "Die? [yn] (n)" where C shows "You die...--More--" first
        // (bl040 step 1511).
        if (isDeathMsg) game._winStop = false;
    }
    // C ref: topl.c update_topl():299 `if (!notdied) cw->flags &= ~WIN_STOP` —
    // this runs AFTER the more() above, so ESC dismissing that very --More--
    // cannot suppress the death line: it is redrawn, and tty_yn_function's own
    // `toplin == NEED_MORE && !WIN_STOP` test then pages it before "Die?".
    // Without this, a wizard-mode death whose preceding --More-- was ESC'd lost
    // the whole "You die...--More--" frame and ran one keystroke ahead of C for
    // the rest of the session.
    if (!notdied) game._winStop = false;
    game._toplinStale = null; // a new line replaces any stale one (toplin EMPTY -> NEED_MORE)
    note_topl_cells(bp, 0);
    game._pending_message = bp;
    game._toplin = TOPLIN_NEED_MORE;
    remember_topl();
    game._toplines = wrap_topl(bp).join('\n');
    // pline() marks this same write _toplinSoft too (see pline() above);
    // update_topl() models the same underlying gt.toplines write and must
    // match, or a message written via this path (e.g. combat's emitU "The X
    // bites!") never registers as the still-fresh line doprev_message() (^P)
    // is allowed to redisplay.
    game._toplinSoft = bp;
    game._yn_need_more = true;
    set_topl_cursor(bp);
    // C ref: win/tty/topl.c redotoplin():139 — `if (ttyDisplay->cury && otoplin
    // != TOPLINE_SPECIAL_PROMPT) more()`.  A message that word-wrapped onto a
    // second row blocks on --More-- IMMEDIATELY; more() then blanks rows 0..cury
    // and leaves toplin == TOPLINE_EMPTY (topl.c:237-245).  Clearing
    // _pending_message is load-bearing: otherwise the next step redraws the
    // already-acknowledged line.
    if (topl_rows(bp).length > 1) {
        await topl_more();
        game._toplin = 0;
        game._toplinSoft = null;
        game._pending_message = '';
    }
}

// C ref: pline.c vpline():266-274 — every You_hear()/You_feel()/You_see() is a
// pline(), which runs vision_recalc() and flush_screen() (bot()/timebot()) before
// the message is drawn.
async function pline_flush() {
    pline_vision_flush();
    if (game._noticeQueue?.length) await hooks.flushNotices();
    await botl_flush();
}

// C ref: youprop.h Deaf = (HDeaf || EDeaf || u.uroleplay.deaf).  The port
// stores the timed intrinsic in u.uprops.HDeaf; worn/legacy sources land on
// u.uprops.EDeaf / u.uprops.Deaf / u.Deaf.
export { Deaf_hero };

// C ref: pline.c:436 You_hear() — nothing when (Deaf && !Unaware) or with
// acoustics off; otherwise "You barely hear " Underwater (u.uinwater), "You
// dream that you hear " while Unaware, else "You hear ".  `line` is the text
// after the prefix.
export async function You_hear(line, transform) {
    const unaware = Unaware();
    if ((Deaf_hero() && !unaware) || game.flags?.acoustics === false) return;
    const prefix = game.u?.uinwater ? 'You barely hear '
        : unaware ? 'You dream that you hear ' : 'You hear ';
    await transformed_topl(prefix + line, transform);
}

// C ref: pline.c:388 You_feel() — "You dream that you feel " while Unaware.
export async function You_feel(line, transform) {
    const message = (Unaware() ? 'You dream that you feel ' : 'You feel ') + line;
    await transformed_topl(message, transform);
}

// C ref: pline.c:455 You_see() — "You dream that you see " while Unaware,
// "You sense " while Blind, else "You see ".
export async function You_see(line, transform) {
    const message = (Unaware() ? 'You dream that you see '
        : Blind() ? 'You sense ' : 'You see ') + line;
    await transformed_topl(message, transform);
}

async function transformed_topl(message, transform) {
    const text = transform ? await transform(message) : message;
    await pline_flush();
    await update_topl(text);
}

// C ref: pline.c urgent_pline() + wintty.c tty_putstr(ATR_URGENT).  An urgent
// message is visible even when ESC dismissed an earlier --More--; tty clears
// that stopped topline before writing it.  WIN_NOSTOP is scoped to this one
// write so an ESC used for an immediate wrapped --More-- cannot suppress it.
export async function urgent_topl(bp) {
    if (game._winStop) {
        game._winStop = false;
        game._pending_message = '';
        game._toplin = 0;
        game._toplinSoft = null;
    }
    game._winNoStop = true;
    try {
        await update_topl(bp);
    } finally {
        game._winNoStop = false;
    }
}

// C ref: win/tty/topl.c topl_putsym() — a normal character is never placed at
// column CO-1 (79): when curx is already there, a newline is inserted first
// ("1 <= curx < CO; avoid CO").  This is a low-level terminal-cursor quirk
// independent of how the message text itself wraps onto the grid (that uses
// wrap_topl's word-wrap instead), so it needs its own simulation to get the
// physical cursor position right after printing a string that is an exact
// multiple of the screen width.  redotoplin()/more() always reset curx/cury
// to (0,0) before printing a fresh topline, so callers start there.
export function set_topl_cursor(text) {
    game.nhDisplay?.setCursor(...topl_cursor_after(text));
}

function topl_cursor_after(str) {
    let curx = 0, cury = 0;
    for (let i = 0; i < str.length; i++) {
        if (curx === CO - 1) { curx = 0; cury++; }
        curx++;
    }
    return [curx, cury];
}

// C ref: hacklib.c visctrl() — how a key is spelled inside an error message.
function visctrl_char(c) {
    let code = typeof c === 'number' ? c : c.charCodeAt(0);
    let out = '';
    if (code & 0x80) out += 'M-';
    code &= 0x7f;
    if (code < 0o40) out += '^' + String.fromCharCode(code | 0o100);
    else if (code === 0o177) out += '^?';
    else out += String.fromCharCode(code);
    return out;
}

// C ref: cmd.c yn_function() addcmdq arm, shared by y_n() and the prompts that
// read their own key (pager.js dowhatdoes, questpgr.js is_pure).  Pops CQ_REPEAT
// while #repeat replays, else CQ_CANNED.  Returns the answer, or null when
// nothing usable is queued and the player must be asked.  A non-key entry
// clears CQ_CANNED and answers ESC.  C sets `addcmdq = FALSE` once a queue
// entry answered, so the queued answer is NOT re-saved on CQ_REPEAT.
export async function yn_cmdq_answer(resp, def) {
    const { cmdq_pop, cmdq_clear } = await import('./invent.js');
    const { CQ_CANNED, CQ_REPEAT, CMDQ_KEY, CMDQ_USER_INPUT } = await import('./const.js');
    const cq = game.in_doagain ? cmdq_pop(CQ_REPEAT) : cmdq_pop(CQ_CANNED);
    if (!cq || cq.typ === CMDQ_USER_INPUT) return null;
    let res = '\x1b';
    if (cq.typ === CMDQ_KEY) res = typeof cq.key === 'number' ? String.fromCharCode(cq.key) : cq.key;
    else cmdq_clear(CQ_CANNED);
    // C ref: cmd.c yn_function():5565-5585 — "should not happen but cq.key
    // has been observed to not obey 'resp'" (a queued key whose letter was
    // re-assigned since it was queued, or a non-key queue entry answered
    // ESC): impossible() and answer `def ? def : ESC`.  The TEMP code around
    // it sets iflags.debug_fuzzer = fuzzer_impossible_continue while the
    // messages are printed, so tty more() returns at once (no --More--
    // key is read) and the report lines overwrite one another.
    // C tests the numeric char `res`: a NUL default cancels silently.
    if (resp && res && res !== '\0' && !resp.includes(res)) {
        const altres = (def && def !== '\0') ? def : '\x1b';
        if (!game.in_doagain || game.flags?.debug) {
            const iflags = game.iflags || (game.iflags = {});
            const fuzzing = iflags.debug_fuzzer;
            iflags.debug_fuzzer = 2; /* fuzzer_impossible_continue */
            try {
                await impossible(`yn_function() returned '${visctrl_char(res)}'; using '${visctrl_char(altres)}' instead`);
            } finally {
                iflags.debug_fuzzer = fuzzing;
            }
        }
        res = altres;
    }
    return res;
}

// C ref: cmd.c yn_function() tail `if (addcmdq) cmdq_add_key(CQ_REPEAT, res)`:
// remember a player-typed answer so ^A (do-again) replays it.
export async function yn_cmdq_save(res) {
    const { cmdq_add_key } = await import('./invent.js');
    const { CQ_REPEAT } = await import('./const.js');
    cmdq_add_key(CQ_REPEAT, res, true);
}

// C ref: hack.h `#define y_n(query) yn_function(query, ynchars, 'n', TRUE)` (and
// ynq/ynaq/nyaq/nyNaq/ynNaq): addcmdq defaults TRUE so a caller that is a plain
// C y_n()/ynq() needs no 4th argument.  A C call spelled with an explicit FALSE
// (paranoid_ynq's y/n arms, getobj's nyaq bypass) must pass false.
// C ref: topl.c tty_yn_function / hack.h y_n.  Render a yes/no prompt and read
// a valid response.  When a top-line message is still pending acknowledgment
// (needMore), show "--More--" first (capturing that as its own step) before the
// prompt.  resp lists the allowed letters (an embedded ESC marks hidden,
// always-acceptable choices); def is returned on space/return/ESC.
export async function y_n(query, resp = 'yn\x1b', def = 'n', addcmdq = true) {
    game.last_msg = 0; // cmd.c:5530 yn_function(): the last pline is clobbered
    // C ref: cmd.c yn_function(): `if (addcmdq && (cmdq = cmdq_pop()) != 0)` — a
    // queued key (herecmdmenu's canned 'y') answers without drawing the prompt.
    if (addcmdq) {
        const queued = await yn_cmdq_answer(resp, def);
        if (queued !== null) return queued;
        const res = await y_n(query, resp, def, false);
        await yn_cmdq_save(res);
        return res;
    }
    game.yn_number = 0;
    {
        /* cmd.c yn_function(): yn_function_menu() before win_yn_function() */
        const { yn_function_menu_ask } = await import('./invent.js');
        const menuRes = await yn_function_menu_ask(query, resp, def);
        if (menuRes !== null) return menuRes || '\x1b';
    }
    if (game._yn_need_more && (!game._winStop || game._winNoStop)) {
        await topl_more();
        // Acking a deferred --More-- is where a pending status redraw lands:
        // the --More-- frames still show the pre-done() line, this prompt's
        // frames show the current one.  (end.c: done() sets disp.botl at :1071
        // without calling bot(); the next real bot() is the one that pages.)
        delete game._botlFrozen;
    }
    // C ref: topl.c tty_yn_function() sends its prompt through custompline() ->
    // vpline(), which applies a pending vision recalc before anything is drawn.
    // That comes AFTER the more() above, so the --More-- frame still shows the
    // pre-recalc map (e.g. blindness just ended by make_blinded()).
    pline_vision_flush();
    game._yn_need_more = false;
    game._winStop = false;
    game._winNoStop = false;
    // Build the displayed prompt (hidden ESC-and-after choices are stripped).
    const shown = resp ? resp.split('\x1b')[0] : '';
    let prompt = query;
    if (resp) {
        prompt += ` [${shown}]`;
        // C ref: topl.c tty_yn_function():422 `if (def)` — def is a char, so
        // a NUL default is FALSY there and the " (c)" suffix is omitted.  A JS
        // '\0' is a truthy 1-char string (wizcmds.js wiz_flip_level passes one).
        if (def && def !== '\0') prompt += ` (${def})`;
    }
    const full = prompt + ' ';
    // C ref: topl.c tty_yn_function() — the prompt goes out through
    // custompline(SUPPRESS_HISTORY), whose tty_putstr remember_topl()s the old
    // topline; clean_up: then rewrites gt.toplines as prompt + answer text.
    remember_topl();
    /* custompline(SUPPRESS_HISTORY) -> show_topl(): gt.toplines stays "" while the prompt is up */
    game._toplines = '';
    game._prevmsg = full; /* custompline -> vpline copies the prompt to gp.prevmsg (pline.c:282) */
    let doprev = false;
    // C ref: topl.c tty_yn_function() clean_up: the history line ends with
    // "#%ld" yn_number for a count, else key2txt() of the answer.
    const answered = (r, txt = key2txt(typeof r === 'string' ? r.charCodeAt(0) : 0)) => {
        yn_prompt_history(full, txt);
        // C ref: topl.c tty_yn_function() clean_up: `if (wins[WIN_MESSAGE]->cury)
        // tty_clear_nhwindow(WIN_MESSAGE)` — a prompt that wrapped onto a second
        // row is erased once answered (a one-row prompt stays on screen).
        if (topl_cursor_after(full)[1] > 0) {
            game._pending_message = '';
            game._toplPromptMsg = null;
        }
        return r;
    };

    const disp = game?.nhDisplay;
    for (;;) {
        // C ref: topl.c tty_yn_function() ^P arm — while `doprev` the top line
        // holds a recalled message rather than the prompt.
        const shownMsg = doprev ? (game._pending_message || '') : full;
        if (!doprev) {
            game._pending_message = full.trimEnd();
            game._toplPromptMsg = game._pending_message;
            game._toplPromptFull = full;
        }
        await flush_screen(1);
        game._modal_screen = 'topl';
        if (disp?.setCursor) {
            const [curx, cury] = topl_cursor_after(shownMsg);
            disp.setCursor(curx, cury);
        }
        const c = await nhgetch();
        delete game._modal_screen;
        const ch = String.fromCharCode(c);
        if (resp != null && c === 16) {
            const { doprev_message } = await import('./cmd.js');
            if (String(game.iflags?.prevmsg_window ?? 's')[0].toLowerCase() !== 's') {
                await doprev_message();
                const h = msghist();
                game._pending_message = full.trimEnd();
                h.maxcol = h.maxrow;
            } else {
                if (!doprev) {
                    game._toplResidue = hard_wrap_topl(full).slice(1);
                    await doprev_message(); /* need two initially */
                }
                await doprev_message();
                doprev = true;
            }
            continue;
        } else if (resp != null && doprev) {
            /* BUG[?] in C too: the key that ends the recall is discarded */
            const h = msghist();
            h.maxcol = h.maxrow;
            doprev = false;
            game._toplResidue = null;
            game._pending_message = full.trimEnd();
            game._toplin = 0;
            game._toplinSoft = null;
            continue;
        }
        // C ref: topl.c tty_yn_function() resp == NULL — any single character
        // is accepted and returned as typed (ESC/space/return included).
        if (resp == null) {
            game._toplin = 0;
            return answered(ch);
        }
        // quitchars (space/return/ESC) -> default.  C ref: topl.c
        // tty_yn_function clean_up: the answered prompt text is left on the
        // top line as-is (only gt.toplines' history bookkeeping is updated,
        // never redrawn/cleared) — the message only disappears when a later
        // pline() overwrites it.  toplin still leaves NEED_MORE so a message
        // printed right after the prompt (e.g. savelife's "OK, so you don't
        // die.") starts a fresh line rather than appending after a phantom
        // "  " separator.
        // C ref: win/tty/topl.c tty_yn_function():463 — ESC is NOT just another
        // quitchar: it answers 'q' when the response set offers one, else 'n',
        // and only then falls back to the default.  Treating it as the default
        // made ESC at "eat it? [ynq] (n)" answer 'n', which falls through to the
        // inventory-eat prompt C never shows.
        if (c === 27) {
            game._toplin = 0;
            return answered(resp.includes('q') ? 'q' : resp.includes('n') ? 'n' : def);
        }
        if (c === 32 || c === 13 || c === 10) {
            game._toplin = 0;
            return answered(def);
        }
        // C ref: topl.c tty_yn_function() — "normally we force lowercase, but if any
        // uppercase letters are present in the allowed response, preserve case"
        // (checked on the whole resp, hidden choices included).  invent.c dotypeinv()
        // offers B/U/C/X/P that way.
        const preserve_case = /[A-Z]/.test(resp);
        const lc = preserve_case ? ch : ch.toLowerCase();
        // C ref: topl.c tty_yn_function():495-545 -- when '#' is an allowed
        // response, '#' or a digit starts a count: the typed digits echo after
        // the prompt until a non-digit ends the number (0 answers 'n', ESC or
        // a stray key abandons it and re-prompts).  The count lands in
        // yn_number, which askchain() uses to split a stack.
        const digit_ok = resp.includes('#') && c >= 48 && c <= 57;
        if (!resp.includes(lc) && !digit_ok) continue;
        if (lc === '#' || digit_ok) {
            let n_len = 1, value = 0, abort = false;
            let typed = '#';
            if (lc !== '#') { typed += ch; n_len++; value = c - 48; }
            const echo = async () => {
                game._pending_message = full + typed;
                await flush_screen(1);
                if (disp?.setCursor) {
                    const [curx, cury] = topl_cursor_after(full + typed);
                    disp.setCursor(curx, cury);
                }
            };
            let z;
            do {
                await echo();
                game._modal_screen = 'topl';
                z = await nhgetch();
                delete game._modal_screen;
                if (z >= 48 && z <= 57) {
                    value = value * 10 + (z - 48);
                    typed += String.fromCharCode(z); n_len++;
                } else if (z === 121 /* y */ || (z === 89 && !preserve_case) || z === 27 || z === 32 || z === 13 || z === 10) {
                    if (z === 27) value = -1;   /* abort */
                    z = 10;                     /* break */
                } else if (z === 8 || z === 127) {
                    if (n_len <= 1) { value = -1; break; }
                    value = Math.trunc(value / 10);
                    typed = typed.slice(0, -1); n_len--;
                } else {
                    value = -1; abort = true;   /* abort */
                    break;
                }
            } while (z !== 10);
            if (value > 0) {
                game.yn_number = value;
                game._toplin = 0;
                return answered('#', `#${value}`);
            }
            if (value === 0 && !abort) {
                game._toplin = 0;
                return answered('n');           /* 0 => "no" */
            }
            /* remove number from top line, then try again */
            game._pending_message = full.trimEnd();
            continue;
        }
        game._toplin = 0;
        return answered(lc);
    }
}

// ==========================================================================
// INERT PORT — display.c's GLYPH layer.
//
// Nothing above this line calls anything below it, and nothing below it
// mutates state the live path reads.  Two representations coexist on purpose:
//
//   * the live path (newsym/feel_location/show_glyph_cell above) keeps map
//     memory as a CHARACTER descriptor in `loc.remembered_glyph` plus the
//     `loc.invisMon` flag, and paints through show_glyph_cell();
//   * display.c works in NUMERIC glyphs (rm.h `struct rm.glyph`, an index into
//     display.h's glyph_offsets enum).  The ports below read and write that as
//     `loc.glyph`, a field the live path never touches, and buffer through the
//     gg.gbuf third screen declared here.
//
// Wiring means migrating both readers, not aliasing the two fields.
//
// The display.h glyph offsets and the defsym.h S_* indices are duplicated here
// rather than imported: js/symbols.js owns the S_* enum but pulls in
// js/options.js, which imports THIS file (js/options.js:24), so a static import
// would close the cycle display -> symbols -> options -> display and reorder
// module evaluation for every screen.  glyphmap[]'s real C home is display.c
// (display.c:1673), so this file is its owner.
// ==========================================================================

// C ref: sym.h enum cmap_symbols (defsym.h PCHAR_S_ENUM).  S_stone..S_trwall
// are already declared above (display.js:465); these are the rest.
const S_ndoor = 12, S_vodoor = 13, S_hodoor = 14, S_vcdoor = 15,
      S_hcdoor = 16, S_bars = 17, S_tree = 18, S_room = 19, S_darkroom = 20,
      S_engroom = 21, S_corr = 22, S_litcorr = 23, S_engrcorr = 24,
      S_upstair = 25, S_dnstair = 26, S_upladder = 27, S_dnladder = 28,
      S_brupstair = 29, S_brdnstair = 30, S_brupladder = 31,
      S_brdnladder = 32, S_altar = 33, S_grave = 34, S_throne = 35,
      S_sink = 36, S_fountain = 37, S_pool = 38, S_ice = 39, S_lava = 40,
      S_lavawall = 41, S_vodbridge = 42, S_hodbridge = 43, S_vcdbridge = 44,
      S_hcdbridge = 45, S_air = 46, S_cloud = 47, S_water = 48,
      S_arrow_trap = 49, S_polymorph_trap = 70,
      S_vbeam = 74, S_digbeam = 78,
      S_ss1 = 82, S_ss2 = 83, S_ss3 = 84, S_ss4 = 85, S_goodpos = 87,
      S_sw_tl = 88, S_sw_tc = 89, S_sw_tr = 90, S_sw_ml = 91, S_sw_mr = 92,
      S_sw_bl = 93, S_sw_bc = 94, S_sw_br = 95,
      S_expl_tl = 96, S_expl_br = 104, MAXPCHARS = 105;

// C ref: hack.h:1080 SYM_OFF_*.  MAXOCLASSES (objclass.h) == 18,
// MAXMCLASSES (sym.h) == 61, WARNCOUNT == 6 (declared above), MAXOTHER == 6.
const MAXMCLASSES_D = 61, MAXOCLASSES_D = 18, MAXOTHER_D = 6;
const SYM_OFF_P = 0;
const SYM_OFF_O = SYM_OFF_P + MAXPCHARS;
const SYM_OFF_M = SYM_OFF_O + MAXOCLASSES_D;
const SYM_OFF_W = SYM_OFF_M + MAXMCLASSES_D;
const SYM_OFF_X = SYM_OFF_W + WARNCOUNT;
// C ref: sym.h:111 enum other_syms — MAXOTHER == 6.
const SYM_NOTHING = 0, SYM_UNEXPLORED = 1, SYM_BOULDER = 2,
      SYM_INVISIBLE = 3, SYM_PET_OVERRIDE = 4, SYM_HERO_OVERRIDE = 5;

// C ref: sym.h:101 is_cmap_wall / :102 is_cmap_room / :104 is_cmap_furniture.
function is_cmap_wall(i) { return i >= S_stone && i <= S_trwall; }
function is_cmap_room(i) { return i >= S_room && i <= S_darkroom; }
function is_cmap_furniture(i) { return i >= S_upstair && i <= S_fountain; }
// C ref: sym.h:96 DARKROOMSYM.
function DARKROOMSYM() { return Is_rogue_level(game.u?.uz) ? S_stone : S_darkroom; }

// C ref: display.h:359 NUM_ZAP, :236 SHIELD_COUNT, :238 BACKTRACK.
const NUM_ZAP = 8, SHIELD_COUNT = 21, BACKTRACK = -1;
// C ref: display.h:225 tmp_at() control calls.
const DISP_BEAM = -1, DISP_ALL = -2, DISP_TETHER = -3, DISP_FLASH = -4,
      DISP_ALWAYS = -5, DISP_CHANGE = -6, DISP_END = -7, DISP_FREEMEM = -8;
// C ref: display.h:991 MG_FLAG_* and :995 MG_* glyph_map flags.
const MG_FLAG_NOOVERRIDE = 0x01;
const MG_HERO = 0x00001, MG_CORPSE = 0x00002, MG_INVIS = 0x00004,
      MG_DETECT = 0x00008, MG_PET = 0x00010, MG_RIDDEN = 0x00020,
      MG_STATUE = 0x00040, MG_OBJPILE = 0x00080, MG_BW_LAVA = 0x00100,
      MG_BW_ICE = 0x00200, MG_BW_SINK = 0x00200, MG_BW_ENGR = 0x00200,
      MG_NOTHING = 0x00400, MG_UNEXPL = 0x00800, MG_MALE = 0x01000,
      MG_FEMALE = 0x02000;
// C ref: display.h:262 gender codes used for the glyph offsets (attrib.h).
const MALE_D = 0, FEMALE_D = 1;
// C ref: display.h:271 altar_types / :318 level_walls / :304 explosion_types.
const altar_unaligned = 0, altar_chaotic = 1, altar_neutral = 2,
      altar_lawful = 3, altar_other = 4;
const main_walls = 0, mines_walls = 1, gehennom_walls = 2, knox_walls = 3,
      sokoban_walls = 4;
const EXPL_DARK = 0, EXPL_NOXIOUS = 1, EXPL_MUDDY = 2, EXPL_WET = 3,
      EXPL_MAGICAL = 4, EXPL_FIERY = 5, EXPL_FROSTY = 6, EXPL_MAX = 7;
// C ref: display.h:281 zap_colors, :296 explode_colors, :266 altar_colors —
// USE_GENERAL_ALTAR_COLORS is not defined, so three of the five are CLR_GRAY.
const zapcolors = [
    CLR_BRIGHT_BLUE /* HI_ZAP missile */, CLR_ORANGE, CLR_WHITE,
    CLR_BRIGHT_BLUE /* HI_ZAP sleep */, CLR_BLACK, CLR_WHITE,
    CLR_GREEN, CLR_YELLOW,
];
const altarcolors = [CLR_RED, CLR_GRAY, CLR_GRAY, CLR_GRAY, CLR_BRIGHT_MAGENTA];
const explodecolors = [
    CLR_BLACK, CLR_GREEN, CLR_BROWN, CLR_BLUE, CLR_MAGENTA, CLR_ORANGE,
    CLR_WHITE,
];
// C ref: display.c:2677 wallcolors[] — the default init matches
// defsyms[S_vwall + n].color for all five regions; a symset's
// `G_<wall>_<region>: /col` lines are what make them differ.
const wallcolors = [CLR_GRAY, CLR_GRAY, CLR_GRAY, CLR_GRAY, CLR_GRAY];

// C ref: display.h:497 enum glyph_offsets — evaluated in the enum's own order.
// objclass.h NUM_OBJECTS == objects.length (481).  A literal, not the array
// length: js/mkobj.js sits on the far side of an import cycle from this file, so
// reading objects.length while this module body runs hits the TDZ.  js/disprng.js
// hardcodes NUMMONS for the same reason.
const NUM_OBJECTS_D = 481;
const FIRST_OBJECT_D = MAXOCLASSES_D;   // objects.h MARKER(FIRST_OBJECT, ...)
const GLYPH_MON_OFF = 0;
const GLYPH_MON_MALE_OFF = GLYPH_MON_OFF;
const GLYPH_MON_FEM_OFF = NUMMONS + GLYPH_MON_MALE_OFF;
const GLYPH_PET_OFF = NUMMONS + GLYPH_MON_FEM_OFF;
const GLYPH_PET_MALE_OFF = GLYPH_PET_OFF;
const GLYPH_PET_FEM_OFF = NUMMONS + GLYPH_PET_MALE_OFF;
const GLYPH_INVIS_OFF = NUMMONS + GLYPH_PET_FEM_OFF;
const GLYPH_DETECT_OFF = 1 + GLYPH_INVIS_OFF;
const GLYPH_DETECT_MALE_OFF = GLYPH_DETECT_OFF;
const GLYPH_DETECT_FEM_OFF = NUMMONS + GLYPH_DETECT_MALE_OFF;
const GLYPH_BODY_OFF = NUMMONS + GLYPH_DETECT_FEM_OFF;
const GLYPH_RIDDEN_OFF = NUMMONS + GLYPH_BODY_OFF;
const GLYPH_RIDDEN_MALE_OFF = GLYPH_RIDDEN_OFF;
const GLYPH_RIDDEN_FEM_OFF = NUMMONS + GLYPH_RIDDEN_MALE_OFF;
const GLYPH_OBJ_OFF = NUMMONS + GLYPH_RIDDEN_FEM_OFF;
const GLYPH_CMAP_OFF = NUM_OBJECTS_D + GLYPH_OBJ_OFF;
const GLYPH_CMAP_STONE_OFF = GLYPH_CMAP_OFF;
const GLYPH_CMAP_MAIN_OFF = 1 + GLYPH_CMAP_STONE_OFF;
const GLYPH_CMAP_MINES_OFF = ((S_trwall - S_vwall) + 1) + GLYPH_CMAP_MAIN_OFF;
const GLYPH_CMAP_GEH_OFF = ((S_trwall - S_vwall) + 1) + GLYPH_CMAP_MINES_OFF;
const GLYPH_CMAP_KNOX_OFF = ((S_trwall - S_vwall) + 1) + GLYPH_CMAP_GEH_OFF;
const GLYPH_CMAP_SOKO_OFF = ((S_trwall - S_vwall) + 1) + GLYPH_CMAP_KNOX_OFF;
const GLYPH_CMAP_A_OFF = ((S_trwall - S_vwall) + 1) + GLYPH_CMAP_SOKO_OFF;
const GLYPH_ALTAR_OFF = ((S_brdnladder - S_ndoor) + 1) + GLYPH_CMAP_A_OFF;
const GLYPH_CMAP_B_OFF = 5 + GLYPH_ALTAR_OFF;
const GLYPH_ZAP_OFF = (S_arrow_trap + MAXTCHARS - S_grave) + GLYPH_CMAP_B_OFF;
const GLYPH_CMAP_C_OFF = (NUM_ZAP << 2) + GLYPH_ZAP_OFF;
const GLYPH_SWALLOW_OFF = ((S_goodpos - S_digbeam) + 1) + GLYPH_CMAP_C_OFF;
const GLYPH_EXPLODE_OFF = (NUMMONS << 3) + GLYPH_SWALLOW_OFF;
const GLYPH_EXPLODE_DARK_OFF = GLYPH_EXPLODE_OFF;
const GLYPH_EXPLODE_NOXIOUS_OFF = MAXEXPCHARS + GLYPH_EXPLODE_DARK_OFF;
const GLYPH_EXPLODE_MUDDY_OFF = MAXEXPCHARS + GLYPH_EXPLODE_NOXIOUS_OFF;
const GLYPH_EXPLODE_WET_OFF = MAXEXPCHARS + GLYPH_EXPLODE_MUDDY_OFF;
const GLYPH_EXPLODE_MAGICAL_OFF = MAXEXPCHARS + GLYPH_EXPLODE_WET_OFF;
const GLYPH_EXPLODE_FIERY_OFF = MAXEXPCHARS + GLYPH_EXPLODE_MAGICAL_OFF;
const GLYPH_EXPLODE_FROSTY_OFF = MAXEXPCHARS + GLYPH_EXPLODE_FIERY_OFF;
const GLYPH_WARNING_OFF = MAXEXPCHARS + GLYPH_EXPLODE_FROSTY_OFF;
const GLYPH_STATUE_OFF = WARNCOUNT + GLYPH_WARNING_OFF;
const GLYPH_STATUE_MALE_OFF = GLYPH_STATUE_OFF;
const GLYPH_STATUE_FEM_OFF = NUMMONS + GLYPH_STATUE_MALE_OFF;
const GLYPH_PILETOP_OFF = NUMMONS + GLYPH_STATUE_FEM_OFF;
const GLYPH_OBJ_PILETOP_OFF = GLYPH_PILETOP_OFF;
const GLYPH_BODY_PILETOP_OFF = NUM_OBJECTS_D + GLYPH_OBJ_PILETOP_OFF;
const GLYPH_STATUE_MALE_PILETOP_OFF = NUMMONS + GLYPH_BODY_PILETOP_OFF;
const GLYPH_STATUE_FEM_PILETOP_OFF = NUMMONS + GLYPH_STATUE_MALE_PILETOP_OFF;
const GLYPH_UNEXPLORED_OFF = NUMMONS + GLYPH_STATUE_FEM_PILETOP_OFF;
const GLYPH_NOTHING_OFF = GLYPH_UNEXPLORED_OFF + 1;
const MAX_GLYPH = GLYPH_NOTHING_OFF + 1;
const GLYPH_INVISIBLE = GLYPH_INVIS_OFF;
const GLYPH_UNEXPLORED = GLYPH_UNEXPLORED_OFF;
const GLYPH_NOTHING = GLYPH_NOTHING_OFF;
export { GLYPH_INVISIBLE, GLYPH_UNEXPLORED, GLYPH_NOTHING };
const NO_GLYPH = MAX_GLYPH;
// C ref: display.h:970 GLYPH_TRAP_OFF.
const GLYPH_TRAP_OFF = GLYPH_CMAP_B_OFF + (S_arrow_trap - S_grave);

// ── display.h glyph constructors ─────────────────────────────────────────
// C ref: display.h:597 cmap_walls_to_glyph — the wall glyph range varies by
// dungeon branch, in exactly this priority order.
function cmap_walls_to_glyph(cmap_idx) {
    const uz = game.u?.uz;
    return (cmap_idx - S_vwall)
        + (In_mines(uz) ? GLYPH_CMAP_MINES_OFF
           : In_hell(uz) ? GLYPH_CMAP_GEH_OFF
             : Is_knox_level(uz) ? GLYPH_CMAP_KNOX_OFF
               : In_sokoban(uz) ? GLYPH_CMAP_SOKO_OFF
                 : GLYPH_CMAP_MAIN_OFF);
}
// C ref: display.h:610 cmap_D0walls_to_glyph.
function cmap_D0walls_to_glyph(cmap_idx) {
    return cmap_idx - S_vwall + GLYPH_CMAP_MAIN_OFF;
}
function cmap_a_to_glyph(cmap_idx) { return (cmap_idx - S_ndoor) + GLYPH_CMAP_A_OFF; }
function cmap_b_to_glyph(cmap_idx) { return (cmap_idx - S_grave) + GLYPH_CMAP_B_OFF; }
function cmap_c_to_glyph(cmap_idx) { return (cmap_idx - S_digbeam) + GLYPH_CMAP_C_OFF; }
// C ref: display.h:568 altar_to_glyph(amsk) — unaligned is the fallthrough.
function altar_to_glyph(amsk) {
    return ((amsk & AM_SANCTUM) === AM_SANCTUM) ? (GLYPH_ALTAR_OFF + altar_other)
        : ((amsk & AM_MASK) === AM_LAWFUL) ? (GLYPH_ALTAR_OFF + altar_lawful)
          : ((amsk & AM_MASK) === AM_NEUTRAL) ? (GLYPH_ALTAR_OFF + altar_neutral)
            : ((amsk & AM_MASK) === AM_CHAOTIC) ? (GLYPH_ALTAR_OFF + altar_chaotic)
              : (GLYPH_ALTAR_OFF + altar_unaligned);
}
// C ref: display.h:622 cmap_to_glyph(cmap_idx).
export function cmap_to_glyph(cmap_idx) {
    return (cmap_idx === S_stone) ? GLYPH_CMAP_STONE_OFF
        : (cmap_idx <= S_trwall) ? cmap_walls_to_glyph(cmap_idx)
          : (cmap_idx < S_altar) ? cmap_a_to_glyph(cmap_idx)
            : (cmap_idx === S_altar) ? altar_to_glyph(AM_NEUTRAL)
              : (cmap_idx < S_arrow_trap + MAXTCHARS) ? cmap_b_to_glyph(cmap_idx)
                : (cmap_idx <= S_goodpos) ? cmap_c_to_glyph(cmap_idx)
                  : NO_GLYPH;
}
// C ref: rm.h:497 trap_to_defsym(t) + display.h:632 trap_to_glyph(trap).
function trap_to_defsym(t) { return S_arrow_trap + t - 1; }
function trap_to_glyph(trap) { return cmap_to_glyph(trap_to_defsym(trap.ttyp | 0)); }
// C ref: engrave.h:47 engraving_to_defsym(ep) + display.h:635.
function engraving_to_defsym(ep) {
    return (game.level?.at(ep.engr_x ?? ep.x, ep.engr_y ?? ep.y)?.typ === CORR)
        ? S_engrcorr : S_engroom;
}
function engraving_to_glyph(ep) { return cmap_to_glyph(engraving_to_defsym(ep)); }
export { trap_to_glyph, engraving_to_glyph };
// C ref: display.h:640..659 *num_to_glyph(mnum, gnd).
function monnum_to_glyph(mnum, gnd) {
    return mnum + ((gnd === MALE_D) ? GLYPH_MON_MALE_OFF : GLYPH_MON_FEM_OFF);
}
function detected_monnum_to_glyph(mnum, gnd) {
    return mnum + ((gnd === MALE_D) ? GLYPH_DETECT_MALE_OFF : GLYPH_DETECT_FEM_OFF);
}
function ridden_monnum_to_glyph(mnum, gnd) {
    return mnum + ((gnd === MALE_D) ? GLYPH_RIDDEN_MALE_OFF : GLYPH_RIDDEN_FEM_OFF);
}
function petnum_to_glyph(mnum, gnd) {
    return mnum + ((gnd === MALE_D) ? GLYPH_PET_MALE_OFF : GLYPH_PET_FEM_OFF);
}
function warning_to_glyph(mwarnlev) { return mwarnlev + GLYPH_WARNING_OFF; }
// C ref: mon.c monsndx(ptr) — this port stores the mons[] index on the permonst
// row itself (js/mon.js:1700 `monsndx(ptr) = ptr?.pmidx`).
function monsndx_d(ptr) { return ptr?.mod_like ?? ptr?.pmidx ?? -1; }
// C ref: display.h:196 what_mon(mon, rng) — a hallucinating hero sees a fresh
// random species on EVERY draw.  DISPLAY rng (js/disprng.js), not the core one.
function what_mon(mnum) { return Hallucination_u() ? random_monster() : mnum; }
// C ref: display.h:195 what_obj(obj, rng).
function what_obj(otyp) { return Hallucination_u() ? random_object(NUM_OBJECTS_D) : otyp; }
// C ref: display.h:554..565 mon_to_glyph and friends.
function mon_to_glyph(mon) {
    return what_mon(monsndx_d(mon.data))
        + ((!mon.female) ? GLYPH_MON_MALE_OFF : GLYPH_MON_FEM_OFF);
}
// C ref: pickup.c query_objlist() `mon_to_glyph(&gy.youmonst, rn2_on_display_rng)`
// for the engulfed-hero menu row: one random-species display-RNG draw while
// Hallucinating (the tty menu never shows the glyph, only the draw matters).
export function youmonst_menu_glyph() {
    const u = game.u || {};
    return what_mon(u.umonnum | 0) + (!Ugender() ? GLYPH_MON_MALE_OFF : GLYPH_MON_FEM_OFF);
}
// C ref: pager.c lookat() `glyph == mon_to_glyph(u.ustuck, rn2_on_display_rng)`:
// the glyph value itself is only compared; the observable side effect is the
// one display-RNG draw what_mon() takes while Hallucinating.
export function mon_to_glyph_pub(mon) { return mon_to_glyph(mon); }
function detected_mon_to_glyph(mon) {
    return what_mon(monsndx_d(mon.data))
        + ((!mon.female) ? GLYPH_DETECT_MALE_OFF : GLYPH_DETECT_FEM_OFF);
}
function ridden_mon_to_glyph(mon) {
    return what_mon(monsndx_d(mon.data))
        + ((!mon.female) ? GLYPH_RIDDEN_MALE_OFF : GLYPH_RIDDEN_FEM_OFF);
}
function pet_to_glyph(mon) {
    return what_mon(monsndx_d(mon.data))
        + ((!mon.female) ? GLYPH_PET_MALE_OFF : GLYPH_PET_FEM_OFF);
}
// C ref: display.h:933 random_obj_to_glyph(rng) — go.otg_temp exists only to
// keep the random_object() draw ahead of the random_monster() one.
function random_obj_to_glyph() {
    const otg_temp = random_object(NUM_OBJECTS_D);
    return (otg_temp === CORPSE_OTYP) ? (random_monster() + GLYPH_BODY_OFF)
                                      : (otg_temp + GLYPH_OBJ_OFF);
}
// C ref: display.h:937..945 corpse_to_glyph / generic_obj_to_glyph /
// normal_obj_to_glyph; :949 statue_to_glyph; :963 obj_to_glyph.
function corpse_to_glyph(obj) {
    return (monster_by_pmidx(obj.corpsenm)?.mod_like ?? obj.corpsenm)
        + (obj_is_piletop(obj) ? GLYPH_BODY_PILETOP_OFF : GLYPH_BODY_OFF);
}
function generic_obj_to_glyph(obj) {
    return obj.oclass + (obj_is_piletop(obj) ? GLYPH_OBJ_PILETOP_OFF : GLYPH_OBJ_OFF);
}
function normal_obj_to_glyph(obj) {
    return (objects[obj.otyp]?.mod_like ?? obj.otyp)
        + (obj_is_piletop(obj) ? GLYPH_OBJ_PILETOP_OFF : GLYPH_OBJ_OFF);
}
const CORPSTAT_GENDER = 0x03, CORPSTAT_FEMALE = 1; // hack.h:1190/1198
function statue_to_glyph(obj) {
    if (Hallucination_u())
        return random_monster()
            + ((!rn2_on_display_rng(2)) ? GLYPH_MON_MALE_OFF : GLYPH_MON_FEM_OFF);
    const pm = monster_by_pmidx(obj.corpsenm)?.mod_like ?? obj.corpsenm;
    return pm + statue_glyph_offset(obj);
}
function statue_glyph_offset(obj) {
    const pile = obj_is_piletop(obj);
    return (obj.spe & CORPSTAT_GENDER) === CORPSTAT_FEMALE
        ? (pile ? GLYPH_STATUE_FEM_PILETOP_OFF : GLYPH_STATUE_FEM_OFF)
        : (pile ? GLYPH_STATUE_MALE_PILETOP_OFF : GLYPH_STATUE_MALE_OFF);
}
// obj_to_glyph() for an object the hero sees as it is (no Hallucination draw).
export function seen_obj_to_glyph(obj) {
    return obj.otyp === STATUE_OTYP ? obj.corpsenm + statue_glyph_offset(obj)
        : ordinary_obj_to_glyph(obj);
}
// C ref: display.c display_monster() — a mimic's disguise is remembered as the
// object (map_object) or furniture (cmap) glyph it shows.
function mimic_glyph(mon, mg) {
    if ((mg.mem || mg).glyph != null) return (mg.mem || mg).glyph;
    // C display_monster(): map_object() of a zeroobj with the disguise's
    // otyp and corpsenm
    return M_AP_TYPE(mon) === M_AP_OBJECT
        ? obj_to_glyph({ otyp: mon.mappearance | 0, oclass: 0, quan: 1, corpsenm: mimic_obj_corpsenm(mon) })
        : cmap_to_glyph(mon.mappearance | 0);
}
export function obj_to_glyph(obj) {
    return (obj.otyp === STATUE_OTYP) ? statue_to_glyph(obj)
        : Hallucination_u() ? random_obj_to_glyph()
        : ordinary_obj_to_glyph(obj);
}
function ordinary_obj_to_glyph(obj) {
    return (obj.otyp === CORPSE_OTYP) ? corpse_to_glyph(obj)
        : obj_is_generic(obj) ? generic_obj_to_glyph(obj)
        : normal_obj_to_glyph(obj);
}
// C ref: display.h glyph_is_*() / glyph_to_*(). Each entry is
// [first glyph, count, shared parts, property holding the offset].
function gendered_glyph_ranges(male, kind, extra) {
    return [male, male + NUMMONS].map((off, i) => [off, NUMMONS, { kind, female: !!i, ...extra }, 'pm']);
}
function pile_glyph_ranges(single, stacked, kind, count, index) {
    return [single, stacked].map((off, i) => [off, count, { kind, pile: !!i }, index]);
}
const GLYPH_RANGES = [
    ...[
        [GLYPH_MON_MALE_OFF, 'normal'],
        [GLYPH_PET_MALE_OFF, 'pet'],
        [GLYPH_DETECT_MALE_OFF, 'detected'],
        [GLYPH_RIDDEN_MALE_OFF, 'ridden'],
    ].flatMap(([male, presentation]) => gendered_glyph_ranges(male, 'monster', { presentation })),
    ...gendered_glyph_ranges(GLYPH_STATUE_MALE_OFF, 'statue', { pile: false }),
    ...gendered_glyph_ranges(GLYPH_STATUE_MALE_PILETOP_OFF, 'statue', { pile: true }),
    ...pile_glyph_ranges(GLYPH_BODY_OFF, GLYPH_BODY_PILETOP_OFF, 'corpse', NUMMONS, 'pm'),
    ...pile_glyph_ranges(GLYPH_OBJ_OFF, GLYPH_OBJ_PILETOP_OFF, 'object', NUM_OBJECTS_D, 'otyp'),
    [GLYPH_INVISIBLE, 1, { kind: 'invisible' }],
    [GLYPH_WARNING_OFF, WARNCOUNT, { kind: 'warning' }, 'level'],
    [GLYPH_NOTHING, 1, { kind: 'nothing' }],
];
// Wall glyphs come in one set per branch look (display.h cmap_walls_to_glyph).
const WALL_SETS = [GLYPH_CMAP_MAIN_OFF, GLYPH_CMAP_MINES_OFF, GLYPH_CMAP_GEH_OFF,
    GLYPH_CMAP_KNOX_OFF, GLYPH_CMAP_SOKO_OFF];
export function glyph_parts(glyph) {
    if (glyph == null || glyph === GLYPH_UNEXPLORED) return { kind: 'unexplored' };
    if (glyph >= GLYPH_CMAP_STONE_OFF && glyph < GLYPH_ZAP_OFF) {
        const cmap = glyph_to_cmap(glyph);
        const wallSet = is_cmap_wall(cmap) && cmap !== S_stone
            ? WALL_SETS.findLastIndex((off) => glyph >= off) : null;
        const altar = cmap === S_altar ? glyph - GLYPH_ALTAR_OFF : null;
        return { kind: 'cmap', cmap, wallSet, altar };
    }
    for (const [first, count, parts, index] of GLYPH_RANGES)
        if (glyph >= first && glyph < first + count) return index ? { ...parts, [index]: glyph - first } : { ...parts };
    return { kind: 'unexplored' };
}
export function glyph_from_parts(p) {
    if (p.kind === 'unexplored') return undefined;
    if (p.kind === 'cmap') {
        if (p.wallSet != null) return WALL_SETS[p.wallSet] + p.cmap - S_vwall;
        return p.cmap === S_altar ? GLYPH_ALTAR_OFF + (p.altar ?? altar_unaligned) : cmap_to_glyph(p.cmap);
    }
    const [first, , , index] = GLYPH_RANGES.find(([, , parts]) =>
        Object.entries(parts).every(([k, v]) => p[k] === v));
    return first + (index ? p[index] : 0);
}

// The cell this port remembers for a glyph at <x,y>: what the live path
// would have stored when it mapped that glyph there (Livesnap import).
const CMAP_TERRAIN_FLAGS = {
    [S_ndoor]: { doormask: D_NODOOR }, [S_vodoor]: { doormask: D_ISOPEN },
    [S_hodoor]: { doormask: D_ISOPEN, horizontal: true },
    [S_vcdoor]: { doormask: D_CLOSED }, [S_hcdoor]: { doormask: D_CLOSED, horizontal: true },
    [S_upladder]: { ladder: 1 }, [S_dnladder]: { ladder: LA_DOWN },
};
export function remembered_cell(glyph, x, y, p = glyph_parts(glyph)) {
    const cell = (g, extra) => ({ ch: g.ch, color: g.color, decgfx: !!g.dec, wall: !!g.wall, bars: !!g.bars,
        bwEngr: !!g.bwEngr, ...extra });
    switch (p.kind) {
    case 'unexplored': return undefined;
    case 'nothing': return { ch: ' ', color: NO_COLOR, decgfx: false, nothing: true };
    case 'invisible': return { ch: 'I', color: NO_COLOR, decgfx: false };
    case 'object': case 'corpse': case 'statue': {
        const otyp = p.kind === 'corpse' ? CORPSE_OTYP : p.kind === 'statue' ? STATUE_OTYP : p.otyp;
        // the generic class placeholders are otyp 1..MAXOCLASSES-1; STRANGE_OBJECT
        // (otyp 0, a mimic's ']') has its own color
        const oclass = objects[otyp].oc_class, generic = otyp > 0 && otyp < FIRST_OBJECT_D;
        const g = generic ? { ch: oc_sym(oclass), color: GENERIC_OBJ_COLOR }
            : object_glyph({ otyp, oclass, corpsenm: p.pm, spe: p.female ? 1 : 0, dknown: 1 });
        return cell(g, { pile: p.pile, objotyp: otyp, corpsenm: g.corpsenm, female: !!g.female });
    }
    case 'monster': case 'warning': {
        const mon = monster_by_pmidx(p.pm ?? 0);
        return { ch: p.kind === 'warning' ? String(p.level) : mlet_sym(mon, 'x'),
            color: p.kind === 'warning' ? WARNSYMS[p.level].color : mon?.mcolor ?? NO_COLOR, decgfx: false };
    }
    }
    const loc = game.level?.at(x, y), idx = p.cmap;
    if (loc && glyph === back_to_glyph(x, y)) return cell(terrain_glyph(loc, x, y));
    if (idx === S_stone) return { ch: ' ', color: NO_COLOR, decgfx: false };
    if (is_cmap_wall(idx)) return cell(wall_cmap_glyph(idx));
    if (idx === S_corr || idx === S_litcorr) return cell(corr_glyph_cell(idx === S_litcorr));
    if (idx === S_engroom || idx === S_engrcorr) return cell(engraving_glyph({ typ: idx === S_engroom ? ROOM : CORR }));
    if (idx >= S_arrow_trap && idx < S_vbeam) return cell(trap_glyph({ ttyp: idx - S_arrow_trap + 1, tx: x, ty: y }));
    if (idx === S_darkroom) { // C ref: display.c reglyph_darkroom(), API.md §4 map_description
        const desc = mapDescAt(x, y);
        if (!desc)
            return game.flags?.dark_room && game.iflags?.use_color
                ? cell(terrain_glyph({ typ: ROOM }, x, y), { color: CLR_BLACK, darkroom: true })
                : { ch: ' ', color: NO_COLOR, decgfx: false, darkroom: true };
        const floor = terrain_glyph({ typ: ROOM }, x, y);
        const dc = darkroomCell(x, y, floor);
        return dc.ch === ' ' ? dc : cell(floor, { color: darkroomIsDark(x, y, dc) ? CLR_BLACK : floor.color, darkroom: true });
    }
    const typ = _CMAP_TO_TYPE[idx];
    // The fallback has no drawbridge topology to reconstruct from memory.
    const terrain = typ === DRAWBRIDGE_DOWN || typ === DBWALL ? {} : { typ, ...CMAP_TERRAIN_FLAGS[idx] };
    return cell(terrain_glyph({ ...terrain, seenv: 0xff }, x, y));
}

// C ref: you.h:555 Ugender — the poly'd form's gender while Upolyd.
function Ugender() {
    const u = game.u || {};
    return ((u.Upolyd ? u.mfemale : (game.flags?.female ?? u.ufemale)) ? FEMALE_D : MALE_D);
}
// C ref: display.h:1023 hero_glyph —
//   monnum_to_glyph((Upolyd || !flags.showrace) ? u.umonnum : gu.urace.mnum,
//                   Ugender)
// One port substitution, already documented at hero_glyph() above:
// game.urace carries only `adj`, so the showrace arm reads
// RACE_PM[game.initrace] the way hero_glyph() does.
function hero_glyph_num() {
    const u = game.u || {};
    const mnum = (u.Upolyd || !game.flags?.showrace) ? (u.umonnum | 0)
                                                     : RACE_PM[game.initrace | 0];
    return monnum_to_glyph(mnum, Ugender());
}

// ── display.h glyph predicates ───────────────────────────────────────────
function glyph_is_normal_male_monster(g) { return g >= GLYPH_MON_MALE_OFF && g < GLYPH_MON_MALE_OFF + NUMMONS; }
function glyph_is_normal_female_monster(g) { return g >= GLYPH_MON_FEM_OFF && g < GLYPH_MON_FEM_OFF + NUMMONS; }
function glyph_is_normal_monster(g) { return glyph_is_normal_male_monster(g) || glyph_is_normal_female_monster(g); }
function glyph_is_male_pet(g) { return g >= GLYPH_PET_MALE_OFF && g < GLYPH_PET_MALE_OFF + NUMMONS; }
function glyph_is_female_pet(g) { return g >= GLYPH_PET_FEM_OFF && g < GLYPH_PET_FEM_OFF + NUMMONS; }
function glyph_is_pet(g) { return glyph_is_male_pet(g) || glyph_is_female_pet(g); }
function glyph_is_ridden_male_monster(g) { return g >= GLYPH_RIDDEN_MALE_OFF && g < GLYPH_RIDDEN_MALE_OFF + NUMMONS; }
function glyph_is_ridden_female_monster(g) { return g >= GLYPH_RIDDEN_FEM_OFF && g < GLYPH_RIDDEN_FEM_OFF + NUMMONS; }
function glyph_is_ridden_monster(g) { return glyph_is_ridden_male_monster(g) || glyph_is_ridden_female_monster(g); }
function glyph_is_detected_male_monster(g) { return g >= GLYPH_DETECT_MALE_OFF && g < GLYPH_DETECT_MALE_OFF + NUMMONS; }
function glyph_is_detected_female_monster(g) { return g >= GLYPH_DETECT_FEM_OFF && g < GLYPH_DETECT_FEM_OFF + NUMMONS; }
function glyph_is_detected_monster(g) { return glyph_is_detected_male_monster(g) || glyph_is_detected_female_monster(g); }
function glyph_is_monster(g) {
    return glyph_is_normal_monster(g) || glyph_is_pet(g)
        || glyph_is_ridden_monster(g) || glyph_is_detected_monster(g);
}
function glyph_is_invisible(g) { return g === GLYPH_INVISIBLE; }
function glyph_is_unexplored(g) { return g === GLYPH_UNEXPLORED; }
function glyph_is_nothing(g) { return g === GLYPH_NOTHING; }
// C ref: display.h:723 glyph_is_cmap — the coarse (single-range) form.
function glyph_is_cmap(g) {
    return g >= GLYPH_CMAP_STONE_OFF
        && g < (GLYPH_CMAP_C_OFF + ((S_goodpos - S_digbeam) + 1));
}
export function glyph_is_swallow(g) { return g >= GLYPH_SWALLOW_OFF && g < ((NUMMONS << 3) + GLYPH_SWALLOW_OFF); }
function glyph_is_trap(g) { return g >= GLYPH_TRAP_OFF && g < GLYPH_TRAP_OFF + MAXTCHARS; }
function glyph_is_warning(g) { return g >= GLYPH_WARNING_OFF && g < GLYPH_WARNING_OFF + WARNCOUNT; }
// C ref: display.h:839 — generic objects sit between STRANGE_OBJECT and
// FIRST_OBJECT.
function glyph_is_normal_generic_obj(g) { return g > GLYPH_OBJ_OFF && g < GLYPH_OBJ_OFF + FIRST_OBJECT_D - 1; }
function glyph_is_piletop_generic_obj(g) { return g > GLYPH_OBJ_PILETOP_OFF && g < GLYPH_OBJ_PILETOP_OFF + FIRST_OBJECT_D - 1; }
function glyph_is_generic_object(g) { return glyph_is_normal_generic_obj(g) || glyph_is_piletop_generic_obj(g); }
// C ref: display.h:776 glyph_to_mon.
function glyph_to_mon(g) {
    return glyph_is_normal_female_monster(g) ? (g - GLYPH_MON_FEM_OFF)
        : glyph_is_normal_male_monster(g) ? (g - GLYPH_MON_MALE_OFF)
          : glyph_is_female_pet(g) ? (g - GLYPH_PET_FEM_OFF)
            : glyph_is_male_pet(g) ? (g - GLYPH_PET_MALE_OFF)
              : glyph_is_detected_female_monster(g) ? (g - GLYPH_DETECT_FEM_OFF)
                : glyph_is_detected_male_monster(g) ? (g - GLYPH_DETECT_MALE_OFF)
                  : glyph_is_ridden_female_monster(g) ? (g - GLYPH_RIDDEN_FEM_OFF)
                    : glyph_is_ridden_male_monster(g) ? (g - GLYPH_RIDDEN_MALE_OFF)
                      : NO_GLYPH;
}
// C ref: glyphs.c glyph_to_cmap(glyph) — only the cmap ranges show_glyph()'s
// a11y arm asks about; anything else is not a cmap symbol.
function glyph_to_cmap(g) {
    if (g === GLYPH_CMAP_STONE_OFF) return S_stone;
    if (g >= GLYPH_CMAP_MAIN_OFF && g < GLYPH_CMAP_A_OFF)
        return S_vwall + ((g - GLYPH_CMAP_MAIN_OFF) % ((S_trwall - S_vwall) + 1));
    if (g >= GLYPH_CMAP_A_OFF && g < GLYPH_ALTAR_OFF) return S_ndoor + (g - GLYPH_CMAP_A_OFF);
    if (g >= GLYPH_ALTAR_OFF && g < GLYPH_CMAP_B_OFF) return S_altar;
    if (g >= GLYPH_CMAP_B_OFF && g < GLYPH_ZAP_OFF) return S_grave + (g - GLYPH_CMAP_B_OFF);
    if (g >= GLYPH_CMAP_C_OFF && g < GLYPH_SWALLOW_OFF) return S_digbeam + (g - GLYPH_CMAP_C_OFF);
    return MAXPCHARS;
}

// ── Local stand-ins for callees that live in other C files ───────────────
// Each is prefixed so it cannot claim that file's coverage.

// C ref: youprop.h Protection_from_shape_changers — display.c's own copy of
// mon.js Protection_from_shape_changers() (mon.js imports this file): the
// H<prop> word or the worn-ring extrinsic word (prop.h index 60).
function _prot_shape_changers() {
    const u = game.u;
    return !!((u?.uprops?.HProtection_from_shape_changers | 0)
        || (u?.uprops?.EProtection_from_shape_changers | 0)
        || (u?.uprops?.Protection_from_shape_changers | 0)
        || (u?.uprops_extrinsic?.[60] | 0));
}
// C ref: display.c:177 `#define sensemon(mon) _sensemon(mon)` — display.c uses
// the macro form internally, so this is display.c's own copy.  The function
// form is js/mon.js:715 (not imported: mon.js imports this file).
function _sensemon(mon) {
    const u = game.u || {}, p = u.uprops || {};
    if (u.uswallow && mon !== u.ustuck) return false;
    if (u.uinwater
        && !(mdistu_d(mon) <= 2 && is_pool(mon.mx, mon.my)))
        return false;
    return Detect_monsters_hero()
        || tp_sensemon(mon) || match_warn_of_mon(mon);
}
// C ref: hack.h mdistu(mon) — dist2(mon->mx, mon->my, u.ux, u.uy).
function mdistu_d(mon) {
    const dx = mon.mx - (game.u?.ux ?? 0), dy = mon.my - (game.u?.uy ?? 0);
    return dx * dx + dy * dy;
}
// C ref: hack.h distu(x, y).
function distu_d(x, y) {
    const dx = x - (game.u?.ux ?? 0), dy = y - (game.u?.uy ?? 0);
    return dx * dx + dy * dy;
}
// C ref: hacklib.c sgn(x).
function sgn_d(x) { return (x < 0) ? -1 : (x > 0) ? 1 : 0; }
// C ref: monst.h:71 U_AP_TYPE / M_AP_TYPE(mon) — mon->m_ap_type & M_AP_TYPMASK.
function M_AP_TYPE(mon) {
    return (mon?.m_ap_type | 0) & M_AP_TYPMASK;
}
// C ref: trap.c t_at(x, y).  js/trap.js owns the real one; importing it would
// close a cycle (trap.js imports this file).
function t_at_d(x, y) {
    const traps = game.level?.traps;
    if (!traps) return null;
    for (const t of traps) if (t && t.tx === x && t.ty === y) return t;
    return null;
}
// C ref: mkroom.c:912 cmap_to_type(sym) — display symbol back to topology type,
// used only for a mimic posing as furniture.  STONE is the catchall.
const _CMAP_TO_TYPE = {
    [S_stone]: STONE, [S_vwall]: VWALL, [S_hwall]: HWALL,
    [S_tlcorn]: TLCORNER, [S_trcorn]: TRCORNER, [S_blcorn]: BLCORNER,
    [S_brcorn]: BRCORNER, [S_crwall]: CROSSWALL, [S_tuwall]: TUWALL,
    [S_tdwall]: TDWALL, [S_tlwall]: TLWALL, [S_trwall]: TRWALL,
    [S_ndoor]: DOOR, [S_vodoor]: DOOR, [S_hodoor]: DOOR, [S_vcdoor]: DOOR,
    [S_hcdoor]: DOOR, [S_bars]: IRONBARS, [S_tree]: TREE,
    [S_room]: ROOM, [S_darkroom]: ROOM, [S_corr]: CORR, [S_litcorr]: CORR,
    [S_upstair]: STAIRS, [S_dnstair]: STAIRS,
    [S_upladder]: LADDER, [S_dnladder]: LADDER,
    [S_altar]: ALTAR, [S_grave]: GRAVE, [S_throne]: THRONE, [S_sink]: SINK,
    [S_fountain]: FOUNTAIN, [S_pool]: POOL, [S_ice]: ICE, [S_lava]: LAVAPOOL,
    [S_vodbridge]: DRAWBRIDGE_DOWN, [S_hodbridge]: DRAWBRIDGE_DOWN,
    [S_vcdbridge]: DBWALL, [S_hcdbridge]: DBWALL,
    [S_air]: AIR, [S_cloud]: CLOUD, [S_water]: WATER, [S_lavawall]: LAVAWALL,
};
function cmap_to_type_d(sym) {
    const t = _CMAP_TO_TYPE[sym];
    return (t === undefined) ? STONE : t;
}
// C ref: dungeon.c:2927 update_lastseentyp(x, y).
export function update_lastseentyp(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    let ltyp = loc.typ;
    if (ltyp === DRAWBRIDGE_UP)
        ltyp = db_under_typ(loc.drawbridgemask | 0);
    const mtmp = m_at(x, y);
    if (mtmp && M_AP_TYPE(mtmp) === M_AP_FURNITURE && canseemon_shared(mtmp))
        ltyp = cmap_to_type_d(mtmp.mappearance);
    if (!game.lastseentyp) game.lastseentyp = [];
    if (!game.lastseentyp[x]) game.lastseentyp[x] = [];
    game.lastseentyp[x][y] = ltyp;
}
// C ref: windowprocs nh_delay_output() -> tty_delay_output(); the recorder
// build captures an animation frame there (termcap.c NOMUX_CAPTURE).
export async function nh_delay_output() {
    const hook = game._animationFrameHook;
    if (hook) await hook();
    else await Promise.resolve();
}
// C ref: display.c:715 suppress_map_output() —
// gi.in_mklev || program_state.saving || program_state.restoring.
function _suppress_map_output() {
    return !!(game.in_mklev || game.program_state?.saving
              || game.program_state?.restoring);
}
// C ref: rm.h struct rm.glyph — the hero's NUMERIC map memory.  See this
// section's header: the live path uses loc.remembered_glyph instead.
function levl_glyph(loc) {
    return (loc && loc.glyph != null) ? loc.glyph : GLYPH_UNEXPLORED;
}

// ── the "third screen" (display.c:1877 gg.gbuf) ──────────────────────────
// C ref: decl.h gbuf_entry / display.c:2091 gg.gbuf[ROWNO][COLNO].  Only the
// glyph number and the change bookkeeping are modelled; glyph_info's ttychar /
// colour / tileidx fields need reset_glyphmap()'s glyphmap[], which is why
// show_glyph()'s UNBUFFERED_GLYPHINFO-off comparisons are noted, not taken.
const gg = {
    gbuf: null,
    gbuf_start: new Array(ROWNO).fill(COLNO - 1),
    gbuf_stop: new Array(ROWNO).fill(0),
    glyphmap_perlevel_flags: 0,
    glyph_reset_timestamp: 0,
};
function gbuf() {
    if (!gg.gbuf) {
        gg.gbuf = [];
        for (let y = 0; y < ROWNO; y++) {
            const row = [];
            for (let x = 0; x < COLNO; x++)
                row.push({ gnew: 0, glyphinfo: { glyph: GLYPH_UNEXPLORED } });
            gg.gbuf.push(row);
        }
    }
    return gg.gbuf;
}

// C ref: display.c:2585 HAS_ROGUE_IBM_GRAPHICS —
//   gc.currentgraphics == ROGUESET && SYMHANDLING(H_IBM)
// The recorded builds run the tty's DEC/ASCII handling, never H_IBM, so this is
// FALSE even on the Rogue level (see rogue_symset() above).
function HAS_ROGUE_IBM_GRAPHICS() { return false; }
// C ref: drawing.c symset[].nocolor — 0 for every set the tty builds
// (symbols.c init_rogue_symbols() copies the colored primary set).
function symset_nocolor() { return false; }
// C ref: display.h:208 knowninvisible(mon).  [5.0 fixed a 20-year typo where
// the macro body started with 'mtmp->minvis'.]
export function knowninvisible(mon) {
    const u = game.u || {}, p = u.uprops || {};
    if (!mon || !mon.minvis) return false;
    const detect_monsters = Detect_monsters_hero();
    if (cansee(mon.mx, mon.my) && (See_invisible_hero() || detect_monsters))
        return true;
    // C: HTelepat & ~INTRINSIC — the TIMEOUT/FROMFORM/I_SPECIAL bits only, so
    // plain intrinsic telepathy does not qualify.  prop.h:139
    // INTRINSIC == FROMOUTSIDE|FROMRACE|FROMEXPER == 0x07000000.
    const htelepat_timed = (p.HTelepat ?? 0) & ~0x07000000;
    return !Blind() && !!htelepat_timed && mdistu_d(mon) <= (BOLT_LIM * BOLT_LIM);
}

// C ref: display.c:279 map_background(x, y, show).
export function map_background(x, y, show) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    const glyph = back_to_glyph(x, y);
    const bg = terrain_background_glyph(loc, x, y);
    if (game.level.flags.hero_memory) remember_bg(loc, bg, glyph);
    if (show) {
        show_glyph(x, y, glyph);
        show_bg_glyph(x, y, bg);
    }
}

// C ref: display.c:313 map_engraving(ep, show).
export function map_engraving(ep, show) {
    const x = ep.engr_x ?? ep.x, y = ep.engr_y ?? ep.y;
    const glyph = engraving_to_glyph(ep);
    if (game.level?.flags?.hero_memory) {
        const lev = game.level.at(x, y);
        if (lev) lev.glyph = glyph;
    }
    if (show)
        show_glyph(x, y, glyph);
}

// C ref: display.c:333 map_object(obj, show).  The generic-object upgrade uses
// the same rounded-square neighbourhood as objnam.c distant_name() and
// see_nearby_objects() above.
export function map_object(obj, show) {
    const x = obj.ox, y = obj.oy, loc = game.level?.at(x, y);
    if (!loc) return;
    const halluc = Hallucination_u();
    if (!halluc && obj_is_generic(obj) && cansee(x, y)) {
        const r = Math.max(game.u?.xray_range ?? 0, 2);
        if (distu_d(x, y) <= (r * r) * 2 - r) observe_object(obj);
    }
    const bg = flash_obj_glyph(obj);
    if (obj_is_piletop(obj)) bg.pile = true;
    bg.objotyp = halluc ? 0 : obj.otyp;
    bg.glyph ??= seen_obj_to_glyph(obj);
    if (halluc && obj.otyp === STATUE_OTYP && game.level?.flags?.hero_memory)
        bg.mem = random_obj_glyph();
    if (game.level?.flags?.hero_memory) remember_bg(loc, bg);
    if (show) show_bg_glyph(x, y, bg);
}

function clear_invisible_memory(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc?.invisMon) return;
    unmap_object(x, y);
    // C ref: display.c:491 show_mon_or_warn(): map_object(o, FALSE), which keeps
    // a covered (underwater) floor object in memory; map_background would not.
    const o = cansee(x, y) ? vobj_at(x, y) : null;
    if (o) map_object(o, false);
}

// C ref: display.c:482 show_mon_or_warn(x, y, monglyph) — put something on the
// monster layer, dropping any "remembered, unseen monster" note underneath.
export function show_mon_or_warn(x, y, monglyph) {
    clear_invisible_memory(x, y);
    show_glyph(x, y, monglyph);
}

// C ref: display.c:479 #define DETECTED 2 / PHYSICALLY_SEEN 1.
const DETECTED = 2, PHYSICALLY_SEEN = 1;
const PM_TENGU = 55, PM_LONG_WORM_TAIL = 330;

// C ref: display.c:514 display_monster(x, y, mon, sightflags, worm_tail).
// Monsters float above everything, so this is *not* a map_XXXX() function.
export function display_monster(x, y, mon, sightflags, worm_tail) {
    const mon_mimic = (M_AP_TYPE(mon) !== M_AP_NOTHING);
    const sensed = (mon_mimic
                    && (_prot_shape_changers()
                        || _sensemon(mon))),
          mgendercode = mon.female ? FEMALE_D : MALE_D;

    /*
     * The mimic check has to come first: while the location is in sight the
     * hero's memory is changed so that when it goes out of sight the hero
     * remembers what the mimic was mimicking.
     */
    if (mon_mimic && (sightflags === PHYSICALLY_SEEN)) {
        switch (M_AP_TYPE(mon)) {
        default:
            void impossible(`display_monster:  bad m_ap_type value [ = ${mon.m_ap_type} ]`);
            /*FALLTHRU*/
        case M_AP_NOTHING:
            show_glyph(x, y, mon_to_glyph(mon));
            break;

        case M_AP_FURNITURE: {
            /* a poor man's map_background(): the 'typ' field is overridden.
               mappearance is an S_ index value, set in makemon.c. */
            const sym = mon.mappearance, glyph = cmap_to_glyph(sym);
            const lev = game.level?.at(x, y);

            if (lev) lev.glyph = glyph;
            if (!sensed) {
                show_glyph(x, y, glyph);
                /* override real topology with the mimic's fake one */
                if (!game.lastseentyp) game.lastseentyp = [];
                if (!game.lastseentyp[x]) game.lastseentyp[x] = [];
                game.lastseentyp[x][y] = cmap_to_type_d(sym);
            }
            break;
        }

        case M_AP_OBJECT: {
            /* a fake object to hand to map_object() (C's cg.zeroobj copy) */
            const obj = {
                ox: x, oy: y, otyp: mon.mappearance, oclass: 0, spe: 0,
                dknown: 0, where: OBJ_FREE, quan: 0,
                /* might be mimicking a corpse or statue */
                corpsenm: mimic_obj_corpsenm(mon),
            };
            map_object(obj, !sensed);
            break;
        }

        case M_AP_MONSTER: {
            const mndx = what_mon(mon.mappearance | 0);

            show_glyph(x, y, monnum_to_glyph(mndx, mgendercode));
            break;
        }
        }
    }

    /* If the mimic is unsuccessfully mimicking something, show the monster. */
    if (!mon_mimic || sensed) {
        let num;

        /* [ALI] only use detected glyphs when the monster wouldn't be visible
           by any other means; there are no "detected pet" glyphs, and showing
           such things as pets is preferable. */
        if (mon.mtame && !Hallucination_u()) {
            if (worm_tail)
                num = petnum_to_glyph(PM_LONG_WORM_TAIL, mgendercode);
            else
                num = pet_to_glyph(mon);
        } else if (sightflags === DETECTED) {
            if (worm_tail)
                num = detected_monnum_to_glyph(what_mon(PM_LONG_WORM_TAIL),
                                               mgendercode);
            else
                num = detected_mon_to_glyph(mon);
        } else {
            if (worm_tail)
                num = monnum_to_glyph(what_mon(PM_LONG_WORM_TAIL), mgendercode);
            else
                num = mon_to_glyph(mon);
        }
        show_mon_or_warn(x, y, num);
        mon.meverseen = 1;
    }
}

// C ref: display.c:654 warning_of(mon) — the warning level for a sensed
// dangerous monster; matches the display.h _mon_warning cutoff.
export function warning_of(mon) {
    let wl = 0, tmp = 0;

    if (mon_warning(mon)) {
        tmp = Math.trunc((mon.m_lev || 0) / 4);   /* match display.h */
        wl = (tmp > WARNCOUNT - 1) ? WARNCOUNT - 1 : tmp;
    }
    return wl;
}

// C ref: display.c:668 mon_overrides_region(mon, mx, my) — used by newsym() to
// pick between a monster and a visible gas cloud at the same spot.  mx,my won't
// match mon->mx,my for a long worm's tail.
export function mon_overrides_region(mon, mx, my) {
    let r;

    /* redundant: newsym() doesn't call us when swallowed */
    if (game.u?.uswallow && (!mon || mon !== game.u.ustuck))
        return false;

    if (mon) {
        /* when not a worm tail, show mon if sensed rather than seen */
        if (mx === mon.mx && my === mon.my
            && (_sensemon(mon) || mon_warning(mon)))
            return true;

        /* even if worm tail: is the spot adjacent and would 'mon' be visible
           there if the gas cloud weren't interfering?  _mon_visible() handles
           mon->mundetected, and infravision needn't be checked when adjacent. */
        r = ((game.u?.xray_range ?? 0) > 1) ? game.u.xray_range : 1;
        if (!Blind() && mon_visible(mon)
            && M_AP_TYPE(mon) !== M_AP_FURNITURE
            && M_AP_TYPE(mon) !== M_AP_OBJECT
            && distu_d(mx, my) <= r * (r + 1))
            return true;
    }

    /* not overriding for this mon: propagate "remembered, unseen monster" */
    return game.level?.at(mx, my)?.invisMon ? true : false;
}

// C ref: decl.c:97 shield_static[SHIELD_COUNT] — 7 cmap indices per row, x3.
const shield_static = [
    S_ss1, S_ss2, S_ss3, S_ss2, S_ss1, S_ss2, S_ss4,
    S_ss1, S_ss2, S_ss3, S_ss2, S_ss1, S_ss2, S_ss4,
    S_ss1, S_ss2, S_ss3, S_ss2, S_ss1, S_ss2, S_ss4,
];
// C ref: drawing.c defsyms[] S_ss1..S_ss4: '0', '#', '@', '*', all HI_ZAP.
const SHIELD_SYMS = { [S_ss1]: ['S_ss1', '0'], [S_ss2]: ['S_ss2', '#'],
                      [S_ss3]: ['S_ss3', '@'], [S_ss4]: ['S_ss4', '*'] };
// C ref: show_glyph(x, y, cmap_to_glyph(shield_static[k])), painted into the
// live cell buffer (shieldeff() and explode.c's shielded-cell sparkle).
export function show_shield_cell(x, y, k) {
    show_glyph(x, y, cmap_to_glyph(shield_static[k]));
    const [name, dflt] = SHIELD_SYMS[shield_static[k]];
    show_glyph_cell(x, y, symOverrideChar(name) || dflt, CLR_BRIGHT_BLUE, false);
}
export { SHIELD_COUNT };

// C ref: display.c:1110 shieldeff(x, y) — magic-shield pyrotechnics.
// async because this port's flush_screen() is (C's is void).
export async function shieldeff(x, y) {
    let i;

    if (!game.flags?.sparkle)
        return;
    if (cansee(x, y)) { /* don't see anything if can't see the location */
        for (i = 0; i < SHIELD_COUNT; i++) {
            show_shield_cell(x, y, i);
            await flush_screen(1); /* make sure the glyph shows up */
            await nh_delay_output();
        }
        newsym(x, y); /* restore the old information */
    }
}

// C ref: display.c:1127 tether_glyph(x, y).
export function tether_glyph(x, y) {
    let tdx, tdy;
    tdx = (game.u?.ux ?? 0) - x;
    tdy = (game.u?.uy ?? 0) - y;
    return zapdir_to_glyph(sgn_d(tdx), sgn_d(tdy), 2);
}

// C ref: display.c:1163 TMP_AT_MAX_GLYPHS + the static struct tmp_glyph chain.
const TMP_AT_MAX_GLYPHS = COLNO * 2;
const tgfirst = { saved: [], sidx: 0, style: 0, glyph: 0, prev: null };
let _tglyph = null;

// C ref: display.c:1174 tmp_at(x, y) — temporarily place glyphs on the screen.
// Does NOT call nh_delay_output() except on the DISP_TETHER backtrack, matching
// C.  async because flush_screen() is async in this port.
export async function tmp_at(x, y) {
    let tmp;
    let suppress = false;

    switch (x) {
    case DISP_BEAM:
    case DISP_ALL:
    case DISP_TETHER:
    case DISP_FLASH:
    case DISP_ALWAYS:
        if (!_tglyph)
            tmp = tgfirst;
        else /* nested effect; C allocs, we make a fresh record */
            tmp = { saved: [], sidx: 0, style: 0, glyph: 0, prev: null };
        tmp.prev = _tglyph;
        _tglyph = tmp;
        _tglyph.sidx = 0;
        _tglyph.style = x;
        _tglyph.glyph = y;
        await flush_screen(0); /* flush buffered glyphs */
        return;

    case DISP_FREEMEM: /* in case the game ends with tmp_at() in progress */
        while (_tglyph) {
            tmp = _tglyph.prev;
            _tglyph = tmp;
        }
        return;

    default:
        break;
    }

    if (!_tglyph) {
        // C: panic("tmp_at: tglyph not initialized")
        void impossible('tmp_at: tglyph not initialized');
    } else {
        switch (x) {
        case DISP_CHANGE:
            _tglyph.glyph = y;
            break;

        case DISP_END:
            if (_tglyph.style === DISP_BEAM || _tglyph.style === DISP_ALL) {
                /* erase (reset) from source to end */
                for (let i = 0; i < _tglyph.sidx; i++)
                    newsym(_tglyph.saved[i].x, _tglyph.saved[i].y);
            } else if (_tglyph.style === DISP_TETHER) {
                if (y === BACKTRACK && _tglyph.sidx > 1) {
                    await backtrack_tether(_tglyph.saved, _tglyph.sidx,
                        (px, py) => show_glyph(px, py, _tglyph.glyph));
                    _tglyph.sidx = 1;
                }
                for (let i = 0; i < _tglyph.sidx; i++) {
                    const p = _tglyph.saved[i];
                    if (p.shown) newsym(p.x, p.y);
                }
            } else {                 /* DISP_FLASH or DISP_ALWAYS */
                if (_tglyph.sidx)
                    newsym(_tglyph.saved[0].x, _tglyph.saved[0].y);
            }
            /* _tglyph.sidx = 0; -- about to be dropped, so not necessary */
            tmp = _tglyph.prev;
            _tglyph = tmp;
            break;

        default: /* do it */
            if (!isok(x, y))
                break;
            if (_tglyph.style === DISP_BEAM || _tglyph.style === DISP_ALL) {
                if (_tglyph.style !== DISP_ALL && !cansee(x, y))
                    break;
                if (_tglyph.sidx >= TMP_AT_MAX_GLYPHS)
                    break; /* too many locations */
                /* save pos for later erasing */
                _tglyph.saved[_tglyph.sidx] = { x, y };
                _tglyph.sidx += 1;
            } else if (_tglyph.style === DISP_TETHER) {
                if (_tglyph.sidx >= TMP_AT_MAX_GLYPHS)
                    break; /* too many locations */
                if (_tglyph.sidx) {
                    const p = _tglyph.saved[_tglyph.sidx - 1];
                    p.shown = cansee(p.x, p.y);
                    if (p.shown) show_glyph(p.x, p.y, tether_glyph(p.x, p.y));
                    else suppress = true;
                }
                /* save pos for later use or erasure */
                const shown = cansee(x, y);
                _tglyph.saved[_tglyph.sidx] = { x, y, shown };
                if (!shown) suppress = true;
                _tglyph.sidx += 1;
            } else { /* DISP_FLASH/ALWAYS */
                if (_tglyph.sidx) { /* not first call, so reset previous pos */
                    newsym(_tglyph.saved[0].x, _tglyph.saved[0].y);
                    _tglyph.sidx = 0; /* display is presently up to date */
                }
                if (!cansee(x, y) && _tglyph.style !== DISP_ALWAYS)
                    break;
                _tglyph.saved[0] = { x, y };
                _tglyph.sidx = 1;
            }

            if (!suppress)
                show_glyph(x, y, _tglyph.glyph); /* show it */
            await flush_screen(0);           /* make sure it shows up */
            break;
        }
    }
}

// C ref: display.c:1305 flash_glyph_at(x, y, tg, rpt) — briefly flash between
// the passed glyph and the one that's meant to be at the location.
export async function flash_glyph_at(x, y, tg, rpt) {
    const glyph = [];

    rpt *= 2; /* two loop iterations per 'count' */
    glyph[0] = tg;
    glyph[1] = (game.level?.flags?.hero_memory)
        ? levl_glyph(game.level.at(x, y)) : back_to_glyph(x, y);
    /* the (guaranteed even) iteration count ends with glyph[1] showing; no
       newsym() calls here in case the caller has tinkered with visibility */
    for (let i = 0; i < rpt; i++) {
        show_glyph(x, y, glyph[i % 2]);
        await flush_screen(1);
        await nh_delay_output();
    }
}

// C ref: display.c flash_glyph_at() final frame — the loop's even iteration
// count ends on glyph[1] = levl[x][y].glyph (or back_to_glyph() without
// hero_memory), drawn with show_glyph() and with NO newsym() afterwards.  This
// port paints the live cell buffer directly; the frames in between are
// display-only.  Used by flash_mon(), where the remembered glyph overwrites
// whatever sat on the cell (e.g. a swallow-boundary glyph while engulfed).
function mapDescAt(x, y) {
    return game.level?.mapDescriptions?.[`${x},${y}`] || null;
}

// API.md §4 map_description: when S_darkroom is drawn on a described ROOM square,
// a declared glyph still replaces S_darkroom's symbol (even without dark_room), and
// a declared color overrides S_darkroom's CLR_BLACK; without color it stays dark gray.
function darkroomCell(x, y, floor) {
    if ((game.flags?.dark_room && game.iflags?.use_color) || mapDescAt(x, y)?.glyph)
        return { ch: floor.ch, color: floor.color, decgfx: floor.dec, darkroom: true };
    return { ch: ' ', color: NO_COLOR, decgfx: false, darkroom: true };
}

function darkroomIsDark(x, y, rg) {
    if (!rg.darkroom) return false;
    const desc = mapDescAt(x, y);
    return desc ? (!desc.color && !!game.flags?.dark_room) : true;
}

export function draw_remembered_cell(x, y, rg) {
    show_glyph_cell(x, y, rg.ch, rg.color, rg.decgfx, bg_attr(rg), false, darkroomIsDark(x, y, rg), !!rg.pile);
}

export function show_remembered_glyph_at(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    const rg = loc.remembered_glyph;
    if (game.level?.flags?.hero_memory && rg) {
        draw_remembered_cell(x, y, rg);
    } else if (game.level?.flags?.hero_memory) {
        show_glyph_cell(x, y, unexplored_ch(), NO_COLOR, false);
    } else {
        const bg = background_glyph(loc, x, y);
        show_bg_glyph(x, y, bg);
    }
}

// C ref: display.c:1305 flash_glyph_at(x, y, tg, rpt) with `tg` as a display
// cell: alternate it with the remembered glyph, flushing and delaying after
// each, ending on the remembered glyph with no newsym().
export async function flash_cell_at(x, y, cell, rpt) {
    for (let i = 0; i < rpt * 2; i++) {
        if (i % 2 === 0) show_glyph_cell(x, y, cell.ch, cell.color, !!cell.dec, cell.attr | 0);
        else show_remembered_glyph_at(x, y);
        await flush_screen(1);
        await nh_delay_output();
    }
}

// C ref: display.h mon_to_glyph(mtmp, rng) as a display cell: the species
// glyph, ignoring any disguise (one display rng draw while hallucinating).
export function mon_to_glyph_cell(mtmp) {
    const mg = monster_glyph(mtmp, true);
    return { ch: mg.ch, color: mg.color, dec: mg.dec, attr: female_attr(mg.female) };
}

// C ref: display.c:1395 under_water(mode) — shows the hero while underwater,
// except on the water level which has its own routines.
let _uw_lastx = 0, _uw_lasty = 0, _uw_dela = false;
export async function under_water(mode) {
    let x, y;

    /* swallowing has a higher precedence than under water */
    if (Is_waterlevel(game.u?.uz) || game.u?.uswallow)
        return;

    /* full update */
    if (mode === 1 || _uw_dela) {
        // C ref: display.c cls() opens with display_nhwindow(WIN_MESSAGE,
        // FALSE); this port's cls() leaves that flush to its callers.
        await display_nhwindow_message();
        await cls();
        _uw_dela = false;

    /* delayed full update */
    } else if (mode === 2) {
        _uw_dela = true;
        return;

    /* limited update */
    } else {
        for (y = _uw_lasty - 1; y <= _uw_lasty + 1; y++)
            for (x = _uw_lastx - 1; x <= _uw_lastx + 1; x++)
                if (isok(x, y))
                    show_glyph_cell(x, y, unexplored_ch(), NO_COLOR, false, 0);  /* show_glyph(GLYPH_UNEXPLORED) */
    }

    /* C TODO? should this honor Xray radius rather than force radius 1? */
    const ux = game.u?.ux ?? 0, uy = game.u?.uy ?? 0;
    for (x = ux - 1; x <= ux + 1; x++)
        for (y = uy - 1; y <= uy + 1; y++)
            if (isok(x, y) && (is_pool_or_lava_d(x, y) || is_ice_d(x, y))) {
                if (Blind() && !(x === ux && y === uy))
                    show_glyph_cell(x, y, unexplored_ch(), NO_COLOR, false, 0);  /* show_glyph(GLYPH_UNEXPLORED) */
                else
                    newsym(x, y);
            }
    _uw_lastx = ux;
    _uw_lasty = uy;
}

// C ref: display.c:1445 under_ground(mode) — very restricted display; you can
// only see yourself.
let _ug_dela = false;
/* C ref: display.c / topl.c file statics (tglyph, under_water's lastx/lasty/dela,
   under_ground's dela, snapshot_mesgs, getmsghistory's nxtidx, putmsghistory's
   initd): compiled-in values at process start. */
register_process_static(() => {
    _tglyph = null;
    _uw_lastx = 0; _uw_lasty = 0; _uw_dela = false; _ug_dela = false;
    snapshot_mesgs = null; getmsghistory_nxtidx = 0; putmsghistory_initd = false;
});
undo_roots(gg);
undo_vars(() => [_uw_lastx, _uw_lasty, _uw_dela, _ug_dela],
          (v) => [_uw_lastx, _uw_lasty, _uw_dela, _ug_dela] = v);
export async function under_ground(mode) {
    /* swallowing has a higher precedence than under ground */
    if (game.u?.uswallow)
        return;

    /* full update */
    if (mode === 1 || _ug_dela) {
        await cls();
        _ug_dela = false;

    /* delayed full update */
    } else if (mode === 2) {
        _ug_dela = true;
        return;

    /* limited update */
    } else {
        newsym(game.u?.ux, game.u?.uy);
    }
}

// C ref: display.c:1532 mimic_light_blocking(mtmp).
export function mimic_light_blocking(mtmp) {
    if (mtmp.minvis && is_lightblocker_mappear_d(mtmp)) {
        if (See_invisible_hero())
            block_point(mtmp.mx, mtmp.my);
        else
            unblock_point(mtmp.mx, mtmp.my);
    }
}
// C ref: monst.h:233 is_lightblocker_mappear(mon) — a mimic posing as a
// boulder, or as a closed door / wall / tree (mappearance < S_ndoor is "walls").
function is_lightblocker_mappear_d(mon) {
    const t = M_AP_TYPE(mon);
    return (t === M_AP_OBJECT && mon.mappearance === BOULDER_OTYP)
        || (t === M_AP_FURNITURE
            && (mon.mappearance === S_hcdoor
                || mon.mappearance === S_vcdoor
                || mon.mappearance < S_ndoor /* = walls */
                || mon.mappearance === S_tree));
}

// C ref: display.c:1548 set_mimic_blocking() — only call when See_invisible
// changes.  C uses iter_mons(); js/mon.js owns that (not imported: mon.js
// imports this file), so walk the level's monster list directly.
export function set_mimic_blocking() {
    const mons = game.level?.monsters || [];
    for (let i = mons.length - 1; i >= 0; i--)
        if (mons[i]) mimic_light_blocking(mons[i]);
}

// C ref: display.h:1017 enum docrt_flags.
const docrtRecalc = 0, docrtRefresh = 1, docrtMapOnly = 2, docrtNocls = 4;

// C ref: display.c:1694 doredraw() — the #redraw command.  ECMD_OK is 0.
export async function doredraw() {
    await docrt();
    return 0; /* ECMD_OK */
}

// C ref: display.c:1778 redraw_map(cursor_on_u) — resend the current map data
// instead of regenerating it.  js/wintty.js:95 has a no-op stand-in for the
// window-port half; print_glyph() is the window port's, so it is a no-op here.
async function _redraw_map(cursor_on_u) {
    let glyph;
    const bkglyphinfo = { glyph: GLYPH_UNEXPLORED, framecolor: NO_COLOR };

    if (!game.u?.ux || _suppress_map_output()
        || !(game.u?.uz0?.dnum === game.u?.uz?.dnum
             && game.u?.uz0?.dlevel === game.u?.uz?.dlevel))
        return;

    for (let y = 0; y < ROWNO; ++y)
        for (let x = 1; x < COLNO; ++x) {
            glyph = glyph_at(x, y); /* not levl[x][y].glyph */
            const bk = get_bkglyph_and_framecolor(x, y);
            bkglyphinfo.glyph = bk.bkglyph;
            bkglyphinfo.framecolor = bk.framecolor;
            /* print_glyph(WIN_MAP, x, y, Glyphinfo_at(x, y, glyph),
                           &bkglyphinfo) — window port, not modelled */
            void glyphinfo_at(x, y, glyph);
        }
    await flush_screen(cursor_on_u);
}

// C ref: display.c:1709 docrt_flags(refresh_flags) — docrt() with finer
// control.  async because cls()/swallowed()/docrt() are in this port.
export async function docrt_flags(refresh_flags) {
    let x, y, lev;
    const maponly = (refresh_flags & docrtMapOnly) !== 0,
          redrawonly = (refresh_flags & docrtRefresh) !== 0,
          nocls = (refresh_flags & docrtNocls) !== 0;

    if (!game.program_state) game.program_state = {};
    if (!game.u?.ux || game.program_state.in_docrt)
        return; /* display isn't ready yet */

    game.program_state.in_docrt = true;

    post_map: {
        if (redrawonly) {
            await _redraw_map(false);
            break post_map;
        }
        if (game.u.uswallow) {
            await swallowed(1);
            break post_map;
        }
        if (game.u.uinwater && !Is_waterlevel(game.u.uz)) {
            await under_water(1);
            break post_map;
        }
        if (game.u.uburied) { /* [not implemented in C either] */
            await under_ground(1);
            break post_map;
        }

        /* shut down vision */
        vision_recalc(2);

        /* this routine assumes cls() fills the physical screen with the rock
           symbol and clears the glyph buffer */
        if (!nocls)
            await cls();

        /* display memory */
        for (x = 1; x < COLNO; x++) {
            for (y = 0; y < ROWNO; y++) {
                lev = game.level?.at(x, y);
                if (lev) show_glyph(x, y, levl_glyph(lev));
            }
        }

        /* see what is to be seen */
        vision_recalc(0);
        // vision_recalc()'s notice_all_mons() runs before the overlay in C.
        if (game._noticeQueue?.length) await hooks.flushNotices();

        /* overlay with monsters */
        await see_monsters();
    }

    if (!maponly) {
        /* perm_invent: js/invent.js:8350 owns update_inventory(); the tty
           build has no persistent inventory window, so nothing to do here. */
        /* status */
        if (!game.disp) game.disp = {};
        game.disp.botlx = true; /* force a redraw of the bottom lines */
        game.botlx = true;      /* the port's flush_screen()/bot() read this mirror */
        game._statusSnap = null;
        /* note: the caller still has to call bot() to actually redraw status */
    }
    game.program_state.in_docrt = false;
}

// C ref: display.c:1818 reglyph_darkroom() — re-derive every square's remembered
// glyph after flags.dark_room or the symset changed.
export function reglyph_darkroom() {
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++) {
            const lev = game.level?.at(x, y);
            if (!lev) continue;

            if (!game.flags?.dark_room) {
                if (levl_glyph(lev) === cmap_to_glyph(S_corr) && lev.waslit)
                    lev.glyph = cmap_to_glyph(S_litcorr);
            } else {
                if (levl_glyph(lev) === cmap_to_glyph(S_litcorr) && !cansee(x, y))
                    lev.glyph = cmap_to_glyph(S_corr);
            }

            if (!game.flags?.dark_room || !game.iflags?.use_color
                || Is_rogue_level(game.u?.uz)) {
                if (levl_glyph(lev) === cmap_to_glyph(S_darkroom))
                    lev.glyph = lev.waslit ? cmap_to_glyph(S_room) : GLYPH_NOTHING;
            } else {
                if (levl_glyph(lev) === cmap_to_glyph(S_room) && lev.seenv
                    && lev.waslit && !cansee(x, y))
                    lev.glyph = cmap_to_glyph(S_darkroom);
                else if (levl_glyph(lev) === GLYPH_NOTHING
                         && lev.typ === ROOM && lev.seenv && !cansee(x, y))
                    lev.glyph = cmap_to_glyph(S_darkroom);
            }
        }
    /* The live map keeps remembered squares as `remembered_glyph` records, not
       numeric levl[x][y].glyph, so the same re-derivation runs on those too. */
    reglyph_remembered_darkroom();
    /* C then aliases gs.showsyms[S_darkroom]; js/symbols.js owns showsyms and
       cannot be imported here (it pulls in js/options.js, which imports this
       file), so the symbol alias is left to that module. */
}

// C ref: display.c reglyph_darkroom() as goto_level() (do.c:1715) calls it right
// after a level is loaded, for the live path's `remembered_glyph` memory (the
// numeric function above has no live caller).  Without dark_room+use_color, or on
// the Rogue level, a remembered S_darkroom becomes S_room if the square was lit
// and GLYPH_NOTHING otherwise, so a Rogue-level floor square the hero felt while
// leaving (feel_location's S_darkroom) comes back blank on re-entry.
export function reglyph_remembered_darkroom() {
    const lvl = game.level;
    if (!lvl) return;
    // C ref: display.c reglyph_darkroom():1824-1832 — the corridor arm: with
    // dark_room, a remembered lit corridor (S_litcorr: '#' CLR_WHITE) that is
    // not currently in sight re-darkens to S_corr; without it a remembered
    // S_corr on a waslit square brightens to S_litcorr.  cansee() reads the
    // viz_array still left over from the previous level (do.c:1715 runs
    // before vision_reset()).
    const dark_room = !!game.flags?.dark_room;
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++) {
            const loc = lvl.at(x, y);
            const rg = loc?.remembered_glyph;
            if (!rg || loc.typ !== CORR || rg.ch !== '#' || rg.decgfx) continue;
            if (!dark_room) {
                if (rg.color === NO_COLOR && loc.waslit) rg.color = CLR_WHITE;
            } else if (rg.color === CLR_WHITE && !cansee(x, y)) {
                rg.color = NO_COLOR;
            }
        }
    if (dark_room && game.iflags?.use_color
        && !Is_rogue_level(game.u?.uz)) {
        // C ref: display.c reglyph_darkroom():1842-1844 — a remembered S_room
        // on a seen, lit square that is not in sight becomes S_darkroom (a
        // premapped Sokoban level is S_room everywhere until this runs).
        for (let x = 1; x < COLNO; x++)
            for (let y = 0; y < ROWNO; y++) {
                const loc = lvl.at(x, y);
                const rg = loc?.remembered_glyph;
                // C ref: display.c:1845-1847: only GLYPH_NOTHING, not a
                // blank S_stone, becomes S_darkroom when color is enabled.
                if (rg && rg.nothing && rg.ch === ' ' && rg.objotyp == null && !rg.pile && !rg.bwEngr
                    && rg.hallucotyp == null && loc.typ === ROOM && loc.seenv && !cansee(x, y)) {
                    const f = terrain_glyph(loc, x, y);
                    loc.remembered_glyph = { ch: f.ch, color: f.color, decgfx: f.dec, wall: false, bars: false, darkroom: true };
                    loc.glyph = cmap_to_glyph(S_darkroom);
                    continue;
                }
                /* display.c:1867: S_darkroom now aliases S_room's symbol */
                if (rg?.darkroom && rg.ch === ' ') {
                    loc.remembered_glyph = darkroomCell(x, y, terrain_glyph({ typ: ROOM }, x, y));
                    continue;
                }
                if (!rg || rg.darkroom || rg.objotyp != null || rg.pile || rg.bwEngr
                    || loc.typ !== ROOM || !loc.seenv || !loc.waslit
                    || cansee(x, y)) continue;
                const floor = terrain_glyph(loc, x, y);
                if (rg.ch === floor.ch && !!rg.decgfx === !!floor.dec
                    && rg.color === floor.color) {
                    rg.darkroom = true;
                    loc.glyph = cmap_to_glyph(S_darkroom);
                }
            }
        return;
    }
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++) {
            const loc = lvl.at(x, y);
            if (!loc?.remembered_glyph?.darkroom) continue;
            if (loc.waslit) {
                const floor = terrain_glyph({ typ: ROOM }, x, y);
                loc.remembered_glyph = { ch: floor.ch, color: floor.color, decgfx: floor.dec };
                loc.glyph = cmap_to_glyph(S_room);
            }
            else if (mapDescAt(x, y)?.glyph) {
                const floor = terrain_glyph({ typ: ROOM }, x, y);
                loc.remembered_glyph = darkroomCell(x, y, floor);
                loc.glyph = cmap_to_glyph(S_darkroom);
            } else remember_glyph(loc, { ch: ' ', color: NO_COLOR, decgfx: false, nothing: true }, GLYPH_NOTHING);
        }
}

// C ref: symbols.c reset_symbols()/assign_graphics() + display.c reset_glyphmap(
// gm_symchange), glyphs.c reset_customcolors() — remembered map glyphs are glyph
// NUMBERS in C, so loading a different symset (or toggling `customcolors`)
// re-renders every remembered square at the next docrt().  This port keeps
// remembered squares as rendered cells, so each remembered terrain or engraving
// cell that the OLD symset / customcolors state drew is re-rendered under the
// NEW one (S_engroom/S_engrcorr are cmap symbols too).  Cells holding objects
// or piles are independent of both.
export function reglyph_remembered_terrain(rogue, oldName, oldCustomColors, oldOverride, oldCustomSymbols) {
    const key = rogue ? 'roguesymset' : 'symset';
    const okey = rogue ? 'roguesymoverride' : 'symoverride';
    const newName = game[key];
    const newOverride = game[okey];
    if (oldOverride === undefined) oldOverride = newOverride;
    game.flags = game.flags || {};
    const newCustomColors = game.flags.customcolors;
    const newCustomSymbols = game.flags.customsymbols;
    if (oldName === newName && (oldCustomColors !== false) === (newCustomColors !== false)
        && (oldCustomSymbols !== false) === (newCustomSymbols !== false)
        && JSON.stringify(oldOverride || {}) === JSON.stringify(newOverride || {})) return;
    const variants = (loc, x, y) => {
        const v = [terrain_glyph(loc, x, y)];
        if (loc.typ === DOOR)
            for (const m of [D_NODOOR, D_ISOPEN, D_CLOSED, D_BROKEN])
                v.push(terrain_glyph({ ...loc, doormask: m }, x, y));
        else if (loc.typ === CORR)
            v.push(corr_glyph_cell(false), corr_glyph_cell(true));
        else if (loc.typ === SDOOR || (loc.typ >= VWALL && loc.typ <= TRWALL))
            for (let idx = S_vwall; idx <= S_trwall; idx++) v.push(wall_cmap_glyph(idx));
        if (loc.typ === CORR || loc.typ === ROOM || loc.typ === ICE) v.push(engraving_glyph(loc));
        return v;
    };
    const levels = [game.level];
    for (const e of Object.values(game._level_store || {})) levels.push(e?.level);
    undo_levels_changed();   // stored levels' squares are re-rendered too
    for (const lvl of new Set(levels)) {
        if (!lvl?.at) continue;
        for (let x = 1; x < COLNO; x++)
            for (let y = 0; y < ROWNO; y++) {
                const loc = lvl.at(x, y);
                const rg = loc?.remembered_glyph;
                if (!rg || rg.objotyp || rg.pile || rg.hallucotyp != null) continue;
                game[key] = oldName;
                game[okey] = oldOverride;
                game.flags.customcolors = oldCustomColors;
                game.flags.customsymbols = oldCustomSymbols;
                const olds = variants(loc, x, y);
                game[key] = newName;
                game[okey] = newOverride;
                game.flags.customcolors = newCustomColors;
                game.flags.customsymbols = newCustomSymbols;
                // A remembered S_darkroom keeps CLR_BLACK, not the lit floor colour.
                const i = olds.findIndex((g) => g.ch === rg.ch && !!g.dec === !!rg.decgfx
                                                && !!g.bwEngr === !!rg.bwEngr
                                                && (rg.darkroom || g.color === rg.color));
                if (i < 0) continue;
                const g = variants(loc, x, y)[i];
                loc.remembered_glyph = { ...rg, ch: g.ch, color: rg.darkroom ? rg.color : g.color, decgfx: g.dec,
                    wall: !!g.wall, bars: !!g.bars, bwEngr: !!g.bwEngr };
            }
    }
}

// C ref: display.c:1877 show_glyph(x, y, glyph) — store the glyph in the 3rd
// screen for later flushing.  This is the NUMERIC-glyph buffer; the live path's
// painter is show_glyph_cell() above.
export function show_glyph(x, y, glyph) {
    let show_glyph_change = false;
    let oldglyph;

    /* don't process map glyphs when saving, restoring, or in_mklev */
    if (_suppress_map_output())
        return;

    /*
     * Check for bad positions and glyphs.
     */
    if (!isok(x, y)) {
        let text = '';
        let offset = -1;

        /* column 0 is invalid, but it's often used as a flag, so ignore it */
        if (x === 0)
            return;

        /*
         *  This assumes an ordering of the offsets.  See display.h for
         *  the definition.
         */
        if (glyph < 0 || glyph >= MAX_GLYPH) {
            /* invalid location and also invalid glyph */
            text = 'invalid';
        } else if ((offset = (glyph - GLYPH_NOTHING_OFF)) >= 0) {
            text = 'nothing';
        } else if ((offset = (glyph - GLYPH_UNEXPLORED_OFF)) >= 0) {
            text = 'unexplored';
        } else if ((offset = (glyph - GLYPH_STATUE_FEM_PILETOP_OFF)) >= 0) {
            text = 'statue of a female monster at top of a pile';
        } else if ((offset = (glyph - GLYPH_STATUE_MALE_PILETOP_OFF)) >= 0) {
            text = 'statue of a male monster at top of a pile';
        } else if ((offset = (glyph - GLYPH_BODY_PILETOP_OFF)) >= 0) {
            text = 'body at top of a pile';
        } else if ((offset = (glyph - GLYPH_OBJ_PILETOP_OFF)) >= 0) {
            text = (glyph_is_piletop_generic_obj(glyph)
                    ? 'generic object at top of a pile'
                    : 'object at top of a pile');
        } else if ((offset = (glyph - GLYPH_STATUE_FEM_OFF)) >= 0) {
            text = 'statue of female monster';
        } else if ((offset = (glyph - GLYPH_STATUE_MALE_OFF)) >= 0) {
            text = 'statue of male monster';
        } else if ((offset = (glyph - GLYPH_WARNING_OFF)) >= 0) {
            /* warn flash */
            text = 'warning explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_FROSTY_OFF)) >= 0) {
            text = 'frosty explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_FIERY_OFF)) >= 0) {
            text = 'fiery explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_MAGICAL_OFF)) >= 0) {
            text = 'magical explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_WET_OFF)) >= 0) {
            text = 'wet explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_MUDDY_OFF)) >= 0) {
            text = 'muddy explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_NOXIOUS_OFF)) >= 0) {
            text = 'noxious explosion';
        } else if ((offset = (glyph - GLYPH_EXPLODE_DARK_OFF)) >= 0) {
            text = 'dark explosion';
        } else if ((offset = (glyph - GLYPH_SWALLOW_OFF)) >= 0) {
            text = 'swallow';
        } else if ((offset = (glyph - GLYPH_CMAP_C_OFF)) >= 0) {
            text = 'cmap C';
        } else if ((offset = (glyph - GLYPH_ZAP_OFF)) >= 0) {
            text = 'zap';
        } else if ((offset = (glyph - GLYPH_CMAP_B_OFF)) >= 0) {
            text = 'cmap B';
        } else if ((offset = (glyph - GLYPH_ALTAR_OFF)) >= 0) {
            text = 'altar';
        } else if ((offset = (glyph - GLYPH_CMAP_A_OFF)) >= 0) {
            text = 'cmap A';
        } else if ((offset = (glyph - GLYPH_CMAP_SOKO_OFF)) >= 0) {
            text = 'sokoban dungeon walls';
        } else if ((offset = (glyph - GLYPH_CMAP_KNOX_OFF)) >= 0) {
            text = 'knox dungeon walls';
        } else if ((offset = (glyph - GLYPH_CMAP_GEH_OFF)) >= 0) {
            text = 'gehennom dungeon walls';
        } else if ((offset = (glyph - GLYPH_CMAP_MINES_OFF)) >= 0) {
            text = 'gnomish mines dungeon walls';
        } else if ((offset = (glyph - GLYPH_CMAP_MAIN_OFF)) >= 0) {
            text = 'main dungeon walls';
        } else if ((offset = (glyph - GLYPH_CMAP_STONE_OFF)) >= 0) {
            text = 'stone';
        } else if ((offset = (glyph - GLYPH_OBJ_OFF)) >= 0) {
            text = (glyph_is_normal_generic_obj(glyph) ? 'generic object' : 'object');
        } else if ((offset = (glyph - GLYPH_RIDDEN_FEM_OFF)) >= 0) {
            text = 'ridden female monster';
        } else if ((offset = (glyph - GLYPH_RIDDEN_MALE_OFF)) >= 0) {
            text = 'ridden male monster';
        } else if ((offset = (glyph - GLYPH_BODY_OFF)) >= 0) {
            text = 'body';
        } else if ((offset = (glyph - GLYPH_DETECT_FEM_OFF)) >= 0) {
            text = 'detected female monster';
        } else if ((offset = (glyph - GLYPH_DETECT_MALE_OFF)) >= 0) {
            text = 'detected male monster';
        } else if ((offset = (glyph - GLYPH_INVIS_OFF)) >= 0) {
            text = 'invisible monster';
        } else if ((offset = (glyph - GLYPH_PET_FEM_OFF)) >= 0) {
            text = 'female pet';
        } else if ((offset = (glyph - GLYPH_PET_MALE_OFF)) >= 0) {
            text = 'male pet';
        } else if ((offset = (glyph - GLYPH_MON_FEM_OFF)) >= 0) {
            text = 'female monster';
        } else if ((offset = (glyph - GLYPH_MON_MALE_OFF)) >= 0) {
            text = 'male monster';
        }
        void impossible(`show_glyph:  bad pos <${x},${y}> with glyph ${glyph} [${text} ${offset}].`);
        return;
    } else if (glyph < 0 || glyph >= MAX_GLYPH) {
        /* valid location but invalid glyph */
        void impossible(`show_glyph:  bad glyph ${glyph} [max ${MAX_GLYPH}] at <${x},${y}>.`);
        return;
    }
    /* C: map_glyphinfo(x, y, glyph, 0, &glyphinfo) — the buffered glyph_info
       needs reset_glyphmap()'s glyphmap[], see this section's header. */

    const buf = gbuf();
    oldglyph = buf[y][x].glyphinfo.glyph;

    /* a11y.glyph_updates is the `mention_map` boolean (optlist.h:428) */
    if (game.flags?.mention_map && !game.a11y?.mon_notices_blocked
        && !game.program_state?.in_docrt && !game.program_state?.gameover
        && !game.program_state?.in_getlev && !game.program_state?.stopprint
        && !_suppress_map_output()
        && (oldglyph !== glyph || buf[y][x].gnew)) {
        const c = glyph_to_cmap(glyph);

        if ((glyph_is_nothing(oldglyph) || glyph_is_unexplored(oldglyph)
             || is_cmap_furniture(c))
            && !is_cmap_wall(c) && !is_cmap_room(c)) {
            if ((game.flags?.spot_monsters && glyph_is_monster(glyph))
                || (glyph_is_monster(oldglyph))
                || (game.u?.ux === x && game.u?.uy === y)) {
                /* nothing */
            } else {
                show_glyph_change = true;
            }
        }
    }

    if (buf[y][x].glyphinfo.glyph !== glyph
        /* C also compares the buffered ttychar / customcolor / glyphflags /
           sym.color / tileidx — all glyphmap[] derived, so not modelled. */
        || game.iflags?.use_background_glyph) {
        buf[y][x].glyphinfo.glyph = glyph;
        buf[y][x].gnew = 1;
        if (gg.gbuf_start[y] > x)
            gg.gbuf_start[y] = x;
        if (gg.gbuf_stop[y] < x)
            gg.gbuf_stop[y] = x;
    }

    if (show_glyph_change) {
        /* C: do_screen_description(cc, TRUE, sym, buf, &firstmatch, NULL) then
           pline_xy(x, y, "%s.", firstmatch), with a11y.accessiblemsg forced on.
           The a11y path is off in every recorded session. */
        void 0;
    }
}

// C ref: display.c:2096 reset_glyph_bbox() macro.
function reset_glyph_bbox() {
    for (let i = 0; i < ROWNO; i++) {
        gg.gbuf_start[i] = COLNO - 1;
        gg.gbuf_stop[i] = 0;
    }
}

// C ref: display.c:2107 clear_glyph_buffer() — turn the 3rd screen into
// UNEXPLORED that needs to be refreshed.
export function clear_glyph_buffer() {
    const buf = gbuf();
    /* C computes nul_gbuf.gnew by comparing the freshly mapped GLYPH_UNEXPLORED
       glyph_info against the static nul_gbuf one; both come from glyphmap[], so
       with no glyphmap the answer is C's own default of 0. */
    const nul_gnew = 0;
    for (let y = 0; y < ROWNO; y++) {
        for (let x = COLNO; x; x--) {
            buf[y][x - 1] = { gnew: nul_gnew, glyphinfo: { glyph: GLYPH_UNEXPLORED } };
        }
        gg.gbuf_start[y] = 1;
        gg.gbuf_stop[y] = COLNO - 1;
    }
}

// C ref: display.c:2287 back_to_glyph(x, y) — the glyph of a background.  rm's
// `horizontal` field distinguishes horizontal from vertical doors/bridges, and
// the `ladder` (doormask) field decides up vs down for stairwells.
// C ref: display.c back_to_glyph() CORR arm — the S_litcorr or S_corr cell.
export function corr_glyph_cell(litcorr) {
    const color = litcorr && litcorr_shares_corr_sym() ? CLR_WHITE : NO_COLOR;
    const ov = symOverrideChar(litcorr ? 'S_litcorr' : 'S_corr');
    if (ov) return { ch: ov, color, dec: false };
    return useDECgraphics('S_corr') && !useDECgraphics('S_pool')
        ? { ch: 'a', color, dec: true }
        : { ch: '#', color, dec: false };
}

// The symbol the symset in effect gives a corridor cmap (null: the default '#').
// A UTF8 set's U+ entries are glyphmap customizations only (symbols.c:638):
// gs.showsyms[], which reset_glyphmap() compares, keeps the default.
function corr_showsym(name) {
    const rogue = rogue_symset();
    const ov = rogue ? game.roguesymoverride : game.symoverride;
    if (ov?.[name]) return ov[name];
    const set = String((rogue ? game.roguesymset : game.symset) || '').toLowerCase();
    return SYMBOL_BYTES[set]?.[name] ?? null;
}

// C ref: display.c:2979 reset_glyphmap() — S_litcorr is drawn CLR_WHITE (instead
// of defsyms' CLR_GRAY, which emits no colour) only when its symbol is S_corr's;
// otherwise the two symbols themselves tell lit from dark corridor.
function litcorr_shares_corr_sym() {
    return corr_showsym('S_litcorr') === corr_showsym('S_corr');
}

// Whether a drawn or remembered cell {ch, color, dec|decgfx} is the S_litcorr glyph.
export function is_litcorr_cell(c) {
    const lit = corr_glyph_cell(true);
    if (c.ch !== lit.ch || !!(c.dec ?? c.decgfx) !== lit.dec) return false;
    return lit.color !== CLR_WHITE || c.color === CLR_WHITE;
}

// C ref: pager.c do_screen_description() reads the DISPLAYED glyph, so a CORR
// square is "lit corridor" iff its glyph is S_litcorr.  When S_litcorr shares
// S_corr's symbol it is the CLR_WHITE twin, but disp_color is folded to NO_COLOR
// when the color option is off (display.c reset_glyphmap), so the identity is
// read from the remembered glyph's raw colour, which tracks lev->glyph
// (remember_bg stores it unfolded; newsym's out-of-sight re-darkening rewrites it).
export function displayed_corr_is_lit(loc) {
    const rg = loc.remembered_glyph;
    const mem = rg && !rg.pile && !rg.objotyp;
    if (!litcorr_shares_corr_sym()) return (mem ? rg.ch : loc.disp_ch) === corr_glyph_cell(true).ch;
    return (mem ? rg.color : loc.disp_color) === CLR_WHITE;
}

export function back_to_glyph(x, y) {
    let idx, bypass_glyph = NO_GLYPH;
    const ptr = game.level?.at(x, y);
    let sway;

    if (!ptr) return cmap_to_glyph(S_stone);

    switch (ptr.typ) {
    case SCORR:
    case STONE:
        idx = game.level?.flags?.arboreal ? S_tree : S_stone;
        break;
    case ROOM:
        idx = S_room;
        break;
    case CORR:
        idx = (ptr.waslit || game.flags?.lit_corridor) ? S_litcorr : S_corr;
        break;
    case SDOOR:
        if (ptr.arboreal_sdoor) {
            idx = S_tree;
            break;
        }
        /*FALLTHRU*/
    case HWALL:
    case VWALL:
    case TLCORNER:
    case TRCORNER:
    case BLCORNER:
    case BRCORNER:
    case CROSSWALL:
    case TUWALL:
    case TDWALL:
    case TLWALL:
    case TRWALL:
        idx = ptr.seenv ? wall_angle(ptr) : S_stone;
        break;
    case DOOR:
        if (ptr.doormask) {
            if (ptr.doormask & D_BROKEN)
                idx = S_ndoor;
            else if (ptr.doormask & D_ISOPEN)
                idx = (ptr.horizontal) ? S_hodoor : S_vodoor;
            else /* else is closed */
                idx = (ptr.horizontal) ? S_hcdoor : S_vcdoor;
        } else
            idx = S_ndoor;
        break;
    case IRONBARS:
        idx = S_bars;
        break;
    case TREE:
        idx = S_tree;
        break;
    case POOL:
    case MOAT:
        idx = S_pool;
        break;
    case STAIRS:
        sway = stairway_at(x, y);
        if (known_branch_stairs(sway))
            idx = (ptr.ladder & LA_DOWN) ? S_brdnstair : S_brupstair;
        else
            idx = (ptr.ladder & LA_DOWN) ? S_dnstair : S_upstair;
        break;
    case LADDER:
        sway = stairway_at(x, y);
        if (known_branch_stairs(sway))
            idx = (ptr.ladder & LA_DOWN) ? S_brdnladder : S_brupladder;
        else
            idx = (ptr.ladder & LA_DOWN) ? S_dnladder : S_upladder;
        break;
    case FOUNTAIN:
        idx = S_fountain;
        break;
    case SINK:
        idx = S_sink;
        break;
    case ALTAR:
        idx = S_altar;  /* not really used */
        bypass_glyph = altar_to_glyph(ptr.altarmask);
        break;
    case GRAVE:
        idx = S_grave;
        break;
    case THRONE:
        idx = S_throne;
        break;
    case LAVAPOOL:
        idx = S_lava;
        break;
    case LAVAWALL:
        idx = S_lavawall;
        break;
    case ICE:
        idx = S_ice;
        break;
    case AIR:
        idx = S_air;
        break;
    case CLOUD:
        idx = S_cloud;
        break;
    case WATER:
        idx = S_water;
        break;
    case DBWALL:
        idx = (ptr.horizontal) ? S_hcdbridge : S_vcdbridge;
        break;
    case DRAWBRIDGE_UP:
        switch (ptr.drawbridgemask & DB_UNDER) {
        case DB_MOAT:
            idx = S_pool;
            break;
        case DB_LAVA:
            idx = S_lava;
            break;
        case DB_ICE:
            idx = S_ice;
            break;
        case DB_FLOOR:
            idx = S_room;
            break;
        default:
            void impossible(`Strange db-under: ${ptr.drawbridgemask & DB_UNDER}`);
            idx = S_room; /* something is better than nothing */
            break;
        }
        break;
    case DRAWBRIDGE_DOWN:
        idx = (ptr.horizontal) ? S_hodbridge : S_vodbridge;
        break;
    default:
        void impossible(`back_to_glyph:  unknown level type [ = ${ptr.typ} ]`);
        idx = S_room;
        break;
    }

    return (bypass_glyph !== NO_GLYPH) ? bypass_glyph : cmap_to_glyph(idx);
}

// C ref: display.c:2437 swallow_to_glyph(mnum, loc) — a monster number plus a
// swallow location.  what_mon() here means a hallucinating hero gets a
// patchwork monster, one DISPLAY-rng draw per cell.
export function swallow_to_glyph(mnum, loc) {
    const m_3 = what_mon(mnum) << 3;

    if (loc < S_sw_tl || S_sw_br < loc) {
        void impossible('swallow_to_glyph: bad swallow location');
        loc = S_sw_br;
    }
    return (m_3 | (loc - S_sw_tl)) + GLYPH_SWALLOW_OFF;
}

// C ref: display.c:2461 zapdir_to_glyph(dx, dy, beam_type) — each beam type has
// four glyphs, in defsym.h order: | S_vbeam, - S_hbeam, \ S_lslant, / S_rslant.
export function zapdir_to_glyph(dx, dy, beam_type) {
    if (beam_type >= NUM_ZAP) {
        void impossible('zapdir_to_glyph:  illegal beam type');
        beam_type = 0;
    }
    dx = (dx === dy) ? 2 : (dx && dy) ? 3 : dx ? 1 : 0;

    return ((beam_type << 2) | dx) + GLYPH_ZAP_OFF;
}

// C ref: display.c:2478 glyph_at(x, y) — the glyph currently DISPLAYED at the
// location, which is not necessarily levl[x][y].glyph, so read the 3rd screen.
export function glyph_at(x, y) {
    if (x < 0 || y < 0 || x >= COLNO || y >= ROWNO)
        return cmap_to_glyph(S_room); /* XXX */
    return gbuf()[y][x].glyphinfo.glyph; /* _glyph_at(x,y) */
}

// C ref: sym.h:108 is_cmap_engraving(glyph_to_cmap(glyph_at(x,y))).  Answers it
// from display.c _map_location's engraving arm (the same condition this file's
// background_glyph uses at the `spot_shows_engravings` test) rather than from a
// glyph buffer: map_engraving() writes the glyph-NUMBER model, but this port's
// live display is the cell/char model, so glyph_at() never sees it.
// S_engroom(21)/S_engrcorr(24) sit OUTSIDE is_cmap_room (S_room..S_darkroom) and
// is_cmap_corr (S_corr..S_litcorr), which is why getpos.c's GLOC_INTERESTING
// exclusion list does not cover them — an engraved floor/corridor square IS an
// interesting spot (cmd.c:1352 "note: GLOC_INTERESTING catches S_engrcorr").
// Object/monster precedence is handled by gather_locs_interesting's earlier arms.
export function is_cmap_engraving_at(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc || !spot_shows_engravings(loc) || covers_objects(loc)) return false;
    const ep = engr_at(x, y);
    if (ep && ep.erevealed) return true;
    // glyph_at() is the REMEMBERED glyph: an engraving wiped out since it was
    // seen (engrave.c wipe_engr_at -> del_engr) still displays as S_engroom
    // until the square is seen again.  An unrevealed engraving can also be on
    // the map: detect.c map_engraving() (magic mapping) draws the glyph without
    // setting erevealed, and glyph_at() then reports S_engroom just the same.
    if (loc.disp_monster || loc.remembered_glyph?.objotyp != null
        || loc.remembered_glyph?.pile) return false;
    // disp_color holds NO_COLOR while the color option is off (see the
    // `colorOn ? newColor : NO_COLOR` store), so an engraved corridor and a
    // plain one then draw alike; the remembered glyph keeps the real colour.
    const g = engraving_glyph(loc);
    const color = game.iflags?.use_color === false ? loc.remembered_glyph?.color : loc.disp_color;
    return loc.disp_ch === g.ch && color === g.color
        && !!loc.disp_decgfx === !!g.dec;
}

// C ref: display.c:2487 glyphinfo_at(x, y, glyph) — the UNBUFFERED_GLYPHINFO
// variant: map the glyph into the file-scope `ginfo` and hand it back.
const ginfo = { glyph: NO_GLYPH, ttychar: ' ', framecolor: NO_COLOR, gm: null };
export function glyphinfo_at(x, y, glyph) {
    /* C: map_glyphinfo(x, y, glyph, 0, &ginfo) — needs glyphmap[], see header */
    ginfo.glyph = glyph;
    return ginfo;
}

// C ref: display.c:2507 get_bkglyph_and_framecolor(x, y, &bkglyph, &framecolor)
// — the background glyph a graphical port can merge under the foreground, plus
// the map-frame highlight colour.  C returns through two out-params; this port
// returns them as a record.
export function get_bkglyph_and_framecolor(x, y) {
    let idx, tmp_bkglyph = GLYPH_UNEXPLORED;
    const lev = game.level?.at(x, y);
    let framecolor;

    if (game.iflags?.use_background_glyph && lev && lev.seenv !== 0
        && (gbuf()[y][x].glyphinfo.glyph !== GLYPH_UNEXPLORED)) {
        switch (lev.typ) {
        case SCORR:
        case STONE:
            idx = game.level?.flags?.arboreal ? S_tree : S_stone;
            break;
        case ROOM:
            idx = S_room;
            break;
        case CORR:
            idx = (lev.waslit || game.flags?.lit_corridor) ? S_litcorr : S_corr;
            break;
        case ICE:
            idx = S_ice;
            break;
        case AIR:
            idx = S_air;
            break;
        case CLOUD:
            idx = S_cloud;
            break;
        case POOL:
        case MOAT:
            idx = S_pool;
            break;
        case WATER:
            idx = S_water;
            break;
        case LAVAPOOL:
            idx = S_lava;
            break;
        case LAVAWALL:
            idx = S_lavawall;
            break;
        default:
            idx = S_room;
            break;
        }

        if (!cansee(x, y) && (!lev.waslit || game.flags?.dark_room)) {
            /* floor spaces and corridors are dark if unlit */
            if (lev.typ === CORR && idx === S_litcorr)
                idx = S_corr;
            else if (idx === S_room)
                idx = (game.flags?.dark_room && game.iflags?.use_color)
                    ? DARKROOMSYM() : S_stone;
        }
        if (idx !== S_room)
            tmp_bkglyph = cmap_to_glyph(idx);
    }
    if (game.iflags?.bgcolors
        && (game.gw?.wsettings?.map_frame_color ?? NO_COLOR) !== NO_COLOR
        && (x >= 1 && x < COLNO && y >= 0 && y < ROWNO) /* mapxy_valid(x,y) */)
        framecolor = game.gw.wsettings.map_frame_color;
    else
        framecolor = NO_COLOR;
    return { bkglyph: tmp_bkglyph, framecolor };
}

// C ref: display.c:2699 cmap_to_roguecolor(cmap) — the Rogue level's four
// hardcoded colour bands (only reached under HAS_ROGUE_IBM_GRAPHICS).
export function cmap_to_roguecolor(cmap) {
    let color;

    if (symset_nocolor())
        return NO_COLOR;

    if (cmap >= S_vwall && cmap <= S_hcdoor)
        color = CLR_BROWN;
    else if (cmap >= S_arrow_trap && cmap <= S_polymorph_trap)
        color = CLR_MAGENTA;
    else if (cmap === S_corr || cmap === S_litcorr)
        color = CLR_GRAY;
    else if (cmap >= S_room && cmap <= S_water && cmap !== S_darkroom)
        color = CLR_GREEN;
    else
        color = NO_COLOR;

    return color;
}

// C ref: display.c:3097 type_names[MAX_TYPE] (WA_VERBOSE only).
const type_names = [
    'STONE', 'VWALL', 'HWALL', 'TLCORNER', 'TRCORNER', 'BLCORNER', 'BRCORNER',
    'CROSSWALL', 'TUWALL', 'TDWALL', 'TLWALL', 'TRWALL', 'DBWALL', 'TREE',
    'SDOOR', 'SCORR', 'POOL', 'MOAT', 'WATER', 'DRAWBRIDGE_UP', 'LAVAPOOL',
    'LAVAWALL',
    'IRON_BARS', 'DOOR', 'CORR', 'ROOM', 'STAIRS', 'LADDER', 'FOUNTAIN',
    'THRONE', 'SINK', 'GRAVE', 'ALTAR', 'ICE', 'DRAWBRIDGE_DOWN', 'AIR',
    'CLOUD',
];
// C ref: display.c:3096 bad_count[MAX_TYPE] — count of positions flagged bad.
const bad_count = new Array(MAX_TYPE).fill(0);

// C ref: display.c:3108 type_to_name(type).
export function type_to_name(type) {
    return (type < 0 || type >= MAX_TYPE) ? 'unknown' : type_names[type];
}

// C ref: display.c:3114 error4(x, y, a, b, c, dd) — the WA_VERBOSE wall-state
// complaint.
export function error4(x, y, a, b, c, dd) {
    const typ = game.level?.at(x, y)?.typ | 0;
    void pline(`set_wall_state: ${type_to_name(typ)} @ (${x},${y}) `
               + `${a ? '1' : ''}${b ? '2' : ''}${c ? '3' : ''}${dd ? '4' : ''}`);
    bad_count[typ]++;
}

// C ref: display.c:3453 t_warn(lev) — the wall_angle() fallthrough complaint.
// 5.0 added the non-T_wall cases after shop repair could leave D_CLOSED on a
// wall, which used to report "unknown".
export function t_warn(lev) {
    const warn_str = 'wall_angle: %s: case %d: seenv = 0x%x';
    let wname;

    switch (lev.typ) {
    case TUWALL:   wname = 'tuwall'; break;
    case TLWALL:   wname = 'tlwall'; break;
    case TRWALL:   wname = 'trwall'; break;
    case TDWALL:   wname = 'tdwall'; break;
    case VWALL:    wname = 'vwall'; break;
    case HWALL:    wname = 'hwall'; break;
    case TLCORNER: wname = 'tlcorner'; break;
    case TRCORNER: wname = 'trcorner'; break;
    case BLCORNER: wname = 'blcorner'; break;
    case BRCORNER: wname = 'brcorner'; break;
    default:       wname = 'unknown'; break;
    }
    void impossible(warn_str
        .replace('%s', wname)
        .replace('%d', String(lev.wall_info & WM_MASK))
        .replace('0x%x', '0x' + ((lev.seenv | 0) >>> 0).toString(16)));
}

// C ref: display.c:3797 fn_cmap_to_glyph(cmap) — a function form of the
// cmap_to_glyph() macro, for the C++ (Qt) sources.
export function fn_cmap_to_glyph(cmap) {
    return cmap_to_glyph(cmap);
}

// ── reset_glyphmap ────────────────────────────────────────────────────────
// C ref: display.c:1673 `glyph_map glyphmap[MAX_GLYPH]` — the array this
// function fills.  display.c is its C home, so it lives here; js/glyphs.js
// re-declares a private copy only because it cannot import this one.
let glyphmap = null;
function glyphmap_arr() {
    if (!glyphmap) {
        glyphmap = new Array(MAX_GLYPH);
        for (let i = 0; i < MAX_GLYPH; i++)
            glyphmap[i] = { glyphflags: 0, sym: { color: NO_COLOR, symidx: 0 },
                            tileidx: 0, customcolor: 0 };
    }
    return glyphmap;
}

// C ref: display.c:2739 reset_glyphmap()'s data substrate — drawing.c defsyms[]
// (sym + color), gs.showsyms[] and go.ov_{primary,rogue}_syms[].  All three live
// in js/symbols.js, which cannot be imported here: it pulls in js/options.js,
// and js/options.js:24 imports THIS file, so a static edge would close a cycle
// and reorder module evaluation for every scored screen.  They arrive through
// this setter instead.  Until it is called, cmap_color() yields NO_COLOR and the showsyms
// comparisons see 0, i.e. no symbol collides and no MG_BW_* flag is set.
let _symtab = null;
export function _set_glyph_symtab(st) { _symtab = st; }
function showsyms(i) { return _symtab?.showsyms?.[i] ?? 0; }
function defsym_color(n) { return _symtab?.defsyms?.[n]?.color ?? NO_COLOR; }
function ov_syms(rogue) {
    return (rogue ? _symtab?.ov_rogue_syms : _symtab?.ov_primary_syms) || [];
}
// C ref: windows.c:1397 has_color(color) — iflags.use_color plus the window
// port's per-colour capability; the tty advertises all sixteen.
function has_color(color) { return !!game.iflags?.use_color && color !== NO_COLOR; }

// C ref: display.c:2588 GMAP_SET / GMAP_ROGUELEVEL — the per-level variances
// kept in gg.glyphmap_perlevel_flags.
const GMAP_SET = 0x0001, GMAP_ROGUELEVEL = 0x0002;
// C ref: display.h:322 enum glyphmap_change_triggers.
const gm_nochange = 0, gm_newgame = 1, gm_levelchange = 2, gm_optionchange = 3,
      gm_symchange = 4, gm_accessibility_change = 5;

// C ref: display.c:2739 reset_glyphmap(trigger) — recompute glyphmap[] after a
// level change, a symbol change, an option toggle or an accessibility change.
export function reset_glyphmap(trigger) {
    delete game._glyphmapUseColor;
    let offset;
    let color = NO_COLOR;
    const gmaps = glyphmap_arr();
    const use_color = !!game.iflags?.use_color;
    // C: `#define cmap_color(n) color = iflags.use_color ? defsyms[n].color
    // : NO_COLOR` and its ten siblings at display.c:2686.
    const cmap_color = (n) => (use_color ? defsym_color(n) : NO_COLOR);
    const obj_color_of = (n) => (use_color ? (objects[n]?.oc_color ?? NO_COLOR) : NO_COLOR);
    const mon_color_of = (n) => (use_color ? (monster_by_pmidx(n)?.mcolor ?? NO_COLOR) : NO_COLOR);
    const pet_color_of = mon_color_of;
    const invis_color_of = () => NO_COLOR;
    const warn_color_of = (n) => (use_color ? (WARNSYMS[n]?.color ?? NO_COLOR) : NO_COLOR);
    const explode_color_of = (n) => (use_color ? explodecolors[n] : NO_COLOR);
    const zap_color_of = (n) => (use_color ? zapcolors[n] : NO_COLOR);
    const wall_color_of = (n) => (use_color ? wallcolors[n] : NO_COLOR);
    const altar_color_of = (n) => (use_color ? altarcolors[n] : NO_COLOR);
    // C ref: display.c mons[offset].mlet — mons[].mlet is the monster CLASS
    // INDEX in C; this port stores the class index as `mcls` and puts the class
    // CHARACTER in `mlet`, so the showsyms index reads mcls.
    const mlet_of = (n) => (monster_by_pmidx(n)?.mcls ?? 0);

    /* condense the multiple tests in the macro version down to a single one */
    const has_rogue_ibm_graphics = HAS_ROGUE_IBM_GRAPHICS(),
          has_rogue_color = (has_rogue_ibm_graphics && !symset_nocolor());
    if (trigger === gm_levelchange)
        gg.glyphmap_perlevel_flags = 0;

    if (!gg.glyphmap_perlevel_flags) {
        gg.glyphmap_perlevel_flags |= GMAP_SET;

        if (Is_rogue_level(game.u?.uz))
            gg.glyphmap_perlevel_flags |= GMAP_ROGUELEVEL;
    }

    for (let glyph = 0; glyph < MAX_GLYPH; ++glyph) {
        const gmap = gmaps[glyph];

        gmap.glyphflags = 0;
        /*
         *  Map the glyph to a character and color.
         *
         *  Warning:  for speed this assumes the order of the offsets, which
         *            display.h sets.
         */
        if ((offset = (glyph - GLYPH_NOTHING_OFF)) >= 0) {
            gmap.sym.symidx = SYM_NOTHING + SYM_OFF_X;
            color = NO_COLOR;
            gmap.glyphflags |= MG_NOTHING;
        } else if ((offset = (glyph - GLYPH_UNEXPLORED_OFF)) >= 0) {
            gmap.sym.symidx = SYM_UNEXPLORED + SYM_OFF_X;
            color = NO_COLOR;
            gmap.glyphflags |= MG_UNEXPL;
        } else if ((offset = (glyph - GLYPH_STATUE_FEM_PILETOP_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? CLR_RED : obj_color_of(STATUE_OTYP);
            gmap.glyphflags |= (MG_STATUE | MG_FEMALE | MG_OBJPILE);
        } else if ((offset = (glyph - GLYPH_STATUE_MALE_PILETOP_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? CLR_RED : obj_color_of(STATUE_OTYP);
            gmap.glyphflags |= (MG_STATUE | MG_MALE | MG_OBJPILE);
        } else if ((offset = (glyph - GLYPH_BODY_PILETOP_OFF)) >= 0) {
            gmap.sym.symidx = objects[CORPSE_OTYP].oc_class + SYM_OFF_O;
            color = has_rogue_color ? CLR_RED : mon_color_of(offset);
            gmap.glyphflags |= (MG_CORPSE | MG_OBJPILE);
        } else if ((offset = (glyph - GLYPH_OBJ_PILETOP_OFF)) >= 0) {
            gmap.sym.symidx = objects[offset].oc_class + SYM_OFF_O;
            if (offset === BOULDER_OTYP)
                gmap.sym.symidx = SYM_BOULDER + SYM_OFF_X;
            if (has_rogue_color) {
                switch (objects[offset].oc_class) {
                case COIN_CLASS: color = CLR_YELLOW; break;
                case FOOD_CLASS: color = CLR_RED; break;
                default: color = CLR_BRIGHT_BLUE; break;
                }
            } else
                color = obj_color_of(offset);
            gmap.glyphflags |= MG_OBJPILE;
        } else if ((offset = (glyph - GLYPH_STATUE_FEM_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? CLR_RED : obj_color_of(STATUE_OTYP);
            gmap.glyphflags |= (MG_STATUE | MG_FEMALE);
        } else if ((offset = (glyph - GLYPH_STATUE_MALE_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? CLR_RED : obj_color_of(STATUE_OTYP);
            gmap.glyphflags |= (MG_STATUE | MG_MALE);
        } else if ((offset = (glyph - GLYPH_WARNING_OFF)) >= 0) { /* warn flash */
            gmap.sym.symidx = offset + SYM_OFF_W;
            color = has_rogue_color ? NO_COLOR : warn_color_of(offset);
        } else if ((offset = (glyph - GLYPH_EXPLODE_FROSTY_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_FROSTY);
        } else if ((offset = (glyph - GLYPH_EXPLODE_FIERY_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_FIERY);
        } else if ((offset = (glyph - GLYPH_EXPLODE_MAGICAL_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_MAGICAL);
        } else if ((offset = (glyph - GLYPH_EXPLODE_WET_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_WET);
        } else if ((offset = (glyph - GLYPH_EXPLODE_MUDDY_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_MUDDY);
        } else if ((offset = (glyph - GLYPH_EXPLODE_NOXIOUS_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_NOXIOUS);
        } else if ((offset = (glyph - GLYPH_EXPLODE_DARK_OFF)) >= 0) {
            gmap.sym.symidx = S_expl_tl + offset + SYM_OFF_P;
            color = explode_color_of(EXPL_DARK);
        } else if ((offset = (glyph - GLYPH_SWALLOW_OFF)) >= 0) {
            /* see swallow_to_glyph() above */
            gmap.sym.symidx = (S_sw_tl + (offset & 0x7)) + SYM_OFF_P;
            color = has_rogue_color ? NO_COLOR : mon_color_of(offset >> 3);
        } else if ((offset = (glyph - GLYPH_CMAP_C_OFF)) >= 0) {
            gmap.sym.symidx = S_digbeam + offset + SYM_OFF_P;
            color = has_rogue_color ? cmap_to_roguecolor(S_digbeam + offset)
                                    : cmap_color(S_digbeam + offset);
        } else if ((offset = (glyph - GLYPH_ZAP_OFF)) >= 0) {
            /* see zapdir_to_glyph() above */
            gmap.sym.symidx = (S_vbeam + (offset & 0x3)) + SYM_OFF_P;
            color = has_rogue_color ? NO_COLOR : zap_color_of(offset >> 2);
        } else if ((offset = (glyph - GLYPH_CMAP_B_OFF)) >= 0) {
            const cmap = S_grave + offset;
            const sym = showsyms(cmap + SYM_OFF_P);

            gmap.sym.symidx = cmap + SYM_OFF_P;
            color = cmap_color(cmap);
            if (!use_color) {
                let spec_cmap = 0;

                /* try to provide a visible difference between water and lava
                   if they use the same symbol and color is disabled; similar
                   for floor and ice, for fountain vs sink, and for corridor
                   engravings (CMAP_A below) */
                switch (cmap) {
                case S_lava:
                case S_lavawall:
                    if (sym === showsyms(S_pool + SYM_OFF_P)
                        || sym === showsyms(S_water + SYM_OFF_P))
                        spec_cmap = MG_BW_LAVA;
                    break;
                case S_ice:
                    if (sym === showsyms(S_room + SYM_OFF_P)
                        || sym === showsyms(S_darkroom + SYM_OFF_P))
                        spec_cmap = MG_BW_ICE;
                    break;
                case S_sink:
                    if (sym === showsyms(S_fountain + SYM_OFF_P))
                        spec_cmap = MG_BW_SINK;
                    break;
                }
                gmap.glyphflags |= spec_cmap;
            } else if (has_rogue_color) {
                color = cmap_to_roguecolor(cmap);
            }
        } else if ((offset = (glyph - GLYPH_ALTAR_OFF)) >= 0) {
            /* unaligned, chaotic, neutral, lawful, other altar */
            gmap.sym.symidx = S_altar + SYM_OFF_P;
            color = has_rogue_color ? cmap_to_roguecolor(S_altar)
                                    : altar_color_of(offset);
        } else if ((offset = (glyph - GLYPH_CMAP_A_OFF)) >= 0) {
            const cmap = S_ndoor + offset;

            gmap.sym.symidx = cmap + SYM_OFF_P;
            color = cmap_color(cmap);
            const sym = showsyms(gmap.sym.symidx);
            /*
             *   Some specialty color mappings not hardcoded in data init
             */
            if (has_rogue_color) {
                color = cmap_to_roguecolor(cmap);
            /* provide a visible difference if normal and lit corridor use the
               same symbol */
            } else if (cmap === S_litcorr && sym === showsyms(S_corr + SYM_OFF_P)) {
                color = CLR_WHITE;
            /* likewise for corridor and engraving-in-corridor */
            } else if (cmap === S_engrcorr
                       && (sym === showsyms(S_corr + SYM_OFF_P)
                           || sym === showsyms(S_litcorr + SYM_OFF_P))) {
                gmap.glyphflags |= MG_BW_ENGR;
            }
        } else if ((offset = (glyph - GLYPH_CMAP_SOKO_OFF)) >= 0) {
            gmap.sym.symidx = S_vwall + offset + SYM_OFF_P;
            color = wall_color_of(sokoban_walls);
        } else if ((offset = (glyph - GLYPH_CMAP_KNOX_OFF)) >= 0) {
            gmap.sym.symidx = S_vwall + offset + SYM_OFF_P;
            color = wall_color_of(knox_walls);
        } else if ((offset = (glyph - GLYPH_CMAP_GEH_OFF)) >= 0) {
            gmap.sym.symidx = S_vwall + offset + SYM_OFF_P;
            color = wall_color_of(gehennom_walls);
        } else if ((offset = (glyph - GLYPH_CMAP_MINES_OFF)) >= 0) {
            gmap.sym.symidx = S_vwall + offset + SYM_OFF_P;
            color = wall_color_of(mines_walls);
        } else if ((offset = (glyph - GLYPH_CMAP_MAIN_OFF)) >= 0) {
            gmap.sym.symidx = S_vwall + offset + SYM_OFF_P;
            color = has_rogue_color ? cmap_to_roguecolor(S_vwall + offset)
                                    : wall_color_of(main_walls);
        } else if ((offset = (glyph - GLYPH_CMAP_STONE_OFF)) >= 0) {
            gmap.sym.symidx = SYM_OFF_P;
            color = cmap_color(S_stone);
        } else if ((offset = (glyph - GLYPH_OBJ_OFF)) >= 0) {
            gmap.sym.symidx = objects[offset].oc_class + SYM_OFF_O;
            if (offset === BOULDER_OTYP)
                gmap.sym.symidx = SYM_BOULDER + SYM_OFF_X;
            if (has_rogue_color) {
                switch (objects[offset].oc_class) {
                case COIN_CLASS: color = CLR_YELLOW; break;
                case FOOD_CLASS: color = CLR_RED; break;
                default: color = CLR_BRIGHT_BLUE; break;
                }
            } else
                color = obj_color_of(offset);
        } else if ((offset = (glyph - GLYPH_RIDDEN_FEM_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            /* rogue: this currently implies the hero is here (monsters don't
               ride yet) and there is no rogue equivalent, so no colour */
            color = has_rogue_color ? NO_COLOR : mon_color_of(offset);
            gmap.glyphflags |= (MG_RIDDEN | MG_FEMALE);
        } else if ((offset = (glyph - GLYPH_RIDDEN_MALE_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? NO_COLOR : mon_color_of(offset);
            gmap.glyphflags |= (MG_RIDDEN | MG_MALE);
        } else if ((offset = (glyph - GLYPH_BODY_OFF)) >= 0) {
            gmap.sym.symidx = objects[CORPSE_OTYP].oc_class + SYM_OFF_O;
            color = has_rogue_color ? CLR_RED : mon_color_of(offset);
            gmap.glyphflags |= MG_CORPSE;
        } else if ((offset = (glyph - GLYPH_DETECT_FEM_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? NO_COLOR : mon_color_of(offset);
            /* C: is_reverse = TRUE is disabled pending working reverse video */
            gmap.glyphflags |= (MG_DETECT | MG_FEMALE);
        } else if ((offset = (glyph - GLYPH_DETECT_MALE_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? NO_COLOR : mon_color_of(offset);
            gmap.glyphflags |= (MG_DETECT | MG_MALE);
        } else if ((offset = (glyph - GLYPH_INVIS_OFF)) >= 0) {
            gmap.sym.symidx = SYM_INVISIBLE + SYM_OFF_X;
            color = has_rogue_color ? NO_COLOR : invis_color_of(offset);
            gmap.glyphflags |= MG_INVIS;
        } else if ((offset = (glyph - GLYPH_PET_FEM_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? NO_COLOR : pet_color_of(offset);
            gmap.glyphflags |= (MG_PET | MG_FEMALE);
        } else if ((offset = (glyph - GLYPH_PET_MALE_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? NO_COLOR : pet_color_of(offset);
            gmap.glyphflags |= (MG_PET | MG_MALE);
        } else if ((offset = (glyph - GLYPH_MON_FEM_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? NO_COLOR : mon_color_of(offset);
            gmap.glyphflags |= MG_FEMALE;
        } else if ((offset = (glyph - GLYPH_MON_MALE_OFF)) >= 0) {
            gmap.sym.symidx = mlet_of(offset) + SYM_OFF_M;
            color = has_rogue_color ? CLR_YELLOW : mon_color_of(offset);
            gmap.glyphflags |= MG_MALE;
        }
        /* requested by a blind player to enhance screen reader use */
        if (game.sysopt?.accessibility === 1 && (gmap.glyphflags & MG_PET) !== 0) {
            const pet_override =
                ov_syms((gg.glyphmap_perlevel_flags & GMAP_ROGUELEVEL) !== 0)[
                    SYM_PET_OVERRIDE + SYM_OFF_X];

            if (showsyms(pet_override) !== ' ')
                gmap.sym.symidx = SYM_PET_OVERRIDE + SYM_OFF_X;
        }
        /* turn off color if none is defined, or on the rogue level without
           PC graphics */
        if ((!has_color(color)
             || ((gg.glyphmap_perlevel_flags & GMAP_ROGUELEVEL)
                 && !has_rogue_color)) || !use_color)
            color = NO_COLOR;
        gmap.sym.color = color;
    }
    gg.glyph_reset_timestamp = game.moves ?? 0;
}
export { show_bg_glyph, has_color_or_default, levl_glyph, note_topl_cells };
