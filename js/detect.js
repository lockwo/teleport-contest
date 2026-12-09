// detect.js — magic detection / search helpers.
// C ref: detect.c.  Ports findit() (secret-door-detection wand / detect-unseen
// spell), which scans the area around the hero for hidden doors, corridors,
// traps and monsters, reveals them, and reports what (if anything) was found.

import { FOOT, TOE, NOSE, mimic_obj_corpsenm } from './const.js';
import { body_part } from './polyself.js';
import { makeplural } from './plural.js';
import { game } from './gstate.js';
import { pline, newsym, terrain_background_glyph, show_glyph_cell,
         object_glyph, corr_glyph_cell, vobj_at, trap_glyph, engraving_glyph, bg_attr, obj_is_piletop, obj_is_generic, Deaf_hero, map_object as display_map_object, You_see, You_feel } from './display.js';
import { engr_at } from './engrave.js';
import { visible_region_at } from './region.js';
import { couldsee } from './vision.js';
import { exercise } from './attrib.js';
import { COLNO, ROWNO, BOLT_LIM, SDOOR, SCORR, DOOR, CORR, A_WIS, IS_FURNITURE,
         STONE, W_NONDIGGABLE, W_NONPASSWALL, ROOMOFFSET,
         Is_rogue_level, Is_waterlevel, Is_airlevel } from './const.js';
import { room_discovered } from './dungeon.js';
import { update_lastseentyp, under_water, under_ground } from './display.js';
import { disp_cell_color, cmap_to_glyph, trap_to_glyph, engraving_to_glyph, seen_obj_to_glyph,
         back_to_glyph as terrain_glyph_num, GLYPH_NOTHING } from './display.js';
import { BOULDER, COIN_CLASS, GOLD_PIECE, objects } from './mkobj.js';
import { NATIVE_OBJECT_COUNT } from './mkobj.js';
import { NO_COLOR, CLR_WHITE, ATR_INVERSE } from './terminal.js';
import { rnd } from './rng.js';

// Additional imports used only by the translated block at the end of this file.
import { m_at, docrt, cls, covers_objects, map_invisible, unmap_object,
         terrain_glyph, see_monsters, update_topl, flush_screen,
         Hallucination_u, impossible, warning_of, display_nhwindow_message, female_attr,
         flash_cell_at, mon_to_glyph_cell } from './display.js';
import { Blind, cansee, unblock_point, recalc_block_point, do_clear_area_async } from './vision.js';
import { TER_DETECT, TER_MAP, TER_TRP, TER_OBJ, TER_MON, TER_FULL, SVALL,
         COULD_SEE, IN_SIGHT, I_SPECIAL, isok, IS_DOOR, ROOM,
         D_NODOOR, D_BROKEN, D_ISOPEN, D_CLOSED, D_LOCKED, D_TRAPPED,
         BEAR_TRAP, STATUE_TRAP, TRAPPED_DOOR, TRAPPED_CHEST, STAIRS, LADDER,
         FOUNTAIN, THRONE, SINK, ALTAR, GRAVE,
         IS_WALL as IS_WALL_D } from './const.js';
import { MAXOCLASSES, POTION_CLASS, FOOD_CLASS, ROCK_CLASS, CHEST, LARGE_BOX,
         STRANGE_OBJECT } from './mkobj.js';
import { is_lockbox_otyp } from './mkobj.js';
import { rn2 } from './rng.js';
import { NUMMONS } from './disprng.js';
import { random_monster as random_monster_disp,
         random_object as random_object_disp } from './disprng.js';
import { observe_object } from './o_init.js';
import { monster_by_pmidx } from './makemon.js';
import { depth } from './hacklib.js';
import { S_corr, S_room, S_darkroom, S_litcorr, S_stone, S_vwall, S_ndoor,
         S_vodoor, S_vcdoor, S_upstair, S_upladder, S_fountain, S_throne,
         S_sink, S_altar, S_grave, defsyms, def_oc_syms, def_monsyms, S_GHOST,
         MAXPCHARS, MAXMCLASSES, DEF_MIMIC, DEF_MIMIC_DEF, SYM_OFF_X, gs } from './symbols.js';
import { SYM_BOULDER, OBJ_FLOOR, BURIED_TOO, CONTAINED_TOO } from './const.js';
import { the, The } from './objnam.js';
import { M_AP_TYPE, M_AP_FURNITURE, M_AP_OBJECT } from './const.js';
import { get_obj_location } from './light.js';

// objclass.h obj_material_types GOLD == 15 (the blessed-scroll "any gold
// object" scan, o_material(obj, GOLD)).
const GOLD_MATERIAL = 15;

// C ref: detect.c:19 FOUND_FLASH_COUNT, and the GLYPH_INVISIBLE marker cell.
const FOUND_FLASH_COUNT = 6;
const INVISIBLE_CELL = { ch: 'I', color: NO_COLOR, dec: false };

// C ref: detect.c findone(zx, zy, whatfound) — reveal a single hidden feature
// at (zx,zy): secret door/corridor, trap, trapped door, trapped chest, hidden
// or unseen monster, flashing each find with flash_glyph_at().
async function findone(zx, zy, found) {
    const { canspotmon, seemimicLocal } = await import('./uhitm.js');
    const { is_hider_flag, hides_under_flag } = await import('./monflags_data.js');
    const lev = game.level?.at(zx, zy);
    if (!lev) return;
    const ttmp = d_t_at(zx, zy);
    let mtmp = m_at(zx, zy);
    if (mtmp && (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)))
        mtmp = null;
    found.ft_cc = { x: zx, y: zy }; /* needed by detect_obj_traps() */

    if (lev.typ === SDOOR) {
        /* S_hcdoor / S_vcdoor */
        await flash_cell_at(zx, zy, terrain_glyph({ typ: DOOR, doormask: D_CLOSED,
                                                    horizontal: lev.horizontal }, zx, zy),
                            FOUND_FLASH_COUNT);
        cvt_sdoor_to_door(lev); /* set lev->typ = DOOR */
        recalc_block_point(zx, zy);
        magic_map_background(zx, zy, 0);
        foundone(zx, zy, { kind: 'cmap' });
        found.num_sdoors++;
    } else if (lev.typ === SCORR) {
        await flash_cell_at(zx, zy, corr_glyph_cell(false), FOUND_FLASH_COUNT);
        lev.typ = CORR;
        unblock_point(zx, zy);
        magic_map_background(zx, zy, 0);
        foundone(zx, zy, { kind: 'cmap' });
        found.num_scorrs++;
    }

    if (ttmp && !ttmp.tseen
        /* [shouldn't successful 'find' reveal and activate statue traps?] */
        && ttmp.ttyp !== STATUE_TRAP) {
        await flash_cell_at(zx, zy, trap_glyph(ttmp), FOUND_FLASH_COUNT);
        ttmp.tseen = 1;
        sense_trap(ttmp, zx, zy, 0); /* handles Hallucination */
        foundone(zx, zy, { kind: 'cmap' }); /* trap_to_glyph(): a cmap glyph */
        found.num_traps++;
    }
    if (lev.typ === DOOR && ((lev.doormask | 0) & (D_CLOSED | D_LOCKED))
        && ((lev.doormask | 0) & D_TRAPPED) !== 0) { /* closed_door() */
        dummytrap.ttyp = TRAPPED_DOOR;
        dummytrap.tx = zx; dummytrap.ty = zy;
        await flash_cell_at(zx, zy, trap_glyph(dummytrap), FOUND_FLASH_COUNT);
        dummytrap.tseen = 1;
        sense_trap(dummytrap, zx, zy, 0); /* handles Hallucination */
        foundone(zx, zy, { kind: 'cmap' }); /* trap_to_glyph(): a cmap glyph */
        found.num_traps++;
    }
    /* trapped chests */
    await detect_obj_traps(d_buriedobjs(), true, 0, found);
    await detect_obj_traps(d_fobj(), true, 0, found);
    if (mtmp)
        await detect_obj_traps(mtmp.minvent || [], true, 0, found);
    if (d_u_at(zx, zy))
        await detect_obj_traps(game.invent || [], true, 0, found);

    if (mtmp && (!canspotmon(mtmp) || mtmp.mundetected || mtmp.m_ap_type)) {
        if (mtmp.m_ap_type) {
            await flash_cell_at(zx, zy, mon_to_glyph_cell(mtmp), FOUND_FLASH_COUNT);
            seemimicLocal(mtmp);
            found.num_mons++;
        } else if (mtmp.mundetected && (is_hider_flag(mtmp.data)
                                        || hides_under_flag(mtmp.data)
                                        || mtmp.data?.mcls === 57 /* S_EEL */)) {
            /* the flash ends with the remembered glyph drawn; the newsym()
               below is a no-op for a far square while submerged */
            await flash_cell_at(zx, zy, mon_to_glyph_cell(mtmp), FOUND_FLASH_COUNT);
            mtmp.mundetected = 0;
            newsym(zx, zy);
            found.num_mons++;
        }
        if (!lev.invisMon) {
            if (!canspotmon(mtmp)) {
                await flash_cell_at(zx, zy, INVISIBLE_CELL, FOUND_FLASH_COUNT);
                map_invisible(zx, zy);
                found.num_invis++;
            }
        } else {
            found.num_kept_invis++;
        }
    } else if (lev.invisMon) { /* unmap_invisible() */
        unmap_object(zx, zy);
        newsym(zx, zy);
        /* flash the invisible monster glyph because it is already gone; the
           flash ends on levl[][].glyph with no newsym(), so it overrides a
           gas-cloud glyph newsym() drew */
        await flash_cell_at(zx, zy, INVISIBLE_CELL, FOUND_FLASH_COUNT);
        found.num_cleared_invis++;
    }
}

// C ref: detect.c findit — reveal nearby hidden things and report.  Returns
// the count found.
export async function findit() {
    if (game.u?.uswallow) return 0;

    const found = { num_sdoors: 0, num_scorrs: 0, num_traps: 0, num_mons: 0,
                    num_invis: 0, num_kept_invis: 0, num_cleared_invis: 0,
                    ft_cc: { x: 0, y: 0 } };
    await do_clear_area_async(game.u.ux, game.u.uy, BOLT_LIM,
                              (x, y) => findone(x, y, found), detect_override_vision());

    /* count that controls "reveal" punctuation; 0..4 */
    const k = (found.num_sdoors ? 1 : 0) + (found.num_scorrs ? 1 : 0)
            + (found.num_traps ? 1 : 0) + (found.num_mons ? 1 : 0);
    let buf = '';
    let num = 0;
    if (found.num_sdoors) {
        buf += found.num_sdoors > 1 ? `${found.num_sdoors} secret doors` : 'a secret door';
        num += found.num_sdoors;
    }
    if (found.num_scorrs) {
        if (buf) buf += (k === 2) ? ' and ' : ', ';
        buf += found.num_scorrs > 1 ? `${found.num_scorrs} secret corridors` : 'a secret corridor';
        num += found.num_scorrs;
    }
    if (found.num_traps) {
        if (buf) buf += (k === 3 && !found.num_mons) ? ', and ' : (k === 2) ? ' and ' : ', ';
        buf += found.num_traps > 1 ? `${found.num_traps} traps` : 'a trap';
        num += found.num_traps;
    }
    if (found.num_mons) {
        if (buf) buf += (k > 2) ? ', and ' : ' and ';
        buf += found.num_mons > 1 ? `${found.num_mons} hidden monsters` : 'a hidden monster';
        num += found.num_mons;
    }
    if (buf)
        await pline(`You reveal ${buf}!`);

    if (found.num_invis) {
        if (found.num_invis > 1)
            buf = `${found.num_invis}${found.num_kept_invis ? ' other' : ''} unseen monsters`;
        else
            buf = `${found.num_kept_invis ? 'another' : 'an'} unseen monster`;
        await pline(`You detect ${buf}!`);
        num += found.num_invis;
    }

    if (found.num_cleared_invis) {
        /* at least 1 "remembered, unseen monster" marker has been removed */
        if (!num)
            await You_feel(`${found.num_kept_invis ? 'somewhat ' : ''}less paranoid.`);
        num += found.num_cleared_invis;
    }
    /* note: num_kept_invis is not included in the final result */

    if (!num)
        await pline("You don't find anything.");

    return num;
}

