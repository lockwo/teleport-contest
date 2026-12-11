import { mon_offmap } from './const.js';
// fountain.js - fountain interactions (dip / dry up).
// C ref: fountain.c dipfountain()/dryup().  Faithful port of the branches a
// non-polymorphed contest hero reaches (potion/food/other dip, curse/uncurse,
// "strange feeling", and "nothing seems to happen"); the monster-summon and
// treasure branches call subsystems (makemon/mkgold specifics) the port does
// not yet fully model, so they emit their observable framing only.

import { game, hooks } from './gstate.js';
import { setONAME } from './const.js';
import { clear_flags } from './const.js';
import { rn2, rnd, rn1 } from './rng.js';
import { pline, update_topl, newsym, m_at, y_n, display_nhwindow_message, hold_botl_gold, You_hear, You_feel, You_see } from './display.js';
import { Hallucination_u } from './display.js';
import { hliquid, builds_up, dunlevs_in_dungeon, level_difficulty } from './dungeon.js';
import { water_damage, water_damage_chain, t_at, delfloortrap } from './trap.js';
import { curse, uncurse, bless, objects, COIN_CLASS, POTION_CLASS, POT_WATER, RING_CLASS, mkobj, mkobj_at, mksobj_at,
    mkgold, rnd_class, DILITHIUM_CRYSTAL, LUCKSTONE, BOULDER } from './mkobj.js';
import { exercise, acurr_eff, poison_strdmg, adjattrib } from './attrib.js';
import { fruitname } from './objnam.js';
import { fmonOrder } from './mon.js';
import { nolimbs } from './monflags_data.js';
import { mbodypart, body_part } from './polyself.js';
import { Deaf_hero } from './display.js';
import { ARM, HEAD, HAND, M_SEEN_FIRE, GP_AVOID_MONPOS } from './const.js';
import { monstseesu, monstunseesu } from './mondata.js';
import { fingers_or_gloves } from './do_wear.js';
import { makeplural } from './plural.js';
import { hcolor, rndmonnam, mhe, mhis } from './do_name.js';
import { more_experienced, newexplevel, has_innate } from './exper.js';
import { Poison_resistance, Levitation_hero, Invis_hero, See_invisible_hero } from './youprop.js';
import { newuhs, morehungry, vomit } from './eat.js';
import { Blind, cansee, couldsee } from './vision.js';
import { depth, distmin } from './hacklib.js';
import { clear_area_cells } from './vision.js';
import { nexttodoor, in_town } from './mkroom.js';
import { makemon, name_to_pmidx, monster_by_pmidx } from './makemon.js';
import { enexto_gpflags } from './teleport.js';
import { x_monnam, canspotmon } from './uhitm.js';
import { somegold } from './steal.js';
import { create_gas_cloud } from './region.js';
import { monster_detect, nomul } from './hack.js';
import { observe_object } from './o_init.js';
import { DESCR_BY_OTYP } from './o_descr_data.js';
import { del_engr_at } from './engrave.js';
import {
    ER_NOTHING, ER_GREASED, ER_DESTROYED, F_LOOTED, F_WARNED, FROMOUTSIDE,
    FOUNTAIN, ROOM, POOL, A_WIS, A_CON, A_DEX, FACE, IS_FOUNTAIN, S_LRING, G_GONE, MM_NOMSG, MM_APPARXY_BYYOU,
    POLY_NOFLAGS, OBJ_FLOOR } from './const.js';

// C ref: include/onames.h — long sword otyp (mkobj.js OBJECT_DATA order).
const LONG_SWORD = 54;

const nothing_seems_to_happen = 'Nothing seems to happen.';

// C ref: rm.h FOUNTAIN_IS_LOOTED / _WARNED — bits in levl[x][y].looted.
function fountain_is_looted(loc) { return ((loc?.looted || 0) & F_LOOTED) !== 0; }

// C ref: mondata.h is_watch(ptr) — a literal `ptr == &mons[PM_WATCHMAN] ||
// ptr == &mons[PM_WATCH_CAPTAIN]` species-pointer test, so comparing pmidx is
// the faithful form (a name regex would be too, but pmidx can't drift).
let _watch_pmidx = null;
function is_watch(ptr) {
    if (_watch_pmidx === null)
        _watch_pmidx = [name_to_pmidx('watchman'), name_to_pmidx('watch captain')];
    const i = ptr?.pmidx;
    return i != null && (i === _watch_pmidx[0] || i === _watch_pmidx[1]);
}

// C ref: mon.c angry_guards(silent), delegated to the shared faithful port.
async function angry_guards(silent) {
    return await (await import('./questpgr.js')).angry_guards(silent);
}

// C ref: hack.c money_cnt(otmp) — the quan of the FIRST coin stack in the
// chain (it returns, it does not sum, and it does not look inside containers).
function money_cnt(list) {
    for (const obj of (list || [])) if (obj.oclass === COIN_CLASS) return obj.quan || 0;
    return 0;
}

// C ref: invent.c delobj(obj) — rolls obj_resists(obj, 0, 0) (a plain rn2(100)
// for coins) before freeing.  Imported lazily: invent.js pulls potion.js, which
// pulls this file.
async function delobj_invent(obj) {
    const I = await import('./invent.js');
    I.delobj(obj);
}

// C ref: youprop.h Glib — the "slippery fingers" timer.
function Glib() {
    const u = game.u;
    return (u?.uprops?.Glib || 0) > 0;
}

// C ref: hack.h Role_if(PM_KNIGHT) — urole.mnum comparison.
function Role_if_knight() {
    return /knight/i.test(game.urole?.name?.m || game.urole?.name || '');
}

