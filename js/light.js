// light.js — C ref: src/light.c (mobile light sources).
//
// Light sources are (type, id) pairs hanging off gl.light_base.  C's list is a
// singly linked list built by PREPENDING (new_light_core: `ls->next =
// gl.light_base; gl.light_base = ls`), and do_light_sources()'s at-hero
// duplicate-suppression depends on traversal order, so the JS list is an array
// whose index 0 is the head and whose new entries are unshift()ed.
//
// C's `anything` union stores either a pointer (a_obj/a_monst) or an unsigned
// id (a_uint).  A JS reference is that union already: ls.id holds the obj or
// monst object normally, and a NUMBER (o_id/m_id) while LSF_NEEDS_FIXUP is set
// across a save/restore.  Comparisons below mirror C's `curr->id.a_obj == ...`
// exactly, including the union aliasing in del_light_source().
//
// NOTE: js/const.js:1971 exports LS_OBJECT=0, LS_MONSTER=1.  include/vision.h
// says LS_NONE=0, LS_OBJECT=1, LS_MONSTER=2 — const.js dropped LS_NONE and is
// off by one, so the values are defined locally here instead of imported.  It
// has no consumer yet; fixing const.js belongs to that file's owner.
//
// light.c contains NO RNG call of any kind (verified against the annotated C
// streams in the recorded sessions: zero draws are
// attributed to light.c).  Every routine here must stay RNG-free.

import { game, hooks } from './gstate.js';
import { Unblind_telepat } from './worn.js';
import { dist2 } from './hacklib.js';

import {
    COLNO, ROWNO, MAX_RADIUS, COULD_SEE, TEMP_LIT, RANGE_LEVEL,
    FM_YOU, FM_FMON, FM_MIGRATE, FM_MYDOGS, FM_EVERYWHERE, BURN_OBJECT, W_ARM, OBJ_FREE, OBJ_FLOOR, OBJ_CONTAINED, OBJ_INVENT, OBJ_MINVENT, OBJ_MIGRATING, OBJ_BURIED,
    is_pool } from './const.js';
import { clear_path, vision_recalc, Blind } from './vision.js';
import { flush_screen, map_invisible, canseemon_shared, match_warn_of_mon, nh_delay_output } from './display.js';
import { objects, place_object, remove_object, start_object_timer, stop_object_timer } from './mkobj.js';
import { DEADMONSTER, monsterList } from './mon.js';
import { name_to_pmidx } from './makemon.js';
import { mindless } from './monflags_data.js';
import { Blind_telepat, Detect_monsters_hero } from './youprop.js';

// C ref: include/vision.h enum ls_sources.
export const LS_NONE = 0;
export const LS_OBJECT = 1;
export const LS_MONSTER = 2;

// C ref: light.c:41-43 flags.
const LSF_SHOW = 0x1;
const LSF_NEEDS_FIXUP = 0x2;
const LSF_IS_PROBLEMATIC = 0x4;

// otyps by their objects.h macro name — never by a literal index (js/mkobj.js
// OBJECT_DATA carries the C macro name in field 1).  Resolved LAZILY: reading
// `objects` at module-evaluation time forces mkobj.js to be fully initialised
// the moment anything imports light.js, which deadlocks the import cycle
// vision.js -> light.js -> mkobj.js with a TDZ error.
let _OTYP = null;
function otyp(sym) {
    if (!_OTYP) _OTYP = new Map(objects.map((o) => [o.sym, o.otyp]));
    return _OTYP.get(sym);
}
const TALLOW_CANDLE = () => otyp('TALLOW_CANDLE');
const WAX_CANDLE = () => otyp('WAX_CANDLE');
const BRASS_LANTERN = () => otyp('BRASS_LANTERN');
const OIL_LAMP = () => otyp('OIL_LAMP');
const MAGIC_LAMP = () => otyp('MAGIC_LAMP');
const CANDELABRUM_OF_INVOCATION = () => otyp('CANDELABRUM_OF_INVOCATION');
const POT_OIL = () => otyp('POT_OIL');
const GOLD_DRAGON_SCALE_MAIL = () => otyp('GOLD_DRAGON_SCALE_MAIL');
const GOLD_DRAGON_SCALES = () => otyp('GOLD_DRAGON_SCALES');

// artilist.h ordering: makedefs numbers ART_* from 1 (Excalibur), so Sunsword
// — the 20th A() entry after the empty ART_NONARTIFACT slot — is 20.
const ART_SUNSWORD = 20;

function impossible(...args) {
    if (game.debugImpossible) console.warn('impossible:', ...args);
}

// ── the light_base list ──

// C ref: gl.light_base.  Index 0 is the list head.  C keeps ONE global chain
// and save_light_sources(RANGE_LEVEL)/restore_light_sources() swap it on every
// level change; hanging the array off game.level scopes it the same way with
// no save/restore, and a revisited level gets its own list back.
function light_base() {
    const owner = game.level || game;
    if (!owner.light_base) owner.light_base = [];
    return owner.light_base;
}

// C ref: mondata.h:178 emits_light(ptr) — the light RADIUS a species emits, 0
// for almost all of them.  C compares permonst POINTERS against six fixed
// species (plus the whole S_LIGHT class), so this is a genuine species list,
// not a flag test; the pmidx are resolved BY NAME so a mons[] reshuffle cannot
// silently re-point them.
const S_LIGHT_CLS = 25;   // monsym.h S_LIGHT
let _lightPmidx = null;
function lightPmidx() {
    if (!_lightPmidx) {
        _lightPmidx = new Map();
        for (const n of ['flaming sphere', 'shocking sphere', 'baby gold dragon',
                         'fire vortex', 'fire elemental', 'gold dragon']) {
            const i = name_to_pmidx(n);
            if (i != null) _lightPmidx.set(i, 1);
        }
    }
    return _lightPmidx;
}
export function emits_light(ptr) {
    if (!ptr) return 0;
    if (ptr.mcls === S_LIGHT_CLS) return 1;
    return lightPmidx().has(ptr.pmidx) ? 1 : 0;
}