// C ref: detect.c show_map_spot: furniture, known traps and engravings take
// precedence over previously displayed objects and traps during mapping.
export async function show_map_spot(x, y, cnf) {
    if (cnf && rn2(7)) return;
    const lev = game.level?.at(x, y);
    if (!lev) return;
    const oldglyph = glyph_at(x, y);
    const oldnum = lev.glyph;
    const oldTtyp = lev.mapped_trap_ttyp;   /* magic_map_background() clears it; a restored trap glyph keeps its type */
    // C: `lev->glyph = oldglyph` restores the glyph NUMBER, so a generic
    // (gray, dknown==0) potion/book stays generic and see_nearby_objects()
    // still recognises it.  disp_color is the has_color()-suppressed colour
    // (CLR_GRAY -> NO_COLOR), so carry the remembered glyph's raw colour.
    const oldrg = lev.remembered_glyph;
    // C's oldglyph is glyph_at() (the displayed gbuf glyph), so a pile-top
    // object glyph comes back as a pile: hilite_pile's inverse survives.
    const oldcell = {
        ch: lev.disp_ch, color: disp_cell_color(lev), dec: lev.disp_decgfx,
        memColor: (oldrg && oldrg.ch === lev.disp_ch) ? oldrg.color : undefined,
        pile: lev.disp_pile ?? oldrg?.pile, attr: lev.disp_attr | 0, bwEngr: oldrg?.bwEngr,
        female: oldrg?.female, corpsenm: oldrg?.corpsenm, hallucotyp: oldrg?.hallucotyp,
    };
    lev.seenv = 0xff;
    if (lev.typ === SCORR) {
        lev.typ = CORR;
        unblock_point(x, y);
    }

    // C ref: detect.c show_map_spot — force the real background and newsym()
    // it FIRST (magic_map_background() only overwrites an unexplored or
    // bare-terrain remembered glyph, so an object/trap/invisible-monster
    // glyph already there survives this step untouched).  THEN, if the spot
    // isn't furniture, let a known trap/engraving/previously-shown object win
    // LAST, overwriting whatever newsym() just drew — including a live
    // monster standing on it (seed4500 step 1241 shows the giant spider's
    // web, not the spider).  So during mapping, furniture > traps > objects,
    // the OPPOSITE of normal vision's object > trap priority.  Getting this
    // ordering backwards (background LAST) let newsym()'s normal object>trap
    // priority re-show a stale remembered object pile over a freshly
    // "#wizmap"-revealed trap underneath it (seed4500 step 789's arrow trap
    // at a square also piled with a corpse/boulder/weapon).
    if (game.level?.flags?.hero_memory) {
        magic_map_background(x, y, 0);
        newsym(x, y);
    } else {
        magic_map_background(x, y, 1);
    }
    if (!IS_FURNITURE(lev.typ)) {
        const t = (game.level?.traps || []).find((tr) => tr.tx === x && tr.ty === y);
        const ep = engr_at(x, y);
        if (t && t.tseen) {
            map_trap(t, 1);
        } else if (ep && !cnf) {                  /* C: `ep != 0 && !cnf` */
            /* C map_engraving(ep, 1) sets only the glyph, never ep->erevealed */
            const g = engraving_glyph(lev);
            if (game.level?.flags?.hero_memory) {
                lev.invisMon = false; /* levl[x][y].glyph replaced: a remembered 'I' is gone */
                lev.glyph = engraving_to_glyph(ep);
                lev.remembered_glyph = { ch: g.ch, color: g.color, decgfx: g.dec,
                                         bwEngr: g.bwEngr };
            }
            show_glyph_cell(x, y, g.ch, g.color, g.dec, bg_attr(g));
        } else if (glyph_is_trap(oldglyph) || glyph_is_object(oldglyph)) {
            if (game.level?.flags?.hero_memory) {
                lev.invisMon = false;
                if (glyph_is_trap(oldglyph) && oldTtyp) lev.mapped_trap_ttyp = oldTtyp;
                lev.glyph = oldnum;
                lev.remembered_glyph = {
                    ch: oldcell.ch, color: oldcell.memColor ?? oldcell.color, decgfx: oldcell.dec,
                    pile: !!oldcell.pile, bwEngr: !!oldcell.bwEngr, female: !!oldcell.female,
                    objotyp: glyph_is_object(oldglyph) ? oldglyph.otyp : undefined,
                    corpsenm: oldcell.corpsenm, hallucotyp: oldcell.hallucotyp,
                };
            }
            show_glyph_cell(x, y, oldcell.ch, oldcell.color, oldcell.dec, oldcell.attr, false, false, !!oldcell.pile);
        }
    }
    // C ref: detect.c:1416 — "possibly update #overview".  Magic mapping learns
    // every room on the level, which is how #overview names a shop the hero
    // never walked into.  C's guard is `!cnf && lev->roomno >= ROOMOFFSET`.
    if (!cnf && (lev.roomno ?? 0) >= ROOMOFFSET)
        await room_discovered(lev.roomno - ROOMOFFSET);
}

// C ref: detect.c do_mapping — reveal the whole level into hero memory, then
// exercise Wisdom (rn2(19) via exercise).
export async function do_mapping() {
    // C ref: detect.c do_mapping() — `show_map_spot(zx, zy, Confusion)`, x outer.
    const cnf = d_Confusion();
    const unconstrained = unconstrain_map();
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++)
            await show_map_spot(x, y, cnf);
    if (!game.level?.flags?.hero_memory || unconstrained) {
        await flush_screen(1);                      /* flush temp screen */
        /* browse_map() instead of display_nhwindow(WIN_MAP, TRUE) */
        await browse_map(TER_DETECT | TER_MAP | TER_TRP | TER_OBJ,
                         'anything of interest');
        await map_redisplay();                      /* reconstrain_map() + docrt() */
    } else {
        reconstrain_map();
    }
    exercise(A_WIS, true);
}

// C ref: detect.c gold_detect(sobj) — the scroll/spell of gold detection.
// Returns TRUE when nothing was detected (strange_feeling() has already used
// the detector up, C `return 1`); FALSE when the gold map (or the "gold
// between your feet" note) was shown.  Sets game.known (gk.known) like C.
export async function gold_detect(sobj) {
    const u = game.u;
    const blessed = !!sobj?.blessed;
    const PM_GOLD_GOLEM_D = 252;                    /* monst.h */
    // gk.known = stale = clear_stale_map(COIN_CLASS, blessed ? GOLD : 0)
    const stale = clear_stale_map(COIN_CLASS, blessed ? GOLD_MATERIAL : 0);
    game.known = stale;
    let steedgold = false;
    let outgoldmap = false;

    // look for gold carried by monsters (might be in a container)
    for (const mtmp of d_fmon()) {
        if (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)) continue;
        if (findgold(mtmp.minvent) || mtmp.data?.pmidx === PM_GOLD_GOLEM_D) {
            if (mtmp === u.usteed) {
                steedgold = true;
            } else {
                game.known = true;
                outgoldmap = true;                  /* skip further searching */
                break;
            }
        } else {
            for (const obj of (mtmp.minvent || []))
                if ((blessed && o_material(obj, GOLD_MATERIAL)) || o_in(obj, COIN_CLASS)) {
                    if (mtmp === u.usteed) {
                        steedgold = true;
                    } else {
                        game.known = true;
                        outgoldmap = true;
                        break;
                    }
                }
            if (outgoldmap) break;
        }
    }

    // look for gold objects
    if (!outgoldmap) {
        for (const obj of d_fobj()) {
            if (blessed && o_material(obj, GOLD_MATERIAL)) {
                game.known = true;
                if (obj.ox !== u.ux || obj.oy !== u.uy) { outgoldmap = true; break; }
            } else if (o_in(obj, COIN_CLASS)) {
                game.known = true;
                if (obj.ox !== u.ux || obj.oy !== u.uy) { outgoldmap = true; break; }
            }
        }
    }

    if (!outgoldmap) {
        if (!game.known) {
            // no gold found on floor or monster's inventory; adjust message if
            // you have gold in your inventory
            let buf;
            const shk = await import('./shk.js');
            if (u.Upolyd && u.umonnum === PM_GOLD_GOLEM_D) {
                const { currency } = await import('./invent.js');
                buf = `You feel like a million ${currency(2)}!`;
            } else if (shk.money_cnt_invent() || shk.hidden_gold(true)) {
                buf = 'You feel worried about your future financial situation.';
            } else if (steedgold) {
                const { x_monnam } = await import('./uhitm.js');
                const { s_suffix } = await import('./hacklib.js');
                const { ARTICLE_YOUR, ARTICLE_THE, SUPPRESS_SADDLE } = await import('./const.js');
                buf = `You feel interested in ${s_suffix(x_monnam(u.usteed,
                    u.usteed.mtame ? ARTICLE_YOUR : ARTICLE_THE, null, SUPPRESS_SADDLE, false))} financial situation.`;
            } else {
                buf = 'You feel materially poor.';
            }
            await strange_feeling(sobj, buf);
            return true;
        }
        // only under me - no separate display required
        if (stale) await docrt();
        await update_topl(`You notice some gold between your ${makeplural(body_part(FOOT))}.`);
        return false;
    }

    await display_nhwindow_message();
    await cls();
    unconstrain_map();
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++)
            show_glyph_cell(x, y, ' ', NO_COLOR, false);
    // Discover gold locations.
    let ugold = false;
    const ter_typ0 = TER_DETECT | TER_OBJ;
    let ter_typ = ter_typ0;
    for (const obj of d_fobj()) {
        let temp = null;
        if (blessed && (temp = o_material(obj, GOLD_MATERIAL))) {
            if (temp !== obj) { temp.ox = obj.ox; temp.oy = obj.oy; }
            map_object(temp, true);
        } else if ((temp = o_in(obj, COIN_CLASS))) {
            if (temp !== obj) { temp.ox = obj.ox; temp.oy = obj.oy; }
            map_object(temp, true);
        }
        if (temp && d_u_at(temp.ox, temp.oy)) ugold = true;
    }
    for (const mtmp of d_fmon()) {
        if (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)) continue;
        let temp = null;
        if (findgold(mtmp.minvent) || mtmp.data?.pmidx === PM_GOLD_GOLEM_D) {
            const gold = { otyp: GOLD_PIECE, oclass: COIN_CLASS, quan: rnd(10),
                           ox: mtmp.mx, oy: mtmp.my };   /* usually more than 1 */
            map_object(gold, true);
            temp = gold;
        } else {
            for (const obj of (mtmp.minvent || [])) {
                if (blessed && (temp = o_material(obj, GOLD_MATERIAL))) {
                    temp.ox = mtmp.mx; temp.oy = mtmp.my;
                    map_object(temp, true);
                    break;
                } else if ((temp = o_in(obj, COIN_CLASS))) {
                    temp.ox = mtmp.mx; temp.oy = mtmp.my;
                    map_object(temp, true);
                    break;
                }
            }
        }
        if (temp && d_u_at(temp.ox, temp.oy)) ugold = true;
    }
    if (!ugold) {
        newsym(u.ux, u.uy);
        ter_typ |= TER_MON;                         /* so autodescribe will recognize hero */
    }
    await flush_screen(1);
    await You_feel('very greedy, and sense gold!');
    exercise(A_WIS, true);

    await browse_map(ter_typ, 'gold');

    await map_redisplay();
    return false;
}

// C ref: detect.c skip_premap_detect — a STONE cell flagged nondiggable or
// nonpasswall is outside the special level's own map footprint (the rest
// of the level, solidified at finalize); premap_detect leaves it unmapped.
function skip_premap_detect(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return true;
    return loc.typ === STONE
        && ((loc.wall_info || 0) & (W_NONDIGGABLE | W_NONPASSWALL)) !== 0;
}

// C ref: detect.c premap_detect() — used by splev_initlev() when a special
// level (Sokoban) sets the "premapped" level flag.  Maps every reachable
// cell's background (terrain + a boulder object, if any) into hero memory,
// and marks every trap on the level tseen.  No RNG.
export function premap_detect() {
    for (let x = 1; x < COLNO; x++) {
        for (let y = 0; y < ROWNO; y++) {
            if (skip_premap_detect(x, y)) continue;
            const loc = game.level?.at(x, y);
            if (!loc) continue;
            loc.seenv = 0xff; // SVALL
            loc.waslit = true;
            if (loc.typ === SDOOR)
                loc.wall_info = 0; /* C ref: detect.c:2146 (see rm.h for explanation) */
            const bg = terrain_background_glyph(loc, x, y);
            loc.glyph = terrain_glyph_num(x, y);
            loc.remembered_glyph = { ch: bg.ch, color: bg.color, decgfx: bg.dec, wall: !!bg.wall, bars: !!bg.bars };
            const obj = vobj_at(x, y);
            /* C: map_object(obj, 1) -- a hallucinating hero memorises a random
               object glyph (display RNG), not the boulder. */
            if (obj && obj.otyp === BOULDER) display_map_object(obj, true);
        }
    }
    for (const trap of game.level?.traps || []) {
        trap.tseen = true;
        const loc = game.level?.at(trap.tx, trap.ty);
        if (!loc || skip_premap_detect(trap.tx, trap.ty)) continue;
        const tg = trap_glyph(trap);
        loc.glyph = trap_to_glyph(trap);
        loc.remembered_glyph = { ch: tg.ch, color: tg.color, decgfx: tg.dec };
    }
}

// ===========================================================================
// detect.c, remainder.
//
// STATUS: INERT.  Nothing below this banner is called from any existing code
// path in js/; each function is a faithful translation waiting for its call
// site to be wired one at a time.
//
// Two model gaps the block has to bridge:
//
//  * GLYPHS.  C keeps one integer glyph per cell (gbuf[][] live,
//    levl[][].glyph remembered) and answers glyph_is_object() /
//    glyph_is_trap() / glyph_to_obj() by range test.  This port keeps
//    {ch,color,decgfx} descriptors (loc.disp_* live, loc.remembered_glyph
//    remembered) with no kind tag, so glyph_at() below recovers the kind by
//    asking which of the cell's possible glyph producers drew the character
//    that is actually on screen — the technique js/hack.js already uses for
//    farlook and do_look_all.  map_trap() additionally stamps
//    loc.mapped_trap_ttyp, because a trapped-chest / trapped-door glyph
//    belongs to no gf.ftrap entry and t_at() cannot find it.
//
//  * RNG STREAM.  map_monst()'s Hallucination arm draws off
//    rn2_on_display_rng (display.h newsym_rn2 is that stream, the separate
//    isaac64 in js/disprng.js), but sense_trap() passes plain `rn2` to
//    random_object()/random_monster(), so ITS hallucinated glyph comes off the
//    CORE stream.  js/disprng.js's random_object/random_monster helpers are
//    hardwired to the display stream, hence the core-stream copies below.
//    Getting this backwards is invisible in the recorded core RNG trace.

/* obj.h:334-340 */
function d_Has_contents(o) { return !!(o && Array.isArray(o.cobj) && o.cobj.length); }
function d_cobj(o) { return d_Has_contents(o) ? o.cobj : []; }
function d_Is_box(o) { return !!o && is_lockbox_otyp(o.otyp); }
function d_SchroedingersBox(o) { return !!o && o.otyp === LARGE_BOX && o.spe === 1; }

/* monst.h:214 */
function d_DEADMONSTER(m) { return (m?.mhp ?? 1) < 1; }

