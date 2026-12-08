// pickup.js - picking objects up, and container use.
// C ref: src/pickup.c
//
// One JS function per C function.  Where a routine's window half needs the tty
// menu code that js/invent.js owns, the selection is delegated there and the
// branch/count logic stays here, on C's line order.

import { Half_physical_damage_hero, uteetering_at_seen_pit, uescaped_shaft } from './youprop.js';
import { upstart, plur } from './hacklib.js';
import { game, hooks, svc_context_run, register_process_static } from './gstate.js';
import { Blind } from './vision.js';
import { read_engr_at } from './engrave.js';
import { rn2, rnd, d } from './rng.js';
import { pline, bot, m_at, newsym, flush_screen, y_n, update_topl, urgent_topl, Hallucination_u } from './display.js';
import { newsym_force } from './display.js';
import { rndmonnam } from './do_name.js';
import { short_oname, thesimpleoname, the, The } from './objnam.js';
import {
    isok, is_pit, is_hole, TT_PIT,
    SLT_ENCUMBER, MOD_ENCUMBER, HVY_ENCUMBER, EXT_ENCUMBER,
    UNENCUMBERED, OVERLOADED,
    IS_ALTAR, IS_THRONE, STONE, POOL, MOAT, WATER, LAVAPOOL,
    T_LOOTED, MENU_TRADITIONAL, MENU_COMBINATION, MENU_FULL, MENU_PARTIAL, OBJ_FLOOR, OBJ_CONTAINED, OBJ_INVENT, OBJ_MINVENT,
    ROT_CORPSE, REVIVE_MON, SHRINK_GLOB, OMONST,
    is_pool, is_lava, A_WIS, HAND } from './const.js';
import { OBJ_FREE, OBJ_DELETED } from './const.js';
import {
    COIN_CLASS, MAXOCLASSES, CORPSE, STATUE, BOULDER, LOADSTONE, GOLD_PIECE,
    SCR_SCARE_MONSTER, WAN_CANCELLATION, AMULET_OF_YENDOR, BELL_OF_OPENING,
    LARGE_BOX, CHEST, ICE_BOX, BAG_OF_HOLDING, BAG_OF_TRICKS, HORN_OF_PLENTY,
    objects, weight, add_to_container, place_object, start_corpse_timeout,
    stop_object_timer, has_omonst, get_mtraits, start_glob_timeout, age_is_relative,
} from './mkobj.js';
import { Is_container as is_container_otyp, is_lockbox_otyp } from './mkobj.js';
import { extensionEvent, extensionObjectEvent, objectView } from './extensions.js';
import {
    invlet_basic, inventoryArray, near_capacity, inv_weight, xname, corpse_xname, killer_xname,
    obj_doname as doname, otense, currency, merge_choice, addinv, freeinv, flush_artitouch,
    prinv, is_worn, count_unpaid, count_buc, look_here, tally_BUCX,
    ansimpleoname, display_inventory_interactive, Stone_resistance_hero,
    describe_decor, sortloot, unsortloot, will_feel_cockatrice,
    SORTLOOT_LOOT, SORTLOOT_INVLET, SORTLOOT_PACK, SORTLOOT_PETRIFY,
    GETOBJ_EXCLUDE, GETOBJ_EXCLUDE_SELECTABLE, GETOBJ_DOWNPLAY, GETOBJ_SUGGEST,
    objects_at, query_objlist_menu, splitobj,
    obj_extract_self, obfree, ynq, encumber_msg,
    stackobj, trycall, useup, useupf, hold_another_object,
    remove_worn_item, g_at, renderWindowScreen, bimanual, is_weptool, welded,
    weldmsg, setuswapwep, setuqwep,
    W_ARMOR_WORN, W_ACCESSORY_WORN, W_WEAPONS_WORN, dropx, dropy,
    report_merge_discovery, carried,
} from './invent.js';
import { setuwep as setuwep_c } from './wield.js';
import { touch_artifact } from './artifact.js';
import { monster_by_pmidx, add_to_minv } from './makemon.js';
import { mflags1_of, mflags2_of, M1_NOTAKE, M1_NOHANDS, M1_NOLIMBS,
         M2_ROCKTHROW, hides_under_flag } from './monflags_data.js';
import { makesingular } from './plural.js';
import { costly_spot } from './shk.js';
import { hliquid, surface } from './dungeon.js';
import { In_sokoban, FOOT } from './const.js';
import { can_reach_floor } from './engrave.js';

/* pickup.c:12 */
export const CONTAINED_SYM = '>';

/* pickup.c:59-62 */
function GOLD_WT(n) { return Math.trunc((n + 50) / 100); }
function GOLD_CAPACITY(w, n) { return (w * -100) - (n + 50) - 1; }

/* pickup.c:66-70 */
const slightloadpfx = 'You have a little trouble',
    moderateloadpfx = 'You have trouble',
    nearloadpfx = 'You have much trouble',
    overloadpfx = 'You have extreme difficulty';

/* hack.h query_objlist() flags */
export const BY_NEXTHERE = 0x01;
export const INCLUDE_VENOM = 0x02;
export const AUTOSELECT_SINGLE = 0x04;
export const USE_INVLET = 0x08;
export const INVORDER_SORT = 0x10;
export const SIGNAL_NOMENU = 0x20;
export const SIGNAL_ESCAPE = 0x40;
export const FEEL_COCKATRICE = 0x80;
export const INCLUDE_HERO = 0x100;

/* hack.h query_category() flags (BY_NEXTHERE/INCLUDE_VENOM's 0x01/0x02 are
   deliberately skipped -- C combines both flag spaces into one qflags int). */
export const ALL_TYPES = 0x20;
export const ALL_TYPES_SELECTED = -2;
export const UNPAID_TYPES = 0x04;
export const WORN_TYPES = 0x10;
export const BILLED_TYPES = 0x40;
export const CHOOSE_ALL = 0x80;
import { BUCX_TYPES } from './const.js';
import { is_pick } from './weapon.js';
import { youmonst_data } from './invent.js';
export { BUCX_TYPES };
export const JUSTPICKED = 0x1000;

/* obj.h u_safe_from_fatal_corpse() test bits */
export const st_gloves = 1, st_corpse = 2, st_petrifies = 4, st_resists = 8;
export const st_all = st_gloves | st_corpse | st_petrifies | st_resists;

/* pickup.c:3676 tipping_check_values */
export const TIPCHECK_OK = 0, TIPCHECK_LOCKED = 1, TIPCHECK_TRAPPED = 2,
    TIPCHECK_CANNOT = 3, TIPCHECK_EMPTY = 4;

export const PICK_NONE = 0, PICK_ONE = 1, PICK_ANY = 2;

/* obj.h how_lost values */
const LOST_THROWN = 1, LOST_DROPPED = 2, LOST_STOLEN = 3, LOST_EXPLODING = 4;

/* invent.c look_here() flags */
const LOOKHERE_NOFLAGS = 0, LOOKHERE_PICKED_SOME = 1,
    LOOKHERE_SKIP_DFEATURE = 2;

/* ── the C globals this file owns ──────────────────────────────────────── */

function flags() { game.flags = game.flags || {}; return game.flags; }
function iflags() { game.iflags = game.iflags || {}; return game.iflags; }
function ustate() { game.u = game.u || {}; return game.u; }
/* gv.valid_menu_classes, gc.class_filter, gb.bucx_filter, gs.shop_filter,
   gp.picked_filter, gv.val_for_n_or_more, ga.abort_looting,
   gc.current_container, gs.sellobj_first, gl.loot_reset_justpicked */
function P() {
    if (!game._pickup) {
        game._pickup = {
            valid_menu_classes: '', vmc_count: 0,
            class_filter: false, bucx_filter: false, shop_filter: false,
            picked_filter: false, val_for_n_or_more: 0,
            abort_looting: false, current_container: null,
            sellobj_first: true, loot_reset_justpicked: false,
        };
    }
    return game._pickup;
}
/* gp.pickup_encumbrance already lives on game as _pickup_encumbrance (set by
   js/invent.js's pick_one_obj); keep the single copy. */
function pickup_encumbrance() { return game._pickup_encumbrance || 0; }
function set_pickup_encumbrance(v) { game._pickup_encumbrance = v; }

/* an object chain that may be a JS array (invent, cobj, floor pile) or a real
   nobj/nexthere linked list */
function* objchain(list, by_nexthere = false) {
    if (!list) return;
    if (Array.isArray(list)) { for (const o of list) if (o) yield o; return; }
    for (let o = list; o; o = by_nexthere ? o.nexthere : o.nobj) yield o;
}
function chain_to_array(list, by_nexthere = false) {
    return Array.from(objchain(list, by_nexthere));
}

function Has_contents(obj) { return !!(obj?.cobj && obj.cobj.length); }
function Is_container(obj) {
    return is_container_otyp(obj?.otyp);
}
function Is_box(obj) {
    return is_lockbox_otyp(obj?.otyp);
}
function Is_mbag(obj) {
    return obj?.otyp === BAG_OF_HOLDING || obj?.otyp === BAG_OF_TRICKS;
}
/* objclass.h SchroedingersBox(o) */
function SchroedingersBox(obj) {
    return obj?.otyp === LARGE_BOX && (obj?.spe | 0) === 1;
}
// C ref: hack.c money_cnt(otmp) — the quan of the FIRST coin stack in the
// chain; gold inside containers is hidden_gold()'s business.
function money_cnt(list) {
    for (const obj of objchain(list))
        if (obj.oclass === COIN_CLASS) return obj.quan || 0;
    return 0;
}
/* hack.c max_capacity() — inv_weight() also refreshes gw.wc (game._wc). */
function max_capacity() {
    const wt = inv_weight();
    return wt - (2 * (game._wc || 1));
}
/* hack.c calc_capacity(xtra_wt) */
function calc_capacity(xtra_wt) {
    const wt = inv_weight() + (xtra_wt || 0);
    if (wt <= 0) return UNENCUMBERED;
    const wc = game._wc;
    if (wc <= 1) return OVERLOADED;
    return Math.min(Math.trunc((wt * 2) / wc) + 1, OVERLOADED);
}
/* hack.c inv_cnt(incl_gold) */
function inv_cnt(incl_gold) {
    let n = 0;
    for (const obj of inventoryArray())
        if (incl_gold || obj.oclass !== COIN_CLASS) ++n;
    return n;
}

/* objclass.h def_oc_syms[].sym, indexed by oclass */
const def_oc_syms = [
    '\0', ']', ')', '[', '=', '"', '(', '%', '!', '?',
    '+', '/', '$', '*', '`', '0', '_', '.',
];
export function def_char_to_objclass(sym) {
    const ix = def_oc_syms.indexOf(sym);
    return ix < 0 ? MAXOCLASSES : ix;
}
/* options.c def_inv_order[] */
const def_inv_order = [12, 5, 2, 3, 7, 9, 10, 8, 4, 11, 6, 13, 14, 15, 16];
function inv_order() { return flags().inv_order || def_inv_order; }

/* ── mondata.h predicates this file needs ──────────────────────────────── */

/* mondata.h touch_petrifies(ptr) — cockatrice / chickatrice (Medusa is only
   flesh_petrifies).  Matched against the generated mons[] table, as in
   js/mon.js and js/dogmove.js. */
function touch_petrifies_pm(corpsenm) {
    const nm = monster_by_pmidx(corpsenm)?.name;
    return nm === 'cockatrice' || nm === 'chickatrice';
}
/* mondata.h is_rider(ptr) — Death / Famine / Pestilence. */
function is_rider_pm(corpsenm) {
    const nm = monster_by_pmidx(corpsenm)?.name;
    return nm === 'Death' || nm === 'Famine' || nm === 'Pestilence';
}
function bigmonst_pm(corpsenm) {
    const MZ_LARGE = 3;
    return (monster_by_pmidx(corpsenm)?.msize ?? 0) >= MZ_LARGE;
}
function notake_hero() { return (mflags1_of(youmonst_data()) & M1_NOTAKE) !== 0; }
function nohands_hero() { return (mflags1_of(youmonst_data()) & M1_NOHANDS) !== 0; }
function nolimbs_hero() {
    return (mflags1_of(youmonst_data()) & M1_NOLIMBS) === M1_NOLIMBS;
}
function throws_rocks_hero() {
    return (mflags2_of(youmonst_data()) & M2_ROCKTHROW) !== 0;
}
/* engrave.c freehand():473 */
function freehand() {
    const uwep = game.uwep;
    return !uwep || !welded(uwep)
        || (!bimanual(uwep) && (!game.uarms || !game.uarms.cursed));
}
function t_at(x, y) {
    for (const t of (game.level?.traps || [])) if (t.tx === x && t.ty === y) return t;
    return null;
}
/* hack.c losehp(n, knam, k_format) — do.js owns the complete port (botl,
   death path, killer text, polymorph arm). */
async function losehp(n, knam, k_format) {
    const { losehp_do } = await import('./do.js');
    await losehp_do(n, knam, k_format);
}
/* hack.h Maybe_Half_Phys(dmg) */
function Maybe_Half_Phys(dmg) {
    return Half_physical_damage_hero() ? Math.trunc((dmg + 1) / 2) : dmg;
}
const LEASH = 236, CANDELABRUM_OF_INVOCATION = 262, SPE_BOOK_OF_THE_DEAD = 409;