// C ref: artifact.c exist_artifact(LONG_SWORD, artiname(ART_EXCALIBUR)) — has
// Excalibur already been made?  artifact.js keeps the artifact registry.
async function exist_excalibur() {
    const { exist_artifact } = await import('./artifact.js');
    return exist_artifact(LONG_SWORD, 'Excalibur');
}

// C ref: fountain.c:21 floating_above(what).
async function floating_above(what) {
    const u = game.u;
    let umsg = `You are floating high above the ${what}.`;
    const { TT_INFLOOR, TT_LAVA } = await import('./const.js');

    if (u.utrap && (u.utraptype === TT_INFLOOR || u.utraptype === TT_LAVA)) {
        /* when stuck in floor (not possible at fountain or sink location,
           so must be attempting to move down), override the usual message */
        const { surface } = await import('./dungeon.js');
        umsg = `You are trapped in the ${surface(u.ux, u.uy)}.`;
    }
    await update_topl(umsg);
}

// C ref: fountain.c wash_hands() — dipping '-' (or worn gloves) into water.
// Always prints; water-damages the gloves (RNG) when they are worn; and
// upgrades ER_NOTHING to ER_GREASED when it removed Glib, which is what makes
// dipfountain's `er != ER_NOTHING && !rn2(2)` early-out fire.
export async function wash_hands() {
    let res = ER_NOTHING;
    const was_glib = Glib();
    await update_topl(`You wash your ${game.uarmg ? 'gloved ' : ''}${makeplural(body_part(HAND))} in the `
                      + `${hliquid('water')}.`);
    if (was_glib) {
        await (await import('./potion.js')).make_glib(0);
        await update_topl(
            `Your ${fingers_or_gloves(true)} are no longer slippery.`);
    }
    if (game.uarmg) res = await water_damage(game.uarmg, null, true);
    if (was_glib && res === ER_NOTHING) res = ER_GREASED;
    return res;
}