// C ref: rm.h fmon / svl.level.objects[][] / svl.level.buriedobjlist.  This
// port keeps floor objects in ONE flat array with .ox/.oy/.where (see
// js/do.js:628 for why js/invent.js's grid-indexing sobj_at() answers null),
// and buried objects in `buriedobjlist`.
// C walks the fmon chain newest-first (makemon prepends); level.monsters is creation-ordered.
// Order is observable: object_detect()'s monster loop `break`s at the first gold carrier.
function d_fmon() { return (game.level?.monsters || []).slice().reverse(); }
// C ref: place_object() prepends to fobj (`otmp->nobj = fobj; fobj = otmp`), so
// C walks the floor chain newest-first.  The flat store appends; reverse it so
// walks that let the LAST mapped object win (food_detect) match C.
function d_fobj() {
    return (game.level?.objects || []).filter((o) => o.where === OBJ_FLOOR).reverse();
}
function d_objs_at(x, y) {
    // place_object() appends to the flat store, while C prepends each object
    // to levl[x][y]'s nexthere chain.  Expose C's pile-head-first order to
    // detection: the first mapped object is what the tty leaves visible.
    return (game.level?.objects || []).filter(
        (o) => o.where === OBJ_FLOOR && o.ox === x && o.oy === y).reverse();
}
function d_OBJ_AT(x, y) { return d_objs_at(x, y).length > 0; }
function d_buriedobjs() {
    return game.level?.buriedobjlist || [];
}
function d_sobj_at(otyp, x, y) {
    for (const o of d_objs_at(x, y)) if (o.otyp === otyp) return o;
    return null;
}
/* trap.c t_at(x,y) */
function d_t_at(x, y) {
    for (const t of (game.level?.traps || [])) if (t.tx === x && t.ty === y) return t;
    return null;
}
/* you.h:558,562 + hack.h distu */
function d_u_at(x, y) { return x === game.u?.ux && y === game.u?.uy; }
function d_distu(x, y) {
    const dx = x - (game.u?.ux ?? 0), dy = y - (game.u?.uy ?? 0);
    return dx * dx + dy * dy;
}
import { attacktype_fordmg } from './monattk_data.js';
/* mondata.h digests(ptr) == attacktype_fordmg(ptr, AT_ENGL, AD_DGST) */
function d_digests(ptr) {
    return attacktype_fordmg(ptr, 11 /* AT_ENGL */, 26 /* AD_DGST */);
}
/* hack.h Confusion — mirrors js/allmain.js:1414. */
function d_Confusion() { return !!(game.u?.uconf || game.u?.HConfusion); }
/* pline.c Norep() — vpline() drops a line identical to gp.prevmsg, the last
   INDIVIDUAL message (game._prevmsg), not the concatenated top row. */
async function d_Norep(msg) {
    if (game._prevmsg === msg) return;
    await update_topl(msg);
}

// C ref: display.h random_monster(rng)/random_object(rng) with rng == rn2, the
// CORE stream (sense_trap's callers).  js/disprng.js's same-named helpers are
// bound to rn2_on_display_rng and must NOT be used here.
const D_FIRST_OBJECT = 18;                 /* objects.h MARKER(FIRST_OBJECT) */
function d_random_monster_core() { return rn2(NUMMONS); }
function d_random_object_core() {
    return rn2(NATIVE_OBJECT_COUNT - D_FIRST_OBJECT) + D_FIRST_OBJECT;
}

// C ref: detect.c:49 `static struct trap dummytrap` — reused by every caller
// that needs to draw a trap glyph for a trapped door or chest, neither of
// which is part of the gf.ftrap chain.
const dummytrap = { tx: 0, ty: 0, ttyp: 0, tseen: 0 };

// C ref: detect.c:64 `#define ALL_CLASSES (MAXOCLASSES + 1)` — clear_stale_map's
// wildcard class.
const ALL_CLASSES = MAXOCLASSES + 1;

// ── display.c primitives this port has no named equivalent for ─────────────

// C ref: display.h glyph_at(x,y) — the DISPLAYED glyph.  Returned as a tagged
// descriptor (see the banner) rather than an int; `kind` is one of
// 'monster' | 'object' | 'trap' | 'invisible' | 'cmap' | 'unexplored'.
export function glyph_at(x, y, remembered = false) {
    const loc = game.level?.at(x, y);
    if (!loc) return { kind: 'unexplored', x, y };
    // `remembered` answers C's levl[x][y].glyph (what the hero remembers) rather
    // than the DISPLAYED gbuf glyph: a monster standing on the square is drawn
    // but never remembered, so it must not read as the square's memory.
    const sym = remembered ? (loc.remembered_glyph?.ch ?? ' ')
                           : ((loc.disp_ch != null) ? loc.disp_ch : ' ');
    if (loc.invisMon && sym === 'I') return { kind: 'invisible', x, y };
    /* C ref: display.h statue_to_glyph(): a hallucinated statue is DISPLAYED as a
       random monster glyph, so glyph_at() reports glyph_is_monster() although no
       monster stands there (display.js show_bg_glyph records it in disp_hstatue). */
    if (!remembered && loc.disp_hstatue && !m_at(x, y))
        return { kind: 'monster', mon: null, x, y };
    /* C ref: display.c glyph_at() is gbuf: a cell showing an object glyph is one
       even when level.flags.hero_memory is off and nothing was remembered. */
    if (!remembered && loc.disp_objotyp && sym !== ' ')
        return { kind: 'object', obj: null, otyp: loc.disp_objotyp, x, y };
    if (!remembered && d_u_at(x, y)) {
        // The hero's square reads as the hero unless something else was drawn
        // over it (object_detect() maps a pile onto the hero's own spot and
        // C's glyph_at() then reports that object glyph, detect.c:772).
        const here = vobj_at(x, y);
        const og = here && !covers_objects(loc) ? object_glyph(here) : null;
        // A ridden steed is not on the map: its carried objects (the saddle) are mapped at the hero's square
        // by object_detect()'s monster-inventory pass, so they count as drawn-over too.
        const steed = game.u?.usteed;
        const steed_obj_drawn = !!steed && sym !== (steed.data?.mlet ?? '@')
            && (steed.minvent || []).some((o) => object_glyph(o)?.ch === sym);
        // While Hallucinating, map_object() draws a random object glyph there,
        // which no real object's glyph need match: still glyph_is_object().
        if (loc.disp_hallucobj)
            return { kind: 'object', obj: null, otyp: loc.disp_hallucobj, x, y };
        if (!(og && sym !== '@' && og.ch === sym) && !steed_obj_drawn)
            return { kind: 'monster', mon: null, isyou: true, x, y };
    }
    const mon = remembered ? null : m_at(x, y);
    // C ref: display.c glyph_at() just returns gbuf[y][x].glyphinfo.glyph —
    // whatever glyph was ACTUALLY last drawn there, by its numeric range.  A
    // cell nothing has ever been drawn on holds GLYPH_UNEXPLORED regardless
    // of which monster physically occupies it right now.  This port instead
    // re-derives "is a monster drawn here" by comparing the live disp_ch
    // against the occupant's mlet, which breaks for the long worm tail: its
    // mons[] entry's mlet is a literal space (worm tails draw through
    // worm_tail_glyph(), never through mlet lookup — see display.js newsym()'s
    // dark_worm_tail arm), so an UNDRAWN square (disp_ch still blank) that a
    // tail segment happens to occupy spuriously matched sym===' '===mlet and
    // was misclassified 'monster' instead of 'unexplored'.  magic_map_background
    // 's guard then (correctly, per its own rule) refused to overwrite a
    // "monster" cell, so #wizmap could never reveal the terrain under a worm
    // tail segment lying across never-before-seen ground.  Excluding blank
    // sym from the match is safe: no real monster's drawn glyph is ever a
    // space, so this can only ever have matched the one broken case.
    // A remembered OBJECT glyph (display.c map_object(): levl[x][y].glyph) stays
    // an object glyph after the object is gone or moved unseen, and for a mimic
    // seen posing as an object there was never a real object behind it.
    // A monster actually drawn here (disp_monster) outranks the remembered object
    // underneath it: its statue shares the class letter, not the glyph.
    if (mon && loc.disp_monster)
        return { kind: 'monster', mon, x, y };
    const memObj = loc.remembered_glyph?.objotyp;
    if (memObj != null && sym !== ' ' && sym === loc.remembered_glyph.ch)
        return { kind: 'object', obj: null, otyp: memObj, x, y };
    // A hallucinated monster glyph is drawn with a random species' letter, so
    // the drawn-letter comparison fails; disp_monster records that the cell
    // currently shows a monster glyph (display.js show_glyph_cell/newsym).  A
    // ghost's S_ghost symbol is a space, so a drawn ghost is recognised only by
    // disp_monster: its glyph is a monster glyph all the same (do_vicinity_map's
    // replace-by-remembered-unseen pass relies on glyph_is_monster() here).
    if (mon && (loc.disp_monster || (sym !== ' ' && sym === (mon.data?.mlet ?? '\0'))))
        return { kind: 'monster', mon, x, y };
    // C's trap-glyph test comes AFTER objects in _map_location's precedence but
    // BEFORE it here, because a mapped trapped chest/door glyph (stamped by
    // map_trap below) is what trapped_chest_at()/trapped_door_at() are asking
    // about and it sits on top of whatever object is on the square.
    if (loc.mapped_trap_ttyp)
        return { kind: 'trap', trap: null, ttyp: loc.mapped_trap_ttyp, x, y };
    const otmp = vobj_at(x, y);
    if (otmp && !covers_objects(loc)) {
        const og = object_glyph(otmp);
        // Blank symbols cannot identify a drawn object by character alone.
        // An unseen object must not turn GLYPH_UNEXPLORED into an object glyph.
        if (og && og.ch === sym && sym !== ' ')
            return { kind: 'object', obj: otmp, otyp: otmp.otyp, x, y };
    }
    const t = d_t_at(x, y);
    if (t && t.tseen && !covers_objects(loc)) {
        const tg = trap_glyph(t);
        if (tg && tg.ch === sym)
            return { kind: 'trap', trap: t, ttyp: t.ttyp, x, y };
    }
    // C ref: pager.c:728-729 and display.c:245-247: GLYPH_NOTHING is not S_stone,
    // even though both draw blank.  Preserve its identity independently of typ.
    if (loc.remembered_glyph?.nothing && sym === loc.remembered_glyph.ch)
        return { kind: 'nothing', x, y };
    if (!loc.seenv && loc.remembered_glyph == null)
        return { kind: 'unexplored', x, y };
    /* C ref: display.c show_region() draws a gas cloud with show_glyph() only, so
       glyph_at() reports S_cloud/S_poisoncloud there (loc.disp_region). */
    return { kind: 'cmap', sym, cmap: cmap_index_for(loc, x, y), x, y,
             gascloud: !remembered && !!loc.disp_region };
}

// The cmap index a cell's terrain draws as.  C reads it back out of the integer
// glyph (glyph_to_cmap); here it comes from levl[][].typ, which is what
// back_to_glyph() derives every cmap glyph from in the first place.
function cmap_index_for(loc, x, y) {
    const t = loc.typ;
    if (t === STONE || t === SCORR) return S_stone;
    if (IS_WALL_D(t) || t === SDOOR) return S_vwall;
    if (t === DOOR) {
        if ((loc.doormask | 0) & (D_CLOSED | D_LOCKED)) return S_vcdoor;
        if ((loc.doormask | 0) & D_ISOPEN) return S_vodoor;
        return S_ndoor;
    }
    if (t === CORR) return (cansee(x, y) && loc.waslit) ? S_litcorr : S_corr;
    if (t === ROOM) return cansee(x, y) ? S_room : S_darkroom;
    if (t === STAIRS) return S_upstair;
    if (t === LADDER) return S_upladder;
    if (t === FOUNTAIN) return S_fountain;
    if (t === THRONE) return S_throne;
    if (t === SINK) return S_sink;
    if (t === ALTAR) return S_altar;
    if (t === GRAVE) return S_grave;
    return S_room;
}
function glyph_is_object(g) { return g?.kind === 'object'; }
function glyph_is_trap(g) { return g?.kind === 'trap'; }
function glyph_is_monster(g) { return g?.kind === 'monster'; }
function glyph_is_invisible(g) { return g?.kind === 'invisible'; }
// C ref: display.h glyph_is_cmap -- one range from GLYPH_CMAP_STONE_OFF through the
// cmap_c block; trap_to_glyph() is cmap_to_glyph(trap_to_defsym()), so a remembered
// trap glyph IS a cmap glyph and magic_map_background() overwrites it.
function glyph_is_cmap(g) { return g?.kind === 'cmap' || g?.kind === 'trap'; }
function glyph_is_unexplored(g) { return g?.kind === 'unexplored'; }
function glyph_to_obj(g) { return g?.otyp ?? STRANGE_OBJECT; }

// C ref: display.c back_to_glyph(x,y) — the bare terrain glyph (js/display.js
// terrain_glyph is this port's copy).
function back_to_glyph(x, y) {
    const loc = game.level?.at(x, y);
    return loc ? terrain_glyph(loc, x, y) : { ch: ' ', color: NO_COLOR, dec: false };
}

// C ref: display.c magic_map_background(x,y,show) — display.c map_background()
// plus the "out of sight lit corridors and rooms the hero doesn't remember as
// lit" correction.  js/display.js terrain_background_glyph() is back_to_glyph only
// and omits that correction, which is why this is spelled out here.
// The S_litcorr cell is CLR_WHITE (display.c reset_glyphmap bump), not defsyms' CLR_GRAY,
// so "glyph == cmap_to_glyph(S_litcorr)" is a comparison against corr_glyph_cell(true).
function is_litcorr_cell(c) {
    const lit = corr_glyph_cell(true);
    return c.ch === lit.ch && c.color === lit.color && !!c.dec === !!lit.dec;
}

