// explode.js — C ref: src/explode.c, ported in full.
//
// explode() is reachable from wands breaking/overcharging (apply.c, read.c),
// a lit potion of oil (potion.c/dothrow.c), scroll of fire (read.c), fireball
// (zap.c), a magic trap dug up (dig.c), muse_unslime (muse.c) and every
// AT_BOOM monster (uhitm.c/mhitu.c/mhitm.c).  The previous port modelled only
// the AD_PHYS gas-spore blast and refused the rest; all eight adtyps are now
// handled, plus scatter(), splatter_burning_oil(), explode_oil() and
// adtyp_to_expltype().

import { resists_fire, resists_cold, resists_elec, resists_acid, resists_disint, resists_poison } from './mondata.js';
import { resists_magm } from './zap.js';
import { game, hooks } from './gstate.js';
import { d, rn2, rnd, rn1 } from './rng.js';
import {
    isok, A_STR, ZAP_POS, IS_SINK,
    FIRE_RES, COLD_RES, DISINT_RES, SHOCK_RES, POISON_RES, ACID_RES, ANTIMAGIC,
    EXPL_NOXIOUS, EXPL_MAGICAL, EXPL_FIERY, EXPL_FROSTY,
    MAY_HITMON, MAY_HITYOU, MAY_DESTROY, MAY_FRACTURE,
    N_DIRS, xdir, ydir, STATUE_TRAP,
    DIED, BURNING, PLNMSG_CAUGHT_IN_EXPLOSION, PLNMSG_TOWER_OF_FLAME,
} from './const.js';

import {
    AD_PHYS, AD_MAGM, AD_FIRE, AD_COLD, AD_DISN, AD_ELEC, AD_DRST,
    AD_ACID, AD_SPC2, AD_SPEL, AD_DREN, AD_ENCH, AD_DRDX, AD_DRCO, AD_DISE,
    AD_PEST, AD_RBRE, AD_DGST, AT_ENGL, attacktype_fordmg,
    sticks,
} from './monattk_data.js';
import { m_at, newsym, update_topl, map_invisible, unmap_object, Hallucination_u, You_hear } from './display.js';
import { cansee, couldsee } from './vision.js';
import { is_undead_flag, is_demon_flag, nonliving, is_demon_flag as is_demon } from './monflags_data.js';
import { is_shapeshifter_flag } from './monflags_data.js';
import { has_innate } from './exper.js';
import { Poison_resistance, Half_physical_damage_hero, Deaf_hero, Antimagic_hero } from './youprop.js';
import { rndmonnam } from './do_name.js';
import { s_suffix } from './hacklib.js';
import { an } from './hacklib.js';

// C ref: hack.h:1471 PHYS_EXPL_TYPE; objclass.h:154-156 BURNING_OIL /
// MON_EXPLODE / TRAP_EXPLODE are MAXOCLASSES+1..+3 and MAXOCLASSES is 18
// (RANDOM_CLASS 0 .. VENOM_CLASS 17).
export const PHYS_EXPL_TYPE = -1;
export const BURNING_OIL = 19;
export const MON_EXPLODE = 20;
export const TRAP_EXPLODE = 21;

// C ref: explode.c enum explode_action.
const EXPL_NONE = 0, EXPL_MON = 1, EXPL_HERO = 2, EXPL_SKIP = 4;

// C ref: objects.h otyp (values from js/mkobj.js's OBJECT_DATA, which is the
// port's objects[] table — NOT the raw upstream indices).
const WAND_CLASS = 11, SCROLL_CLASS = 9, GEM_CLASS = 13;
const WAN_MAGIC_MISSILE = 429, WAN_DIGGING = 428, WAN_SLEEP = 432;
const POT_OIL = 321, SCR_FIRE = 339;
const BOULDER = 475, STATUE = 476, ROCK = 474, EGG = 266, GOLD_PIECE = 438;
const SHOPBASE = 14;                    // mkroom.h room type base
const GLASS = 19;                       // objclass.h oc_material

function DEADMONSTER(m) { return !m || (m.mhp | 0) <= 0; }
function is_you(m) { return !!m && m === game.u; }
// C ref: decl.c gy.youmonst.data — the hero's current form.
function youmonst_data() { return game.u?.mdat || game.u?.data || null; }
function mdata(m) { return m?.data || m?.mdat || null; }