// C ref: makemon.c:1348 (create) + mon.c:2744 in m_detach (delete).  This port
// has no single m_detach, so instead of hooking every death/removal path the
// LS_MONSTER entries are reconciled against the level's monster list right
// before do_light_sources() runs.  The resulting SET is the same one C's chain
// holds; order is irrelevant because the only order-sensitive step
// (at_hero_range) compares against the hero's own square, which no monster
// light source occupies.
export function sync_monster_light_sources() {
    const list = light_base();
    const live = monsterList();
    for (let i = list.length - 1; i >= 0; i--) {
        const ls = list[i];
        if (ls.type !== LS_MONSTER) continue;
        const m = ls.id;
        if (!m || m === HERO) continue;
        // C ref: dog.c migrate_to_level() — "don't extinguish a mobile light;
        // it still exists but has changed from local (monst->mx > 0) to global
        // (mx==0, not on this level)".  The entry stays on the chain (so
        // any_light_source() stays true and movemon() keeps asking for a vision
        // recalc) but get_mon_location() fails for it, so it lights nothing.
        if (m.mx === 0 && migrating_mons().includes(m)) continue;
        // C ref: light.c get_mon_location() does not test DEADMONSTER: a monster
        // killed this move (mhp 0, still on fmon) keeps lighting until m_detach()'s
        // del_light_source() drops it, and that call is what sets vision_full_recalc.
        if (!(m.mx > 0) || !live.includes(m)) list.splice(i, 1);
    }
    for (const m of fmon()) {
        if (DEADMONSTER(m) || !(m.mx > 0)) continue;
        const range = emits_light(m.data);
        if (!range) continue;
        if (list.some((ls) => ls.type === LS_MONSTER && ls.id === m)) continue;
        new_light_source(m.mx, m.my, range, LS_MONSTER, m);
    }
}

// ── borrowed leaves (each belongs to another C file; see the note per fn) ──

// C ref: obj.h Is_candle / ignitable.
function Is_candle(obj) {
    return obj?.otyp === TALLOW_CANDLE() || obj?.otyp === WAX_CANDLE();
}
function ignitable(obj) {
    if (!obj) return false;
    return obj.otyp === BRASS_LANTERN() || obj.otyp === OIL_LAMP()
        || (obj.otyp === MAGIC_LAMP() && (obj.spe | 0) > 0)
        || obj.otyp === CANDELABRUM_OF_INVOCATION()
        || obj.otyp === TALLOW_CANDLE() || obj.otyp === WAX_CANDLE()
        || obj.otyp === POT_OIL();
}

// C ref: artifact.c:2264 artifact_light(obj) — worn gold dragon scales/mail, or
// Sunsword.  js/monmove.js:493 has a private copy hardcoded to FALSE; that copy
// is a subset and belongs to artifact.c's owner (see `deferred`).  The worn-body
// -armor test is C's `(obj->owornmask & W_ARM)`: a monster's worn suit carries
// the const.js W_ARM bit, the hero's is game.uarm.
export function artifact_light(obj) {
    if (obj && (obj.otyp === GOLD_DRAGON_SCALE_MAIL() || obj.otyp === GOLD_DRAGON_SCALES())
        && (obj === game.uarm || ((obj.owornmask | 0) & W_ARM) !== 0))
        return true;
    return !!obj && obj.oartifact === ART_SUNSWORD;
}

// C ref: zap.c:654 get_obj_location(obj, &x, &y, locflags) — returns
// {x, y} or null.  BURIED_TOO/CONTAINED_TOO are the locflags bits.
const BURIED_TOO = 0x2, CONTAINED_TOO = 0x1;
export function get_obj_location(obj, locflags) {
    if (!obj) return null;
    switch (obj.where) {
    case OBJ_INVENT:
        return { x: game.u?.ux, y: game.u?.uy };
    case OBJ_FLOOR:
        return { x: obj.ox, y: obj.oy };
    case OBJ_MINVENT:
        if (obj.ocarry?.mx)
            return { x: obj.ocarry.mx, y: obj.ocarry.my };
        break; /* !mx => migrating monster */
    case OBJ_BURIED:
        if (locflags & BURIED_TOO) return { x: obj.ox, y: obj.oy };
        break;
    case OBJ_CONTAINED:
        if (locflags & CONTAINED_TOO)
            return get_obj_location(obj.ocontainer, locflags);
        break;
    default:
        break;
    }
    return null;
}

// C ref: zap.c:692 get_mon_location(mon, &x, &y, locflags).  The hero is
// represented by game.u, not a youmonst struct, so a light source attached to
// the hero (or to the steed she rides) carries the HERO sentinel below.
export const HERO = Symbol.for('youmonst');
function get_mon_location(mon, locflags) {
    if (mon === HERO || (game.u?.usteed && mon === game.u.usteed))
        return { x: game.u?.ux, y: game.u?.uy };
    if (mon && mon.mx > 0 && (!mon.mburied || locflags))
        return { x: mon.mx, y: mon.my };
    return null; /* migrating or buried */
}

// C ref: the `fmon` chain.  makemon prepends, so C walks newest-first while
// game.level.monsters is in creation order (js/mon.js has a private fmonOrder()
// that does the same reversal).
function fmon() {
    const list = monsterList();
    const out = new Array(list.length);
    for (let i = 0; i < list.length; i++) out[i] = list[list.length - 1 - i];
    return out;
}

// C ref: gm.migrating_mons / gm.mydogs.  Neither chain is modelled by this port
// yet; read them through so find_mid()/whereis_mon() become correct for free
// the moment they exist.
function migrating_mons() { return game.migrating_mons || []; }
function mydogs() { return game.mydogs || []; }