function magic_map_background(x, y, show) {
    const loc = game.level?.at(x, y);
    if (!loc) return;
    let g = back_to_glyph(x, y);
    let glyph = terrain_glyph_num(x, y);
    if (!cansee(x, y) && !loc.waslit) {
        // back_to_glyph(ROOM) is S_room even when its active symbol is DECgraphics.
        if (loc.typ === ROOM) {
            // C ref: display.c:245-247: color is iflags.use_color, and the
            // no-color arm remembers GLYPH_NOTHING rather than S_stone.
            g = (game.flags?.dark_room && game.iflags?.use_color)
                ? (Is_rogue_level(game.u?.uz)
                    ? { ch: ' ', color: NO_COLOR, dec: false }
                    : { ...g, color: defsyms[S_darkroom].color, darkroom: true })
                : { ch: ' ', color: NO_COLOR, dec: false, nothing: true };
            glyph = g.nothing ? GLYPH_NOTHING : cmap_to_glyph(g.darkroom ? S_darkroom : S_stone);
        } else if (loc.typ === CORR && is_litcorr_cell(g)) {
            g = corr_glyph_cell(false);
            glyph = cmap_to_glyph(S_corr);
        }
    }
    // C ref: display.c:251-253 magic_map_background() — only overwrite the
    // remembered glyph when it was unexplored or already a bare cmap/terrain
    // glyph (`glyph_is_unexplored(lev->glyph) || glyph_is_cmap(lev->glyph)`).
    // An object or invisible-monster ('I') memory already on the square must
    // survive untouched.  A remembered TRAP is a cmap glyph (trap_to_glyph() is
    // cmap_to_glyph()), so it is overwritten here and only comes back through
    // show_map_spot()'s tail when the trap still exists and is seen, or when it
    // was the glyph DISPLAYED before mapping (oldglyph); a trap that was deleted
    // meanwhile (arrow trap used up) and sat under a sensed monster is forgotten.
    if (game.level?.flags?.hero_memory) {
        const old = glyph_at(x, y, true);
        if (glyph_is_unexplored(old) || glyph_is_cmap(old)) {
            loc.glyph = glyph;
            loc.remembered_glyph = { ch: g.ch, color: g.color, decgfx: g.dec, wall: !!g.wall, bars: !!g.bars };
            if (g.darkroom) loc.remembered_glyph.darkroom = true;
            if (g.nothing) loc.remembered_glyph.nothing = true;
            loc.mapped_trap_ttyp = 0;
        }
    }
    if (show) show_glyph_cell(x, y, g.ch, g.color, g.dec);
    update_lastseentyp(x, y); /* display.c:257 */
}

// C ref: display.c map_trap(trap, show).  The extra loc.mapped_trap_ttyp stamp
// is what lets glyph_at() report a trapped chest/door that is in no ftrap chain.
export function map_trap(trap, show) {
    const x = trap.tx, y = trap.ty, loc = game.level?.at(x, y);
    if (!loc) return;
    const g = trap_glyph(trap);
    if (game.level?.flags?.hero_memory) {
        loc.glyph = trap_to_glyph(trap);
        loc.remembered_glyph = { ch: g.ch, color: g.color, decgfx: g.dec };
        loc.mapped_trap_ttyp = trap.ttyp;
        loc.invisMon = false; /* levl[x][y].glyph replaced: the remembered 'I' is gone */
    }
    if (show) {
        show_glyph_cell(x, y, g.ch, g.color, g.dec);
        loc.disp_trap = true;
    }
}

// C ref: display.c map_object(obj, show).  The generic-object upgrade and the
// Hallucination statue split are both reproduced; the hallucinated draws come
// off the DISPLAY rng (obj_to_glyph(obj, newsym_rn2)).
function map_object(obj, show) {
    const x = obj.ox, y = obj.oy, loc = game.level?.at(x, y);
    if (!loc) return;
    let g;
    const halluc = Hallucination_u();
    if (halluc) {
        // obj_to_glyph -> random_obj_to_glyph / statue_to_glyph on the display
        // rng (display.js owns that machinery, including the hallucinated
        // statue's second remembered draw).
        return display_map_object(obj, show);
    } else {
        g = object_glyph(obj);
        // C ref: display.c map_object: only a generic glyph (obj_is_generic: !dknown
        // potion/gem/spellbook) seen from close up is observed and re-glyphed.
        if (obj_is_generic(obj) && cansee(x, y)) {
            const r = ((game.u?.xray_range ?? 0) > 2) ? game.u.xray_range : 2;
            if (d_distu(x, y) <= (r * r) * 2 - r) {
                observe_object(obj);
                g = object_glyph(obj);
            }
        }
    }
    if (!g) return;
    /* C ref: display.h obj_to_glyph() -> obj_is_piletop(): MG_OBJPILE */
    const pile = obj_is_piletop(obj);
    if (game.level?.flags?.hero_memory) {
        loc.invisMon = false; /* levl[x][y].glyph replaced: the remembered 'I' is gone */
        /* C ref: display.h obj_to_glyph() — a corpse/statue glyph carries its
           monster type (GLYPH_BODY_OFF + corpsenm), which autodescribe and
           lookat() read back out of levl[x][y].glyph. */
        loc.glyph = seen_obj_to_glyph(obj);
        loc.remembered_glyph = { ch: g.ch, color: g.color, decgfx: g.dec,
                                 objotyp: obj.otyp, pile, female: !!g.female,
                                 corpsenm: g.corpsenm };
        loc.mapped_trap_ttyp = 0;
    }
    if (show) {
        show_glyph_cell(x, y, g.ch, g.color, g.dec, bg_attr({ pile }));
        loc.disp_objotyp = obj.otyp;
    }
}

// ── detect.c ───────────────────────────────────────────────────────────────

// C ref: detect.c:69 unconstrain_map() — bring an Underwater / buried /
// swallowed hero onto the normal map, bypassing set_uinwater().  Returns TRUE
// iff any change occurred.
export function unconstrain_map() {
    const u = (game.u = game.u || {});
    const iflags = (game.iflags = game.iflags || {});
    const res = !!(u.uinwater || u.uburied || u.uswallow);

    iflags.save_uinwater = u.uinwater; u.uinwater = 0;
    iflags.save_uburied = u.uburied;   u.uburied = 0;
    iflags.save_uswallow = u.uswallow; u.uswallow = 0;

    return res;
}

// C ref: detect.c:84 reconstrain_map() — put the hero back.
export function reconstrain_map() {
    const u = (game.u = game.u || {});
    const iflags = (game.iflags = game.iflags || {});
    u.uinwater = iflags.save_uinwater; iflags.save_uinwater = 0;
    u.uburied = iflags.save_uburied;   iflags.save_uburied = 0;
    u.uswallow = iflags.save_uswallow; iflags.save_uswallow = 0;
}

// C ref: display.c cls() clear_nhwindow(WIN_MAP) + clear_glyph_buffer().  The
// retained display buffer here backs normal redraws, so blank every map cell
// explicitly; map_redisplay()'s docrt() restores the real map afterwards.
function blank_map_cells() {
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++)
            show_glyph_cell(x, y, ' ', NO_COLOR, false);
}

// C ref: detect.c:93 map_redisplay() — reconstrain, then redraw the screen to
// remove unseen traps from the map, then re-enter the water/ground view.
export async function map_redisplay() {
    reconstrain_map();
    await docrt();
    if (game.u?.uinwater)
        await under_water(2);
    if (game.u?.uburied)
        await under_ground(2);
}

// C ref: detect.c:105 browse_map(ter_typ, ter_explain) — hand control to
// getpos()'s autodescribe cursor so the player can read whatever is currently
// painted on the map.  The starting spot is the hero's; the picked position is
// discarded.  hack.js owns getpos(), and it imports this module's siblings, so
// the call is a dynamic import.
export async function browse_map(ter_typ, ter_explain) {
    const iflags = (game.iflags = game.iflags || {});
    const save_autodescribe = iflags.autodescribe;
    iflags.autodescribe = true;
    iflags.terrainmode = ter_typ;
    const { browse_map_getpos } = await import('./hack.js');
    // C ref: detect.c browse_map: getpos handles the first map flush after
    // its first-use tip.  Furniture detection has not flushed its glyphs yet,
    // so the pending message must still page over the previous map.
    // C ref: pager.c:1301 — a TER_MAP browse shows real map terrain, not a blank detect map.
    await browse_map_getpos(ter_explain, (ter_typ & (TER_DETECT | TER_MAP)) === TER_DETECT);
    iflags.terrainmode = 0;
    iflags.autodescribe = save_autodescribe;
}

// C ref: detect.c:121 map_monst(mtmp, showtail) — "extracted from
// monster_detection() so can be shared by do_vicinity_map()".  A monster whose
// class symbol is a space gets the detected-monster glyph; a pet gets the pet
// glyph (same sym/color on a plain terminal, MG_PET aside); everything else the
// plain monster glyph.  All three what_mon() through the DISPLAY rng.
export function map_monst(mtmp, showtail) {
    const data = mtmp.data || {};
    let mon = data;
    // what_mon(monsndx(mon->data), newsym_rn2): while Hallucination every
    // detected monster re-rolls off the display rng.
    if (Hallucination_u()) mon = monster_by_pmidx(random_monster_disp()) || data;
    const g = { ch: mon.mlet || 'x', color: (mon.mcolor != null) ? mon.mcolor : NO_COLOR };
    // C ref: wintty.c tty_print_glyph.  map_monst() picks the glyph class from the
    // REAL monster (monsym(mtmp->data) == ' ', mtame), only the species is
    // re-rolled by what_mon() under Hallucination.  detected_mon_to_glyph carries
    // MG_DETECT (ATR_INVERSE when use_inverse), pet_to_glyph carries MG_PET (drawn
    // with wc2_petattr when hilite_pet, hallucinating or not), mon_to_glyph only
    // MG_FEMALE (inverse for `wizard && iflags.wizmgender`).
    const attr = (data.mlet === ' ')
        ? (game.flags?.use_inverse !== false ? ATR_INVERSE : 0)
        : (mtmp.mtame && game.flags?.hilite_pet) ? ATR_INVERSE : female_attr(mtmp.female);
    show_glyph_cell(mtmp.mx, mtmp.my, g.ch, g.color, false, attr);
    /* show_glyph() of a monster glyph: the displayed glyph IS a monster, which
       getpos autodescribe (pager.c do_screen_description) reads back */
    { const dl = game.level?.at(mtmp.mx, mtmp.my); if (dl) dl.disp_monster = true; }

    if (showtail && data.mlet === 'w' && data.name === 'long worm') {
        // detect_wsegs(mtmp, 0) — dynamic import: worm.js is a leaf here.
        import('./worm.js').then((W) => W.detect_wsegs?.(mtmp, 0)).catch(() => {});
    }
}

// C ref: detect.c:136 trapped_chest_at(ttyp, x, y) — "checking whether a trap
// symbol represents a trapped chest, not whether a trapped chest is actually
// present".  The Hallucination rn2(20) is a CORE-stream draw.
export function trapped_chest_at(ttyp, x, y) {
    if (!glyph_is_trap(glyph_at(x, y))) return false;
    if (ttyp !== TRAPPED_CHEST || (Hallucination_u() && rn2(20))) return false;

    /* on map, presence of any trappable container will do */
    if (d_sobj_at(CHEST, x, y) || d_sobj_at(LARGE_BOX, x, y)) return true;
    /* in inventory, we need to find one which is actually trapped */
    if (d_u_at(x, y)) {
        for (const otmp of (game.invent || []))
            if (d_Is_box(otmp) && otmp.otrapped) return true;
        if (game.u?.usteed) {
            for (const otmp of (game.u.usteed.minvent || []))
                if (d_Is_box(otmp) && otmp.otrapped) return true;
        }
    }
    const mtmp = m_at(x, y);
    if (mtmp)
        for (const otmp of (mtmp.minvent || []))
            if (d_Is_box(otmp) && otmp.otrapped) return true;
    return false;
}

// C ref: detect.c:182 trapped_door_at(ttyp, x, y).
export function trapped_door_at(ttyp, x, y) {
    if (!glyph_is_trap(glyph_at(x, y))) return false;
    if (ttyp !== TRAPPED_DOOR || (Hallucination_u() && rn2(20))) return false;
    const lev = game.level?.at(x, y);
    if (!lev || !IS_DOOR(lev.typ)) return false;
    if (((lev.doormask | 0) & (D_NODOOR | D_BROKEN | D_ISOPEN)) !== 0
        && trapped_chest_at(ttyp, x, y))
        return false;
    return true;
}

// C ref: detect.c:201 o_in(obj, oclass) — recursively search obj for an object
// in class oclass, return the 1st found.  SchroedingersBox is excluded: the
// corpse it contains isn't necessarily a corpse yet.
export function o_in(obj, oclass) {
    if (!obj) return null;
    if (obj.oclass === oclass) return obj;
    if (d_Has_contents(obj) && !d_SchroedingersBox(obj)) {
        for (const otmp of d_cobj(obj)) {
            if (otmp.oclass === oclass) return otmp;
            if (d_Has_contents(otmp)) {
                const temp = o_in(otmp, oclass);
                if (temp) return temp;
            }
        }
    }
    return null;
}

// C ref: detect.c:229 o_material(obj, material) — recursively search obj for an
// object made of the given material.  NOTE the asymmetry with o_in(): this one
// has no SchroedingersBox guard.
export function o_material(obj, material) {
    if (!obj) return null;
    // js/mkobj.js's objects[] table names objclass.h's oc_material field
    // `material` (see this file's gold_detect); oc_class is present under both
    // spellings, oc_material only under the short one.
    if (objects[obj.otyp]?.material === material) return obj;
    if (d_Has_contents(obj)) {
        for (const otmp of d_cobj(obj)) {
            if (objects[otmp.otyp]?.material === material) return otmp;
            if (d_Has_contents(otmp)) {
                const temp = o_material(otmp, material);
                if (temp) return temp;
            }
        }
    }
    return null;
}

// C ref: detect.c:248 observe_recursively(obj).
export function observe_recursively(obj) {
    observe_object(obj);
    if (d_Has_contents(obj))
        for (const otmp of d_cobj(obj)) observe_recursively(otmp);
}