/* ═══════════════════════════════════════════════════════════════════════
   pickup.c:76 simple_look()
   ═══════════════════════════════════════════════════════════════════════ */
export async function simple_look(otmp, here) {
    // C ref: pickup.c:85-96 tests the object chain, not its JS array wrapper.
    const chain = chain_to_array(otmp, here);
    if (!chain.length) return;
    if (chain.length === 1) {
        await pline(doname(chain[0]));
        return;
    }
    const lines = [''];
    for (const obj of chain) lines.push(doname(obj));
    const { tty_text_window } = await import('./invent.js');
    await tty_text_window(lines);
}

/* pickup.c:101 collect_obj_classes() — ilets[] gets each distinct class
   symbol; *itemcount counts EVERY object, filtered or not (that is what puts
   'm' in query_classes()'s prompt). */
export function collect_obj_classes(ilets, otmp, here, filter, itemcount) {
    let iletct = 0;
    let out = '';
    if (itemcount) itemcount.count = 0;
    for (const o of objchain(otmp, here)) {
        const c = def_oc_syms[o.oclass];
        if (!out.includes(c) && (!filter || filter(o))) { out += c; iletct++; }
        if (itemcount) itemcount.count += 1;
    }
    if (Array.isArray(ilets)) ilets.splice(0, ilets.length, ...out.split(''));
    else if (ilets && typeof ilets === 'object') ilets.buf = out;
    return iletct;
}

/* pickup.c:141 query_classes() — the menustyle:Traditional/Combination class
   prompt, "What kinds of thing do you want to <action>? [<ilets>]".
   oclasses.buf collects object-class NUMBERS (C's strchr(oclasses,
   obj->oclass)); valid_menu_classes collects class SYMBOLS, because that is
   what this port's allow_category() compares against. */
export async function query_classes(oclasses, one_at_a_time, everything, action,
                                    objs, here, menu_on_demand) {
    const iletsArr = [];
    const itemcount = { count: 0 };
    let oclassct = 0, m_seen = false;
    oclasses.buf = '';
    one_at_a_time.value = everything.value = false;
    if (menu_on_demand) menu_on_demand.value = 0;
    const iletct = collect_obj_classes(iletsArr, objs, here, null, itemcount);
    if (iletct === 0) return false;
    let ilets = iletsArr.join('');

    if (iletct === 1) {
        oclasses.buf = String.fromCharCode(def_char_to_objclass(ilets));
    } else {
        /* C: objs == gi.invent picks 'i', anything else ':'.  A pointer
           compare there; here the chain's own where field says the same. */
        ilets += ' aA' + (chain_to_array(objs, here)[0]?.where === OBJ_INVENT ? 'i' : ':');
    }
    if (itemcount.count && menu_on_demand) ilets += 'm';
    if (count_unpaid(objs)) ilets += 'u';
    const bc = { value: 0 }, uc = { value: 0 }, cc = { value: 0 },
          xc = { value: 0 }, oc = { value: 0 }, jc = { value: 0 };
    tally_BUCX(objs, here, bc, uc, cc, xc, oc, jc);
    if (bc.value) ilets += 'B';
    if (uc.value) ilets += 'U';
    if (cc.value) ilets += 'C';
    if (xc.value) ilets += 'X';
    if (jc.value) ilets += 'P';

    if (ilets.length > 1) {
        let where = null;
        ask_again:
        for (;;) {
            oclasses.buf = ''; oclassct = 0;
            one_at_a_time.value = everything.value = false;
            let not_everything = false, filtered = false;
            const { hooked_tty_getlin } = await import('./extcmd-handlers.js');
            const inbuf = await hooked_tty_getlin(
                `What kinds of thing do you want to ${action}? [${ilets}]`, null);
            if (String(inbuf).charAt(0) === '\x1b') return false;

            for (const sym of String(inbuf)) {
                if (sym === ' ') {
                    continue;
                } else if (sym === 'A') {
                    one_at_a_time.value = true;
                } else if (sym === 'a') {
                    everything.value = true;
                } else if (sym === ':') {
                    await simple_look(objs, here); /* dumb if objs==invent */
                    const head = chain_to_array(objs, here)[0];
                    if (head?.where === OBJ_CONTAINED && head.ocontainer)
                        head.ocontainer.cknown = 1;
                    continue ask_again;
                } else if (sym === 'i') {
                    await display_inventory_interactive(null);
                    continue ask_again;
                } else if (sym === 'm') {
                    m_seen = true;
                } else if ('uBUCXP'.includes(sym)) {
                    add_valid_menu_class(sym);
                    filtered = true;
                } else {
                    const oc_of_sym = def_char_to_objclass(sym);
                    if (ilets.includes(sym)) {
                        add_valid_menu_class(sym);
                        oclasses.buf += String.fromCharCode(oc_of_sym);
                        oclassct++;
                    } else {
                        if (where === null)
                            where = (action === 'pick up') ? 'here'
                                : (action === 'take out') ? 'inside' : '';
                        /* update_topl, not pline: these accumulate onto one
                           topline (C's pline concat rule) — "There are no #'s
                           here.  There are no l's here. ..." for a typed
                           "#loot" — and page it when the next one won't fit. */
                        await update_topl(where ? `There are no ${sym}'s ${where}.`
                                                : `You have no ${sym}'s.`);
                        not_everything = true;
                    }
                }
            }
            if (m_seen && menu_on_demand) {
                menu_on_demand.value = ((everything.value || !oclassct) && !filtered)
                    ? -2 : -3;
                return false;
            }
            if (!oclassct && (!everything.value || not_everything)) {
                one_at_a_time.value = true;  /* force 'A' */
                everything.value = false;    /* inhibit 'a' */
            }
            break;
        }
    }
    return true;
}

/* objnam.c safe_qbuf() — "<prefix><object name><suffix>", guaranteed to fit
   in QBUFSZ-1.  The name goes through short_oname() (cut called/named strings,
   dropped erosion words, `altfunc`) and falls back to `lastR` when still too
   long; a prefix leaving no room for even `lastR` truncates the filler. */
const QBUFSZ = 128;
const something = 'something';
export function safe_qbuf(qprefix, qsuffix, obj, func, altfunc, lastR) {
    const lenlimit = QBUFSZ - 1;
    qprefix = qprefix || '';
    qsuffix = qsuffix || '';
    let qbuf = qprefix.slice(0, lenlimit);
    let len = qbuf.length;

    if (len + lastR.length + qsuffix.length > lenlimit) {
        /* too long; skip formatting, last resort output is truncated */
        if (len < lenlimit) {
            qbuf += lastR.slice(0, lenlimit - len);
            len = qbuf.length;
            if (len < lenlimit)
                qbuf += qsuffix.slice(0, lenlimit - len);
        }
    } else {
        /* suffix and last resort are guaranteed to fit */
        len += qsuffix.length; /* include the pending suffix */
        const bufp = short_oname(obj, func, altfunc, lenlimit - len);
        qbuf += (len + bufp.length <= lenlimit) ? bufp : lastR;
        qbuf += qsuffix;
    }
    return qbuf;
}

/* hack.h ynaq()/ynNaq() — yn_function(query, "ynaq"/"yn#aq", 'y').  The '#'
   count entry needs tty_yn_function's digit-collection mode, which js/display's
   y_n() does not have, so a digit is ignored rather than starting a count. */
/* win/tty/topl.c tty_yn_function():398 — a NEED_MORE topline is paged before
   the prompt is drawn (unless a previous --More-- was ESC'd, i.e. WIN_STOP).
   js/display's y_n() keys that off its own _yn_need_more flag, so the
   pline-pending case is handled here. */
export async function yn_pending_more() {
    if (game._toplin === 1 && !game._winStop) {
        const { topl_more } = await import('./display.js');
        await topl_more();
        game._pending_message = '';
        game._toplin = 0;
    }
}
async function ynaq(query) { await yn_pending_more(); return await y_n(query, 'ynaq\x1b', 'y'); }
async function ynNaq(query) { await yn_pending_more(); return await y_n(query, 'yn#aq\x1b', 'y'); }

/* pickup.c:273 u_safe_from_fatal_corpse() */
export function u_safe_from_fatal_corpse(obj, tests) {
    if (((tests & st_gloves) && game.uarmg)
        || ((tests & st_corpse) && obj?.otyp !== CORPSE)
        || ((tests & st_petrifies) && !touch_petrifies_pm(obj?.corpsenm))
        || ((tests & st_resists) && Stone_resistance_hero()))
        return true;
    return false;
}

/* pickup.c:285 fatal_corpse_mistake() — bare-handed touch of a cockatrice
   corpse.  poly_when_stoned()/polymon() (polyself.c) covers only golem forms,
   which no hero in this port takes. */
export async function fatal_corpse_mistake(obj, remotely) {
    if (u_safe_from_fatal_corpse(obj, st_all) || remotely) return false;
    /* corpse_xname(obj, NULL, CXN_SINGULAR | CXN_ARTICLE) */
    await pline(`Touching ${corpse_xname(obj, null, 1 | 8)} is a fatal mistake.`);
    await (await import('./polyself.js')).instapetrify(killer_xname(obj));
    return true;
}

/* pickup.c:303 rider_corpse_revival() */
export async function rider_corpse_revival(obj, remotely) {
    if (!obj || obj.otyp !== CORPSE || !is_rider_pm(obj.corpsenm)) return false;
    await pline(`At your ${remotely ? 'attempted acquisition' : 'touch'}, `
                + 'the corpse suddenly moves...');
    const { revive_corpse } = await import('./do.js');
    await revive_corpse(obj);
    const { exercise } = await import('./attrib.js');
    exercise(A_WIS, false);
    return true;
}

/* pickup.c:317 force_decor() — wand of probing zapped down. */
export async function force_decor(via_probing) {
    game._decor_fumble_override = true;
    game._decor_levitate_override = !!via_probing;
    iflags().prev_decor = STONE;
    await describe_decor();
    game._decor_fumble_override = game._decor_levitate_override = false;
    const u = ustate();
    const loc = game.level?.at?.(u.ux, u.uy);
    if (loc && game.lastseentyp?.[u.ux])
        game.lastseentyp[u.ux][u.uy] = loc.typ;
}

/* pickup.c:337 deferred_decor() */
export async function deferred_decor(setup) {
    if (!flags().mention_decor) {
        iflags().defer_decor = false;
    } else if (setup) {
        iflags().defer_decor = true;
    } else {
        await describe_decor();
        iflags().defer_decor = false;
    }
}

/* pickup.c:430 check_here() — look at the objects here (uchain excluded from
   the count), else read the engraving. */
export async function check_here(picked_some) {
    const u = ustate();
    let lhflags = picked_some ? LOOKHERE_PICKED_SOME : LOOKHERE_NOFLAGS;

    if (flags().mention_decor) {
        if (await describe_decor()) lhflags |= LOOKHERE_SKIP_DFEATURE;
    }
    let ct = 0;
    for (const obj of objects_at(u.ux, u.uy)) if (obj !== u.uchain) ct++;

    if (ct) {
        if (svc_context_run()) {
            const { nomul } = await import('./hack.js');
            nomul(0);
        }
        await flush_screen(1);
        await look_here(ct, lhflags);
    } else {
        await read_engr_at(u.ux, u.uy);
    }
}

/* pickup.c:460 n_or_more() */
export function n_or_more(obj) {
    if (obj === game.u?.uchain) return false;
    return (obj.quan || 0) >= P().val_for_n_or_more;
}

/* pickup.c:469 menu_class_present() */
export function menu_class_present(c) {
    const ch = typeof c === 'number' ? String.fromCharCode(c) : c;
    return !!(c && P().valid_menu_classes.includes(ch));
}

/* pickup.c:475 add_valid_menu_class() — c == 0 resets. */
export function add_valid_menu_class(c) {
    const p = P();
    if (c === 0) {
        p.vmc_count = 0;
        p.valid_menu_classes = '';
        p.class_filter = p.bucx_filter = p.shop_filter = false;
        p.picked_filter = false;
        return;
    }
    if (!menu_class_present(c)) {
        const ch = typeof c === 'number' ? String.fromCharCode(c) : c;
        p.valid_menu_classes += ch;
        p.vmc_count++;
        switch (ch) {
        case 'B': case 'U': case 'C': case 'X': p.bucx_filter = true; break;
        case 'P': p.picked_filter = true; break;
        case 'u': p.shop_filter = true; break;
        default: p.class_filter = true; break;
        }
    }
}

/* pickup.c:509 all_but_uchain() */
export function all_but_uchain(obj) { return obj !== game.u?.uchain; }

/* pickup.c:517 allow_all() */
export function allow_all(_obj) { return true; }

/* pickup.c:523 allow_category() — with more than one filter TYPE active an
   object must match one entry of EACH type, not any entry of any type. */