// C ref: fountain.c dipfountain(obj) — dipping an object into a fountain.
export async function dipfountain(obj) {
    const u = game.u;
    let er = ER_NOTHING;
    // is_hands ('-') dips wash the hands; the reached sessions dip real objects.
    const is_hands = obj && obj._hands;

    if (Levitation_hero()) {
        await floating_above('fountain');
        return;
    }

    // C ref: fountain.c:190 — the Lady-of-the-Lake / Excalibur test.  The
    // `!rn2(Role_if(PM_KNIGHT) ? 6 : 30)` is the THIRD term of the &&-chain, so
    // it draws for every long-sword dip by an XL5+ hero even when the later
    // quan/artifact terms then fail.  The old stub drew nothing at all.
    if (obj.otyp === LONG_SWORD && u.ulevel >= 5
        && !rn2(Role_if_knight() ? 6 : 30)
        && (obj.quan || 1) === 1 && !obj.oartifact
        && !(await exist_excalibur())) {
        if ((u.ualign?.type ?? 0) !== 1 /* A_LAWFUL */) {
            await update_topl(`A freezing mist rises from the ${hliquid('water')}`
                              + ' and envelopes the sword.');
            await update_topl('The fountain disappears!');
            await curse(obj);
            if ((obj.spe ?? 0) > -6 && !rn2(3)) obj.spe = (obj.spe ?? 0) - 1;
            obj.oerodeproof = false;
            exercise(A_WIS, false);
            // fountain.c:422
            const { livelog_printf, LL_ARTIFACT } = await import('./livelog.js');
            livelog_printf(LL_ARTIFACT, `was denied Excalibur!  The Lady of the Lake has deemed ${game.flags?.female ? 'her' : 'him'} unworthy`);
        } else {
            await update_topl(
                'From the murky depths, a hand reaches up to bless the sword.');
            await update_topl('As the hand retreats, the fountain disappears!');
            // C ref: fountain.c dipfountain() `obj = oname(obj,
            // artiname(ART_EXCALIBUR), ONAME_VIA_DIP | ONAME_KNOW_ARTI);
            // discover_artifact(ART_EXCALIBUR);`
            const { oname } = await import('./invent.js');
            const { discover_artifact, ART_EXCALIBUR } = await import('./artifact.js');
            const { ONAME_VIA_DIP, ONAME_KNOW_ARTI } = await import('./const.js');
            obj = await oname(obj, 'Excalibur', ONAME_VIA_DIP | ONAME_KNOW_ARTI);
            discover_artifact(ART_EXCALIBUR);
            await bless(obj);
            obj.oeroded = 0; obj.oeroded2 = 0; obj.oerodeproof = true;
            exercise(A_WIS, true);
            // fountain.c:438
            const { livelog_printf, LL_ARTIFACT } = await import('./livelog.js');
            livelog_printf(LL_ARTIFACT, 'was given Excalibur by the Lady of the Lake');
        }
        const loc0 = game.level?.at(u.ux, u.uy);
        if (loc0) { loc0.typ = ROOM; clear_flags(loc0); }
        /* C: set_levltyp(u.ux, u.uy, ROOM) recounts every fountain on the level */
        (await import('./mklev.js')).count_level_features();
        newsym(u.ux, u.uy);
        if (in_town(u.ux, u.uy)) await angry_guards(false);
        return;
    }

    if (is_hands || obj === game.uarmg) {
        er = await wash_hands();
    } else {
        // C ref: allmain.c moveloop_core() -- find_ac() runs once per player input (not from erode_obj/water_damage),
        // so this turn's monster attacks still use the old u.uac and the new AC shows from the next input loop head.
        er = await water_damage(obj, null, true);
    }

    if (er === ER_DESTROYED || (er !== ER_NOTHING && !rn2(2))) {
        return; // no further effect
    }

    switch (rnd(30)) {
    case 16: // Curse the item
        if (!is_hands && obj.oclass !== COIN_CLASS && !obj.cursed) {
            await curse(obj);
        }
        break;
    case 17:
    case 18:
    case 19:
    case 20: // Uncurse the item
        if (!is_hands && obj.cursed) {
            if (!Blind())
                await update_topl(`The ${hliquid('water')} glows for a moment.`);
            await uncurse(obj);
        } else {
            await update_topl('A feeling of loss comes over you.');
        }
        break;
    case 21: // Water Demon
        await dowaterdemon();
        break;
    case 22: // Water Nymph
        await dowaternymph();
        break;
    case 23: // an Endless Stream of Snakes
        await dowatersnakes();
        break;
    case 24: // Find a gem
        if (!fountain_is_looted(game.level?.at(u.ux, u.uy))) {
            await dofindgem();
            break;
        }
        /* FALLTHROUGH */
    case 25: // Water gushes forth
        await dogushforth(false);
        break;
    case 26: // Strange feeling
        await update_topl(`A strange tingling runs up your ${body_part(ARM)}.`);
        break;
    case 27: // Strange feeling
        await You_feel('a sudden chill.');
        break;
    case 28: { // Strange feeling
        await update_topl('An urge to take a bath overwhelms you.');
        // C ref: fountain.c:508 — the fountain eats a tenth of a purse holding
        // more than 10 zorkmids.  somegold() is RNG-free below 50 zorkmids but
        // draws rn1() above it, and exercise(A_WIS, FALSE) always draws rn2(2)
        // — seed0014 step 712 records exactly that rn2(2) before dryup's rn2(3),
        // which the old "no gold carried here" stub never emitted.
        let money = money_cnt(game.invent);
        if (money > 10) {
            money = Math.trunc(somegold(money) / 10);
            hold_botl_gold(); // C: quan shrinks in place, no disp.botl before the pline
            for (const otmp of [...(game.invent || [])]) {
                if (money <= 0) break;
                if (otmp.oclass !== COIN_CLASS) continue;
                const denomination = objects[otmp.otyp]?.oc_cost || 1;
                let coin_loss = Math.trunc((money + denomination - 1) / denomination);
                coin_loss = Math.min(coin_loss, otmp.quan || 0);
                otmp.quan = (otmp.quan || 0) - coin_loss;
                money -= coin_loss * denomination;
                if (!otmp.quan) await delobj_invent(otmp);
            }
            await update_topl('You lost some of your gold in the fountain!');
            const lc = game.level?.at(u.ux, u.uy);
            if (lc) lc.looted = (lc.looted || 0) & ~F_LOOTED; // CLEAR_FOUNTAIN_LOOTED
            exercise(A_WIS, false);
        }
        break;
    }
    case 29: { // You see coins
        const loc = game.level?.at(u.ux, u.uy);
        if (fountain_is_looted(loc)) break;
        if (loc) loc.looted = (loc.looted || 0) | F_LOOTED;
        // C ref: fountain.c:536 — mkgold(rnd((dunlevs_in_dungeon - dunlev + 1)
        // * 2) + 5, ...).  The rnd() is a real draw that the old "not modeled
        // here" comment skipped, shifting every later call in the turn.
        mkgold(rnd((dunlevs_in_dungeon(u.uz) - (u.uz?.dlevel ?? 1) + 1) * 2) + 5,
               u.ux, u.uy);
        if (!Blind())
            await update_topl(`Far below you, you see coins glistening in the ${hliquid('water')}.`);
        exercise(A_WIS, true);
        newsym(u.ux, u.uy);
        break;
    }
    default:
        if (er === ER_NOTHING)
            await update_topl(nothing_seems_to_happen);
        break;
    }
    await dryup(u.ux, u.uy, true);
}