// C ref: detect.c:261 check_map_spot(x, y, oclass, material) — does <x,y> show
// an OUTDATED object (a corpse that rotted away, an item a monster carried off)
// that detection should erase?
export function check_map_spot(x, y, oclass, material) {
    const glyph = glyph_at(x, y);
    if (glyph_is_object(glyph)) {
        if (oclass === ALL_CLASSES) {
            const mtmp = m_at(x, y);
            return !(d_OBJ_AT(x, y) || (mtmp && (mtmp.minvent || []).length));
        }
        const gotyp = glyph_to_obj(glyph);
        if (material && objects[gotyp]?.material === material) {
            for (const otmp of d_objs_at(x, y))
                if (o_material(otmp, GOLD_MATERIAL)) return false;
            const mtmp = m_at(x, y);
            if (mtmp)
                for (const otmp of (mtmp.minvent || []))
                    if (o_material(otmp, GOLD_MATERIAL)) return false;
            return true;
        }
        if (oclass && objects[gotyp]?.oc_class === oclass) {
            for (const otmp of d_objs_at(x, y))
                if (o_in(otmp, oclass)) return false;
            const mtmp = m_at(x, y);
            if (mtmp)
                for (const otmp of (mtmp.minvent || []))
                    if (o_in(otmp, oclass)) return false;
            return true;
        }
    }
    return false;
}

// C ref: detect.c:317 clear_stale_map(oclass, material) — remove stale data from
// the map display so it doesn't reappear after detection completes.  Returns
// TRUE if a noticeable change occurred.
export function clear_stale_map(oclass, material) {
    let change_made = false;
    for (let zx = 1; zx < COLNO; zx++)
        for (let zy = 0; zy < ROWNO; zy++)
            if (check_map_spot(zx, zy, oclass, material)) {
                unmap_object(zx, zy);
                change_made = true;
            }
    return change_made;
}

// C ref: detect.c:479 food_detect(sobj) — the scroll/spell/potion of food
// detection.  Returns 1 if nothing was detected, 0 if something was.
// Confusion (or a cursed source) detects POTION_CLASS instead of FOOD_CLASS.
export async function food_detect(sobj) {
    const u = game.u;
    const confused = !!(d_Confusion() || (sobj && sobj.cursed));
    const oclass = confused ? POTION_CLASS : FOOD_CLASS;
    const what = confused ? 'something' : 'food';
    let ct = 0, ctu = 0;

    const stale = clear_stale_map(oclass, 0);
    if (u?.usteed) { u.usteed.mx = u.ux; u.usteed.my = u.uy; }

    for (const obj of d_fobj())
        if (o_in(obj, oclass)) {
            if (d_u_at(obj.ox, obj.oy)) ctu++;
            else ct++;
        }
    for (const mtmp of d_fmon()) {
        if (ct && ctu) break;                       /* C's loop condition */
        if (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)) continue;
        for (const obj of (mtmp.minvent || []))
            if (o_in(obj, oclass)) {
                if (d_u_at(mtmp.mx, mtmp.my)) ctu++;
                else ct++;
                break;
            }
    }

    if (!ct && !ctu) {
        game.known = stale && !confused;
        if (stale) {
            await docrt();
            await update_topl(`You sense a lack of ${what} nearby.`);
            if (sobj && sobj.blessed) {
                if (!u.uedibility) await pline(`Your ${body_part(NOSE)} starts to tingle.`);
                u.uedibility = 1;
            }
        } else if (sobj) {
            const buf = `Your ${body_part(NOSE)} twitches${(sobj.blessed && !u.uedibility)
                            ? ' then starts to tingle' : ''}.`;
            if (sobj.blessed && !u.uedibility) {
                // C saves/clears flags.beginner around strange_feeling() to
                // "prevent non-delivery of message".
                const savebeginner = game.flags?.beginner;
                if (game.flags) game.flags.beginner = false;
                await strange_feeling(sobj, buf);
                if (game.flags) game.flags.beginner = savebeginner;
                u.uedibility = 1;
            } else {
                await strange_feeling(sobj, buf);
            }
        }
        return !stale ? 1 : 0;
    } else if (!ct) {
        game.known = true;
        await update_topl(`You ${sobj ? 'smell' : 'sense'} ${what} nearby.`);
        if (sobj && sobj.blessed) {
            if (!u.uedibility) await pline(`Your ${body_part(NOSE)} starts to tingle.`);
            u.uedibility = 1;
        }
    } else {
        let ter_typ = TER_DETECT | TER_OBJ;

        game.known = true;
        await cls();
        blank_map_cells();
        unconstrain_map();
        for (const obj of d_fobj()) {
            const temp = o_in(obj, oclass);
            if (temp) {
                if (temp !== obj) { temp.ox = obj.ox; temp.oy = obj.oy; }
                map_object(temp, 1);
            }
        }
        for (const mtmp of d_fmon()) {
            if (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)) continue;
            for (const obj of (mtmp.minvent || [])) {
                const temp = o_in(obj, oclass);
                if (temp) {
                    temp.ox = mtmp.mx; temp.oy = mtmp.my;
                    map_object(temp, 1);
                    break;
                }
            }
        }
        if (!ctu) {
            newsym(u.ux, u.uy);
            ter_typ |= TER_MON;                     /* for autodescribe of self */
        }
        if (sobj) {
            if (sobj.blessed) {
                await update_topl(`Your ${body_part(NOSE)} ${u.uedibility ? 'continues' : 'starts'}`
                                  + ` to tingle and you smell ${what}.`);
                u.uedibility = 1;
            } else {
                await update_topl(`Your ${body_part(NOSE)} tingles and you smell ${what}.`);
            }
        } else {
            await update_topl(`You sense ${what}.`);
        }
        exercise(A_WIS, true);

        await browse_map(ter_typ, 'food');
        await map_redisplay();
    }
    return 0;
}

// C ref: detect.c:603 object_detect(detector, class) — used for scrolls,
// potions, spells and crystal balls.  Returns 1 if nothing was detected, 0 if
// something was.  `class` 0 means all classes.
export async function object_detect(detector, oclass) {
    const u = game.u;
    let klass = oclass;
    const is_cursed = !!(detector && detector.cursed);
    const do_dknown = !!(detector
                         && (detector.oclass === POTION_CLASS
                             || detector.oclass === 10 /* SPBOOK_CLASS */)
                         && detector.blessed);
    let ct = 0, ctu = 0, boulder = 0, ter_typ = TER_DETECT | TER_OBJ;
    let otmp = null;

    if (klass < 0 || klass >= MAXOCLASSES) {
        await impossible(`object_detect:  illegal class ${klass}`);
        klass = 0;
    }

    // "Special boulder symbol check" — when the class symbol happens to equal
    // the (user-definable) boulder symbol we don't know which the player meant,
    // so show both possibilities.
    const sym = klass ? def_oc_sym(klass) : 0;
    if (sym && sym === boulder_sym()) boulder = ROCK_CLASS;

    let stuff;
    if (Hallucination_u() || (d_Confusion() && klass === 9 /* SCROLL_CLASS */))
        stuff = 'something';
    else
        stuff = klass ? def_oc_name(klass) : 'objects';
    if (boulder && klass !== ROCK_CLASS) stuff += ' and/or large stones';

    if (do_dknown)
        for (const obj of (game.invent || [])) observe_recursively(obj);

    for (const obj of d_fobj()) {
        if ((!klass && !boulder) || o_in(obj, klass) || o_in(obj, boulder)) {
            if (d_u_at(obj.ox, obj.oy)) ctu++;
            else ct++;
        }
        if (do_dknown) observe_recursively(obj);
    }
    for (const obj of d_buriedobjs()) {
        if (!klass || o_in(obj, klass)) {
            if (d_u_at(obj.ox, obj.oy)) ctu++;
            else ct++;
        }
        if (do_dknown) observe_recursively(obj);
    }
    if (u?.usteed) { u.usteed.mx = u.ux; u.usteed.my = u.uy; }

    for (const mtmp of d_fmon()) {
        if (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)) continue;
        for (const obj of (mtmp.minvent || [])) {
            if ((!klass && !boulder) || o_in(obj, klass) || o_in(obj, boulder)) ct++;
            if (do_dknown) observe_recursively(obj);
        }
        if ((is_cursed && M_AP_TYPE(mtmp) === M_AP_OBJECT
             && (!klass || klass === objects[mtmp.mappearance]?.oc_class))
            || (findgold(mtmp.minvent) && (!klass || klass === COIN_CLASS))) {
            ct++;
            break;
        }
    }

    if (!clear_stale_map(!klass ? ALL_CLASSES : klass, 0) && !ct) {
        if (!ctu) {
            if (detector) await strange_feeling(detector, 'You feel a lack of something.');
            return 1;
        }
        await update_topl(`You sense ${stuff} nearby.`);
        return 0;
    }

    await cls();
    unconstrain_map();
    // C's cls() clears the physical map before object_detect() paints only
    // detected glyphs.  Our retained display buffer backs normal redraws, so
    // clear it explicitly here; map_redisplay()'s docrt() restores the real
    // map after browse_map() returns.  This mirrors monster_detect()'s map
    // preparation and keeps unseen terrain from leaking behind the detector.
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++)
            show_glyph_cell(x, y, ' ', NO_COLOR, false);

    /* map all buried objects first */
    for (const obj of d_buriedobjs()) {
        if (!klass) { map_object(obj, 1); continue; }
        otmp = o_in(obj, klass);
        if (otmp) {
            if (otmp !== obj) { otmp.ox = obj.ox; otmp.oy = obj.oy; }
            map_object(otmp, 1);
        }
    }
    /* floor objects override buried objects */
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++)
            for (const obj of d_objs_at(x, y)) {
                otmp = klass ? o_in(obj, klass) : null;
                if (!otmp && boulder) otmp = o_in(obj, boulder);
                if ((!klass && !boulder) || otmp) {
                    if (klass || boulder) {
                        if (otmp !== obj) { otmp.ox = obj.ox; otmp.oy = obj.oy; }
                        map_object(otmp, 1);
                    } else {
                        map_object(obj, 1);
                    }
                    break;
                }
            }
    /* objects in a monster's inventory override floor objects */
    for (const mtmp of d_fmon()) {
        if (d_DEADMONSTER(mtmp) || (mtmp.isgd && !mtmp.mx)) continue;
        for (const obj of (mtmp.minvent || [])) {
            otmp = klass ? o_in(obj, klass) : null;
            if (!otmp && boulder) otmp = o_in(obj, boulder);
            if ((!klass && !boulder) || otmp) {
                if (!klass && !boulder) otmp = obj;
                otmp.ox = mtmp.mx;                  /* at monster location */
                otmp.oy = mtmp.my;
                map_object(otmp, 1);
                break;
            }
        }
        /* allow a mimic to override the detected objects it is carrying */
        if (is_cursed && M_AP_TYPE(mtmp) === M_AP_OBJECT
            && (!klass || klass === objects[mtmp.mappearance]?.oc_class)) {
            map_object({ otyp: mtmp.mappearance,
                         oclass: objects[mtmp.mappearance]?.oc_class,
                         quan: 1, ox: mtmp.mx, oy: mtmp.my,
                         // C ref: display.c:571 `has_mcorpsenm(mon) ?
                         // MCORPSENM(mon) : PM_TENGU`.  PM_TENGU is pmidx 55;
                         // the old literal 149 is the black dragon, so a mimic
                         // posing as a corpse or statue with no mcorpsenm named
                         // the wrong species.
                         corpsenm: mimic_obj_corpsenm(mtmp) }, 1);
        } else if (findgold(mtmp.minvent) && (!klass || klass === COIN_CLASS)) {
            map_object({ otyp: GOLD_PIECE, oclass: COIN_CLASS, quan: rnd(10),
                         ox: mtmp.mx, oy: mtmp.my }, 1);
        }
    }
    if (!glyph_is_object(glyph_at(u.ux, u.uy))) {
        newsym(u.ux, u.uy);
        ter_typ |= TER_MON;
    }
    await update_topl(`You detect the ${ct ? 'presence' : 'absence'} of ${stuff}.`);

    if (!ct) await flush_screen(1);                 /* display_nhwindow(WIN_MAP, TRUE) */
    else await browse_map(ter_typ, 'object');

    await map_redisplay();
    return 0;
}

// C ref: detect.c:864 sense_trap(trap, x, y, src_cursed) — draw one trap onto
// the detection map.  While Hallucinating (or from a cursed source) a fake
// OBJECT is mapped instead; those random_object()/random_monster() draws use
// the CORE rng because sense_trap passes plain rn2.
export function sense_trap(trap, x, y, src_cursed) {
    if (Hallucination_u() || src_cursed) {
        const obj = { otyp: 0, quan: 1, corpsenm: 0, ox: 0, oy: 0 };
        if (trap) { obj.ox = trap.tx; obj.oy = trap.ty; }
        else { obj.ox = x; obj.oy = y; }
        obj.otyp = !Hallucination_u() ? GOLD_PIECE : d_random_object_core();
        obj.quan = (obj.otyp === GOLD_PIECE) ? rnd(10)
                   : (objects[obj.otyp]?.flags & 32 /* oc_merge: mkobj.js flags bit 5 */) ? rnd(2) : 1;
        obj.oclass = objects[obj.otyp]?.oc_class;
        obj.corpsenm = d_random_monster_core();     /* if otyp == CORPSE */
        map_object(obj, 1);
    } else if (trap) {
        map_trap(trap, 1);
        trap.tseen = 1;
    } else {
        // OBSOLETE in C too: trapped door / trapped chest now come through the
        // `if (trap)` arm above, so this block should be unreachable.
        dummytrap.tx = x;
        dummytrap.ty = y;
        dummytrap.ttyp = BEAR_TRAP;
        map_trap(dummytrap, 1);
    }
}

/* detect.c:944-946 */
const OTRAP_NONE = 0, OTRAP_HERE = 1, OTRAP_THERE = 2;