export function allow_category(obj) {
    const p = P();
    if (!p.class_filter && !p.shop_filter && !p.bucx_filter
        && !p.picked_filter && !ParanoidAutoAll())
        return false;

    if (obj.oclass === COIN_CLASS && p.class_filter)
        return p.valid_menu_classes.includes(def_oc_syms[COIN_CLASS]);

    if (Role_if_CLERIC() && !obj.bknown) obj.bknown = 1;

    if (p.class_filter
        && !p.valid_menu_classes.includes(def_oc_syms[obj.oclass]))
        return false;
    if (p.shop_filter && !obj.unpaid
        && !(Has_contents(obj) && count_unpaid(obj.cobj) > 0))
        return false;
    if (p.bucx_filter) {
        let bucx;
        if (obj.oclass === COIN_CLASS) {
            bucx = flags().goldX ? 'X' : 'U';
        } else {
            bucx = !obj.bknown ? 'X'
                : obj.blessed ? 'B'
                    : obj.cursed ? 'C'
                        : 'U';
        }
        if (!p.valid_menu_classes.includes(bucx)) return false;
    }
    if (p.picked_filter && !obj.pickup_prev) return false;
    return true;
}
function ParanoidAutoAll() {
    return (((game.flags?.paranoia_bits) | 0) & 0x1000 /* PARANOID_AUTOALL */) !== 0;
}
function Role_if_CLERIC() {
    const PM_CLERIC = 6;
    return (game.urole?.mnum) === PM_CLERIC;
}

/* pickup.c:597 allow_cat_no_uchain() — #if 0 in C; kept for parity. */
export function allow_cat_no_uchain(obj) {
    const p = P();
    return obj !== game.u?.uchain
        && ((p.valid_menu_classes.includes('u') && obj.unpaid)
            || p.valid_menu_classes.includes(def_oc_syms[obj.oclass]));
}

/* pickup.c:609 is_worn_by_type() */
export function is_worn_by_type(otmp) {
    return is_worn(otmp) && allow_category(otmp);
}

/* gl.loot_reset_justpicked setter (read by invent.js addinv_core0) */
export function set_loot_reset_justpicked(v) { P().loot_reset_justpicked = v; }

/* pickup.c:616 reset_justpicked() */
export function reset_justpicked(olist) {
    for (const otmp of objchain(olist)) otmp.pickup_prev = 0;
}

/* pickup.c:635 count_justpicked() */
export function count_justpicked(olist) {
    let cnt = 0;
    for (const otmp of objchain(olist)) if (otmp.pickup_prev) cnt++;
    return cnt;
}

/* pickup.c:648 find_justpicked() */
export function find_justpicked(olist) {
    for (const otmp of objchain(olist)) if (otmp.pickup_prev) return otmp;
    return null;
}

/* ═══════════════════════════════════════════════════════════════════════
   pickup.c:672 pickup()
     what > 0 autopickup;  == 0 interactive;  < 0 pick -what of something.
   Returns 1 if a pickup was attempted.
   ═══════════════════════════════════════════════════════════════════════ */
export async function pickup(what) {
    const u = ustate();
    let n = 0, n_tried = 0, n_picked = 0;
    let pick_list = null;
    const autopickup = what > 0;

    if (autopickup && (game.multi ?? 0) < 0 && unconscious()) {
        iflags().prev_decor = STONE;
        return 0;
    }
    set_pickup_encumbrance(0);
    const count = what < 0 ? -what : 0;

    if (!u.uswallow) {
        const here = objects_at(u.ux, u.uy);
        const OBJ_AT = here.length > 0;
        if (autopickup && (game.context?.nopick || !OBJ_AT
                           || (is_pool(u.ux, u.uy) && !u.uinwater)
                           || is_lava(u.ux, u.uy))) {
            if (flags().mention_decor) await describe_decor();
            await read_engr_at(u.ux, u.uy);
            return 0;
        }
        const t = t_at(u.ux, u.uy);
        if (!can_reach_floor(!!(t && is_pit(t.ttyp)))) {
            await describe_decor(); /* even when !flags.mention_decor */
            if (((game.multi ?? 0) && !svc_context_run())
                || (autopickup && !flags().pickup)
                || (t && (uteetering_at_seen_pit(t) || uescaped_shaft(t))))
                await read_engr_at(u.ux, u.uy);
            return 0;
        }
        if (((game.multi ?? 0) && !svc_context_run())
            || (autopickup && !flags().pickup)
            || notake_hero()) {
            await check_here(false);
            if (notake_hero() && OBJ_AT && (autopickup || flags().pickup))
                await pline('You are physically incapable of picking anything up.');
            return 0;
        }
        const run = svc_context_run();
        if (OBJ_AT && run && run !== 8 && !game.context.nopick) {
            const { nomul } = await import('./hack.js');
            nomul(0);
        }
    }

    add_valid_menu_class(0); /* reset */
    const objchain_p = u.uswallow ? (u.ustuck?.minvent || [])
        : objects_at(u.ux, u.uy);
    let traverse_how = u.uswallow ? 0 : BY_NEXTHERE;

    /* C's `goto menu_pickup` / `goto pickupdone` */
    let menu_pickup = false, pickupdone = false;

    if (autopickup) {
        const picked = { list: null };
        n = autopick(objchain_p, traverse_how, picked);
        pick_list = picked.list;
        menu_pickup = true;
    } else if (menu_style() !== MENU_TRADITIONAL || iflags().menu_requested) {
        traverse_how |= AUTOSELECT_SINGLE
            | (flags().sortpack !== false ? INVORDER_SORT : 0);
        const picked = { list: null };
        if (count) {
            P().val_for_n_or_more = count;
            n = await query_objlist(`Pick ${count} of what?`, objchain_p,
                                    traverse_how, picked, PICK_ONE, n_or_more);
            for (let i = 0; i < n; i++) picked.list[i].count = count;
        } else {
            n = await query_objlist('Pick up what?', objchain_p,
                                    traverse_how | FEEL_COCKATRICE,
                                    picked, PICK_ANY, all_but_uchain);
        }
        pick_list = picked.list;
        menu_pickup = true;
    } else {
        /* pickup.c:786 "old style interface" — menustyle:Traditional without
           the 'm' prefix: a class prompt, then one y/n per object. */
        const chain = chain_to_array(objchain_p, (traverse_how & BY_NEXTHERE) !== 0);
        const oclasses = { buf: '' };       /* types to consider (empty for all) */
        const all_of_a_type = { value: true };  /* take all of considered types */
        const selective = { value: false };     /* ask for each item */
        const ct = chain.length;
        let end_query = false;

        if (ct === 1 && count) {
            /* if only one thing, then pick it */
            const obj = chain[0];
            const lcount = Math.min(obj.quan, count);
            n_tried++;
            reset_justpicked(inventoryArray());
            if ((await pickup_object(obj, lcount, false)) > 0) n_picked++;
            end_query = true;
        } else if (ct >= 2) {
            const via_menu = { value: 0 };
            /* update_topl, not pline: C's pline() leaves toplin == NEED_MORE,
               which is what makes getline.c page this line before drawing
               query_classes()'s prompt. */
            await update_topl(`There are ${ct <= 10 ? 'several' : 'many'} objects here.`);
            if (!(await query_classes(oclasses, selective, all_of_a_type, 'pick up',
                                      objchain_p, (traverse_how & BY_NEXTHERE) !== 0,
                                      via_menu))) {
                if (!via_menu.value) {
                    pickupdone = true;
                } else {
                    if (selective.value) traverse_how |= INVORDER_SORT;
                    const picked = { list: null };
                    n = await query_objlist('Pick up what?', objchain_p, traverse_how,
                                            picked, PICK_ANY,
                                            via_menu.value === -2 ? allow_all
                                                                  : allow_category);
                    pick_list = picked.list;
                    menu_pickup = true;
                }
            }
        }

        if (!pickupdone && !menu_pickup && !end_query) {
            const bycat = menu_class_present('B') || menu_class_present('U')
                || menu_class_present('C') || menu_class_present('X');
            for (const obj of chain) {
                if (bycat ? !allow_category(obj)
                          : (!selective.value && oclasses.buf
                             && !oclasses.buf.includes(String.fromCharCode(obj.oclass))))
                    continue;

                let lcount = -1;
                if (!all_of_a_type.value) {
                    const qbuf = safe_qbuf('Pick up ', '?', obj, doname,
                                           ansimpleoname, something);
                    const ans = (obj.quan < 2) ? await ynaq(qbuf) : await ynNaq(qbuf);
                    if (ans === 'q') break;      /* end_query: out 2 levels */
                    if (ans === 'n') continue;
                    if (ans === 'a') {
                        all_of_a_type.value = true;
                        if (selective.value) {
                            selective.value = false;
                            oclasses.buf = String.fromCharCode(obj.oclass);
                        }
                    }
                    /* '#' (count entry) can't be answered; see ynNaq() */
                }
                if (lcount === -1) lcount = obj.quan;

                if (!n_tried) reset_justpicked(inventoryArray());
                n_tried++;
                const res = await pickup_object(obj, lcount, false);
                if (res < 0) break;
                n_picked += res;
            }
        }
    }

    if (menu_pickup) {
        if (n > 0) reset_justpicked(inventoryArray());
        n_tried = n;
        for (let i = 0; i < n; i++) {
            const res = await pickup_object(pick_list[i].obj, pick_list[i].count,
                                            false);
            if (res < 0) break;
            n_picked += res;
        }
    }

    if (!pickupdone && !u.uswallow) {
        /* C ref: pickup.c:895 — a hider re-hides under whatever is left here */
        if (hides_under_flag(youmonst_data()))
            await (await import('./monmove.js')).hideunder(u);
        if (n_picked) newsym_force(u.ux, u.uy);
        if (autopickup) await check_here(n_picked > 0);
    }
    set_pickup_encumbrance(0);
    add_valid_menu_class(0); /* reset */
    return n_tried > 0 ? 1 : 0;
}

/* C ref: options.c optfn_menustyle() — flags.menu_style.  Only the value's
   FIRST letter matters ('n'/'t' Traditional, 'c' Combination, 'f' Full,
   'p' Partial), and a negated "!menustyle" selects Traditional too.  Converted
   here rather than in the parser for the same reason as pickup_types(). */
export function menu_style() {
    const raw = flags().menustyle;
    if (typeof raw === 'number') return raw;
    if (raw === false) return MENU_TRADITIONAL;
    switch (String(raw ?? '').charAt(0).toLowerCase()) {
    case 'n': case 't': return MENU_TRADITIONAL;
    case 'c': return MENU_COMBINATION;
    case 'p': return MENU_PARTIAL;
    default: return MENU_FULL;   /* optlist.h initial value */
    }
}
// C ref: trap.c unconscious() (const.js).
import { unconscious } from './const.js';

/* C ref: options.c optfn_pickup_types() — flags.pickup_types holds object
   CLASS CODES, not the symbols the user typed: each character goes through
   def_char_to_objclass(), duplicates and unrecognized symbols are dropped, and
   a leading 'a'/'A' (after any spaces) means "all classes", i.e. an empty list.
   Converted here rather than in the parser because js/options.js records every
   compound option's value verbatim under its C option name. */
let pickup_types_src = null, pickup_types_oc = [];
function pickup_types() {
    const raw = flags().pickup_types;
    const src = (raw == null) ? '' : String(raw);
    if (src === pickup_types_src) return pickup_types_oc;
    pickup_types_src = src;
    let op = 0;
    while (op < src.length && src[op] === ' ') op++;
    const out = [];
    if (src[op] !== 'a' && src[op] !== 'A') {
        for (; op < src.length; op++) {
            const oc_sym = def_char_to_objclass(src[op]);
            if (oc_sym !== MAXOCLASSES && !out.includes(oc_sym)) out.push(oc_sym);
        }
    }
    pickup_types_oc = out;
    return out;
}

/* C ref: options.c optfn_pickup_burden() — the value's FIRST character,
   lowercased, selects the level ("streSsed"/"straiNed"/"overTaxed" are picked
   by their capitalized letter, not their initial); anything else is a config
   error that leaves the previous value.  Converted here for the same reason as
   pickup_types: js/options.js records compound values verbatim. */
export function pickup_burden() {
    const raw = flags().pickup_burden;
    if (typeof raw === 'number') return raw;
    switch (String(raw ?? '').charAt(0).toLowerCase()) {
    case 'u': return UNENCUMBERED;
    case 'b': return SLT_ENCUMBER;
    case 's': return MOD_ENCUMBER;
    case 'n': return HVY_ENCUMBER;
    case 'o': case 't': return EXT_ENCUMBER;
    case 'l': return OVERLOADED;
    default: return MOD_ENCUMBER; /* options.c:7207 initial value */
    }
}

/* pickup.c:912 check_autopickup_exceptions() — ga.apelist, newest entry first,
   matched against makesingular(doname(obj)) as an unanchored POSIX ERE. */
export function check_autopickup_exceptions(obj) {
    const apelist = game.apelist;
    if (!apelist || !apelist.length) return null;
    const objdesc = makesingular(String(doname(obj)));
    for (const ape of apelist) if (ape.regex.test(objdesc)) return ape;
    return null;
}

/* pickup.c:930 autopick_testobj() — 'costly' is computed once per autopickup
   run (calc_costly on the first object only), exactly as in C. */