// C ref: fountain.c drinkfountain() — quaff from a fountain the hero stands on.
// fate = rnd(30) selects the outcome.  The blessed-fountain (mgkftn) restore /
// gain-ability branch is only reachable on a blessedftn square (never true for
// the covered fountains).  Branches that drive unmodeled subsystems (vomit,
// enlightenment, poison, gushing) emit their observable framing while still
// spending their leading RNG so the PRNG stays faithful; the reached outcomes
// are the water demon (fate 23) and monster detection (fate 26, via hack.js
// monster_detect()).  Always ends with dryup(), which has a 1-in-3 chance of
// drying the fountain to floor.
export async function drinkfountain() {
    const u = game.u;
    const loc = game.level?.at(u.ux, u.uy);
    const mgkftn = (loc?.blessedftn === 1);
    const fate = rnd(30);

    if (Levitation_hero()) {
        await floating_above('fountain');
        return;
    }

    if (mgkftn && (u.uluck || 0) >= 0 && fate >= 10) {
        const A_MAX = 6;
        const littleluck = (u.uluck || 0) < 4;
        await update_topl('Wow!  This makes you feel great!');
        for (let ii = 0; ii < A_MAX; ii++) {
            if (u.acurr.a[ii] < u.amax.a[ii]) {
                u.acurr.a[ii] = u.amax.a[ii];
                game.botl = true;
            }
        }
        let i = rn2(A_MAX);
        for (let ii = 0; ii < A_MAX; ii++) {
            if (await adjattrib(i, 1, littleluck ? -1 : 0) && littleluck)
                break;
            if (++i >= A_MAX) i = 0;
        }
        await display_nhwindow_message();
        await update_topl('A wisp of vapor escapes the fountain...');
        exercise(A_WIS, true);
        if (loc) loc.blessedftn = 0;
        return;
    }

    if (fate < 10) {
        await update_topl('The cool draught refreshes you.');
        u.uhunger = (u.uhunger ?? 900) + rnd(10); /* don't choke on water */
        await newuhs(false);
        if (mgkftn) return;
    } else {
        switch (fate) {
        case 19: /* Self-knowledge */
            // C ref: fountain.c drinkfountain() case 19 — You_feel,
            // display_nhwindow(WIN_MESSAGE), enlightenment(MAGICENLIGHTENMENT),
            // exercise, "The feeling subsides."
            await You_feel('self-knowledgeable...');
            await display_nhwindow_message();
            {
                const { show_attributes_disclosure } = await import('./insight.js');
                await show_attributes_disclosure(0 /* ENL_GAMEINPROGRESS */, false);
            }
            exercise(A_WIS, true);
            await pline('The feeling subsides.');
            break;
        case 20: /* Foul water */
            /* C ref: fountain.c:295 — a literal "water", not hliquid(): the text does not hallucinate */
            await update_topl('The water is foul!  You gag and vomit.');
            await morehungry(rn1(20, 11));
            await vomit();
            break;
        case 21: /* Poisonous */
            /* C ref: fountain.c:300 — literal "water" (not hliquid()) */
            await update_topl('The water is contaminated!');
            // C ref: fountain.c:302 — a poison-resistant hero (every orc, every
            // Healer) takes the SHORT arm: one rnd(4) and a different message,
            // not poison_strdmg's rn1(4,3) + rnd(10).  Argument order is
            // left-to-right, confirmed by seed4500 step 1326 recording
            // rn2(4) then rnd(10) both at fountain.c:307.
            if (Poison_resistance()) {
                await update_topl(
                    `Perhaps it is runoff from the nearby ${fruitname(false)} farm.`);
                await losehp(rnd(4), 'unrefrigerated sip of juice', 0 /* KILLED_BY_AN */);
                break;
            }
            await poison_strdmg(rn1(4, 3), rnd(10), 'contaminated water', 1 /* KILLED_BY */);
            await exercise(A_CON, false);
            break;
        case 22: /* Fountain of snakes! */
            await dowatersnakes();
            break;
        case 23: /* Water demon */
            await dowaterdemon();
            break;
        case 24: { /* Maybe curse some items */
            await update_topl("This water's no good!");
            await morehungry(rn1(20, 11));
            await exercise(A_CON, false);
            let buc_changed = 0;
            for (const obj of game.invent || []) {
                if (obj.oclass !== COIN_CLASS && !obj.cursed && !rn2(5)) {
                    await curse(obj);
                    ++buc_changed;
                }
            }
            void buc_changed; /* update_inventory() is display-only */
            break;
        }
        case 25: /* See invisible */
            // C ref: fountain.c:337 — each arm is TWO plines, and the branch
            // always sets HSee_invisible |= FROMOUTSIDE.  That intrinsic is
            // RNG-free but it decides whether later invisible monsters are
            // drawn at all, so dropping it silently changes the map.
            if (Blind()) {
                if (Invis_hero() && !See_invisible_hero()) {
                    await update_topl('You feel transparent.');
                } else {
                    await update_topl('You feel very self-conscious.');
                    await update_topl('Then it passes.');
                }
            } else {
                await You_see('an image of someone stalking you.');
                await update_topl('But it disappears.');
            }
            if (u) {
                u.uprops = u.uprops || {};
                u.uprops.HSee_invisible = (u.uprops.HSee_invisible || 0) | FROMOUTSIDE;
            }
            newsym(u.ux, u.uy);
            exercise(A_WIS, true);
            break;
        case 26: /* See Monsters */
            if (await monster_detect(null, 0))
                await update_topl(`The ${hliquid('water')} tastes like nothing.`);
            exercise(A_WIS, true);
            break;
        case 27: /* Find a gem in the sparkling waters. */
            if (!fountain_is_looted(loc)) {
                await dofindgem();
                break;
            }
            /* FALLTHROUGH */
        case 28: /* Water Nymph */
            await dowaternymph();
            break;
        case 29: /* Scare */
            await update_topl(`This ${hliquid('water')} gives you bad breath!`);
            // C ref: fountain.c:365 — monflee(mtmp, 0, FALSE, FALSE) on EVERY
            // live monster on the level.  RNG-free, but an mflee monster takes
            // a completely different m_move branch, so skipping the loop
            // rewrites the rest of the level's monster stream.
            const { monflee: monflee_full } = await import('./monmove.js');
            for (const mtmp of (game.level?.monsters || [])) {
                if (!mtmp || mtmp.mhp <= 0 || mtmp.mdead) continue;
                await monflee_full(mtmp, 0, false, false);
            }
            break;
        case 30: /* Gushing forth in this room */
            await dogushforth(true);
            break;
        default:
            await update_topl(`This tepid ${hliquid('water')} is tasteless.`);
            break;
        }
    }
    await dryup(u.ux, u.uy, true);
}