// ── hero property predicates (youprop.h) ───────────────────────────────────
// The port spreads intrinsics over uprops.{X,HX,EX} depending on which file
// wrote them, so test all three spellings rather than picking one and silently
// answering FALSE for a hero who really does resist.
function uprop(...names) {
    const p = game.u?.uprops || {};
    for (const n of names) if ((p[n] | 0) > 0 || p[n] === true) return true;
    return false;
}
// C ref: youprop.h E<Prop> — the worn/wielded half of each property, kept in
// u.uprops_extrinsic (js/invent.js worn_extrinsic()).  Reading only the
// intrinsic spellings answered FALSE for e.g. a Wizard in a cloak of magic
// resistance, so explosionmask() never set EXPL_HERO and the hero took the
// full blast C shrugs off.  Read the store directly: js/invent.js cannot be
// imported here without an import cycle.
function wornprop(prop) { return ((game.u?.uprops_extrinsic || {})[prop] | 0) !== 0; }
function Antimagic() { return Antimagic_hero(); }
function Fire_resistance() { return !!game.u?.formprops?.Fire_resistance || uprop('Fire_resistance', 'HFire_resistance', 'EFire_resistance') || has_innate('HFire_resistance') || wornprop(FIRE_RES); }
function Cold_resistance() { return !!game.u?.formprops?.Cold_resistance || uprop('Cold_resistance', 'HCold_resistance', 'ECold_resistance') || has_innate('HCold_resistance') || wornprop(COLD_RES); }
export function Shock_resistance() { return !!game.u?.formprops?.Shock_resistance || uprop('Shock_resistance', 'HShock_resistance', 'EShock_resistance') || has_innate('HShock_resistance') || wornprop(SHOCK_RES); }
export function Acid_resistance() { return !!game.u?.formprops?.Acid_resistance || uprop('Acid_resistance', 'HAcid_resistance', 'EAcid_resistance', 'AcidResistance') || wornprop(ACID_RES); }
function Disint_resistance() { return !!game.u?.formprops?.Disint_resistance || uprop('Disint_resistance', 'HDisint_resistance', 'EDisint_resistance') || has_innate('HDisint_resistance') || wornprop(DISINT_RES); }
function Invulnerable() { return uprop('Invulnerable') || !!game.u?.uinvulnerable; }
function Deaf() { return Deaf_hero(); }
// C ref: you.h Upolyd == (u.mtimedone != 0).
function Upolyd() { return !!(game.u?.mtimedone) || !!game.u?.Upolyd; }
// C ref: youprop.h Maybe_Half_Phys(dmg).
function Maybe_Half_Phys(dmg) {
    return Half_physical_damage_hero() ? Math.trunc((dmg + 1) / 2) : dmg;
}

// ── flag helpers ───────────────────────────────────────────────────────────
// C ref: mondata.h nonliving(ptr) == is_undead || PM_MANES || weirdnonliving
// (is_golem || mlet == S_VORTEX).  The flag tests come from monflags_data so a
// species added to the table is picked up automatically.
const S_VORTEX = 22, S_GOLEM = 55;      // defsym.h mlet classes
// C ref: mondata.h completelyburns(ptr) — ONLY the paper and straw golems.
// (completelyrots covers wood/leather, completelyrusts covers iron; neither is
// a fire case, so listing the wood golem here would be wrong.)
function completelyburns(p) {
    return p?.name === 'paper golem' || p?.name === 'straw golem';
}

// C ref: explode.c:26 explosionmask(m, adtyp, olet) — does <x,y> need a shield
// flash, i.e. does the target resist this blast entirely?
export function explosionmask(m, adtyp, olet) {
    let res = EXPL_NONE;
    if (is_you(m)) {
        switch (adtyp) {
        case AD_PHYS: break;
        case AD_MAGM: if (Antimagic()) res = EXPL_HERO; break;
        case AD_FIRE: if (Fire_resistance()) res = EXPL_HERO; break;
        case AD_COLD: if (Cold_resistance()) res = EXPL_HERO; break;
        case AD_DISN:
            // C uses the HERO's permonst for the wand arm (a poly'd hero who is
            // nonliving or a demon is immune to a death field).
            if ((olet === WAND_CLASS)
                ? (nonliving(youmonst_data()) || is_demon(youmonst_data()))
                : Disint_resistance()) res = EXPL_HERO;
            break;
        case AD_ELEC: if (Shock_resistance()) res = EXPL_HERO; break;
        case AD_DRST: if (Poison_resistance()) res = EXPL_HERO; break;
        case AD_ACID: if (Acid_resistance()) res = EXPL_HERO; break;
        default: break;
        }
    } else {
        const p = mdata(m);
        switch (adtyp) {
        case AD_PHYS: break;
        case AD_MAGM: if (resists_magm(m)) res = EXPL_MON; break;
        case AD_FIRE: if (resists_fire(m)) res = EXPL_MON; break;
        case AD_COLD: if (resists_cold(m)) res = EXPL_MON; break;
        case AD_DISN:
            if ((olet === WAND_CLASS) ? (nonliving(p) || is_demon(p))
                                      : resists_disint(m)) res = EXPL_MON;
            break;
        case AD_ELEC: if (resists_elec(m)) res = EXPL_MON; break;
        case AD_DRST: if (resists_poison(m)) res = EXPL_MON; break;
        case AD_ACID: if (resists_acid(m)) res = EXPL_MON; break;
        default: break;
        }
    }
    return res;
}

// C ref: explode.c:118 engulfer_explosion_msg(adtyp, olet).
async function engulfer_explosion_msg(adtyp, olet) {
    const { Monnam } = await import('./uhitm.js');
    const eng = game.u?.ustuck;
    const p = mdata(eng);
    // C ref: mondata.h digests(ptr) == dmgtype_fromattack(ptr, AD_DGST, AT_ENGL)
    // (purple worm); an AT_ENGL slot with any other damage type does not count.
    const digest = !!attacktype_fordmg(p, AT_ENGL, AD_DGST);
    let adj;
    if (digest) {
        switch (adtyp) {
        case AD_FIRE: adj = 'heartburn'; break;
        case AD_COLD: adj = 'chilly'; break;
        case AD_DISN: adj = (olet === WAND_CLASS) ? 'irradiated by pure energy' : 'perforated'; break;
        case AD_ELEC: adj = 'shocked'; break;
        case AD_DRST: adj = 'poisoned'; break;
        case AD_ACID: adj = 'an upset stomach'; break;
        default: adj = 'fried'; break;
        }
        await update_topl(`${Monnam(eng)} gets ${adj}!`);
    } else {
        switch (adtyp) {
        case AD_FIRE: adj = 'toasted'; break;
        case AD_COLD: adj = 'chilly'; break;
        case AD_DISN: adj = (olet === WAND_CLASS) ? 'overwhelmed by pure energy' : 'perforated'; break;
        case AD_ELEC: adj = 'shocked'; break;
        case AD_DRST: adj = 'intoxicated'; break;
        case AD_ACID: adj = 'burned'; break;
        default: adj = 'fried'; break;
        }
        await update_topl(`${Monnam(eng)} gets slightly ${adj}!`);
    }
}