let autopick_costly = false;
register_process_static(() => { autopick_costly = false; });
export function autopick_testobj(otmp, calc_costly) {
    const otypes = pickup_types();

    if (calc_costly)
        autopick_costly = (otmp.where === OBJ_FLOOR
                           && !!costly_spot(otmp.ox, otmp.oy));

    /* an unpaid item in a shop is never auto-picked */
    if (autopick_costly && !otmp.no_charge) return false;
    if (otmp.in_use) return false;
    if (objects[otmp.otyp]?.fixed) return false;

    /* pickup_thrown/pickup_stolen/dropped_nopick override BOTH pickup_types
       and the exception list.  All three default ON in C (optlist.h Term_False
       + initoptions' On), and js/options.js keys them by C OPTION name — so
       'dropped_nopick', not the flags.nopick_dropped field it feeds. */
    if ((flags().pickup_thrown !== false && otmp.how_lost === LOST_THROWN)
        || (flags().pickup_stolen !== false && otmp.how_lost === LOST_STOLEN))
        return true;
    if (flags().dropped_nopick !== false && otmp.how_lost === LOST_DROPPED)
        return false;
    if (otmp.how_lost === LOST_EXPLODING) return false;

    let pickit = !otypes.length || otypes.includes(otmp.oclass);

    const ape = check_autopickup_exceptions(otmp);
    if (ape) pickit = !!ape.grab;

    return pickit;
}

/* pickup.c:975 autopick() */
export function autopick(olist, follow, pick_list) {
    let n = 0;
    let check_costly = true;
    const chain = chain_to_array(olist, (follow & BY_NEXTHERE) !== 0);
    for (const curr of chain) {
        if (autopick_testobj(curr, check_costly)) ++n;
        check_costly = false;
    }
    if (n) {
        const pi = [];
        for (const curr of chain)
            if (autopick_testobj(curr, false))
                pi.push({ obj: curr, count: curr.quan });
        pick_list.list = pi;
        return pi.length;
    }
    return 0;
}

/* ═══════════════════════════════════════════════════════════════════════
   pickup.c:1025 query_objlist()
   The menu build/selection is js/invent.js's query_objlist_menu(); the
   counting, AUTOSELECT_SINGLE shortcut, cockatrice bail-out and count
   fix-ups are C's.
   ═══════════════════════════════════════════════════════════════════════ */
export async function query_objlist(qstr, olist_p, qflags, pick_list, how,
                                    allow) {
    pick_list.list = null;
    const by_nexthere = (qflags & BY_NEXTHERE) !== 0;
    const olist = chain_to_array(olist_p, by_nexthere);
    const engulfer = (qflags & INCLUDE_HERO) !== 0;
    if (!olist.length && !engulfer) return 0;

    let n = 0, last = null;
    for (const curr of olist) if (allow(curr)) { last = curr; n++; }

    /* C ref: pickup.c query_objlist() `olist->where == OBJ_MINVENT && engulfing_u(olist->ocarry)`:
       only the inventory of the monster the hero is inside counts, not any monster's. */
    const engulfer_minvent = olist.length > 0 && olist[0].where === OBJ_MINVENT
        && !!game.u?.uswallow && game.u?.ustuck === olist[0].ocarry;
    if (engulfer_minvent && n === 1 && olist[0].owornmask)
        qflags &= ~AUTOSELECT_SINGLE;
    if (engulfer) { ++n; qflags &= ~AUTOSELECT_SINGLE; }

    if (n === 0) return (qflags & SIGNAL_NOMENU) ? -1 : 0;

    if (n === 1 && (qflags & AUTOSELECT_SINGLE)) {
        pick_list.list = [{ obj: last, count: last.quan }];
        return 1;
    }

    const sortloot_opt = flags().sortloot ?? 'l'; /* initoptions_init() default */
    const sortflags =
        (((sortloot_opt === 'f'
           || (sortloot_opt === 'l' && !(qflags & USE_INVLET)))
            ? SORTLOOT_LOOT
            : ((qflags & USE_INVLET) ? SORTLOOT_INVLET : 0))
         | (flags().sortpack !== false ? SORTLOOT_PACK : 0)
         | ((qflags & FEEL_COCKATRICE) ? SORTLOOT_PETRIFY : 0));
    const sortedolist = sortloot(olist, sortflags, by_nexthere, allow);

    /* the cockatrice bail-out happens during the menu build, i.e. AFTER the
       AUTOSELECT_SINGLE shortcut and BEFORE anything is displayed */
    for (const sli of sortedolist) {
        const curr = sli.obj;
        if (!curr) break;
        if ((qflags & FEEL_COCKATRICE) && curr.otyp === CORPSE
            && will_feel_cockatrice(curr, false)) {
            unsortloot(sortedolist);
            await look_here(0, LOOKHERE_NOFLAGS);
            return 0;
        }
    }
    unsortloot(sortedolist);

    const chosen = await query_objlist_menu(qstr, olist_p, qflags, how, allow);
    if (!chosen || !chosen.length) return 0;

    const picked = [];
    for (const mi of chosen) {
        const curr = mi.obj;
        if (engulfer_minvent && curr.owornmask) {
            /* C: You_cant("pick %s up.", ysimple_name(curr)); */
            const { ysimple_name } = await import('./invent.js');
            await pline(`You can't pick ${ysimple_name(curr)} up.`);
            continue;
        }
        picked.push({ obj: curr, count: mi.count });
    }
    if (!picked.length) return 0;
    pick_list.list = picked;
    return picked.length;
}

/* pickup.c:1511 count_categories() */
export function count_categories(olist, qflags) {
    const chain = chain_to_array(olist, (qflags & BY_NEXTHERE) !== 0);
    const do_worn = (qflags & WORN_TYPES) !== 0;
    let ccount = 0;
    for (const pk of inv_order()) {
        let counted_category = false;
        for (const curr of chain) {
            if (curr.oclass === pk) {
                if (do_worn
                    && !((curr.owornmask || 0)
                         & (W_ARMOR_WORN | W_ACCESSORY_WORN | W_WEAPONS_WORN)))
                    continue;
                if (!counted_category) { ccount++; counted_category = true; }
            }
        }
    }
    return ccount;
}

/* pickup.c:1544 delta_cwt() — how much lighter the container gets when obj
   leaves it.  Only a bag of holding compresses. */
export function delta_cwt(container, obj) {
    if (container.otyp !== BAG_OF_HOLDING) return obj.owt;
    const owt = container.owt;
    const cobj = container.cobj || [];
    const ix = cobj.indexOf(obj);
    if (ix < 0) return owt;   /* C panics here */
    cobj.splice(ix, 1);
    const nwt = weight(container);
    cobj.splice(ix, 0, obj);
    return owt - nwt;
}

/* pickup.c:1570 carry_count() — how many of obj can be lifted; fills
   wts.before / wts.after. */
export async function carry_count(obj, container, count, telekinesis, wts) {
    const adjust_wt = !!container && carried(container);
    const is_gold = obj.oclass === COIN_CLASS;
    let wt, iw, ow, oow, qq;

    /* mkobj.c keeps obj->owt == weight(obj) at all times; restore the
       invariant for any object this port created as a bare literal, or the
       arithmetic below goes NaN and refuses every lift. */
    if (obj.owt == null) obj.owt = weight(obj);
    const savequan = obj.quan;
    const saveowt = obj.owt;
    const umoney = money_cnt(inventoryArray());
    iw = max_capacity();

    if (count !== savequan) { obj.quan = count; obj.owt = weight(obj); }
    wt = iw + obj.owt;
    if (adjust_wt) wt -= delta_cwt(container, obj);
    if (is_gold)
        wt -= (GOLD_WT(umoney) + GOLD_WT(count) - GOLD_WT(umoney + count));
    if (count !== savequan) { obj.quan = savequan; obj.owt = saveowt; }
    wts.before = iw;
    wts.after = wt;

    if (wt < 0) return count;

    if (is_gold) {
        iw -= GOLD_WT(umoney);
        if (!adjust_wt) {
            qq = GOLD_CAPACITY(iw, umoney);
        } else {
            oow = 0;
            qq = 50 - (umoney % 100) - 1;
            if (qq < 0) qq += 100;
            for (; qq <= count; qq += 100) {
                obj.quan = qq;
                obj.owt = GOLD_WT(qq);
                ow = GOLD_WT(umoney + qq);
                ow -= delta_cwt(container, obj);
                if (iw + ow >= 0) break;
                oow = ow;
            }
            iw -= oow;
            qq -= 100;
        }
        if (qq < 0) qq = 0;
        else if (qq > count) qq = count;
        wt = iw + GOLD_WT(umoney + qq);
    } else if (count > 1 || count < obj.quan) {
        for (qq = 1; qq <= count; qq++) {
            obj.quan = qq;
            ow = weight(obj);
            obj.owt = ow;
            if (adjust_wt) ow -= delta_cwt(container, obj);
            if (iw + ow >= 0) break;
            wt = iw + ow;
        }
        --qq;
    } else {
        qq = 0;   /* only one, and we can't lift it */
    }
    obj.quan = savequan;
    obj.owt = saveowt;

    let obj_nambuf = '', where = '', verb = '';
    if (qq < count) {
        obj_nambuf = doname(obj);
        if (container) {
            where = `in ${the(xname(container))}`;
            verb = 'carry';
        } else {
            where = 'lying here';
            verb = telekinesis ? 'acquire' : 'lift';
        }
    }
    if (qq > 0) {
        if (qq < count)
            await pline(`You can only ${verb} ${qq === 1 ? 'one' : 'some'}`
                        + ` of the ${obj_nambuf} ${where}.`);
        wts.after = wt;
        return qq;
    }

    if (!container) where = 'here';
    let prefx1, prefx2, suffx;
    if (inventoryArray().length || umoney) {
        prefx1 = 'you cannot '; prefx2 = ''; suffx = ' any more';
    } else {
        prefx1 = (obj.quan === 1) ? 'it ' : 'even one ';
        prefx2 = 'is too heavy for you to '; suffx = '';
    }
    await pline(`There ${otense(obj, 'are')} ${obj_nambuf} ${where},`
                + ` but ${prefx1}${prefx2}${verb}${suffx}.`);
    return 0;
}

/* pickup.c:1705 lift_object() — able AND willing?  1 lift, 0 decline,
   -1 stop the whole pickup loop. */
export async function lift_object(obj, container, cnt_p, telekinesis) {
    if (objects[obj.otyp]?.fixed) {
        await pline(objects[obj.otyp].fixed);
        return -1;
    }
    if (obj.otyp === BOULDER && In_sokoban()) {
        const { HAND } = await import('./const.js');
        const { body_part } = await import('./invent.js');
        await pline(`You cannot get your ${body_part(HAND)} around this ${xname(obj)}.`);
        return -1;
    }
    if (obj.otyp === LOADSTONE
        || (obj.otyp === BOULDER && throws_rocks_hero())) {
        if (inv_cnt(false) < invlet_basic || !carrying_otyp(obj.otyp)
            || merge_choice(inventoryArray(), obj))
            return 1;   /* lift regardless of current situation */
        await pline('You are carrying too much stuff to pick up '
                    + `${obj.quan === 1 ? 'another' : 'more'} ${xname(obj)}.`);
        return -1;
    }

    const wts = { before: 0, after: 0 };
    cnt_p.value = await carry_count(obj, container, cnt_p.value, telekinesis,
                                    wts);
    let result;
    if (cnt_p.value < 1) {
        result = -1;
    } else if (obj.oclass !== COIN_CLASS
               && inv_cnt(false) >= invlet_basic
               && !merge_choice(inventoryArray(), obj)) {
        await pline('Your knapsack cannot accommodate any more items'
                    + `${nxtobj_gold(obj) ? ' (except gold)' : ''}.`);
        result = -1;
    } else {
        result = 1;
        let prev_encumbr = near_capacity();
        const burden_limit = pickup_burden();
        if (prev_encumbr < burden_limit) prev_encumbr = burden_limit;
        const next_encumbr = calc_capacity(wts.after - wts.before);
        if (next_encumbr > prev_encumbr) {
            if (telekinesis) {
                result = 0;
            } else {
                const savequan = obj.quan;
                obj.quan = cnt_p.value;
                const pfx = (next_encumbr >= EXT_ENCUMBER) ? overloadpfx
                    : (next_encumbr >= HVY_ENCUMBER) ? nearloadpfx
                        : (next_encumbr >= MOD_ENCUMBER) ? moderateloadpfx
                            : slightloadpfx;
                /* C ref: pickup.c lift_object() safe_qbuf(qbuf, qbuf, ".  Continue?", obj,
                   doname, ansimpleoname, something) */
                const qbuf = safe_qbuf(`${pfx} ${!container ? 'lifting' : 'removing'} `,
                                       '.  Continue?', obj, doname,
                                       ansimpleoname, something);
                obj.quan = savequan;
                switch (await ynq(qbuf)) {
                case 'q': result = -1; break;
                case 'n': result = 0; break;
                default: break;   /* 'y' => result == 1 */
                }
                // C ref: pickup.c:1787 clears WIN_MESSAGE after ynq().
                game._pending_message = '';
                game._toplPromptMsg = null;
                game._toplin = 0;
                game._toplinSoft = null;
                game._yn_need_more = false;
            }
        }
    }

    if (obj.otyp === SCR_SCARE_MONSTER && result <= 0 && !container) obj.spe = 0;
    return result;
}
function carrying_otyp(otyp) {
    for (const o of inventoryArray()) if (o.otyp === otyp) return true;
    return false;
}
/* invent.c nxtobj(obj, GOLD_PIECE, obj->where == OBJ_FLOOR) */
function nxtobj_gold(obj) {
    if (obj.where === OBJ_FLOOR) {
        for (const o of objects_at(obj.ox, obj.oy))
            if (o !== obj && o.otyp === GOLD_PIECE) return true;
        return false;
    }
    for (let o = obj.nobj; o; o = o.nobj) if (o.otyp === GOLD_PIECE) return true;
    return false;
}