// C ref: detect.c:906 detect_obj_traps(objlist, show_them, how, ft) — check a
// list of objects for chest traps.  Returns OTRAP_HERE|OTRAP_THERE bits;
// optionally updates the map and (when ft is non-null, i.e. called from
// findone()) flashes and counts each one.
export async function detect_obj_traps(objlist, show_them, how, ft) {
    let result = OTRAP_NONE;

    dummytrap.ttyp = TRAPPED_CHEST;
    const trapglyph = ft ? trap_glyph(dummytrap) : null;
    for (const otmp of (objlist || [])) {
        let x = 0, y = 0;
        if ((d_Is_box(otmp) && otmp.otrapped) || d_Has_contents(otmp)) {
            const loc = get_obj_location(otmp, BURIED_TOO | CONTAINED_TOO);
            if (!loc || !isok(loc.x, loc.y)
                || (ft && (loc.x !== ft.ft_cc.x || loc.y !== ft.ft_cc.y)))
                continue;
            x = loc.x; y = loc.y;
        }
        if (d_Is_box(otmp) && otmp.otrapped) {
            otmp.tknown = 1;
            observe_object(otmp);
            result |= d_u_at(x, y) ? OTRAP_HERE : OTRAP_THERE;
            if (ft)
                await flash_cell_at(x, y, trapglyph, FOUND_FLASH_COUNT);
            if (show_them) {
                dummytrap.tx = x; dummytrap.ty = y;
                sense_trap(dummytrap, x, y, how);
            }
            if (ft) {
                foundone(x, y, trapglyph ? { kind: 'trap', ttyp: TRAPPED_CHEST } : null);
                ft.num_traps++;
            }
        }
        if (d_Has_contents(otmp))
            result |= await detect_obj_traps(d_cobj(otmp), show_them, how, ft);
    }
    return result;
}

// C ref: detect.c:955 display_trap_map(cursed_src) — paint every trap on the
// level (floor traps, chest traps buried/floor/carried, trapped doors) and hand
// the result to browse_map().
export async function display_trap_map(cursed_src) {
    const u = game.u;
    let ter_typ = TER_DETECT | (cursed_src ? TER_OBJ : TER_TRP);

    await cls();
    blank_map_cells();
    unconstrain_map();
    /* chest traps first, buried before floor so floor traps override */
    await detect_obj_traps(d_buriedobjs(), true, cursed_src, null);
    await detect_obj_traps(d_fobj(), true, cursed_src, null);
    for (const mon of d_fmon()) {
        if (d_DEADMONSTER(mon) || (mon.isgd && !mon.mx)) continue;
        await detect_obj_traps(mon.minvent, true, cursed_src, null);
    }
    await detect_obj_traps(game.invent, true, cursed_src, null);

    /* gf.ftrap is prepend-ordered (newest first) in C; level.traps is
       append-ordered, so walk it backwards to draw hallucinated glyphs in
       C's order */
    {
        const traps = game.level?.traps || [];
        for (let i = traps.length - 1; i >= 0; i--)
            sense_trap(traps[i], 0, 0, cursed_src);
    }

    dummytrap.ttyp = TRAPPED_DOOR;
    const doorindex = game.level?.doorindex | 0;
    for (let door = 0; door < doorindex; door++) {
        const cc = game.level?.doors?.[door];
        if (!cc) continue;
        const lev = game.level?.at(cc.x, cc.y);
        if (!lev || lev.typ === SDOOR) continue;     /* can't be trapped */
        if ((lev.doormask | 0) & D_TRAPPED) {
            dummytrap.tx = cc.x; dummytrap.ty = cc.y;
            sense_trap(dummytrap, cc.x, cc.y, cursed_src);
        }
    }

    /* redisplay hero unless sense_trap() revealed something at <ux,uy> */
    const glyph = glyph_at(u.ux, u.uy);
    if (!(glyph_is_trap(glyph) || glyph_is_object(glyph))) {
        newsym(u.ux, u.uy);
        ter_typ |= TER_MON;
    }
    await You_feel(`${cursed_src ? 'very greedy' : 'entrapped'}.`);

    await browse_map(ter_typ, cursed_src ? 'gold' : 'trap of interest');
    await map_redisplay();
}

// C ref: detect.c:1011 trap_detect(sobj) — sobj is Null for a crystal ball, the
// scroll for gold detection.  Returns 1 if nothing was detected, 0 otherwise.
// Any trap NOT under the hero jumps straight to the full map display.
export async function trap_detect(sobj) {
    const u = game.u;
    const cursed_src = !!(sobj && sobj.cursed);
    let found = false, tr;

    if (u?.usteed) { u.usteed.mx = u.ux; u.usteed.my = u.uy; }

    /* floor/ceiling traps */
    for (const ttmp of (game.level?.traps || [])) {
        if (ttmp.tx !== u.ux || ttmp.ty !== u.uy) {
            await display_trap_map(cursed_src);
            return 0;
        }
        found = true;
    }
    /* chest traps (might be buried or carried) */
    tr = await detect_obj_traps(d_fobj(), false, 0, null);
    if (tr !== OTRAP_NONE) {
        if (tr & OTRAP_THERE) { await display_trap_map(cursed_src); return 0; }
        found = true;
    }
    tr = await detect_obj_traps(d_buriedobjs(), false, 0, null);
    if (tr !== OTRAP_NONE) {
        if (tr & OTRAP_THERE) { await display_trap_map(cursed_src); return 0; }
        found = true;
    }
    for (const mon of d_fmon()) {
        if (d_DEADMONSTER(mon) || (mon.isgd && !mon.mx)) continue;
        tr = await detect_obj_traps(mon.minvent, false, 0, null);
        if (tr !== OTRAP_NONE) {
            if (tr & OTRAP_THERE) { await display_trap_map(cursed_src); return 0; }
            found = true;
        }
    }
    if (await detect_obj_traps(game.invent, false, 0, null) !== OTRAP_NONE) found = true;
    /* door traps: secret doors use wall_info so can't be marked as trapped */
    const doorindex = game.level?.doorindex | 0;
    for (let door = 0; door < doorindex; door++) {
        const cc = game.level?.doors?.[door];
        if (!cc) continue;
        const lev = game.level?.at(cc.x, cc.y);
        if (!lev || lev.typ === SDOOR) continue;
        if ((lev.doormask | 0) & D_TRAPPED) {
            if (cc.x !== u.ux || cc.y !== u.uy) {
                await display_trap_map(cursed_src);
                return 0;
            }
            found = true;
        }
    }
    if (!found) {
        await strange_feeling(sobj, `Your ${makeplural(body_part(TOE))} stop itching.`);
        return 1;
    }
    /* traps exist, but only under me - no separate display required */
    await update_topl(`Your ${makeplural(body_part(TOE))} itch.`);
    return 0;
}

// C ref: detect.c:1090 furniture_detect() — the crystal-ball / #wizmap style
// "points of interest" scan.  Always returns 0.
export async function furniture_detect() {
    const { canspotmon } = await import('./uhitm.js');
    let found = 0, revealed = 0;

    unconstrain_map();

    for (let y = 0; y < ROWNO; y++)
        for (let x = 1; x < COLNO; x++) {
            const before = glyph_at(x, y);
            const loc = game.level?.at(x, y);
            const beforeSymbol = loc?.disp_ch;
            if (loc && IS_FURNITURE(loc.typ)) {
                ++found;
                magic_map_background(x, y, 1);
            } else if (glyph_is_cmap(before) && is_cmap_furniture(before.cmap)) {
                ++found;
                const mon = m_at(x, y);
                if (mon && M_AP_TYPE(mon) === M_AP_FURNITURE) {
                    const { seemimicLocal } = await import('./uhitm.js');
                    seemimicLocal(mon);
                }
                if (!mon || !canspotmon(mon)) map_invisible(x, y);
            }
            const after = glyph_at(x, y);
            // C ref: detect.c furniture_detect compares displayed glyph values.
            // The hero descriptor has no symbol and otherwise hides a mapped
            // staircase replacing the hero on a fully known level.
            if (after.kind !== before.kind || after.sym !== before.sym
                || after.cmap !== before.cmap || loc?.disp_ch !== beforeSymbol) ++revealed;
        }

    if (!found)
        await update_topl('There seems to be nothing of interest on this level.');
    else if (!revealed)
        await update_topl('Your map already shows all relevant locations.');

    if (!revealed) {
        await flush_screen(1);                      /* display_nhwindow(WIN_MAP, TRUE) */
    } else {
        await browse_map(TER_DETECT | TER_MAP | TER_TRP | TER_OBJ | TER_MON,
                         'location');
    }

    await map_redisplay();
    return 0;
}

// C ref: detect.c:1142 level_distance(where) — the crystal ball's "the Wizard
// is <somewhere>" phrasing.  Both rn2(3) draws are on the CORE rng and are only
// evaluated when |ll| is large enough to reach them.
export function level_distance(where) {
    const ll = depth(game.u?.uz) - depth(where);
    const indun = game.u?.uz?.dnum === where?.dnum;
    let res = '';

    if (ll < 0) {
        if (ll < (-8 - rn2(3))) res = !indun ? 'far away' : 'far below';
        else if (ll < -1) res = !indun ? 'away below you' : 'below you';
        else if (!indun) res = 'in the distance';
        else res = 'just below';
    } else if (ll > 0) {
        if (ll > (8 + rn2(3))) res = !indun ? 'far away' : 'far above';
        else if (ll > 1) res = !indun ? 'away above you' : 'above you';
        else if (!indun) res = 'in the distance';
        else res = 'just above';
    } else {
        res = !indun ? 'in the distance' : 'near you';
    }
    return res;
}

// C ref: detect.c:1448 do_vicinity_map(sobj) — clairvoyance.  `sobj` is a fake
// spellbook when the hero cast the spell and Null for the timed/random episode.
export async function do_vicinity_map(sobj) {
    const { canspotmon } = await import('./uhitm.js');
    const u = game.u;
    const props = (u.uprops = u.uprops || {});
    let refresh = false, mdetected = false, odetected = false;
    const { Clairvoyant } = await import('./allmain.js');
    const extended = !!(sobj && (sobj.blessed || Clairvoyant()));
    const random_farsight = !sobj;
    const lo_y = (u.uy - 5 < 0) ? 0 : u.uy - 5;
    const hi_y = (u.uy + 6 >= ROWNO) ? ROWNO - 1 : u.uy + 6;
    const lo_x = (u.ux - 9 < 1) ? 1 : u.ux - 9;     /* avoid column 0 */
    const hi_x = (u.ux + 10 >= COLNO) ? COLNO - 1 : u.ux + 10;
    let ter_typ = TER_DETECT | TER_MAP | TER_TRP | TER_OBJ;

    /* if hero is engulfed, show engulfer at <u.ux,u.uy> */
    const save_viz_uyux = game.viz_array?.[u.uy]?.[u.ux];
    if (u.uswallow && game.viz_array?.[u.uy]) game.viz_array[u.uy][u.ux] |= IN_SIGHT;
    const save_EDetect_mons = props.EDetect_monsters | 0;
    props.EDetect_monsters = save_EDetect_mons | I_SPECIAL;
    const unconstrained = unconstrain_map();

    for (let zx = lo_x; zx <= hi_x; zx++)
        for (let zy = lo_y; zy <= hi_y; zy++) {
            const oldglyph = glyph_at(zx, zy);
            /* this will remove 'remembered, unseen mon' (and objects) */
            await show_map_spot_cnf(zx, zy, d_Confusion());
            /* if there are any objects here, see the top one.  NOT vobj_at():
               "this is not vision-based access; unlike object detection, we
               don't notice buried items". */
            if (d_OBJ_AT(zx, zy)) {
                const otmp = d_objs_at(zx, zy)[0];
                if (extended) observe_object(otmp);
                map_object(otmp, true);
                const newglyph = glyph_at(zx, zy);
                if (!same_glyph(newglyph, oldglyph)
                    && covers_objects(game.level?.at(zx, zy)))
                    odetected = true;
            }
            const mtmp = m_at(zx, zy);
            if (mtmp && mtmp.mx === zx && mtmp.my === zy) {  /* skip worm tails */
                if ((unconstrained || !game.level?.flags?.hero_memory)
                    && !extended && (zx !== u.ux || zy !== u.uy)
                    && !glyph_is_monster(oldglyph))
                    map_invisible(zx, zy);
                else
                    map_monst(mtmp, false);
                const newglyph = glyph_at(zx, zy);
                if (extended && !same_glyph(newglyph, oldglyph)
                    && !glyph_is_invisible(newglyph))
                    mdetected = true;
            }
        }

    /* 'quick_farsight' silences the random episode but never the spell */
    if (random_farsight && game.flags?.quick_farsight)
        mdetected = odetected = false;

    if (!game.level?.flags?.hero_memory || unconstrained || mdetected || odetected) {
        await flush_screen(1);
        // C makes this pline unconditional (not gated on flags.verbose like the
        // getpos prompt) "so that not-verbose users become aware".
        await update_topl('You sense your surroundings.');
        if (extended || glyph_is_monster(glyph_at(u.ux, u.uy))) ter_typ |= TER_MON;
        await browse_map(ter_typ, 'anything of interest');
        refresh = true;
    }
    reconstrain_map();
    props.EDetect_monsters = save_EDetect_mons;
    if (game.viz_array?.[u.uy]) game.viz_array[u.uy][u.ux] = save_viz_uyux;

    /* replace monsters with remembered,unseen monster, then see_monsters() */
    for (let zx = lo_x; zx <= hi_x; zx++)
        for (let zy = lo_y; zy <= hi_y; zy++) {
            if (d_u_at(zx, zy)) continue;
            const newglyph = glyph_at(zx, zy);
            if (glyph_is_monster(newglyph)) {
                const mtmp = m_at(zx, zy);
                if (!mtmp || !canspotmon(mtmp)) map_invisible(zx, zy);
            }
        }
    await see_monsters();

    if (refresh) await docrt();
}