// C ref: mon.c golemeffects(mon, damtype, dam) — js/mhitm_ad.js owns the port
// (flesh golem: elec heals, fire/cold slows; iron golem: elec slows, fire heals).
async function golemeffects(mon, damtype, dam) {
    const { golemeffects: golemeffects_ad } = await import('./mhitm_ad.js');
    const { Monnam } = await import('./uhitm.js');
    await golemeffects_ad(mon, damtype, dam, {
        permonst: (m) => mdata(m),
        emit: (msg) => update_topl(msg),
        Monnam,
    });
}

// C ref: mondata.c monstseesu()/monstunseesu() — every monster that can see the
// hero remembers whether the hero resisted.  RNG-free, but muse's m_seenres()
// gates read the bit and so it steers a later wand choice.
async function monstseesu_ad(adtyp, clear) {
    const { cvt_adtyp_to_mseenres } = await import('./mhitu.js');
    const bit = cvt_adtyp_to_mseenres(adtyp);
    if (!bit || game.u?.uswallow) return;
    for (const mon of (game.level?.monsters || [])) {
        if (DEADMONSTER(mon)) continue;
        if (!couldsee(mon.mx, mon.my)) continue;
        mon.seen_resistance = clear ? ((mon.seen_resistance | 0) & ~bit)
                                    : ((mon.seen_resistance | 0) | bit);
    }
}

function engulfing_u(mtmp) {
    return !!(game.u?.uswallow && game.u?.ustuck === mtmp);
}
function next2u(x, y) {
    const u = game.u;
    return !!u && Math.abs(x - u.ux) <= 1 && Math.abs(y - u.uy) <= 1;
}
function dist2(x0, y0, x1, y1) { return (x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0); }

// C ref: explode.c:490,595. Monster targets stop retrying after 20 names.
function hallucinated_explosion(limit = Infinity) {
    let str, tries = 0;
    do {
        str = `${s_suffix(rndmonnam().name)} explosion`;
    } while (str[0] !== str[0].toLowerCase() && ++tries < limit);
    return str;
}