/* ═══════════════════════════════════════════════════════════════════════
   pickup.c:1803 pickup_object()
   -1 caller should break out of its loop, 0 nothing picked up, 1 otherwise.
   ═══════════════════════════════════════════════════════════════════════ */
export async function pickup_object(obj, count, telekinesis) {
    if (obj.quan < count) return 0;

    // C ref: pickup.c:1817 `if (!Blind) observe_object(obj)`.  This read
    // `game.Blind`, which no module ever sets, so a BLIND hero still learned
    // every picked-up object's appearance ("o - a brilliant blue potion."
    // where C prints "o - a potion.").
    if (!Blind()) (await import('./o_init.js')).observe_object(obj);

    if (obj === game.u?.uchain) {
        return 0;   /* do not pick up attached chain */
    } else if (obj.where === OBJ_MINVENT && obj.owornmask
               && !!game.u?.uswallow && game.u?.ustuck === obj.ocarry) {
        const { ysimple_name } = await import('./invent.js');
        await pline(`You can't pick ${ysimple_name(obj)} up.`);
        return 0;
    } else if (obj.oartifact && !(await touch_artifact(obj, game.u))) {
        return 0;
    } else if (obj.otyp === CORPSE) {
        if ((await fatal_corpse_mistake(obj, telekinesis))
            || (await rider_corpse_revival(obj, telekinesis)))
            return -1;
    } else if (obj.otyp === SCR_SCARE_MONSTER) {
        /* process the count before altering/deleting scrolls */
        const wts = { before: 0, after: 0 };
        count = await carry_count(obj, null, count ? count : obj.quan, false,
                                  wts);
        if (count < 1) return -1;
        if (count > 0 && count < obj.quan) obj = splitobj(obj, count);

        if (obj.blessed) {
            obj.blessed = 0;
        } else if (!obj.spe && !obj.cursed) {
            obj.spe = 1;
        } else {
            await pline(`The scroll${plur(obj.quan)} ${otense(obj, 'turn')} to`
                        + ` dust as you ${telekinesis ? 'raise' : 'pick'}`
                        + ` ${obj.quan === 1 ? 'it' : 'them'} up.`);
            await trycall(obj);
            await useupf(obj, obj.quan);
            return 1;   /* tried and failed, but don't end the pickup loop */
        }
    }

    const cnt_p = { value: count };
    const res = await lift_object(obj, null, cnt_p, telekinesis);
    if (res <= 0) return res;
    count = cnt_p.value;

    /* C ref: pickup.c pick_obj caller — `if (obj->oclass == COIN_CLASS)
       disp.botl = TRUE;` ($ field changes). */
    if (obj.oclass === COIN_CLASS) game.botl = true;
    if (obj.quan !== count && obj.otyp !== LOADSTONE) obj = splitobj(obj, count);

    /* pick_obj() + pickup_prinv(obj, count, "lifting"): js/invent.js's
       pick_one_obj() is that pair — it owns the shop billing and the topline
       chaining the recorded frames depend on. */
    const inv = await import('./invent.js');
    const held = await inv.pick_one_obj(obj, count);
    if (held && game.extensions?.listeners.has('pickup')) {
        await extensionEvent('pickup', { ...objectView(held), quantity: count });
    }
    /* C ref: pickup.c pickup_object() `if (obj->ghostly) fix_ghostly_obj(obj)` */
    if (held?.ghostly) await (await import('./bones.js')).fix_ghostly_obj(held);
    return 1;
}

/* pickup.c:1897 pick_obj() — detach otmp from the floor (or an engulfer),
   bill it, and add it to inventory.  Returns the merged inventory object. */
export async function pick_obj(otmp) {
    const u = ustate();
    const fromfloor = otmp.where === OBJ_FLOOR;
    const ox = otmp.ox, oy = otmp.oy;
    const robshop = !u.uswallow && otmp !== u.uball && !!costly_spot(ox, oy);

    obj_extract_self(otmp);
    if (fromfloor) newsym(ox, oy);
    if (robshop) {
        const { addtobill } = await import('./shk.js');
        await addtobill(otmp, true, false, false);
    }
    const res = addinv(otmp);
    await flush_artitouch();     /* C: addinv_core1() -> artitouch() */
    return res;
}

/* pickup.c:1948 pickup_prinv() — the added-to-invent message, with the
   encumbrance prefix limited to the first item that changes the level. */
export function pickup_prinv_prefix(verb) {
    const nearload = near_capacity();
    if (nearload === pickup_encumbrance()) return null;
    const prefix = (nearload >= EXT_ENCUMBER) ? overloadpfx
        : (nearload >= HVY_ENCUMBER) ? nearloadpfx
            : (nearload >= MOD_ENCUMBER) ? moderateloadpfx
                : (nearload >= SLT_ENCUMBER) ? slightloadpfx
                    : null;
    set_pickup_encumbrance(nearload);
    return prefix ? `${prefix} ${verb}` : null;
}
/* prinv() is a pline() (topl.c update_topl): successive item lines accumulate
   onto one topline or page with --More--, and a wrapped line pages at once. */
export async function pickup_prinv(obj, count, verb) {
    await prinv(pickup_prinv_prefix(verb), obj, count);
}

/* pickup.c:1978 encumber_msg() lives in js/invent.js (it is the one piece of
   pickup.c the rest of the port already imported from there). */
export { encumber_msg };

/* pickup.c:2024 container_at() */
export function container_at(x, y, countem) {
    let container_count = 0;
    for (const cobj of objects_at(x, y)) {
        if (Is_container(cobj)) {
            container_count++;
            if (!countem) break;
        }
    }
    return container_count;
}

/* pickup.c:2041 able_to_loot() */
export async function able_to_loot(x, y, looting) {
    const verb = looting ? 'loot' : 'tip';
    const t = t_at(x, y);
    if (!can_reach_floor(!!(t && is_pit(t.ttyp)))) {
        // C ref: pickup.c able_to_loot(): unskilled rider -> rider_cant_reach(), else cant_reach_floor(x, y, FALSE, TRUE, FALSE).
        const { steed_unskilled, rider_cant_reach } = await import('./steed.js');
        if (steed_unskilled()) await rider_cant_reach();
        else await (await import('./engrave.js')).cant_reach_floor(x, y, false, true, false);
        return false;
    } else if ((is_pool(x, y) && (looting || !game.u?.uinwater)) || is_lava(x, y)) {
        await pline(`You cannot ${verb} things that are deep in the `
                    + `${hliquid(is_lava(x, y) ? 'lava' : 'water')}.`);
        return false;
    } else if (nolimbs_hero()) {
        await pline(`Without limbs, you cannot ${verb} anything.`);
        return false;
    } else if (looting && !freehand()) {
        const { body_part } = await import('./invent.js');
        await pline(`Without a free ${body_part(HAND)}, you cannot loot anything.`);
        return false;
    }
    return true;
}

/* pickup.c:2072 mon_beside() */
export function mon_beside(x, y) {
    for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
            const nx = x + i, ny = y + j;
            if (isok(nx, ny) && m_at(nx, ny)) return true;
        }
    return false;
}

const SPE_WIZARD_LOCK = 381; /* objects.h */

/* pickup.c:2350 reverse_loot() — called when #looting while confused. */
export async function reverse_loot() {
    const u = ustate();
    const x = u.ux, y = u.uy;
    const invent = inventoryArray();

    if (!rn2(3)) {
        /* n objects: 1/(n+1) chance per object, 1/(n+1) to fall off the end */
        let n = inv_cnt(true);
        for (const otmp of [...invent]) {
            if (!rn2(n + 1)) {
                await prinv('You find old loot:', otmp, 0);
                return true;
            }
            --n;
        }
        return false;
    }

    let goldob = null;
    for (const o of [...invent]) {
        if (o.oclass === COIN_CLASS) {
            const contribution = Math.trunc((rnd(5) * o.quan + 4) / 5);
            goldob = (contribution < o.quan) ? splitobj(o, contribution) : o;
            break;
        }
    }
    if (!goldob) return false;

    await remove_worn_item(goldob, false);

    const lev = game.level?.at?.(x, y);
    if (!IS_THRONE(lev?.typ)) {
        await dropx(goldob);
        /* the dropped gold might have fallen to lower level */
        if (g_at(x, y)) await pline('Ok, now there is loot here.');
    } else {
        /* find original coffers chest if present, otherwise use nearest */
        const { fobj } = await import('./mkobj.js');
        let coffers = null, otmp = null;
        for (const o of fobj()) {
            if (o.where !== OBJ_FLOOR || o.otyp !== CHEST) continue;
            if (o.spe === 2) { coffers = o; break; } /* a throne room chest */
            const dist = (c) => (c.ox - x) ** 2 + (c.oy - y) ** 2;
            if (!otmp || dist(o) < dist(otmp)) otmp = o; /* closest ordinary chest */
        }
        if (!coffers) coffers = otmp;

        if (coffers) {
            await update_topl('"Thank you for your contribution to reduce the debt."');
            freeinv(goldob);
            add_to_container(coffers, goldob);
            coffers.owt = weight(coffers);
            coffers.cknown = 0;
            if (!coffers.olocked) {
                const { boxlock } = await import('./lock.js');
                const r = boxlock(coffers, { otyp: SPE_WIZARD_LOCK });
                if (r.msg) await pline(r.msg);
            }
        } else {
            let mon = null;
            if (lev.looted !== T_LOOTED) {
                const { makemon, makemon_appears_msg } = await import('./makemon.js');
                const { courtmon } = await import('./sp_lev.js');
                mon = makemon(courtmon(), x, y, 0);
                /* makemon()'s own arrival line (sync makemon, async caller) */
                if (mon) await makemon_appears_msg(mon, mon.mx, mon.my, 0);
            }
            if (mon) {
                freeinv(goldob);
                add_to_minv(mon, goldob);
                await pline('The exchequer accepts your contribution.');
                if (!rn2(10)) lev.looted = T_LOOTED;
            } else {
                await pline(`You drop ${doname(goldob)}.`);
                await dropx(goldob);
            }
        }
    }
    return true;
}

/* pickup.c:2431 loot_mon() — returns the amount of time that passed. */
export async function loot_mon(mtmp, passed_info, prev_loot) {
    let timepassed = 0;
    const u = ustate();
    const W_SADDLE = 0x00100000; /* prop.h W_SADDLE */
    const otmp = (mtmp && mtmp !== u.usteed)
        ? (mtmp.minvent || []).find((o) => (o.owornmask || 0) & W_SADDLE)
        : null;
    if (otmp) {
        if (passed_info) passed_info.value = 1;
        const c = await y_n(
            `Do you want to remove the saddle from ${(await uh_()).x_monnam(mtmp, 1 /* ARTICLE_THE */, null, 0x08 /* SUPPRESS_SADDLE */, false)}?`, 'ynq', 'n');
        if (c === 'y') {
            if (nolimbs_hero()) {
                await pline("You can't do that without limbs.");
                return 0;
            }
            if (otmp.cursed) {
                await pline('You can\'t.  The saddle seems to be stuck to '
                            + `${(await uh_()).x_monnam(mtmp, 1 /* ARTICLE_THE */, null, 0x08 /* SUPPRESS_SADDLE */, false)}.`);
                return 1;   /* the attempt costs you time */
            }
            /* C ref: pickup.c loot_mon() extract_from_minvent(mtmp, otmp, TRUE, FALSE) */
            await (await import('./worn.js')).extract_from_minvent(mtmp, otmp, true, false);
            if (game.flags?.verbose !== false)
                await pline(`You take ${thesimpleoname(otmp)} off of ${(await uh_()).mon_nam(mtmp)}.`);
            await hold_another_object(otmp, 'You drop %s!', doname(otmp), null);
            timepassed = rnd(3);
            if (prev_loot) prev_loot.value = true;
        } else if (c === 'q') {
            return 0;
        }
    }
    if (u.uswallow) {
        const count = passed_info ? passed_info.value : 0;
        timepassed = await pickup(count);
    }
    return timepassed;
}
/* uhitm.js's mon_nam()/Monnam()/x_monnam() (blind => "it", hallucination, names).
   Loaded lazily: uhitm.js sits above this module in the import graph. */
let uhitm_mod = null;
async function uh_() { return uhitm_mod || (uhitm_mod = await import('./uhitm.js')); }

/* pickup.c:2488 mbag_explodes() — odds 1/1, 2/2, 3/4, 4/8, 5/16, ... */
export function mbag_explodes(obj, depthin) {
    if ((obj.otyp === WAN_CANCELLATION || obj.otyp === BAG_OF_TRICKS)
        && (obj.spe | 0) <= 0)
        return false;

    if ((Is_mbag(obj) || obj.otyp === WAN_CANCELLATION)
        && (rn2(1 << (depthin > 7 ? 7 : depthin)) <= depthin))
        return true;
    if (Has_contents(obj)) {
        for (const otmp of objchain(obj.cobj))
            if (mbag_explodes(otmp, depthin + 1)) return true;
    }
    return false;
}