// C ref: vision.c circle_data[] / circle_start[] — the same table js/vision.js
// keeps privately; circle_ptr() is not exported from there, so it is duplicated
// here (consolidating it is a vision.js change, see `deferred`).
const circle_data = [
    /*  0*/ 0,
    /*  1*/ 1, 1,
    /*  3*/ 2, 2, 1,
    /*  6*/ 3, 3, 2, 1,
    /* 10*/ 4, 4, 4, 3, 2,
    /* 15*/ 5, 5, 5, 4, 3, 2,
    /* 21*/ 6, 6, 6, 5, 5, 4, 2,
    /* 28*/ 7, 7, 7, 6, 6, 5, 4, 2,
    /* 36*/ 8, 8, 8, 7, 7, 6, 6, 4, 2,
    /* 45*/ 9, 9, 9, 9, 8, 8, 7, 6, 5, 3,
    /* 55*/ 10, 10, 10, 10, 9, 9, 8, 7, 6, 5, 3,
    /* 66*/ 11, 11, 11, 11, 10, 10, 9, 9, 8, 7, 5, 3,
    /* 78*/ 12, 12, 12, 12, 11, 11, 10, 10, 9, 8, 7, 5, 3,
    /* 91*/ 13, 13, 13, 13, 12, 12, 12, 11, 10, 10, 9, 7, 6, 3,
    /*105*/ 14, 14, 14, 14, 13, 13, 13, 12, 12, 11, 10, 9, 8, 6, 3,
    /*120*/ 15, 15, 15, 15, 14, 14, 14, 13, 13, 12, 11, 10, 9, 8, 6, 3,
    /*136*/ 16,
];
const circle_start = [0, 1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 66, 78, 91, 105, 120];
// C ref: vision.h circle_ptr(z) == &circle_data[(int) circle_start[z]].
function circle_ptr(range) {
    const base = circle_start[range];
    return (i) => circle_data[base + i];
}

function u_at(x, y) { return game.u?.ux === x && game.u?.uy === y; }


// ── light.c proper ──

// C ref: light.c:61 new_light_source().
export function new_light_source(x, y, range, type, id) {
    new_light_core(x, y, range, type, id);
}

// C ref: light.c:68 new_light_core().  `id` is the obj/monst reference (C's
// anything); a camera flash passes LS_OBJECT with a null id and range 0.
function new_light_core(x, y, range, type, id) {
    if (range > MAX_RADIUS || range < 0
        /* camera flash uses radius 0 and passes Null object */
        || (range === 0 && (type !== LS_OBJECT || id != null))) {
        impossible('new_light_source:  illegal range %d', range);
        return null;
    }

    const ls = { next: null, x, y, range, type, id, flags: 0 };
    light_base().unshift(ls);

    game.vision_full_recalc = 1; /* make the source show up */
    return ls;
}

// C ref: light.c:98 del_light_source().  Assumes at most one light source is
// attached to an object at a time.
export function del_light_source(type, id) {
    let tmp_id;

    /* need to be prepared for dealing a with light source which has only
       been partially restored during a level change */
    switch (type) {
    case LS_NONE:
        impossible('del_light_source:type=none');
        tmp_id = 0;
        break;
    case LS_OBJECT:
        tmp_id = id ? id.o_id : 0;
        break;
    case LS_MONSTER:
        tmp_id = id === HERO ? 1 : id.m_id;
        break;
    default:
        tmp_id = 0;
        break;
    }

    /* find the light source from its id */
    let curr = null;
    for (const ls of light_base()) {
        if (ls.type !== type) continue;
        if (ls.id === ((ls.flags & LSF_NEEDS_FIXUP) ? tmp_id : id)) { curr = ls; break; }
    }
    if (curr) {
        delete_ls(curr);
    } else {
        impossible('del_light_source: not found type=%d', type);
    }
}

// C ref: light.c:141 delete_ls() — remove from the list and free.
function delete_ls(ls) {
    const list = light_base();
    const ix = list.indexOf(ls);
    if (ix >= 0) {
        list.splice(ix, 1);
        game.vision_full_recalc = 1;
    } else {
        impossible('delete_ls not found');
    }
}

// Blindness removes TEMP_LIT from the hero's view, not light from the map.
// Light one row as vision_recalc() would, without rebuilding vision or
// consuming a draw. While a recalculation is due, COULD_SEE is still that of
// the hero's last position.
export function mobile_light_at(x, y) {
    const { ux, uy } = game.u, cs_rows = [];
    cs_rows[y] = game.viz_array[y].map((seen, column) =>
        game.vision_full_recalc ? clear_path(ux, uy, column, y) && COULD_SEE : seen & COULD_SEE);
    // Only vision_recalc() may move the lights that #lightsources lists.
    const lights = light_base();
    game.level.light_base = lights.map(ls => ({ ...ls }));
    do_light_sources(cs_rows);
    game.level.light_base = lights;
    return !!(cs_rows[y][x] & TEMP_LIT);
}

// C ref: light.c:168 do_light_sources(cs_rows) — mark locations temporarily lit
// by mobile light sources.  cs_rows is the COULD_SEE bitmap vision_recalc() is
// filling in (one row array per y).
export function do_light_sources(cs_rows) {
    let at_hero_range = 0;

    for (const ls of light_base().slice()) {
        ls.flags &= ~LSF_SHOW;

        /* Check for moved light sources. */
        // C's get_obj_location()/get_mon_location() write <0,0> into ls->{x,y}
        // when they fail, so the failure path clears the position too.
        if (ls.type === LS_OBJECT) {
            if (ls.range === 0) { /* camera flash; caller has set ls.{x,y} */
                ls.flags |= LSF_SHOW;
            } else {
                const loc = get_obj_location(ls.id, 0);
                ls.x = loc ? loc.x : 0;
                ls.y = loc ? loc.y : 0;
                if (loc) ls.flags |= LSF_SHOW;
            }
        } else if (ls.type === LS_MONSTER) {
            const loc = get_mon_location(ls.id, 0);
            ls.x = loc ? loc.x : 0;
            ls.y = loc ? loc.y : 0;
            if (loc) ls.flags |= LSF_SHOW;
        }

        /* minor optimization: don't bother with duplicate light sources
           at hero */
        if (u_at(ls.x, ls.y)) {
            if (at_hero_range >= ls.range)
                ls.flags &= ~LSF_SHOW;
            else
                at_hero_range = ls.range;
        }

        if (ls.flags & LSF_SHOW) {
            const limits = circle_ptr(ls.range);
            let max_y = ls.y + ls.range;
            if (max_y >= ROWNO) max_y = ROWNO - 1;
            let y = ls.y - ls.range;
            if (y < 0) y = 0;
            for (; y <= max_y; y++) {
                const row = cs_rows[y];
                if (!row) continue;
                const offset = limits(Math.abs(y - ls.y));
                let min_x = ls.x - offset;
                if (min_x < 1) min_x = 1;
                let max_x = ls.x + offset;
                if (max_x >= COLNO) max_x = COLNO - 1;

                if (u_at(ls.x, ls.y)) {
                    /* the vision system already computed COULD_SEE from the
                       hero's position, and it fixes up clear_path()'s
                       cosmetic misses */
                    for (let x = min_x; x <= max_x; x++)
                        if (row[x] & COULD_SEE) row[x] |= TEMP_LIT;
                } else {
                    for (let x = min_x; x <= max_x; x++)
                        if ((ls.x === x && ls.y === y)
                            || clear_path(ls.x, ls.y, x, y))
                            row[x] |= TEMP_LIT;
                }
            }
        }
    }
}