// C ref: explode.c:199 explode(x, y, type, dam, olet, expltype).
//
// `expltype` is a glyph-colour selector for the blast animation.  A NEGATIVE
// expltype also names the monster the hero gets kill credit for
// (muse_unslime).
export async function explode(x, y, type, dam, olet, expltype) {
    const u = game.u;
    let damu = dam;
    let str = null, unmorphed_str = null, adtyp;
    let mdef = null;
    let visible = false, didmsg = false, generic = false, do_hallu = false, uhurt = 0;
    let exploding_wand_typ = 0;
    const you_exploding = (olet === MON_EXPLODE && type >= 0);
    const explmask = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

    if (olet === WAND_CLASS) {           /* retributive strike */
        if (type < 0) {
            type = -type;
            exploding_wand_typ = type;
            const { objects } = await import('./mkobj.js');
            // C: objects[type].oc_dir == RAY (objclass.h: NODIR 1, IMMEDIATE 2,
            // RAY 3); the port's objects[] names that column `dir`.
            if ((objects?.[type]?.dir | 0) === 3
                && type !== WAN_DIGGING && type !== WAN_SLEEP) {
                type -= WAN_MAGIC_MISSILE;
                if (type < 0 || type > 9) type = 0;
            } else {
                type = 0;
            }
        }
        // C ref: explode.c:241 — the wand's owner takes reduced damage by role.
        // roles[].mnum, the number Role_if() compares against (dokick.js:86):
        // Archeologist 0 .. Healer 3, Knight 4, Monk 5, Cleric 6 .. Wizard 12.
        const rolenum = game.urole?.mnum ?? -1;
        if (rolenum === 6 || rolenum === 5 || rolenum === 12) damu = Math.trunc(damu / 5);
        else if (rolenum === 3 || rolenum === 4) damu = Math.trunc(damu / 2);
    } else if (olet === BURNING_OIL) {
        exploding_wand_typ = POT_OIL;
    } else if (olet === SCROLL_CLASS) {
        exploding_wand_typ = SCR_FIRE;
    } else if (olet === TRAP_EXPLODE) {
        type = 0;
    }
    if (expltype < 0) {
        mdef = m_at(x, y);
        expltype = -expltype;
    }
    const inside_engulfer = !!(u?.uswallow && type >= 0);
    let grabbed = false, grabbing = false;
    const grabxy = { x: 0, y: 0 };
    if (u?.ustuck && !u.uswallow) {
        if (Upolyd() && sticks(youmonst_data())) grabbing = true;
        else grabbed = true;
        grabxy.x = u.ustuck.mx; grabxy.y = u.ustuck.my;
    }

    if (olet === MON_EXPLODE && !you_exploding) {
        str = game.killer?.name || null;
        unmorphed_str = str?.match(/morphed into an? (.*)/)?.[1] || null;
        do_hallu = Hallucination_u() && (/(?:'s|s') explosion/i.test(str || '')
            || /explosion of an? /.test(str || ''));
    }
    if (type === PHYS_EXPL_TYPE) {
        adtyp = AD_PHYS;
    } else {
        let adstr = null;
        switch (Math.abs(type) % 10) {
        case 0: adstr = 'magical blast'; adtyp = AD_MAGM; break;
        case 1:
            adstr = (olet === BURNING_OIL) ? 'burning oil'
                  : (olet === SCROLL_CLASS) ? 'tower of flame' : 'fireball';
            adtyp = AD_FIRE; break;
        case 2: adstr = 'ball of cold'; adtyp = AD_COLD; break;
        case 4:
            adstr = (olet === WAND_CLASS) ? 'death field' : 'disintegration field';
            adtyp = AD_DISN; break;
        case 5: adstr = 'ball of lightning'; adtyp = AD_ELEC; break;
        case 6: adstr = 'poison gas cloud'; adtyp = AD_DRST; break;
        case 7: adstr = 'splash of acid'; adtyp = AD_ACID; break;
        default: return;                 /* impossible("explosion base type") */
        }
        if (!str) str = adstr;
    }

    const { canspotmon } = await import('./uhitm.js');
    for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
            const xx = x + i - 1, yy = y + j - 1;
            if (!isok(xx, yy)) { explmask[i][j] = EXPL_SKIP; continue; }
            explmask[i][j] = EXPL_NONE;
            if (u && xx === u.ux && yy === u.uy)
                explmask[i][j] = explosionmask(u, adtyp, olet);
            let mtmp = m_at(xx, yy);
            if (!mtmp && u && xx === u.ux && yy === u.uy) mtmp = u.usteed;
            if (mtmp && DEADMONSTER(mtmp)) mtmp = null;
            if (mtmp) explmask[i][j] |= explosionmask(mtmp, adtyp, olet);
            if (mtmp && cansee(xx, yy) && !canspotmon(mtmp)) map_invisible(xx, yy);
            else if (!mtmp) unmap_invisible_at(xx, yy);
            if (cansee(xx, yy)) visible = true;
        }

    if (!visible) {
        if (olet === MON_EXPLODE || olet === TRAP_EXPLODE) {
            str = 'explosion';
            generic = true;
        }
        if (!Deaf() && olet !== SCROLL_CLASS) {
            await You_hear('a blast.');
            didmsg = true;
        }
    } else {
        // C ref: explode.c:388-435 — the blast animation.  tmp_at(DISP_BEAM)
        // draws (and DISP_END later restores) only cells the hero can see.
        const { show_expl_leftover, show_shield_cell, flush_screen, nh_delay_output,
                SHIELD_COUNT } = await import('./display.js');
        const shielded = (i, j) => explmask[i][j] !== EXPL_SKIP
            && (explmask[i][j] & (EXPL_MON | EXPL_HERO)) !== 0;
        let any_shield = false;
        await flush_screen(0); /* tmp_at(DISP_BEAM, ...) flushes buffered glyphs */
        for (let i = 0; i < 3; i++)
            for (let j = 0; j < 3; j++) {
                if (explmask[i][j] === EXPL_SKIP) continue;
                if (shielded(i, j)) any_shield = true;
                const xx = x + i - 1, yy = y + j - 1;
                if (!cansee(xx, yy)) continue;
                show_expl_leftover(xx, yy, expltype, i + 3 * j);
                await flush_screen(0);
            }
        await flush_screen(1); /* curs_on_u() */
        if (any_shield && game.flags?.sparkle !== false) {
            /* simulate shield effect, bypassing tmp_at() */
            for (let k = 0; k < SHIELD_COUNT; k++) {
                for (let i = 0; i < 3; i++)
                    for (let j = 0; j < 3; j++)
                        if (shielded(i, j)) show_shield_cell(x + i - 1, y + j - 1, k);
                await flush_screen(1);
                await nh_delay_output();
            }
            /* Cover last shield glyph with blast symbol; tmp_at(DISP_END)
               only restores the seen cells, so an unseen one keeps it. */
            for (let i = 0; i < 3; i++)
                for (let j = 0; j < 3; j++)
                    if (shielded(i, j))
                        show_expl_leftover(x + i - 1, y + j - 1, expltype, i + 3 * j);
        } else { /* delay a little bit. */
            await nh_delay_output();
            await nh_delay_output();
        }
        /* tmp_at(DISP_END, 0): newsym() every cell the beam saved */
        for (let i = 0; i < 3; i++)
            for (let j = 0; j < 3; j++) {
                const xx = x + i - 1, yy = y + j - 1;
                if (explmask[i][j] !== EXPL_SKIP && cansee(xx, yy)) newsym(xx, yy);
            }
    }
    if (!Deaf() && !didmsg) await update_topl('Boom!');

    // C: "apply effects to monsters and floor objects first, in case the damage
    // to the hero is fatal and leaves bones".  Column-major, exactly as C loops.
    const { destroy_items, resist, zap_over_floor, burnarmor, ignite_items }
        = await import('./zap.js');
    const { Monnam, killed, setmangry, seemimicLocal } = await import('./uhitm.js');
    const shopdamage = { value: false };
    if (dam) {
        for (let i = 0; i < 3; i++)
            for (let j = 0; j < 3; j++) {
                let itemdmg = 0;
                if (explmask[i][j] === EXPL_SKIP) continue;
                const xx = x + i - 1, yy = y + j - 1;
                if (u && xx === u.ux && yy === u.uy) {
                    uhurt = ((explmask[i][j] & EXPL_HERO) !== 0) ? 1 : 2;
                    if (!game.context?.mon_moving && you_exploding) uhurt = 0;
                } else if (inside_engulfer) {
                    continue;
                }
                let evaded = null;
                if (game.extensions?.listeners.has('attack_monster')) {
                    const target = m_at(xx, yy) || (u && xx === u.ux && yy === u.uy ? u.usteed : null);
                    if (target?.data?.mod_id && !await (await import('./extensions.js'))
                        .extensionAttack(target, 'magic:blast', false)) evaded = target;
                }
                if (!(u?.uswallow && !game.context?.mon_moving))
                    await zap_over_floor(xx, yy, type, shopdamage, false, exploding_wand_typ);

                let mtmp = m_at(xx, yy);
                if (!mtmp && u && xx === u.ux && yy === u.uy) mtmp = u.usteed;
                if (!mtmp || mtmp === evaded) continue;
                if (do_hallu) str = hallucinated_explosion(20);
                if (engulfing_u(mtmp)) {
                    await engulfer_explosion_msg(adtyp, olet);
                } else if (cansee(xx, yy)) {
                    /* C ref: explode.c:506-507 */
                    if (mtmp.m_ap_type) seemimicLocal(mtmp);
                    await update_topl(`${Monnam(mtmp)} is caught in the ${unmorphed_str ? `${s_suffix(unmorphed_str)} explosion` : str}!`);
                }

                itemdmg = await destroy_items(mtmp, adtyp, dam);
                if (adtyp === AD_FIRE) {
                    await burnarmor(mtmp);
                    await ignite_items(mtmp.minvent || []);
                }

                if ((explmask[i][j] & EXPL_MON) !== 0) {
                    await golemeffects(mtmp, adtyp, dam);
                    mtmp.mhp = (mtmp.mhp | 0) - itemdmg;
                } else {
                    let mdam = dam;
                    if (await resist(mtmp, olet, 0, false)) {
                        if (cansee(xx, yy) || inside_engulfer)
                            await update_topl(`${Monnam(mtmp)} resists the ${unmorphed_str ? `${s_suffix(unmorphed_str)} explosion` : str}!`);
                        mdam = Math.floor((dam + 1) / 2);
                    }
                    if (grabbed && mtmp === u?.ustuck && next2u(x, y)) mdam *= 2;
                    if (resists_cold(mtmp) && adtyp === AD_FIRE) mdam *= 2;
                    else if (resists_fire(mtmp) && adtyp === AD_COLD) mdam *= 2;
                    mtmp.mhp = (mtmp.mhp | 0) - (mdam + itemdmg);
                }
                if (DEADMONSTER(mtmp)) {
                    const xkflg = (adtyp === AD_FIRE && completelyburns(mdata(mtmp)));
                    if (!game.context?.mon_moving) {
                        await killed(mtmp, { nocorpse: xkflg });
                    } else if (mdef && mtmp === mdef) {
                        if (cansee(mtmp.mx, mtmp.my) || canspotmon(mtmp))
                            await update_topl(`${Monnam(mtmp)} is ${
                                xkflg ? 'burned completely'
                                      : nonliving(mdata(mtmp)) ? 'destroyed' : 'killed'}!`);
                        await killed(mtmp, { nomsg: true, noconduct: true, nocorpse: xkflg });
                    } else {
                        // C ref: explode.c:578-580 — `if (xkflg) adtyp = AD_RBRE;
                        // monkilled(mtmp, "", adtyp)`.  AD_RBRE is NOT -AD_RBRE, so
                        // monkilled() does not treat it as disintegration: mondied()
                        // runs and a corpse may be left.
                        const { monkilled_mm } = await import('./mhitm.js');
                        if (xkflg) adtyp = AD_RBRE; /* C: sticks for the rest of the blast */
                        await monkilled_mm(mtmp, adtyp, '');
                    }
                } else if (!game.context?.mon_moving) {
                    await setmangry(mtmp, true);
                }
            }
    }

    /* Do your injury last */
    if (uhurt) {
        if (game.flags?.verbose !== false && (type < 0 || olet !== SCROLL_CLASS)) {
            if (do_hallu) str = hallucinated_explosion();
            await update_topl(`You are caught in the ${unmorphed_str ? `${s_suffix(unmorphed_str)} explosion` : str}!`);
            // C ref: explode.c:603 — the fatal line below reads this back to
            // decide between "It is fatal." and "The <str> is fatal.".
            game.last_msg = PLNMSG_CAUGHT_IN_EXPLOSION;
        }
        /* do property damage first, in case we end up leaving bones */
        if (adtyp === AD_FIRE) await (await import('./timeout.js')).burn_away_slime();
        if (Invulnerable()) {
            damu = 0;
            await update_topl('You are unharmed!');
            game.last_msg = 0; /* PLNMSG_UNKNOWN — pline() clears it */
        } else if (adtyp === AD_PHYS || adtyp === AD_ACID) {
            damu = Maybe_Half_Phys(damu);
        }
        if (adtyp === AD_FIRE) {
            await burnarmor(u);
            await ignite_items(game.invent || []);
        }
        await destroy_items(u, adtyp, dam);

        await (await import('./polyself.js')).ugolemeffects(adtyp, damu);
        if (uhurt === 2) {
            if (grabbing && dist2(grabxy.x, grabxy.y, x, y) <= 2) damu *= 2;
            if (Upolyd()) u.mh = (u.mh | 0) - damu;
            else u.uhp = (u.uhp | 0) - damu;
            /* C: disp.botl = TRUE.  game.botl is the flag mattacku()'s
               per-attack `if (disp.botl) bot()` (mhitu.c:936) reads. */
            game.botl = true;
            game.disp = game.disp || {};
            game.disp.botl = true;
        }
        await monstseesu_ad(adtyp, uhurt !== 1);

        if ((u.uhp | 0) <= 0 || (Upolyd() && (u.mh | 0) <= 0)) {
            if (Upolyd()) {
                // C ref: explode.c:642 — a polymorphed hero whose mh runs out
                // reverts instead of dying.
                const { rehumanize } = await import('./polyself.js');
                await rehumanize();
            } else {
                // C ref: explode.c:640-668 — the killer string depends on who
                // set off the blast.  KILLED_BY_AN is 0 (hack.h:602); the old
                // port wrote 2 (NO_KILLER_PREFIX) here and dropped "Killed by".
                if (olet === MON_EXPLODE) {
                    /* explode.c:646 (fc75a55d8): an unseen blast is "explosion" */
                    const name = (generic ? str === 'explosion' : str !== game.killer?.name)
                        ? str : game.killer?.name || str;
                    game.killer = { name, format: 0 /* KILLED_BY_AN */ };
                } else if (olet === TRAP_EXPLODE) {
                    game.killer = { name: `caught ${uhim()}self in a ${str}`, format: 2 };
                } else if (type >= 0 && olet !== SCROLL_CLASS) {
                    game.killer = { name: `caught ${uhim()}self in ${uhis()} own ${str}`, format: 2 };
                } else {
                    const an = (/^tower of flame$/i.test(str) || /^fireball$/i.test(str));
                    game.killer = { name: str, format: an ? 0 : 1 };
                }
                // C ref: explode.c:667-671 — when the blast's own "You are
                // caught in the <str>!" was the last message printed, C appends
                // the pronoun form to that same topline; otherwise it names the
                // explosion again.  The port only ever emitted the second form,
                // so a gas-spore death read "The gas spore's explosion is
                // fatal." where C reads "...explosion!  It is fatal.".
                if (game.last_msg === PLNMSG_CAUGHT_IN_EXPLOSION
                    || game.last_msg === PLNMSG_TOWER_OF_FLAME)
                    await update_topl('It is fatal.');
                else
                    await update_topl(`The ${str} is fatal.`);
                // C ref: explode.c:674 `done((adtyp == AD_FIRE) ? BURNING
                // : DIED)`.  The port stopped at the message and clamped uhp to
                // 0, so the hero walked on with 0 HP and every later step
                // diverged; the whole end-of-game sequence (the wizard-mode
                // "Die?" query, the disclosure chain, "Save bones?") was never
                // reached.  u.uhp keeps C's negative value: bot() has not run
                // since the damage, so rows 22/23 still show the pre-blast
                // snapshot until done() redraws them.
                const { done } = await import('./end.js');
                await done(adtyp === AD_FIRE ? BURNING : DIED);
            }
        }
        const { exercise } = await import('./attrib.js');
        await exercise(A_STR, false);
    }
    if (shopdamage.value) {
        const { pay_for_damage } = await import('./shk.js');
        await pay_for_damage(adtyp === AD_FIRE ? 'burn away'
                            : adtyp === AD_COLD ? 'shatter'
                            : adtyp === AD_DISN ? 'disintegrate' : 'destroy', false);
    }

    // C ref: explode.c:687-694 "explosions are noisy" — wake_nearto(x, y,
    // max(dam*dam, 50)).  RNG-free, but it wakes sleeping monsters and a woken
    // monster picks different m_move moduli from here on.
    {
        const { wake_nearto } = await import('./mon.js');
        let noise = dam * dam;
        if (noise < 50) noise = 50;
        if (inside_engulfer) noise = Math.floor((noise + 3) / 4);
        await wake_nearto(x, y, noise);
    }
}