// C ref: detect.c:1609 foundone(zx, zy, glyph) — flash a freshly found feature
// onto the map.  C forces viz_array to COULD_SEE|IN_SIGHT around the newsym()
// so the cell draws as if seen, then restores it.
export function foundone(zx, zy, glyph) {
    const lev = game.level?.at(zx, zy);
    if (!lev) return;
    if (glyph_is_cmap(glyph) || glyph_is_unexplored(glyph)) lev.seenv = SVALL;

    const row = game.viz_array?.[zy];
    const save_viz = row ? row[zx] : 0;
    if (row && !Blind()) row[zx] = COULD_SEE | IN_SIGHT;
    newsym(zx, zy);
    if (row) row[zx] = save_viz;
    // FOUND_FLASH_COUNT defaults to 6, so C's `#if FOUND_FLASH_COUNT == 0`
    // tmp_at() alternative is compiled out.
}

// C ref: vision.c do_clear_area() `override_vision`: detection sees through
// water and cloud on the Plane of Water / Air.
function detect_override_vision() {
    return !!(Is_waterlevel(game.u?.uz) || Is_airlevel(game.u?.uz));
}

// C ref: detect.c:1728 openone(zx, zy, num) — the do_clear_area() callback for
// the wand/spell of opening (openit()).  `num` is C's `int *`, boxed here as
// { n }.
export async function openone(zx, zy, num) {
    const lev = game.level?.at(zx, zy);
    if (!lev) return;

    if (d_OBJ_AT(zx, zy)) {
        for (const otmp of d_objs_at(zx, zy))
            if (d_Is_box(otmp) && otmp.olocked) {
                otmp.olocked = 0;
                num.n++;
            }
        /* let it fall to the next cases. could be on trap. */
    }
    /* note: secret doors can't be trapped; they use levl[][].wall_info */
    if (lev.typ === SDOOR
        || (lev.typ === DOOR && ((lev.doormask | 0) & (D_CLOSED | D_LOCKED)))) {
        if (lev.typ === SDOOR) cvt_sdoor_to_door(lev);
        if ((lev.doormask | 0) & D_TRAPPED) {
            const C = await import('./cmd.js');
            if (d_distu(zx, zy) < 3) {
                await C.b_trapped('door', false);   /* NO_PART */
            } else {
                await d_Norep(`You ${cansee(zx, zy) ? 'see'
                    : (!Deaf_hero() ? 'hear' : 'feel the shock of')} an explosion!`);
            }
            await (await import('./mon.js')).wake_nearto(zx, zy, 11 * 11);
            lev.doormask = D_NODOOR;
        } else {
            lev.doormask = D_ISOPEN;
        }
        unblock_point(zx, zy);
        newsym(zx, zy);
        num.n++;
        return;
    }
    if (lev.typ === SCORR) {
        lev.typ = CORR;
        unblock_point(zx, zy);
        newsym(zx, zy);
        num.n++;
        return;
    }
    const ttmp = d_t_at(zx, zy);
    if (ttmp) {
        if (!ttmp.tseen && ttmp.ttyp !== STATUE_TRAP) {
            ttmp.tseen = 1;
            newsym(zx, zy);
            num.n++;
        }
        const { openholdingtrap, openfallingtrap } = await import('./trap.js');
        const u = game.u;
        const mon = (u.ux === zx && u.uy === zy) ? u : m_at(zx, zy);
        const dummy = { value: false };
        if (await openholdingtrap(mon, dummy)
            || await openfallingtrap(mon, true, dummy))
            num.n++;
        return;
    }
    const D = await import('./dbridge.js');
    const db = D.find_drawbridge(zx, zy);
    if (db.ok) {
        /* make sure it isn't an open drawbridge */
        await D.open_drawbridge(db.x, db.y);
        num.n++;
    }
}

// C ref: detect.c:1902 openit() — the wand/spell of opening.  Returns the count
// of things found and opened, or -1 when it only expelled the hero.
export async function openit() {
    const u = game.u;
    const num = { n: 0 };

    if (u.uswallow) {
        if (d_digests(u.ustuck?.data)) {            /* purple worm */
            const { Monnam } = await import('./do_name.js');
            if (Blind()) await pline('Its mouth opens!');
            else await pline(`${Monnam(u.ustuck)} opens its mouth!`);
        }
        const { expels } = await import('./mhitu.js');
        await expels(u.ustuck, u.ustuck.data, true);
        return -1;
    }

    // do_clear_area(u.ux, u.uy, BOLT_LIM, openone, &num)
    await do_clear_area_async(u.ux, u.uy, BOLT_LIM,
                              (x, y) => openone(x, y, num), detect_override_vision());
    return num.n;
}

// C ref: detect.c:1929 detecting(func) — "callback hack for overriding vision in
// do_clear_area()": these two callbacks see through walls.
export function detecting(func) {
    return func === findone || func === openone;
}

// C ref: detect.c:2107 warnreveal() — a warned-of monster adjacent to the hero
// stops being mundetected.
export async function warnreveal() {
    const u = game.u;
    if (!u) return;
    for (let x = u.ux - 1; x <= u.ux + 1; x++)
        for (let y = u.uy - 1; y <= u.uy + 1; y++) {
            if (!isok(x, y) || d_u_at(x, y)) continue;
            const mtmp = m_at(x, y);
            if (mtmp && warning_of(mtmp) && mtmp.mundetected)
                await mfind0(mtmp, true);
        }
}

// C ref: detect.c:2166 reveal_terrain_getglyph(x, y, swallowed, default_glyph,
// which_subset) — the per-cell glyph the #terrain command and dump_map() show:
// the remembered background with monsters/objects/traps stripped as the caller
// dictates.  'full' shows the real terrain for the whole level.
export function reveal_terrain_getglyph(x, y, swallowed, default_glyph, which_subset) {
    const loc = game.level?.at(x, y);
    if (!loc) return default_glyph;
    const keep_traps = (which_subset & TER_TRP) !== 0;
    const keep_objs = (which_subset & TER_OBJ) !== 0;
    const keep_mons = (which_subset & TER_MON) !== 0;
    const full = (which_subset & TER_FULL) !== 0;
    let glyph;

    const seenv = (full || game.level?.flags?.hero_memory)
                    ? loc.seenv : cansee(x, y) ? SVALL : 0;
    if (full) {
        const save = loc.seenv;
        loc.seenv = SVALL;
        glyph = { kind: 'cmap', sym: back_to_glyph(x, y).ch, cell: back_to_glyph(x, y) };
        loc.seenv = save;
    } else {
        let was_mon = false;
        // levl[][].glyph is the REMEMBERED glyph (never a monster, except the
        // invisible-monster glyph, which is handled like an object).
        const remembered = loc.invisMon ? { kind: 'invisible', x, y }
            : (game.level?.flags?.hero_memory && loc.remembered_glyph)
                ? { kind: 'cmap', sym: loc.remembered_glyph.ch,
                    cell: loc.remembered_glyph }
                : seenv ? { kind: 'cmap', sym: back_to_glyph(x, y).ch,
                            cell: back_to_glyph(x, y) }
                        : default_glyph;
        glyph = !swallowed ? glyph_at(x, y) : remembered;
        if (keep_mons && d_u_at(x, y) && swallowed) {
            const d = game.u?.ustuck?.data || {};
            glyph = { kind: 'monster', mon: game.u?.ustuck,
                      sym: Hallucination_u()
                            ? (monster_by_pmidx(random_monster_disp())?.mlet || 'x')
                            : (d.mlet || 'x') };
        } else if ((!keep_mons && glyph_is_monster(glyph)) ) {
            glyph = remembered;
            was_mon = true;
        }
        const reg = visible_region_at(x, y);
        const glyph_is_gascloud = (g) => glyph_is_cmap(g) && !!g.gascloud;
        if (((!keep_objs && glyph_is_object(glyph)) || glyph_is_invisible(glyph))
            && keep_traps && !covers_objects(loc)) {
            const t = d_t_at(x, y);
            if (t && t.tseen) glyph = { kind: 'trap', trap: t, ttyp: t.ttyp,
                                        sym: trap_glyph(t).ch };
        }
        if ((!keep_objs && glyph_is_object(glyph))
            /* we either show both traps and visible regions (trap if both
               are present at the same spot) or neither traps nor regions */
            || (!keep_traps && (glyph_is_trap(glyph)
                                || (reg && glyph_is_gascloud(glyph))))
            || (reg && was_mon)
            || glyph_is_invisible(glyph)) {
            if (!seenv) {
                glyph = !reg ? default_glyph : { kind: 'unexplored', x, y };
            } else if (keep_traps && reg && (glyph_is_gascloud(glyph) || was_mon)) {
                const t = d_t_at(x, y);
                /* the region glyph isn't the remembered background glyph or
                   the current glyph */
                glyph = (t && t.tseen)
                    ? { kind: 'trap', trap: t, ttyp: t.ttyp, sym: trap_glyph(t).ch,
                        cell: trap_glyph(t) }
                    : { kind: 'cmap', sym: reg.glyph.ch, gascloud: true,
                        cell: { ch: reg.glyph.ch, color: reg.glyph.color, dec: false } };
            } else if (lastseentyp(x, y) === loc.typ) {
                glyph = { kind: 'cmap', sym: back_to_glyph(x, y).ch,
                          cell: back_to_glyph(x, y) };
            } else {
                const mtmp = m_at(x, y);
                if (mtmp && M_AP_TYPE(mtmp) === M_AP_FURNITURE) {
                    glyph = { kind: 'cmap', sym: defsyms[mtmp.mappearance]?.sym || ' ' };
                } else {
                    // C swaps levl[x][y].typ to lastseentyp[][], recalculates
                    // wall_info for walls/SDOOR, takes back_to_glyph(), then
                    // restores the whole struct rm.
                    const save_typ = loc.typ;
                    loc.typ = lastseentyp(x, y);
                    const cell = back_to_glyph(x, y);
                    loc.typ = save_typ;
                    glyph = { kind: 'cmap', sym: cell.ch, cell };
                }
            }
        }
    }
    /* C's "FIXME: dirty hack" — normalize the two dark/lit variants. */
    if (glyph_is_cmap(glyph)) {
        if (glyph.sym === defsyms[S_darkroom].sym
            && glyph.cell && glyph.cell.color === defsyms[S_darkroom].color)
            glyph = { kind: 'cmap', sym: defsyms[S_room].sym,
                      cell: { ch: defsyms[S_room].sym, color: defsyms[S_room].color,
                              dec: false } };
        else if (glyph.cell && is_litcorr_cell(glyph.cell)) {
            const dark = corr_glyph_cell(false);
            glyph = { kind: 'cmap', sym: dark.ch, cell: dark };
        }
    }
    return glyph;
}

// C ref: detect.c:2292 dump_map() (DUMPLOG) — the map rows written to the
// dumplog, with the blank rows at the top squeezed out and at most one blank
// row kept at the bottom.  C writes them with putstr(0, 0, buf) (winid 0 ==
// dumplog); js/end.js:1517 marks this as the missing piece of
// dump_everything(), so the rows are returned for that call site to emit.
export function dump_map() {
    const out = [];
    const subset = TER_MAP | TER_TRP | TER_OBJ | TER_MON;
    // cmap_to_glyph() evaluates its argument multiple times in C, so the
    // tree-vs-stone conditional is pulled out of it there too.
    const default_sym = game.level?.flags?.arboreal ? '#' : defsyms[0].sym;
    const default_glyph = { kind: 'cmap', sym: default_sym,
                            cell: { ch: default_sym, color: NO_COLOR, dec: false } };
    let skippedrows = 0, toprow = true;

    for (let y = 0; y < ROWNO; y++) {
        let blankrow = true, lastnonblank = -1;
        const buf = [];
        for (let x = 1; x < COLNO; x++) {
            const glyph = reveal_terrain_getglyph(x, y, game.u?.uswallow,
                                                  default_glyph, subset);
            const ch = glyph_ttychar(glyph);
            buf[x - 1] = ch;
            if (ch !== ' ') { blankrow = false; lastnonblank = x - 1; }
        }
        if (!blankrow) {
            const row = buf.slice(0, lastnonblank + 1).join('');
            if (toprow) { skippedrows = 0; toprow = false; }
            for (let x = 0; x < skippedrows; x++) out.push('');
            out.push(row);                          /* map row #y */
            skippedrows = 0;
        } else {
            ++skippedrows;
        }
    }
    if (skippedrows) out.push('');
    return out;
}

// ── small helpers the block above leans on ─────────────────────────────────

// C ref: detect.c show_map_spot(x, y, cnf) — the `cnf` (Confusion) parameter
// this file's existing show_map_spot() does not take: a confused mapping skips
// 6 cells out of 7, and the engraving arm plus the #overview update are gated
// off.  rn2(7) is a CORE-stream draw and happens for EVERY cell.
async function show_map_spot_cnf(x, y, cnf) {
    if (cnf && rn2(7)) return;
    const lev = game.level?.at(x, y);
    if (!lev) return;
    lev.seenv = SVALL;
    if (lev.typ === SCORR) { lev.typ = CORR; unblock_point(x, y); }

    const oldglyph = glyph_at(x, y);
    const oldnum = lev.glyph;
    if (game.level?.flags?.hero_memory) {
        magic_map_background(x, y, 0);
        newsym(x, y);                               /* show it, if not blocked */
    } else {
        magic_map_background(x, y, 1);              /* display it */
    }
    if (!IS_FURNITURE(lev.typ)) {
        const t = d_t_at(x, y);
        const ep = engr_at(x, y);
        if (t && t.tseen) {
            map_trap(t, 1);
        } else if (ep && !cnf) {
            /* C map_engraving(ep, 1) sets only the glyph, never ep->erevealed */
            const g = engraving_glyph(lev);
            if (game.level?.flags?.hero_memory) {
                lev.invisMon = false; /* levl[x][y].glyph replaced: a remembered 'I' is gone */
                lev.glyph = engraving_to_glyph(ep);
                lev.remembered_glyph = { ch: g.ch, color: g.color, decgfx: g.dec,
                                         bwEngr: g.bwEngr };
            }
            show_glyph_cell(x, y, g.ch, g.color, g.dec, bg_attr(g));
        } else if (glyph_is_trap(oldglyph) || glyph_is_object(oldglyph)) {
            if (oldglyph.cell)
                show_glyph_cell(x, y, oldglyph.cell.ch, oldglyph.cell.color,
                                oldglyph.cell.dec);
            if (game.level?.flags?.hero_memory && oldglyph.cell) {
                lev.glyph = oldnum;
                lev.remembered_glyph = { ch: oldglyph.cell.ch,
                                         color: oldglyph.cell.color,
                                         decgfx: oldglyph.cell.dec };
            }
        }
    }
    if (!cnf && (lev.roomno ?? 0) >= ROOMOFFSET)
        await room_discovered(lev.roomno - ROOMOFFSET);
}