// C ref: light.c:256 show_transient_light(obj, x, y) — a lit object flying
// through <x,y>, or (obj == null) a camera flash at <x,y>.
export async function show_transient_light(obj, x, y) {
    let ls = null;

    /* Null object indicates camera flash */
    if (!obj) {
        /* no need to temporarily light an already lit spot */
        if (game.level?.at(x, y)?.lit) return;

        /* radius 0 will just light <x,y>; the anything is Null */
        ls = new_light_core(x, y, 0, LS_OBJECT, null);
        if (!ls) return;
    } else {
        /* thrown or kicked object which is emitting light; validate its
           light source to obtain its radius (for monster sightings) */
        for (const cand of light_base()) {
            if (cand.type !== LS_OBJECT) continue;
            if (cand.id === obj) { ls = cand; break; }
        }
        if (!ls || obj.where !== OBJ_FREE) {
            impossible('transient light not a light source / not free');
            return;
        }
    }

    if (obj) {
        /* put lit candle or lamp temporarily on the map.  C uses gb.bhitpos;
           at both C call sites (zap.c bhit) <x,y> IS gb.bhitpos, so fall back
           to it while this port has no bhitpos global. */
        place_object(obj, game.bhitpos?.x ?? x, game.bhitpos?.y ?? y);
    } else /* camera flash:  no object; set the light source's location */
        (ls.x = x, ls.y = y);

    /* full recalc; runs do_light_sources() */
    vision_recalc(0);
    await flush_screen(0);

    const radius_squared = ls.range * ls.range;
    for (const mon of fmon()) {
        if (DEADMONSTER(mon) || (mon.isgd && !mon.mx)) continue;
        /* a square enclosing the circle: an over-eager mtemplit only costs
           one extra canseemon() check later */
        if (dist2(mon.mx, mon.my, x, y) <= radius_squared) {
            if (canseemon_shared(mon)) mon.mtemplit = 1;
        }
    }

    if (obj) { /* take thrown/kicked candle or lamp off the map */
        await nh_delay_output();
        remove_object(obj);
    }
}

// C ref: light.c:329 transient_light_cleanup().
export async function transient_light_cleanup() {
    /* remove all object light sources not associated with a specific object */
    discard_flashes();
    if (game.vision_full_recalc) /* set by del_light_source() */
        vision_recalc(0);

    let mtempcount = 0;
    for (const mon of fmon()) {
        if (DEADMONSTER(mon)) continue;
        if (mon.isgd && !mon.mx) continue;
        if (mon.mtemplit) {
            mon.mtemplit = 0;
            ++mtempcount;
            if (!canspotmon(mon)) map_invisible(mon.mx, mon.my);
        }
    }
    if (mtempcount) await flush_screen(0);
}

// C ref: light.c:360 discard_flashes() — camera flashes have a Null object.
function discard_flashes() {
    for (const ls of light_base().slice())
        if (ls.type === LS_OBJECT && !ls.id) delete_ls(ls);
}

// C ref: light.c:373 — (mon->mx == 0) implies migrating.
// youmonst.mx is 0, so the hero's own light (polymorphed into a flaming sphere
// etc.) is global and travels with her between levels.
function mon_is_local(mon) { return mon === HERO ? false : mon.mx > 0; }

// C ref: light.c:375 find_mid(nid, fmflags).
export function find_mid(nid, fmflags) {
    if ((fmflags & FM_YOU) && nid === 1) return HERO;
    if (fmflags & FM_FMON)
        for (const mtmp of fmon())
            if (!DEADMONSTER(mtmp) && mtmp.m_id === nid) return mtmp;
    if (fmflags & FM_MIGRATE)
        for (const mtmp of migrating_mons())
            if (mtmp.m_id === nid) return mtmp;
    if (fmflags & FM_MYDOGS)
        for (const mtmp of mydogs())
            if (mtmp.m_id === nid) return mtmp;
    return null;
}

// C ref: light.c:397 whereis_mon(mon, fmflags) — unlike find_mid() this does
// NOT disregard a dead monster.
function whereis_mon(mon, fmflags) {
    if ((fmflags & FM_YOU) && mon === HERO) return FM_YOU;
    if (fmflags & FM_FMON)
        for (const mtmp of fmon()) if (mtmp === mon) return FM_FMON;
    if (fmflags & FM_MIGRATE)
        for (const mtmp of migrating_mons()) if (mtmp === mon) return FM_MIGRATE;
    if (fmflags & FM_MYDOGS)
        for (const mtmp of mydogs()) if (mtmp === mon) return FM_MYDOGS;
    return 0;
}