// C ref: fountain.c dowaterdemon() — unless the species is extinct/genocided,
// makemon a water demon at the hero's square (MM_NOMSG).  Since the hero
// occupies that square, makemon.c's byyou && !in_mklev branch fires first:
// enexto_core finds the nearest free square (collect_coords ring-shuffle RNG)
// before any of the gender/inventory/saddle RNG, and place_monster() puts the
// demon there — so we resolve that spot ourselves (enexto_spawn), then create
// and place the monster there, print "You unleash a water demon!", then spend
// the survival-wish roll (rnd(100)); the wish and mintrap follow-ups are
// unreached at this depth's low roll.  The water demon is armed (is_armed_pm),
// so C's makemon() runs the full m_initweap/m_initinv RNG chain (weapon,
// defensive item, saddle) — request the full-fidelity path (normally scoped to
// Big Room / shop stocking) for just this makemon() call.
async function dowaterdemon() {
    const u = game.u;
    const pmidx = name_to_pmidx('water demon');
    // C ref: fountain.c:66 — the G_GONE (genocided/extinct) test, with its own
    // else-arm message.  This was missing entirely: a genocided water demon
    // silently produced nothing instead of the bubbling line.
    if ((game.mvitals?.[pmidx]?.mvflags ?? 0) & G_GONE) {
        await update_topl(
            'The fountain bubbles furiously for a moment, then calms.');
        return;
    }
    const ptr = pmidx >= 0 ? monster_by_pmidx(pmidx) : null;
    if (!ptr) return;
    const spot = enexto_gpflags(u.ux, u.uy, ptr, GP_AVOID_MONPOS);
    if (!spot) return;
    const was_full = game._full_mon_gen;
    game._full_mon_gen = true;
    let mtmp;
    try {
        mtmp = makemon(ptr, spot.x, spot.y, MM_NOMSG | MM_APPARXY_BYYOU);
    } finally {
        game._full_mon_gen = was_full;
    }
    if (mtmp) {
        if (!Blind())
            await update_topl(`You unleash ${x_monnam(mtmp, 2 /*ARTICLE_A*/, null, 0, false)}!`);
        else
            await You_feel('the presence of evil.');
        // Low-level survival chance (fountain.c:75).
        if (rnd(100) > (80 + level_difficulty())) {
            await update_topl(
                `Grateful for ${mhis(mtmp)} release, ${mhe(mtmp)} grants you a wish!`);
            /* give a wish and discard the monster (mon avoids stuck state) */
            const { mongrantswish } = await import('./potion.js');
            await mongrantswish({ v: mtmp });
        } else if (t_at(mtmp.mx, mtmp.my)) {
            const { mon_mintrap } = await import('./monmove.js');
            await mon_mintrap(mtmp, 0);
        }
    }
}
// C ref: fountain.c dowaternymph() — unless the species is genocided, spawn a
// water nymph at the hero's square (mirrors dowaterdemon's byyou &&
// !in_mklev placement: enexto_spawn resolves the nearest free square before
// any of the new monster's own RNG).  Water nymphs aren't armed, but
// m_initinv()'s S_NYMPH case still rolls a mirror/potion-of-object-detection
// chance for every nymph regardless of weapons, so this needs the same
// full-fidelity makemon() path dowaterdemon() uses (normally scoped to Big
// Room / shop stocking) to reach that case instead of the conservative
// generic-species stub.
async function dowaternymph() {
    const u = game.u;
    const pmidx = name_to_pmidx('water nymph');
    const gone = (game.mvitals?.[pmidx]?.mvflags ?? 0) & G_GONE;
    const ptr = (!gone && pmidx >= 0) ? monster_by_pmidx(pmidx) : null;
    const spot = ptr ? enexto_gpflags(u.ux, u.uy, ptr, GP_AVOID_MONPOS) : null;
    let mtmp = null;
    if (spot) {
        const was_full = game._full_mon_gen;
        game._full_mon_gen = true;
        try {
            mtmp = makemon(ptr, spot.x, spot.y, MM_NOMSG | MM_APPARXY_BYYOU);
        } finally {
            game._full_mon_gen = was_full;
        }
    }
    if (mtmp) {
        if (!Blind())
            await update_topl(`You attract ${x_monnam(mtmp, 2 /*ARTICLE_A*/, null, 0, false)}!`);
        else
            await You_hear('a seductive voice.');
        mtmp.msleeping = 0;
        if (t_at(mtmp.mx, mtmp.my)) {
            /* C ref: fountain.c:141 mintrap(mtmp, NO_TRAP_FLAGS) */
            const { mon_mintrap } = await import('./monmove.js');
            await mon_mintrap(mtmp, 0);
        }
        return;
    }
    if (!Blind())
        await update_topl('A large bubble rises to the surface and pops.');
    else
        await You_hear('a loud pop.');
}
// C ref: fountain.c dowatersnakes() — `int num = rn1(5, 2);` is the FIRST
// statement, so the roll fires before (and independently of) the G_GONE test,
// then 2..6 water moccasins are makemon'd at the hero's square.  This whole
// function used to be a single pline: seed0007 step 289 records the missing
// rn2(5) at fountain.c:40 followed by six enexto+makemon chains (346 calls at
// that one boundary), every one of which the port skipped.
//
// Placement mirrors dowaterdemon()/dowaternymph(): the hero occupies (ux,uy),
// so makemon.c's `byyou && !in_mklev` arm runs enexto_core (collect_coords)
// BEFORE any of the new monster's own RNG.
async function dowatersnakes() {
    const u = game.u;
    let num = rn1(5, 2);
    const pmidx = name_to_pmidx('water moccasin');
    if ((game.mvitals?.[pmidx]?.mvflags ?? 0) & G_GONE) {
        await update_topl(
            'The fountain bubbles furiously for a moment, then calms.');
        return;
    }
    if (!Blind()) {
        await update_topl(`An endless stream of ${
            Hallucination() ? makeplural(rndmonnam().name) : 'snakes'} pours forth!`);
    } else {
        await You_hear('something hissing!');
    }
    const ptr = pmidx >= 0 ? monster_by_pmidx(pmidx) : null;
    if (!ptr) return;
    while (num-- > 0) {
        const spot = enexto_gpflags(u.ux, u.uy, ptr, GP_AVOID_MONPOS);
        if (!spot) continue;
        const mtmp = makemon(ptr, spot.x, spot.y, MM_NOMSG | MM_APPARXY_BYYOU);
        if (!mtmp) continue;
        if (t_at(mtmp.mx, mtmp.my)) {
            /* C ref: fountain.c:42 mintrap(mtmp, NO_TRAP_FLAGS) */
            const { mon_mintrap } = await import('./monmove.js');
            await mon_mintrap(mtmp, 0);
        }
    }
}
// C ref: fountain.c dofindgem() — quaffing/dipping turns up a random gem.
// RNG (in this exact order, before exercise's rn2):
//   rnd_class(DILITHIUM_CRYSTAL, LUCKSTONE - 1)  -> rnd(862), the oc_prob sum
//                                                   over the 31 gem/glass types
//   mksobj_at(..., init=FALSE)                   -> next_ident's rnd(2)
// Both were missing, so every later draw in the turn was read by the wrong
// caller.  init is FALSE, so mksobj_init (blessorcurse etc.) is NOT run.
async function dofindgem() {
    if (!Blind())
        await update_topl('You spot a gem in the sparkling waters!');
    else
        await You_feel('a gem here!');
    mksobj_at(rnd_class(DILITHIUM_CRYSTAL, LUCKSTONE - 1),
              game.u.ux, game.u.uy, false, false);
    const loc = game.level?.at(game.u.ux, game.u.uy);
    if (loc) loc.looted = (loc.looted || 0) | F_LOOTED;
    newsym(game.u.ux, game.u.uy);
    exercise(A_WIS, true);
}
// C ref: mkobj.c sobj_at(BOULDER, x, y) as used by gush() — is there a boulder
// on the floor at (x, y)?
function floor_boulder_at(x, y) {
    for (const o of game.level?.objects || [])
        if (o.where === OBJ_FLOOR && o.ox === x && o.oy === y && o.otyp === BOULDER)
            return true;
    return false;
}