// C ref: detect.c cvt_sdoor_to_door(lev) — the one port; apply.js, dig.js,
// dokick.js, read.js and cmd.js import it (their private copies lacked the
// Rogue-level D_NODOOR rule: "rogue didn't have doors, only doorways").
export function cvt_sdoor_to_door(lev) {
    let newmask = (lev.doormask | 0) & ~(0x07 /* WM_MASK */);
    if (Is_rogue_level(game.u?.uz)) {
        newmask = D_NODOOR;
    } else if (!(newmask & D_LOCKED)) {
        newmask |= D_CLOSED;
    }
    lev.typ = DOOR;
    lev.doormask = newmask;
    lev.arboreal_sdoor = 0;                         /* clears 'candig' */
}


// C ref: mkobj.c findgold(chain) — the first gold pile in an inventory chain.
function findgold(chain) {
    for (const o of (chain || [])) if (o.oclass === COIN_CLASS) return o;
    return null;
}

// C ref: potion.c strange_feeling(obj, txt).  The detector is used up here,
// which is why food_detect()/object_detect()/trap_detect() return 1 and their
// callers (seffects' `*sobjp = 0`, peffects' return 1) skip their own useup.
export async function strange_feeling(obj, txt) {
    if (game.flags?.beginner || !txt)
        await pline(`You have a ${Hallucination_u() ? 'normal' : 'strange'} feeling for a moment, then it passes.`);
    else
        await pline(txt);
    if (!obj) return;
    const { trycall, useup } = await import('./invent.js');
    if (obj.dknown) await trycall(obj);
    useup(obj);
}

// C ref: drawing.c def_oc_syms[class].sym / .name (js/symbols.js owns the table).
function def_oc_sym(klass) { return def_oc_syms[klass]?.sym || 0; }
function def_oc_name(klass) { return def_oc_syms[klass]?.name || 'objects'; }
// gs.showsyms[SYM_BOULDER + SYM_OFF_X] — user-definable via SYMBOLS=; no rc in
// the covered corpus sets it, so it falls back to def_oc_syms[ROCK_CLASS].sym.
function boulder_sym() { return def_oc_syms[ROCK_CLASS]?.sym || '`'; }

// C ref: sym.h:104 is_cmap_furniture(i) — the contiguous S_upstair..S_fountain
// block (stairs, ladders, altar, grave, throne, sink, fountain).
function is_cmap_furniture(i) { return i >= S_upstair && i <= S_fountain; }

// C ref: svl.lastseentyp[x][y] — the terrain the hero last SAW at a spot,
// kept as game.lastseentyp[x][y] (display.js update_lastseentyp()).
function lastseentyp(x, y) {
    const v = game.lastseentyp?.[x]?.[y];
    return (v != null) ? v : game.level?.at(x, y)?.typ;
}

function same_glyph(a, b) {
    return a?.kind === b?.kind && a?.sym === b?.sym
        && a?.otyp === b?.otyp && a?.ttyp === b?.ttyp;
}

// C ref: display.c map_glyphinfo() -> glyphinfo.ttychar, the plain character a
// glyph draws as (dump_map's only use of it).
function glyph_ttychar(glyph) {
    if (!glyph) return ' ';
    if (glyph.sym != null) return glyph.sym;
    if (glyph.cell?.ch != null) return glyph.cell.ch;
    return ' ';
}

// C ref: detect.c mfind0() — searching and warning share the same reveal.
export async function mfind0(mtmp, via_warning) {
    if (via_warning && !warning_of(mtmp)) return -1;
    const { canspotmon, seemimicLocal, x_monnam } = await import('./uhitm.js');
    const { sensemon } = await import('./mon.js');
    const { is_hider_flag, hides_under_flag } = await import('./monflags_data.js');
    const { set_msg_xy } = await import('./hack.js');
    const x = mtmp.mx, y = mtmp.my;
    let found_something;

    if (mtmp.m_ap_type) {
        seemimicLocal(mtmp);
        found_something = true;
    } else {
        found_something = !canspotmon(mtmp);
        if (mtmp.mundetected
            && (is_hider_flag(mtmp.data) || hides_under_flag(mtmp.data)
                || mtmp.data?.mcls === 57 /* S_EEL */)) {
            if (via_warning && found_something) {
                set_msg_xy(x, y);
                await update_topl(`Your danger sense causes you to take a second ${
                    Blind() ? 'to check nearby' : 'look close by'}.`);
                await display_nhwindow_message();
            }
            mtmp.mundetected = 0;
            found_something = true;
        }
        newsym(x, y);
    }

    if (!found_something) return 0;
    if (!canspotmon(mtmp) && game.level?.at(x, y)?.invisMon) return -1;
    exercise(A_WIS, true);
    if (!canspotmon(mtmp)) {
        map_invisible(x, y);
        set_msg_xy(x, y);
        await You_feel('an unseen monster!');
    } else if (!sensemon(mtmp)) {
        const article = mtmp.mtame ? 3 /* ARTICLE_YOUR */ : 2 /* ARTICLE_A */;
        set_msg_xy(x, y);
        await pline(`You find ${x_monnam(mtmp, article, null, 0, false)}.`);
    }
    return 1;
}

// C ref: drawing.c def_char_to_objclass(ch) — first class whose symbol is `ch`,
// MAXOCLASSES when none matches (class 0 is the illegal-object placeholder).
function def_char_to_objclass_c(ch) {
    let i;
    for (i = 1; i < MAXOCLASSES; i++)
        if (ch === def_oc_syms[i].sym) break;
    return i;
}

// C ref: drawing.c def_char_to_monclass(ch) — first class whose symbol is `ch`,
// MAXMCLASSES when none matches.
function def_char_to_monclass_c(ch) {
    let i;
    for (i = 1; i < MAXMCLASSES; i++)
        if (ch === def_monsyms[i].sym) break;
    return i;
}

// C ref: drawing.c def_char_is_furniture(ch) — index into defsyms[] of the
// furniture symbol `ch` (the "stair"..."fountain" block), or -1.
function def_char_is_furniture_c(ch) {
    let furniture = false;
    for (let i = 0; i < MAXPCHARS; ++i) {
        if (!furniture && defsyms[i].explanation.startsWith('stair'))
            furniture = true;
        if (furniture) {
            if (defsyms[i].sym === ch) return i;
            if (defsyms[i].explanation === 'fountain') break;
        }
    }
    return -1;
}

const crystal_level_detects = [
    ['Delphi', 'oracle_level'],
    ["Medusa's lair", 'medusa_level'],
    ['a castle', 'stronghold_level'],
    ["the Wizard of Yendor's tower", 'wiz1_level'],
];

// C ref: detect.c:1206 use_crystal_ball(optr) — apply a crystal ball.  `box` is
// C's `struct obj **optr` as a one-field box ({ obj }); box.obj is nulled when
// the ball is used up.
export async function use_crystal_ball(box) {
    const { xname, otense } = await import('./invent.js');
    const Tobjnam_ball = (o, verb) => `${The(xname(o))} ${otense(o, verb)}`;
    const xname_ball = xname;
    const { ACURR } = await import('./weapon.js');
    const { A_INT } = await import('./const.js');
    const { consume_obj_charge, useup, makeknown } = await import('./invent.js');
    const { nomul } = await import('./hack.js');
    let obj = box.obj;
    const charged = obj.spe > 0;
    const u = game.u;

    if (Blind()) {
        await pline(`Too bad you can't see ${the(xname_ball(obj))}.`);
        return;
    }
    const { is_quest_artifact } = await import('./questpgr.js');
    const oops = is_quest_artifact(obj) ? 8 : obj.blessed ? 16 : 20;
    if (charged && (obj.cursed || rnd(oops) > ACURR(A_INT))) {
        const impair = rnd(100 - 3 * ACURR(A_INT));

        switch (rnd((obj.oartifact || obj.blessed) ? 4 : 5)) {
        case 1:
            await pline(`${Tobjnam_ball(obj, 'are')} too much to comprehend!`);
            break;
        case 2: {
            await pline(`${Tobjnam_ball(obj, 'confuse')} you!`);
            const { make_confused } = await import('./potion.js');
            await make_confused((u.uprops?.Confusion || 0) + impair, false);
            break;
        }
        case 3: {
            const { resists_blnd_u } = await import('./mhitu.js');
            if (!resists_blnd_u()) {
                await pline(`${Tobjnam_ball(obj, 'damage')} your vision!`);
                const { make_blinded_hero, BlindedTimeout } = await import('./potion.js');
                await make_blinded_hero(BlindedTimeout() + impair, false);
                if (!Blind()) await pline('Your vision clears.');
            } else {
                await pline(`${Tobjnam_ball(obj, 'assault')} your vision.`);
                await pline('You are unaffected!');
            }
            break;
        }
        case 4: {
            await pline(`${Tobjnam_ball(obj, 'zap')} your mind!`);
            const { make_hallucinated } = await import('./potion.js');
            const hh = u.uprops?.Hallucination || 0;
            await make_hallucinated(hh + impair, false, 0);
            break;
        }
        case 5: {
            await pline(`${Tobjnam_ball(obj, 'explode')}!`);
            useup(obj);
            box.obj = obj = null;                   /* it's gone */
            /* physical damage cause by the shards and force */
            const { Maybe_Half_Phys } = await import('./zap.js');
            const { losehp } = await import('./zap.js');
            await losehp(Maybe_Half_Phys(rnd(30)), 'exploding crystal ball', 0);
            break;
        }
        }
        if (obj) await consume_obj_charge(obj, true);
        return;
    }

    let implode = false;
    if (Hallucination_u()) {
        nomul(-rnd(charged ? 4 : 2));
        game.multi_reason = 'gazing into a Magic 8-Ball (tm)';
        game.nomovemsg = '';

        const { hcolor } = await import('./do_name.js');
        if (!charged) {
            await pline(`All you see is funky ${hcolor(null)} haze.`);
            if (obj.spe < 0) implode = true;        /* destroy it when it has been cancelled */
        } else {
            switch (rnd(6)) {
            case 1:
                await pline('You grok some groovy globs of incandescent lava.');
                break;
            case 2: {
                const { poly_gender } = await import('./invent.js');
                await pline(`Whoa!  Psychedelic colors, ${poly_gender() === 1 ? 'babe' : 'dude'}!`);
                break;
            }
            case 3:
                await pline(`The crystal pulses with sinister ${hcolor(null)} light!`);
                break;
            case 4:
                await You_see('goldfish swimming above fluorescent rocks.');
                break;
            case 5:
                await You_see('tiny snowflakes spinning around a miniature farmhouse.');
                break;
            default:
                await pline('Oh wow... like a kaleidoscope!');
                break;
            }
            await consume_obj_charge(obj, true);
        }
        if (!implode) return;
    }

    if (!implode) {
        /* read a single character */
        if (game.flags?.verbose !== false)
            await pline('You may look for an object, monster, or special map symbol.');
        const { yn_function } = await import('./extcmd-handlers.js');
        const ch = await yn_function('What do you look for?', null, '\0', true);
        /* Don't filter out ' ' here; it has a use */
        if (ch !== def_monsyms[S_GHOST].sym && ' \r\n\x1b'.includes(ch)) {
            if (game.flags?.verbose !== false) await pline('Never mind.');
            return;
        }

        await pline(`You peer into ${the(xname(obj))}...`);
        nomul(-rnd(charged ? 10 : 2));
        game.multi_reason = 'gazing into a crystal ball';
        game.nomovemsg = '';

        if (!charged) {
            await pline('The vision is unclear.');
            if (obj.spe < 0) implode = true;        /* destroy ball if used after being cancelled */
        } else {
            let ch2 = ch;
            makeknown(obj.otyp);
            await consume_obj_charge(obj, true);

            /* special case: accept ']' as synonym for mimic
             * we have to do this before the def_char_to_objclass check */
            if (ch2 === DEF_MIMIC_DEF) ch2 = DEF_MIMIC;

            let ret = 0, klass;
            const bsym = gs.showsyms[SYM_BOULDER + SYM_OFF_X];
            /* checking furniture before objects allows '_' to find altars
               (along with other furniture) instead of finding iron chains */
            if (def_char_is_furniture_c(ch2) >= 0) {
                ret = await furniture_detect();
            } else if ((klass = def_char_to_objclass_c(ch2)) !== MAXOCLASSES) {
                ret = await object_detect(null, klass);
            } else if ((klass = def_char_to_monclass_c(ch2)) !== MAXMCLASSES) {
                const { monster_detect } = await import('./hack.js');
                ret = (await monster_detect(null, klass)) ? 1 : 0;
            } else if (bsym && ch2 === (typeof bsym === 'number' ? String.fromCharCode(bsym) : bsym)) {
                ret = await object_detect(null, ROCK_CLASS);
            } else if (ch2 === '^') {
                ret = await trap_detect(null);
            } else {
                const i = rn2(crystal_level_detects.length);
                await You_see(`${crystal_level_detects[i][0]}, `
                            + `${level_distance(game[crystal_level_detects[i][1]])}.`);
                ret = 0;
            }

            if (ret) {
                if (!rn2(100)) /* make them nervous */
                    await You_see('the Wizard of Yendor gazing out at you.');
                else
                    await pline('The vision is unclear.');
            }
        }
        if (!implode) return;
    }
    /* no damage to hero but 'multi' has a small negative value */
    await pline(`${Tobjnam_ball(obj, 'implode')}!`);
    useup(obj);
    box.obj = null;                                 /* it's gone */
}