// C ref: light.c:420 save_light_sources(nhfp, range) — returns the records for
// the requested range (C writes them to the save file) and, for the
// release_data() pass, drops every source of the OTHER range from the list.
// `release` is C's release_data(nhfp): true on a level change / real save.
export function save_light_sources(range, release = true) {
    /* camera flash light sources have a Null object and wouldn't be useful
       after a restore; throw any away */
    discard_flashes();
    game.vision_full_recalc = 0;

    const count = maybe_write_ls(range, false);
    const records = [];
    const actual = maybe_write_ls(range, true, records);
    if (actual !== count)
        impossible('counted %d light sources, wrote %d! [range=%d]', count, actual, range);

    if (release) {
        const kept = [];
        for (const curr of light_base()) {
            let is_global;
            if (!curr.id) {
                impossible('save_light_sources: no id! [range=%d]', range);
                is_global = 0;
            } else {
                switch (curr.type) {
                case LS_OBJECT:
                    is_global = obj_is_local(curr.id) ? 0 : 1;
                    break;
                case LS_MONSTER:
                    is_global = mon_is_local(curr.id) ? 0 : 1;
                    break;
                default:
                    is_global = 0;
                    impossible('save_light_sources: bad type (%d) [range=%d]',
                               curr.type, range);
                    break;
                }
            }
            /* if global and not doing local, or vice versa, remove it */
            if (is_global ^ (range === RANGE_LEVEL ? 1 : 0)) continue;
            kept.push(curr);
        }
        game.light_base = kept;
    }
    return records;
}

// C ref: light.c:478 restore_light_sources(nhfp) — pull the structures back in
// without recalculating the object pointers (relink_light_sources does that).
export function restore_light_sources(records) {
    for (const rec of (records || [])) {
        const ls = { next: null, x: rec.x, y: rec.y, range: rec.range,
                     type: rec.type, id: rec.id, flags: rec.flags };
        light_base().unshift(ls);
    }
}

// C dorecover() restores global lights first, then prepends the current
// level's lights. Each saved subchain is itself read back by prepending.
export function restore_light_sources_order() {
    const local = [], global = [];
    for (const ls of light_base()) {
        if (ls.type === LS_OBJECT && !ls.id) continue; // discarded camera flashes
        const isLocal = ls.type === LS_OBJECT ? obj_is_local(ls.id) : mon_is_local(ls.id);
        (isLocal ? local : global).unshift(ls);
    }
    (game.level || game).light_base = local.concat(global);
}

// A bones file is savelev(RANGE_LEVEL), never a global-state save.
export function discard_global_light_sources() {
    const list = light_base();
    for (let i = list.length - 1; i >= 0; --i) {
        const ls = list[i];
        if (!ls.id || (ls.type === LS_OBJECT
            ? !obj_is_local(ls.id) : !mon_is_local(ls.id)))
            list.splice(i, 1);
    }
}

// C ref: light.c:500 light_stats(hdrfmt, hdrbuf, &count, &size) — the '#stats'
// wizard-mode command.  sizeof(light_source) in the recorder build (LP64,
// coordxy = int16_t): next 8 + x,y 4 + range,flags,type 6 (+2 pad) + id 8 = 32.
const SIZEOF_LIGHT_SOURCE = 32;
export function light_stats(hdrfmt) {
    let count = 0;
    for (const _ls of light_base()) ++count;
    return { hdrbuf: (hdrfmt || '').replace(/%l?d/, String(SIZEOF_LIGHT_SOURCE)),
             count, size: count * SIZEOF_LIGHT_SOURCE };
}

// C ref: light.c:516 relink_light_sources(ghostly).
export function relink_light_sources(ghostly) {
    for (const ls of light_base()) {
        if (ls.flags & LSF_NEEDS_FIXUP) {
            if (ls.type === LS_OBJECT || ls.type === LS_MONSTER) {
                let nid = ls.id;
                if (ghostly) {
                    const box = {};
                    if (!lookup_id_mapping(nid, box))
                        throw new Error('relink_light_sources: no id mapping');
                    nid = box.v;
                }

                let which = '';
                if (ls.type === LS_OBJECT) {
                    ls.id = find_oid(nid);
                    if (!ls.id) which = 'o';
                } else {
                    ls.id = find_mid(nid, FM_EVERYWHERE);
                    if (!ls.id) which = 'm';
                }
                if (which !== '')
                    throw new Error(`relink_light_sources: can't find ${which}_id ${nid}`);
            } else {
                throw new Error(`relink_light_sources: bad type (${ls.type})`);
            }
            ls.flags &= ~LSF_NEEDS_FIXUP;
        }
    }
}

// C ref: light.c:570 maybe_write_ls(nhfp, range, write_it) — count the light
// sources of this range, and when write_it push each one's record into `out`.
function maybe_write_ls(range, write_it, out) {
    let count = 0;

    for (const ls of light_base()) {
        if (!ls.id) {
            impossible('maybe_write_ls: no id! [range=%d]', range);
            continue;
        }
        let is_global;
        switch (ls.type) {
        case LS_OBJECT:
            is_global = obj_is_local(ls.id) ? 0 : 1;
            break;
        case LS_MONSTER:
            is_global = mon_is_local(ls.id) ? 0 : 1;
            break;
        default:
            is_global = 0;
            impossible('maybe_write_ls: bad type (%d) [range=%d]', ls.type, range);
            break;
        }
        /* if global and not doing local, or vice versa, count it */
        if (is_global ^ (range === RANGE_LEVEL ? 1 : 0)) {
            count++;
            if (write_it && out) out.push(write_ls(ls));
        }
    }

    return count;
}

// C ref: light.c:605 light_sources_sanity_check().
export function light_sources_sanity_check() {
    for (const ls of light_base()) {
        if (!ls.id) throw new Error('insane light source: no id!');
        if (ls.type === LS_OBJECT) {
            const otmp = ls.id;
            if (find_oid(otmp.o_id) !== otmp)
                throw new Error(`insane light source: can't find obj #${otmp.o_id}!`);
        } else if (ls.type === LS_MONSTER) {
            const mtmp = ls.id;
            const auint = mtmp === HERO ? 1 : mtmp.m_id;
            if (find_mid(auint, FM_EVERYWHERE) !== mtmp)
                throw new Error(`insane light source: can't find mon #${auint}!`);
        } else {
            throw new Error(`insane light source: bad ls type ${ls.type}`);
        }
    }
}