/* pickup.c:2510 is_boh_item_gone() */
export function is_boh_item_gone() { return !rn2(13); }

// C ref: pickup.c:2518 do_boh_explosion() — scatter surviving contents after
// a bag of holding explosion.  `scatter()` owns the per-object RNG sequence.
export async function do_boh_explosion(boh, on_floor) {
    boh.in_use = 1; /* scatter() can create bones */
    const { scatter } = await import('./explode.js');
    const { MAY_HIT, MAY_DESTROY } = await import('./const.js');
    for (const otmp of [...(boh.cobj || [])]) {
        if (is_boh_item_gone()) {
            obj_extract_self(otmp);
            await mbag_item_gone(!on_floor, otmp, true);
        } else {
            otmp.ox = game.u.ux;
            otmp.oy = game.u.uy;
            await scatter(game.u.ux, game.u.uy, 4, MAY_HIT | MAY_DESTROY, otmp);
        }
    }
}

/* pickup.c:2537 boh_loss() — a cursed magic bag tosses some of its contents. */
export async function boh_loss(container, held) {
    if (Is_mbag(container) && container.cursed && Has_contents(container)) {
        let loss = 0;
        for (const curr of [...container.cobj]) {
            if (is_boh_item_gone()) {
                obj_extract_self(curr);
                loss += await mbag_item_gone(held, curr, false);
            }
        }
        return loss;
    }
    return 0;
}

/* pickup.c:2803 mbag_item_gone() — an object inside a cursed bag of holding
   is destroyed, including its shop loss. */
export async function mbag_item_gone(held, item, silent) {
    let loss = 0;
    if (!silent) {
        if (item.dknown)
            await pline(`${upstart(doname(item))} ${otense(item, 'have')} vanished!`);
        else
            await pline(`You ${Blind() ? 'notice' : 'see'} ${doname(item)} disappear!`);
    }
    const ushop0 = (game.u?.ushops || [])[0];
    if (ushop0) {
        const { shop_keeper } = await import('./shkroom.js');
        const shkp = shop_keeper(ushop0);
        if (shkp
            && ((held && item.unpaid) || (!held && costly_spot(game.u.ux, game.u.uy)))) {
            const { stolen_value } = await import('./shk.js');
            loss = await stolen_value(item, game.u.ux, game.u.uy, !!shkp.mpeaceful, true);
        }
    }
    obfree(item, null);
    return loss;
}

/* pickup.c:2781 removed_from_icebox() — a corpse taken out of an ice box
   resumes rotting (or, for an ice troll, starts a revive timer). */
export function removed_from_icebox(obj) {
    if (!age_is_relative(obj)) {
        obj.age = (game.moves || 0) - (obj.age || 0);
        if (obj.otyp === CORPSE) {
            const m = get_mtraits(obj, false);
            const iceT = m ? (m.data?.name === 'ice troll')
                           : (monster_by_pmidx(obj.corpsenm)?.name === 'ice troll');
            obj.norevive = iceT ? 0 : 1;
            start_corpse_timeout(obj);
        } else if (obj.globby) {
            /* non-frozen globs gradually shrink away to nothing */
            start_glob_timeout(obj, 0);
        }
    }
}

/* pickup.c:2826 observe_quantum_cat() */
export async function observe_quantum_cat(box, makecat, givemsg) {
    const sc = "Schroedinger's Cat";
    const itsalive = !rn2(2);
    const loc = (await import('./light.js')).get_obj_location(box, 0);
    if (loc) { box.ox = loc.x; box.oy = loc.y; } /* in case it's being carried */

    const deadcat = (box.cobj || [])[0] || null;
    const mon_moving = !!game.context?.mon_moving;
    if (itsalive) {
        let livecat = null;
        if (makecat) {
            const mk = await import('./makemon.js');
            const PM_HOUSECAT = pmidx_by_name('housecat');
            const NO_MINVENT = 0x01, MM_ADJACENTOK = 0x10, MM_NOMSG = 0x20000;
            livecat = mk.makemon(monster_by_pmidx(PM_HOUSECAT), box.ox, box.oy,
                                 NO_MINVENT | MM_ADJACENTOK | MM_NOMSG);
        }
        if (livecat) {
            livecat.mpeaceful = 1;
            (await import('./makemon.js')).set_malign(livecat);
            if (givemsg) {
                if (!(await uh_()).canspotmon(livecat))
                    await pline(`You think something brushed your ${
                        (await import('./invent.js')).body_part(FOOT)}.`);
                else
                    await pline(`${(await uh_()).Monnam(livecat)} inside the box is still alive!`);
            }
            (await import('./do_name.js')).christen_monst(livecat, sc);
            if (deadcat) { obj_extract_self(deadcat); obfree(deadcat, null); }
            box.owt = weight(box);
            box.spe = 0;

            if (!mon_moving) {
                /* give experience points for releasing live cat; slightly
                   different amount from what is given for "killing" it */
                const { more_experienced, newexplevel } = await import('./exper.js');
                more_experienced(10, 20); /* 10:current exp; 20:score bonus */
                await newexplevel();
            }
        }
    } else {
        box.spe = 0;   /* now an ordinary box with a cat corpse inside */
        if (givemsg) await pline(`The ${Hallucination_u() ? rndmonnam().name : 'housecat'} inside the box is dead!`);
        if (deadcat) {
            /* set_corpsenm() will start the rot timer that was removed
               when makemon() created SchroedingersBox; start it from
               now rather than from when this special corpse got created */
            deadcat.age = game.moves || 0;
            (await import('./mkobj.js')).set_corpsenm(deadcat, pmidx_by_name('housecat'));
            await (await import('./invent.js')).oname(deadcat, sc, 0);

            if (!mon_moving) {
                /* give experience points for the death of the cat since
                   that has been finalized by the hero opening the box */
                const { more_experienced, newexplevel } = await import('./exper.js');
                more_experienced(20, 10); /* 20:current exp; 10:score bonus */
                await newexplevel();
            }
        }
    }
}
function pmidx_by_name(nm) {
    for (let i = 0; i < 400; i++)
        if (monster_by_pmidx(i)?.name === nm) return i;
    return -1;
}

/* pickup.c:2903 container_gone() — TRUE once a magic-bag explosion has
   destroyed the container use_container() is working on. */
export function container_gone(fn) {
    return (fn === in_container || fn === out_container)
        && !P().current_container;
}

/* pickup.c:2911 explain_container_prompt() */
export const CONTAINER_HELP_TEXT = [
    'Container actions:', '',
    ' : -- Look: examine contents',
    ' o -- Out: take things out',
    ' i -- In: put things in',
    ' b -- Both: first take things out, then put things in',
    ' r -- Reversed: put things in, then take things out',
    ' s -- Stash: put one item in', '',
    ' n -- Next: loot next selected container',
    ' q -- Quit: finished',
    ' ? -- Help: display this text.', '',
];
export async function explain_container_prompt(more_containers) {
    renderWindowScreen(CONTAINER_HELP_TEXT.filter(
        (t) => more_containers || t.slice(0, 3) !== ' n '),
        { footer: '--More--', footerRow: 23, footerCol: 0, modal: 'textwin' });
    const { flush_screen: flush, docrt } = await import('./display.js');
    const { nhgetch } = await import('./input.js');
    await flush(1);
    game._modal_screen = 'topl';
    /* C ref: display_nhwindow(win, FALSE) -> xwaitforspace() */
    for (;;) {
        const c = await nhgetch();
        if (c === 27) game._dismissMore = 1;
        if (c === 32 || c === 13 || c === 10 || c === 27
            || (game._dismissMore && c === game._dismissMore)) break;
    }
    delete game._modal_screen;
    game._pending_message = '';
    await docrt();
}

/* pickup.c:2943 u_handsy() */
export async function u_handsy() {
    if (nohands_hero()) { await pline('You have no hands!'); return false; }
    if (!freehand()) {
        const { body_part } = await import('./invent.js');
        await pline(`You have no free ${body_part(HAND)}.`);
        return false;
    }
    return true;
}

/* pickup.c:2720 ck_bag() — askchain()/getobj() filter. */
export function ck_bag(obj) {
    return !!P().current_container && obj !== P().current_container;
}

/* pickup.c:2957 stash_ok() — getobj callback. */
export function stash_ok(obj) {
    if (!obj) return GETOBJ_EXCLUDE;
    if (!ck_bag(obj)) return GETOBJ_EXCLUDE_SELECTABLE;
    return GETOBJ_SUGGEST;
}

/* pickup.c:2558 in_container() — -1 stop, 1 inserted, 0 not inserted. */
export async function in_container(obj) {
    const p = P();
    const cc = p.current_container;
    const u = ustate();
    if (!cc) return 0;
    const floor_container = !carried(cc);
    const Icebox = cc.otyp === ICE_BOX;

    if (obj === u.uball || obj === u.uchain) {
        await pline('You must be kidding.');
        return 0;
    } else if (obj === cc) {
        await pline('That would be an interesting topological exercise.');
        return 0;
    } else if ((obj.owornmask || 0) & (W_ARMOR_WORN | W_ACCESSORY_WORN)) {
        // C ref: pickup.c:2574 Norep() — suppressed when it repeats the last message.
        const msg = `You cannot ${Icebox ? 'refrigerate' : 'stash'} something you are wearing.`;
        if (game._prevmsg !== msg) await pline(msg);
        return 0;
    } else if (obj.otyp === LOADSTONE && obj.cursed) {
        obj.bknown = 1;
        await pline(`The stone${plur(obj.quan)} won't leave your person.`);
        return 0;
    } else if (obj.otyp === AMULET_OF_YENDOR
               || obj.otyp === CANDELABRUM_OF_INVOCATION
               || obj.otyp === BELL_OF_OPENING
               || obj.otyp === SPE_BOOK_OF_THE_DEAD) {
        await pline(`${The(xname(obj))} cannot be confined in such trappings.`);
        return 0;
    } else if (obj.otyp === LEASH && obj.leashmon) {
        await pline(`${The(xname(obj))} ${otense(obj, 'are')} attached`
                    + ' to your pet.');
        return 0;
    } else if (obj === game.uwep) {
        if (welded(obj)) {
            await weldmsg(obj);
            return 0;
        }
        await setuwep_c(null);
        /* pickup.c:2604 obsolete "unwielded, died, rewielded" check */
        if (game.uwep) return 0;
    } else if (obj === game.uswapwep) {
        setuswapwep(null);
    } else if (obj === game.uquiver) {
        setuqwep(null);
    }

    if (await fatal_corpse_mistake(obj, false)) return -1;

    /* boxes, boulders and big statues fit into nothing */
    if (objects[cc.otyp]?.holds === false || obj.otyp === ICE_BOX
        || (Is_box(obj) && objects[obj.otyp]?.holds !== false) || obj.otyp === BOULDER
        || (obj.otyp === STATUE && bigmonst_pm(obj.corpsenm))) {
        await pline(`You cannot fit ${the(xname(obj))} into ${the(xname(cc))}.`);
        return 0;
    }

    freeinv(obj);

    if ((await import('./light.js')).obj_is_burning(obj)) /* this used to be part of freeinv() */
        await (await import('./apply.js')).snuff_lit(obj);

    let was_unpaid = false;
    if (floor_container && costly_spot(u.ux, u.uy)) {
        /* defer gold until after put-in message */
        if (obj.oclass !== COIN_CLASS) {
            /* sellobj() will take an unpaid item off the shop bill */
            was_unpaid = !!obj.unpaid;
            const { sellobj, sellobj_state } = await import('./shk.js');
            if (p.sellobj_first) {
                /* don't sell when putting the item into your own container,
                   but handle billing correctly */
                sellobj_state(cc.no_charge ? 2 /* SELL_DONTSELL */ : 1 /* SELL_DELIBERATE */);
                p.sellobj_first = false;
            }
            await sellobj(obj, u.ux, u.uy);
        }
    }
    if (Icebox && !age_is_relative(obj)) {
        obj.age = (game.moves || 0) - (obj.age || 0);
        /* stop any corpse timeouts when frozen (pickup.c:2646) */
        if (obj.otyp === CORPSE) {
            if (obj.timed) {
                stop_object_timer(obj, ROT_CORPSE);
                stop_object_timer(obj, REVIVE_MON);
            }
            /* if this is the corpse of a cancelled ice troll, uncancel it */
            if (monster_by_pmidx(obj.corpsenm)?.name === 'ice troll'
                && has_omonst(obj))
                OMONST(obj).mcan = 0;
        } else if (obj.globby && obj.timed) {
            stop_object_timer(obj, SHRINK_GLOB);
        }
    } else if (Is_mbag(cc) && mbag_explodes(obj, 0)) {
        const { livelog_printf, LL_ACHIEVE } = await import('./livelog.js');
        livelog_printf(LL_ACHIEVE, `just blew up ${
            game.flags?.female ? 'her' : 'his'} bag of holding`);
        /* explicitly mention what item is triggering the explosion */
        await urgent_topl(`As you put ${doname(obj)} inside, you are blasted by`
                          + ' a magical explosion!');
        /* did not actually insert obj yet */
        if (was_unpaid) {
            const { addtobill } = await import('./shk.js');
            await addtobill(obj, false, false, true);
        }
        /* keep the bag where it is until it's used up below; things
           landing at the hero's feet can knock it down a hole, and a
           change of form can drop it if it's wielded */
        cc.in_use = 1;
        if (obj.otyp === BAG_OF_HOLDING) /* one bag of holding into another */
            await do_boh_explosion(obj, obj.where === OBJ_FLOOR);
        obfree(obj, null); /* triggering item is always destroyed */
        /* if carried, shop goods will be flagged 'unpaid' and obfree() will
           handle bill issues, but if on floor, we need to put them on bill
           before deleting them (non-shop items will be flagged 'no_charge') */
        if (floor_container && costly_spot(cc.ox, cc.oy)) {
            const { addtobill } = await import('./shk.js');
            const save_no_charge = cc.no_charge;
            await addtobill(cc, false, false, false);
            /* addtobill() clears no charge; set it back so that useupf()
               doesn't double bill */
            cc.no_charge = save_no_charge;
        }
        await do_boh_explosion(cc, floor_container);
        /* the blast may have moved the hero off the bag's spot */
        if (!floor_container) useup(cc);
        else if (cc.where === OBJ_FLOOR) await useupf(cc, cc.quan);
        await losehp(d(6, 6), 'magical explosion');
        p.current_container = null;
    }

    if (p.current_container) {
        await pline(`You put ${doname(obj)} into `
                    + `${the(xname(p.current_container))}.`);
        /* gold in container always needs to be added to credit */
        if (floor_container && obj.oclass === COIN_CLASS) {
            const { sellobj } = await import('./shk.js');
            await sellobj(obj, p.current_container.ox, p.current_container.oy);
        }
        add_to_container(p.current_container, obj);
        p.current_container.owt = weight(p.current_container);
    }
    /* C bot() recomputes status unconditionally (a pline's flush_screen above
       may already have consumed disp.botl, before the container weight moved) */
    game.botl = true;
    await bot();
    return p.current_container ? 1 : -1;
}