// C ref: fountain.c gush(x, y, poolcnt) — do_clear_area's per-cell callback
// for dogushforth().  Turns a floor-of-a-ROOM square within range into a
// POOL, unless a checkerboard/distance/terrain/boulder/door-adjacency guard
// skips it.  poolcnt is a {n} box so the caller can see how many succeeded.
async function gush(x, y, poolcnt) {
    const u = game.u;
    if (((x + y) % 2) || (x === u.ux && y === u.uy)
        || rn2(1 + distmin(u.ux, u.uy, x, y))
        || game.level?.at(x, y)?.typ !== ROOM
        || floor_boulder_at(x, y) || nexttodoor(x, y))
        return;

    const ttmp = t_at(x, y);
    if (ttmp && !(await delfloortrap(ttmp))) return;

    if (poolcnt.n++ === 0)
        await update_topl('Water gushes forth from the overflowing fountain!');

    const loc = game.level?.at(x, y);
    if (loc) { loc.typ = POOL; clear_flags(loc); }
    del_engr_at(x, y);
    // C ref: trap.c water_damage_chain(svl.level.objects[x][y], TRUE) — walks
    // the nexthere chain TOPMOST-FIRST with force=FALSE.  place_object() pushes,
    // so the topmost object is the LAST match in this port's flat array (cf.
    // invent.js objects_at()); the unreversed filter ran water_damage() bottom-up
    // and every erosion roll landed on the wrong object.
    const here = (game.level?.objects || []).filter(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y).reverse();
    // water_damage_chain() loads the pile's (now POOL) square into bhitpos, so
    // erode_obj() finds the rusting unseen (visobj requires !is_pool).
    await water_damage_chain(here, true);

    const mtmp = m_at(x, y);
    if (mtmp) {
        const { minliquid } = await import('./mon.js');
        await minliquid(mtmp);
    } else newsym(x, y);
}

export async function dogushforth(drinking) {
    const u = game.u;
    const poolcnt = { n: 0 };
    for (const [x, y] of clear_area_cells(u.ux, u.uy, 7))
        await gush(x, y, poolcnt);
    if (!poolcnt.n) {
        if (drinking) await update_topl('Your thirst is quenched.');
        else await update_topl('Water sprays all over you.');
    }
}

// C ref: fountain.c watchman_warn_fountain(mtmp) — get_iter_mons() predicate:
// the first peaceful, could-see watchman yells at you.  No RNG.
async function watchman_warn_fountain(mtmp) {
    if (!is_watch(mtmp?.data) || !mtmp.mpeaceful) return false;
    if (!couldsee(mtmp.mx, mtmp.my)) return false;
    const nm = x_monnam(mtmp, 2 /*ARTICLE_A*/, null, 0, false);
    const Nm = `${nm.charAt(0).toUpperCase()}${nm.slice(1)}`;
    if (!Deaf_hero()) {
        await update_topl(`${Nm} yells:`);
        await update_topl('"Hey, stop using that fountain!"');
    } else {
        const limbless = nolimbs(mtmp.data);
        await update_topl(`${Nm} earnestly ${limbless ? 'shakes' : 'waves'} ${mhis(mtmp)} ${
            limbless ? mbodypart(mtmp, HEAD) : makeplural(mbodypart(mtmp, ARM))}!`);
    }
    return true;
}