// C ref: light.c:633 write_ls() — replace the obj/monst pointer with its id for
// the write, then put the pointer back.  Returns the record C would emit.
function write_ls(ls) {
    if (ls.type !== LS_OBJECT && ls.type !== LS_MONSTER) {
        impossible('write_ls: bad type (%d)', ls.type);
        return null;
    }
    if (ls.flags & LSF_NEEDS_FIXUP)
        return { x: ls.x, y: ls.y, range: ls.range, type: ls.type,
                 id: ls.id, flags: ls.flags };

    /* replace object pointer with id for write, then put back */
    const arg_save = ls.id;
    if (ls.type === LS_OBJECT) {
        const otmp = ls.id;
        ls.id = otmp.o_id;
        if (find_oid(ls.id) !== otmp) {
            impossible("write_ls: can't find obj #%u!", ls.id);
            ls.flags |= LSF_IS_PROBLEMATIC;
        }
    } else { /* ls.type === LS_MONSTER */
        const mtmp = ls.id;
        /* the stashed monst reference may no longer be in any chain; check
           before pulling m_id out of it (find_mid disregards a DEADMONSTER,
           whereis_mon does not) */
        const monloc = whereis_mon(mtmp, FM_EVERYWHERE);
        if (monloc !== 0) {
            ls.id = mtmp === HERO ? 1 : mtmp.m_id;
            if (find_mid(ls.id, monloc) !== mtmp) {
                impossible("write_ls: can't find mon #%u!", ls.id);
                ls.flags |= LSF_IS_PROBLEMATIC;
            }
        } else {
            impossible('write_ls: stashed monst ptr not in any chain');
            ls.flags |= LSF_IS_PROBLEMATIC;
        }
    }
    ls.flags |= LSF_NEEDS_FIXUP;
    const rec = { x: ls.x, y: ls.y, range: ls.range, type: ls.type,
                  id: ls.id, flags: ls.flags };
    ls.id = arg_save;
    ls.flags &= ~LSF_NEEDS_FIXUP;
    ls.flags &= ~LSF_IS_PROBLEMATIC;
    return rec;
}

// C ref: light.c:705 obj_move_light_source(src, dest).
export function obj_move_light_source(src, dest) {
    for (const ls of light_base())
        if (ls.type === LS_OBJECT && ls.id === src) ls.id = dest;
    src.lamplit = 0;
    dest.lamplit = 1;
}

// C ref: light.c:718 any_light_source().
export function any_light_source() {
    return light_base().length > 0;
}

// C ref: light.c save_light_sources(RANGE_LEVEL) + do.c goto_level().  C keeps
// ONE chain: leaving a level writes out only the RANGE_LEVEL entries and the
// RANGE_GLOBAL ones (a lit lamp in the hero's, or a following pet's,
// inventory) stay on the chain, so they keep shining on the destination.  This
// port hangs the list off game.level, so the globals are moved across by hand.
// They are removed from the departing level's list so a revisit does not see
// them twice.  LS_MONSTER entries are re-derived per level by
// sync_monster_light_sources().  Call after the destination level is installed
// and BEFORE the pets are delivered (a migrating pet's mx is still 0).
export function carry_global_light_sources(prevLevel) {
    const from = prevLevel?.light_base;
    if (!from || prevLevel === game.level) return;
    const dest = light_base();
    const kept = [];
    for (const ls of from) {
        if ((ls.type === LS_OBJECT && ls.id && !obj_is_local(ls.id))
            || (ls.type === LS_MONSTER && ls.id && !mon_is_local(ls.id))) dest.push(ls);
        else kept.push(ls);
    }
    prevLevel.light_base = kept;
}

// C ref: light.c:728 snuff_light_source(x, y) — snuff an object light source at
// <x,y>.  Only works for burning light sources.
export async function snuff_light_source(x, y) {
    for (const ls of light_base()) {
        /* the positions were refreshed by the last vision update */
        if (ls.type === LS_OBJECT && ls.x === x && ls.y === y) {
            const obj = ls.id;
            if (obj_is_burning(obj)) {
                /* the only way to snuff Sunsword is to unwield it */
                if (artifact_light(obj)) continue;
                const { end_burn } = await import('./timeout.js');
                await end_burn(obj, obj.otyp !== MAGIC_LAMP());
                /* the current ls has just been removed; assume one light
                   source per object and return */
                return;
            }
        }
    }
}


// C ref: light.c:762 obj_sheds_light(obj).
export function obj_sheds_light(obj) {
    /* so far, only burning objects shed light */
    return obj_is_burning(obj);
}

// C ref: light.c:771 obj_is_burning(obj) — sheds light AND will be snuffed by
// end_burn().
export function obj_is_burning(obj) {
    return !!obj && !!obj.lamplit && (ignitable(obj) || artifact_light(obj));
}

// C ref: light.c:778 obj_split_light_source(src, dest).
export function obj_split_light_source(src, dest) {
    const list = light_base();
    /* C inserts each new source at the head, which never interferes with the
       walk because the walk is already past the insertion point; iterate over
       a snapshot to get the same effect. */
    for (const ls of list.slice()) {
        if (ls.type === LS_OBJECT && ls.id === src) {
            const new_ls = { ...ls };
            if (Is_candle(src)) {
                /* split candles may emit less light than the original group */
                ls.range = candle_light_range(src);
                new_ls.range = candle_light_range(dest);
                game.vision_full_recalc = 1; /* in case range changed */
            }
            new_ls.id = dest;
            list.unshift(new_ls);
            dest.lamplit = 1; /* now an active light source */
        }
    }
}

// C ref: light.c:807 obj_merge_light_sources(src, dest) — src has been folded
// into dest (merging lit candles, or adding candles to a lit candelabrum).
export function obj_merge_light_sources(src, dest) {
    /* src == dest implies adding to candelabrum */
    if (src !== dest) {
        /* C: end_burn(src, TRUE) stops its burn timer and cleanup_burn()
           restores the unused fuel before the source is absorbed. */
        const remaining = stop_object_timer(src, BURN_OBJECT);
        src.age = (src.age | 0) + remaining;
        del_light_source(LS_OBJECT, src);
        src.lamplit = 0;
    }

    for (const ls of light_base())
        if (ls.type === LS_OBJECT && ls.id === dest) {
            ls.range = candle_light_range(dest);
            game.vision_full_recalc = 1; /* in case range changed */
            break;
        }
}