/* pickup.c:2727 out_container() — -1 stop, 1 removed, 0 not removed. */
export async function out_container(obj) {
    const p = P();
    const cc = p.current_container;
    if (!cc) return -1;
    const is_gold = obj.oclass === COIN_CLASS;
    if (is_gold) obj.owt = weight(obj);

    if (obj.oartifact && !(await touch_artifact(obj, game.u))) return 0;
    if (await fatal_corpse_mistake(obj, false)) return -1;

    const cnt_p = { value: obj.quan };
    const res = await lift_object(obj, cc, cnt_p, false);
    if (res <= 0) return res;
    const count = cnt_p.value;

    if (obj.quan !== count && obj.otyp !== LOADSTONE) obj = splitobj(obj, count);

    obj_extract_self(obj);
    cc.owt = weight(cc);

    if (cc.otyp === ICE_BOX) removed_from_icebox(obj);

    if (!obj.unpaid && !carried(cc) && costly_spot(cc.ox, cc.oy)) {
        obj.ox = cc.ox; obj.oy = cc.oy;
        const { addtobill } = await import('./shk.js');
        await addtobill(obj, false, false, false);
    }
    /* pickup.c:2767 — shopkeeper feedback for a pick-axe/mattock taken out */
    if (is_pick(obj)) {
        const { pick_pick } = await import('./shk.js');
        await pick_pick(obj);
    }

    const otmp = addinv(obj);
    await flush_artitouch();
    /* C: merged() plines "You learn more about your items by comparing
       them." during addinv(), before the prinv() announcement. */
    await report_merge_discovery();
    await pickup_prinv(otmp, count, 'removing');

    if (is_gold) await bot();
    return 1;
}

/* pickup.c:3481 tip_ok() — getobj callback. */
export function tip_ok(obj) {
    if (!obj || obj.oclass === COIN_CLASS) return GETOBJ_EXCLUDE;
    if (Is_container(obj)) return GETOBJ_SUGGEST;
    if (obj.otyp === HORN_OF_PLENTY && obj.dknown
        && objects[obj.otyp]?.oc_name_known)
        return GETOBJ_SUGGEST;
    return GETOBJ_DOWNPLAY;
}

/* pickup.c:3849 count_target_containers() — #if 0 in C; the same skip rules
   tipcontainer_gettarget() applies. */
export function count_target_containers(olist, excludo) {
    let ret = 0;
    for (const o of objchain(olist)) {
        if (o !== excludo && Is_container(o) && objects[o.otyp]?.holds !== false
            && (o.otyp !== BAG_OF_TRICKS || !o.dknown
                || !objects[o.otyp]?.oc_name_known))
            ret++;
    }
    return ret;
}

/* pickup.c:3954 tipcontainer_checks() */
export async function tipcontainer_checks(box, targetbox, allowempty) {
    if (targetbox && targetbox.otyp === BAG_OF_TRICKS) {
        const { bagotricks } = await import('./makemon.js');
        await bagotricks(targetbox, false, { count: 0 });
        return TIPCHECK_CANNOT;
    }
    if (!box.lknown) box.lknown = 1;

    if (box.olocked) {
        await pline(`${upstart(thesimpleoname(box))} is locked.`);
        return TIPCHECK_LOCKED;
    } else if (box.otrapped) {
        /* We're not reaching inside but are still handling the trap. */
        const { chest_trap } = await import('./trap.js');
        const { HAND } = await import('./const.js');
        await chest_trap(box, HAND, false);
        if ((game.multi || 0) >= 0) {
            const { nomul } = await import('./hack.js');
            nomul(-1);
            game.multi_reason = 'tipping a container';
            game.nomovemsg = '';
        }
        return TIPCHECK_TRAPPED;
    } else if (box.otyp === BAG_OF_TRICKS || box.otyp === HORN_OF_PLENTY) {
        const bag = box.otyp === BAG_OF_TRICKS;
        const old_spe = box.spe | 0;
        let totseen = 0;
        const { costly_spot, subfrombill, check_unpaid_usage } = await import('./shk.js');
        const { in_rooms, shop_keeper } = await import('./shkroom.js');
        const { get_obj_location } = await import('./light.js');
        const maybeshopgoods = !carried(box) && costly_spot(box.ox, box.oy);
        let ox = game.u.ux, oy = game.u.uy;
        let res;

        if (targetbox
            && (res = await tipcontainer_checks(targetbox, null, true)) !== TIPCHECK_OK)
            return res;

        const loc = get_obj_location(box, 0);
        if (loc) {
            ox = loc.x; oy = loc.y;
            box.ox = ox; box.oy = oy;
        }

        if (maybeshopgoods && !box.no_charge) {
            const { addtobill } = await import('./shk.js');
            await addtobill(box, false, false, true);
        }
        /* apply this bag/horn until empty or monster/object creation fails
           (if the latter occurs, force the former...) */
        const seen = { count: 0 };
        do {
            let made;
            if (bag) {
                const { bagotricks } = await import('./makemon.js');
                seen.count = 0;
                made = await bagotricks(box, true, seen);
            } else {
                const { hornoplenty } = await import('./mkobj.js');
                made = await hornoplenty(box, true, targetbox);
            }
            if (!made) break;
            totseen += seen.count | 0;
        } while ((box.spe | 0) > 0);

        if ((box.spe | 0) < old_spe) {
            if (bag && !totseen) await pline('Nothing seems to happen.');
            /* check_unpaid wants to see a non-zero charge count */
            box.spe = old_spe;
            await check_unpaid_usage(box, true);
            box.spe = 0; /* empty */
            box.cknown = 1;
        }
        if (maybeshopgoods && !box.no_charge)
            subfrombill(box, shop_keeper(in_rooms(ox, oy, (await import("./const.js")).SHOPBASE)[0]));
        return TIPCHECK_CANNOT;
    } else if (SchroedingersBox(box)) {
        await observe_quantum_cat(box, true, true);
        let empty_it = false;
        if (!Has_contents(box)) {
            const { shk_your } = await import('./invent.js');
            await pline(`${upstart(shk_your(box))} box is now empty.`);
        } else empty_it = true;
        box.cknown = 1;
        return (empty_it || allowempty) ? TIPCHECK_OK : TIPCHECK_EMPTY;
    } else if (!allowempty && !Has_contents(box)) {
        box.cknown = 1;
        await pline(`${upstart(thesimpleoname(box))} is empty.`);
        if (objects[box.otyp]?.mod_box)
            await extensionObjectEvent(box, 'loot');
        return TIPCHECK_EMPTY;
    }
    return TIPCHECK_OK;
}

/* pickup.c:3688 tipcontainer() — empty a container onto the floor or into
   another container. */
export async function tipcontainer(box, targetbox = null) {
    const u = ustate();
    let ox = u.ux, oy = u.uy;
    if (box.where === OBJ_FLOOR) { ox = box.ox; oy = box.oy; }
    box.ox = ox; box.oy = oy;

    if ((await tipcontainer_checks(box, targetbox, false)) !== TIPCHECK_OK)
        return;
    if (targetbox
        && (await tipcontainer_checks(targetbox, null, true)) !== TIPCHECK_OK)
        return;

    const srcheld = carried(box);
    const dstheld = !!(targetbox && carried(targetbox));
    let highdrop = !can_reach_floor(true);
    let altarizing = IS_ALTAR(game.level?.at?.(ox, oy)?.typ);
    const cursed_mbag = Is_mbag(box) && box.cursed;
    const maybeshopgoods = !carried(box) && costly_spot(box.ox, box.oy);
    if (u.uswallow) highdrop = altarizing = false;
    let terse = !(highdrop || altarizing || costly_spot(box.ox, box.oy));
    let loss = 0;
    box.cknown = 1;

    const contents = [...(box.cobj || [])];
    let tipping_done = false;
    if (targetbox)
        await pline(`${contents.length > 1 ? 'Objects tumble' : 'An object tumbles'}`
                    + ` into ${the(xname(targetbox))}.`);
    else
        await pline(`${contents.length > 1 ? 'Objects spill' : 'An object spills'}`
                    + ` out${terse ? ':' : '.'}`);

    for (let i = 0; i < contents.length; i++) {
        const otmp = contents[i];
        const nobj = contents[i + 1] || null;
        obj_extract_self(otmp);
        otmp.ox = box.ox; otmp.oy = box.oy;

        if (box.otyp === ICE_BOX) {
            removed_from_icebox(otmp);
        } else if (cursed_mbag && is_boh_item_gone()) {
            loss += await mbag_item_gone(srcheld, otmp, false);
            terse = false;   /* abbreviated drop format no longer applies */
            continue;
        }
        if (maybeshopgoods) {
            const { addtobill } = await import('./shk.js');
            await addtobill(otmp, false, false, true);
            game.iflags.suppress_price = (game.iflags.suppress_price || 0) + 1; /* doname formatting */
        }
        if (targetbox) {
            if (Is_mbag(targetbox) && mbag_explodes(otmp, 0)) {
                const { livelog_printf, LL_ACHIEVE } = await import('./livelog.js');
                livelog_printf(LL_ACHIEVE, `just blew up ${
                    game.flags?.female ? 'her' : 'his'} bag of holding via tipping`);
                /* explicitly mention what item is triggering explosion */
                await urgent_topl(`As ${doname(otmp)} ${otense(otmp, 'tumble')}`
                                  + ' inside, you are blasted by a magical explosion!');
                /* if putting one bag of holding into another, first
                   blow up the one going in, then (below) blow up the
                   one it's going into */
                targetbox.in_use = 1; /* keep the bag until it's used up below */
                if (otmp.otyp === BAG_OF_HOLDING) /* BoH into another */
                    await do_boh_explosion(otmp, !srcheld);
                /* always delete the item which triggered the explosion */
                obfree(otmp, null); /* where==OBJ_FREE */
                /* [assumes targetbox is carried, otherwise shop bill
                   handling becomes necessary here] */
                await do_boh_explosion(targetbox, !dstheld);
                if (dstheld) useup(targetbox);
                else await useupf(targetbox, targetbox.quan);
                targetbox = null; /* it's gone */
                tipping_done = true; /* stop tipping; want loop to exit 'normally' */
                await losehp(d(6, 6), 'magical explosion');
            } else {
                add_to_container(targetbox, otmp);
            }
        } else if (highdrop) {
            otmp.how_lost = LOST_DROPPED;
            /* might break or fall down stairs; handles altars itself */
            await (await import('./invent.js')).hitfloor(otmp, true);
        } else {
            // C ref: pickup.c tipcontainer():3811 — the altar branch calls
            // doaltarobj() itself (revealing BUC) and skips the generic drop
            // message; either way it then falls through to dropy() for the
            // real floor placement, so this must NOT also go through
            // js/invent.js's dropx() (which would run the altar check again).
            const { PLNMSG_OBJNAM_ONLY } = await import('./const.js');
            if (altarizing) {
                const DOm = await import('./do.js');
                await DOm.doaltarobj(otmp);
            } else if (!terse) {
                await pline(`${upstart(doname(otmp))} ${otense(otmp, 'drop')}`
                            + ` to the ${surface(ox, oy)}.`);
            } else {
                await pline(`${doname(otmp)}${nobj ? ',' : '.'}`);
                game.last_msg = PLNMSG_OBJNAM_ONLY;
            }
            otmp.how_lost = LOST_DROPPED;
            await dropy(otmp);
            if (game.last_msg !== PLNMSG_OBJNAM_ONLY)
                terse = false; /* terse formatting has been interrupted */
        }
        if (maybeshopgoods)
            game.iflags.suppress_price--; /* reset */
        if (tipping_done) break;
    }
    if (loss)
        await pline(`You owe ${loss} ${currency(loss)} for lost merchandise.`);
    box.owt = weight(box);
    if (targetbox) targetbox.owt = weight(targetbox);
    if (srcheld || dstheld) await encumber_msg();
    if (objects[box.otyp]?.mod_box && box.where !== OBJ_FREE && box.where !== OBJ_DELETED)
        await extensionObjectEvent(box, 'loot');
}