// C ref: fountain.c dryup(x, y, isyou) — a fountain has a 1-in-3 chance of
// drying up after use.  The rn2(3) roll fires unconditionally (short-circuit
// left operand of `!rn2(3) || FOUNTAIN_IS_WARNED`).
//
// The in-town arm is NOT unreachable: seed0014 steps 712-713 record it on Mine
// Town's Dlvl 7 ("A watchman yells:" / verbalize).  It matters twice over —
// it prints two lines AND it returns early, so the first in-town use never
// dries the fountain, and every use after it dries it unconditionally
// (FOUNTAIN_IS_WARNED short-circuits the rn2 test's OR).
export async function dryup(x, y, isyou) {
    const loc = game.level?.at(x, y);
    if (!loc || !IS_FOUNTAIN(loc.typ)) return;
    const warned = ((loc.looted || 0) & F_WARNED) !== 0;
    if (!(!rn2(3) || warned)) return;
    if (isyou && in_town(x, y) && !warned) {
        loc.looted = (loc.looted || 0) | F_WARNED; // SET_FOUNTAIN_WARNED
        let found = false;
        for (const mtmp of fmonOrder()) {
            if (!mtmp || mtmp.mhp <= 0 || mon_offmap(mtmp)) continue; /* DEADMONSTER || mon_offmap */
            if (await watchman_warn_fountain(mtmp)) { found = true; break; }
        }
        if (!found) await update_topl('The flow reduces to a trickle.');
        return;
    }
    // C ref: fountain.c:218 — `if (isyou && wizard) { if (y_n("Dry up
    // fountain?") == 'n') return; }`.  The old comment claimed this was never
    // reached; it fires in seed4500 (playmode:debug).  It is not cosmetic: the
    // prompt READS A KEY, so leaving it out feeds that keystroke to rhack().
    if (isyou && game.flags?.debug) {
        if (await y_n('Dry up fountain?') === 'n') return;
    }
    // C ref: fountain.c:225 — the message is gated on cansee(x, y) (and on the
    // square not being hidden under a cloud glyph).
    if (cansee(x, y)) {
        /* C ref: fountain.c:224-227 — glyph_at(x, y) is the displayed glyph */
        const g = (await import('./pager.js')).pg_glyph_at(x, y);
        if (g.kind !== 'cmap' || g.cmap !== (await import('./symbols.js')).S_cloud) await update_topl('The fountain dries up!');
    }
    // replace the fountain with ordinary floor
    loc.typ = ROOM;
    clear_flags(loc);
    loc.blessedftn = 0;
    /* C: set_levltyp(x, y, ROOM) recounts every fountain on the level */
    (await import('./mklev.js')).count_level_features();
    newsym(x, y);
    if (isyou && in_town(x, y)) await angry_guards(false);
}

// ── sink interactions (fountain.c drinksink/breaksink) ──

function Hallucination() { return Hallucination_u(); }


// C ref: hack.c losehp(n, knam, k_format) — do.js owns the complete port
// (death path, killer text, polymorph arm).
async function losehp(n, knam, k_format) {
    const { losehp_do } = await import('./do.js');
    await losehp_do(n, knam, k_format);
}

// C ref: objclass.h OBJ_DESCR(obj) — the shuffled appearance word for obj's
// type (e.g. a potion's color).
function OBJ_DESCR(obj) {
    if (!obj) return null;
    const o = objects[obj.otyp];
    const idx = o?.oc_descr_idx != null ? o.oc_descr_idx : obj.otyp;
    return DESCR_BY_OTYP[idx] ?? null;
}

// C ref: do_name.c hcolor(colorpref) — js/do_name.js (a random nonsense word off
// the DISPLAY rng while hallucinating).

// C ref: fountain.c:581, also reached off the hero's square by digging.
export async function breaksink(x, y) {
    if (cansee(x, y) || (game.u.ux === x && game.u.uy === y))
        await update_topl('The pipes break!  Water spurts out!');
    const loc = game.level?.at(x, y);
    if (loc) {
        loc.typ = FOUNTAIN;
        loc.looted = F_LOOTED; // SET_FOUNTAIN_LOOTED
        loc.blessedftn = 0;
        /* C: set_levltyp(, FOUNTAIN) recounts sinks and fountains */
        (await import('./mklev.js')).count_level_features();
    }
    newsym(x, y);
}

// C ref: makemon.c — a monster created at the hero's occupied square goes
// through the byyou && !in_mklev branch: enexto_core picks the nearest free
// square (before any of the new monster's own RNG), then place_monster()
// puts it there (mirrors fountain.js dowaterdemon's placement, minus the
// full-monster-gen weapon/inventory override that only armed species need).
async function spawnAtHeroSquare(pmidx) {
    const u = game.u;
    const ptr = pmidx >= 0 ? monster_by_pmidx(pmidx) : null;
    if (!ptr) return null;
    const spot = enexto_gpflags(u.ux, u.uy, ptr, GP_AVOID_MONPOS);
    if (!spot) return null;
    const mtmp = makemon(ptr, spot.x, spot.y, MM_NOMSG | MM_APPARXY_BYYOU);
    return mtmp;
}

// C ref: fountain.c sink_backs_up(x, y) — muddy waste from the drain; the
// first time a ring surfaces.  The "Flupp!  " prefix is dropped when Deaf.
export async function sink_backs_up(x, y) {
    const loc = game.level?.at(x, y);
    let buf;
    if (!Blind()) buf = 'Muddy waste pops up from the drain';
    else if (!Deaf_hero()) buf = 'You hear a sloshing sound'; /* Deaf-aware */
    else buf = `Something splashes you in the ${body_part(FACE)}`;
    await pline(`${!Deaf_hero() ? 'Flupp!  ' : ''}${buf}.`);

    if (!((loc?.looted | 0) & S_LRING)) { /* once per sink */
        if (!Blind()) await You_see('a ring shining in its midst.');
        mkobj_at(RING_CLASS, x, y, true);
        newsym(x, y);
        exercise(A_DEX, true);
        exercise(A_WIS, true); /* a discovery! */
        if (loc) loc.looted = (loc.looted | 0) | S_LRING;
    }
}