// C ref: light.c:825 obj_adjust_light_radius(obj, new_radius).
export function obj_adjust_light_radius(obj, new_radius) {
    for (const ls of light_base())
        if (ls.type === LS_OBJECT && ls.id === obj) {
            if (new_radius !== ls.range) game.vision_full_recalc = 1;
            ls.range = new_radius;
            return;
        }
    impossible("obj_adjust_light_radius: can't find obj");
}

// C ref: light.c:842 candle_light_range(obj) — candlelight is proportional to
// the number of candles; minimum range 2 for playability.
export function candle_light_range(obj) {
    let radius;

    if (obj.otyp === CANDELABRUM_OF_INVOCATION()) {
        /* 1..3 candles range 2, 4..6 range 3, 7 range 4 */
        radius = (obj.spe < 4) ? 2 : (obj.spe < 7) ? 3 : 4;
    } else if (Is_candle(obj)) {
        /* range grows quadratically: 1..3 -> 2, 4..8 -> 3, 9..15 -> 4, &c. */
        const n = obj.quan;

        radius = 1; /* always incremented at least once */
        while (radius * radius <= n && radius < MAX_RADIUS) {
            radius++;
        }
    } else {
        /* only called for a lit candelabrum or candles */
        radius = 3; /* lamp's value */
    }
    return radius;
}

// C ref: light.c:880 arti_light_radius(obj) — a light-emitting artifact's range
// depends on its curse/bless state.
export function arti_light_radius(obj) {
    /* sanity check [simplifies usage by bless()/curse()/&c] */
    if (!obj.lamplit || !artifact_light(obj)) return 0;

    /* a cursed radius of 1 is not noticeable when the hero carries it, but is
       when a monster does or it is left lit on the floor */
    let res = (obj.blessed ? 3 : !obj.cursed ? 2 : 1);

    /* embedded gold dragon scales (poly'd hero) give minimum radiance;
       otherwise worn gold DSM gives off more light than other sources */
    if (obj === game.uskin) res = 1;
    else if (obj.otyp === GOLD_DRAGON_SCALE_MAIL()) ++res; /* DSM but not scales */

    return res;
}

// C ref: light.c:915 arti_light_description(obj).
export function arti_light_description(obj) {
    switch (arti_light_radius(obj)) {
    case 4:
        return 'radiantly'; /* blessed gold dragon scale mail */
    case 3:
        return 'brilliantly'; /* blessed artifact, uncursed gold DSM */
    case 2:
        return 'brightly'; /* uncursed artifact, cursed gold DSM */
    case 1:
        return 'dimly'; /* cursed artifact, embedded scales */
    default:
        break;
    }
    return 'strangely';
}

// C ref: light.c:934 wiz_light_sources() — the #lightsources command.  Returns
// the menu lines; the wizard-mode command dispatcher is cmd.c's.
export function wiz_light_sources() {
    const lines = [];
    lines.push(`Mobile light sources: hero @ (${pad2(game.u?.ux)},${pad2(game.u?.uy)})`);
    lines.push('');

    const list = light_base();
    if (list.length) {
        lines.push('location range flags  type    id');
        lines.push('-------- ----- ------ ----  -------');
        for (const ls of list) {
            const kind = ls.type === LS_OBJECT ? 'obj'
                : ls.type === LS_MONSTER
                    ? (mon_is_local(ls.id) ? 'mon' : (ls.id === HERO ? 'you' : '<m>'))
                    : '???';
            // C: "...  %s  %s" ends with fmt_ptr(ls->id.a_void), which the
            // recorder build prints as "<ptr>" (patches/010-fmt-ptr-placeholder)
            lines.push(`  ${pad2(ls.x)},${pad2(ls.y)}   ${pad2(ls.range)}   `
                       + `0x${(ls.flags >>> 0).toString(16).padStart(4, '0')}  ${kind}  ${ls.id ? '<ptr>' : '<null>'}`);
        }
    } else {
        lines.push('<none>');
    }
    return lines;
}

function pad2(n) { return String(n ?? 0).padStart(2, ' '); }

// ── leaves that belong to other C files ──

// C ref: timeout.c:2560 obj_is_local(obj) — TRUE if the object stays on the
// level when the level is saved.  (C panics on any other `where`; this port's
// 'free' objects are mid-transit, so treat them as C's OBJ_FLOOR.)
function obj_is_local(obj) {
    switch (obj?.where) {
    case OBJ_INVENT:
    case OBJ_MIGRATING:
        return false;
    case OBJ_FLOOR:
    case OBJ_BURIED:
        return true;
    case OBJ_CONTAINED:
        return obj_is_local(obj.ocontainer);
    case OBJ_MINVENT:
        return mon_is_local(obj.ocarry);
    default:
        break;
    }
    return true;
}

// C ref: shk.c find_oid() searches every object chain except billobjs.
export function find_oid(id) {
    const seen = (list) => {
        for (const o of (list || [])) {
            if (o.o_id === id) return o;
            const inside = seen(o.cobj);
            if (inside) return inside;
        }
        return null;
    };
    let hit = seen(game.invent);
    if (hit) return hit;
    for (const list of [game.level?.objects, game.level?.buriedobjlist, game.migrating_objs]) {
        hit = seen(list);
        if (hit) return hit;
    }
    for (const list of [fmon(), game.migrating_mons, game.mydogs]) {
        for (const mon of list || []) {
            hit = seen(mon.minvent);
            if (hit) return hit;
        }
    }
    return null;
}

// C ref: restore.c lookup_id_mapping(gid, nid) — the bones-file id remap.  This
// port does not load bones from another game, so the map is empty and every
// lookup fails (C panics, which relink_light_sources() turns into a throw).
export function lookup_id_mapping(gid, nidp) {
    const map = game.id_map;
    if (!map) return false;
    const nid = map.get ? map.get(gid) : map[gid];
    if (nid == null) return false;
    nidp.v = nid;
    return true;
}