/* pickup.c:3505 choose_tip_container_menu(), 3562 dotip() and 3871
   tipcontainer_gettarget() are the #tip command's menu halves; they are
   rendered by js/extcmd-handlers.js and drive tipcontainer() above. */

/* sys/share/posixregex.c: regex_compile(REG_EXTENDED | REG_NOSUB).
   Darwin's C-locale ERE grammar differs from ECMAScript's, including its
   diagnostics. Compile it explicitly rather than passing ERE syntax to V8.

   Both patterns and subjects are C byte strings: one JS code unit per byte
   (0x00..0xff), terminated by NUL. UTF-8 text must be encoded once at its input
   boundary, not here: in-game keyboard input can also contain raw high bytes.
   The returned source is used with new RegExp(jsSource), without flags. */
const REG_BADRPT_MSG = 'repetition-operator operand invalid';
const REG_EBRACK_MSG = 'brackets ([ ]) not balanced';
const REG_EPAREN_MSG = 'parentheses not balanced';
const REG_EBRACE_MSG = 'braces not balanced';
const REG_EESCAPE_MSG = 'trailing backslash (\\)';
const REG_BADBR_MSG = 'invalid repetition count(s)';
const REG_ERANGE_MSG = 'invalid character range';
const REG_ECTYPE_MSG = 'invalid character class';
const REG_EMPTY_MSG = 'empty (sub)expression';
const REG_ECOLLATE_MSG = 'invalid collating element';
const REG_REPTOOBIG_MSG = 'maximum repetition exceeds 255';
/* Darwin wctype(3), in the C locale. The BSD extensions are valid names even
   when their classes contain no bytes in this locale. NUL is never consumed. */
const CCLASS_JS = {
    alnum: 'A-Za-z0-9', alpha: 'A-Za-z', blank: '\\x09\\x20',
    cntrl: '\\x01-\\x1f\\x7f', digit: '0-9', graph: '\\x21-\\x7e',
    ideogram: '', lower: 'a-z', phonogram: '', print: '\\x20-\\x7e',
    punct: '\\x21-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7e',
    rune: '\\x01-\\x7f', space: '\\x09-\\x0d\\x20', special: '',
    upper: 'A-Z', xdigit: '0-9A-Fa-f',
};

/* re_format(7)'s named collating elements, also accepted in [=name=]. */
const COLLATING_NAMES = {
    NUL: 0, SOH: 1, STX: 2, ETX: 3, EOT: 4, ENQ: 5, ACK: 6, BEL: 7,
    BS: 8, HT: 9, LF: 10, VT: 11, FF: 12, CR: 13, SO: 14, SI: 15,
    DLE: 16, DC1: 17, DC2: 18, DC3: 19, DC4: 20, NAK: 21, SYN: 22,
    ETB: 23, CAN: 24, EM: 25, SUB: 26, ESC: 27, FS: 28, GS: 29,
    RS: 30, US: 31, DEL: 127, IS1: 31, IS2: 30, IS3: 29, IS4: 28,
    alert: 7, backspace: 8, tab: 9, newline: 10, 'vertical-tab': 11,
    'form-feed': 12, 'carriage-return': 13, space: 32,
    'exclamation-mark': 33, 'quotation-mark': 34, 'number-sign': 35,
    'dollar-sign': 36, 'percent-sign': 37, ampersand: 38, apostrophe: 39,
    'left-parenthesis': 40, 'right-parenthesis': 41, asterisk: 42,
    'plus-sign': 43, comma: 44, hyphen: 45, 'hyphen-minus': 45,
    period: 46, 'full-stop': 46, slash: 47, solidus: 47,
    zero: 48, one: 49, two: 50, three: 51, four: 52, five: 53,
    six: 54, seven: 55, eight: 56, nine: 57, colon: 58, semicolon: 59,
    'less-than-sign': 60, 'equals-sign': 61, 'greater-than-sign': 62,
    'question-mark': 63, 'commercial-at': 64, 'left-square-bracket': 91,
    backslash: 92, 'reverse-solidus': 92, 'right-square-bracket': 93,
    circumflex: 94, 'circumflex-accent': 94, 'low-line': 95, underscore: 95,
    'grave-accent': 96, 'left-brace': 123, 'left-curly-bracket': 123,
    'vertical-line': 124, 'right-brace': 125, 'right-curly-bracket': 125,
    tilde: 126,
};

function ere_byte(code) {
    return '\\x' + code.toString(16).padStart(2, '0');
}

function ere_bracket(pat, start) {
    let i = start + 1;
    const inverted = pat[i] === '^';
    if (inverted) i++;
    const first = i;
    let body = '', pending = -1, range = false;
    const addByte = (c) => { if (c > 0) body += ere_byte(c); };
    for (; i < pat.length; i++) {
        const ch = pat[i];
        if (ch === ']' && i !== first) {
            addByte(pending);
            return { end: i + 1, source: '[' + (inverted ? '^\\x00' : '') + body + ']' };
        }
        if (ch === '-' && i !== first && !range) {
            if (i + 1 === pat.length) return { error: REG_EBRACK_MSG };
            if (pat[i + 1] !== ']') {
                if (pending < 0) return { error: REG_ERANGE_MSG };
                range = true;
                continue;
            }
        }
        let c = ch.charCodeAt(0);
        if (ch === '[') {
            if (i + 1 === pat.length) return { error: REG_EBRACK_MSG };
            const kind = pat[i + 1];
            if (kind === ':' || kind === '=' || kind === '.') {
                const isClass = kind === ':';
                /* A class or equivalence class cannot end a range, even if
                   its name is malformed. Collating symbols can. */
                if (range && kind !== '.') return { error: REG_ERANGE_MSG };
                const close = pat.indexOf(kind + ']', i + 2);
                const error = isClass ? REG_ECTYPE_MSG : REG_ECOLLATE_MSG;
                if (close < 0) return { error };
                const name = pat.slice(i + 2, close);
                i = close + 1;
                if (isClass) {
                    if (!Object.hasOwn(CCLASS_JS, name)) return { error };
                    addByte(pending);
                    pending = -1;
                    body += CCLASS_JS[name];
                    continue;
                }
                if (Object.hasOwn(COLLATING_NAMES, name)) {
                    c = COLLATING_NAMES[name];
                } else {
                    if (name.length !== 1) return { error };
                    c = name.charCodeAt(0);
                    if (kind === '=') {
                        addByte(pending);
                        addByte(c);
                        pending = -1;
                        continue;
                    }
                }
            }
        }
        if (range) {
            if (c < pending) return { error: REG_ERANGE_MSG };
            if (c > 0) body += ere_byte(Math.max(1, pending)) + '-' + ere_byte(c);
            pending = -1;
            range = false;
        } else {
            addByte(pending);
            pending = c;
        }
    }
    return { error: REG_EBRACK_MSG };
}

/* A nonnumeric '{' is literal. Otherwise parse counts before checking the
   operand or closing brace, preserving Darwin's first-error precedence. */
function ere_bound(src, start) {
    let i = start + 1;
    if (!(src[i] >= '0' && src[i] <= '9')) return null;
    const number = () => {
        let n = 0;
        while (src[i] >= '0' && src[i] <= '9') n = Math.min(0x7fffffff, n * 10 + Number(src[i++]));
        return n;
    };
    const min = number();
    let max = min;
    if (src[i] === ',') {
        i++;
        max = src[i] >= '0' && src[i] <= '9' ? number() : -1;
    }
    if (max >= 0 && min > max) return { error: REG_BADBR_MSG };
    if (min > 255 || max > 255) return { error: REG_REPTOOBIG_MSG };
    if (i === src.length) return { error: REG_EBRACE_MSG };
    if (src[i] !== '}') return { error: REG_BADBR_MSG };
    if ('*+?'.includes(src[i + 1]) && i + 1 < src.length) return { error: REG_BADRPT_MSG };
    return { end: i + 1, min, max };
}

export function ere_compile(pat) {
    const src = String(pat).split('\x00', 1)[0];
    let i = 0, error = null, capture = 0;
    const empty = () => ({ source: '', nullable: true, assertions: 0 });
    const fail = (message) => { error = message; return empty(); };
    const repeat = (atom, min, max) => {
        if (max === 0) return empty();
        /* Darwin's nullable-NFA path visits an empty operand even when an
           iteration is optional. Expanded {0,n} bounds (n > 1) instead have
           an explicit empty alternative. See tre_match_empty/tre_expand_ast. */
        if (min === 0 && atom.nullable && max <= 1) min = 1;
        else if (min > 1 && max === -1 && atom.nullable) min++;
        const quantifier = min === 1 && max === 1 ? ''
            : min === 0 && max === -1 ? '*'
            : min === 1 && max === -1 ? '+'
            : min === 0 && max === 1 ? '?'
            : `{${min}${max === min ? '' : ',' + (max < 0 ? '' : max)}}`;
        return {
            source: atom.source + quantifier,
            nullable: min === 0 || atom.nullable,
            assertions: min === 0 ? 0 : atom.assertions,
        };
    };
    const expression = (inGroup) => {
        let branch = empty(), union = null, content = false;
        const addBranch = () => {
            if (!union) {
                union = branch;
                return;
            }
            let right = branch.source;
            if (union.nullable && branch.nullable && union.assertions !== branch.assertions) {
                /* A nullable union uses its first nullable branch's assertions,
                   rather than trying other empty branches after an assertion
                   fails. Retain the later branch only when it consumes bytes.
                   Capturing the remaining suffix makes that test independent
                   of the subject's length, NULs, and the surrounding regex. */
                const name = `ere${++capture}`;
                right = `(?=(?<${name}>[\\s\\S]*))(?:${right})(?!\\k<${name}>(?![\\s\\S]))`;
            }
            union = {
                source: union.source + '|' + right,
                nullable: union.nullable || branch.nullable,
                assertions: union.nullable ? union.assertions : branch.assertions,
            };
        };
        while (i < src.length) {
            const ch = src[i];
            if (ch === ')' && inGroup) {
                if (union && !content) return fail(REG_EMPTY_MSG);
                i++;
                addBranch();
                return { ...union, source: '(?:' + union.source + ')' };
            }
            if (ch === '|') {
                if (!content) return fail(REG_EMPTY_MSG);
                addBranch();
                branch = empty();
                content = false;
                i++;
                continue;
            }
            let atom = { source: '', nullable: false, assertions: 0 }, assertion = false;
            if (ch === '*' || ch === '+' || ch === '?') return fail(REG_BADRPT_MSG);
            if (ch === '{') {
                const bound = ere_bound(src, i);
                if (bound) return fail(bound.error || REG_BADRPT_MSG);
            }
            i++;
            if (ch === '(') {
                atom = expression(true);
                if (error) return empty();
            } else if (ch === '[') {
                const bracket = ere_bracket(src, i - 1);
                if (bracket.error) return fail(bracket.error);
                atom.source = bracket.source;
                i = bracket.end;
            } else if (ch === '\\') {
                if (i === src.length) return fail(REG_EESCAPE_MSG);
                atom.source = ere_byte(src.charCodeAt(i++));
            } else if (ch === '^' || ch === '$') {
                assertion = true;
                atom.nullable = true;
                atom.assertions = ch === '^' ? 1 : 2;
                /* ECMAScript '$' also matches before a final newline. C's
                   REG_NEWLINE is off, so only the C-string end qualifies. */
                atom.source = ch === '^' ? '^' : '(?=\\x00|(?![\\s\\S]))';
            } else {
                atom.source = ch === '.' ? '[^\\x00]' : ere_byte(ch.charCodeAt(0));
            }
            if (i < src.length && '*+?'.includes(src[i])) {
                if (assertion) return fail(REG_BADRPT_MSG);
                const op = src[i++];
                if (i < src.length && '*+?'.includes(src[i])) return fail(REG_BADRPT_MSG);
                atom = repeat(atom, op === '+' ? 1 : 0, op === '?' ? 1 : -1);
            } else if (src[i] === '{') {
                const bound = ere_bound(src, i);
                if (bound) {
                    if (bound.error) return fail(bound.error);
                    if (assertion) return fail(REG_BADRPT_MSG);
                    atom = repeat(atom, bound.min, bound.max);
                    i = bound.end;
                }
            }
            branch.source += atom.source;
            branch.nullable = branch.nullable && atom.nullable;
            branch.assertions |= atom.assertions;
            content = true;
        }
        if (inGroup) return fail(REG_EPAREN_MSG);
        if (!content) return fail(REG_EMPTY_MSG);
        addBranch();
        return union;
    };
    const out = expression(false);
    /* Anchor the search prefix so no match can start beyond the first NUL.
       All consuming atoms exclude NUL, just as regexec's C-string input does. */
    return { error, jsSource: error ? src : '^[^\\x00]*?(?:' + out.source + ')' };
}