// C ref: hack.c uhim()/uhis().
function uhim() { return game.flags?.female ? 'her' : 'him'; }
function uhis() { return game.flags?.female ? 'her' : 'his'; }

// C ref: display.c unmap_invisible(x, y) — clear a remembered 'I' when the
// square is known to hold no monster.
function unmap_invisible_at(x, y) {
    const loc = game.level?.at?.(x, y);
    if (loc && loc.invisMon) {
        unmap_object(x, y);
        newsym(x, y);
    }
}

// ── scatter (explode.c:721) ────────────────────────────────────────────────
// Called when a drawbridge collapses (dbridge.c), a bag of holding blows up
// (pickup.c), a boulder is kicked apart or a tree is kicked (dokick.c) and by
// two trap arms (trap.c).  RNG per object: rnd(quan-1) for a stack split,
// rn2(10) for fracture, rn2(10) for destruction, rn2(N_DIRS) for the direction
// and rnd(force) for the range.
export async function scatter(sx, sy, blastforce, scflags, obj) {
    const { objects_at, splitobj, obj_extract_self, stackobj } = await import('./invent.js');
    const { place_object, objects, weight } = await import('./mkobj.js');
    const { breaks } = await import('./dothrow.js');
    const individual_object = !!obj;
    const schain = [];
    let farthest = 0, total = 0;
    // C ref: explode.c:745 — scattering from a costly shop square: snapshot the
    // shopkeeper's credit/debit so gold carried out can be reported afterwards.
    const { in_rooms: in_rooms_sc, shop_keeper: shop_keeper_sc } = await import('./shkroom.js');
    const SHK = await import('./shk.js');
    const shkp = shop_keeper_sc(in_rooms_sc(sx, sy, SHOPBASE)[0]);
    const shop_origin = !!shkp && SHK.costly_spot(sx, sy);
    let lostgoods = false;
    if (shop_origin) await SHK.credit_report(shkp, 0, true); /* baseline, without msgs */

    for (;;) {
        let otmp = individual_object ? obj : (objects_at(sx, sy)[0] || null);
        if (!otmp) break;
        // C ref: explode.c:743 — a punished hero's ball/chain on the scatter site.
        if (otmp === game.u?.uball || otmp === game.u?.uchain) {
            const waschain = (otmp === game.u.uchain);
            await update_topl('The chain shatters!');
            const { unpunish } = await import('./read.js');
            unpunish();
            if (waschain) continue;
        }
        if ((otmp.quan | 0) > 1) {
            const qtmp = rnd((otmp.quan | 0) - 1);
            otmp = splitobj(otmp, qtmp);
        } else {
            obj = null;                              /* all used */
        }
        obj_extract_self(otmp);
        let used_up = false;

        /* 9 in 10 chance of fracturing boulders or statues */
        if ((scflags & MAY_FRACTURE) !== 0
            && (otmp.otyp === BOULDER || otmp.otyp === STATUE) && rn2(10)) {
            if (otmp.otyp === BOULDER) {
                if (cansee(sx, sy)) await update_topl('The boulder breaks apart.');
                else await You_hear('stone breaking.');
                await (await import('./zap.js')).fracture_rock(otmp);
                place_object(otmp, sx, sy);
                const { sobj_at } = await import('./invent.js');
                const other = sobj_at(BOULDER, sx, sy);
                if (other) {
                    /* another boulder here, restack it to the top */
                    obj_extract_self(other);
                    place_object(other, sx, sy);
                }
            } else {
                const { t_at, deltrap } = await import('./trap.js');
                const strap = t_at(sx, sy);
                if (strap && strap.ttyp === STATUE_TRAP) deltrap(strap);
                if (cansee(sx, sy)) await update_topl('The statue crumbles.');
                else await You_hear('stone crumbling.');
                await (await import('./zap.js')).break_statue(otmp);
                place_object(otmp, sx, sy);
            }
            newsym(sx, sy);
            used_up = true;
        } else if ((scflags & MAY_DESTROY) !== 0
                   && (!rn2(10) || (objects?.[otmp.otyp]?.material === GLASS
                                    || otmp.otyp === EGG))) {
            if (await breaks(otmp, sx, sy)) used_up = true;
        }

        if (!used_up) {
            const tmpdir = rn2(N_DIRS);
            let tmp = blastforce - Math.floor((otmp.owt | 0) / 40);
            if (tmp < 1) tmp = 1;
            const stmp = {
                obj: otmp, ox: sx, oy: sy,
                dx: xdir[tmpdir], dy: ydir[tmpdir],
                range: rnd(tmp), stopped: false,
            };
            if (farthest < stmp.range) farthest = stmp.range;
            schain.push(stmp);
        }
        if (individual_object && !obj) break;
    }

    const { ohitmon, thitu } = await import('./monmove.js');
    const { dmgval } = await import('./uhitm.js');
    while (farthest-- > 0) {
        for (const stmp of schain) {
            if (!(stmp.range-- > 0) || stmp.stopped) continue;
            let bx = stmp.ox + stmp.dx, by = stmp.oy + stmp.dy;
            /* C ref: explode.c:843 -- scatter() walks the object with the global
               gb.bhitpos, so a bhit() beam that triggered it (zapping a drawbridge
               to rubble) resumes from wherever the last debris stopped */
            game.bhitpos = { x: bx, y: by };
            const loc = isok(bx, by) ? game.level?.at?.(bx, by) : null;
            const typ = loc ? loc.typ : 0 /* STONE */;
            if (!isok(bx, by)) {
                bx -= stmp.dx; by -= stmp.dy; stmp.stopped = true;
            } else if (!ZAP_POS(typ) || closed_door_at(bx, by)) {
                bx -= stmp.dx; by -= stmp.dy; stmp.stopped = true;
            } else {
                const mtmp = m_at(bx, by);
                if (mtmp) {
                    if (scflags & MAY_HITMON) {
                        stmp.range--;
                        if (await ohitmon(mtmp, stmp.obj, 1, false, bx, by, null)) {
                            stmp.obj = null; stmp.stopped = true;
                        }
                    }
                } else if (game.u && bx === game.u.ux && by === game.u.uy) {
                    if (scflags & MAY_HITYOU) {
                        const { nomul, stop_occupation } = await import('./hack.js');
                        if (game.multi) nomul(0);
                        const dam = dmgval(stmp.obj, game.u);
                        let hitvalu = 8 + (stmp.obj?.spe | 0);
                        if (((await import('./invent.js')).youmonst_data_pub()?.msize ?? 0) >= 3 /* bigmonst */)
                            hitvalu++;
                        const hitu = await thitu(hitvalu, Maybe_Half_Phys(dam), stmp.obj);
                        if (hitu) { stmp.range -= 3; await stop_occupation(); }
                    }
                }
            }
            game.bhitpos.x = bx; game.bhitpos.y = by;
            stmp.ox = bx; stmp.oy = by;
            if (IS_SINK(game.level?.at?.(bx, by)?.typ)) stmp.stopped = true;
        }
    }
    for (const stmp of schain) {
        const x = stmp.ox, y = stmp.oy;
        if (stmp.obj) {
            let obj_left_shop = false;
            if (x !== sx || y !== sy) {
                total += (stmp.obj.quan | 0);
                obj_left_shop = (shop_origin && !SHK.costly_spot(x, y));
            }
            // C ref: explode.c:897 — an object that lands in water/lava or on a
            // boulder-filling square is consumed by flooreffects() and not placed.
            const { flooreffects } = await import('./do.js');
            if (!await flooreffects(stmp.obj, x, y, 'land')) {
                /* C: strchr(u.urooms, *in_rooms(u.ux, u.uy, SHOPBASE)) is true
                   for the terminating NUL when the hero is not in a shop */
                const hero_shop = in_rooms_sc(game.u.ux, game.u.uy, SHOPBASE)[0] ?? 0;
                if (obj_left_shop && (hero_shop === 0 || (game.u.urooms || []).includes(hero_shop))) {
                    /* only gold is billed (explode.c:906-917) */
                    if (stmp.obj.otyp === GOLD_PIECE) {
                        await SHK.addtobill(stmp.obj, false, false, true);
                        lostgoods = true;
                    }
                }
                place_object(stmp.obj, x, y);
                stackobj(stmp.obj);
            }
        }
        newsym(x, y);
    }
    newsym(sx, sy);
    const mtmp = m_at(sx, sy);
    if (mtmp && mtmp.mtrapped) mtmp.mtrapped = 0;
    hooks.maybe_unhide_at?.(sx, sy);
    if (lostgoods) /* implies shop_origin and therefore shkp valid */
        await SHK.credit_report(shkp, 1, false);
    return total;
}