// C ref: display.h:129 canspotmon(mon) = canseemon(mon) || sensemon(mon).
// js/uhitm.js exports a canspotmon, but importing it here would drag the whole
// melee module into a vision-layer file; this pairs display.js's canseemon with
// the same sensemon() js/mon.js:655 keeps private.
function canspotmon(mon) {
    if (canseemon_shared(mon)) return true;
    return sensemon(mon);
}

// C ref: display.h:43 _tp_sensemon(mon) — the hero senses a monster with a mind
// when blind+telepathic, or with a telepathy-inducing item within its range.
function tp_sensemon(mon) {
    const u = game.u;
    if (mindless(mon.data)) return false;
    /* Blind_telepat is the INTRINSIC half; it only works while blind */
    const blind = Blind();
    if (blind && Blind_telepat()) return true;
    /* Unblind_telepat is the EXTRINSIC (worn/wielded) half only */
    return Unblind_telepat()
        && dist2(mon.mx, mon.my, u?.ux ?? 0, u?.uy ?? 0) <= (u?.unblind_telepat_range ?? -1);
}

// C ref: display.h:55 _sensemon(mon).
function sensemon(mon) {
    if (!mon) return false;
    const u = game.u, p = u?.uprops || {};
    if (u?.uswallow && mon !== u.ustuck) return false;
    if (u?.uinwater
        && !(dist2(mon.mx, mon.my, u.ux, u.uy) <= 2 && is_pool(mon.mx, mon.my)))
        return false;
    return Detect_monsters_hero()
        || tp_sensemon(mon) || match_warn_of_mon(mon);
}

// C ref: vision.c:703 — vision_recalc() calls do_light_sources(next_array).
// js/vision.js cannot import this file directly (doing so reorders ESM module
// evaluation and TDZ-traps mkobj.js via u_init.js), so the entry point is
// registered here and vision.js reads it through gstate.  jsmain.js imports
// this module for the side effect.
hooks.emits_light = emits_light;
hooks.arti_light_radius = arti_light_radius;
hooks.obj_adjust_light_radius = obj_adjust_light_radius;
hooks.obj_sheds_light = obj_sheds_light;
hooks.del_light_source_obj = (obj) => del_light_source(LS_OBJECT, obj);
hooks.lightsources = (cs_rows) => {
    sync_monster_light_sources();
    do_light_sources(cs_rows);
};

// C refs: makemon.c:814-815, mklev.c:1919 — a candle starts burning
// immediately on unlit ground.  Exposed through hooks to avoid importing
// light.js into the synchronous monster and level generators.
hooks.beginCandleBurn = (x, y, otmp) => {
    // C ref: timeout.c:1779-1785 — first candle warning is at 75 or 15 fuel.
    const age = otmp.age | 0;
    if (!age) return;
    const turns = age > 75 ? age - 75 : age > 15 ? age - 15 : age;
    if (!start_object_timer(turns, BURN_OBJECT, otmp)) return;
    otmp.lamplit = true;
    otmp.age -= turns;
    new_light_source(x, y, candle_light_range(otmp), LS_OBJECT, otmp);
};

// C ref: timeout.c begin_burn(obj, FALSE) for the fuel-timer lamps, done
// synchronously for sp_lev.c create_object (`if (o->lit) begin_burn(otmp,
// FALSE)`), which cannot await.  Oil lamp / brass lantern / potion of oil:
// the next warning is at the 150/100/50/25 fuel mark, the BURN_OBJECT timer
// is started and the light source is attached; a magic lamp has no timer.
// No RNG.  A lit candle goes through hooks.beginCandleBurn.
hooks.beginLampBurn = (x, y, otmp) => {
    const age = otmp.age | 0;
    let radius = 3;
    let turns;
    switch (otmp.otyp) {
    case MAGIC_LAMP():
        otmp.lamplit = 1;
        new_light_source(x, y, radius, LS_OBJECT, otmp);
        return;
    case POT_OIL():
        if (!age) return;
        turns = otmp.odiluted ? Math.floor((3 * age + 2) / 4) : age;
        radius = 1; /* very dim light */
        break;
    case BRASS_LANTERN():
    case OIL_LAMP():
        if (!age) return;
        turns = age > 150 ? age - 150 : age > 100 ? age - 100
              : age > 50 ? age - 50 : age > 25 ? age - 25 : age;
        break;
    default:
        return;
    }
    if (!start_object_timer(turns, BURN_OBJECT, otmp)) {
        otmp.lamplit = 0;
        return;
    }
    otmp.lamplit = 1;
    otmp.age -= turns;
    new_light_source(x, y, radius, LS_OBJECT, otmp);
};

// C ref: worn.c m_dowear_type() — `if (artifact_light(best) && !best->lamplit)
// begin_burn(best, FALSE)` / `if (old->lamplit && artifact_light(old))
// end_burn(old, FALSE)` for a monster putting on or taking off gold dragon
// scale mail.  timeout.c's artifact arm (no timer, no RNG) done synchronously
// for the creation-time m_dowear(), which cannot await.
hooks.artifactLight = artifact_light;
hooks.artifactLightOn = (obj) => {
    obj.lamplit = 1;
    const loc = get_obj_location(obj, CONTAINED_TOO | BURIED_TOO);
    if (loc) new_light_source(loc.x, loc.y, arti_light_radius(obj), LS_OBJECT, obj);
    else impossible("begin_burn: can't get obj position");
};
hooks.artifactLightOff = (obj) => {
    del_light_source(LS_OBJECT, obj);
    obj.lamplit = 0;
};

// C ref: makemon.c:1348 `if ((ct = emits_light(mtmp->data)) > 0)
// new_light_source(mtmp->mx, mtmp->my, ct, LS_MONSTER, ...)` — registering the
// source at creation is what sets vision_full_recalc so a freshly created
// yellow light / fire vortex lights its surroundings right away.  Exposed via
// hooks for the same cycle reason as gnomeCandleLight.
hooks.monster_light_source = (mtmp) => {
    const range = emits_light(mtmp.data);
    if (!range) return;
    if (light_base().some((ls) => ls.type === LS_MONSTER && ls.id === mtmp)) return;
    new_light_source(mtmp.mx, mtmp.my, range, LS_MONSTER, mtmp);
};