// C ref: fountain.c drinksink() — quaff from a sink the hero stands on.
// fate = rn2(20) selects the outcome.  Branches driving subsystems this port
// doesn't model yet (random-form polyself) still spend their observable
// message; case 13's create_gas_cloud(x,y,1,4) DOES still draw RNG even
// though its single-square BFS breaks before the first direction-shuffle
// draw — the cloud's ttl = rn1(3,4) roll happens unconditionally after the
// (possibly empty) growth loop, so it must be called, not skipped.
export async function drinksink() {
    const u = game.u;
    if (Levitation_hero()) {
        await floating_above('sink');
        return;
    }
    const loc = game.level?.at(u.ux, u.uy);
    // C ref: fountain.c drinksink() draws hliquid's display RNG only when used.
    switch (rn2(20)) {
    case 0:
        await update_topl(`You take a sip of very cold ${hliquid('water')}.`);
        break;
    case 1:
        await update_topl(`You take a sip of very warm ${hliquid('water')}.`);
        break;
    case 2:
        await update_topl(`You take a sip of scalding hot ${hliquid('water')}.`);
        // C ref: fountain.c:614 — a fire-resistant hero gets "It seems quite
        // tasty." and takes NO damage, so the rnd(6) must not be drawn either.
        // monstseesu/monstunseesu (M_SEEN_FIRE) update what watching monsters
        // remember of the hero's fire resistance.
        if ((await import('./zap.js')).Fire_resistance()) {
            await update_topl('It seems quite tasty.');
            monstseesu(M_SEEN_FIRE);
        } else {
            await losehp(rnd(6), 'sipping boiling water', 1 /* KILLED_BY */);
            monstunseesu(M_SEEN_FIRE);
        }
        break;
    case 3: {
        const pmidx = name_to_pmidx('sewer rat');
        if ((game.mvitals?.[pmidx]?.mvflags ?? 0) & G_GONE) {
            await update_topl('The sink seems quite dirty.');
        } else {
            const mtmp = await spawnAtHeroSquare(pmidx);
            if (mtmp) {
                const seen = !Blind() && canspotmon(mtmp);
                await update_topl(`Eek!  There's ${seen ? x_monnam(mtmp, 2 /*ARTICLE_A*/, null, 0, false) : 'something squirmy'} in the sink!`);
            }
        }
        break;
    }
    case 4: {
        let otmp;
        for (;;) {
            otmp = mkobj(POTION_CLASS, false);
            if (otmp.otyp !== POT_WATER) break;
        }
        otmp.cursed = false;
        otmp.blessed = false;
        const descr = OBJ_DESCR(otmp) || 'strange';
        await update_topl(`Some ${Blind() ? 'odd' : hcolor(descr)} liquid flows from the faucet.`);
        if (!Blind() && !Hallucination())
            observe_object(otmp);
        otmp.quan = (otmp.quan || 1) + 1; // avoid a panic upon useup() (never in invent)
        otmp.fromsink = 1; // kludge for docall(); not otherwise modeled
        const { dopotion } = await import('./potion.js');
        await dopotion(otmp);
        break;
    }
    case 5:
        if (!((loc?.looted || 0) & S_LRING)) {
            await update_topl('You find a ring in the sink!');
            mkobj_at(RING_CLASS, u.ux, u.uy, true);
            if (loc) loc.looted = (loc.looted || 0) | S_LRING;
            exercise(A_WIS, true);
            newsym(u.ux, u.uy);
        } else {
            await update_topl(`Some dirty ${hliquid('water')} backs up in the drain.`);
        }
        break;
    case 6:
        await breaksink(u.ux, u.uy);
        break;
    case 7: {
        await update_topl(`The ${hliquid('water')} moves as though of its own will!`);
        const pmidx = name_to_pmidx('water elemental');
        const gone = (game.mvitals?.[pmidx]?.mvflags ?? 0) & G_GONE;
        const mtmp = gone ? null : await spawnAtHeroSquare(pmidx);
        if (!mtmp) await update_topl('But it quiets down.');
        break;
    }
    case 8:
        await update_topl(`Yuk, this ${hliquid('water')} tastes awful.`);
        more_experienced(1, 0);
        await newexplevel();
        break;
    case 9:
        await update_topl('Gaggg... this tastes like sewage!  You vomit.');
        await morehungry(rn1(30 - acurr_eff(A_CON), 11));
        await vomit();
        break;
    case 10: {
        await update_topl(`This ${hliquid('water')} contains toxic wastes!`);
        const { polyself, Unchanging_poly } = await import('./polyself.js');
        if (!Unchanging_poly()) {
            await update_topl('You undergo a freakish metamorphosis!');
            await polyself(POLY_NOFLAGS);
        }
        break;
    }
    case 11:
        await You_hear('clanking from the pipes...');
        break;
    case 12:
        await You_hear('snatches of song from among the sewers...');
        break;
    case 13:
        await update_topl('Ew, what a stench!');
        await create_gas_cloud(u.ux, u.uy, 1, 4);
        break;
    case 19:
        if (Hallucination()) {
            await update_topl('From the murky drain, a hand reaches up... --oops--');
            break;
        }
        /* falls through */
    default:
        await update_topl(`You take a sip of ${rn2(3) ? (rn2(2) ? 'cold' : 'warm') : 'hot'} ${hliquid('water')}.`);
        break;
    }
}