function closed_door_at(x, y) {
    const loc = game.level?.at?.(x, y);
    return loc?.typ === 23 /* DOOR */ && ((loc.doormask | 0) & (0x04 | 0x08)) !== 0;
}


// C ref: explode.c:962 splatter_burning_oil(x, y, diluted_oil).
// ZT_SPELL(ZT_FIRE) = 11.
export async function splatter_burning_oil(x, y, diluted_oil) {
    const dmg = d(diluted_oil ? 3 : 4, 4);
    await explode(x, y, 11, dmg, BURNING_OIL, EXPL_FIERY);
}

// C ref: explode.c:974 explode_oil(obj, x, y).
export async function explode_oil(obj, x, y) {
    const diluted_oil = !!obj?.odiluted;
    if (!obj?.lamplit) return;
    // end_burn(obj, TRUE) — extinguish before the blast can kill the hero.
    const { end_burn } = await import('./timeout.js');
    await end_burn(obj, true);
    obj.how_lost = 4 /* LOST_EXPLODING */;
    await splatter_burning_oil(x, y, diluted_oil);
}

// C ref: explode.c:987 adtyp_to_expltype(adtyp).
export function adtyp_to_expltype(adtyp) {
    switch (adtyp) {
    case AD_ELEC: case AD_SPEL: case AD_DREN: case AD_ENCH:
        return EXPL_MAGICAL;
    case AD_FIRE: return EXPL_FIERY;
    case AD_COLD: return EXPL_FROSTY;
    case AD_DRST: case AD_DRDX: case AD_DRCO: case AD_DISE:
    case AD_PEST: case AD_PHYS:
        return EXPL_NOXIOUS;
    default: return EXPL_FIERY;
    }
}

// C ref: explode.c:1019 mon_explodes(mon, mattk) — roll the blast damage, kill
// the exploder if it is not already dead, name the killer and detonate.
// mattk is a [aatyp, adtyp, damn, damd] row from js/monattk_data.js.
export async function mon_explodes(mon, mattk) {
    const adtyp = mattk?.[1] | 0;
    const damn = mattk?.[2] | 0, damd = mattk?.[3] | 0;
    let dmg;
    if (damn) dmg = d(damn, damd);
    else if (damd) dmg = d((mdata(mon)?.mlevel | 0) + 1, damd);
    else dmg = 0;

    let type;
    if (adtyp === AD_PHYS) type = PHYS_EXPL_TYPE;
    else if (adtyp >= AD_MAGM && adtyp <= AD_SPC2) type = -((adtyp - 1) + 20);
    else return;                            /* impossible("unknown type") */
    const { monster_by_pmidx, pmname_of_pmidx } = await import('./makemon.js');
    const base = monster_by_pmidx(mon.cham ?? -1);
    const altform = base && is_shapeshifter_flag(base) ? mon.data?.pmidx : null;

    // C: "Kill it now so it won't appear to be caught in its own explosion."
    // The AT_BOOM-on-death caller (xkilled -> corpse_chance) arrives with the
    // exploder already dead and detached, so this is a no-op there; explmu()
    // and explmm() arrive with it alive.
    if (!DEADMONSTER(mon)) {
        const { mon_kill_leaving } = await import('./monmove.js');
        await mon_kill_leaving(mon, true);
    }

    const { mon_pmname } = await import('./uhitm.js');
    const nm = mon_pmname(mon) || 'monster';
    const killname = altform != null && is_shapeshifter_flag(mon.data)
        ? `explosion of ${an(nm)} morphed into ${an(pmname_of_pmidx(altform, mon.female ? 1 : 0))}`
        : `${s_suffix(nm)} explosion`;
    const savedKiller = game.killer;
    game.killer = { name: killname, format: 0 /* KILLED_BY_AN */ };

    await explode(mon.mx, mon.my, type, dmg, MON_EXPLODE, adtyp_to_expltype(adtyp));

    // C: reset killer (svk.killer.name[0] = '\0') unless the blast was fatal.
    if ((game.u?.uhp | 0) > 0) game.killer = savedKiller;
}
