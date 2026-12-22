// hack.js — multi-turn movement: run (capital HJKL / 'G' prefix), rush ('g'
// prefix) and travel ('_' / #travel).  Mirrors the run/travel machinery that
// is spread across hack.c (domove_core, lookaround, end_running,
// findtravelpath) and the moveloop_core() run continuation in allmain.c.
//
// In the C engine a run command sets svc.context.run and gm.multi, performs
// the first domove() in rhack(), and then allmain.c moveloop_core() keeps
// calling lookaround()+domove() while gm.multi stays positive.  The recorded
// tty session only captures a screen at each tty_nhgetch(); during a run no
// nhgetch() happens, so the whole run renders as a *single* recorded screen
// (the state after the run stops).  We therefore execute the entire run inline
// here — first move plus every continuation move, with the once-per-turn
// machinery (moveloop_turn) run between moves — so that the next nhgetch()
// capture sees the final post-run state with the exact cumulative RNG.

import { Detect_monsters_hero, Passes_walls_hero, See_invisible_hero } from './youprop.js';
import { game, hooks, svc_context_run, register_process_static } from './gstate.js';

import { lock_action } from './lock.js';
import { visible_region_at, region_is_poisoncloud } from './region.js';
import { ok_to_quest } from './questok.js';
import { trap_predicament } from './insight.js';
import { t_at as t_at_hk, trapname as trapname_hk, crawl_destination, Levitation_fu, Flying_fu, invocation_pos } from './trap.js';
import { domove, blocksMove, test_move_quiet, getpos_walkdir, getpos_rushdir, getpos_movecmd_effects, getpos_hint_chars, readchar_core, waterbody_name, cmd_from_func, cmd_visctrl, redraw_cmd } from './cmd.js';
import { Cmd_spkey, NHKF } from './cmd.js';
import { moveloop_turn, moveloop_input_redraw, end_turn_callbacks } from './allmain.js';
import { post_command_goto } from './allmain.js';
import { exercise } from './attrib.js';
import { A_CON, PICK_ONE, is_pool_or_lava, is_pool, CQ_CANNED, CQ_REPEAT, CMDQ_KEY, CMDQ_DIR, JUMPING, INTRINSIC, DOMOVE_WALK } from './const.js';
import { objects } from './mkobj.js';
import { Known_wwalking, Known_lwalking } from './zap.js';
import { pending_glyph_cursor, cls_flush_messages, m_at, vobj_at, covers_objects, object_glyph, trap_glyph, flush_screen, newsym, pline, update_topl, topl_more, display_nhwindow_message, wrap_topl, topl_rows, y_n, docrt, show_glyph_cell, terrain_background_glyph, getpos_is_feature_sym, getpos_find_feature, is_cmap_engraving_at, engraving_glyph, bg_attr, feel_location, canspotself, mimic_object_glyph, furniture_mimic_glyph, obj_is_generic, remember_topl, note_topl, Hallucination_u, remembered_glyph_otyp, terrain_glyph, displayed_doormask, You_feel, note_dec_prefix_msg, nh_delay_output } from './display.js';
import { putstr_message, remembered_cell, is_litcorr_cell, corr_glyph_cell, utf8_marker_bytes, note_topl_cells, getpos_cliparound, curs_map } from './display.js';
import { do_screen_description, look_at_object, look_at_monster, decode_mixed, set_pager_deps, lookat, self_seen_suffix, trap_description, glyph_prefix_is_symset_meta } from './pager.js';
import { mhidden_description } from './pager.js';
import { MHID_PREFIX, MHID_ARTICLE, MHID_REGION } from './const.js';
import { is_drawbridge_wall } from './dbridge.js';
import { fruit_from_name, the, The } from './objnam.js';
import { def_monsyms, defsyms, S_WORM_TAIL, S_GHOST, S_air, S_cloud, S_water } from './symbols.js';
import { obj_doname, whatis_pick_inventory, carried_weight, inv_weight,
         inventoryArray, is_pick, ansimpleoname, worn_extrinsic,
         floor_object_name, doname_vague_quan, distant_name_pub, paintMenuLine } from './invent.js';
import { rnd } from './rng.js';
import { vision_recalc, Blind, couldsee, cansee, Infravision } from './vision.js';
import { Invis, m_everyturn_effect, can_ooze_hero, passes_bars, bad_rock as bad_rock_mon } from './monmove.js';
import { Unblind_telepat } from './worn.js';
import { shk_blocking_door, shk_blocking_entry, blocks_way } from './shk.js';
import { nhgetch, xwaitforspace_quit, xwaitforspace_note } from './input.js';
import { is_safemon, canspotmon } from './uhitm.js';
import { ARTICLE_NONE, a_monnam, rndmonnam as rndmonnam_dn } from './do_name.js';
import { dist2, distmin, upstart } from './hacklib.js';
import { worm_cross } from './worm.js';
import { monster_by_pmidx, pmname_of_pmidx } from './makemon.js';
import { amorphous_flag, is_whirly, M1_SLITHY, throws_rocks_flag } from './monflags_data.js';
import { roles, races } from './role.js';
import { DATABASE_ENTRIES } from './data_base_data.js';
import { NO_COLOR, ATR_INVERSE, DEC_TO_UNICODE, CLR_WHITE, CLR_BRIGHT_GREEN } from './terminal.js';
import { scrolltele } from './read.js';
import { COLNO, ROWNO, STONE, ROOM, CORR, DOOR, ICE, STAIRS, LADDER, FOUNTAIN,
         POOL, MOAT, WATER, LAVAPOOL, LAVAWALL,
         D_CLOSED, D_LOCKED, D_ISOPEN, D_BROKEN, D_NODOOR, IRONBARS,
         TREE, SDOOR, SCORR, THRONE, SINK, GRAVE, ALTAR,
         DRAWBRIDGE_UP, DRAWBRIDGE_DOWN, DBWALL, DB_UNDER, DB_MOAT, DB_LAVA, DB_ICE,
         AM_MASK, AM_SANCTUM, Amask2align, A_LAWFUL, A_NEUTRAL, A_CHAOTIC, A_NONE,
         IS_WALL, IS_DOOR, IS_STWALL, IS_OBSTRUCTED, IS_FURNITURE, IS_AIR, IS_POOL, IS_LAVA,
         IS_WATERWALL, In_sokoban, Is_rogue_level, CLOUD, AIR, Is_airlevel, Is_astralevel,
         Is_waterlevel, isok, VIBRATING_SQUARE, I_SPECIAL,
         TELEDS_NO_FLAGS, def_warnsyms } from './const.js';
import { Sokoban, BUFSZ } from './const.js';

// Imports used only by the hack.c completeness block at the bottom of this file.
import { ROOMOFFSET, MOD_ENCUMBER, SLT_ENCUMBER, FOOT, WT_SQUEEZABLE_INV,
         TIP_ENHANCE, TIP_SWIM, TIP_UNTRAP_MON, TIP_GETPOS, NUM_TIPS,
         NHCORE_GETPOS_TIP, M_AP_TYPE, M_AP_FURNITURE, M_AP_OBJECT, M_AP_MONSTER,
         GFILTER_VIEW, GFILTER_AREA, RUN_TPORT, RUN_LEAP, RUN_CRAWL,
         has_mgivenname, OBJ_FLOOR } from './const.js';
import { in_rooms } from './shkroom.js';
import { inside_room } from './mkroom.js';
import { roomAt } from './roomat.js';
import { DEADMONSTER, sensemon } from './mon.js';
import { water_friction } from './mkmaze.js';
import { xname, carrying, near_capacity, ice_descr } from './invent.js';
import { makeplural } from './plural.js';
import { body_part } from './polyself.js';
import { y_monnam, ARTICLE_A, ARTICLE_YOUR, SUPPRESS_SADDLE, hliquid } from './do_name.js';
import { x_monnam } from './uhitm.js';
import { displayed_corr_is_lit, stairway_at, canseemon_shared, bot, stairs_go_down, hero_glyph, hero_drawn_char, decgfxMapChar, status_cuts_snapshot, applyDisp, apply_status_cuts, wall_angle, textwin_line, forget_nul_cells, note_corner_window } from './display.js';
import { mflags1_of, mflags2_of, M1_TUNNEL, M1_NEEDPICK, M2_PNAME, is_hider_flag } from './monflags_data.js';
import { l_nhcore_call } from './nhlua.js';
import { newuhs } from './eat.js';
import { coord_desc, gloc_filter_init, gloc_filter_done, gloc_same_area, getpos_sethilite, getpos_toggle_hilite_state, getpos_refresh, getpos_has_hilitefunc, goodpos_shown, gloc_cmap_class, known_vibrating_square_at } from './getpos.js';
import { menuHeadStyle } from './menuattr.js';

// Run direction deltas for the capital-letter run commands (and the
// 'G'/'g' prefix followed by a movement key).  C: xdir[]/ydir[].
//   y u    \ | /
//   h l  =  - . -
//   b n    / | \
const RUN_DX = { H: -1, L: 1, J: 0, K: 0, Y: -1, U: 1, B: -1, N: 1 };
const RUN_DY = { H: 0, L: 0, J: 1, K: -1, Y: -1, U: -1, B: 1, N: 1 };

export function isRunKey(ch) {
    return 'HJKLYUBN'.includes(ch);
}

// C ref: monmove.c closed_door() — a door that is shut or locked.
function closed_door(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return false;
    return IS_DOOR(loc.typ) && (loc.doormask & (D_CLOSED | D_LOCKED));
}


// C ref: mondata.h NODIAG(mnum) == (mnum == PM_GRID_BUG).
const PM_GRID_BUG = 116;

// C ref: display.h mon_visible(mon) — (!minvis || See_invisible) && !mundetected
// — PLUS lookaround()'s own M_AP_TYPE guard for a mimic posing as furniture or
// an object.  Deliberately NOT canspotmon(): mon_visible assumes the location
// is seen and ignores telepathy.
function mon_visible(mtmp) {
    if (!mtmp) return false;
    if (M_AP_TYPE(mtmp) === M_AP_FURNITURE || M_AP_TYPE(mtmp) === M_AP_OBJECT) return false;
    if (mtmp.minvis && !See_invisible_hero())
        return false;
    return !mtmp.mundetected;
}

// C ref: monst.h is_door_mappear(mon) — M_AP_FURNITURE showing a CLOSED door
// glyph.  defsym.h indices: S_vcdoor = 15, S_hcdoor = 16.
const S_vcdoor = 15, S_hcdoor = 16;
function is_door_mappear(mtmp) {
    if (M_AP_TYPE(mtmp) !== M_AP_FURNITURE) return false;
    return mtmp.mappearance === S_vcdoor || mtmp.mappearance === S_hcdoor;
}

// C ref: hack.c avoid_moving_on_liquid(x, y, msg) — TRUE when the runner should
// stop rather than step into visible water/lava.  Known_lwalking/Known_wwalking
// are FALSE for any hero here (no boots granted), so "safe to traverse" reduces
// to the airborne case.  A local copy of cmd.js's file-private identical helper.
function avoid_moving_on_liquid(x, y) {
    const u = game.u;
    const loc = game.level?.at(x, y);
    const typ = loc ? loc.typ : STONE;
    const hereTyp = game.level?.at(u.ux, u.uy)?.typ ?? STONE;
    const in_air = !!(Levitation_fu() || Flying_fu());
    const run = game.context?.run || 0;
    if ((typ === hereTyp
         || (run < 2 && (!IS_LAVA(typ) || in_air))
         || game.context?.travel)
        && (in_air || Known_lwalking() || (is_pool(x, y) && Known_wwalking()))
        && !(typ === WATER || typ === LAVAWALL))
        return false; // liquid is safe to traverse
    if ((is_pool(x, y) || IS_LAVA(typ)) && (loc?.seenv || 0))
        return true;
    return false;
}

// C ref: hack.c:2443-2460 avoid_moving_on_trap() — true when <x,y> holds a seen
// trap, excluding the vibrating square (a trap only in implementation, treated
// as terrain).  The old `t.ttyp !== undefined` guard was a no-op that let a
// seen vibrating square wrongly stop a run.  C's `msg` param ("You stop in
// front of <a trap>." under mention_walls) is emitted instead at cmd.js's
// avoid_running_into_trap() call site, since this synchronous lookaround()
// already omits every mention_walls message (cf. hack.c:3968's closed-door arm).
export function avoid_moving_on_trap(x, y) {
    const traps = game.level?.traps || [];
    for (const t of traps) {
        if (t.tx === x && t.ty === y && t.tseen && t.ttyp !== VIBRATING_SQUARE)
            return true;
    }
    return false;
}

// C ref: hack.c end_running() — stop a run/travel: clear context.run and
// (for travel) context.travel / context.mv; cancel gm.multi.
export function end_running(and_travel) {
    const c = game.context;
    // C ref: hack.c:4132-4137 — `if (svc.context.run) { svc.context.run = 0;
    // if (flags.time) disp.time_botl = TRUE; ... }`: moveloop() suppressed
    // time_botl while the run lasted, so T: is republished once it stops.
    const was_running = svc_context_run();
    if (was_running && game.flags?.time)
        game.time_botl = true;
    if (c.run) c.run = 0;
    c.run_leftover8 = 0; // see travel_walk()
    // C has ONE svc.context.run; this port splits it in two.  cmd.js's
    // `context.stale_run` carries the same variable across a bad_command
    // (rhack() returns without reset_cmd_vars(), so 'g' <space> 'b' still
    // rushes), so every C site that clears svc.context.run has to clear it
    // too, or the run outlives C's: ms-five-deaths step 567 rushed into the
    // newt instead of attacking it, because the 'g' from step 561 was still
    // armed after the meal that interrupted it (no attack, no turn, 11
    // recorded draws lost).  `context.run_prefix` is NOT cleared here: that
    // one stands in for rhack()'s LOCAL prefix_seen, which C's end_running()
    // cannot reach either.  `context.stale_rush` (gd.domove_attempting's
    // DOMOVE_RUSH bit) is likewise NOT cleared: end_running() never touches
    // domove_attempting, so a g/G residue keeps its rush arm after the run
    // value is gone (bl045: a quaffed potion's losehp() ended the run, yet the
    // next 'k' still became a counted walk that "You are in full health."
    // interrupts).
    c.stale_run = 0;
    c.cmd_stale_run = 0;
    // C ref: hack.c end_running(): classify_terrain() suppresses setting disp.botl
    // while running, so once the run stops recompute against an unclassified
    // iflags.terrain_typ to catch a change.
    if (was_running && game.flags?.terrainstatus) {
        (game.iflags = game.iflags || {}).terrain_typ = 37; /* MAX_TYPE */
        hooks.classify_terrain?.();
    }
    if (and_travel) {
        c.travel = c.travel1 = c.mv = 0;
    }
    // C ref: hack.c:4151 `selection_free(gt.travelmap)` — the set of squares
    // this travel session has already stepped through is per-session; a stale
    // one makes the next travel stop with "You stop, unsure which way to go."
    // on its very first step.  Freed unconditionally, NOT under `and_travel`.
    game.travelmap = null;
    if (game.multi > 0) game.multi = 0;
}
hooks.end_running = end_running;

// C ref: hack.c nomul() — interrupt a multi-turn action, or (nval < 0) make the
// hero helpless/busy for |nval| turns (`if (multi < nval) return; multi = nval`).
// The negative path is needed for #jump (nomul(-1)): it makes the moveloop run
// that turn fully without the hero acting again, so a Fast hero's leftover
// movement isn't spent as a free action right after the jump (seed4500).
export function nomul(nval = 0) {
    if ((game.multi ?? 0) < nval) return;
    // C ref: hack.c nomul() `disp.botl |= (gm.multi >= 0);`
    if ((game.multi ?? 0) >= 0) game.botl = true;
    // C ref: hack.c:4166-4167 — u.uinvulnerable = FALSE (ctrl-C kludge) and
    // u.usleep = 0.  Without the usleep reset a hero who wakes or whose
    // sleep is cut short stays Unaware() (gethungry's extra rn2(10)).
    if (game.u) { game.u.uinvulnerable = false; game.u.usleep = 0; }
    game.multi = nval;
    if (nval === 0) game.multi_reason = null;
    // C ref: hack.c nomul() `end_running(TRUE)` — the travel/mv clear used to
    // be inlined here, which dropped end_running()'s OTHER half: the run
    // itself.  stop_occupation() -> nomul(0) is how C ends a run when a meal
    // or a monster interrupts it.
    end_running(true);
    if (game._cmdq_canned) game._cmdq_canned.length = 0;
    game._cmdqAbandonRetry = true;
}

// C ref: allmain.c:684 stop_occupation().  This port splits C's single
// go.occupation into one flag per activity, so the table supplies each one's
// set_occupation() txt.  Every activity here uses a fixed string except dig
// (dig.c use_pick_axe2() passes "digging" or "chopping" depending on whether
// a pick or an axe is wielded), so a table entry's txt MAY be a thunk read at
// stop time instead of a literal — cmd.js's set_occupation() already stashes
// exactly that string on game.occupation_txt for every occupation, dig
// included, so the thunk just reads it back.
const OCC_SLOTS = [
    ['_search_occupation', 'searching'],           // cmd.c:1847
    ['_wait_occupation', 'waiting'],               // cmd.c:1931
    ['_study_occupation', 'studying'],             // spell.c:639
    ['_wipe_occupation', () => game.occupation_txt || 'wiping off your face'],  // do.c:2394
    ['_tin_occupation', 'opening the tin'],        // eat.c:1723 start_tin()
    ['_engrave_occupation', 'engraving'],          // engrave.c:1244 doengrave()
    ['_dig_occupation', () => game.occupation_txt || 'digging'], // dig.c:1311/1356 use_pick_axe2()
    ['_takeoff_occupation', () => game.context.takeoff.disrobing], // do_wear.c:2985
    ['_trap_occupation', () => game.occupation_txt || 'setting the trap'], // apply.c:2864/2910 use_trap()
    // C stores lock_action()'s string when the occupation starts: a door a
    // monster unlocks mid-attempt still reads "You stop picking the lock."
    ['_picklock_box', () => game.occupation_txt || lock_action(game.xlock)],   // lock.c:400/654 pick_lock()
    ['_force_box', 'forcing the lock'],                 // lock.c:735 doforce()
];

// C ref: eat.c food_xname(food, the_pfx) — reimplemented here (eat.js keeps its
// copy file-private) so the interrupted-meal line names the food exactly the
// way eat.js's own "You finish eating <X>." does.
async function occ_food_xname(otmp, the_pfx) {
    const { food_xname_async } = await import('./eat.js');
    return food_xname_async(otmp, the_pfx);
}

// C ref: allmain.c moveloop_core():485 `if (gm.multi >= 0 && go.occupation)` —
// is go.occupation set?  Only the slots stop_occupation() can actually clear are
// listed: a wider list would let dochugw() call stop_occupation() on an
// engraving/lock-forcing hero and have it silently do nothing.
export function occupation_active() {
    for (const [slot] of OCC_SLOTS) if (game[slot]) return true;
    return !!game._eat_occupation;
}
hooks.occupation_active = occupation_active;

export async function stop_occupation(append = false) {
    // C allmain.c clears CQ_CANNED even when no occupation is active.
    // The flag also cancels post-wield retries whose turns run inline.
    game._cmdqAbandonRetry = true;
    if (game._cmdq_canned) game._cmdq_canned.length = 0;
    for (const [slot, txt] of OCC_SLOTS) {
        if (!game[slot]) continue;
        game[slot] = null;
        // update_topl, not pline: C's You("stop %s.") lands on a topline that
        // already holds this turn's messages ("It hits!  You stop waiting."),
        // and only update_topl appends instead of replacing.
        await update_topl(`You stop ${typeof txt === 'function' ? txt() : txt}.`);
        game.botl = true; /* in case u.uhs changed */
        nomul(0);
        return;
    }
    // C ref: allmain.c:687 `if (!maybe_finished_meal(TRUE)) You("stop %s.",
    // go.occtxt)`, occtxt = eat.c:2072's "eating <food_xname(otmp, TRUE)>".
    // Used to end a meal SILENTLY, dropping the "You stop eating the food
    // ration." line for every monster that interrupts a mid-meal hero
    // (monmove.js's two stop_occupation() calls).
    if (game._eat_occupation) {
        const v = game.context?.victual;
        // maybe_finished_meal(TRUE): a meal whose bites are already used up is
        // FINISHED here instead (done_eating prints "You finish eating X."),
        // and no "You stop" line is emitted.
        if (v?.piece && (v.usedtime | 0) >= (v.reqtime | 0)) {
            game._eat_occupation = null;   /* C: occupation = 0 for do_reset_eat */
            const { eatfood_step } = await import('./eat.js');
            await eatfood_step();
        } else {
            game._eat_occupation = null;
            const msg = `You stop eating ${
                v?.piece ? await occ_food_xname(v.piece, true) : 'your meal'}.`;
            if (append) await update_topl(msg);
            else await pline(msg);
        }
        game.botl = true; /* in case u.uhs changed */
        nomul(0);
        return;
    }
    if ((game.multi ?? 0) >= 0) nomul(0);
}

// C ref: hack.c lookaround() — examine the 8 cells around the hero after a
// run/travel step and decide whether to stop (nomul) or keep going, possibly
// turning to follow a corridor.  Stop messages honor mention_walls.
export async function lookaround() {
    const u = game.u;
    const c = game.context;
    let x0 = 0, y0 = 0, m0 = 1, i0 = 9;
    let corrct = 0, noturn = 0;
    let i;
    let stop = false;

    // C ref: hack.c:3906-3911 — a grid bug that polymorphed mid-run (or travels
    // to a diagonal "general direction" guess) stops dead rather than
    // continuing on a diagonal, and says so.  NODIAG(mnum) == (mnum ==
    // PM_GRID_BUG).
    if (u.umonnum === PM_GRID_BUG && u.dx && u.dy) {
        await pline('You cannot move diagonally.');
        nomul(0);
        return;
    }

    // C ref: hack.c:3912 `if (Blind || svc.context.run == 0) return;` — a BLIND
    // runner does no scanning at all (no corridor turn, no stop-for-monster/
    // object).  Dropping the Blind half made a blinded hero follow corridor
    // corners and halt on things it can't see, landing off-square vs C.
    if (Blind() || c.run === 0) return;

    // Mirror C's `goto stop` / `goto bcorr` with labelled loops: STOP breaks
    // the whole scan and ends the run; bcorr is the corridor-accounting block
    // entered by several terrain cases.
    outer:
    for (let x = u.ux - 1; x <= u.ux + 1; x++) {
        for (let y = u.uy - 1; y <= u.uy + 1; y++) {
            const infront = (x === u.ux + u.dx && y === u.uy + u.dy);

            if (!isok(x, y) || (x === u.ux && y === u.uy)) continue;
            // C ref: hack.c:3923 — a grid bug ignores its diagonals entirely.
            if (u.umonnum === PM_GRID_BUG && x !== u.ux && y !== u.uy) continue;

            const loc = game.level?.at(x, y);
            const typ = loc ? loc.typ : STONE;
            const mtmp = m_at(x, y);

            // can we see a monster there?
            // C ref: hack.c:3927 — test is M_AP_TYPE != FURNITURE/OBJECT &&
            // mon_visible(), NOT canspotmon(): a concealed mimic (wall/object
            // disguise) or a monster sensed only via telepathy/detection never
            // stops the run.
            if (mtmp && mon_visible(mtmp)) {
                if ((c.run !== 1 && !is_safemon(mtmp))
                    || (infront && !c.travel)) {
                    if (game.flags?.mention_walls) {
                        set_msg_xy(x, y);
                        const name = a_monnam(mtmp);
                        await pline(`${name.charAt(0).toUpperCase()}${name.slice(1)} blocks your path.`);
                    }
                    stop = true; break outer;
                }
            }

            // stone is never interesting
            if (typ === STONE) continue;
            // ignore the square we're moving away from
            if (x === u.ux - u.dx && y === u.uy - u.dy) continue;

            // bcorr flag: whether this cell should be handled as a corridor
            let bcorr = false;

            // stop for seen traps, sometimes
            if (avoid_moving_on_trap(x, y)) {
                // C ref: hack.c:3950 passes msg = (infront && run > 1); the
                // message itself is avoid_moving_on_trap()'s (hack.c:2452-2456).
                if (infront && c.run > 1 && game.flags?.mention_walls) {
                    const t = t_at_hk(x, y);
                    set_msg_xy(x, y);
                    await pline(`You stop in front of ${an(trapname_hk(t.ttyp, false))}.`);
                }
                if (c.run === 1) {
                    bcorr = true; // "if you must"
                } else if (infront) {
                    stop = true; break outer;
                }
            }

            if (!bcorr) {
                if (IS_OBSTRUCTED(typ) || typ === ROOM || IS_AIR(typ) || typ === ICE) {
                    continue;
                } else if (closed_door(x, y) || (mtmp && is_door_mappear(mtmp))) {
                    // C ref: hack.c:3963 — a mimic posing as a door counts as
                    // a closed door here.
                    if (x !== u.ux && y !== u.uy) continue; // ignore if diagonal
                    if (c.run !== 1 && !c.travel) {
                        if (game.flags?.mention_walls) {
                            set_msg_xy(x, y);
                            await pline('You stop in front of the door.');
                        }
                        stop = true; break outer;
                    }
                    bcorr = true; // orthogonal to a closed door -> corridor
                } else if (typ === CORR) {
                    bcorr = true;
                } else if (is_pool_or_lava(x, y)) {
                    // C ref: hack.c:4004 — a runner stops at the edge of water
                    // or lava it can see, instead of wading in.  Dropping this
                    // arm let every run walk straight into a known moat.
                    if (infront && avoid_moving_on_liquid(x, y)) {
                        // C ref: hack.c:2481-2486 (called with msg = TRUE here).
                        if (game.flags?.mention_walls) {
                            set_msg_xy(x, y);
                            await pline(`You stop at the edge of the ${
                                hliquid(is_pool(x, y) ? 'water' : 'lava')}.`);
                        }
                        stop = true; break outer;
                    }
                    continue;
                } else {
                    // e.g. objects or trap or stairs
                    if (c.run === 1) {
                        bcorr = true;
                    } else if (c.run === 8) {
                        continue;
                    } else {
                        if (mtmp) continue;
                        if (((x === u.ux - u.dx) && (y !== u.uy + u.dy))
                            || ((y === u.uy - u.dy) && (x !== u.ux + u.dx)))
                            continue;
                        stop = true; break outer;
                    }
                }
            }

            // ---- bcorr: corridor accounting ----
            const here = game.level?.at(u.ux, u.uy);
            if (here && here.typ !== ROOM) {
                if (c.run === 1 || c.run === 3 || c.run === 8) {
                    i = dist2(x, y, u.ux + u.dx, u.uy + u.dy);
                    if (i > 2) continue; // not on/adjacent to where we're going
                    if (corrct === 1 && dist2(x, y, x0, y0) !== 1) noturn = 1;
                    if (i < i0) {
                        i0 = i;
                        x0 = x;
                        y0 = y;
                        m0 = mtmp ? 1 : 0;
                    }
                }
                corrct++;
            }
        }
    }

    if (stop) { nomul(0); return; }

    if (corrct > 1 && c.run === 2) {
        if (game.flags?.mention_walls)
            await pline('The corridor widens here.');
        nomul(0); return;
    }
    if ((c.run === 1 || c.run === 3 || c.run === 8)
        && !noturn && !m0 && i0
        && (corrct === 1 || (corrct === 2 && i0 === 1))) {
        // make sure that we do not turn too far
        if (i0 === 2) {
            if (u.dx === y0 - u.uy && u.dy === u.ux - x0) i = 2;       // turn right
            else i = -2;                                              // turn left
        } else if (u.dx && u.dy) {
            if ((u.dx === u.dy && y0 === u.uy) || (u.dx !== u.dy && y0 !== u.uy)) i = -1;
            else i = 1;
        } else {
            if ((x0 - u.ux === y0 - u.uy && !u.dy) || (x0 - u.ux !== y0 - u.uy && u.dy)) i = 1;
            else i = -1;
        }

        i += (u.last_str_turn || 0);
        if (i <= 2 && i >= -2) {
            u.last_str_turn = i;
            u.dx = x0 - u.ux;
            u.dy = y0 - u.uy;
        }
    }
}

// C ref: hack.c:2765-2777 domove_core() — "Don't attack if you're running, and
// can see it; it's fine to displace pets, though".  Called from cmd.js domove()
// at C's position: AFTER impaired_movement() redirects a confused hero, so the
// square tested is the one actually entered.  Testing it before the redirect
// made a confused rush swing at its own pet (is_safemon() is FALSE under
// Confusion for every monster, so the pet reads as "hostile" and stops the
// rush without spending the turn).
export function run_stop_for_monster_at(x, y) {
    if (!svc_context_run()) return false;
    const mtmp = m_at(x, y);
    // C ref: hack.c:2768-2772 — `!Blind && mon_visible(mtmp) && (M_AP_TYPE not
    // FURNITURE/OBJECT ...)` or sensemon().  A mimic posing as an object or
    // furniture does NOT stop the run: the hero bumps into it and
    // stumble_onto_mimic() reveals it.  mon_visible() above already folds in
    // that M_AP guard (Protection_from_shape_changers is never set here).
    if (mtmp && !is_safemon(mtmp) && ((!Blind() && mon_visible(mtmp)) || sensemon(mtmp))) {
        nomul(0);
        game.context.move = 0;
        return true;
    }
    return false;
}


// Run the per-turn machinery for the step that just elapsed.  C: the top of
// allmain.c moveloop_core() runs this when svc.context.move is set.
async function takeTurn() {
    if (!game.extensions?.modules.length) await post_command_goto();
    // C ref: allmain.c:200 — the next moveloop_core() iteration re-enters a
    // wish deferred by term_gone before its context.move block.
    if (game.context?.resume_wish) {
        const { makewish } = await import('./extcmd-handlers.js');
        await makewish();
    }
    await moveloop_turn();
    // C ref: allmain.c moveloop_core():513 — `u.umoved = FALSE;` follows every
    // iteration's turn processing.  moveloop_core()'s own reset (allmain.js)
    // is skipped when an inline run/travel turn hands a helpless hero back
    // (sleeping-gas trap mid-run): the next turn then read a stale TRUE and
    // rolled the riding hero's mcalcmove(usteed) extra rn2(NORMAL_SPEED).
    if (game.u) game.u.umoved = false;
}

// Drive an entire run/travel.  `run` is the C svc.context.run value (1 = run
// via capital-letter / shift-dir, 2 = rush 'g', 3 = run 'G', 8 = travel).
// On entry u.dx/u.dy already hold the initial direction.  Returns nothing;
// game.context.move is left at 0 (all elapsed turns were taken inline, so the
// moveloop must NOT schedule another).
async function run_movement(run) {
    const u = game.u;
    const c = game.context;
    // C ref: cmd.c:3785-3801, only a pending WALK clears forcefight.
    // Travel can consume that bit while leaving forcefight set for later runs.
    const walk = !!(game.domove_attempting & DOMOVE_WALK);
    c.run = walk ? svc_context_run() : run;
    if (walk) {
        if (game.multi) c.mv = true;
        await domove(u.dx, u.dy);
        c.forcefight = 0;
        return;
    }
    c.mv = true;
    u.last_str_turn = 0;
    if (!game.multi) game.multi = Math.max(COLNO, ROWNO);

    // First move (C: performed in rhack()).  The "monster in the way stops the
    // run" test lives inside domove(), after impaired_movement() — see
    // run_stop_for_monster_at().
    await domove(u.dx, u.dy);
    await end_turn_callbacks();    // allmain.c:558, end of this iteration

    // Continuation loop (C: allmain.c moveloop_core while gm.multi > 0).
    let spent_free = false;
    for (;;) {
        if (!c.move) { spent_free = true; break; }  // blocked move: no turn, stop running

        // The move happened: run its once-per-turn machinery.
        // (the door/furniture stop, C hack.c:2937-2942, runs inside domove())
        await takeTurn();

        if (game.multi <= 0) {
            // nomul triggered -> stop after this turn.  A helpless hero
            // (multi < 0, e.g. seduced into taking off armor) still finishes
            // THIS moveloop_core() iteration in C: find_ac() and bot() run
            // before the next iteration's monster movement, so an AC change
            // from the turn's events is on the status line first.
            if (game.multi < 0) {
                await moveloop_input_redraw();
                await moveloop_bot(); // allmain.c:474-483 curs_on_u() flushes the map
            }
            break;
        }

        // The next step is a new moveloop_core() iteration in C: its
        // once-per-input head runs before lookaround()+domove().
        await moveloop_input_redraw();
        await moveloop_bot();          // moveloop_core()'s bot()/timebot() check

        await lookaround();            // may stop (multi=0) or turn the path
        await runmode_delay_output();  // allmain.c:517, between lookaround and domove
        if (game.multi <= 0) break;

        // C: `if (gm.multi < COLNO && !--gm.multi) end_running(TRUE);` — the
        // decrement is INSIDE the short-circuit, so a run starting at
        // max(COLNO,ROWNO)==COLNO never counts down; it ends only via
        // lookaround()/domove().  The old `else` decrement wrongly capped
        // every run at COLNO continuation steps.
        // When the count runs out, end_running() clears context.run/mv but
        // C still falls through to this iteration's domove(): a count of N
        // takes N steps, the last one as a plain (non-running) move.
        if (game.multi < COLNO) {
            game.multi -= 1;
            if (game.multi === 0) end_running(true);
        }

        // C ref: allmain.c moveloop_core():526 — every continuation step calls
        // domove() directly (not via rhack()/set_move_cmd()), so
        // gd.domove_attempting is 0 and domove()'s smudge/bubble block never
        // runs (see domove()'s comment in cmd.js).  `false` reproduces that:
        // only the run's FIRST domove() (above) may smudge/nudge.
        await domove(u.dx, u.dy, false);
        await end_turn_callbacks();    // allmain.c:558, end of this iteration
    }

    // C ref: allmain.c:380 — a NEGATIVE gm.multi (nh_timeout()'s FUMBLING
    // `slip_or_trip(); nomul(-2)` fired mid-run) is the helpless countdown, and
    // moveloop_core still owes those turns.  Zeroing it here skipped the
    // paralysis turn and returned to the prompt a monster-turn early.
    // travel_walk() (js/hack.js:983) already had this guard.
    const helpless = (game.multi ?? 0) < 0;
    // C ref: end.c:733 savelife() sets `gm.multi = -1` directly, with no
    // nomul() and so no end_running(): svc.context.run outlives the averted
    // death and keeps suppressing time_botl (allmain.c:262) until a movement
    // or zero-time command resets it (cmd.c:3826-3832).
    if (!c._savelife_run)
        end_running(true);
    // Every elapsed turn was processed inline above; tell the moveloop no
    // further per-turn work is owed for this command.
    // C ref: end.c savelife() leaves svc.context.move = 0 when a step's own
    // spoteffects() (lava_effects -> done(BURNING), declined in wizard mode)
    // is lifesaved while multi = -1: that command spent no time, so the next
    // moveloop_core() skips the monster phase and runs find_ac() before the
    // nomovemsg countdown (mir20009804-knight-coverage step 1749 AC).
    if (!helpless) { c.move = 0; game.multi = 0; } else if (!spent_free) { c.move = 1; }
}

// ─────────────────────────────────────────────────────────────────────────
// findtravelpath() — the travel ('_' / #travel) shortest-path search.
// C ref: hack.c:1266 findtravelpath(), hack.c:991 test_move()'s TEST_TRAV and
// TEST_TRAP modes, hack.c:1531 is_valid_travelpt().
// ─────────────────────────────────────────────────────────────────────────

// C ref: hack.c:67-69 — findtravelpath() modes.
const TRAVP_TRAVEL = 0, TRAVP_GUESS = 1, TRAVP_VALID = 2;
// C ref: hack.h:1316-1319 — test_move() modes.
const DO_MOVE = 0, TEST_TRAV = 2, TEST_TRAP = 3;
// C ref: objects.h — BOULDER's otyp (mkobj.js's value; imported by value so
// hack.js does not pull the object-creation module into its import cycle).
const BOULDER = 475;
// C ref: monst.h MZ_LARGE (MZ_TINY 0, MZ_SMALL 1, MZ_MEDIUM/MZ_HUMAN 2).
const MZ_LARGE = 3;
// C ref: include/weight.h:22 WT_TOOMUCH_DIAGONAL — carried weight above which
// the hero cannot squeeze through a tight diagonal gap.
const WT_TOOMUCH_DIAGONAL = 600;
// C ref: objects.h — WAN_DIGGING's otyp (mkobj.js's value, see BOULDER above).
const WAN_DIGGING = 428;

// C ref: decl.c:77-82 — xdir[]/ydir[] read through dirs_ord[], i.e. the four
// cardinals (W, N, E, S) before the four diagonals (NW, NE, SE, SW).  The BFS
// explores neighbours in exactly this order and the FIRST direction that
// reaches the hero wins, so this order decides which of several equally-short
// paths the hero actually walks — get it wrong and every subsequent square
// differs from C.
const TRAVEL_DIRS = [
    [-1, 0], [0, -1], [1, 0], [0, 1],    // DIR_W, DIR_N, DIR_E, DIR_S
    [-1, -1], [1, -1], [1, 1], [-1, 1],  // DIR_NW, DIR_NE, DIR_SE, DIR_SW
];

function u_at(x, y) { const u = game.u; return !!u && u.ux === x && u.uy === y; }

// C ref: trap.h t_at(x,y).
function t_at(x, y) {
    for (const t of (game.level?.traps || []))
        if (t.tx === x && t.ty === y) return t;
    return null;
}

// C ref: mkobj.c sobj_at(BOULDER, x, y).  This port keeps level.objects as one
// flat list rather than the per-cell chain invent.js's sobj_at() indexes, so
// scan it the way teleport.js's own copy does.
function boulder_at(x, y) {
    for (const o of (game.level?.objects || []))
        if (o.otyp === BOULDER && o.ox === x && o.oy === y
            && (o.where === OBJ_FLOOR)) return true;
    return false;
}

// C ref: hack.c doorless_door(x,y) — a doorway that lacks its door.  Every
// rogue-level doorway counts as having one so diagonal access is barred there.
function doorless_door(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc || !IS_DOOR(loc.typ)) return false;
    if (Is_rogue_level(game.u?.uz)) return false;
    return !((loc.doormask || 0) & ~(D_NODOOR | D_BROKEN));
}

// C ref: hack.h Passes_walls.  No polyform in this port sets it, and cmd.js's
// blocksMove()/domove() ignore phasing too, so the BFS and the actual walk
// agree; kept as a named predicate so the guards below read like C.
function Passes_walls() { return Passes_walls_hero(); }


// C ref: hack.c:937 bad_rock(mdat,x,y).  tunnels(mdat) && may_dig() only
// relaxes this for a rock-eating polyform, which no covered hero takes.
// C ref: mondata.h tunnels(ptr) && !needspick(ptr) for the hero's own form (an
// umber hulk eats through rock and doors without a pick).
function hero_tunnels_unpicked() {
    const ptr = youmonst_data();
    if (!ptr) return false;
    const f1 = mflags1_of(ptr);
    return (f1 & M1_TUNNEL) !== 0 && (f1 & M1_NEEDPICK) === 0;
}

function bad_rock(x, y) {
    return bad_rock_mon(youmonst_data(), x, y);
}

// C ref: hack.c cant_squeeze_thru(&youmonst) — 0 fits, 1 too big,
// 2 possessions won't fit, 3 Sokoban. Vampire forms eligible for can_fog()
// are smaller than MZ_LARGE, so that exemption cannot affect the hero.
export function cant_squeeze_thru_hero() {
    if (Passes_walls()) return 0;
    const ptr = youmonst_data();
    if (ptr && (ptr.msize ?? 0) >= MZ_LARGE
        && !(amorphous_flag(ptr) || is_whirly(ptr) || ptr.mcls === S_GHOST
             || (mflags1_of(ptr) & M1_SLITHY) !== 0))
        return 1;
    if (carried_weight() > WT_TOOMUCH_DIAGONAL) return 2;
    if (game.level?.flags?.sokoban_rules) return 3;
    return 0;
}

// C ref: hack.c:139-162 — a hero with a light enough inventory can squeeze
// onto a boulder even while carrying items.
export function could_move_onto_boulder(sx, sy) {
    const u = game.u;
    if (Passes_walls()) return true;
    if (u?.usteed) return false;
    const ptr = youmonst_data();
    if (ptr && throws_rocks_flag(ptr)) {
        const lev = game.level;
        return !u.dx || !u.dy
            || !(IS_OBSTRUCTED(lev?.at(u.ux, sy)?.typ ?? STONE)
                 && IS_OBSTRUCTED(lev?.at(sx, u.uy)?.typ ?? STONE));
    }
    if (ptr && (ptr.msize ?? MZ_LARGE) < 1 /* MZ_SMALL */) return true; // verysmall
    return !inventoryArray().length || inv_weight() <= -WT_SQUEEZABLE_INV;
}


// C ref: hack.c:991 test_move(ux,uy,dx,dy,mode), restricted to the two modes
// findtravelpath() asks about: TEST_TRAV ("could the hero ever walk this step")
// and TEST_TRAP ("would this step cross a known trap or liquid").  The DO_MOVE
// and TEST_MOVE arms live in cmd.js (domove / test_move_quiet); this copy
// prints nothing, opens nothing and pushes nothing.
//
// Note the two mode-specific control-flow quirks that matter:
//   * a CLOSED door is not rejected here — C `goto testdiag`s past the
//     `return FALSE`, so travel may route through doors it will open;
//   * `if (mode == TEST_TRAP) return FALSE` sits BEFORE the boulder block, so
//     TEST_TRAP never reaches it.
function test_move_trav(ux, uy, dx, dy, mode) {
    game.context.door_opened = false; // C ref: hack.c:1001
    const x = ux + dx, y = uy + dy;
    if (!isok(x, y)) return false;
    const lev = game.level;
    const tmpr = lev?.at(x, y);
    const typ = tmpr ? tmpr.typ : STONE;

    if (IS_OBSTRUCTED(typ) || typ === IRONBARS) {
        // C ref: hack.c:1011-1066 — the escapes are Passes_walls+may_passwall,
        // iron bars for a Passes_walls/passes_bars() form (an amorphous green
        // slime or fog cloud flows between the bars), and a rock-eating
        // tunneller without a pick.  Underwater and flags.autodig return FALSE
        // here (the autodig arm only digs for DO_MOVE), as does everything else
        // for a non-DO_MOVE mode.
        const may_passwall = !(IS_STWALL(typ)
                               && (((tmpr?.wall_info | 0) & 0x10 /* W_NONPASSWALL */) !== 0));
        if (Passes_walls() && may_passwall) {
            /* do nothing */
        } else if (game.u?.uinwater) {
            return false;
        } else if (typ === IRONBARS) {
            if (!(Passes_walls() || passes_bars(youmonst_data()))) return false;
        } else if (!hero_tunnels_unpicked()) {
            return false;
        }
    } else if (IS_DOOR(typ)) {
        // C ref: hack.c:1074-1136.  A closed door is walked through by a
        // Passes_walls / can_ooze / rock-eating-tunneller form, which skips the
        // `testdiag` diagonal check entirely; Underwater refuses; everyone else
        // `goto testdiag`s for TEST_TRAV/TEST_TRAP (so travel may route through
        // a door it will have to open) and returns FALSE for the other modes.
        // An open or doorless door goes straight to testdiag.
        let testdiag = true;
        if (closed_door(x, y)) {
            if (Passes_walls() || can_ooze_hero(youmonst_data())) {
                testdiag = false;
            } else if (game.u?.uinwater) {
                return false;
            } else if (hero_tunnels_unpicked()) {
                testdiag = false;
            } else if (mode !== TEST_TRAV && mode !== TEST_TRAP) {
                return false;
            }
        }
        // hack.c:1140 block_door() plines in every mode; queued until the next message
        if (testdiag && dx && dy && !Passes_walls() && (!doorless_door(x, y) || shk_blocks(shk_blocking_door(x, y))))
            return false;
    }

    if (dx && dy && bad_rock(ux, y) && bad_rock(x, uy)) {
        if (cant_squeeze_thru_hero() !== 0) return false;
    } else if (dx && dy && worm_cross(ux, uy, x, y)) {
        return false;
    }

    // C ref: hack.c:1180 — "Pick travel path that does not require crossing a
    // trap.  Avoid water and lava using the usual running rules (but not
    // u.ux/u.uy because findtravelpath walks toward u.ux/u.uy)."
    if (svc_context_run() === 8 && mode !== DO_MOVE && !u_at(x, y)) {
        const t = t_at(x, y);
        if (t && t.tseen && t.ttyp !== VIBRATING_SQUARE)
            return (mode === TEST_TRAP);
        // Known_wwalking / Known_lwalking are FALSE for a hero without the
        // boots, so the "liquid is safe" escape reduces to being airborne.
        if ((tmpr?.seenv || 0) && is_pool_or_lava(x, y)) {
            const airborne = !!(Levitation_fu() || Flying_fu()
                || (is_pool(x, y) ? Known_wwalking()
                    : (Known_lwalking() && IS_LAVA(lev?.at(ux, uy)?.typ))));
            if (IS_WATERWALL(typ) || typ === LAVAWALL || !airborne)
                return (mode === TEST_TRAP);
        }
    }

    if (mode === TEST_TRAP)
        return false; /* do not move through traps */

    const ust = lev?.at(ux, uy);
    // No diagonal move OUT of a doorway that still has its door.  (block_entry()
    // is the shopkeeper case again.)
    if (dx && dy && !Passes_walls() && ust && IS_DOOR(ust.typ)
        && (!doorless_door(ux, uy) || shk_blocks(shk_blocking_entry(x, y)))) // hack.c:1209
        return false;

    if (boulder_at(x, y) && (Sokoban() || !Passes_walls())) {
        // (the `mode != TEST_TRAV && run >= 2` arm above this one in C is
        // unreachable from here: TEST_TRAP already returned.)
        if (Sokoban())
            return false; /* never travel through boulders in Sokoban */
        // don't pick two boulders in a row, unless there's a way thru
        if (boulder_at(ux, uy)) {
            if (!Passes_walls() && !could_move_onto_boulder(ux, uy)
                && !hero_tunnels_unpicked() && !carrying_digging_tool())
                return false;
        }
    }
    return true;
}
const shk_blocks = (shkp) => !!shkp && !!(game._noticeQueue ||= []).push({ text: blocks_way(shkp), x: 0, y: 0 });

// C ref: hack.c:1247 — `carrying(PICK_AXE) || carrying(DWARVISH_MATTOCK)
// || (carrying(WAN_DIGGING) && !oc_name_known)`; is_pick() covers both digging
// weapons, and an unidentified wand of digging is the third way through.
function carrying_digging_tool() {
    for (const o of inventoryArray()) {
        if (is_pick(o)) return true;
        if (o.otyp === WAN_DIGGING && !objects[WAN_DIGGING]?.oc_name_known) return true;
    }
    return false;
}

// gt.travelmap — the squares this travel session has already stepped through.
// C uses a selection bitmap freed by end_running(); a Set of y*COLNO+x here.
function travelmap_get(x, y) { return !!game.travelmap?.has(y * COLNO + x); }
function travelmap_set(x, y) {
    if (!game.travelmap) game.travelmap = new Set();
    game.travelmap.add(y * COLNO + x);
}

// C ref: hack.c:1266 findtravelpath(mode).  Finds a shortest path from the
// destination (u.tx,u.ty) back to (u.ux,u.uy) and leaves the FIRST step in
// u.dx/u.dy.  Returns TRUE when a path (or, for TRAVP_GUESS, a usable
// approximation) was found.  Consumes no RNG.
function findtravelpath(mode) {
    const u = game.u, c = game.context;
    if (!game.travelmap) game.travelmap = new Set();

    // "if travel to adjacent, reachable location, use normal movement rules" —
    // handled by travel_adjacent_step() below (it is the whole of the covered
    // corpus's adjacent-travel behaviour and is load-bearing), so the BFS is
    // only ever entered for a farther destination or from is_valid_travelpt().

    if (u.tx !== u.ux || u.ty !== u.uy) {
        const travel = new Int16Array(COLNO * ROWNO);
        const stepx = [new Int16Array(COLNO * ROWNO), new Int16Array(COLNO * ROWNO)];
        const stepy = [new Int16Array(COLNO * ROWNO), new Int16Array(COLNO * ROWNO)];
        let tx, ty, ux, uy;
        let n = 1, set = 0, radius = 1;

        // When guessing, the BFS runs FROM the hero and looks for the target;
        // for a real travel step it runs from the target and looks for the hero.
        if (mode === TRAVP_GUESS || mode === TRAVP_VALID) {
            tx = u.ux; ty = u.uy; ux = u.tx; uy = u.ty;
        } else {
            tx = u.tx; ty = u.ty; ux = u.ux; uy = u.uy;
        }

        for (;;) { /* C's `noguess:` label */
            travel.fill(0);
            stepx[0][0] = tx; stepy[0][0] = ty;
            n = 1; set = 0; radius = 1;

            while (n !== 0) {
                let nn = 0;
                for (let i = 0; i < n; i++) {
                    const x = stepx[set][i], y = stepy[set][i];
                    // no diagonal movement for grid bugs
                    const dirmax = (u.umonnum === PM_GRID_BUG) ? 4 : TRAVEL_DIRS.length;
                    let alreadyrepeated = false;

                    for (let dir = 0; dir < dirmax; ++dir) {
                        const nx = x + TRAVEL_DIRS[dir][0];
                        const ny = y + TRAVEL_DIRS[dir][1];

                        // While guessing, only spaces the hero could see are
                        // eligible; without this the hero ping-pongs between two
                        // guesses in sight-blocked geometry (hack.c:1338 note).
                        if (!isok(nx, ny)
                            || (mode === TRAVP_GUESS && !couldsee(nx, ny)))
                            continue;
                        if ((!Passes_walls() && !can_ooze_hero(youmonst_data()) && closed_door(x, y))
                            || (boulder_at(x, y) && !could_move_onto_boulder(x, y))
                            || test_move_trav(x, y, nx - x, ny - y, TEST_TRAP)) {
                            // Closed doors and boulders usually cost a turn, so
                            // prefer another path — but keep this square in the
                            // frontier (once) so it stays usable as a last
                            // resort.  C deliberately does NOT stamp travel[][]
                            // for the repeat.
                            if (travel[y * COLNO + x] > radius - 3) {
                                if (!alreadyrepeated) {
                                    stepx[1 - set][nn] = x;
                                    stepy[1 - set][nn] = y;
                                    nn++;
                                    alreadyrepeated = true;
                                }
                                continue;
                            }
                        }
                        if (test_move_trav(x, y, nx - x, ny - y, TEST_TRAV)
                            && ((game.level?.at(nx, ny)?.seenv || 0)
                                || (!Blind() && couldsee(nx, ny)))) {
                            if (nx === ux && ny === uy) {
                                if (mode === TRAVP_TRAVEL || mode === TRAVP_VALID) {
                                    const visited = travelmap_get(x, y);
                                    u.dx = x - ux;
                                    u.dy = y - uy;
                                    if (mode === TRAVP_TRAVEL
                                        && ((x === u.tx && y === u.ty) || visited)) {
                                        nomul(0);
                                        c.run = 8; /* so domove's run checks work */
                                        game._travel_leftover = true;
                                        if (visited)
                                            game._travel_unsure = true;
                                        else
                                            (game.iflags = game.iflags || {}).travelcc = { x: 0, y: 0 };
                                    }
                                    travelmap_set(u.ux, u.uy);
                                    return true;
                                }
                            } else if (!travel[ny * COLNO + nx]) {
                                stepx[1 - set][nn] = nx;
                                stepy[1 - set][nn] = ny;
                                travel[ny * COLNO + nx] = radius;
                                nn++;
                            }
                        }
                    }
                }
                n = nn;
                set = 1 - set;
                radius++;
            }

            if (mode !== TRAVP_GUESS)
                return false;

            // Guessing: walk toward the reachable square closest to the target.
            let px = tx, py = ty;
            let dist = distmin(ux, uy, tx, ty);
            let d2 = dist2(ux, uy, tx, ty);
            let ptrav = COLNO * ROWNO;
            for (let gx = 1; gx < COLNO; ++gx) {
                for (let gy = 0; gy < ROWNO; ++gy) {
                    const ctrav = travel[gy * COLNO + gx];
                    if (!(couldsee(gx, gy) && ctrav > 0)) continue;
                    const nxtdist = distmin(ux, uy, gx, gy);
                    if (nxtdist === dist && ctrav < ptrav) {
                        const nd2 = dist2(ux, uy, gx, gy);
                        if (nd2 < d2) { /* prefer non-zigzag path */
                            px = gx; py = gy; d2 = nd2; ptrav = ctrav;
                        }
                    } else if (nxtdist < dist) {
                        px = gx; py = gy;
                        dist = nxtdist;
                        d2 = dist2(ux, uy, gx, gy);
                        ptrav = ctrav;
                    }
                }
            }

            if (u_at(px, py)) {
                // no guesses, just go in the general direction
                u.dx = Math.sign(u.tx - u.ux);
                u.dy = Math.sign(u.ty - u.uy);
                if (test_move_quiet(u.ux + u.dx, u.uy + u.dy)) {
                    travelmap_set(u.ux, u.uy);
                    return true;
                }
                break; /* goto found */
            }
            tx = px; ty = py;
            ux = u.ux; uy = u.uy;
            mode = TRAVP_TRAVEL;
            /* loop back to `noguess:` */
        }
    }

    /* found: */
    u.dx = 0;
    u.dy = 0;
    nomul(0);
    return false;
}

// Native travel charges its first attempt even on a failed path. A module's
// explicit hero_step veto is free, and end_turn must see the final cost.
async function travel_step(dx, dy, first) {
    const result = await domove(dx, dy, first);
    const charge = first && result !== false;
    const extended = game.extensions?.modules.length;
    if (charge && extended) game.context.move = 1;
    await end_turn_callbacks();
    if (charge && !extended) game.context.move = 1;
}

// C ref: cmd.c dotravel_target() feeding hack.c:1268 findtravelpath()'s
// TRAVP_TRAVEL "if travel to adjacent, reachable location, use normal movement
// rules" fast path.  There end_running(FALSE) clears context.run and nomul(0)
// clears multi BEFORE the step, so the command is a single ORDINARY move (run
// stays 0 for the whole of domove) with context.travel/mv/nopick still set.
// A farther destination falls through to travel_walk() below.  Returns TRUE
// when travel happened (the caller then owes ECMD_TIME).
export async function travel_adjacent_step(tx, ty) {
    const u = game.u, c = game.context;
    u.tx = tx; u.ty = ty;
    const dx = tx - u.ux, dy = ty - u.uy;
    if (!dx && !dy) return false;
    // C ref: hack.c findtravelpath():1271 — the fast path is `next2u(tx,ty) &&
    // crawl_destination(tx,ty)`, and crawl_destination()'s goodpos() rejects a
    // square another monster stands on.  Travelling onto an adjacent monster
    // therefore skips the fast path entirely, leaving context.run == 8 for the
    // BFS below, and domove_core()'s "don't attack if you're running" test then
    // stops the hero without a swing.  Without this gate we took the fast path,
    // cleared run to 0 and attacked instead.
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1 && crawl_destination(tx, ty)) {
        u.dx = dx; u.dy = dy;
        // C ref: hack.c findtravelpath():1276 — when the fast path's test_move()
        // refuses the step C does NOT abandon the command: it sets
        // context.run = 8 and falls through to the same call's BFS, so an
        // adjacent unreachable destination still spends the turn.  The
        // fast path's end_running(FALSE) already cancelled `multi` (hack.c:1276
        // -> `if (gm.multi > 0) gm.multi = 0`), so that BFS takes one step only.
        if (!test_move_quiet(tx, ty)) return await travel_walk(true);
        c.travel = 1; c.nopick = 1; c.mv = true;
        c.travel1 = 0;                  // domove_core() clears it past findtravelpath
        // dotravel_target() armed run = 8; end_running(FALSE) drops it, which
        // republishes T: (disp.time_botl) and forgets any leftover run == 8.
        c.run = 8;
        end_running(false);
        u.last_str_turn = 0;
        game.multi = 0;                 // end_running(FALSE) + nomul(0)
        // C ref: hack.c findtravelpath() fast path `nomul(0)` -> end_running(TRUE)
        // clears context.travel/travel1/mv before the step is taken, so
        // mcalcmove() (steed gallop, mon.c:1148) and the moveloop mv tests see
        // mv == 0 for the elapsed turn.
        c.travel = c.travel1 = c.mv = 0;
        // hack.c:1279 — the fast path zeroes travelcc before taking the step.
        (game.iflags = game.iflags || {}).travelcc = { x: 0, y: 0 };
        await travel_step(dx, dy, true);
        if (c.move)
            await takeTurn();              // the elapsed turn, taken inline
        // C: reset_cmd_vars() at the top of the next rhack().
        c.run = 0; c.travel = c.travel1 = c.mv = 0;
        // C: nopick is cleared by rhack()'s reset_cmd_vars, not by the end of travel; a hero
        // left helpless by the elapsed turn (multi < 0, savelife) is not read for a command
        // again until multi counts up, so a later spoteffects(TRUE) -> pickup(1) still sees it.
        if ((game.multi | 0) >= 0) c.nopick = 0;
        c.move = 0;
        // A nomul(-n) from the elapsed turn (fainting, paralysis) must survive.
        if (game.multi > 0) game.multi = 0;
        game.travelmap = null;
        return true;
    }
    return await travel_walk();
}

// C ref: cmd.c dotravel_target():5364 plus the allmain.c moveloop_core()
// continuation that keeps calling domove() while gm.multi stays positive.
// Like run_movement() above, the whole walk runs inline here: no nhgetch fires
// between travel steps, so the recorded session sees one screen for the lot.
async function travel_walk(fastPathFailed = false) {
    const u = game.u, c = game.context;
    c.travel = 1;
    c.travel1 = 1;
    c.run = 8;
    c.nopick = 1;
    if (fastPathFailed) {
        // C ref: hack.c findtravelpath():1274-1283 — the adjacent fast path ran
        // end_running(FALSE) (run 8 -> 0, disp.time_botl, multi -> 0) and then,
        // test_move() having refused, restored `context.run = 8` for the BFS.
        end_running(false);
        c.run = 8;
        game.multi = 0;
    } else if (!game.multi) game.multi = Math.max(COLNO, ROWNO);
    u.last_str_turn = 0;
    c.mv = true;
    game._travel_unsure = false;

    let first = true;
    game._travel_leftover = false;
    for (;;) {
        // C ref: hack.c domove_core():2724 — findtravelpath() runs at the top
        // of every travel domove(), which is what turns the destination into
        // this step's u.dx/u.dy.
        if (!findtravelpath(TRAVP_TRAVEL))
            findtravelpath(TRAVP_GUESS);
        await flush_notice_queue();
        c.travel1 = 0;
        // C prints this from inside findtravelpath(), i.e. BEFORE the step it
        // just chose is taken; the BFS is synchronous here so it only sets a
        // flag and the topline write happens at C's position.
        if (game._travel_unsure) {
            game._travel_unsure = false;
            await pline('You stop, unsure which way to go.');
        }
        // C ref: cmd.c rhack():3819 — dotravel_target() returns ECMD_TIME and
        // rhack() then forces svc.context.move back to TRUE, so the FIRST
        // domove() of a travel always costs a turn even when it moved nobody:
        // either findtravelpath() failed both modes (u.dx/u.dy left 0, a move
        // onto the hero's own square) or test_move(DO_MOVE) refused a boulder
        // while run==8, zeroing context.move.  Later steps come from
        // moveloop_core()'s context.mv continuation, which has no such
        // override, so charging the turn only on this FIRST iteration left
        // travel one turn short of C whenever a guess-step ran before the path
        // gave out: lp-priest-dwarf key 121 travels (70,7)->(70,6) then fails,
        // so C reads T:25 where we read T:24 -- and row 23 is on every screen,
        // mismatching the whole rest of that session.
        if (!u.dx && !u.dy && !u.uswallow) {
            // C ref: hack.c domove_core() — a travel step with no direction is
            // still a full domove(): impaired_movement() runs u_maybe_impaired()
            // (rn2(5) while Confused, and confdir() may then pick a random
            // direction the hero really walks), then test_move() onto the hero's
            // own square succeeds and the turn is spent.
            if (!first) c.move = 1;
            await travel_step(0, 0, first);
            if (c.move) await takeTurn();
            break;
        }

        // C ref: allmain.c moveloop_core():526 — like run_movement() above,
        // every step after the first calls domove() directly, bypassing
        // rhack()/set_move_cmd(), so gd.domove_attempting stays 0 and the
        // smudge/bubble block never runs (see domove()'s comment in cmd.js).
        // `first` is still this iteration's pre-update value, true on exactly
        // the one domove() dotravel_target() dispatches fresh.
        await travel_step(u.dx, u.dy, first);
        first = false;
        if (!c.move) { game._travel_leftover = false; break; } // blocked move: no turn, travel stops
        await takeTurn();            // the elapsed turn, taken inline
        if ((game.multi ?? 0) <= 0) break;

        await moveloop_input_redraw();  // next moveloop_core() iteration head
        await moveloop_bot();           // its bot()/timebot() check

        await lookaround();
        await runmode_delay_output();   // allmain.c:517
        if ((game.multi ?? 0) <= 0) break;

        // C ref: allmain.c:523-526 — reaching the count ends travel but still
        // takes the final domove with the previous direction, without another
        // findtravelpath() because end_running() cleared context.travel.
        if (game.multi < COLNO) {
            game.multi -= 1;
            if (game.multi === 0) {
                end_running(true);
                await domove(u.dx, u.dy, false);
                await end_turn_callbacks();
                if (c.move) await takeTurn();
                break;
            }
        }
    }

    // A ball-drag (or any other nomul(-n)) leaves the hero helpless: C's
    // moveloop keeps running turns with no command read, so hand those back to
    // moveloop_core() by leaving context.move set instead of zeroing it.
    const helpless = (game.multi ?? 0) < 0;
    // C ref: hack.c:1409 — the BFS step that reaches the destination does
    // `nomul(0); svc.context.run = 8;` and nothing afterwards ends the run, so
    // svc.context.run stays 8 for the NEXT command(s): interrupt_multi() then
    // refuses to stop a counted search/rest (allmain.c:976), until some
    // nomul()/end_running()/reset_cmd_vars() clears it.
    // The adjacent fast path that failed test_move() likewise restored run = 8
    // and the single BFS step ends the command with multi already 0.
    const leftoverRun = (!!game._travel_leftover || fastPathFailed) && c.run === 8;
    game._travel_leftover = false;
    // C does not end the run here: findtravelpath() left run == 8 behind.
    if (leftoverRun) c.run = 0; // (not end_running()'s time_botl write)
    // C ends a travel with nomul()/end_running(TRUE), which already cleared
    // travel and mv above.  Paths that stop without it (an adjacent fast-path
    // refusal's end_running(FALSE), a declined death zeroing multi) leave
    // travel and mv set to the next command boundary; rhack() clears
    // travel/travel1 only after reading that command's key (cmd.c:3690).
    end_running(false);
    c.travel1 = 0;
    if (leftoverRun) c.run_leftover8 = 2; // 2 = set by the command now finishing
    // C: nopick survives until rhack() runs again, which a helpless hero (multi < 0, e.g. a
    // life-saved one regurgitated onto an object pile) does not do for several turns.
    if (!helpless) c.nopick = 0;
    if (!helpless) {
        c.move = 0;
        game.multi = 0;
    } else {
        c.move = 1;
        // C ref: allmain.c moveloop_core() — the elapsed turn above was the turn
        // block of the iteration after the last step; its tail (the redraw and
        // bot(), which publishes an AC/HP change made by that turn's monster
        // attacks) runs BEFORE the next iteration's helpless turn block.  Leaving
        // context.move set makes moveloop_core() run that turn first, so do the
        // tail here exactly as the loop does between steps.
        await moveloop_input_redraw();
        await moveloop_bot();
    }
    return true;
}

// C ref: cmd.c do_run_*()/set_move_cmd(dir, 1) reached via the capital-letter
// run keys (and via the 'G' run prefix).  Run until something interesting.
export async function do_run(dx, dy) {
    const u = game.u;
    u.dx = dx;
    u.dy = dy;
    u.dz = 0;
    await run_movement(1);
}

// C ref: cmd.c do_rush_*()/set_move_cmd(dir, 3) — the 'G' run prefix uses
// run==3; the 'g' rush prefix uses run==2.
export async function do_run_prefixed(dx, dy, runval, fromRunPrefix = false) {
    const u = game.u;
    u.dx = dx;
    u.dy = dy;
    u.dz = 0;
    // C ref: cmd.c do_run()/do_rush() (1599,1615) assign svc.context.run as the
    // g/G prefix is read, so an earlier F's DOMOVE_WALK step runs at that level
    // and hack.c:2768 refuses to attack a seen monster.  A Ctrl-direction's
    // set_move_cmd() (1396) leaves an armed walk's run level alone.
    if (fromRunPrefix && (game.domove_attempting & DOMOVE_WALK)) game.context.run = runval;
    await run_movement(runval);
}

export { RUN_DX, RUN_DY };

// ─────────────────────────────────────────────────────────────────────────
// getpos() — the cursor-positioning loop shared by ';' farlook, travel ('_')
// and any command that selects a map location (e.g. #jump).
// C ref: getpos.c getpos(); the first-use farlook tip is hack.c handle_tip()
// -> dat/nhcore.lua show_getpos_tip() -> an NHW_MENU window.
// ─────────────────────────────────────────────────────────────────────────

// dat/nhcore.lua show_getpos_tip() text, verbatim (the leading/trailing blank
// lines from the [[...]] block are stripped by the tty text-window code).
const GETPOS_TIP = [
    'Tip: Farlooking or selecting a map location',
    '',
    'You are now in a "farlook" mode - the movement keys move the cursor,',
    'not your character.  Game time does not advance.  This mode is used',
    'to look around the map, or to select a location on it.',
    '',
    'When in this mode, you can press ESC to return to normal game mode,',
    'and pressing ? will show the key help.',
];

// Render the farlook tip as an overlay corner window (the map/status drawn by
// the previous flush_screen show through outside the window's column band).
// C ref: nhlua.c nhl_text() builds the tip as a *NHW_MENU* (create_nhwindow
// NHW_MENU + add_menu_str per line + select_menu(PICK_NONE)), NOT a NHW_TEXT
// window.  wintty.c tty_display_nhwindow uses the H2344_BROKEN corner-menu form
//   offx = min(min(82, cols/2), cols - maxcol - 1), maxcol = max(len)+2
// and process_menu_window draws a leading blank at column offx (via the
// "(void) putchar(' ')" corner branch after cl_end) then the item text at
// offx+1.  The "(end)" morestr sits on the row after the content at offx+1 and
// dmore parks the cursor one past it (offx+1 + len("(end)") + 1).  The message
// window (row 0) is cleared full-width first (tty_clear_nhwindow(WIN_MESSAGE)).
function render_getpos_tip() {
    const disp = game.nhDisplay;
    if (!disp?.putstr) return;

    const lines = GETPOS_TIP;
    // add_menu_str reserves 2 columns (H2344_BROKEN menu item width = len+2).
    let maxcol = 0;
    for (const l of lines) if (l.length + 2 > maxcol) maxcol = l.length + 2;

    const cols = 80;
    let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
    if (offx < 0) offx = 0;
    // C ref: tty_display_nhwindow(): `|| !iflags.menu_overlay` forces offx 0, and
    // without overlay the screen is wiped (term_clear_screen()), not overlaid.
    const overlay = game.flags?.menu_overlay ?? game.iflags?.menu_overlay;
    if (overlay === false) { offx = 0; if (disp.clearScreen) disp.clearScreen(); }
    const textCol = offx + 1; // leading blank at offx, item text at offx+1

    const blankCols = (row) => {
        for (let c = offx; c < cols; c++) disp.setCell(c, row, ' ', NO_COLOR, 0);
    };
    for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0); // WIN_MESSAGE

    for (let i = 0; i < lines.length; i++) {
        blankCols(i);
        if (lines[i]) paintMenuLine(disp, textCol, i, { text: lines[i] }, true);
    }
    const endRow = lines.length;
    blankCols(endRow);
    disp.putstr(textCol, endRow, '(end)', NO_COLOR, 0);
    disp.setCursor(textCol + '(end)'.length + 1, endRow);
    return { offx, endRow };
}

// C ref: hack.c handle_tip(TIP_GETPOS): show the farlook tip the first time
// getpos() is used.  dat/nhcore.lua's show_getpos_tip() routes through
// nhlua.c nhl_text(), which builds an NHW_MENU and runs it through
// select_menu(PICK_NONE) -> wintty.c process_menu_window().  That loop is
// what decides which keys dismiss the window:
//   * resp[] is " " + "0123456789\033\n\r" + default_menu_cmds ("^|><.-@,\\~:");
//     xwaitforspace() swallows everything else (bell, wait again) without
//     advancing the menu state machine.
//   * digits accumulate a count and set `counting`;
//   * ESC with `counting` set "only stop[s] count" (wintty.c:1604) — it takes a
//     SECOND ESC to cancel the window;
//   * space finishes because this menu is a single page.
// Each readchar is a recorded screen, so the key accounting has to match
// exactly.  Returns TRUE if the tip was shown (caller forces the goal message).
const MENU_RESP_CMDS = '^|><.-@,\\~:';
async function getpos_tip() {
    return await handle_tip(TIP_GETPOS);
}

// nhcore.lua show_getpos_tip(): the tip window itself (handle_tip() gates it).
async function show_getpos_tip_window() {
    let counting = false, count = 0, reset_count = true, finished = false;
    let shown = null;
    while (!finished) {
        if (reset_count) { counting = false; count = 0; } else reset_count = true;
        let k;
        for (;;) { // xwaitforspace(resp)
            shown = render_getpos_tip();
            k = xwaitforspace_note(await nhgetch());
            if (k === 32 || k === 13 || k === 10 || k === 27
                || (k >= 48 && k <= 57)
                || MENU_RESP_CMDS.includes(String.fromCharCode(k))
                || mapped_menu_cmds().includes(String.fromCharCode(k))
                // C ref: getline.c xwaitforspace() `c == x` (ttyDisplay->dismiss_more, left at 1 by any earlier ESC)
                || (game._dismissMore && k === game._dismissMore)) break;
        }
        if (k >= 48 && k <= 57) {
            count = count * 10 + (k - 48);
            if (count !== 0) { counting = true; reset_count = false; }
        } else if (k === 27) {
            if (!counting) finished = true; // else only stop count
        } else if (k === 13 || k === 10 || k === 32) {
            finished = true;
        }
        // every other resp[] member is a menu command that PICK_NONE ignores
    }
    // C ref: wintty.c erase_menu_or_text(): offx == 0 (no menu_overlay) tears
    // the window down with docrt(), a corner one with docorner(offx, maxrow + 1).
    if ((game.flags?.menu_overlay ?? game.iflags?.menu_overlay) === false) await docrt();
    else if (shown) forget_nul_cells(Math.max(0, shown.offx - 1), shown.endRow + 1);
    return true;
}

// C ref: getpos.c:167 getpos_help() — the '?' response inside getpos().  The
// window is create_nhwindow(NHW_MENU) but filled with putstr(), so
// wintty.c:1991 tty_display_nhwindow takes the `if (cw->data || !cw->maxrow)`
// branch and runs process_text_window(), NOT process_menu_window(): morestr is
// "--More--", item width is strlen+1 (wintty.c:2459 n0), and dmore()'s NHW_MENU
// offset of 2 puts the "--More--" at offx+1 with the cursor immediately past
// its last character.
const GETPOS_MORESTR = '--More--';
const GP_VIEW_FILTERS = ['Not limiting targets',
                         'Limiting targets to those in sight',
                         'Limiting targets to those in same area'];

// The getpos option toggles live in iflags, so they persist across getpos()
// calls for the rest of the game.  autodescribe defaults On.
function gp_iflags() {
    const ifl = (game.iflags = game.iflags || {});
    if (ifl.autodescribe === undefined) ifl.autodescribe = true;
    return ifl;
}

// C ref: pager.c look_all()/look_traps()/look_engrs() — cmode is
// iflags.getpos_coords unless it is GPCOORDS_NONE (then GPCOORDS_MAP).
function look_cmode() {
    const c = gp_iflags().getpos_coords;
    return (c && c !== 'n') ? c : 'm';
}
// "coords" column of a look_* line; `kitten` is look_all's trailing-space wrinkle.
function look_coord_prefix(x, y, cmode, kitten) {
    let coordbuf = coord_desc(x, y, '', cmode);
    if (kitten && cmode === 'm' && y < 10) coordbuf += ' ';
    return coordbuf.padStart(cmode === 's' ? 0 : cmode === 'm' ? 8 : 12) + '  ';
}

// A getpos toggle's pline(): unlike the autodescribe line it leaves the topline
// NEED_MORE, so the goal message that follows has to --More-- past it.
async function gp_pline(msg, cx, cy) {
    await update_topl(msg);
    await flush_screen(1);
    curs_map(cx, cy);
}

// C ref: pager.c:1670 what_is_a_location[] — getpos_help() compares the goal
// POINTER against it, so only do_look()'s getpos gets the ',' / ';' / ':' arm.
const WHAT_IS_A_LOCATION = 'a monster, object or location';

function getpos_help_lines(force, goal, doingWhatIs, hasValid, hasHilite) {
    const ifl = gp_iflags();
    const fastmove = ['8 units at a time', 'skipping same glyphs'];
    const skip = ifl.getloc_moveskip ? 1 : 0;
    const menu = !!ifl.getloc_usemenu;
    // getpos.c:129 gloc_filtertxt[] / gloc_descr[gloc][2 + getloc_usemenu].
    const filt = ['', ' in view', ' in this area'][ifl.getloc_filter || 0];
    const sk = (nhkf) => cmd_visctrl(Cmd_spkey(nhkf));
    const kx = (k1, k2, descr, menuDescr, explore) => {
        const to = explore ? 'move the cursor next to an ' : 'move the cursor to ';
        const ftxt = (explore && menu) ? filt.replace('this area', 'area') : filt;
        return `Use '${k1}'/'${k2}' to ${menu ? 'get a menu of ' : to}`
             + `${menu ? menuDescr : descr}${ftxt}.`;
    };
    const lines = [];
    // getpos.c:178-198 — the movement keys are whatever the live command table
    // binds to do_move_*, do_run_*, do_run and do_rush (number_pad, swap_yz,
    // BIND=), rendered through visctrl().
    const vk = (fn) => cmd_visctrl(cmd_from_func(fn));
    lines.push(`Use '${vk('do_move_west')}', '${vk('do_move_south')}', '${vk('do_move_north')}', `
             + `'${vk('do_move_east')}' to move the cursor to ${goal}.`);
    lines.push(`Use '${vk('do_run_west')}', '${vk('do_run_south')}', '${vk('do_run_north')}', `
             + `'${vk('do_run_east')}' to fast-move the cursor, ${fastmove[skip]}.`);
    lines.push(`(or prefix normal move with '${vk('do_run')}' or '${vk('do_rush')}' to fast-move)`);
    lines.push(`Or enter a background symbol (ex. '<').`);
    lines.push(`Use '${sk(NHKF.GETPOS_SELF)}' to move the cursor on yourself.`);
    // getpos.c:167 getpos_help() — #terrain's getpos (iflags.terrainmode != 0)
    // lists only the key groups that browse that subset and never reaches the
    // `if (!iflags.terrainmode)` block holding the valid/hilite/autodescribe
    // lines and the "Type a '.'" footer (TER_MAP 0x01, TER_OBJ 0x04, TER_MON
    // 0x08, TER_DETECT 0x20, as in detect.js).
    const tm = ifl.terrainmode | 0;
    if (!tm || (tm & 0x08)) lines.push(kx(sk(NHKF.GETPOS_MON_NEXT), sk(NHKF.GETPOS_MON_PREV), 'next/previous monster', 'monsters'));
    // getpos.c:203 `goto skip_non_mons` jumps past everything below down to the
    // "Type a '.'" line, so a "a monster" goal loses the '*'/'!'/'"'/'#' lines.
    if (goal !== 'a monster') {
        if (!tm || (tm & 0x04)) lines.push(kx(sk(NHKF.GETPOS_OBJ_NEXT), sk(NHKF.GETPOS_OBJ_PREV), 'next/previous object', 'objects'));
        if (!tm || (tm & 0x01)) {
            lines.push(kx(sk(NHKF.GETPOS_DOOR_NEXT), sk(NHKF.GETPOS_DOOR_PREV), 'next/previous door or doorway', 'doors or doorways'));
            lines.push(kx(sk(NHKF.GETPOS_UNEX_NEXT), sk(NHKF.GETPOS_UNEX_PREV), 'unexplored location',
                          'locations next to unexplored locations', true));
            lines.push(kx(sk(NHKF.GETPOS_INTERESTING_NEXT), sk(NHKF.GETPOS_INTERESTING_PREV), 'anything interesting', 'anything interesting'));
        }
        lines.push(`Use '${sk(NHKF.GETPOS_MOVESKIP)}' to change fast-move mode to ${fastmove[1 - skip]}.`);
        if (!tm || !(tm & 0x20)) {
            lines.push(`Use '${sk(NHKF.GETPOS_MENU)}' to toggle menu listing for possible targets.`);
            lines.push(`Use '${sk(NHKF.GETPOS_LIMITVIEW)}' to change the mode of limiting possible targets.`);
        }
        if (!tm) {
            if (hasValid) lines.push(`Use '${sk(NHKF.GETPOS_VALID_NEXT)}' or '${sk(NHKF.GETPOS_VALID_PREV)}' to move to valid locations.`);
            if (hasHilite) lines.push(`Use '${sk(NHKF.GETPOS_SHOWVALID)}' to toggle marking of valid locations.`);
            lines.push(`Use '${sk(NHKF.GETPOS_AUTODESC)}' to toggle automatic description.`);
        }
    }
    if (!tm) {
        lines.push(doingWhatIs
            ? `Type a '${sk(NHKF.GETPOS_PICK)}' or '${sk(NHKF.GETPOS_PICK_Q)}' or '${sk(NHKF.GETPOS_PICK_O)}' or '${sk(NHKF.GETPOS_PICK_V)}' when you are at the right place.`
            : `Type a '${sk(NHKF.GETPOS_PICK)}' when you are at the right place.`);
    }
    if (doingWhatIs) {
        lines.push(`  '${sk(NHKF.GETPOS_PICK_V)}' describe current spot, show 'more info', move to another spot.`);
        lines.push(`  '${sk(NHKF.GETPOS_PICK)}' describe current spot,${game.flags?.help !== false && !force ? " prompt if 'more info'," : ''} move to another spot;`);
        lines.push(`  '${sk(NHKF.GETPOS_PICK_Q)}' describe current spot, move to another spot;`);
        lines.push(`  '${sk(NHKF.GETPOS_PICK_O)}' describe current spot, stop looking at things;`);
    }
    if (!force) lines.push(`Type Space or Escape when you're done.`);
    lines.push('');
    return lines;
}

// Paint a wintty.c:1810 process_text_window() overlay: cl_end() from offx on
// every row, a leading blank at offx, the text at offx+1, then the morestr row.
// C ref: wintty.c tty_putstr() NHW_MENU/NHW_TEXT: a line of CO or more
// characters is stored whole (it still widens cw->maxcol) and then broken at
// the last space at or before index CO-1, the space dropped and the rest
// putstr()'d again.
function tty_putstr_lines(lines, CO = 80) {
    const out = [];
    const put = (str) => {
        out.push(str);
        if (str.length + 1 > CO) {
            let i = CO - 1;
            while (i && str[i] !== ' ' && str[i] !== '\n') i--;
            if (i) {
                out[out.length - 1] = str.slice(0, i);
                put(str.slice(i + 1));
            }
        }
    };
    for (const l of lines) put(l);
    return out;
}

function render_text_window(srcLines) {
    const disp = game.nhDisplay;
    if (!disp?.putstr) return;
    const cols = 80;
    let maxcol = 0;
    for (const l of srcLines) if (l.length + 1 > maxcol) maxcol = l.length + 1;
    const lines = tty_putstr_lines(srcLines, cols);
    let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
    if (offx < 0) offx = 0;
    // wintty.c:1974 — a window as tall as the terminal drops the overlay form.
    if (lines.length >= 24) offx = 0;
    // process_text_window() prints the leading blank only `if (cw->offx)`.
    let textCol = offx ? offx + 1 : 0;
    // C ref: tty_display_nhwindow(): `|| !iflags.menu_overlay` forces offx 0 and the
    // screen is wiped (term_clear_screen()) rather than overlaid.  The text then
    // starts in column 0 and process_text_window()'s dmore() puts --More-- one
    // column further in (the recorded hu78 step 693 screen).
    const overlay = game.flags?.menu_overlay ?? game.iflags?.menu_overlay;
    const noOverlay = overlay === false;
    if (noOverlay) { offx = 0; textCol = 0; if (disp.clearScreen) disp.clearScreen(); }

    const blankCols = (row) => {
        for (let c = offx; c < cols; c++) disp.setCell(c, row, ' ', NO_COLOR, 0);
    };
    for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0); // WIN_MESSAGE

    for (let i = 0; i < lines.length; i++) {
        blankCols(i);
        if (lines[i]) disp.putstr(textCol, i, textwin_line(lines[i]), NO_COLOR, 0);
    }
    const endRow = lines.length;
    if (offx > 0) note_corner_window(offx - 1, endRow);
    blankCols(endRow);
    const moreCol = offx + 1;
    disp.putstr(moreCol, endRow, GETPOS_MORESTR, NO_COLOR, 0);
    disp.setCursor(moreCol + GETPOS_MORESTR.length, endRow);
}

async function getpos_help(force, goal, doingWhatIs, hasValid, hasHilite) {
    // wintty.c:1969 — a pending NEED_MORE topline is acknowledged before the
    // window is raised.
    if (game._toplin === 1) {
        await topl_more();
        game._toplin = 0;
        game._pending_message = '';
    }
    const lines = getpos_help_lines(force, goal, doingWhatIs, hasValid, hasHilite);
    for (;;) {
        render_text_window(lines);
        const k = await nhgetch();               // getline.c xwaitforspace(quitchars)
        if (xwaitforspace_quit(k)) break;
    }
}

// getpos movement-key resolution (C: movecmd()) now lives in cmd.js's
// getpos_walkdir()/getpos_rushdir(): it reads the LIVE, number_pad-aware
// command table instead of a hardcoded default hjklyubn keymap, so an rc that
// remaps movement (number_pad, swap_yz, ...) is honored here too.
//
// C ref: sys/share/unixtty.c setftty() — cbreak mode only clears ICANON,
// leaving ICRNL enabled, so the tty driver maps a raw CR (Enter, 0x0D) to NL
// (0x0A) before NetHack's readchar() ever sees it.  A recorded '\r' keystroke
// therefore reaches getpos() as Ctrl-J (rush south in the default keymap),
// same as literal '\n' — translate it the same way before resolving.
function getpos_key(k) { return k === 13 ? 10 : k; }

// C ref: getpos.c truncate_to_map(cx, cy, dx, dy) — add <dx,dy> to the cursor,
// clamping at the map edges.  A DIAGONAL move that hits one edge shortens the
// OTHER axis by the same amount (it slides back along the diagonal); clamping
// the two axes independently, as this port used to, parks the cursor on a
// different cell for every fast-move that runs off an edge.
function truncate_to_map(cx, cy, dx, dy) {
    const sgn = (n) => (n > 0 ? 1 : n < 0 ? -1 : 0);
    if (cx + dx < 1) {
        dy -= sgn(dy) * (1 - (cx + dx));
        dx = 1 - cx;
    } else if (cx + dx > COLNO - 1) {
        dy += sgn(dy) * ((COLNO - 1) - (cx + dx));
        dx = (COLNO - 1) - cx;
    }
    if (cy + dy < 0) {
        dx -= sgn(dx) * (0 - (cy + dy));
        dy = 0 - cy;
    } else if (cy + dy > ROWNO - 1) {
        dx += sgn(dx) * ((ROWNO - 1) - (cy + dy));
        dy = (ROWNO - 1) - cy;
    }
    return [cx + dx, cy + dy];
}

// C ref: display.h glyph_at(x, y) — used by getpos()'s moveskip fast-move only
// to compare two cells for equality.  This port has no numeric glyph ids, so
// the DISPLAYED cell identity (char + colour + DEC-graphics flag + dark-room
// flag, since S_room and S_darkroom are distinct glyphs that print alike)
// stands in.
function gp_glyph_at(x, y, detectMode = false) {
    const loc = game.level?.at(x, y);
    if (!loc) return ' ';
    // C ref: display.c swallowed(): cls() reset gbuf to unexplored, then the
    // stomach's eight distinct swallow glyphs were drawn around the hero.
    const us = game.u;
    if (us?.uswallow) {
        const ddx = x - us.ux, ddy = y - us.uy;
        if (Math.abs(ddx) > 1 || Math.abs(ddy) > 1) return 'unexplored';
        return `swallow|${ddx}|${ddy}`;
    }
    // A detection browse paints only the sensed monsters/objects (and the hero)
    // on a freshly cls()'d map: every other displayed glyph is unexplored.
    if (detectMode) {
        const u = game.u;
        const shown = (u && x === u.ux && y === u.uy)
            || (loc.disp_monster && m_at(x, y))
            || (loc.remembered_glyph?.objotyp && loc.remembered_glyph.ch === loc.disp_ch);
        if (!shown) return 'unexplored';
    }
    // GLYPH_UNEXPLORED and a seen S_stone both draw blank but are distinct glyphs.
    if ((loc.disp_ch ?? ' ') === ' ' && gloc_unexplored(x, y)) return 'unexplored';
    // A doorway/broken door (S_ndoor) and plain room floor (S_room) draw the same
    // character but are distinct glyphs, so a skip-same-glyphs fast move stops at
    // the doorway.  Likewise the wall variants (S_hwall, S_tlcorn, S_tdwall, ...)
    // that the default symset draws alike: display.c back_to_glyph() picks one by
    // wall_angle(), so a corner ends a run along its wall.  Only when the cell
    // shows its terrain (no monster, object, trap, warning or hero over it).
    const u2 = game.u;
    const terrainShown = !loc.disp_monster && !loc.remembered_glyph?.objotyp
        && !loc.disp_trap && !loc.disp_warning && !loc.disp_hstatue
        && !(u2 && x === u2.ux && y === u2.uy);
    const ndoor = terrainShown && loc.typ === DOOR && !((loc.doormask || 0) & ~(D_NODOOR | D_BROKEN)) ? 1 : 0;
    const wall = terrainShown && loc.seenv && (loc.disp_ch ?? ' ') !== ' '
        && (IS_WALL(loc.typ) || loc.typ === SDOOR) && !loc.arboreal_sdoor ? wall_angle(loc) : -1;
    return `${loc.disp_ch ?? ' '}|${loc.disp_color ?? -1}|${loc.disp_decgfx ? 1 : 0}|${loc.disp_dark ? 1 : 0}|${ndoor}|${wall}`;
}

// C ref: pager.c:123 self_lookat() describes the hero's hiding or mimic
// appearance as well as any visible region at the hero's position.
function self_region_suffix(u) {
    if (!u.uundetected && !(u.Upolyd && u.m_ap_type)
        && !visible_region_at(u.ux, u.uy)) return '';
    return mhidden_description({
        isyou: true, data: youmonst_data(),
        m_ap_type: u.m_ap_type, mappearance: u.mappearance,
    }, MHID_PREFIX | MHID_ARTICLE | MHID_REGION);
}

// C ref: pager.c self_lookat() — "<race-adj> <pmname> called <plname>" for the
// hero's own square (Sprintf "%s%s%s called %s").  Not Upolyd here, so the race
// adjective (gu.urace.adj) prefixes the role player-monster name (pmname of
// mons[u.umonnum]); the player name in wizard mode displays as "wizard".  The
// role player-monster name is the role title lowercased (knight, wizard, ...).
export function self_lookat() {
    const u = game.u || {};
    // C ref: pager.c:117 `(Invis && (senseself() || !Blind)) ? "invisible " : ""`
    // (senseself() = Unblind_telepat || Detect_monsters; being blinded may hide
    // invisibility from self).
    const p = u.uprops || {};
    const senseself = Unblind_telepat() || Detect_monsters_hero();
    const inv = (Invis() && (senseself || !Blind())) ? 'invisible ' : '';
    // C ref: pager.c:112 — "include race with role unless polymorphed".  While
    // Upolyd, u.umonnum is a real mons[] index and pmname() names the FORM,
    // so a poly'd hero farlooks as e.g. "brown mold called wizard".
    if (u.Upolyd) {
        const plnameP = game.flags?.debug ? 'wizard' : (game.plname || 'Player');
        // C: pmname(&mons[u.umonnum], Ugender), Ugender == u.mfemale while Upolyd.
        let bufP = `${inv}${pmname_of_pmidx(u.umonnum, !!u.mfemale)} called ${plnameP}`;
        if (u.usteed) bufP += `, mounted on ${y_monnam(u.usteed)}`;
        bufP += self_region_suffix(u);
        if (u.uball) bufP += `, chained to ${ansimpleoname(u.uball)}`;
        /* C ref: pager.c:130 `if (u.utrap) ", <trap_predicament>"` */
        if (u.utrap) bufP += `, ${trap_predicament(null, false, false)}`;
        return bufP;
    }
    const rolemnum = game.urole?.mnum;
    const roleDef = roles.find((r) => r.mnum === rolemnum) || {};
    const female = !!game.flags?.female;
    const roleName = (female && roleDef.name?.f) ? roleDef.name.f
                     : (roleDef.name?.m || 'adventurer');
    const pm = String(roleName).toLowerCase();

    // game.initrace is an INDEX into races[] (jsmain.js/role.js set it from the
    // selection), not a name — the name lookup here matched nothing for every
    // non-human race and silently fell back to races[0], so a gnome/elf/dwarf
    // hero farlooked as "human".
    const raceDef = (Number.isInteger(game.initrace)
        ? races[game.initrace]
        : races.find((r) => (r.name || '').toLowerCase()
                            === String(game.initrace || '').toLowerCase()))
        || races[0] || {};
    const raceAdj = raceDef.adj || raceDef.noun || 'human';

    const plname = game.flags?.debug ? 'wizard' : (game.plname || 'Player');
    let buf = `${inv}${raceAdj} ${pm} called ${plname}`;
    // C ref: pager.c:127 — `if (Punished) ", chained to <ansimpleoname(uball)>"`.
    // ansimpleoname() names a BARE ball, so a ball made heavier by a second
    // scroll of punishment still reads "a heavy iron ball", not "a very heavy".
    if (u.usteed) buf += `, mounted on ${y_monnam(u.usteed)}`;
    buf += self_region_suffix(u);
    if (game.u?.uball) buf += `, chained to ${ansimpleoname(game.u.uball)}`;
    /* C ref: pager.c:130 `if (u.utrap) ", <trap_predicament>"` */
    if (u.utrap) buf += `, ${trap_predicament(null, false, false)}`;
    return buf;
}

set_pager_deps({ self_lookat });

// C ref: getpos.c getpos() else-branch — terrain symbol matching (see
// display.js getpos_is_feature_sym/getpos_find_feature for the shared table
// and map scan; factored out there so invent.js's dotravel() getpos() can
// use the same logic without an import cycle through hack.js).

// C ref: include/hack.h distu(x,y) = dist2(x,y,u.ux,u.uy).
function distu(x, y) { return dist2(x, y, game.u.ux, game.u.uy); }

// C ref: pager.c do_screen_description() `if (sym == DEF_INVISIBLE)` — a square
// displaying the remembered-unseen-creature 'I' (display.c map_invisible, our
// loc.invisMon) names the creature rather than the terrain beneath it.  Active
// clairvoyance (EDetect_monsters & I_SPECIAL) or blindness picks the shorter
// wording.  `#terrain` repaints terrain-only, so no 'I' is displayed there.
// String pair duplicated from pager.js's invisexplain/altinvisexplain, which
// hack.js cannot import without creating a pager->cmd->hack cycle.
function unseen_creature_desc(x, y, terrainMode) {
    if (terrainMode || !game.level?.at(x, y)?.invisMon) return null;
    const usealt = ((game.u?.uprops?.EDetect_monsters | 0) & I_SPECIAL) !== 0;
    return (usealt || Blind()) ? 'unseen creature' : 'remembered, unseen, creature';
}

// C ref: pager.c lookat() / do_screen_description() — the (firstmatch)
// description of the terrain at <x,y>.  C dispatches on the DISPLAYED glyph
// (glyph_at(x,y) from gbuf), NOT the underlying levl[x][y].typ, so a cell
// whose true terrain was never drawn reads "unexplored area"
// (glyph_is_unexplored) regardless of what's actually there.  Our model:
// loc.disp_ch unset == GLYPH_UNEXPLORED; "never revealed" == seenv==0 with no
// remembered_glyph (such cells are only ever painted as blank S_stone).
let _td_full = false;
function terrain_description(x, y, full = false) {
    const loc = game.level?.at(x, y);
    if (!loc) return 'solid stone';
    // C ref: detect.c reveal_terrain_getglyph() TER_FULL -- the browsed glyph is
    // back_to_glyph() with seenv forced to SVALL, so unexplored squares read as
    // the real terrain.  (typ === STONE reads "stone" below.)
    if (full) {
        const typ = loc.typ;
        /* pager.c:779 S_stone arm still tests the REAL levl[x][y].seenv */
        if (typ === STONE || typ === SCORR)
            return game.level?.flags?.arboreal ? 'tree' : loc.seenv ? 'stone' : 'unexplored';
        const saved = loc.seenv;
        loc.seenv = 0xff;
        _td_full = true;
        try { return terrain_description(x, y); } finally { _td_full = false; loc.seenv = saved; }
    }
    // C ref: pager.c lookat():728-729: a remembered GLYPH_NOTHING
    // describes darkness even if the underlying terrain has since changed.
    if (loc.remembered_glyph?.nothing
        && loc.disp_ch === loc.remembered_glyph.ch) return 'dark part of a room';
    if (!loc.seenv && loc.remembered_glyph == null) return 'unexplored area';
    // A square drawn BLANK is S_stone (S_darkroom's symbol is '.', not ' ', so
    // it can't collide here).  Reading levl[][].typ instead of the displayed
    // glyph made an unfelt corridor under a blind hero read "corridor".
    // (an AIR square is drawn blank too, but as S_air -> "air", handled below)
    // A felt-from-above (levitating) ROOM/CORR square keeps GLYPH_UNEXPLORED
    // even though feel_location() set seenv (display.c:775-870), and
    // glyph_is_unexplored beats the S_stone seenv test.
    // A remembered base-element glyph (mkmaze.js setup_waterlevel()/movebubbles())
    // is what glyph_at() reports whatever the terrain under it is now.
    const rcm = loc.remembered_glyph?.cmap;
    if (loc.disp_ch === ' ' && loc.typ !== AIR && rcm !== S_air && !(loc.typ === DOOR && loc.seenv)) {
        if ((loc.typ === ROOM || loc.typ === CORR) && loc.remembered_glyph == null)
            return 'unexplored area';
        /* the remembered glyph is S_darkroom (explanation "dark part of a
           room"), merely drawn blank when !dark_room */
        if (loc.typ === ROOM && loc.remembered_glyph?.darkroom)
            return game.level?.mapDescriptions?.[`${x},${y}`]?.text ?? 'dark part of a room';
        return loc.seenv ? 'stone' : 'unexplored';
    }
    // C ref: display.c _map_location() tail / newsym() show_region(): a visible
    // gas cloud is DRAWN over the map square, so glyph_at() is S_cloud or
    // S_poisoncloud and pager.c lookat() describes the cloud, not the terrain.
    // Only a square last DRAWN as the cloud counts (loc.disp_region): a remembered
    // corridor under a region the hero cannot see still shows the corridor glyph.
    if (loc.disp_region && loc.disp_ch === '#')
        return loc.disp_region === 'poison' ? 'poison cloud'
            : Is_airlevel(game.u?.uz) ? 'cloudy area' : 'fog/vapor cloud';
    // C ref: pager.c lookat() cmap arms: S_water goes through waterbody_name()
    // on the CURRENT terrain (an AIR square under a remembered S_water reads
    // plain "water"), S_cloud and S_air keep their own wording.
    if (rcm != null && loc.remembered_glyph.ch === loc.disp_ch) {
        if (rcm === S_water) return waterbody_name(x, y);
        if (rcm === S_cloud)
            return Is_airlevel(game.u?.uz) ? 'cloudy area' : 'fog/vapor cloud';
        if (rcm === S_air) return 'air'; /* defsyms[S_air].explanation */
    }
    // C ref: pager.c do_screen_description() dispatches on glyph_at(x,y), the
    // REMEMBERED wall cmap glyph, not on levl[x][y].typ: a wall the hero dug
    // through while out of sight (typ now CORR/DOOR) still reads "wall".
    if (loc.remembered_glyph?.wall && loc.remembered_glyph.ch === loc.disp_ch
        && !is_cmap_engraving_at(x, y))
        return game.level?.mapDescriptions?.[`${x},${y}`]?.text ?? 'wall';
    // C ref: display.c back_to_glyph() DRAWBRIDGE_UP — the span of a raised
    // drawbridge is DISPLAYED as the S_pool/S_lava/S_ice/S_room beneath it, so
    // lookat() describes that terrain, not "raised drawbridge".
    const typ = loc.typ !== DRAWBRIDGE_UP ? loc.typ
        : (loc.drawbridgemask & DB_UNDER) === DB_MOAT ? MOAT
        : (loc.drawbridgemask & DB_UNDER) === DB_LAVA ? LAVAPOOL
        : (loc.drawbridgemask & DB_UNDER) === DB_ICE ? ICE : ROOM;
    // C ref: pager.c lookat() dispatches on glyph_at(), the REMEMBERED glyph, and the
    // bridge squares change state (raise/lower/destroy) while the hero cannot see
    // them (blind, far away): what is described is what was last drawn there.
    // [back_to_glyph(): DBWALL S_?cdbridge '#', open portcullis S_ndoor, span
    // S_?odbridge '.' ('~' DEC), moat S_pool]
    if (!_td_full && loc.disp_ch != null) {
        const memdot = loc.disp_ch === '.' || (loc.disp_ch === '~' && loc.disp_decgfx);
        if (loc.typ === DOOR && loc.disp_ch === '#')
            return 'raised drawbridge';
        if (loc.typ === DBWALL && memdot)
            return 'open drawbridge portcullis';
        /* a span still remembered as lowered, now moat again (raised or destroyed) */
        if ((typ === MOAT || typ === LAVAPOOL) && memdot
            && (loc.typ === DRAWBRIDGE_UP || loc.db_destroyed_span))
            return 'lowered drawbridge';
        /* S_pool glyph over a span that is now DRAWBRIDGE_DOWN: waterbody_name()
           finds no liquid terrain and answers its default "water" */
        if (loc.typ === DRAWBRIDGE_DOWN && (loc.disp_ch === '}' || loc.disp_ch === '`'))
            return waterbody_name(x, y);
    }
    // The same holds for a remembered iron-bars glyph whose bars were dissolved
    // out of sight (dissolve_bars(): typ now ROOM/CORR).
    if (loc.remembered_glyph?.bars && loc.remembered_glyph.ch === loc.disp_ch
        && typ !== IRONBARS && !is_cmap_engraving_at(x, y)) return 'iron bars';
    // C ref: pager.c:779 do_screen_description() case S_stone —
    //     if (!levl[x][y].seenv)                       "unexplored"
    //     else if (Underwater && !Is_waterlevel)       "land"/"unknown" (not modelled)
    //     else if (typ == STONE || typ == SCORR)       "stone"
    //     else FALLTHROUGH to defsyms[S_stone].explanation, which is also
    //         "stone" (the ROOM arm below owns "dark part of a room"; that's
    //         the defsym row's TILE name, not its explanation).  So real rock
    //         never reads "dark part of a room" or "solid stone" (the latter
    //         is hack.c's movement message).
    if (typ === STONE) return game.level?.flags?.arboreal ? 'tree' : loc.seenv ? 'stone' : 'unexplored';
    // C ref: detect.c reveal_terrain_getglyph() keeps a seen trap only when
    // `which_subset & TER_TRP`; otherwise the browsed glyph is the background.
    // But pager.c do_screen_description() reads glyph_at(), the DISPLAYED
    // glyph: once something during the browse (the first-use tip window's
    // docrt()) has redrawn the remembered map, the trap glyph is back on screen
    // and is what gets described.
    // C ref: pager.c lookat() glyph_is_trap -> trap_description(), whose
    // trapname(tnum, FALSE) draws the hallucinated name from the display RNG.
    { const _tm = game.iflags?.terrainmode | 0;
      const _tt = t_at_hk(x, y);
      const _shown = !!_tt?.tseen && loc.disp_ch === trap_glyph(_tt).ch
          && loc.disp_color === trap_glyph(_tt).color;
      const _t = (!_tm || (_tm & TER_TRP) || _shown) ? _tt : null;
      // C ref: pager.c:1267, lookat(): the displayed trap glyph can still be
      // a land mine after an unseen explosion has replaced the live trap.
      if ((!_tm || (_tm & TER_TRP) || _shown) && loc.mapped_trap_ttyp
          && loc.remembered_glyph?.ch === loc.disp_ch)
          return trap_description(loc.mapped_trap_ttyp, x, y);
      // C ref: pager.c lookat() describes glyph_at(): a seen trap that pool or
      // lava covers (display.h covers_traps), or that terrain made over it
      // hides, shows the terrain glyph and is described as that terrain.
      if (_t && _t.tseen && !covers_objects(loc) && (_tm || loc.disp_ch === trap_glyph(_t).ch))
          return trap_description(_t.ttyp, x, y); }
    const description = game.level?.mapDescriptions?.[`${x},${y}`];
    if (description) return description.text;
    // C ref: defsym.h rows 21/24 — a revealed engraving is DISPLAYED as
    // S_engroom/S_engrcorr, whose explanation is "engraving", so
    // do_screen_description() reports that rather than the floor/corridor
    // underneath.  Ranked below a seen trap and above the bare terrain, matching
    // display.c _map_location's object > trap > engraving > background order
    // (objects and monsters are resolved by the caller).
    // C ref: detect.c reveal_terrain_getglyph(): the glyph browsed is the
    // REMEMBERED one (glyph_at()).  Only when that is an object glyph or the
    // remembered-unseen-monster 'I' (both dropped by the terrain subset) does
    // it become back_to_glyph(), which knows nothing of engravings.  An object
    // the hero never saw (no remembered object glyph) leaves the remembered
    // engraving glyph in place.
    { const _rg = loc.remembered_glyph;
      const _objShown = _rg && (_rg.objotyp != null || _rg.hallucotyp != null || _rg.pile);
      if (is_cmap_engraving_at(x, y) && !_objShown && !loc.invisMon) return 'engraving'; }
    // C ref: display.c back_to_glyph() DBWALL -> S_vcdbridge/S_hcdbridge.
    if (typ === 12 /*DBWALL*/) return 'raised drawbridge';
    if (IS_WALL(typ)) return 'wall';
    if (typ === DOOR) {
        const dm = displayed_doormask(loc);
        if (dm & (D_CLOSED | D_LOCKED)) return 'closed door';
        if (dm & D_ISOPEN) return 'open door';
        /* C ref: pager.c lookat() case S_ndoor: the open portcullis of a drawbridge */
        if (is_drawbridge_wall(x, y) >= 0) return 'open drawbridge portcullis';
        return dm & D_BROKEN ? 'broken door' : 'doorway';
    }
    // C ref: do_screen_description() dispatches on the DISPLAYED glyph: back_to_glyph()
    // picks S_litcorr for `waslit || flags.lit_corridor` and a
    // remembered lit corridor re-darkens to S_corr out of sight (newsym).
    if (typ === CORR) return displayed_corr_is_lit(loc) ? 'lit corridor' : 'corridor';
    if (typ === ROOM) {
        // C ref: display.c back_to_glyph() gives every ROOM square S_room;
        // newsym():1086 rewrites it to S_darkroom out-of-sight when
        // `!lev->waslit || (flags.dark_room && iflags.use_color)` (both
        // default on).  do_screen_description() dispatches on that DISPLAYED
        // glyph, so wording tracks what was last drawn, not room lighting: an
        // unlit square under night vision still reads "floor of a room", and
        // a remembered-but-unseen square reads "dark part" even if lit.
        // The remembered glyph is only rewritten to S_darkroom when newsym()
        // redraws the square out of sight, so a lit square the hero has not
        // yet seen go dark is still a plain S_room ("floor of a room").  A
        // square beside the hero in a doorway can keep its S_darkroom glyph
        // while cansee() is true (ridesweep-k 011 step 83), so the DISPLAYED
        // glyph decides, not current visibility.
        return loc.remembered_glyph?.darkroom ? 'dark part of a room'
                                              : 'floor of a room';
    }
    /* C pager.c didlook: lookat()'s "ice" is replaced by ice_descr() ("steady ice", ...) */
    if (typ === ICE) return ice_descr(x, y);
    if (typ === AIR) {
        /* C dispatches on the DISPLAYED glyph: a remembered S_cloud '#' whose
           terrain has since drifted to air still reads as the cloud. */
        if (loc.disp_ch === '#')
            return Is_airlevel(game.u?.uz) ? 'cloudy area' : 'fog/vapor cloud';
        return 'air'; /* defsyms[S_air].explanation */
    }
    // C ref: pager.c do_screen_description S_pool/S_water/S_lava/S_lavawall
    // glyph branch -> waterbody_name(x, y), which dispatches on SURFACE_AT (==
    // levl[][].typ for a non-drawbridge cell): special-level moat names
    // (medusa "shallow sea", juiblex "swamp", samurai quest home "pond") and
    // hallucinated liquids included.
    if (typ === LAVAPOOL || typ === LAVAWALL || typ === POOL || typ === MOAT
        || typ === WATER)
        return waterbody_name(x, y);
    if (typ === STAIRS) {
        const sd = stair_descr(x, y);
        // C ref: pager.c do_screen_description():1604 — lookat()'s "staircase
        // down" is rewritten on the quest start level for a hero the leader has
        // not yet sent on the quest, matching goto_level()'s own refusal.
        return (sd === 'staircase down' && on_qstart_level_hk() && !ok_to_quest_hk())
               ? 'blocked staircase down' : sd;
    }
    // C ref: defsym.h S_upladder/S_dnladder/S_brupladder/S_brdnladder explanations.
    if (typ === LADDER) return stair_descr(x, y, true);
    if (typ === FOUNTAIN) return 'fountain';
    // C ref: defsym.h PCHAR desc field (defsyms[].explanation), the string
    // do_screen_description() hands back as *firstmatch for a single cmap
    // match.  Without these the catch-all below described a tree as "floor of
    // a room" (seed0367 step 155, autodescribe over the Priest quest home).
    if (typ === TREE) return 'tree';
    // C ref: pager.c lookat():765 case S_cloud — CLOUD gets its own wording
    // rather than defsyms[S_cloud].explanation ("cloud"); '#' shares its symbol
    // with corridor/bars/tree so found>1 always sends S_cloud through lookat().
    if (typ === CLOUD)
        return Is_airlevel(game.u?.uz) ? 'cloudy area' : 'fog/vapor cloud';
    if (typ === IRONBARS) return 'iron bars';
    if (typ === THRONE) return 'opulent throne';
    if (typ === SINK) return 'sink';
    if (typ === GRAVE) return 'grave';
    if (typ === ALTAR) {
        // C ref: pager.c lookat():744 — S_altar sets need_to_look, so firstmatch
        // becomes lookat()'s "%s %saltar" rather than the bare defsyms text.
        const amsk = (loc.altarmask ?? loc.flags ?? 0);
        const algn = Amask2align(amsk & AM_MASK);
        // like endgame high priests, endgame high altars are only recognizable
        // when immediately adjacent
        const ux = game.u?.ux ?? 0, uy = game.u?.uy ?? 0;
        const far_high = Is_astralevel(game.u?.uz) && (amsk & AM_SANCTUM)
            && ((x - ux) * (x - ux) + (y - uy) * (y - uy)) > 2;
        const an_ = far_high ? 'aligned'
                  : algn === A_CHAOTIC ? 'chaotic' : algn === A_NEUTRAL ? 'neutral'
                  : algn === A_LAWFUL ? 'lawful' : algn === A_NONE ? 'unaligned' : 'unknown';
        return `${an_} ${(amsk & AM_SANCTUM) ? 'high ' : ''}altar`;
    }
    // Secret doors/corridors are DISPLAYED as their concealing terrain, and C
    // dispatches on the displayed glyph.
    if (typ === SDOOR) return 'wall';
    // pager.c:788 groups SCORR with STONE in the same "stone" arm.
    if (typ === SCORR) return game.level?.flags?.arboreal ? 'tree' : loc.seenv ? 'stone' : 'unexplored';
    if (typ === DRAWBRIDGE_DOWN) return 'lowered drawbridge';
    return 'floor of a room';
}

// C ref: hack.c:1531 is_valid_travelpt() — the hero's own spot is always valid;
// a cell whose remembered glyph is still unlit solid stone has no travel path.
// Everything else is decided by findtravelpath(TRAVP_VALID), a BFS from the
// hero out to <x,y> over test_move(TEST_TRAV); it consumes no RNG but does
// answer FALSE for an explored-yet-unreachable square (a walled-off room),
// which the old "explored means reachable" shortcut got wrong.
export function is_valid_travelpt(x, y) {
    const u = game.u;
    if (u && x === u.ux && y === u.uy) return true;
    const loc = game.level?.at(x, y);
    // C ref: hack.c:1535-1537. Test the displayed S_stone glyph, not
    // the underlying terrain, which can be an unseen room or corridor.
    const rg = loc?.remembered_glyph;
    if (loc && !loc.seenv && loc.disp_ch === ' ' && !loc.disp_unexplored
        && rg && !rg.nothing && !rg.darkroom && !loc.disp_monster)
        return false;
    const tx = u.tx, ty = u.ty;
    u.tx = x; u.ty = y;
    const ret = findtravelpath(TRAVP_VALID);
    u.tx = tx; u.ty = ty;
    return ret;
}

// C ref: pager.c lookat() glyph_is_object branch -> look_at_object().  When the
// displayed glyph at <x,y> is a floor object (e.g. a STATUE drawn as the
// petrified monster's class letter), lookat names that object via
// distant_name(otmp, doname) instead of the terrain underneath (a plains
// centaur statue reads "a statue of a plains centaur", not "floor of a room").
// Mirrors C's _map_location priority: an object counts only when present and
// not hidden by deep water/lava (covers_objects); the caller already handles a
// spotted monster on top (lookat's glyph_is_monster precedence) before calling
// this.  Returns the name, or null when no floor object is shown.
// look_at_object's terrain suffixes (" in water", " embedded in ...") don't
// apply to a statue on ordinary room floor and are omitted.
// C ref: display.c display_monster() — a mimic posing as an object shows its
// disguise, so glyph_at()/lookat() treat it as that object.
function shows_mimic_object(mtmp, x, y) {
    if (!mtmp || mtmp.mappearance == null) return false;
    if (M_AP_TYPE(mtmp) !== M_AP_OBJECT) return false;
    return mimic_object_glyph(mtmp).glyph?.ch === game.level?.at(x, y)?.disp_ch;
}

// C ref: display.c display_monster() M_AP_FURNITURE arm — a mimic posing as
// furniture draws cmap_to_glyph(mappearance), so glyph_at() is that cmap.
function shows_mimic_furniture(mtmp, x, y) {
    if (!mtmp || mtmp.mappearance == null) return false;
    if (M_AP_TYPE(mtmp) !== M_AP_FURNITURE) return false;
    return furniture_mimic_glyph(mtmp.mappearance | 0).ch === game.level?.at(x, y)?.disp_ch;
}

function look_at_object_here(x, y, describing = false) {
    const loc = game.level?.at(x, y);
    if (!loc) return null;
    // C: object only shown (and thus only named) when the cell has been
    // revealed; an unexplored cell reads as "unexplored area" via terrain.
    if (!loc.seenv && loc.remembered_glyph == null) return null;
    // C ref: pager.c lookat() dispatches on the DISPLAYED glyph: an object drawn
    // on a water/lava square (object/food detection maps it, detect.c
    // map_object()) is named, and look_at_object() adds " in water".
    const drawnObj = describing && !!loc.remembered_glyph?.objotyp
        && loc.remembered_glyph.ch === loc.disp_ch;
    if (covers_objects(loc) && !drawnObj) return null;
    const obj = vobj_at(x, y);
    if (!obj) {
        const remembered = loc.remembered_glyph;
        if (describing && (remembered?.objotyp || remembered?.hallucotyp)
            && remembered.ch === loc.disp_ch)
            return look_at_object(x, y, { kind: 'object', obj: null,
                otyp: remembered.objotyp ? remembered_glyph_otyp(remembered) : remembered.hallucotyp,
                corpsenm: remembered.corpsenm, x, y });
        return null;
    }
    // C dispatches on the DISPLAYED glyph: an object lying on a square whose
    // remembered/drawn glyph is something else (stairs the hero has not seen
    // the object on) is not described.  Hallucination draws random glyphs.
    // A random object glyph remembered while hallucinating names its own otyp,
    // never the real object's (object_from_map -> sobj_at() miss -> mksobj).
    const hrem = loc.remembered_glyph;
    if (describing && hrem?.hallucotyp && !hrem.objotyp
        && hrem.ch === loc.disp_ch && hrem.hallucotyp !== obj.otyp)
        return look_at_object(x, y, { kind: 'object', obj: null, otyp: hrem.hallucotyp,
                                      corpsenm: hrem.corpsenm, x, y });
    // C ref: pager.c lookat() dispatches on glyph_at(): a remembered non-object
    // glyph (dark room floor, stairs) stays that even while the hero hallucinates;
    // an unseen object lying there is not named.  A hallucinated object drawn
    // here would have remembered a random hallucotyp object glyph (handled above).
    if (describing && game.u?.uhallu && hrem && !hrem.objotyp && hrem.hallucotyp == null
        && !hrem.pile && hrem.ch === loc.disp_ch)
        return null;
    if (describing && !game.u?.uhallu && loc.disp_ch != null
        && object_glyph(obj)?.ch !== loc.disp_ch) {
        // C glyph_at() is the REMEMBERED object glyph (e.g. an arrow whose
        // pile has since been changed by a monster out of sight) and
        // object_from_map() looks for a matching sobj_at(), else mksobj()s one.
        if (hrem?.objotyp && hrem.ch === loc.disp_ch)
            return look_at_object(x, y, { kind: 'object', obj: null,
                                          otyp: remembered_glyph_otyp(hrem),
                                          corpsenm: hrem.corpsenm, x, y });
        return null;
    }
    // C glyph_at() is the REMEMBERED object glyph; when it names a different
    // object type than the one lying here now (same display character, e.g.
    // a rock later replaced by a flint stone out of sight), object_from_map()
    // finds no matching sobj_at() and mksobj()s a stand-in of the glyph's type.
    if (describing && !game.u?.uhallu && hrem?.objotyp && hrem.ch === loc.disp_ch
        && hrem.objotyp !== obj.otyp)
        return look_at_object(x, y, { kind: 'object', obj: null,
                                      otyp: remembered_glyph_otyp(hrem),
                                      corpsenm: hrem.corpsenm, x, y });
    // C ref: display.h generic_obj_to_glyph() — an undescribed potion/gem/
    // spellbook is shown as its class's generic object, so lookat() fabricates
    // a stand-in (object_from_map -> mksobj -> next_ident) rather than naming
    // the real object.
    if (describing && obj_is_generic(obj))
        return look_at_object(x, y, { kind: 'object', obj: null, otyp: obj.oclass,
                                      corpsenm: obj.corpsenm, x, y });
    // C ref: pager.c lookat() -> look_at_object(): the terrain suffix (" embedded
    // in stone", " in water", ...) is part of the name for the displayed object.
    if (describing && !game.u?.uhallu)
        return look_at_object(x, y, { kind: 'object', obj: null, otyp: obj.otyp,
                                      corpsenm: obj.corpsenm, x, y });
    // C ref: pager.c look_at_object() — distant_name(otmp, otmp->dknown ?
    // doname_with_price : doname_vague_quan).  A floor stack the hero has not
    // examined up close reads "some gold pieces", not the exact count.
    return distant_name_pub(obj, obj.dknown ? floor_object_name : doname_vague_quan);
}

// C ref: stairs.c known_branch_stairs() + defsym.h S_upstair/S_dnstair vs
// S_brupstair/S_brdnstair.  A staircase that leads to a different dungeon
// branch and has been traversed by the hero is reported as a "branch
// staircase up/down"; an ordinary staircase is "staircase up/down".  Mirrors
// display.js terrain_glyph(STAIRS) / known_branch_stairs.
function stairway_at_local(x, y) {
    for (let s = game.stairs; s; s = s.next)
        if (s.sx === x && s.sy === y) return s;
    return null;
}
function known_branch_stairs_local(sway) {
    return !!(sway && sway.tolev
        && sway.tolev.dnum !== (game.u?.uz?.dnum ?? 0)
        && sway.u_traversed);
}
// C ref: dungeon.c on_level(&u.uz, &qstart_level) — game.qstart_level is filled
// in by dungeon.js's branch table.
function on_qstart_level_hk() {
    const uz = game.u?.uz, q = game.qstart_level;
    return !!(uz && q && uz.dnum === q.dnum && uz.dlevel === q.dlevel);
}

// C ref: quest.c ok_to_quest() lives in js/questok.js (leaf module).
const ok_to_quest_hk = ok_to_quest;

function stair_descr(x, y, ladder = false) {
    const loc = game.level?.at(x, y);
    const up = loc ? !stairs_go_down(loc, x, y)
                   : (game.level?.upstair?.x === x && game.level?.upstair?.y === y);
    const sway = stairway_at_local(x, y);
    const branch = known_branch_stairs_local(sway);
    const what = ladder ? 'ladder' : 'staircase';
    return `${branch ? 'branch ' : ''}${what} ${up ? 'up' : 'down'}`;
}

// C ref: dothrow.c walk_path() — Bresenham line from src to dest, calling
// check() at each intermediate cell; returns false (blocked) at the first
// cell where check() fails.  Used by the jump validity test.
function walk_path(sx, sy, dx0, dy0, check) {
    let dx = dx0 - sx, dy = dy0 - sy;
    let x = sx, y = sy;
    let xchg = dx < 0 ? -1 : 1; if (dx < 0) dx = -dx;
    let ychg = dy < 0 ? -1 : 1; if (dy < 0) dy = -dy;
    let i = 0, err = 0;
    let keep = true;
    if (dx < dy) {
        while (i++ < dy) {
            y += ychg; err += dx << 1;
            if (err > dy) { x += xchg; err -= dy << 1; }
            if (!(keep = check(x, y))) break;
        }
    } else {
        while (i++ < dx) {
            x += xchg; err += dy << 1;
            if (err > dx) { y += ychg; err -= dx << 1; }
            if (!(keep = check(x, y))) break;
        }
    }
    return keep;
}

// C ref: apply.c gj.jumping_is_magic — set by jump() so get_valid_jump_position()
// (a getpos callback with no magic argument) knows which rule set applies.
let jumping_is_magic = 0;
register_process_static(() => { jumping_is_magic = 0; });
export function set_jumping_is_magic(magic) { jumping_is_magic = magic; }
// C ref: apply.c enum jump_trajectory.
const jAny = 0, jHorz = 1, jVert = 2, jDiag = 3;

// C ref: apply.c check_jump() callback — walls, closed doors, open doors on a
// disallowed trajectory, and boulders block the jump (unless Passes_walls).
function check_jump(traj, x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return false;
    if (Passes_walls()) return true;
    if (IS_STWALL(loc.typ)) return false;
    if (IS_DOOR(loc.typ)) {
        if (closed_door(x, y)) return false;
        if ((loc.doormask & D_ISOPEN) !== 0 && traj !== jAny
            /* reject diagonal jump into or out-of or through open door */
            && (traj === jDiag
                /* reject horizontal jump through horizontal open door
                   and non-horizontal (ie, vertical) jump through
                   non-horizontal (vertical) open door */
                || ((traj & jHorz) !== 0) === (!!loc.horizontal)))
            return false;
        /* empty doorways aren't restricted */
    }
    /* let giants jump over boulders */
    if (boulder_at(x, y) && !throws_rocks_flag(youmonst_data())) return false;
    return true;
}

// C ref: apply.c is_valid_jump_pos(x, y, magic, showmsg) — the checks, returning
// the failure message (null when the jump is valid) so callers choose whether
// to emit it.  Every failure message is a real pline()/You()/There() call
// (apply.c:1900,1904,1908,1912,1951) routed through update_topl's
// merge-or-page logic. Only permanent intrinsic jumping is restricted to a
// knight's move. A timeout or an extrinsic permits the full jump range.
function jump_pos_problem(x, y, magic) {
    const u = game.u;
    const EJumping = worn_extrinsic(JUMPING);
    if (!magic && !((u?.uprops?.HJumping | 0) & ~INTRINSIC)
        && !EJumping && distu(x, y) !== 5) return 'Illegal move!';
    if (distu(x, y) > (magic ? 6 + magic * 3 : 9)) return 'Too far!';
    if (!isok(x, y)) return 'You cannot jump there!';
    if (!cansee(x, y)) return 'You cannot see where to land!';
    const lev = game.level?.at(u.ux, u.uy);
    const dx = x - u.ux, dy = y - u.uy;
    let ax = Math.abs(dx), ay = Math.abs(dy);
    /* diag: any non-orthogonal destination classified as diagonal */
    const diag = (magic || Passes_walls() || (!dx && !dy)) ? jAny
        : !dy ? jHorz : !dx ? jVert : jDiag;
    /* traj: flatten out the trajectory => some diagonals re-classified */
    if (ax >= 2 * ay) ay = 0;
    else if (ay >= 2 * ax) ax = 0;
    const traj = (magic || Passes_walls() || (!ax && !ay)) ? jAny
        : !ay ? jHorz : !ax ? jVert : jDiag;
    if (diag === jDiag && lev && IS_DOOR(lev.typ)
        && (lev.doormask & D_ISOPEN) !== 0
        && (traj === jDiag
            || ((traj & jHorz) !== 0) === (!!lev.horizontal)))
        return "You can't jump diagonally out of a doorway.";
    if (!walk_path(u.ux, u.uy, x, y, (cx, cy) => check_jump(traj, cx, cy)))
        return 'There is an obstacle preventing that jump.';
    return null;
}

async function is_valid_jump_pos(x, y, showmsg, magic = 0) {
    const problem = jump_pos_problem(x, y, magic);
    if (problem && showmsg) await pline(problem);
    return !problem;
}

// C ref: apply.c get_valid_jump_position() — used by getpos autodescribe to
// flag "(invalid target)", and by the jump position highlight.
function get_valid_jump_position(x, y) {
    const loc = game.level?.at(x, y);
    if (!isok(x, y) || !loc) return false;
    if (!(loc.typ >= DOOR || Passes_walls())) return false; // ACCESSIBLE(typ) == typ >= DOOR
    return !jump_pos_problem(x, y, jumping_is_magic);
}

// C ref: getpos.c getpos() — the first targeting frame's terminal cursor.
// jump() calls getpos_sethilite(display_jump_positions, get_valid_jump_position)
// (use_pole() likewise with display_polearm_positions/get_valid_polearm_position)
// before getpos().  getpos_sethilite -> selection_force_newsyms(sel) calls
// newsym_force(x,y) on every valid jump position, marking those gbuf cells
// gnew.  getpos()'s opening "curs(WIN_MAP, u.ux,u.uy); flush_screen(0)" then
// REDRAWS each gnew cell in flush_screen's row-major order (y ascending, then
// x ascending), and because flush_screen(0) does not re-home the cursor on the
// hero, the tty cursor is left one past the LAST redrawn glyph — i.e. on the
// highest-row, then highest-column valid jump position.  A drawn glyph at map
// (gx,gy) leaves the tty cursor at column gx, row gy+1 (curx is incremented
// past the glyph; map row gy maps to screen row gy+1).  This affects only the
// first frame; once a key is read, the gnew flags are cleared and the cursor
// tracks the logical targeting position normally.
// Returns the recorded terminal cursor [col,row] for that first frame, or null
// when there are no valid jump positions (then the cursor stays on the hero).
function jump_hilite_first_cursor(validfn = get_valid_jump_position, radius = 4, skipHero = true) {
    const u = game.u;
    let gx = -1, gy = -1;
    // display_jump_positions scans dx,dy in -4..4 (display_polearm_positions
    // -3..3); the valid set is identical to the cells selection_force_newsyms
    // marks gnew.  We want flush_screen's draw order (row-major: greatest y
    // wins, then greatest x).
    for (let y = u.uy - radius; y <= u.uy + radius; y++) {
        for (let x = u.ux - radius; x <= u.ux + radius; x++) {
            if (!isok(x, y)) continue;
            if (skipHero && x === u.ux && y === u.uy) continue;
            if (!validfn(x, y)) continue;
            // row-major last: y is the dominant key (>=), x the tiebreak (>=)
            if (y > gy || (y === gy && x > gx)) { gx = x; gy = y; }
        }
    }
    if (gx < 0) return null;
    // glyph-drawn cursor convention: column = map x, row = map y + 1.
    return [gx, gy + 1];
}

// C ref: apply.c jump() tail: uc={u.ux,u.uy}; range=max(|dx|,|dy|);
// walk_path(&uc, &cc, hurtle_jump, &range); teleds(cc.x, cc.y, TELEDS_NO_FLAGS);
// nomul(-1); morehungry(rnd(25)).
// <nux,nuy> is the getpos()-validated TARGET square, not necessarily the
// square actually reached: dothrow.js's real hurtle_jump/walk_path walk the
// Bresenham path from the hero one square at a time and stop short
// (dothrow.js hurtle_step's "You bump into X" arm) at the first monster,
// wall, closed door, or boulder in the way, exactly as a physical jump does.
// The previous version always landed on the raw requested square, so a
// monster standing between the hero and the target left the hero jumping
// PAST it instead of bumping into it and stopping one square short (the
// seed4500-knight-coverage m800000 step-211 divergence: C's hill orc in the
// path made C's landing ux two short of ours).  teleds() is the real port
// (js/teleport.js), not a reduced reimplementation: it runs
// spoteffects()/dotrap() at whatever square is actually reached, so a jump
// that lands on a trap now triggers it, matching C's landing-trap behavior.
async function jump_landing(nux, nuy) {
    const u = game.u;
    const uc = { x: u.ux, y: u.uy };
    const cc = { x: nux, y: nuy };
    let range = Math.abs(cc.x - uc.x);
    const rangeY = Math.abs(cc.y - uc.y);
    if (range < rangeY) range = rangeY;
    const { walk_path, hurtle_jump } = await import('./dothrow.js');
    await walk_path(uc, cc, hurtle_jump, { range });

    const { teleds } = await import('./teleport.js');
    // C ref: apply.c jump() never sets u.umoved (only hack.c domove()'s real
    // walking, and one trap-escape case, do).  u_calc_moveamt() reads it to
    // decide whether a MOUNTED hero's movement ration comes from the steed's
    // mcalcmove() instead of the hero's own species mmove; a jump wrongly
    // marked as u.umoved left a riding Knight's post-jump turn drawing the
    // steed's rn2(NORMAL_SPEED) rounding roll (and using its speed) exactly
    // where C draws neither and uses the hero's own 12.  teleds() itself does
    // not touch u.umoved either (js/teleport.js, matching teleport.c).
    await teleds(cc.x, cc.y, TELEDS_NO_FLAGS);

    // C ref: apply.c jump() tail — nomul(-1), "busy jumping" for one turn; see
    // nomul()'s comment above for why the negative-multi path matters here.
    // Runs AFTER teleds() (which itself calls nomul(0)) so it wins, matching
    // C's post-teleds nomul(-1) override.
    nomul(-1);
    game.multi_reason = 'jumping around';
    game.nomovemsg = '';

    // morehungry(rnd(25)) — roll first (argument evaluation), then apply; its
    // newuhs(TRUE) announces a hunger-state change ("You are beginning to feel
    // hungry.") and can draw the FAINTING roll.
    const num = rnd(25);
    await (await import('./eat.js')).morehungry(num);
}

// C ref: getpos.c IS_UNEXPLORED_LOC() — a never-drawn cell.  Same test
// terrain_description() uses for its "unexplored area" answer.
function gloc_unexplored(x, y) {
    if (!isok(x, y)) return false;
    const loc = game.level?.at(x, y);
    return !loc || (!loc.seenv && loc.remembered_glyph == null);
}

// C ref: detect.c reveal_terrain_getglyph() without TER_FULL: while #terrain
// browses, glyph_at() is the remembered glyph minus the subsets left out.  A
// remembered object glyph (no TER_OBJ) or the remembered-unseen 'I' becomes
// the seen trap (TER_TRP) or else back_to_glyph() of lastseentyp[][].
// Returns 'trap' or 'background' for such a replaced glyph, else null.
function gloc_terrain_strip(x, y, loc) {
    const tm = game.iflags?.terrainmode | 0;
    if (!tm || (tm & (TER_FULL | 0x20 /* TER_DETECT */))) return null;
    const rg = loc.remembered_glyph;
    const objGlyph = !(tm & TER_OBJ) && !!rg && !!(rg.objotyp || rg.hallucotyp);
    if (!objGlyph && !loc.invisMon) return null;
    if ((tm & TER_TRP) && !covers_objects(loc) && t_at(x, y)?.tseen) return 'trap';
    return 'background';
}

// Is the DISPLAYED glyph at <x,y> something other than a cmap symbol (a
// visible monster, remembered 'I', warning, object or seen trap on top)?
function gloc_glyph_covered(x, y, loc, mtmp) {
    const tm = game.iflags?.terrainmode | 0;
    if ((tm & TER_FULL) !== 0) return false;
    const strip = gloc_terrain_strip(x, y, loc);
    if (strip) return strip === 'trap';
    // the #terrain subsets drop warnings (no TER_MON) and traps (no TER_TRP)
    const keepMons = !tm || (tm & 0x08 /* TER_MON */) !== 0;
    const keepTraps = !tm || (tm & TER_TRP) !== 0;
    const keepObjs = !tm || (tm & TER_OBJ) !== 0;
    // C ref: getpos.c glyph_is_cmap(glyph_at(x,y)): only a DRAWN monster covers the
    // cmap glyph (a sensed-but-undrawn one, via monster detection, does not).
    if (mtmp && loc.disp_monster) return true;
    if (loc.invisMon || (keepMons && loc.disp_warning)) return true;
    // C reads glyph_at() (the displayed glyph): an object the hero has not seen
    // (remembered glyph is still the dark room) leaves the cmap glyph in place.
    const dobj = keepObjs ? vobj_at(x, y) : null;
    if (dobj && !covers_objects(loc) && object_glyph(dobj)?.ch === loc.disp_ch) return true;
    // a remembered object glyph (e.g. a boulder since moved or destroyed) is
    // still what glyph_at() reports until the square is seen again
    const rg = loc.remembered_glyph;
    if ((rg?.objotyp || rg?.hallucotyp) && rg.ch === loc.disp_ch) return true;
    return keepTraps && gloc_trap_glyph_shown(x, y, loc);
}

// C ref: display.c MAP_TRP/map_trap() — glyph_at() is the trap glyph only when
// the hero's map actually carries it: a discovered trap not covered by deep
// water/lava whose glyph was drawn or remembered.  A trap carried by a
// Plane of Water bubble onto a never-seen square keeps the level's base water
// glyph there (movebubbles() resets levl[][] and moves only btrap->tx/ty),
// so tseen alone says nothing.
function gloc_trap_glyph_shown(x, y, loc) {
    if (covers_objects(loc)) return false;
    const rg = loc.remembered_glyph;
    // C ref: getpos.c:451 reads glyph_at().  A trap glyph remembered by
    // map_trap() stays on screen after the trap itself was replaced out of
    // sight (a land mine exploding into a pit), so the stamped ttyp decides
    // while that glyph is the one displayed; #terrain's background view does
    // not display it.
    if (loc.mapped_trap_ttyp) {
        const mg = trap_glyph({ ttyp: loc.mapped_trap_ttyp });
        if (loc.disp_ch === mg.ch && rg?.ch === mg.ch && rg.color === mg.color) return true;
    }
    const trap = t_at(x, y);
    if (!trap || !trap.tseen) return false;
    if (loc.disp_trap) return true;
    // Other draw paths (arrival vision of an already-seen hole/pit) show the
    // trap glyph without the disp_trap stamp: the displayed and remembered
    // glyph are then the trap's own symbol, never the base-element water glyph.
    const tg = trap_glyph(trap);
    return loc.disp_ch === tg.ch && rg?.ch === tg.ch && rg.color === tg.color;
}

// C ref: getpos.c gather_locs_interesting(x, y, gloc) — does the DISPLAYED
// glyph at <x,y> belong to this jump class?  C dispatches on glyph_at(); our
// display model keeps the same information as seenv/remembered_glyph plus the
// cell's terrain, so the cmap categories are read off loc.typ once the cell has
// actually been drawn.  getloc_filter defaults to GFILTER_NONE (no view/area
// restriction) and getloc_usemenu defaults Off, so neither is modelled.
const GLOC_MONS = 0, GLOC_OBJS = 1, GLOC_DOOR = 2, GLOC_EXPLORE = 3,
      GLOC_INTERESTING = 4, GLOC_VALID = 5;

// C ref: display.c unmap_object() — `lev->glyph = cmap_to_glyph(S_stone)` on a
// never-seen spot (and the "dark room remembered dark" case).  S_stone is a
// cmap glyph that is_cmap_wall() covers (sym.h), so getpos.c's DOOR/EXPLORE
// arms do not see a door/room/corridor there and the INTERESTING arm
// excludes it.  Our remembered_glyph keeps it as a blank cell.
// C ref: getpos.c GLOC_DOOR tests is_cmap_door()/S_ndoor on glyph_at(), the
// REMEMBERED glyph.  A door a monster tunnelled (mdig_tunnel) or a wall that
// became a door out of the hero's sight keeps its old wall glyph until it is
// seen again, so the terrain alone is not enough.  The remembered cell must
// draw like some door state (closed/open/broken/doorless, either orientation).
function gloc_remembers_door(loc, x, y) {
    const rg = loc.remembered_glyph;
    if (!rg) return true; // no memory kept: fall back to the terrain
    for (const doormask of [D_NODOOR, D_BROKEN, D_ISOPEN, D_CLOSED])
        for (const horizontal of [false, true]) {
            const g = terrain_glyph({ typ: DOOR, doormask, horizontal }, x, y);
            if (g.ch === rg.ch && !!g.dec === !!rg.decgfx && g.color === rg.color)
                return true;
        }
    return false;
}
// A remembered dark room square (rg.darkroom) also draws as a blank, but its
// glyph is S_darkroom, which getpos.c is_cmap_room() accepts for GLOC_EXPLORE.
// Under a blank symset a remembered door also draws ' ', but its glyph is a door.
function gloc_remembers_stone(loc, x, y) {
    const rg = loc.remembered_glyph;
    return !!rg && rg.ch === ' ' && !rg.darkroom && !rg.objotyp && !rg.hallucotyp
        && !(loc.typ === DOOR && gloc_remembers_door(loc, x, y));
}
export function gather_locs_interesting(x, y, gloc, validfn, detectMode = false) {
    // C ref: getpos.c:444 — the '"'/travel filters restrict the scan before any
    // gloc-specific test runs.  #lookaround sets GFILTER_VIEW for its per-cell
    // scan, so a remembered-but-currently-unseen feature must NOT be reported.
    if (game.iflags?.getloc_filter === GFILTER_VIEW && !cansee(x, y))
        return false;
    if (game.iflags?.getloc_filter === GFILTER_AREA && !gloc_same_area(x, y)
        && !gloc_same_area(x - 1, y) && !gloc_same_area(x, y - 1)
        && !gloc_same_area(x + 1, y) && !gloc_same_area(x, y + 1))
        return false;
    // A detection browse paints only the sensed monsters on a blank map, so the
    // glyph at every other spot is unexplored and matches no class.
    if (detectMode) {
        // gold/object detection browses a map whose DISPLAYED glyphs include the
        // detected objects (detect.c map_object() + browse_map()), so the object
        // and 'anything interesting' classes match those remembered object glyphs.
        const dloc = game.level?.at(x, y);
        const drem = dloc?.remembered_glyph;
        // A hallucinated object is a random object glyph (hallucotyp): still
        // glyph_is_object(), excluded only when the draw was BOULDER or ROCK.
        const hotyp = drem?.objotyp ? drem.objotyp : drem?.hallucotyp;
        const objShown = !!(hotyp && drem.ch === dloc.disp_ch);
        if (gloc === GLOC_OBJS)
            return objShown && (!!drem.pile || (hotyp !== 475 /*BOULDER*/
                                                && hotyp !== 474 /*ROCK*/));
        // glyph_is_monster(glyph_at()): only a monster actually DRAWN counts; a
        // mimic or gold-carrier shown as the sensed object is not (disp_monster).
        const dmon = !!dloc?.disp_monster && !!m_at(x, y);
        // getpos.c:455: GLOC_MONS skips the long worm tail glyph ('~'), while
        // GLOC_VALID/GLOC_INTERESTING (no getvalid) keep it.
        if (gloc === GLOC_MONS) return dmon && dloc.disp_ch !== '~';
        return (gloc === GLOC_INTERESTING || gloc === GLOC_VALID)
               && (dmon || objShown);
    }
    const loc = game.level?.at(x, y);
    if (!loc) return false;
    // C ref: getpos.c:444 glyph_at(x,y) while swallowed: swallowed() cls()es the
    // map and shows only the hero (a monster glyph) and the eight swallow-wall
    // glyphs around it.  A swallow glyph is not glyph_is_cmap, so it is never a
    // door/explore target and is never excluded as plain terrain: it is
    // "interesting".  Every other square is blank (unexplored).
    if (game.u?.uswallow && !game.iflags?.terrainmode) {
        const gdx = Math.abs(x - game.u.ux), gdy = Math.abs(y - game.u.uy);
        const hero = gdx === 0 && gdy === 0;
        const ring = gdx <= 1 && gdy <= 1 && !hero;
        if (gloc === GLOC_VALID && validfn) return !!validfn(x, y);
        if (gloc === GLOC_MONS) return hero;
        if (gloc === GLOC_INTERESTING || gloc === GLOC_VALID) return hero || ring;
        return false;
    }
    // C ref: display.c under_water() -- while submerged (not on the Plane of Water)
    // the display buffer is cls()ed and only the 3x3 around the hero is redrawn, so
    // glyph_at() is unexplored everywhere else and no gloc class matches there
    // (getpos.c gather_locs_interesting()); only getpos's own validity callback can.
    if (game.u?.uinwater && !Is_waterlevel(game.u.uz) && !game.iflags?.terrainmode
        && !detectMode
        && (Math.max(Math.abs(x - game.u.ux), Math.abs(y - game.u.uy)) > 1
            || !(loc.typ === ICE || IS_POOL(loc.typ) || IS_LAVA(loc.typ)))
        && !(x === game.u.ux && y === game.u.uy)) {
        return gloc === GLOC_VALID && validfn ? !!validfn(x, y) : false;
    }
    // C ref: detect.c reveal_terrain_getglyph() TER_FULL -- the browsed glyph is
    // back_to_glyph() with seenv forced to SVALL, so every cell is "explored" and
    // no monster/object/trap glyph covers the terrain.
    const terrainFull = ((game.iflags?.terrainmode || 0) & 0x10 /* TER_FULL */) !== 0;
    const explored = terrainFull || !gloc_unexplored(x, y);
    // C ref: display.c show_region() draws a visible gas cloud with show_glyph()
    // only, so glyph_at() is the cmap S_poisoncloud or S_cloud (loc.disp_region)
    // until the square is redrawn: never a monster, object, door, room or
    // corridor glyph.  GLOC_INTERESTING excludes S_cloud but not S_poisoncloud.
    if (!terrainFull && loc.disp_region) {
        if (gloc === GLOC_VALID && validfn) return !!validfn(x, y);
        if (gloc === GLOC_INTERESTING || gloc === GLOC_VALID)
            return loc.disp_region === 'poison';
        return false;
    }
    // C ref: getpos.c:466 is_cmap_door || is_cmap_drawbridge || S_ndoor on the
    // DISPLAYED glyph.  back_to_glyph() shows a drawbridge as S_?cdbridge on its
    // DBWALL portcullis and S_?odbridge on DRAWBRIDGE_DOWN; the DRAWBRIDGE_UP
    // span itself displays the water/ice/lava/room beneath it.
    const stoneGlyph = !terrainFull && gloc_remembers_stone(loc, x, y);
    // #terrain without TER_OBJ: a remembered object/'I' glyph is browsed as the
    // background of lastseentyp[][] (or the seen trap), not as the object.
    const strip = !terrainFull ? gloc_terrain_strip(x, y, loc) : null;
    const shownTyp = strip === 'background' ? (game.lastseentyp?.[x]?.[y] ?? loc.typ) : loc.typ;
    // A bridge square that changed state out of the hero's sight keeps its
    // remembered glyph, so the displayed cmap (not levl typ) decides: a portcullis
    // still drawn '#' is a drawbridge cmap, a span still drawn as moat is not.
    let dbShown = null;
    if (!terrainFull && !strip && loc.disp_ch != null) {
        const memdot = loc.disp_ch === '.' || (loc.disp_ch === '~' && loc.disp_decgfx);
        if (loc.typ === DOOR && loc.disp_ch === '#') dbShown = true;
        else if (loc.typ === DRAWBRIDGE_DOWN) dbShown = !(loc.disp_ch === '}' || loc.disp_ch === '`');
        else if (((loc.typ === MOAT || loc.typ === LAVAPOOL) ? !!loc.db_destroyed_span : loc.typ === DRAWBRIDGE_UP) && memdot)
            dbShown = true;
    }
    const isDoorSym = explored && !stoneGlyph && strip !== 'trap'
                      && (dbShown != null ? dbShown
                          : ((shownTyp === DOOR && (strip || gloc_remembers_door(loc, x, y)))
                             || shownTyp === 12 /*DBWALL*/
                             || shownTyp === 34 /*DRAWBRIDGE_DOWN*/));
    const terrainmode = game.iflags?.terrainmode || 0;
    const showMonsters = !terrainmode || (terrainmode & 0x08 /* TER_MON */) !== 0;
    const mtmp = showMonsters ? m_at(x, y) : null;
    // C ref: display.c display_monster() M_AP_FURNITURE: a mimic posing as
    // furniture draws cmap_to_glyph(mappearance), so getpos.c tests that cmap
    // symbol, not the terrain under it (a "grave" mimic on room floor is
    // interesting, a "door" mimic is a door target).
    if (shows_mimic_furniture(mtmp, x, y)) {
        const cm = gloc_cmap_class(mtmp.mappearance | 0);
        switch (gloc) {
        case GLOC_MONS:
        case GLOC_OBJS:
            return false;
        case GLOC_DOOR:
            return cm.door;
        case GLOC_EXPLORE:
            return cm.explore
                && (gloc_unexplored(x + 1, y) || gloc_unexplored(x - 1, y)
                    || gloc_unexplored(x, y + 1) || gloc_unexplored(x, y - 1));
        case GLOC_VALID:
            if (validfn) return !!validfn(x, y);
            /* fallthrough */
        default:
            return cm.door || !cm.plain || known_vibrating_square_at(x, y);
        }
    }
    switch (gloc) {
    case GLOC_MONS:
        // C's glyph_is_monster(glyph_at(x,y)) tests the displayed glyph, minus
        // the long worm tail glyphs (getpos.c:455).  S_WORM_TAIL '~' is that
        // glyph's only symbol, so a hallucinated pet/monster that the display
        // rng drew as PM_LONG_WORM_TAIL is skipped as well.
        // A mimic drawn as an object or furniture has disp_monster false (the
        // object jump names it); one shown by monster detection is drawn as
        // the monster glyph itself, so it counts here.
        if (loc.disp_hstatue && !mtmp) return loc.disp_ch !== '~';
        // C ref: getpos.c gather_locs_interesting() tests glyph_is_monster(glyph_at()),
        // the DISPLAYED glyph: a monster still drawn from an earlier sighting counts
        // even when the hero can no longer spot it (no canspotmon()).
        return !!(loc.disp_monster && loc.disp_ch !== '~');
    case GLOC_OBJS:
        // a hallucinated statue is displayed as a MONSTER glyph (display.h statue_to_glyph)
        if (loc.disp_hstatue && !mtmp) return false;
        if (shows_mimic_object(mtmp, x, y))
            return mtmp.mappearance !== 475 /*BOULDER*/ && mtmp.mappearance !== 474 /*ROCK*/;
        // C excludes only the normal BOULDER and ROCK glyphs, not their
        // piletop variants (getpos.c:462-464, display.h:943-945).
        // C ref: getpos.c gather_locs_interesting() `glyph_is_object(glyph_at(x,y))`:
        // the DISPLAYED glyph decides.  A monster the hero merely senses (monster
        // detection, blind telepathy off-screen) without drawing it leaves the
        // remembered object glyph in place, so only a drawn monster hides it.
        if (mtmp && loc.disp_monster) return false;
        // C ref: getpos.c:462. A web glyph is not an amulet glyph even
        // when an unseen amulet on the same square shares its character.
        if (loc.disp_trap || (loc.mapped_trap_ttyp
            && !loc.disp_objotyp && !loc.disp_hallucobj)) return false;
        const rememberedObject = loc.remembered_glyph;
        // A hallucinated floor object displays a random object glyph
        // (display.h random_obj_to_glyph): still glyph_is_object(), so the
        // 'o' jump lands on it unless the random draw was BOULDER or ROCK.
        if (rememberedObject?.hallucotyp != null && rememberedObject.ch === loc.disp_ch)
            return rememberedObject.hallucotyp !== 475 /*BOULDER*/
                && rememberedObject.hallucotyp !== 474 /*ROCK*/;
        if (rememberedObject?.objotyp && rememberedObject.ch === loc.disp_ch)
            return rememberedObject.pile
                || (rememberedObject.objotyp !== 475 /*BOULDER*/
                    && rememberedObject.objotyp !== 474 /*ROCK*/);
        if (!look_at_object_here(x, y) || covers_objects(x, y)) return false;
        {
            // glyph_is_object(glyph_at(x,y)): the DISPLAYED glyph must be the
            // object (a level revealed by mapping shows terrain only).
            const o = vobj_at(x, y);
            if (o.otyp === 475 /*BOULDER*/ || o.otyp === 474 /*ROCK*/) return false;
            return object_glyph(o).ch === loc.disp_ch;
        }
    case GLOC_DOOR:
        return isDoorSym && !gloc_glyph_covered(x, y, loc, mtmp);
    case GLOC_EXPLORE:
        // C tests glyph_is_cmap(glyph_at()): a displayed monster, remembered
        // 'I', warning, object, seen trap or engraving glyph is not a cmap
        // door/room/corridor symbol.  Neither is a remembered WALL glyph on a
        // square that has since become floor (an umber hulk's tunnel, a dug
        // wall) out of the hero's sight.
        return explored && !stoneGlyph
            && (terrainFull || !loc.disp_unexplored)
            && (isDoorSym || loc.typ === ROOM || loc.typ === CORR)
            && !(loc.typ !== DOOR && loc.remembered_glyph?.wall)
            && !gloc_glyph_covered(x, y, loc, mtmp)
            && !is_cmap_engraving_at(x, y)
            && (gloc_unexplored(x + 1, y) || gloc_unexplored(x - 1, y)
                || gloc_unexplored(x, y + 1) || gloc_unexplored(x, y - 1));
    case GLOC_VALID:
        if (validfn) return !!validfn(x, y);
        /* fallthrough */
    case GLOC_INTERESTING:
    default:
        if (isDoorSym) return true;
        if (loc.disp_hstatue && !mtmp) return true;
        if (loc.disp_monster) return true;
        // Warning and remembered invisible glyphs are interesting, but
        // neither is a monster target for GLOC_MONS.
        // detect.c do_mapping()'s browse_map(TER_DETECT|...) leaves the remembered
        // 'I' and warning glyphs on the screen; reveal_terrain() replaces them.
        if ((showMonsters || (terrainmode & 0x20 /* TER_DETECT */))
            && (loc.invisMon || loc.disp_warning)) return true;
        if (!explored || stoneGlyph) return false;
        if (shows_mimic_object(mtmp, x, y)) return true;
        const rememberedObj = loc.remembered_glyph;
        if (rememberedObj?.objotyp != null && rememberedObj.ch === loc.disp_ch) return true;
        const displayedObj = vobj_at(x, y);
        if (displayedObj && !covers_objects(loc)
            && object_glyph(displayedObj).ch === loc.disp_ch) return true;
        // C ref: display.c MAP_TRP macro — a discovered trap not covered by
        // deep water/lava displays (and thus counts as interesting) whenever
        // no floor object is shown on top of it.  Without this, a pit/spiked
        // pit/etc. sitting on ordinary room floor or corridor fell through to
        // the plain-terrain exclusion below and getpos's 'a' jump skipped it
        // entirely (bl036 step 248: 'a' landed on a farther object instead of
        // the nearer already-discovered pit).
        if (gloc_trap_glyph_shown(x, y, loc)) return true;
        // C tests the displayed cmap sym, and S_engroom/S_engrcorr are NOT in
        // the exclusion list below (they sit outside is_cmap_room/is_cmap_corr),
        // so an engraved room/corridor square stays interesting even though its
        // TERRAIN is plain ROOM/CORR.  Without this, getpos's 'a' jump skipped
        // the hero's own engraving.
        if (is_cmap_engraving_at(x, y)) return true;
        // "not interesting": walls, trees, bars, ice, air, cloud, lava, water,
        // plain room floor and corridor.  C tests the DISPLAYED glyph
        // (glyph_at()), not the true terrain: an undiscovered SDOOR/SCORR
        // renders identically to a wall/STONE until found (cvt_sdoor_to_door /
        // the SCORR->CORR conversion is what actually flips loc.typ), so both
        // must be excluded here too — the codebase's usual `IS_WALL(typ) ||
        // typ === SDOOR` pairing (apply.js, dig.js, cmd.js, ...) was missing.
        // A door still remembered as a wall (never seen as a door) shows a
        // wall glyph, which C excludes (is_cmap_wall on glyph_at()).
        if (loc.remembered_glyph?.wall) return false;
        return !(IS_WALL(loc.typ) || loc.typ === ICE || loc.typ === ROOM
                 || loc.typ === CORR || loc.typ === STONE
                 || loc.typ === SDOOR || loc.typ === SCORR
                 || loc.typ === TREE || loc.typ === IRONBARS
                 || IS_POOL(loc.typ) || IS_LAVA(loc.typ) || IS_AIR(loc.typ));
    }
}

// C ref: getpos.c gather_locs() — every matching spot plus the hero's own,
// sorted by cmp_coord_distu (chebyshev distance from the hero, ties by y then
// x).  The hero's spot always sorts to index 0.
export function gather_locs(gloc, validfn, detectMode = false) {
    const u = game.u;
    const arr = [];
    gloc_filter_init();
    for (let x = 1; x < COLNO; x++)
        for (let y = 0; y < ROWNO; y++)
            if ((u && x === u.ux && y === u.uy)
                || gather_locs_interesting(x, y, gloc, validfn, detectMode))
                arr.push({ x, y });
    gloc_filter_done();
    const distu_cheb = (c) => Math.max(Math.abs((u?.ux ?? 0) - c.x), Math.abs((u?.uy ?? 0) - c.y));
    arr.sort((a, b) => {
        const d = distu_cheb(a) - distu_cheb(b);
        if (d) return d;
        return (a.y !== b.y) ? (a.y - b.y) : (a.x - b.x);
    });
    return arr;
}

// Render the farlook/getpos frame: base map + status (already on the grid via
// flush_screen) with the message line set and the cursor on the map at the
// targeting location <cx,cy> (display column cx-1, row cy+1).
async function getpos_render(message, cx, cy, hist = 'append', line = message) {
    // C ref: auto_describe() prints with custompline(SUPPRESS_HISTORY), whose
    // tty_putstr remember_topl()s the old topline without recording this one;
    // pline()-style messages ('pline') go through update_topl, which
    // remember_topl()s then records them; 'append' means `message` already
    // includes the topline it was concatenated onto (`line` is the new one).
    if (hist !== 'append') remember_topl();
    if (hist !== 'suppress') game._toplines = wrap_topl(message).join('\n');
    game._pending_message = message || '';
    // C ref: pline.c vpline():281-282 — every one of these is a vpline()
    // message, so it becomes gp.prevmsg and resets iflags.last_msg.
    if (line) { game._prevmsg = line; game.last_msg = 0; }
    // C ref: tty_putstr() with ATR_NOHISTORY (auto_describe()'s
    // SUPPRESS_HISTORY) calls show_topl()/addtopl(), NOT update_topl(): no
    // word-wrap and no --More--, topl_putsym() just hard-wraps at column CO-1
    // (the same path tty_yn_function's prompt takes, see display.js
    // _toplPromptMsg).  A long monster name made the autodescribe line break
    // mid-word on row 1 with the cursor still on the map.
    const hardWrap = hist === 'suppress' && message && wrap_topl(message).length > 1;
    if (hardWrap) { game._toplPromptMsg = message; game._toplPromptFull = message; }
    // C update_topl()/redotoplin() marks each fresh message NEED_MORE.
    // readchar() acknowledges descriptions, but a final "Done." has no read.
    game._toplin = message ? 1 : 0;
    await flush_screen(1);
    curs_map(cx, cy);
    // C ref: topl.c redotoplin():139 — auto_describe()'s custompline() goes
    // through update_topl like any other message, so a description long enough
    // to word-wrap onto a second row blocks on --More-- right away (the long
    // "a doorway or the floor of a room or ..." cmap list does).
    if (message && !hardWrap && topl_rows(message).length > 1) {
        await topl_more();
        game._toplin = 0;
        game._pending_message = '';
    }
}

// C ref: getpos.c getpos(ccp, force, goal) — cursor-positioning loop.  The loop
// structure mirrors C: at the top of each iteration auto_describe() refreshes
// the message line for the current cursor cell whenever a message hasn't just
// been "given"; then a key is read and dispatched.
//   - lowercase hjkl/diagonals move the cursor one step (MV_WALK);
//   - capital HJKL.. / a 'G'/'g' prefix / a Ctrl-<dir> key fast-move (×8);
//   - '.'/','/';'/':' pick the spot and return it;
//   - '@' (NHKF_GETPOS_SELF) snaps the cursor back to the hero;
//   - ESC cancels (returns null);
//   - a key that matches a never-present cmap feature symbol => "Can't find
//     dungeon feature '%c'."; any other key => "Unknown direction: ..." (when
//     `force`) or "Done." + return null (when !force).
// `validfn(x,y)` flags invalid targets with a "(invalid target)" suffix.
// `force` selects the wizard-teleport / #jump behavior (unknown keys keep the
// loop alive) vs the ';' farlook behavior (unknown keys finish).
// Already exported below (getpos_tip, getpos, ...) — js/teleport.js's
// control_mon_tele() (the wizard-mode 'montelecontrol' monster-teleport
// targeting prompt) reuses this same cursor loop via a dynamic import rather
// than forking a second copy.
async function getpos(goalText, startx, starty, validfn, force = false, verbose = false, detectMode = false, terrainMode = false, hilitefn = null) {
    // C ref: callers run getpos_sethilite(hilitef, validf) before getpos() and
    // getpos() ends with getpos_sethilite(NULL, NULL).  The single injection
    // point is this wrapper: `validfn` doubles as the validity callback and
    // `hilitefn(on_off)` is the painter the '$' key drives.
    if (!detectMode && (validfn || hilitefn))
        getpos_sethilite(hilitefn, validfn);
    // C ref: getpos.c:809/1165 -- `schar udx = u.dx, udy = u.dy, udz = u.dz;`
    // restored at exitgetpos.  The travel-target validity check run for the
    // autodescribe text (findtravelpath(TRAVP_VALID)) and the movecmd() cursor
    // keys scribble on u.dx/u.dy; without the restore the next travel's failed
    // BFS takes its first step in that leaked direction instead of the stale
    // direction from before the prompt.
    const u0 = game.u;
    const udx = u0?.dx, udy = u0?.dy, udz = u0?.dz;
    try {
        return await getpos_inner(goalText, startx, starty, validfn, force, verbose, detectMode, terrainMode, hilitefn);
    } finally {
        getpos_sethilite(null, null);
        if (u0) { u0.dx = udx; u0.dy = udy; u0.dz = udz; }
    }
}
// A #terrain browse cell that shows a monster or a remembered object the
// subset strips (only a docrt() during the browse puts them back on screen).
function terrain_browse_redrawn(x, y, tm) {
    const loc = game.level?.at(x, y);
    if (!loc) return false;
    if (loc.disp_monster && !(tm & 0x08 /* TER_MON */)) return true;
    const rg = loc.remembered_glyph;
    return !(tm & 0x04 /* TER_OBJ */) && !!rg && (rg.objotyp != null || rg.hallucotyp != null)
        && loc.disp_ch === rg.ch && loc.disp_ch !== terrain_background_glyph(loc, x, y).ch;
}
// C ref: getpos.c auto_describe() text builder: message for one cell (self or terrain),
// with the optional "(invalid target)" suffix from getpos_getvalid.
function getpos_describe(x, y, menuForm, validfn, detectMode, terrainMode) {
    const u = game.u;
    let desc;
    // C ref: pager.c:668 lookat() gates the self case on
    // `!iflags.terrainmode || (iflags.terrainmode & TER_MON) != 0`. The
    // #terrain command's four subsets (cmd.c doterrain()) never include
    // TER_MON, so browsing terrain with the cursor on the hero's own
    // square must fall through to the terrain description below instead
    // of reporting the hero's identity (stale "dwarven valkyrie called
    // wizard" instead of "floor of a room").
    // C ref: pager.c lookat():666 — `u_at(x, y) && canspotself() && (!iflags.terrainmode
    // || (iflags.terrainmode & TER_MON))`: an object/gold detection browse
    // (TER_DETECT|TER_OBJ) describes what is DRAWN on the hero's square, not the hero.
    const tm0 = gp_iflags().terrainmode | 0;
    // C ref: pager.c lookat():665-667 — `&& !(iflags.save_uswallow && glyph ==
    // mon_to_glyph(u.ustuck, ...))`: a monster-detection browse of an engulfed
    // hero shows the engulfer's glyph on the hero's square and describes THAT.
    const engulferShown = !!(gp_iflags().save_uswallow && u?.ustuck
                             && game.level?.at(x, y)?.disp_monster
                             && m_at(x, y) === u.ustuck);
    if (u && x === u.ux && y === u.uy && !engulferShown
        && (!tm0 || (tm0 & 0x08 /* TER_MON */)) && canspotself()) {
        desc = self_lookat() + self_seen_suffix();
    } else if (u && x === u.ux && y === u.uy && tm0 && canspotself()
               && game.level?.at(x, y)?.disp_ch === hero_drawn_char()) {
        // C ref: pager.c do_screen_description(): with a terrainmode that lacks
        // TER_MON the displayed hero glyph ('@') matches no monster class, and no
        // object/cmap symbol either, so found == 0 and getpos.c auto_describe()
        // prints nothing (the previous topline stays up).
        // The disp_ch test (not terrainMode) tells this from the #terrain view,
        // where the hero square is drawn as terrain; after a getpos_menu()
        // docrt() the live '@' is back while terrainmode is still set.
        return null;
    } else if (game.level?.at(x, y)?.disp_reflection != null || (terrainMode && tm0 && terrain_browse_redrawn(x, y, tm0))) {
        // C ref: pager.c do_screen_description() reads glyph_at(), the DISPLAYED
        // glyph.  A docrt() during the browse (dismissing a first-use tip with
        // menu_overlay off) puts the remembered map, objects and monsters back
        // while terrainmode still lacks TER_MON/TER_OBJ.  Their symbols then
        // match no monster or object entry, only a cmap one with the same
        // character ('$' is also S_goodpos), else auto_describe() is silent.
        const fm = { s: '' };
        if (!do_screen_description({ x, y }, true, '', { s: '' }, fm, {}) || !fm.s) return null;
        desc = fm.s;
    } else if ((u?.uswallow || (u?.uinwater && !Is_waterlevel(u.uz))) && !terrainMode && !detectMode) {
        // C ref: pager.c do_screen_description() -- while engulfed every
        // non-adjacent spot reads "unreconnoitered" and the adjacent ones
        // are the swallow-boundary glyphs ("the interior of a monster").
        const fm = { s: '' };
        do_screen_description({ x, y }, true, '', { s: '' }, fm, {});
        desc = fm.s || 'unreconnoitered';
    } else if (detectMode && !(u && x === u.ux && y === u.uy)) {
        // C ref: detect.c object_detect() newsym(u.ux,u.uy) repaints the hero's
        // own square (floor when the hero cannot be seen), so it is described
        // like ordinary terrain below.
        // C ref: pager.c do_screen_description() via 'need_to_look' once a
        // monster's class symbol matches: falls through to look_at_monster()
        // for the full tame/peaceful-prefixed identity (a named/peaceful
        // shopkeeper reads "peaceful Adjama", not a generic class string).
        // A non-monster cell reads as the freshly-cls()'d blank glyph —
        // monster_detect's repaint touches only the live display buffer,
        // not remembered terrain — i.e. always "unexplored area".
        const dl = game.level?.at(x, y);
        /* do_screen_description() reads the DISPLAYED glyph: a monster that
           was not drawn (gold/object detection, hallucination) is not there */
        const mtmp = dl?.disp_monster ? m_at(x, y) : null;
        const drg = dl?.remembered_glyph;
        const objShown = !!((drg?.objotyp || drg?.hallucotyp) && drg.ch === dl.disp_ch);
        desc = mtmp ? look_at_monster(mtmp, x, y, false).buf
             : (objShown && look_at_object_here(x, y, true)) || 'unexplored area';
    } else {
        // C ref: pager.c lookat() dispatch, walked in DISPLAYED-glyph order
        // (display.c newsym): a spotted monster, then a warning glyph
        // (do_screen_description's def_warnsyms loop, levels 1..5), then
        // the remembered-unseen-creature 'I', then a floor object (e.g. a
        // STATUE drawn as the petrified monster's class letter), then the
        // terrain underneath.
        // C ref: detect.c reveal_terrain_getglyph() -- a terrain browse
        // displays monsters/objects only for the TER_MON/TER_OBJ subsets.
        const tmode = terrainMode ? gp_iflags().terrainmode : 0x08 | 0x04;
        const mtmp = (tmode & 0x08) ? m_at(x, y) : null;
        const shown = game.level?.at(x, y);
        const warnlev = ((tmode & 0x08) && shown?.disp_warning) ? Number(shown.disp_ch) : 0;
        const fm = { s: '' };
        if (shows_mimic_object(mtmp, x, y) || shows_mimic_furniture(mtmp, x, y))
            do_screen_description({ x, y }, true, '', { s: '' }, fm, {});
        /* C: the cell shows the S_goodpos glyph that '$' tmp_at()ed over it
           (defsyms[S_goodpos].explanation) whatever lies underneath */
        desc = goodpos_shown(x, y) ? 'valid position'
             : fm.s ? fm.s
             : (shown?.disp_hstatue && !mtmp)
             ? rndmonnam_dn().name   /* lookat(): "'monster' must actually be a statue" */
             : (mtmp && shown?.disp_monster)   /* lookat(): glyph_is_monster -> look_at_monster ("it" if unspotted) */
             ? look_at_monster(mtmp, x, y, false).buf
             : (warnlev >= 1 && def_warnsyms[warnlev]) ? def_warnsyms[warnlev].desc
             : (unseen_creature_desc(x, y, terrainMode)
                || ((tmode & 0x04) && look_at_object_here(x, y, true))
                || terrain_description(x, y, terrainMode && !!(gp_iflags().terrainmode & TER_FULL)));
        // C ref: detect.c reveal_terrain_getglyph() — while browsing a
        // revealed map, S_darkroom is rewritten to S_room and S_litcorr to
        // S_corr, and do_screen_description() dispatches on that DISPLAYED
        // glyph.  So an unlit room square reads "floor of a room" here, not
        // "dark part of a room".
        if (terrainMode) {
            if (desc === 'dark part of a room') desc = 'floor of a room';
            else if (desc === 'lit corridor') desc = 'corridor';
        }
    }
    // C ref: getpos.c auto_describe():650 -- "<description> <coords>" for the
    // whatis_coord option (nothing, and no space, under GPCOORDS_NONE).
    const coords = coord_desc(x, y, '', gp_iflags().getpos_coords);
    if (coords) desc += ` ${coords}`;
    if (menuForm) return desc;
    if (validfn && !validfn(x, y)) desc += ' (invalid target)';
    // C ref: getpos.c auto_describe():657 — gated on the GLOBAL
    // iflags.getloc_travelmode, not on which command opened getpos().
    // dotravel() sets it and only dotravel_target()'s non-early-out path
    // clears it, so a travel answered with the hero's own square ("You are
    // already here.") leaves it set and every LATER getpos — farlook,
    // #glance, #terrain — keeps appending the suffix.
    if (game.iflags?.getloc_travelmode && !is_valid_travelpt(x, y))
        desc += ' (no travel path)';
    return desc;
}

// C ref: getpos.c:664 getpos_menu(ccp, gloc) — the menu form of the
// 'm'/'o'/'d'/'x'/'a'/'z' keys (iflags.getloc_usemenu) and of dotravel()'s `m_`.
// gcount always includes the hero, hence the `< 2` test and the loop from 1.
// You("cannot ...") does NOT set msg_given, so autodescribe re-describes the
// spot on the next getpos pass.  Returns true with *ccp set on a pick.
export async function getpos_menu(ccp, gloc, validfn = null, detectMode = false, terrainMode = false) {
    const gdescr = [['any monsters', 'monster'], ['any items', 'item'],
                    ['any doors', 'door'], ['any unexplored areas', 'unexplored area'],
                    ['anything interesting', 'interesting thing'],
                    ['any valid locations', 'valid location']][gloc];
    const arr = gather_locs(gloc, validfn, detectMode);
    const filt = ['', ' in view', ' in this area'][gp_iflags().getloc_filter | 0];
    if (arr.length < 2) {
        await update_topl(`You cannot ${gp_iflags().getloc_filter === GFILTER_VIEW ? 'see' : 'detect'} ${gdescr[0]}.`);
        return false;
    }
    const { extcmd_end_menu, extcmd_select_menu } = await import('./extcmd-handlers.js');
    const items = [];
    for (let i = 1; i < arr.length; i++)
        items.push({ text: getpos_describe(arr[i].x, arr[i].y, true, validfn, detectMode, terrainMode), idx: i });
    const lmax = Math.min(52, (game.nhDisplay?.rows ?? 24) - 1);
    const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    // tty_end_menu() prepends a prompt + blank entry to page 0.
    const pageOf = (n) => (n < lmax - 2) ? 0 : 1 + Math.floor((n - (lmax - 2)) / lmax);
    const firstOf = (pg) => pg === 0 ? 0 : (lmax - 2) + (pg - 1) * lmax;
    items.forEach((it, n) => { it.sel = letters[n - firstOf(pageOf(n))]; it.pg = pageOf(n); });
    const m = extcmd_end_menu(items,
        `Pick ${an(gdescr[1])}${filt}${game.iflags?.getloc_travelmode ? ' for travel destination' : ''}`);
    // C ref: windows.c select_menu() holds gb.bot_disabled across the whole
    // blocking menu, including tty_dismiss_nhwindow()'s erase_menu_or_text():
    // docrt()'s disp.botlx / docorner()'s `disp.botlx = TRUE; bot();` stay
    // pending for the next flush_screen().
    const old_bot_disabled = game.bot_disabled;
    game.bot_disabled = true;
    let sel;
    try {
        sel = await extcmd_select_menu(m);
        await (await import('./invent.js')).dismiss_invent_screen();
    } finally { game.bot_disabled = old_bot_disabled; }
    const hit = sel && items.find((it) => it.sel === sel && it.pg === m.lastPage);
    if (!hit) return false;
    ccp.x = arr[hit.idx].x;
    ccp.y = arr[hit.idx].y;
    return true;
}

async function getpos_inner(goalText, startx, starty, validfn, force = false, verbose = false, detectMode = false, terrainMode = false, hilitefn = null) {
    const u = game.u;
    const pickChars = [NHKF.GETPOS_PICK, NHKF.GETPOS_PICK_Q,
                       NHKF.GETPOS_PICK_O, NHKF.GETPOS_PICK_V].map(Cmd_spkey);
    const glocKeys = [NHKF.GETPOS_MON_NEXT, NHKF.GETPOS_MON_PREV,
                      NHKF.GETPOS_OBJ_NEXT, NHKF.GETPOS_OBJ_PREV,
                      NHKF.GETPOS_DOOR_NEXT, NHKF.GETPOS_DOOR_PREV,
                      NHKF.GETPOS_UNEX_NEXT, NHKF.GETPOS_UNEX_PREV,
                      NHKF.GETPOS_INTERESTING_NEXT, NHKF.GETPOS_INTERESTING_PREV,
                      NHKF.GETPOS_VALID_NEXT, NHKF.GETPOS_VALID_PREV].map(Cmd_spkey);
    let cx = startx, cy = starty;
    // C ref: getpos.c:815 -- "temporary? if we have a queued direction, return the
    // adjacent spot in that direction": a CMDQ_DIR entry (herecmdmenu's name-a-monster)
    // answers the whole getpos; any other entry clears CQ_CANNED and cancels.
    if (!game.in_doagain) {
        const { cmdq_pop, cmdq_clear } = await import('./invent.js');
        const cq = cmdq_pop(CQ_CANNED);
        if (cq) {
            if (cq.typ === CMDQ_DIR && !cq.dirz) return { x: u.ux + cq.dirx, y: u.uy + cq.diry };
            cmdq_clear(CQ_CANNED);
            return null;
        }
    }

    // C getpos.c:838 handle_tip(TIP_GETPOS): in verbose mode a "Please move the
    // cursor to ..." topline is still pending (NEED_MORE) when getpos starts.
    // Raising the first-use tip text window forces that line to be acknowledged
    // with --More-- before the tip is drawn; fire it here so the order is
    // "Please move...--More--" (step) then the tip (step).  When the tip was
    // already shown, the pending line is instead flushed by the following
    // update_topl("(For instructions...)") call.
    const TIP_GETPOS_BIT = 1 << TIP_GETPOS;
    const willShowTip = !!game.flags?.tips && !((game.context.tips || 0) & TIP_GETPOS_BIT);
    // The pending line is paged whether it came from the verbose "Please move
    // the cursor to ..." or the quick "Pick a monster, object or location."
    // (pager.c:1908): what forces the --More-- is the tip WINDOW going up over
    // an unacknowledged message window, not flags.verbose.
    const softPending = !!game._pending_message
        && game._toplinSoft === game._pending_message;
    if (willShowTip) {
        // C ref: wintty.c tty_display_nhwindow() NHW_MENU — `if (toplin ==
        // TOPLINE_NEED_MORE) tty_display_nhwindow(WIN_MESSAGE, TRUE)`, and that
        // nested call opens with `if (cw->flags & WIN_CANCELLED) return;`.
        // WIN_CANCELLED and WIN_STOP are THE SAME BIT (wintty.h:99-100), so a
        // --More-- dismissed with ESC suppresses this page too, not just the
        // messages update_topl() skips.
        if (!game._winStop && (game._toplin === 1 || softPending))
            await topl_more();
        // Both overlay branches end with the message window empty
        // (tty_clear_nhwindow(WIN_MESSAGE) / toplin = TOPLINE_EMPTY), so the
        // pending line is dropped whether or not it got paged.
        game._toplin = 0;
        game._toplinSoft = null;
        game._pending_message = '';
    }

    const tipShown = await getpos_tip();
    let showGoal = tipShown;
    // C ref: getpos.c garr[NUM_GLOCS]/gidx[NUM_GLOCS] — each jump class's spot
    // list is gathered lazily on first use and its cursor index persists for
    // the rest of this getpos() call.
    const garr = {};
    const gidx = {};
    let msgGiven = true; // C: msg_given defaults TRUE (clear message window)

    // C getpos.c:840 — flags.verbose => pline("(For instructions type a '?')").
    // This message overwrites whatever is on the top line; if the tip was NOT
    // shown (so a verbose "Please move..." is still pending) it fires that
    // line's --More-- first.  When the tip WAS shown, show_goal_msg is set and
    // the loop's "Move cursor to ...:" pline (also routed through update_topl)
    // is what acknowledges this "(For instructions...)" line.
    getpos_cliparound(cx, cy);    // C getpos.c:851
    if (verbose && game.flags?.verbose !== false) {
        await update_topl(`(For instructions type a '${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_HELP))}')`);
        msgGiven = true;
        if (!showGoal) {
            // No goal message will be drawn; render the verbose line now so the
            // first readchar's capture shows it (cursor parked on the hero, or one
            // past the last glyph the opening flush_screen(0) had to redraw).
            const pend = pending_glyph_cursor();
            await flush_screen(1);
            if (pend) game.nhDisplay?.setCursor?.(pend[0], pend[1]);
            else curs_map(cx, cy);
        }
    } else if (!showGoal && !hilitefn) {
        // C ref: getpos.c:853-854 always positions and flushes the map before
        // the first readchar, including nonverbose naming after a corner menu.
        // Hilite callers already publish their forced glyph redraw and cursor.
        const pend = pending_glyph_cursor();
        await flush_screen(0);
        if (pend) game.nhDisplay?.setCursor?.(pend[0], pend[1]);
        else curs_map(cx, cy);
    }

    // C: auto_describe(cx,cy) — see getpos_describe().
    const describe = (x, y, menuForm = false) =>
        getpos_describe(x, y, menuForm, validfn, detectMode, terrainMode);

    let firstPass = true;
    let unknownMsg = null;
    for (;;) {
        if (!firstPass) getpos_cliparound(cx, cy);    // C getpos.c:1146 nxtc:
        if (showGoal) {
            // C getpos.c:863 pline("Move cursor to %s:", goal) — a plain
            // pline(), so it concatenates onto any still-unacknowledged
            // topline (the "(For instructions...)" hint in verbose mode, but
            // just as easily a getpos toggle's gp_pline(), e.g. '#'/'"'/'!'/
            // '*') regardless of the verbose setting; only the hint itself is
            // gated on verbose, not this line's routing.  getpos_render's
            // blind replace is only safe for a fresh, non-pending topline.
            await update_topl(`Move cursor to ${goalText}:`);
            await flush_screen(1);
            curs_map(cx, cy);
            showGoal = false;
        } else if (gp_iflags().autodescribe && !msgGiven) {
            // C getpos.c:865 auto_describe(cx, cy) at top of loop.
            const msg = describe(cx, cy);
            // getpos.c:657 is_valid_travelpt()'s block_door() lines are plined first
            if (msg != null) { await flush_notice_queue(); await getpos_render(msg, cx, cy, 'suppress'); }
            else {
                // auto_describe() printed nothing, so the tty cursor stays where
                // nxtc's flush_screen(0) left it: at the end of the last status
                // row when bot() redrew pending fields (a getpos_menu() whose
                // dismissal ran under bot_disabled), else on (cx,cy).
                const botPending = !firstPass && !!(game.botl || game.botlx);
                await flush_screen(1);
                const disp = game.nhDisplay;
                if (botPending && disp?.setCursor) {
                    const lastRow = (disp.rows ?? 24) - 1;
                    disp.setCursor(game._statusFinalx?.[lastRow] | 0, lastRow);
                } else curs_map(cx, cy);
            }
        } else if (!firstPass) {
            // C getpos.c `nxtc:` — curs(WIN_MAP, cx, cy) + flush_screen(0) after
            // EVERY key, so the cursor tracks the cell even with no message
            // drawn (autodescribe off via '#').
            // flush_screen(0)'s bot() runs AFTER curs(): with disp.botl/botlx
            // pending (a getpos_menu() whose dismissal ran under bot_disabled)
            // it redraws the status fields and the tty cursor stays at the end
            // of the last status row.
            const botPending = !!(game.botl || game.botlx);
            await flush_screen(1);
            const disp = game.nhDisplay;
            if (botPending && disp?.setCursor) {
                const lastRow = (disp.rows ?? 24) - 1;
                disp.setCursor(game._statusFinalx?.[lastRow] | 0, lastRow);
            } else curs_map(cx, cy);
        }
        firstPass = false;
        // C getpos.c:882 readchar_poskey() -- sets input_state=getposInp
        // before the read so readchar_core()'s ALTMETA arm treats a bare
        // ESC as the start of an "ESC c" -> M-c sequence here too, not just
        // at the top-level command read (parse() already routes through
        // this same input_state/readchar_core pairing).
        game.input_state = 'getposInp';
        // C ref: getpos.c:871 `if ((cmdq = cmdq_pop()) != 0)` -- a queued KEY stands in
        // for the keystroke; any other entry clears CQ_CANNED and cancels (result -1).
        // The key is saved on CQ_REPEAT only when iflags.remember_getpos (and not ^A).
        let k;
        {
            const { cmdq_pop, cmdq_clear, cmdq_add_key } = await import('./invent.js');
            const cq = cmdq_pop(game.in_doagain ? CQ_REPEAT : CQ_CANNED);
            if (cq) {
                if (cq.typ !== CMDQ_KEY) { cmdq_clear(CQ_CANNED); return null; }
                k = typeof cq.key === 'number' ? cq.key : String(cq.key).charCodeAt(0);
            } else {
                k = await readchar_core({});
                if (gp_iflags().remember_getpos && !game.in_doagain) cmdq_add_key(CQ_REPEAT, k, true);
            }
        }
        let ch = String.fromCharCode(k);
        // C topl.c — reading a key acknowledges any pending NEED_MORE topline,
        // so subsequent autodescribe plines overwrite without a new --More--.
        game._toplin = 0;
        // The soft marker carries the same acknowledgement state for pline()
        // messages.  It must die with NEED_MORE here: leaving it behind made a
        // later getpos '$' re-page an already acknowledged travel prompt.
        game._toplinSoft = null;
        // tty_nhgetch(): toplin NEED_MORE -> NON_EMPTY once a key is read, so a
        // later getlin() (hooked_tty_getlin) does not page this text with --More--.
        game._toplAcked = game._pending_message;
        // C getpos.c:888 — only autodescribe mode clears msg_given, so with
        // '#' turned off the last message stays up across keystrokes.
        if (gp_iflags().autodescribe) msgGiven = false;

        if (k === Cmd_spkey(NHKF.ESC)) { // ESC: cancel
            // C getpos.c:894 sets msg_given=TRUE on ESC, so exitgetpos clears
            // WIN_MESSAGE (clear_nhwindow).  Blank the top line accordingly.
            game._pending_message = '';
            return null;
        }
        // C getpos.c:897 — the 'G'/'g' fast-move prefix reads its second key
        // INSIDE the same loop pass (no nxtc/auto_describe between them), and
        // `rushrun` is a per-pass local: a prefix followed by a non-direction
        // key is simply forgotten.  The old `mult` carried the prefix across
        // iterations, so 'G' then '#' then 'h' fast-moved where C steps one cell.
        let rushrun = false;
        // C ref: getpos.c:897 `c == cmd_from_func(do_run) || c == cmd_from_func(do_rush)`
        // -- the keys bound NOW ('G'/'g', or '5'/M-5 under number_pad), not fixed letters.
        if (ch === cmd_from_func('do_run') || ch === cmd_from_func('do_rush')) {
            // C getpos.c:898 — this second read is ALSO readchar_poskey(),
            // so it gets the same ALTMETA ESC-combining as the first.
            game.input_state = 'getposInp';
            k = await readchar_core({});
            ch = String.fromCharCode(k);
            game._toplin = 0;
            rushrun = true;
        }
        // C ref: getpos.c `movecmd(c, MV_WALK)` / `movecmd(c, MV_RUSH) ||
        // movecmd(c, MV_RUN)`, resolved through the live command table so a
        // number_pad (or swap_yz, etc.) rc is honored instead of always
        // accepting the default hjklyubn keymap.
        const kk = getpos_key(k);
        // C getpos.c: pick_chars are tested before movecmd() ever runs.
        const pick = pickChars.indexOf(k);
        if (pick < 0) getpos_movecmd_effects(kk);
        const walkDir = pick < 0 ? getpos_walkdir(kk) : null;
        const dir = pick < 0 && ((walkDir && !rushrun) ? null : (walkDir || getpos_rushdir(kk)));
        if (walkDir && !rushrun) {
            [cx, cy] = truncate_to_map(cx, cy, walkDir.dx, walkDir.dy);
            continue; // C: goto nxtc; auto_describe runs at top of next loop
        } else if (dir) {
            let dx = dir.dx, dy = dir.dy;
            if (gp_iflags().getloc_moveskip) {
                // C getpos.c:922 — "skip same glyphs": walk while the NEXT
                // TWO cells both show the cursor cell's glyph.
                const g0 = gp_glyph_at(cx, cy, detectMode);
                while (isok(cx + dx, cy + dy)
                       && g0 === gp_glyph_at(cx + dx, cy + dy, detectMode)
                       && isok(cx + dx + dir.dx, cy + dy + dir.dy)
                       && g0 === gp_glyph_at(cx + dx + dir.dx,
                                             cy + dy + dir.dy, detectMode)) {
                    dx += dir.dx;
                    dy += dir.dy;
                }
            } else {
                dx *= 8; dy *= 8;
            }
            [cx, cy] = truncate_to_map(cx, cy, dx, dy);
            continue; // C: goto nxtc; auto_describe runs at top of next loop
        }
        if (pick >= 0) {
            // C getpos.c:1155 exitgetpos — a pending message is wiped
            // (clear_nhwindow(WIN_MESSAGE)) on the way out.
            if (msgGiven) game._pending_message = '';
            return { x: cx, y: cy, pick }; // pick_chars index == LOOK_* ans
        }
        if (k === Cmd_spkey(NHKF.GETPOS_SELF)) {
            // C getpos.c:999 resets every gidx[] so 'm'/'o'/'d'/'x' restart
            // their cycle; the gathered garr[] arrays are deliberately kept.
            for (const key of Object.keys(gidx)) gidx[key] = 0;
            if (u) { cx = u.ux; cy = u.uy; }
            continue; // auto_describe self at top of next loop
        }
        // C getpos.c:944 — NHKF_GETPOS_HELP ('?') or redraw_cmd (^R): show the
        // help window (a blocking --More--), refresh, then re-show the goal
        // message.  redraw_cmd(c) is (c == C('r') || c == C('l')), but ^L is
        // claimed by the rush binding above, as in C.  getpos_refresh() ==
        // docrt_flags(docrtRefresh) == redraw_map(FALSE), a RE-SEND of the
        // existing glyph buffer that flush_screen already does, so the only
        // observable half is the goal message it re-shows.
        if (redraw_cmd(k)) { /* ^R, or ^L under number_pad */
            await getpos_refresh();
            showGoal = true;
            continue;
        }
        if (k === Cmd_spkey(NHKF.GETPOS_HELP)) {
            // C's two help-line gates: getpos_getvalid -> "Use 'z' or 'Z'...",
            // getpos_hilitefunc -> "Use '$' to toggle marking...".  The
            // second is true only when the caller registered a painter.
            await getpos_help(force, goalText, goalText === WHAT_IS_A_LOCATION,
                              !!validfn, getpos_has_hilitefunc());
            /* C ref: getpos.c:949 `if (c == NHKF_GETPOS_HELP) getpos_help();
               getpos_refresh();` -- docrt_flags(docrtRefresh) re-sends the map
               and sets disp.botlx, so the status lines the help window's
               dismissal left stale are rewritten by the next bot(). */
            await getpos_refresh();
            showGoal = true;
            continue;
        }
        // C getpos.c:955 NHKF_GETPOS_SHOWVALID ('$') — toggles the marking of
        // valid target spots, only when the caller registered a painter
        // (getpos_hilitefunc); otherwise the key is swallowed and the goal
        // message re-shown instead of reaching the terrain-symbol fallback.
        if (k === Cmd_spkey(NHKF.GETPOS_SHOWVALID)) {
            if (getpos_has_hilitefunc()) await getpos_toggle_hilite_state();
            showGoal = true;
            continue;
        }
        // C getpos.c:954-1006 — the getpos option toggles.  Each one plines
        // (leaving a NEED_MORE topline that the *next* pline has to --More--
        // past) and sets msg_given, which with autodescribe off is what keeps
        // the message on screen while later keys are swallowed by that --More--.
        if (k === Cmd_spkey(NHKF.GETPOS_AUTODESC)) {
            const ifl = gp_iflags();
            ifl.autodescribe = !ifl.autodescribe;
            // C ref: getpos.c:964 `pline("Automatic description %sis %s.",
            // flags.verbose ? "of features under cursor " : "", ...)` — the
            // longer wording only appears in verbose mode.
            await gp_pline(`Automatic description ${verbose ? 'of features under cursor ' : ''}`
                           + `is ${ifl.autodescribe ? 'on' : 'off'}.`, cx, cy);
            if (!ifl.autodescribe) showGoal = true;
            msgGiven = true;
            continue;
        }
        if (k === Cmd_spkey(NHKF.GETPOS_LIMITVIEW)) {
            const ifl = gp_iflags();
            ifl.getloc_filter = ((ifl.getloc_filter || 0) + 1) % 3;
            // C getpos.c:977 frees every gathered garr[] and zeroes gidx[]
            // so the next 'm'/'o'/'d'/'x' re-gathers under the new filter.
            for (const key of Object.keys(garr)) delete garr[key];
            for (const key of Object.keys(gidx)) gidx[key] = 0;
            await gp_pline(`${GP_VIEW_FILTERS[ifl.getloc_filter]}.`, cx, cy);
            msgGiven = true;
            continue;
        }
        if (k === Cmd_spkey(NHKF.GETPOS_MENU)) {
            const ifl = gp_iflags();
            ifl.getloc_usemenu = !ifl.getloc_usemenu;
            await gp_pline(`${ifl.getloc_usemenu ? 'Using' : 'Not using'} a menu `
                           + `to show possible targets`
                           + `${ifl.getloc_usemenu ? ` for '${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_MON_NEXT))}|${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_MON_PREV))}', '${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_OBJ_NEXT))}|${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_OBJ_PREV))}', '${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_DOOR_NEXT))}|${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_DOOR_PREV))}', and '${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_UNEX_NEXT))}|${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_UNEX_PREV))}'` : ''}.`,
                           cx, cy);
            msgGiven = true;
            continue;
        }
        if (k === Cmd_spkey(NHKF.GETPOS_MOVESKIP)) {
            const ifl = gp_iflags();
            ifl.getloc_moveskip = !ifl.getloc_moveskip;
            await gp_pline(`${ifl.getloc_moveskip ? 'S' : 'Not s'}kipping over `
                           + `similar terrain when fastmoving the cursor.`, cx, cy);
            msgGiven = true;
            continue;
        }
        // C ref: getpos.c mMoOdDxX[] — jump the cursor to the next/previous
        // nearest monster / object / door / unexplored-frontier / interesting /
        // valid spot.  These are checked BEFORE the terrain-symbol fallback, so
        // without them 'd' (a door jump) fell through to "Unknown direction".
        {
            const gtmp = glocKeys.indexOf(k);
            if (gtmp >= 0 && gp_iflags().getloc_usemenu) {
                // C getpos.c:1016 `if (iflags.getloc_usemenu)` -> getpos_menu()
                const mc = { x: cx, y: cy };
                if (await getpos_menu(mc, gtmp >> 1, validfn, detectMode, terrainMode)) { cx = mc.x; cy = mc.y; }
                continue;
            }
            if (gtmp >= 0) {
                const gloc = gtmp >> 1;
                if (!garr[gloc]) { garr[gloc] = gather_locs(gloc, validfn, detectMode); gidx[gloc] = 0; }
                const n = garr[gloc].length;
                if (n > 0) {
                    if (!(gtmp & 1)) gidx[gloc] = ((gidx[gloc] || 0) + 1) % n;
                    else if (--gidx[gloc] < 0) gidx[gloc] = n - 1;
                    cx = garr[gloc][gidx[gloc]].x;
                    cy = garr[gloc][gidx[gloc]].y;
                }
                continue;
            }
        }
        // C getpos.c:1039 else-branch: not move/pick/special.
        const isQuit = (ch === ' ' || ch === '\r' || ch === '\n' || k === 27);
        if (!isQuit) {
            if (getpos_is_feature_sym(ch)) {
                // matched a cmap feature symbol: scan the map for it first.
                const found = getpos_find_feature(ch, cx, cy);
                if (found) {
                    cx = found.x; cy = found.y;
                    // C getpos.c foundc: `if (msg_given) { clear_nhwindow(
                    // WIN_MESSAGE); msg_given = FALSE; }` -- an immediate match
                    // wipes a still-pending prompt (e.g. "Where do you want to
                    // travel to?") instead of leaving it on screen.
                    if (msgGiven) { game._pending_message = ''; msgGiven = false; }
                    continue; // silent jump; auto_describe fires next loop
                }
                await getpos_render(`Can't find dungeon feature '${ch}'.`, cx, cy, 'pline');
                msgGiven = true;
                continue;
            }
            // k == 0 (no symbol match): "Unknown direction".
            const note = force ? getpos_direction_hint() : 'aborted';
            unknownMsg = `Unknown direction: '${visctrl_key(k)}' (${note}).`;
            await getpos_render(unknownMsg, cx, cy, 'pline');
            msgGiven = true;
        }
        if (force) { unknownMsg = null; continue; } // C: stay in the loop
        if (isQuit) {
            // space / return at top level in !force getpos => "Done.", finish.
            await getpos_render('Done.', cx, cy, 'pline');
            return null;
        }
        // !force after "Unknown direction": C's pline("Done.") APPENDS to the
        // still-unflushed topline after two spaces rather than replacing it.
        await getpos_render(unknownMsg ? `${unknownMsg}  Done.` : 'Done.', cx, cy,
                            unknownMsg ? 'append' : 'pline', 'Done.');
        return null;
    }
}

// C ref: hacklib.c visctrl() — printable rendering of a control character for
// the "Unknown direction: '%s'" message (^X form).  Plain printables pass
// through.  The 8th bit (a getpos() ALTMETA-merged key) prints as an "M-"
// prefix ahead of the unset-high-bit rendering, not the raw high-bit glyph.
function visctrl_key(k) {
    const meta = (k & 0x80) ? 'M-' : '';
    k &= 0x7f;
    if (k < 32) return meta + '^' + String.fromCharCode(k + 64);
    if (k === 127) return meta + '^?';
    return meta + String.fromCharCode(k);
}

// C ref: getpos.c:1120-1128 — "use '%s', '%s', '%s', '%s' or '%s'" built from
// the LIVE bound do_move_west/south/north/east keys (Cmd.dirchars), not a
// hardcoded default hjklyubn keymap.
function getpos_direction_hint() {
    const [w, s, n, e] = getpos_hint_chars();
    return `use '${visctrl_key(w.charCodeAt(0))}', '${visctrl_key(s.charCodeAt(0))}', `
         + `'${visctrl_key(n.charCodeAt(0))}', '${visctrl_key(e.charCodeAt(0))}' or '${cmd_visctrl(Cmd_spkey(NHKF.GETPOS_PICK))}'`;
}

// C ref: pager.c do_look(mode=1) reached by the ';' "glance" command.  A quick
// farlook: prompt, getpos() to choose a cell, then describe what is there on
// the top line.  Read-only — no game time passes (context.move stays 0).
export async function do_farlook() {
    const u = game.u;
    // C: flags.verbose is off in our rc-less default, and quick suppresses the
    // verbose form, so the prompt is "Pick <what>." (custompline NHKF path).
    const WHAT = 'a monster, object or location';
    // C ref: pager.c:1908 `pline("Pick %s.", what_is_a_location)` — a real
    // pline, so the line is left unacknowledged; the tip window getpos() raises
    // next has to page it with --More-- before it can draw.
    await pline(`Pick ${WHAT}.`);
    await flush_screen(1);

    // C ref: pager.c do_look() `ans = getpos(&cc, quick, what_is_a_location)`
    // — the force argument IS `quick`, so the ';' glance runs getpos in FORCED
    // mode: a quit char (space/return) is swallowed and the loop keeps going,
    // where the unforced '/' whatis getpos prints "Done." and gives up.
    const cc = await getpos(WHAT, u.ux, u.uy, null, /*force=*/true);
    if (!cc) { game.context.move = 0; return; }

    // do_screen_description: describe the chosen cell.  Monster/object naming
    // is not modelled here; the terrain description covers the recorded cases.
    // C ref: pager.c do_look(quick) — the same do_screen_description() out_str
    // as '/' ("<sym>        <class> (<lookat>)"), monsters included.
    const picked = look_pick_description(cc.x, cc.y);
    const desc = picked.text;
    note_dec_prefix_msg(picked.cell);
    // C ref: pager.c:1919 `putmixed(WIN_MESSAGE, 0, out_str)` — tty routes that
    // through update_topl(), so a description too wide for one row wraps and
    // blocks on --More-- before do_look returns.
    await putstr_message(desc);
    await flush_screen(1);
    // C ref: pager.c:1941 — quick (';') only consults data.base for the ':'
    // pick (LOOK_VERBOSE), and then without asking (chkfilDontAsk).
    if (picked.found === 1 && cc.pick === 3) await checkfile(picked.firstmatch, 2);
    curs_map(cc.x, cc.y);
    game.context.move = 0;
}

// ── #terrain command — cmd.c doterrain() / detect.c reveal_terrain() ───────
//
// The #terrain command (default-bound to <del> / '\177') shows the known map
// with monsters, objects and traps stripped so the underlying terrain is
// visible, then lets the player browse it with getpos()'s autodescribe cursor.
// In normal play (not explore/wizard mode) it first offers a three-entry
// "View which?" PICK_ONE menu whose first item (bare terrain) is preselected.

// TER_* subset bits (include/flag.h:291).
const TER_MAP = 0x01, TER_TRP = 0x02, TER_OBJ = 0x04, TER_FULL = 0x10;

// C ref: cmd.c doterrain() — three entries in normal play, a fourth in explore
// OR wizard mode, and two more (the levl[][].typ dump and its legend) in wizard
// mode only.  'a' is the preselected default (rendered with a '*' marker
// instead of the '-' of the unselected entries).
function terrain_menu_items() {
    const f = game.flags || {};
    const wizard = !!f.debug;
    const discover = !!(f.explore || f.discover || f.playmode === 'explore');
    const items = [
        { sel: true, desc: 'known map without monsters, objects, and traps' },
        { sel: false, desc: 'known map without monsters and objects' },
        { sel: false, desc: 'known map without monsters' },
    ];
    if (discover || wizard) {
        items.push({ sel: false, desc: 'full map without monsters, objects, and traps' });
        if (wizard) {
            items.push({ sel: false, desc: 'internal levl[][].typ codes in base-36' });
            items.push({ sel: false, desc: 'legend of base-36 levl[][].typ codes' });
        }
    }
    return items;
}

// Display the "View which?" PICK_ONE menu through the shared tty menu
// renderer and return doterrain()'s `which`.  C ref: cmd.c doterrain():
//   n <  0: player used ESC to cancel;
//   n == 0: preselected entry was explicitly chosen and got toggled off;
//   n == 1: preselected entry was implicitly chosen via <space>|<enter>;
//   n == 2: another entry was explicitly chosen, so skip preselected one.
// Returns the chosen a_int (1..6), or -1 when cancelled.
async function terrain_menu() {
    const items = terrain_menu_items();
    const entries = [
        { text: 'View which?', ...menuHeadStyle() },
        { text: '' },
        ...items.map((it, i) => ({
            text: it.desc,
            item: { value: i + 1, selected: it.sel, count: -1 },
        })),
    ];
    const { select_command_menu, dismiss_invent_screen } = await import('./invent.js');
    const committed = await select_command_menu(entries, { how: PICK_ONE });
    const sel = committed ? entries.filter((e) => e.item?.selected).map((e) => e.item.value) : [];
    await dismiss_invent_screen();
    if (!committed) return -1;
    const n = sel.length;
    let which = (n === 0) ? 1 : sel[0];
    if (n > 1 && which === 1) which = sel[1];
    return which;
}

// C ref: cmd.c doterrain().  recalc_mapseen() first ("this used to be done each
// time vision was recalculated, so would always be up to date; now we do it on
// demand"), which refreshes the #overview flags (bigroom, features) while the hero
// can still see; the normal-play menu selects a TER_* subset and hands off to
// reveal_terrain().  Returns ECMD_OK (no game time).
export async function doterrain() {
    { const { recalc_mapseen } = await import('./dungeon.js'); await recalc_mapseen(); }
    const which = await terrain_menu();
    if (which < 0) return 0; // ESC-cancelled: no display change
    // C ref: cmd.c doterrain()'s switch — cases 5/6 leave reveal_terrain()
    // entirely for the wizard-mode levl[][].typ dump and its legend.
    if (which === 5 || which === 6) {
        const wz = await import('./wizcmds.js');
        if (which === 5) await wz.wiz_map_levltyp();
        else await wz.wiz_levltyp_legend();
        return 0;
    }
    let subset = TER_MAP;
    if (which === 2) subset = TER_MAP | TER_TRP;
    else if (which === 3) subset = TER_MAP | TER_TRP | TER_OBJ;
    else if (which === 4) subset = TER_MAP | TER_FULL;
    await reveal_terrain(subset);
    return 0;
}

// C ref: detect.c reveal_terrain(which_subset).  Redraw the known map with
// monsters (and, per subset, objects/traps) stripped so the underlying terrain
// shows through, pline the "Showing ... only..." banner, then browse the result
// with getpos()'s autodescribe.  Afterwards map_redisplay() restores the real
// map; docrt()'s internal cls() flushes WIN_MESSAGE (firing --More-- for any
// still-pending topline such as getpos's "Done.").
export async function reveal_terrain(which_subset) {
    const u = game.u;
    const keep_traps = (which_subset & TER_TRP) !== 0;
    const keep_objs = (which_subset & TER_OBJ) !== 0;
    // C ref: detect.c reveal_terrain_getglyph — 'full' (the explore/wizard-mode
    // "full map" entry) forces seenv = SVALL, so the real terrain shows even
    // where the hero has never been; it also overrides the impairment check.
    const full = (which_subset & TER_FULL) !== 0;
    // C ref: detect.c:2362 (Hallucination || Stunned || Confusion) && !full
    const upv = (k) => u?.uprops?.[k] || 0;
    if (!full && (Hallucination_u() || upv('Stun') > 0 || !!u?.Stunned
                  || !!u?.formprops?.Stunned || upv('Confusion') > 0)) {
        await pline('You are too disoriented for this.');
        return;
    }
    const { reveal_terrain_getglyph, unconstrain_map, map_redisplay, glyph_at } = await import('./detect.js');
    const keep_mons = (which_subset & 0x08 /* TER_MON */) !== 0; /* not used by C either */
    /* C ref: detect.c reveal_terrain() — swallowed is read before unconstrain_map() */
    const swallowed = u?.uswallow;
    if (unconstrain_map())
        await docrt();

    // C reveal_terrain_getglyph retains the requested remembered overlays
    // and normalizes S_darkroom->S_room and S_litcorr->S_corr.
    for (let x = 1; x < COLNO; x++) {
        for (let y = 0; y < ROWNO; y++) {
            const loc = game.level?.at(x, y);
            if (!loc) continue;
            if (full) {
                const glyph = reveal_terrain_getglyph(x, y, swallowed, null, which_subset);
                const bg = glyph.cell;
                show_glyph_cell(x, y, bg.ch, bg.color, bg.dec, bg_attr(bg));
                continue;
            }
            const isHero = u && x === u.ux && y === u.uy;
            // C ref: detect.c:2210 — the base is glyph_at(), the DISPLAYED glyph;
            // only monster/object/trap glyphs are stripped.  On the Air level the
            // cloud bubbles are displayed glyphs (S_cloud) independent of the
            // remembered/underlying terrain, so a displayed cloud survives.
            if (!full && Is_airlevel(u?.uz)) {
                if (loc.disp_ch === '#' && !isHero) {
                    show_glyph_cell(x, y, loc.disp_ch, loc.disp_color, !!loc.disp_decgfx);
                    continue;
                }
                // a displayed monster/warning is stripped back to levl[][].glyph,
                // which cloud bubbles never write: unexplored (blank)
                if (isHero || m_at(x, y)) {
                    show_glyph_cell(x, y, ' ', NO_COLOR, false);
                    continue;
                }
            }
            // C ref: detect.c reveal_terrain_getglyph() -- a visible region (gas
            // cloud) either survives with the traps (the displayed cloud glyph),
            // or replaces a stripped monster/cloud glyph with the region's glyph
            // (traps kept) or the terrain beneath it.  An engulfed hero's base is
            // levl[][].glyph instead of glyph_at(), and show_region() never
            // writes that, so a region changes nothing there.
            if (!swallowed && visible_region_at(x, y)) {
                const ga = glyph_at(x, y);
                const gas = ga.kind === 'cmap' && !!ga.gascloud;
                if (gas && keep_traps) {
                    /* C ref: detect.c reveal_terrain(): show_glyph() keeps the region
                       glyph in gbuf, so the browse's glyph_at() still reads a cloud */
                    const kind = loc.disp_region;
                    show_glyph_cell(x, y, loc.disp_ch, loc.disp_color, false);
                    loc.disp_region = kind;
                    continue;
                }
                if (gas || ga.kind === 'monster') {
                    const dg = { kind: 'cmap', sym: ' ', cell: { ch: ' ', color: NO_COLOR, dec: false } };
                    const g = reveal_terrain_getglyph(x, y, swallowed, dg, which_subset);
                    const gc = g.cell || dg.cell;
                    show_glyph_cell(x, y, gc.ch, gc.color, gc.dec, bg_attr(gc));
                    loc.disp_trap = g.kind === 'trap';
                    /* the stripped-monster/cloud square whose reveal_terrain_getglyph()
                       result is the region's own glyph (traps kept) is a cloud glyph */
                    if (g.gascloud)
                        loc.disp_region = region_is_poisoncloud(visible_region_at(x, y)) ? 'poison' : 'vapor';
                    continue;
                }
            }
            if (!full && !loc.remembered_glyph && !isHero) {
                show_glyph_cell(x, y, ' ', NO_COLOR, false); // never-seen: blank
                continue;
            }
            // C ref: detect.c:2219-2231 — retain the requested remembered
            // objects, or a seen trap underneath an object being stripped.
            const rg = loc.remembered_glyph;
            const remembered_trap = glyph_at(x, y, true).kind === 'trap';
            // C ref: detect.c:2232 — a stripped object/trap glyph on a spot whose
            // seenv is 0 (mapped by object/trap detection, never actually seen)
            // becomes the blank default glyph rather than bare terrain.
            if (!full && rg && !loc.seenv && !isHero && !loc.invisMon
                && ((rg.objotyp != null && !keep_objs)
                    || (!keep_traps && remembered_trap))) {
                show_glyph_cell(x, y, ' ', NO_COLOR, false);
                continue;
            }
            if (!full && rg) {
                if (keep_objs && rg.objotyp != null) {
                    show_glyph_cell(x, y, rg.ch, rg.color, rg.decgfx, bg_attr(rg));
                    continue;
                }
                const trap = keep_traps && !covers_objects(loc) ? t_at_hk(x, y) : null;
                if (trap?.tseen) {
                    const tg = trap_glyph(trap);
                    if (rg.objotyp != null || loc.invisMon || (rg.ch === tg.ch && rg.color === tg.color)) {
                        show_glyph_cell(x, y, tg.ch, tg.color, tg.dec);
                        // C ref: detect.c:2223,2383 keeps trap_to_glyph(t) in
                        // gbuf.  getpos.c:1075 reads that displayed trap even
                        // though terrainmode disables the map-memory fallback.
                        loc.disp_trap = true;
                        continue;
                    }
                }
            }
            // C ref: detect.c:2225-2279 -- a stripped object or trap glyph on a
            // spot whose lastseentyp[][] differs from its current typ (mapped
            // without update_lastseentyp, e.g. a boulder seen from afar or a
            // Sokoban hole) becomes back_to_glyph() of the LAST SEEN terrain,
            // STONE (blank) if never set.
            if (!full && rg && ((rg.objotyp != null && !keep_objs) || (!keep_traps && remembered_trap))
                && !isHero
                && !loc.invisMon
                && (game.lastseentyp?.[x]?.[y] ?? loc.typ) !== loc.typ) {
                const dg = { kind: 'cmap', sym: ' ', cell: { ch: ' ', color: NO_COLOR, dec: false } };
                const g = reveal_terrain_getglyph(x, y, swallowed, dg, which_subset);
                const gc = g.cell || dg.cell;
                show_glyph_cell(x, y, gc.ch, gc.color, gc.dec, bg_attr(gc));
                continue;
            }
            // C ref: detect.c reveal_terrain_getglyph() — the base is the
            // REMEMBERED glyph (levl[][].glyph); only monster/object/trap glyphs
            // are stripped back to bare terrain.  A revealed engraving is none of
            // those, so it survives into the terrain view as S_engroom/S_engrcorr
            // (CLR_BRIGHT_BLUE, +ATR_INVERSE when its char collides with
            // corridor's) — the closing "dirty hack" normalizes S_darkroom and
            // S_litcorr but deliberately not these.  Reading pure terrain here
            // drew every engraved square as plain floor/corridor.
            // The remembered glyph is kept whether or not the engraving still
            // exists, and whatever objects now lie on the square: glyph_at() is
            // levl[][].glyph, not the live floor contents.
            if (rg && rg.objotyp == null && !loc.invisMon && rg.color === 12 /* CLR_BRIGHT_BLUE */
                && (rg.bwEngr || rg.ch === '`' || rg.ch === 'a')) {
                show_glyph_cell(x, y, rg.ch, rg.color, rg.decgfx, bg_attr(rg));
                continue;
            }
            // C ref: detect.c reveal_terrain_getglyph() — levl[][].glyph at a spot
            // marked with the invisible-monster glyph is that glyph, not the
            // engraving, so the stripped 'I' becomes plain back_to_glyph() terrain.
            // Likewise a REMEMBERED object (whether or not it still lies there)
            // is an object glyph that gets stripped to the terrain, not the
            // engraving beneath it.
            if (is_cmap_engraving_at(x, y) && !loc.invisMon
                && !(rg && (rg.objotyp != null || rg.pile))
                && !t_at_hk(x, y)?.tseen) {
                const eg = engraving_glyph(loc);
                show_glyph_cell(x, y, eg.ch, eg.color, eg.dec, bg_attr(eg));
                continue;
            }
            // C ref: detect.c:2229-2258 — a remembered-unseen 'I' is replaced by
            // the terrain the hero last SAW there (lastseentyp), or by the blank
            // default glyph when the spot was never seen (seenv == 0).
            if (loc.invisMon) {
                const dg = { kind: 'cmap', sym: ' ', cell: { ch: ' ', color: NO_COLOR, dec: false } };
                const g = reveal_terrain_getglyph(x, y, swallowed, dg, which_subset);
                const gc = g.cell || dg.cell;
                show_glyph_cell(x, y, gc.ch, gc.color, gc.dec, bg_attr(gc));
                continue;
            }
            // C ref: detect.c reveal_terrain_getglyph() — a remembered blank
            // (S_stone) is not a monster/object/trap glyph, so it is kept even
            // when a monster stands on the square.  S_darkroom shown as nothing
            // without dark_room (rg.darkroom) is not kept: the closing "dirty
            // hack" turns it into S_room.
            if (rg && rg.ch === ' ' && rg.objotyp == null && !rg.darkroom) {
                show_glyph_cell(x, y, ' ', rg.color, false);
                continue;
            }
            // C ref: detect.c reveal_terrain_getglyph() — glyph_at() is the
            // remembered glyph, and only monster/object/trap/invisible glyphs
            // are replaced by back_to_glyph().  A remembered terrain glyph
            // (e.g. a door the hero saw closed that has since been opened out
            // of sight) is kept exactly as remembered, not re-derived from the
            // current level state.
            if (rg && rg.objotyp == null && !rg.pile && !rg.darkroom && !rg.bwEngr
                && !(!keep_traps && remembered_trap)) {
                // the closing "dirty hack": S_litcorr is shown as S_corr
                const c = is_litcorr_cell(rg) ? corr_glyph_cell(false) : { ch: rg.ch, color: rg.color, dec: rg.decgfx };
                show_glyph_cell(x, y, c.ch, c.color, c.dec, bg_attr(rg));
                continue;
            }
            let bg = terrain_background_glyph(loc, x, y);
            // S_litcorr -> S_corr: a lit corridor drops to the plain corridor
            // glyph in the terrain view.
            if (is_litcorr_cell(bg)) bg = corr_glyph_cell(false);
            show_glyph_cell(x, y, bg.ch, bg.color, bg.dec);
        }
    }
    // The map's last row overlaps the title row of an unclipped three-line
    // tty status window.  show_glyph() emits only changed known-map cells,
    // but TER_FULL replaces even visually blank unexplored glyph-buffer
    // entries, so its complete shared row overwrites the title.
    // C ref: display.c:2031-2047 only marks changed glyphs gnew.  An untouched
    // unexplored cell has no prior terminal snapshot and is still not a write.
    const sharedRow = [];
    for (let x = 1; x < COLNO; x++) {
        const loc = game.level?.at(x, ROWNO - 1);
        if (!loc || (!full && !loc._gchg)) continue;
        sharedRow[x - 1] = {
            ch: loc.disp_ch, color: loc.disp_color, decgfx: loc.disp_decgfx,
            attr: loc.disp_attr, dark: loc.disp_dark,
        };
    }
    game._terrainStatusWipe = sharedRow;
    await flush_screen(1);

    // C: Strcpy(buf, "known terrain"); append the requested keep_* suffixes.
    let buf = 'known terrain';
    if (full) {
        buf = 'underlying terrain';
    } else {
        if (keep_traps)
            buf += `${(keep_objs || keep_mons) ? ',' : ' and'} traps`;
        if (keep_objs)
            buf += `${(keep_traps || keep_mons) ? ',' : ''}${keep_mons ? '' : ' and'} objects`;
        if (keep_mons)
            buf += `${(keep_traps || keep_objs) ? ',' : ''} and monsters`;
    }
    // pline("Showing %s only...", buf) — leaves the topline NEED_MORE; getpos's
    // first-use tip flushes it with --More-- before drawing the tip window.
    await getpos_render(`Showing ${buf} only...`, u.ux, u.uy, 'pline');
    game._toplin = 1;
    game._toplines = `Showing ${buf} only...`;

    // browse_map(which_subset, "anything of interest") = getpos autodescribe,
    // force=FALSE, flags.verbose (default on) => the verbose cursor prompt.
    const verbose = game.flags?.verbose !== false;
    // C detect.c browse_map():112-117 forces descriptions only while browsing.
    const ifl = gp_iflags();
    const savedAutodescribe = ifl.autodescribe;
    const savedTerrainmode = ifl.terrainmode;
    ifl.autodescribe = true;
    ifl.terrainmode = which_subset | TER_MAP;
    await getpos('anything of interest', u.ux, u.uy, null, /*force=*/false, verbose,
                 /*detectMode=*/false, /*terrainMode=*/true);
    ifl.terrainmode = savedTerrainmode;
    ifl.autodescribe = savedAutodescribe;

    await map_redisplay(); /* C ref: detect.c reveal_terrain() map_redisplay() */
    await flush_screen(1);
}

// C ref: getpos.c browse_map(ter_typ, goal) — the read-only cursor loop the
// detection effects hand control to after painting their map.  detectMode makes
// auto_describe report the freshly-cls()'d cells as "unexplored area".
export async function browse_map_getpos(goal, detectMode = true) {
    const u = game.u;
    const verbose = game.flags?.verbose !== false;
    await getpos(goal, u.ux, u.uy, null, /*force=*/false, verbose, detectMode);
}

// C ref: detect.c monster_detect(otmp, mclass) — crystal ball / fountain /
// potion "sense the presence of monsters" effect.  mclass is a monster CLASS
// INDEX (S_xxx, 0 = every class); the cursed-item wake-helpless branch and the
// blessed "persistent detection" branch are live for potions/spellbooks.
// cls()+unconstrain_map() reduce, for our display model, to blanking every
// map cell before drawing just the detected monsters (map_monst) plus the
// hero's own glyph (display_self(), skipped while swallowed); browse_map(
// TER_DETECT|TER_MON, "monster of interest") then runs and map_redisplay()
// (docrt) restores the real map.
export async function monster_detect(otmp, mclass) {
    const u = game.u;
    const alive = (m) => !(m.mhp != null && m.mhp <= 0) && !(m.isgd && !m.mx);
    // C ref: detect.c monster_detect() `for (mtmp = fmon; ...)` — makemon prepends, so
    // C walks newest-first (map_monst's hallucinated glyph draws follow that order);
    // level.monsters is creation-ordered.
    const mons = (game.level?.monsters || []).filter(alive).reverse();
    const { map_monst, unconstrain_map, reconstrain_map, strange_feeling }
        = await import('./detect.js');
    if (!mons.length) {
        if (otmp)
            await strange_feeling(otmp, game.u?.uhallu ? 'You get the heebie jeebies.'
                                                       : 'You feel threatened.');
        return true;
    }

    const swallowed = u?.uswallow;                  // before unconstrain_map()
    await (await import('./display.js')).cls();
    const unconstrained = unconstrain_map();
    const msym = mclass ? def_monsyms[mclass]?.sym : 0;
    let woken = false;
    for (const m of mons) {
        // C ref: mon_to_glyph/pet_to_glyph(mon) = what_mon(monsndx(mon->data)) —
        // detection dispatches on the monster's own species, NOT its display
        // glyph (unlike a normal map draw, which shows a mimic's disguise via
        // monster_glyph()'s m_ap_type check): detecting a mimic reveals its
        // true class letter.
        const d = m.data || {};
        if (!mclass || d.mlet === msym
            || (d.name === 'long worm' && mclass === S_WORM_TAIL))
            map_monst(m, true);
        if (otmp && otmp.cursed && (m.msleeping || !m.mcanmove)) {
            m.msleeping = m.mfrozen = 0;
            m.mcanmove = 1;
            woken = true;
        }
    }
    if (!swallowed && u?.ux > 0) { const hg = hero_glyph(); show_glyph_cell(u.ux, u.uy, hg.ch, hg.color, false, hg.attr, hg.keepColor); }
    await flush_screen(1);

    await update_topl('You sense the presence of monsters.');
    if (woken) await pline('Monsters sense the presence of you.');
    await flush_screen(1); // getpos's initial input must show the detection message.

    if (otmp && otmp.blessed && !unconstrained) {
        // persistent detection--just show updated map
        await flush_screen(1);
        // C ref: detect.c:859 map_redisplay() — docrt() only arms disp.botlx; the
        // status is redrawn by moveloop's flush_screen() after the turn ends.
        reconstrain_map();
        await docrt();
        return false;
    }
    const verbose = game.flags?.verbose !== false;
    // C ref: detect.c:854 — `EDetect_monsters |= I_SPECIAL` for the duration of
    // the browse, so canspotmon() (== canseemon || sensemon) is TRUE for every
    // detected monster and autodescribe can NAME them ("small mimic") instead
    // of falling back to x_monnam's unseen "it".
    const props = (game.u.uprops = game.u.uprops || {});
    const saveE = props.EDetect_monsters;
    props.EDetect_monsters = (saveE | 0) | I_SPECIAL;
    // C ref: detect.c browse_map() — `save_autodescribe = iflags.autodescribe;
    // iflags.autodescribe = TRUE; getpos(...); iflags.autodescribe = save`.
    game.iflags = game.iflags || {};
    const saveAutodescribe = game.iflags.autodescribe;
    game.iflags.autodescribe = true;
    /* C: browse_map(TER_DETECT | TER_MON, ...) sets iflags.terrainmode, which
       limits getpos_help() and autodescribe to monsters */
    game.iflags.terrainmode = 0x20 /* TER_DETECT */ | 0x08 /* TER_MON */;
    try {
        await getpos('monster of interest', u.ux, u.uy, null, /*force=*/false,
                     verbose, /*detectMode=*/true);
    } finally {
        props.EDetect_monsters = saveE;
        game.iflags.autodescribe = saveAutodescribe;
        game.iflags.terrainmode = 0;
    }

    // C ref: detect.c:859 map_redisplay() — no flush here: bot() for docrt()'s
    // disp.botlx runs after the turn, so T: shows the advanced move counter.
    reconstrain_map();
    await docrt();
    return false;
}

// ── '/' whatis command — pager.c do_look(mode=0) ──────────────────────────
//
// The full "whatis" command first presents the "What do you want to look at:"
// PICK_ONE menu, then dispatches the chosen sub-mode.  The recorded wizard
// session exercises the '/' (something on the map) branch, which runs the
// verbose-prompt farlook cursor loop (getpos with verbose=true) and, after
// LOOK_TRADITIONAL ('.') picks a square, prints the full screen description
// and offers the data-file "More info about ..." query before looping back.
//
// C ref: pager.c do_look() + win/tty/wintty.c process_menu_window.

// Render the whatis PICK_ONE menu as a tty corner overlay (the map shows
// through on the left of offx).  Mirrors render_corner_menu in
// extcmd-handlers.js / process_menu_window: title (inverse) on row 0, a blank
// separator, the "<accel> - <text>" item lines (and the mid-list blank), then
// the "(end)" morestr with the cursor parked after it.
function render_whatis_menu(items) {
    const disp = game.nhDisplay;
    if (!disp?.setCell) return;
    const cols = disp.cols || 80;

    const lines = [];
    lines.push({ text: 'What do you want to look at:', ...menuHeadStyle() });
    lines.push({ text: '' });
    for (const it of items) {
        lines.push({ text: it.blank ? '' : `${it.ch} - ${it.desc}` });
    }

    let maxcols = 0;
    for (const l of lines) maxcols = Math.max(maxcols, l.text.length + 2);

    let offx = Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcols - 1);
    if (offx < 0) offx = 0;
    // C ref: tty_display_nhwindow(): `|| !iflags.menu_overlay` forces offx 0
    // and term_clear_screen() wipes everything first.
    if (!whatis_menu_overlay()) { offx = 0; if (disp.clearScreen) disp.clearScreen(); }
    const textCol = offx + 1;
    if (offx > 0) note_corner_window(offx - 1, lines.length + 1);

    const blankCols = (row) => {
        for (let c = offx; c < cols; c++) disp.setCell(c, row, ' ', NO_COLOR, 0);
    };
    for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0);

    for (let i = 0; i < lines.length; i++) {
        blankCols(i);
        if (lines[i].text) disp.putstr(textCol, i, lines[i].text, lines[i].color ?? NO_COLOR, lines[i].attr || 0);
    }
    const moreRow = lines.length;
    blankCols(moreRow);
    disp.putstr(textCol, moreRow, '(end)', NO_COLOR, 0);
    disp.setCursor(textCol + 6, moreRow);
}
function whatis_menu_overlay() {
    return (game.flags?.menu_overlay ?? game.iflags?.menu_overlay) !== false;
}

// C ref: pager.c do_screen_description() (the looked==TRUE path).  Build the
// "<glyph><8 spaces><an(explain)>[ or ...] (<lookat firstmatch>)" string that
// the '.'/',' pick reports on the top line, and the count of cmap/monster
// matches (found).  Returns { text, firstmatch, found }.
//   - hero '@'  => found 1, "a human or elf (<self>)"
//   - a visible monster standing on the cell => found 1, "<class explain>
//     (<specific name>)" (e.g. "a cat or other feline (tame kitten)"),
//     C ref: pager.c lookat() glyph_is_monster() branch + the def_monsyms
//     class-symbol match in do_screen_description()'s monster loop.
//   - upstairs  => found 2, "a staircase up or a branch staircase up (...)"
// Other squares reduce to the single terrain_description noun.
// The displayed glyph char at <x,y> (DEC-mapped to the Unicode form the
// recorder/decoder compares against), for the do_screen_description prefix.
function look_prefix_char(loc) {
    if (!loc || !loc.disp_ch) return '.';
    // The recorded terminal decodes only the frozen DEC codes (display.js
    // decgfxMapChar); a DEC '{' (S_altar) reaches the top line as a raw '{'.
    return decgfxMapChar(loc.disp_ch, loc.disp_decgfx);
}

// C ref: pager.c:1919 / 1933 putmixed(WIN_MESSAGE, 0, out_str) -> windows.c
// decode_mixed(): the farlook line passes through the backslash-escape decoder,
// so a lone `\` of the text (a monster named "Kitty\n", an engraving) is
// dropped.  out_str's first char is the glyph (encglyph() in C, never a raw
// backslash there), so only what follows it is decoded; firstmatch stays raw
// (checkfile() looks it up in data.base verbatim).  decode_mixed() and
// utf8map.c mixed_to_utf8() turn the glyph into its showsyms[] byte or its
// UTF-8 bytes, which gt.toplines and the ^P ring keep as they are (one
// byte-valued code point each).  redotoplin() sends a high first byte of a
// putmixed() line through g_putch(): `cell` is what the capture shows there.
function look_pick_description(x, y) {
    // API.md §4 map_description farlook
    const loc = game.level.at(x, y), d = game.level.mapDescriptions, k = `${x},${y}`, t = d?.[k], was = { ...loc };
    if (t && loc.disp_ch === remembered_cell(loc.glyph, x, y)?.ch) {
        d[k] = { text: t.text };
        ({ ch: loc.disp_ch, decgfx: loc.disp_decgfx } = remembered_cell(loc.glyph, x, y) ?? {});
    }
    const r = look_pick_description_raw(x, y);
    if (t) d[k] = t;
    Object.assign(loc, was);
    if (!r.text) return r;
    const utf8 = utf8_marker_bytes(r.text[0]), raw = utf8 ?? glyph_prefix_is_symset_meta(x, y);
    r.cell = !utf8 && raw ? r.text[0] : null;
    r.text = (raw ?? r.text[0]) + decode_mixed(r.text.slice(1));
    return r;
}

// The primary symset in effect has Handling IBM, MAC or UTF8 (dat/symbols):
// what it draws is not the default-symbol table look_pick_description_raw()'s
// quick lists assume.
function meta_symset_active() {
    if (Is_rogue_level(game.u?.uz)) return false;
    const h = SYMSET_META[String(game.symset || '').toLowerCase()]?.handling;
    return h === 1 || h === 4 || h === 5;
}

function look_pick_description_raw(x, y) {
    const u = game.u;
    // C ref: display.c newsym() `if (reg && ...) { show_region(); return; }` — a
    // visible gas/vapor cloud is drawn over everything on its square (the hero
    // included), so glyph_at() is S_poisoncloud/S_cloud and do_screen_description()
    // lists every cmap sharing its '#'; lookat() then names the cloud, or self_lookat()
    // ("..., in a cloud of poison gas") on the hero's own square.
    const shown = game.level?.at(x, y);
    if (shown?.disp_region || shown?.disp_reflection != null) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }
    // C ref: pager.c do_screen_description() keys off glyph_at(), what is DRAWN on
    // the hero's square: after wiz_map's map_trap() it is the trap glyph, and
    // the farlook reads "^ a trap (human ... called ...)" -- the class lookup
    // finds the trap while lookat() still appends self_lookat() (u_at && canspotself).
    const heroDrawn = (() => {
        const l = game.level?.at(x, y);
        return !l || l.disp_ch == null || l.disp_ch === ' ' || l.disp_ch === hero_drawn_char();
    })();
    if (u && x === u.ux && y === u.uy && canspotself() && heroDrawn) {
        // '@' matches S_HUMAN ("human or elf"); need_to_look => lookat() appends
        // " (<self_lookat>)".  firstmatch becomes the self_lookat string.
        // C ref: pager.c:1347-1353 — a hero whose race is NOT human/elf (and
        // who isn't polymorphed) tacks on "or you", since '@' wouldn't
        // otherwise ever refer to them.  Mirrors js/pager.js's own faithful
        // (but, for this '/' command, unreached) do_screen_description port.
        const self = self_lookat() + self_seen_suffix();
        // C ref: pager.c do_screen_description() keys off the displayed symbol —
        // a polymorphed hero is drawn as its monster class letter, so the class
        // explanation is that class's, and "or you" is never tacked on (!Upolyd).
        // C ref: showrace draws a non-polymorphed hero with its race's monster letter
        // ('h' dwarf, 'G' gnome, 'o' orc), which keys the class lookup the same way
        // (and `sym == def_monsyms[S_HUMAN].sym` for "or you" no longer holds).
        // A visible steed's glyph is drawn on the hero's square (display.h
        // maybe_display_usteed): its class letter, or while hallucinating the
        // random species letter already on screen (hero_drawn_char() reads it
        // back without re-rolling).
        const steedShown = !!(u.usteed && mon_visible(u.usteed));
        const heroSym = steedShown ? hero_drawn_char()
            : u.Upolyd ? u.data?.mlet : (game.flags?.showrace ? hero_glyph().ch : '@');
        if (heroSym && heroSym !== '@') {
            const pcls = def_monsyms.filter((d) => d.sym === heroSym && d.explain);
            if (pcls.length)
                return {
                    text: `${heroSym}        ${pcls.map((d) => an(d.explain)).join(' or ')} (${self})`,
                    firstmatch: self,
                    found: pcls.length,
                };
        }
        const showsYou = !(game.urace?.mnum === 0 /* PM_HUMAN */
                            || game.urace?.mnum === 1 /* PM_ELF */) && !u.Upolyd;
        return {
            text: `@        a human or elf${showsYou ? ' or you' : ''} (${self})`,
            firstmatch: self,
            found: 1,
        };
    }
    // C ref: pager.c lookat() `else if (glyph_is_monster(glyph))` + do_screen_
    // description()'s def_monsyms class-symbol loop.  A visible monster on the
    // cell is matched by its display letter against def_monsyms[].sym to get
    // the class explanation ("a cat or other feline"), then look_at_monster()
    // supplies the specific "(tame kitten)" parenthetical.  Missing this check
    // fell through to the bare terrain description for any farlooked monster.
    // C ref: pager.c do_screen_description() restricted-vision arm: while
    // swallowed only the 3x3 stomach is displayed, every other spot reads
    // "unreconnoitered"; a stomach symbol is is_swallow_sym() ("the interior of
    // a monster") plus whatever else is drawn with the same symbol, and
    // lookat()'s u.uswallow arm supplies "(interior of <engulfer>)".
    if (u.uswallow && !(x === u.ux && y === u.uy)) {
        const swl = game.level?.at(x, y);
        const dx = x - u.ux, dy = y - u.uy;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1)
            return { text: `${look_prefix_char(swl)}        unreconnoitered`,
                     firstmatch: 'unreconnoitered', found: 1 };
        const idx = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]
            .findIndex(([ddx, ddy]) => ddx === dx && ddy === dy);
        const dec = !!swl?.disp_decgfx;
        // other things shown with the stomach's symbol, in C's search order
        // (objects, then defsyms[]): '/' wand; '\\' throne; '-' wall, open door;
        // '|' wall, open door, grave; the DECgraphics edge cells only match
        // S_vwall (ml/mr) or nothing (tc/bc).
        const alts = (idx === 0 || idx === 7) ? ' or a wand'
            : (idx === 2 || idx === 5) ? ' or an opulent throne'
            : (idx === 1 || idx === 6) ? (dec ? '' : ' or a wall or an open door')
            : (dec ? ' or a wall' : ' or a wall or an open door or a grave');
        const look = lookat(x, y).buf;
        return { text: `${look_prefix_char(swl)}        the interior of a monster${alts} (${look})`,
                 firstmatch: look, found: 1 };
    }
    // C ref: pager.c do_screen_description() `submerged` arm: underwater (not on the
    // Plane of Water) a non-adjacent spot is "unreconnoitered", and an adjacent
    // non-water one is an unexplored glyph ("land"); pg_glyph_at() models the
    // cls()ed display buffer under_water() leaves, so the generic port reads it.
    if (u.uinwater && !Is_waterlevel(u.uz) && !(x === u.ux && y === u.uy)) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }
    const mtmp = m_at(x, y);
    const loc0 = game.level?.at(x, y);
    // C ref: pager.c lookat() `glyph_is_monster(glyph)` with no monster here and
    // Hallucination: "'monster' must actually be a statue" -> rndmonnam().  The
    // class explanation comes from the displayed (random) monster letter.
    if (!mtmp && loc0?.disp_hstatue) {
        const scls = def_monsyms.find((d) => d.sym === loc0.disp_ch && d.explain);
        if (scls) {
            const specific = rndmonnam_dn().name;
            return { text: `${loc0.disp_ch}        ${an(scls.explain)} (${specific})`,
                     firstmatch: specific, found: 1 };
        }
    }
    if (shows_mimic_object(mtmp, x, y) || shows_mimic_furniture(mtmp, x, y)) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }
    // C ref: pager.c lookat() `glyph_is_monster(glyph_at(x, y))` -- the DISPLAYED
    // glyph decides: a visible monster whose square was overpainted (map_trap()
    // after wizard-mode ^F / trap detection) still reads as the trap until it is
    // redrawn, exactly like the getpos autodescribe (loc.disp_monster).
    if (mtmp && canspotmon(mtmp) && loc0?.disp_monster) {
        // C ref: pager.c do_screen_description() -- a long worm's tail segment is
        // drawn with the PM_LONG_WORM_TAIL glyph ('~', class S_WORM_TAIL), not the
        // worm's own letter, so the class list is the tail's ("a long worm tail or
        // a vibrating square") and the prefix is '~'; the generic port reads it.
        if (mtmp.mx !== x || mtmp.my !== y) {
            const text = { s: '' }, firstmatch = { s: '' };
            const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
            return { text: text.s, firstmatch: firstmatch.s, found };
        }
        // A monster drawn with the blank symbol (ghost, shade) shares ' ' with
        // S_stone, S_darkroom, "unexplored" and more: the generic port counts them.
        /* a hallucinating hero sees a random monster glyph, which is blank when
           the random pick lands on a ghost/shade class */
        if ((mtmp.data?.mlet === ' ' || game.u?.uhallu) && loc0?.disp_ch === ' ') {
            const text = { s: '' }, firstmatch = { s: '' };
            const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
            return { text: text.s, firstmatch: firstmatch.s, found };
        }
        // C ref: pager.c do_screen_description() keys the class explanation off
        // the DISPLAYED symbol (glyph_at), which is a random monster letter
        // while the hero hallucinates, not the monster's own class letter.
        const shownSym = (game.u?.uhallu && loc0?.disp_ch && loc0.disp_ch !== ' ')
            ? loc0.disp_ch : mtmp.data?.mlet;
        const cls = def_monsyms.find((d) => d.sym === shownSym && d.explain);
        const classText = cls ? an(cls.explain) : an(mtmp.data?.mname || 'monster');
        // C ref: pager.c lookat() calls look_at_monster() exactly once, so a
        // hallucinating hero's random monster name (one rndmonnam() draw off the
        // core rng) is picked once, not once per helper.
        const lm = look_at_monster(mtmp, x, y, true);
        const specific = lm.buf;
        // C ref: pager.c do_screen_description() — the farlook pick appends
        // " [seen: <how>]" (look_at_monster's monbuf) unless only normal vision.
        const seen = lm.monbuf;
        return {
            text: `${shownSym || '?'}        ${classText} (${specific})`
                + (seen ? ` [seen: ${seen}]` : ''),
            firstmatch: specific,
            found: 1,
        };
    }
    // C ref: pager.c do_screen_description() `if (sym == DEF_INVISIBLE)` — the
    // remembered-unseen-creature 'I' glyph names the creature, with no lookat()
    // parenthetical (need_to_look stays false).
    const unseen = unseen_creature_desc(x, y, false);
    if (unseen)
        return { text: `I        ${an(unseen)}`, firstmatch: unseen, found: 1 };
    // C ref: do_screen_description()'s def_warnsyms loop — a drawn warning digit
    // reads "<n>        <warning desc>" with no lookat() tail.
    if (loc0?.disp_warning && def_warnsyms[Number(loc0.disp_ch)]) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }
    const loc = game.level?.at(x, y);
    const typ = loc ? loc.typ : STONE;
    const prefix = `${look_prefix_char(loc)}        `;
    const floorObject = vobj_at(x, y);
    // C ref: pager.c lookat() — a seen trap on the cell (no object on top of it)
    // is described by the generic do_screen_description() port ("a trap (rust trap)").
    const seenTrap = t_at_hk(x, y);
    if (seenTrap && seenTrap.tseen && !floorObject) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }
    // A hallucinated floor object is drawn as a random object glyph (display.h
    // random_obj_to_glyph), so glyph_is_object() holds for it whatever the real
    // object is; lookat() then names that glyph's otyp via object_from_map().
    // Likewise a REMEMBERED object glyph (glyph_at() is the map memory) is an
    // object glyph even when nothing of that kind lies there any more.
    const hrem = loc?.remembered_glyph;
    if ((floorObject && !covers_objects(loc)
         && object_glyph(floorObject).ch === loc.disp_ch)
        || (loc && !covers_objects(loc) && (hrem?.hallucotyp != null || hrem?.objotyp)
            && hrem.ch === loc.disp_ch)) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }
    // C ref: pager.c do_screen_description() dispatches on the DISPLAYED glyph:
    // a seen trap or revealed engraving is drawn with its own cmap symbol
    // ('^', '`'/'#'), so the symbol-sharing lists (and need_to_look) differ from
    // the bare terrain's.
    {
        const _t = t_at_hk(x, y);
        if (loc && ((_t && _t.tseen && !covers_objects(loc))
                    || is_cmap_engraving_at(x, y))) {
            const text = { s: '' }, firstmatch = { s: '' };
            const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
            return { text: text.s, firstmatch: firstmatch.s, found };
        }
    }

    // C ref: pager.c do_screen_description() — the sym fed into the cmap loop
    // is glyphinfo.ttychar from the REMEMBERED/displayed glyph at <x,y>, never
    // the real level.typ array.  A cell the hero has never seen or sensed
    // (glyph_is_unexplored: no seenv, nothing remembered) always displays as
    // blank S_stone, whose symbol is shared by every unlit cmap row, so found
    // > 4 and lookat() reports "can be many things" regardless of what the
    // real (still-unrevealed) terrain underneath happens to be.  Checking
    // loc.typ directly here (the STAIRS/ROOM/ICE/DOOR/CORR/WALL branches
    // below) wrongly described an unexplored room-floor square as "a doorway
    // or the floor of a room..." instead of "can be many things".  This check
    // MUST run before all of those typ-based branches.
    if (!loc || (!loc.seenv && loc.remembered_glyph == null)) {
        const look = terrain_description(x, y);
        return {
            text: `${prefix}can be many things (${look})`,
            firstmatch: look,
            found: 1,
        };
    }

    // C ref: do_screen_description() — a square drawn BLANK is S_stone, whose
    // symbol ' ' is shared by more than four cmap entries (every unlit/undrawn
    // cmap row), so found > 4 and the line reads "can be many things".
    if (look_prefix_char(loc) === ' ') {
        const look = terrain_description(x, y);
        return {
            text: `${prefix}can be many things (${look})`,
            firstmatch: look,
            found: 1,
        };
    }

    // C ref: pager.c do_screen_description() compares gs.showsyms[] bytes.  A
    // meta-bit symset (IBMgraphics*, MACgraphics: Handling IBM or MAC) moves
    // cmap rows such as S_ndoor and S_corr to high bytes, so which rows share
    // the drawn symbol is not what the default-symbol lists below assume; the
    // full port, whose showsym() returns those bytes, decides.
    if (meta_symset_active()) {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }

    // C ref: pager.c do_screen_description() is_swallow_sym(sym) branch — sym
    // is the CURRENTLY DISPLAYED symbol (glyph_at), not the terrain type: a
    // secret door drawn as a wall, or a wall that has since become a doorway
    // (remembered_glyph.wall), collides with the swallow symbols exactly like a
    // real wall.  Plain ASCII has no collision split: every wall glyph is
    // literally '-' or '|', and dat/symbols' default (no symset) table repeats
    // both on the swallow block, so ANY wall glyph collides there.
    // dat/symbols' "DECgraphics"/"curses" blocks are NOT that uniform though:
    // S_sw_ml/S_sw_mr copy ONLY S_vwall's VT100 code (\xf8, this port's
    // wall_cmap_glyph 'x'); S_hwall and every corner/tee/cross wall glyph
    // ('q','l','k','m','j','n','v','w','u','t') get DIFFERENT codes that the
    // swallow block never repeats.  This port renders decgraphics walls via
    // its own hand-coded table (display.js wall_cmap_glyph), not through
    // gs.showsyms, so `loc.disp_ch` (the same char actually drawn) plus the
    // `disp_decgfx` flag it already carries stand in for sym/is_swallow_sym.
    const wallShown = look_prefix_char(loc) !== ' '
        // A DBWALL portcullis is drawn as S_vcdbridge/S_hcdbridge ('#'), never as a wall
        // (display.c back_to_glyph()), so it does not share the swallow block's '-'/'|'.
        && ((IS_WALL(typ) && typ !== DBWALL)
            || (loc.remembered_glyph?.wall && loc.remembered_glyph.ch === loc.disp_ch));
    if (wallShown && (!loc.disp_decgfx || loc.disp_ch === 'x')) {
        // A meta-bit symset (IBMgraphics) gives walls high-byte ttychars that collide
        // with the swallow block only through S_sw_ml/S_sw_mr (== S_vwall), so the
        // ASCII-wide collision list below does not apply: the full port compares real bytes.
        if (Is_rogue_level(game.u?.uz) /* doors are '+' there: '-' / '|' share with fewer cmap rows */
            || (!loc.disp_decgfx && glyph_prefix_is_symset_meta(x, y))) {
            const text = { s: '' }, firstmatch = { s: '' };
            const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
            return { text: text.s, firstmatch: firstmatch.s, found };
        }
        const look = terrain_description(x, y);
        // C ref: pager.c do_screen_description()'s defsyms[] scan lists every
        // cmap entry drawn with the same ASCII symbol, in defsyms order: '-'
        // is also S_vodoor ("open door"); '|' is also S_hodoor and S_grave.
        let alts = '';
        let found = 2;
        if (!loc.disp_decgfx) {
            if (loc.disp_ch === '-') { alts = ' or an open door'; found = 3; }
            else if (loc.disp_ch === '|') { alts = ' or an open door or a grave'; found = 4; }
        }
        return {
            text: `${prefix}the interior of a monster or ${an(look)}${alts} (${look})`,
            firstmatch: look,
            found,
        };
    }

    if (typ === STAIRS) {
        // '<'/'>': the cmap loop matches every stair/ladder/branch cmap entry
        // drawn with the same symbol ("a staircase up or a ladder up or a
        // branch staircase up or a branch ladder up"); lookat() then appends
        // the actual glyph's description.  C: do_screen_description.
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        return { text: text.s, firstmatch: firstmatch.s, found };
    }

    // C ref: do_screen_description cmap loop — squares whose display symbol is
    // shared by several cmap entries enumerate them all with " or ".  The DEC
    // floor symbol '~' ('.' in ASCII) is shared by S_ndoor/S_room/S_darkroom/
    // S_ice; the corridor '#' is shared by enough entries to read "can be many
    // things" (found>4).  lookat() then appends the actual terrain noun.
    // A lowered drawbridge span (S_vodbridge/S_hodbridge) and the span of a raised
    // bridge over ice/floor are drawn with the same DECgraphics code (\xfe) as
    // floor, doorway and ice, so they share the list too (pager.c add_cmap_descr()
    // drops the drawbridge entries themselves once found >= 3).
    if (typ === ROOM || typ === ICE
        || (loc.disp_decgfx && (typ === DRAWBRIDGE_DOWN || typ === DRAWBRIDGE_UP))
        /* a raised portcullis still remembered as the open doorway, a raised or
           destroyed span still remembered as the lowered bridge */
        || ((typ === DBWALL || ((typ === MOAT || typ === LAVAPOOL) && loc.db_destroyed_span))
            && loc.disp_decgfx && loc.disp_ch === '~')
        /* a portcullis still remembered as the raised bridge ('#') shares '#' instead */
        || (typ === DOOR && loc.disp_ch !== '#' && !(loc.doormask & (D_CLOSED | D_LOCKED | D_ISOPEN)))) {
        // C ref: pager.c do_screen_description() builds the symbol-sharing list from
        // the live symbol table; the Rogue level draws doorways '+', so the shared
        // list is the one the full port computes (pager.js showsym()).
        if (Is_rogue_level(game.u?.uz)) {
            const text = { s: '' }, firstmatch = { s: '' };
            const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
            return { text: text.s, firstmatch: firstmatch.s, found };
        }
        // doorway / floor / dark room / ice all share the '.'/'~' symbol.
        const look = terrain_description(x, y);
        return {
            // C ref: display.c:1850 — S_darkroom shares S_room's symbol only
            // with `flags.dark_room && iflags.use_color`; otherwise it takes
            // the (blank) "nothing" symbol and drops out of this list.
            text: `${prefix}a doorway or the floor of a room${
                game.flags?.dark_room && game.iflags?.use_color
                    ? ' or the dark part of a room' : ''} or ice (${look})`,
            firstmatch: look,
            found: 1,
        };
    }
    if (typ === CORR) {
        // '#' matches many cmap entries (>4) -> "can be many things".  The
        // curses set's \xe1 is shared only by the three corridor entries.
        if (loc.disp_decgfx) {
            const text = { s: '' }, firstmatch = { s: '' };
            const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
            return { text: text.s, firstmatch: firstmatch.s, found };
        }
        const look = terrain_description(x, y);
        return {
            text: `${prefix}can be many things (${look})`,
            firstmatch: look,
            found: 1,
        };
    }

    // C ref: pager.c do_screen_description() — every monster class, object
    // class and cmap entry sharing the displayed symbol ("a spellbook or a
    // closed door (closed door)").  Cells drawn with DEC line-drawing keep the
    // single-description fallback, except the altar and the DEC diamond (\xe0,
    // shared by pool, moat, water, lava and wall of lava).
    if ((!loc.disp_decgfx || typ === ALTAR || loc.disp_ch === '`')
        && loc.disp_ch && loc.disp_ch !== ' ') {
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x, y }, true, '', text, firstmatch, {});
        if (found) return { text: text.s, firstmatch: firstmatch.s, found };
    }
    // Fallback: single terrain description with the cmap symbol prefix.
    const desc = terrain_description(x, y);
    return { text: `${prefix}${an(desc)}`, firstmatch: desc, found: 1 };
}

// C ref: objnam.c an() — prepend the indefinite article (just_an() exceptions).
import { an } from './hacklib.js';
import { youmonst_data } from './invent.js';
import { mapped_menu_cmds } from './options.js';
import { SYMSET_META } from './symset-data.js';


// ── data.base lookup (pager.c checkfile) ──────────────────────────────────
//
// Shared data.base lookup for typed names, carried items and map selections.

// C ref: strutil.c pmatch() — case-sensitive wildcard match: '*' matches zero
// or more characters, '?' matches exactly one (non-empty) character.  data.base
// keys are lowercase and checkfile lowercases the lookup string, so the
// case-sensitive form suffices.
function db_pmatch(patrn, strng) {
    let pi = 0, si = 0, star = -1, ss = 0;
    const pl = patrn.length, sl = strng.length;
    while (si < sl) {
        if (pi < pl && (patrn[pi] === '?' || patrn[pi] === strng[si])) {
            pi++; si++;
        } else if (pi < pl && patrn[pi] === '*') {
            star = pi++; ss = si;
        } else if (star !== -1) {
            pi = star + 1; si = ++ss;
        } else {
            return false;
        }
    }
    while (pi < pl && patrn[pi] === '*') pi++;
    return pi === pl;
}

// C ref: hacklib.c tabexpand() — expand tabs to spaces on 8-column stops.
function db_tabexpand(sbuf) {
    let out = '', idx = 0;
    for (let k = 0; k < sbuf.length; k++) {
        const c = sbuf[k];
        if (c === '\t') {
            do { out += ' '; } while (++idx % 8);
        } else {
            out += c; ++idx;
        }
    }
    return out;
}

// C ref: objnam.c makesingular() — de-pluralize a noun for the data.base
// lookup's alternate key.  Partial faithful port: handles compound phrases
// ("<foo> of <bar>" -> singularize <foo>), the -s/-es/-ies/-ves trailing rules
// and -men -> -man; other words (incl. anything that isn't a recognizable
// plural) are returned unchanged.  Used only by the new checkfile path.
const DB_VOWELS = 'aeiou';
function db_makesingular(oldstr) {
    let s = String(oldstr || '');
    s = s.replace(/^ +/, '');
    if (!s) return '';
    // compound "foo of bar": operate on the head, restore the tail afterwards.
    const compounds = [' of ', ' labeled ', ' called ', ' named ', ' above',
        ' versus ', ' from ', ' in ', ' on ', ' a la ', ' with', ' de ',
        " d'", ' du ', ' au ', '-in-', '-at-'];
    let head = s, excess = '';
    {
        const low = s.toLowerCase();
        let cut = -1;
        for (let p = 0; p < s.length; p++) {
            if (s[p] !== ' ' && s[p] !== '-') continue;
            for (const cmpd of compounds) {
                if (low.startsWith(cmpd, p)) { cut = p; break; }
            }
            if (cut >= 0) break;
        }
        if (cut >= 0) { head = s.slice(0, cut); excess = s.slice(cut); }
    }
    const bp = head;
    const low = bp.toLowerCase();
    const n = bp.length;
    const ends = (suf) => low.endsWith(suf);
    let res = bp;
    if (n >= 1 && low[n - 1] === 's') {
        if (n >= 2 && low[n - 2] === 'e') {
            if (n >= 3 && low[n - 3] === 'i') { /* "ies" */
                if (ends('cookies') || (ends('pies') && (n === 4 || low[n - 5] === ' '))
                    || (ends('genies') && (n === 6 || low[n - 7] === ' '))
                    || ends('mbies') || ends('yries')) {
                    res = bp.slice(0, n - 1); /* drop s */
                } else {
                    res = bp.slice(0, n - 3) + 'y'; /* ies -> y */
                }
            } else if (n >= 4 && (('lr'.includes(low[n - 4]) || DB_VOWELS.includes(low[n - 4]))
                       && ends('ves'))) {
                if (ends('cloves') || ends('nerves')) res = bp.slice(0, n - 1);
                else res = bp.slice(0, n - 3) + 'f'; /* ves -> f */
            } else if (ends('eses') || ends('oxes') || ends('nxes') || ends('ches')
                       || ends('uses') || ends('shes') || ends('sses')
                       || ends('atoes') || ends('dingoes') || ends('aleaxes')) {
                res = bp.slice(0, n - 2); /* drop es */
            } else {
                res = bp.slice(0, n - 1); /* drop s */
            }
        } else if (ends('us')) { /* lotus, fungus... */
            if (!ends('tengus') && !ends('hezrous')) res = bp.slice(0, n - 1);
            /* else keep (tengus/hezrous) */
            else res = bp;
        } else if (ends('ss') || ends(' lens') || low === 'lens') {
            res = bp; /* keep */
        } else {
            res = bp.slice(0, n - 1); /* drop s */
        }
    } else { /* doesn't end in 's' */
        if (ends('men')) res = bp.slice(0, n - 2) + 'an';
        else res = bp;
    }
    return res + excess;
}

// C ref: pager.c checkfile() index scan — walk the data.base entries in file
// order.  Within an entry's key group a positive pmatch wins immediately; a
// '~'-prefixed key that matches excludes the whole entry (skip to the next).
// Returns { off, lines } of the first matching entry, or null.
function db_find_entry(target) {
    for (const [keys, off, lines] of DATABASE_ENTRIES) {
        let matched = false, skip = false;
        for (const key of keys) {
            const chkSkip = key[0] === '~';
            const k = chkSkip ? key.slice(1) : key;
            if (db_pmatch(k, target)) {
                if (chkSkip) { skip = true; break; }
                matched = true; break;
            }
        }
        if (skip) continue;
        if (matched) return { off, lines };
    }
    return null;
}

// C ref: pager.c checkfile() — process an entry's raw lines for display: strip
// one leading tab (or up to 8 leading spaces), then tabexpand any remaining
// tabs (e.g. the "\t\t[ ... ]" attribution).
function db_process_lines(rawLines) {
    const out = [];
    for (const raw of rawLines) {
        let tp = raw;
        if (tp[0] === '\t') {
            tp = tp.slice(1);
        } else if (tp[0] === ' ') {
            let j = 0;
            while (j < 8 && j < tp.length && tp[j] === ' ') j++;
            tp = tp.slice(j);
        }
        if (tp.indexOf('\t') >= 0) tp = db_tabexpand(tp);
        out.push(tp);
    }
    return out;
}

// C ref: wintty.c tty_putstr() NHW_TEXT: compress_str() + line breaking for
// every putmixed()/putstr() line of a look_* list window.
async function wrap_text_lines(lines) {
    const { tty_putstr_text } = await import('./pager.js');
    const out = [];
    for (const l of lines) tty_putstr_text(out, l);
    return out;
}

// C ref: win/tty/wintty.c tty_display_nhwindow + process_text_window for the
// NHW_MENU data window (recorder build: H2344_BROKEN).  A menu window whose
// line count fits (< rows) is an overlay: offx = min(min(82, cols/2),
// cols - maxcol - 1) with maxcol = max(len)+1, each line drawn at offx+1 (a
// leading space occupies offx), and a single "--More--" at offx+1 on the row
// after the content.  A window with >= rows lines is forced full-screen
// (offx 0) and paged every rows-1 lines.  Reads the dismiss key(s) via nhgetch
// (each drawn state is a recorded frame), then redraws the map underneath.
let dbase_cuts = null;
register_process_static(() => { dbase_cuts = null; });
async function display_dbase_window(lines, forceFull = false) {
    // C ref: wintty.c tty_display_nhwindow() — a text window first pages an
    // unacknowledged topline (the farlook description) with --More--.
    await display_nhwindow_message();
    const disp = game.nhDisplay;
    const cols = disp?.cols || 80;
    const rows = disp?.rows || 24;

    let maxcol = 0;
    for (const l of lines) maxcol = Math.max(maxcol, l.length + 1);

    // tty_display_nhwindow(): `|| !iflags.menu_overlay` also forces offx 0.
    const fullscreen = forceFull || lines.length >= rows || !whatis_menu_overlay();
    let offx = fullscreen ? 0
        : Math.min(Math.min(82, Math.floor(cols / 2)), cols - maxcol - 1);
    if (offx < 0) offx = 0;
    const textCol = offx === 0 ? 0 : offx + 1;

    const perPage = rows - 1; // content rows; the morestr sits on the last row
    // Split into pages (only ever >1 in the forced full-screen case).
    const pages = [];
    for (let p = 0; p < lines.length; p += perPage) pages.push(lines.slice(p, p + perPage));

    for (let pi = 0; pi < pages.length; pi++) {
        const page = pages[pi];
        if (offx === 0) {
            // Full-screen: clear the whole grid, then the content at col 0.
            for (let r = 0; r < rows; r++)
                for (let c = 0; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
        } else {
            // Overlay: only blank the window's column band on the content rows
            // and the morestr row (the map shows through to the left of offx).
            for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0); // topl
        }
        for (let r = 0; r < page.length; r++) {
            if (offx !== 0) for (let c = offx; c < cols; c++) disp.setCell(c, r, ' ', NO_COLOR, 0);
            // C: `++ttyDisplay->curx < cols` never writes the last column
            if (page[r]) disp.putstr(textCol, r, textwin_line(page[r]).slice(0, cols - 1 - textCol), NO_COLOR, 0);
        }
        // C ref: process_text_window() ends with tty_curs(BASE_WINDOW, offx+1, NHW_TEXT ? rows-1 : n): an NHW_MENU
        // data window (checkfile) puts its last --More-- on the row after the page content, not on row 23.
        const moreRow = offx === 0 && forceFull ? rows - 1 : page.length;
        if (offx !== 0) for (let c = offx; c < cols; c++) disp.setCell(c, moreRow, ' ', NO_COLOR, 0);
        // C ref: wintty.c process_menu_window -> dmore(): the full-screen NHW_MENU
        // page's "--More--" sits one column right of its col-0 text (the same
        // textCol = offx + 1 rule as the overlay, which already shifts the text).
        const moreCol = (offx === 0 && !forceFull) ? 1 : textCol;
        disp.putstr(moreCol, moreRow, '--More--', NO_COLOR, 0);
        if (dbase_cuts && offx !== 0)
            apply_status_cuts(disp, { col: offx, lastRow: moreRow }, dbase_cuts);
        disp.setCursor(moreCol + '--More--'.length, moreRow);
        // xwaitforspace(quitchars): any of space/return/ESC dismisses the page;
        // ESC cancels the rest (breaks out).  Each redraw is a recorded frame.
        let dismissed = false;
        while (!dismissed) {
            const k = await nhgetch();
            if (xwaitforspace_quit(k)) {          // ESC also leaves dismiss_more == 1 (^A then dismisses)
                if (k === 27) pi = pages.length;  // ESC: cancel all
                dismissed = true;
            }
            // other keys ring the bell in C; reloop without redraw.
        }
    }
    // Restore the map/status underneath the dismissed window.
    game._pending_message = '';
    game._toplin = 0;
    // C ref: wintty.c erase_menu_or_text(): a full-screen window (offx == 0,
    // always so for NHW_TEXT) is torn down with docrt(), which re-sights every
    // square (a remembered engraving since wiped out shows as plain floor).
    if (offx === 0) await docrt();
    // docorner(offx, maxrow + 1): cl_end() from screen column offx - 1 blanks
    // what a UTF8 symbol (which writes nothing) left there.
    else forget_nul_cells(offx - 1, pages[pages.length - 1].length);
    await flush_screen(1);
}

// C ref: pager.c checkfile() — derive the data.base lookup keys (base name and
// alternate) from the queried string.  Returns { dbase_str, alt } or null when
// the simplified name is empty.  Shared by checkfile() and ia_checkfile().
function db_lookup_keys(inp) {
    if (inp == null) return null;
    let dbase_str = String(inp).toLowerCase();

    // strip a leading "interior of "
    if (dbase_str.startsWith('interior of ')) dbase_str = dbase_str.slice(12);
    // article / count prefix
    if (dbase_str.startsWith('a ')) dbase_str = dbase_str.slice(2);
    else if (dbase_str.startsWith('an ')) dbase_str = dbase_str.slice(3);
    else if (dbase_str.startsWith('the ')) dbase_str = dbase_str.slice(4);
    else if (dbase_str.startsWith('some ')) dbase_str = dbase_str.slice(5);
    else if (/^\d/.test(dbase_str)) {
        dbase_str = dbase_str.replace(/^\d+/, '');
        if (dbase_str[0] === ' ') dbase_str = dbase_str.slice(1);
    }
    if (dbase_str.startsWith('pair of ')) dbase_str = dbase_str.slice(8);
    if (dbase_str.startsWith('tame ')) dbase_str = dbase_str.slice(5);
    else if (dbase_str.startsWith('peaceful ')) dbase_str = dbase_str.slice(9);
    if (dbase_str.startsWith('invisible ')) dbase_str = dbase_str.slice(10);
    if (dbase_str.startsWith('saddled ')) dbase_str = dbase_str.slice(8);
    if (dbase_str.startsWith('blessed ')) dbase_str = dbase_str.slice(8);
    else if (dbase_str.startsWith('uncursed ')) dbase_str = dbase_str.slice(9);
    else if (dbase_str.startsWith('cursed ')) dbase_str = dbase_str.slice(7);
    if (dbase_str.startsWith('empty ')) dbase_str = dbase_str.slice(6);
    if (dbase_str.startsWith('partly used ')) dbase_str = dbase_str.slice(12);
    else if (dbase_str.startsWith('partly eaten ')) dbase_str = dbase_str.slice(13);
    if (dbase_str.startsWith('statue of ')) dbase_str = dbase_str.slice(0, 6);
    else if (dbase_str.startsWith('figurine of ')) dbase_str = dbase_str.slice(0, 8);
    // enchantment prefix "+0 "/"-1 "
    if (dbase_str && '+-'.includes(dbase_str[0]) && /\d/.test(dbase_str[1] || '')) {
        dbase_str = dbase_str.slice(1).replace(/^\d+/, '');
        if (dbase_str[0] === ' ') dbase_str = dbase_str.slice(1);
    }
    if (dbase_str.startsWith('moist towel')) dbase_str = 'wet' + dbase_str.slice(5);

    if (!dbase_str) return null;

    // offset of dbase_str inside C's newstr[] (only front prefixes stripped)
    const dbase_off = String(inp).length - dbase_str.length;
    // "named"/"called"/", " -> truncate to base name; the tail becomes 'alt'.
    // C ref: pager.c:961 `if (ep && ep > dbase_str) *ep = '\0'` — a separator
    // at the very start (a typed ", foo") leaves the name whole.
    let alt = null;
    let ep = dbase_str.indexOf(' named ');
    if (ep >= 0) {
        alt = dbase_str.slice(ep + 7);
        const ap = dbase_str.indexOf(' called ');
        if (ap >= 0 && ap < ep) ep = ap;
    } else if ((ep = dbase_str.indexOf(' called ')) >= 0) {
        alt = dbase_str.slice(ep + 8);
    } else {
        ep = dbase_str.indexOf(', ');
    }
    if (ep > 0) dbase_str = dbase_str.slice(0, ep);
    // strip article from alt
    if (alt) {
        if (alt.startsWith('a ')) alt = alt.slice(2);
        else if (alt.startsWith('an ')) alt = alt.slice(3);
        else if (alt.startsWith('the ')) alt = alt.slice(4);
    }
    // remove " (...)" charge/quantity from base and alt
    let par = dbase_str.indexOf(' (');
    if (par > 0) dbase_str = dbase_str.slice(0, par);
    if (alt) { par = alt.indexOf(' ('); if (par > 0) alt = alt.slice(0, par); }

    // C ref: pager.c:981 — the hero's fruit name looks up obj_descr[SLIME_MOLD]
    // .oc_name, which options.c initoptions_finish() renamed to "fruit".
    // strcpy(newstr, ...) also overwrites the head of dbase_str, which points
    // into newstr: from the start of the buffer it now reads "fruit" as well.
    if (!alt && fruit_from_name(dbase_str, true, null)) {
        alt = 'fruit';
        if (dbase_off < 6) dbase_str = alt.slice(dbase_off);
    }
    if (!alt) alt = db_makesingular(dbase_str);
    if (!dbase_str) return null;
    return { dbase_str, alt };
}

// C ref: pager.c ia_checkfile() — does the itemactions menu's '/' lookup have
// a data.base entry for this (singular xname) object name?  checkfile() with
// chkfilIaCheck|chkfilDontAsk returns as soon as an entry is found.
export function ia_checkfile_name(inp) {
    const keys = db_lookup_keys(inp);
    if (!keys) return false;
    const { dbase_str, alt } = keys;
    if (alt !== dbase_str && db_find_entry(alt)) return true;
    return !!db_find_entry(dbase_str);
}

// C ref: pager.c checkfile(). Returns true when a database entry is found.
export async function checkfile(inp, chkflags) {
    const user_typed_name = (chkflags & 1) !== 0;   // chkfilUsrTyped
    const without_asking = (chkflags & 2) !== 0;

    const keys = db_lookup_keys(inp);
    if (!keys) return false;
    const { dbase_str, alt } = keys;
    let res = false;
    let pass1offset = null;
    let pass1found = false;
    const startPass = (alt === dbase_str) ? 0 : 1;
    for (let pass = startPass; pass >= 0; pass--) {
        const target = (pass === 1) ? alt : dbase_str;
        const hit = target ? db_find_entry(target) : null;
        if (hit) {
            const fseekoffset = hit.off;
            if (pass === 1) { pass1offset = fseekoffset; pass1found = true; }
            else if (fseekoffset === pass1offset) break; // same entry as pass 1
            res = true;
            if (without_asking
                || await y_n(`More info about "${target}"?`, 'yn\x1b', 'n') === 'y') {
                const shown = db_process_lines(hit.lines);
                await display_dbase_window(shown);
            }
        } else if (user_typed_name && pass === 0 && !pass1found) {
            game._pending_message = note_topl('You don\'t have any information on those things.');
            game._toplin = 1;
        }
    }
    return res;
}

// C ref: pager.c:2078 look_traps(nearby) (+ look_region_nearby()) — list the
// seen/remembered traps in the look region (nearby => a BOLT_LIM box around the
// hero, else the whole level) as an NHW_TEXT window, or print "No traps seen or
// remembered[ nearby]." when none.  A trap whose glyph is covered by something
// else (the hero, an object, a monster) gets ", obscured by <coverglyph>".
async function do_look_traps(nearby) {
    const u = game.u;
    const BOLT_LIM = 8;
    const lo_y = nearby ? Math.max(u.uy - BOLT_LIM, 0) : 0;
    const lo_x = nearby ? Math.max(u.ux - BOLT_LIM, 1) : 1;
    const hi_y = nearby ? Math.min(u.uy + BOLT_LIM, ROWNO - 1) : ROWNO - 1;
    const hi_x = nearby ? Math.min(u.ux + BOLT_LIM, COLNO - 1) : COLNO - 1;
    const { trap_description } = await import('./pager.js');
    const { trapname, t_at } = await import('./trap.js');
    const lines = [];
    let count = 0;
    for (let y = lo_y; y <= hi_y; y++) {
        for (let x = lo_x; x <= hi_x; x++) {
            const t = t_at(x, y);
            if (!t || !t.tseen) continue;
            const loc = game.level?.at(x, y);
            const tg = trap_glyph(t);
            // The displayed symbol; the hero (not stored in the map memory) is
            // drawn as '@' or the polyform's class letter.
            const cover = (x === u.ux && y === u.uy && canspotself()) ? hero_drawn_char()
                : (loc && loc.disp_ch)
                    ? (loc.disp_decgfx ? (DEC_TO_UNICODE[loc.disp_ch] || loc.disp_ch) : loc.disp_ch)
                    : ' ';
            let lookbuf;
            if (cover === tg.ch) {
                lookbuf = trap_description(t.ttyp, x, y);
            } else {
                lookbuf = `${trapname(t.ttyp, false)}, obscured by ${cover}`;
            }
            ++count;
            if (count === 1) {
                lines.push(upstart(`${nearby ? 'nearby ' : ''}seen or remembered traps${nearby ? '' : ' on this level'}:`));
                lines.push('    '); // Qt fixed-width separator
            }
            // cmode GPCOORDS_MAP: "%8s  " + glyph + two spaces + description
            lines.push(`${look_coord_prefix(x, y, look_cmode(), false)}${tg.ch}  ${lookbuf}`);
        }
    }
    if (count)
        await display_dbase_window(await wrap_text_lines(lines), /*forceFull=*/true);
    else
        await pline(`No traps seen or remembered${nearby ? ' nearby' : ''}.`);
}

// C ref: pager.c look_engrs() — list seen/remembered engravings in the look
// region as a full-screen NHW_TEXT window (or the "No engravings..." message
// when none).  Each line is: "%8s  <sym> <text>" where <sym> is the engraving
// glyph ('`') and <text> comes from add_quoted_engraving() + the strsubst
// cleanup.  When the engraving cell is covered (hero/monster/object on top) the
// engraving isn't "shown", so ", obscured by <coverglyph>" is appended.
async function look_engrs(nearby) {
    const { engr_at } = await import('./engrave.js');
    const u = game.u;
    const BOLT_LIM = 8;
    const lo_y = nearby ? Math.max(u.uy - BOLT_LIM, 0) : 0;
    const lo_x = nearby ? Math.max(u.ux - BOLT_LIM, 1) : 1;
    const hi_y = nearby ? Math.min(u.uy + BOLT_LIM, ROWNO - 1) : ROWNO - 1;
    const hi_x = nearby ? Math.min(u.ux + BOLT_LIM, COLNO - 1) : COLNO - 1;

    const lines = [];
    let count = 0;
    for (let y = lo_y; y <= hi_y; y++) {
        for (let x = lo_x; x <= hi_x; x++) {
            const loc = game.level?.at(x, y);
            if (!loc || !loc.seenv) continue;
            const e = engr_at(x, y);
            if (!e) continue;
            // C ref: pager.c look_engrs() — " (grave"/" (engraving" +
            // add_quoted_engraving(), then strsubst to drop the paren.
            const isHeadstone = (game.lastseentyp?.[x]?.[y]) === GRAVE;
            let full = isHeadstone ? ' (grave' : ' (engraving';
            if (e.eread)
                full += ` with ${isHeadstone ? 'headstone reading' : 'remembered text'}: "${e.rememberedText}"`;
            else
                full += ` ${isHeadstone ? 'whose headstone' : 'that'} you haven't read`;
            if (isHeadstone) {
                full = full.replace('(grave with ', '').replace('(grave whose ', '');
            } else {
                full = full.replace('(engraving with ', '');
                full = full.replace('(engraving ', 'engraving ');
            }
            // Determine whether the engraving glyph is what is actually shown,
            // or something covers it.  The hero (drawn as an overlay, not in the
            // map memory) covers when standing on the cell; otherwise the map
            // memory's display char is the top glyph.
            let coverChar, coverDropped = false;
            if (x === u.ux && y === u.uy && canspotself()) {
                coverChar = hero_drawn_char(); // the hero's displayed symbol ('@', or the polyform's class letter)
            } else {
                // The encglyph() escape is decoded by tty's text window into the
                // raw DECgraphics byte (high bit set), which the terminal drops:
                // recorded C screens show nothing after "obscured by".
                coverChar = loc.disp_decgfx ? (DEC_TO_UNICODE[loc.disp_ch] || loc.disp_ch)
                                            : loc.disp_ch;
                coverDropped = !!loc.disp_decgfx && !!DEC_TO_UNICODE[loc.disp_ch];
            }
            // C: shown iff the glyph is an engraving cmap or S_grave.
            const graveCh = terrain_glyph({ typ: GRAVE }, x, y)?.ch;
            // C ref: engraving_to_defsym(e) — S_engrcorr ('#') on a corridor,
            // S_engroom ('`') elsewhere.
            const eg = engraving_glyph(loc);
            const engrCh = eg.dec ? (DEC_TO_UNICODE[eg.ch] || eg.ch) : eg.ch;
            const shown = (coverChar === engrCh) || (isHeadstone && coverChar === graveCh);
            const symCh = isHeadstone ? graveCh : engrCh;
            /* engraving or grave covered by object(s); kept separate from
               the text so that truncating it can't cut the encoded glyph */
            const obsc = !shown ? `, obscured by ${coverDropped ? '' : coverChar}` : '';
            count++;
            if (count === 1) {
                lines.push(nearby ? 'Nearby seen or remembered engravings:'
                                  : 'Seen or remembered engravings on this level:');
                lines.push('    '); // Qt fixed-width separator (renders blank)
            }
            // pager.c look_engrs() clips before putmixed() decodes escapes.
            // Reserve encglyph plus a space (11) and any ", obscured by " + encglyph (24).
            const coords = look_coord_prefix(x, y, look_cmode(), false);
            const keep = BUFSZ - 1 - coords.length - 11 - (obsc ? 24 : 0);
            lines.push(coords + symCh + ' ' + decode_mixed(full.slice(0, keep) + obsc));
        }
    }
    if (count)
        await display_dbase_window(await wrap_text_lines(lines), /*forceFull=*/true);
    else
        await pline(`No engravings seen or remembered${nearby ? ' nearby' : ''}.`);
}

// C ref: pager.c look_all() — list monsters (do_mons) or objects (!do_mons) in
// the look region as a full-screen NHW_TEXT window.  The per-line prefix is
// "%8s  <sym>  " where the coord is the look_all form (a trailing space is
// appended for y<10 so the commas of <x,y> line up) and <sym> is the displayed
// glyph symbol (the hero is '@'; other monsters/objects use the map's shown
// character).  Empty region -> the "No monsters/objects..." message.
async function do_look_all(nearby, do_mons) {
    const u = game.u;
    const BOLT_LIM = 8;
    const lo_y = nearby ? Math.max(u.uy - BOLT_LIM, 0) : 0;
    const lo_x = nearby ? Math.max(u.ux - BOLT_LIM, 1) : 1;
    const hi_y = nearby ? Math.min(u.uy + BOLT_LIM, ROWNO - 1) : ROWNO - 1;
    const hi_x = nearby ? Math.min(u.ux + BOLT_LIM, COLNO - 1) : COLNO - 1;

    const lines = [];
    let count = 0;
    const cellSym = (loc) => (loc && loc.disp_ch)
        ? (loc.disp_decgfx ? (DEC_TO_UNICODE[loc.disp_ch] || loc.disp_ch) : loc.disp_ch)
        : ' ';
    for (let y = lo_y; y <= hi_y; y++) {
        for (let x = lo_x; x <= hi_x; x++) {
            const loc = game.level?.at(x, y);
            let lookbuf = '', sym = '';
            if (do_mons) {
                if (x === u.ux && y === u.uy && canspotself() && !loc?.disp_region) {
                    // canspotself: hero visible on their own square (an unseen
                    // hero's square shows terrain, so glyph_is_monster() fails).
                    lookbuf = self_lookat();
                    // encglyph(glyph_at(u.ux,u.uy)): the hero's displayed
                    // symbol ('&' while polymorphed into a vrock, not '@').
                    sym = (loc && loc.disp_ch) ? cellSym(loc) : '@';
                } else {
                    const mtmp = m_at(x, y);
                    // C: glyph_is_monster(glyph_at()) — a mimic posing as an
                    // object/furniture displays THAT glyph, so it is not listed
                    // here (the objects listing picks up object disguises), and
                    // a monster inside a visible gas cloud region shows the
                    // cloud's cmap glyph instead (display.c newsym).
                    if (mtmp && canspotmon(mtmp) && loc?.disp_monster
                        && (M_AP_TYPE(mtmp) === 0 || M_AP_TYPE(mtmp) === M_AP_MONSTER)) {
                        lookbuf = look_at_monster(mtmp, x, y, false).buf;
                        sym = cellSym(loc);
                    } else if (loc?.invisMon) {
                        // C ref: pager.c:2005 glyph_is_invisible -> invisexplain
                        lookbuf = 'remembered, unseen, creature';
                        sym = cellSym(loc);
                    } else if (loc?.disp_warning && def_warnsyms[Number(loc.disp_ch)]) {
                        // C ref: pager.c:2009 glyph_is_warning
                        lookbuf = def_warnsyms[Number(loc.disp_ch)].desc;
                        sym = cellSym(loc);
                    }
                }
            } else {
                // objects: count only cells whose DISPLAYED glyph is an object
                // (C: glyph_is_object(glyph_at)).  vobj_at finds any object on
                // the cell, but an out-of-sight/unremembered one isn't shown, so
                // require the cell's current symbol to equal the object glyph.
                const mimic = m_at(x, y);
                if (!(x === u.ux && y === u.uy) && mimic && shows_mimic_object(mimic, x, y)) {
                    // C: a mimic posing as an object draws that object's glyph,
                    // so glyph_is_object() holds and look_at_object() names the
                    // stand-in object_from_map() fabricates from the glyph.
                    lookbuf = look_at_object(x, y, { kind: 'object', obj: null,
                        otyp: mimic.mappearance | 0, x, y });
                    sym = cellSym(loc);
                } else if (!(x === u.ux && y === u.uy) && !(mimic && loc?.disp_monster)) {
                    // C tests glyph_at(): an UNSEEN monster (an unseen pet standing
                    // on a remembered chest) leaves the remembered object glyph.
                    const otmp = vobj_at(x, y);
                    if (otmp && !covers_objects(loc)) {
                        const og = object_glyph(otmp);
                        const ogch = og.dec ? (DEC_TO_UNICODE[og.ch] || og.ch) : og.ch;
                        // A random object glyph remembered while hallucinating
                        // (hallucotyp) is an object glyph all the same.
                        const rg = loc.remembered_glyph;
                        const remObjShown = !!(rg?.objotyp || rg?.hallucotyp)
                            && rg.ch === loc.disp_ch;
                        if (cellSym(loc) === ogch || remObjShown) {
                            // C look_at_object(): distant_name(otmp, dknown ?
                            // doname_with_price : doname_vague_quan) — NOT doname.
                            lookbuf = look_at_object_here(x, y, true) || '';
                            sym = cellSym(loc);
                        }
                    } else if (!otmp) {
                        // C glyph_at() is a remembered object glyph with no such
                        // object here any more: look_at_object() fabricates a
                        // stand-in via object_from_map() (pager.c:317 mksobj).
                        lookbuf = look_at_object_here(x, y, true) || '';
                        if (lookbuf) sym = cellSym(loc);
                    }
                }
            }
            if (lookbuf) {
                count++;
                if (count === 1) {
                    const which = do_mons ? 'monsters' : 'objects';
                    const cmode = look_cmode();
                    lines.push(nearby
                        ? `${upstart(which)} currently shown near ${cmode !== 'c'
                            ? coord_desc(u.ux, u.uy, '', cmode)
                            : !canspotself() ? 'your position' : 'you'}:`
                        : `All ${which} currently shown on the map:`);
                    lines.push('    '); // Qt fixed-width separator (renders blank)
                }
                lines.push(`${look_coord_prefix(x, y, look_cmode(), true)}${sym}  ${decode_mixed(lookbuf)}`);
            }
        }
    }
    if (count)
        await display_dbase_window(await wrap_text_lines(lines), /*forceFull=*/true);
    else
        await pline(`No ${do_mons ? 'monsters' : 'objects'} are currently shown ${nearby ? 'nearby' : 'on the map'}.`);
}

// C ref: pager.c do_look(mode=0) — the '/' whatis command.
export async function do_look_full() {
    const u = game.u;
    const WHAT = 'a monster, object or location';

    // 1. Present the whatis menu and read the PICK_ONE selection.  The tty
    //    PICK_ONE loop (wintty.c process_menu_window + xwaitforspace) lives in
    //    pager.js: a key that is neither a selector nor a menu command rings
    //    the bell and is re-read with the menu still displayed.
    // C ref: pager.c do_look() `if ((cmdq = cmdq_pop()) != 0) { if (cq.typ ==
    // CMDQ_KEY) i = cq.key; else cmdq_clear(CQ_CANNED); goto dowhatiscmd; }` --
    // a queued key answers the menu; any other queued entry leaves i = '\0'
    // (the `default:` arm returns ECMD_OK).
    const { cmdq_pop, cmdq_clear } = await import('./invent.js');
    const { CQ_CANNED, CQ_REPEAT, CMDQ_KEY } = await import('./const.js');
    const cq = cmdq_pop(game.in_doagain ? CQ_REPEAT : CQ_CANNED);
    let i;
    if (cq) {
        i = '\0';
        if (cq.typ === CMDQ_KEY)
            i = typeof cq.key === 'number' ? String.fromCharCode(cq.key) : cq.key;
        else cmdq_clear(CQ_CANNED);
    } else {
        const { whatis_menu_pick } = await import('./pager.js');
        const D = await import('./display.js');
        await D.page_topline_before_window();
        // C ref: windows.c select_menu() holds gb.bot_disabled through
        // tty_select_menu(), whose erase_menu_or_text() tears a full-screen
        // (offx == 0, !menu_overlay) menu down with docrt(): cls() blanks the
        // status window and its flush_screen(1) cannot repaint it.
        const old_bot_disabled = game.bot_disabled;
        game.bot_disabled = true;
        try {
            i = await whatis_menu_pick(render_whatis_menu);
            // Redraw the map under the dismissed menu before any prompt is shown.
            game._pending_message = '';
            game._toplin = 0;
            if (!whatis_menu_overlay()) await docrt();
            await flush_screen(1);
        } finally {
            game.bot_disabled = old_bot_disabled;
        }
        if (!whatis_menu_overlay() && !old_bot_disabled) {
            game._statusClsBlank = true;
            game.botlx = true;
            if (game.nhDisplay?.setCell) D.blank_status_rows(game.nhDisplay);
        }
    }

    if (i === 'y') i = '/';   // C: case 'y' falls through to case '/'

    if (i === '?') {
        // C do_look case '?': getlin("Specify what? (type the word)"), then
        // mungspaces; an empty/ESC reply cancels.  A multi-character reply is a
        // "complete string" -> checkfile(out_str, chkfilUsrTyped|chkfilDontAsk)
        // which shows the data.base entry directly (no y/n gate).  A single
        // character would fall through to the by-symbol farlook, which the
        // recorded session never does; treat it as a cancel for now.
        const { hooked_tty_getlin } = await import('./extcmd-handlers.js');
        let out_str = await hooked_tty_getlin('Specify what? (type the word)', null);
        if (out_str !== ' ') out_str = out_str.replace(/\s+/g, ' ').replace(/^ | $/g, '');
        if (out_str === '' || out_str[0] === '\x1b') { game.context.move = 0; return; }
        if (out_str.length > 1) {
            await checkfile(out_str, 1 | 2 /* chkfilUsrTyped|chkfilDontAsk */);
            game.context.move = 0;
            return;
        }
        // C ref: pager.c do_look() — a single character is looked up by symbol
        // (do_screen_description with looked=FALSE), then checkfile() offers
        // the data.base entry when flags.help is on (pager.c:1942).
        const text = { s: '' }, firstmatch = { s: '' };
        const found = do_screen_description({ x: 0, y: 0 }, false, out_str, text, firstmatch, {});
        if (found) {
            game._pending_message = text.s;
            game._toplin = 1;        // NEED_MORE
            game._yn_need_more = true;
            if (found === 1 && game.flags?.help !== false) await checkfile(firstmatch.s, 0);
            game._yn_need_more = false;
        } else {
            await update_topl("I've never heard of such things.");
        }
        game.context.move = 0;
        return;
    }

    if (i === 'i') {
        // C do_look case 'i': invlet = display_inventory(NULL, TRUE); if a real
        // item was picked, checkfile(singular(obj, xname), UsrTyped|DontAsk).
        const nm = await whatis_pick_inventory();
        if (nm) {
            // The picked-item menu is dismissed; redraw the map before the
            // data.base overlay so it shows through to the left of the window.
            const cuts = status_cuts_snapshot();
            // C ref: windows.c select_menu() holds gb.bot_disabled while
            // tty_select_menu() dismisses the full-screen menu: docrt() +
            // flush_screen(1) redraw the map but bot() is a no-op, so the status
            // rows stay blank (disp.botlx pending) under the data.base window.
            const old_bot_disabled = game.bot_disabled;
            game.bot_disabled = true;
            try { await flush_screen(1); } finally { game.bot_disabled = old_bot_disabled; }
            dbase_cuts = cuts;
            try {
                await checkfile(nm, 1 | 2);
            } finally {
                dbase_cuts = null;
            }
        }
        game.context.move = 0;
        return;
    }

    if (i === 't' || i === 'T') {
        // C do_look case 't'/'T' -> look_traps(nearby).
        await do_look_traps(i === 't');
        game.context.move = 0;
        return;
    }

    if (i === 'm' || i === 'M') {
        // C do_look case 'm'/'M' -> look_all(nearby, do_mons=TRUE).
        await do_look_all(i === 'm', true);
        game.context.move = 0;
        return;
    }

    if (i === 'o' || i === 'O') {
        // C do_look case 'o'/'O' -> look_all(nearby, do_mons=FALSE).
        await do_look_all(i === 'o', false);
        game.context.move = 0;
        return;
    }

    if (i === 'e' || i === 'E') {
        // C do_look case 'e'/'E' -> look_engrs(nearby).
        await look_engrs(i === 'e');
        game.context.move = 0;
        return;
    }

    if (i !== '/') {
        // Other sub-modes (inventory/symbol/monster/object listings) are not
        // modelled yet; cancel cleanly with no time passing.
        game.context.move = 0;
        return;
    }

    // 2. '/' => from_screen; cc starts on the hero and persists across the
    //    do-while loop (C passes &cc to getpos by reference, so each pass
    //    resumes where the previous one left off).  flags.verbose (default on)
    //    => "Please move the cursor to <what>." then the verbose getpos loop.
    //    The do-while loops for LOOK_TRADITIONAL ('.') until ESC.
    let cx = u.ux, cy = u.uy;
    // C ref: pager.c:1892/1961 — do_look snapshots flags.verbose and restores
    // it on the way out, so the "only print long question once" clear at :1911
    // lasts for this command's repeat loop only.  Modelled as a local.
    let verbose = game.flags?.verbose !== false;
    for (;;) {
        if (verbose) {
            // C do_look:1903 pline("Please move the cursor to %s.") — NEED_MORE;
            // getpos's tip/verbose handling fires its --More-- frame.
            await update_topl(`Please move the cursor to ${WHAT}.`);
        } else {
            // Route through update_topl so any pending description (NEED_MORE
            // from a found>1 pick) gets its --More-- frame before this prompt
            // replaces it.
            await update_topl(`Pick ${WHAT}.`);
            await flush_screen(1);
            curs_map(cx, cy);
        }

        const cc = await getpos(WHAT, cx, cy, null, /*force=*/false,
                                /*verbose=*/verbose);
        if (!cc) break; // ESC -> exit the do-while loop
        verbose = false;              // pager.c:1911 flags.verbose = FALSE
        cx = cc.x; cy = cc.y;

        // do_screen_description on the picked square.  putmixed leaves the
        // top line NEED_MORE; the data-file query (when the key exists in
        // data.base) fires its own --More-- via y_n.  Otherwise the NEED_MORE
        // line is flushed with --More-- by the next loop's "Pick..." or exit.
        const { text, firstmatch, cell } = look_pick_description(cc.x, cc.y);
        note_dec_prefix_msg(cell);
        // C ref: pager.c:1919 putmixed(WIN_MESSAGE, ...) -> update_topl(): a
        // description that wraps onto a second row blocks on its own --More--
        // right here (redotoplin()), and an ESC there sets WIN_STOP, which
        // suppresses the next loop pass's "Pick ..." line.
        if (topl_rows(text).length > 1) {
            game._toplin = 0;
            game._pending_message = '';
            await putstr_message(text);
        } else {
            // C ref: topl.c update_topl() remember_topl()s the old top line and
            // makes this one gt.toplines, which the "More info about" y_n()
            // (or the next message) then saves in the ^P ring.  putmixed()
            // bypasses vpline(), so gp.prevmsg and last_msg are untouched.
            remember_topl();
            note_topl_cells(text, 0);
            game._toplines = text;
            game._pending_message = text;
            game._toplin = 1;        // NEED_MORE
            game._yn_need_more = true;
        }
        // C ref: pager.c:1941 — LOOK_QUICK (',') and LOOK_ONCE (';') skip the
        // data.base query; LOOK_VERBOSE (':') shows it without asking, and the
        // others ask only when flags.help is on.
        const ans = cc.pick | 0;
        const prompted = (ans === 1 || ans === 2 || (ans !== 3 && game.flags?.help === false)) ? false
            : await checkfile(firstmatch, ans === 3 ? 2 : 0);
        // C ref: pager.c do_look() `if (supplemental_pm) do_supplemental_info(
        // supplemental_name, supplemental_pm, ans == LOOK_VERBOSE)` -- the orctown
        // marauder blurb; supplemental_pm is lookat()'s pm for a farlooked monster,
        // supplemental_name the " called <name>" tail checkfile() copies out.
        if (ans !== 1 && ans !== 2) {
            const smtmp = m_at(cc.x, cc.y);
            const ci = String(firstmatch || '').toLowerCase().indexOf(' called ');
            if (smtmp && smtmp.data && canspotmon(smtmp) && ci >= 0) {
                const { do_supplemental_info } = await import('./pager.js');
                await do_supplemental_info(String(firstmatch).slice(ci + 8), smtmp.data, ans === 3);
            }
        }
        game._yn_need_more = false;
        if (prompted) {
            game._pending_message = '';
            game._toplin = 0;
        }
        // found>1: leave NEED_MORE pending for the next "Pick..."/exit to flush.
        // C do-while continues for LOOK_TRADITIONAL; the loop top reprompts.
        // `ans != LOOK_ONCE` ends it after a ';' pick.
        if (ans === 2) break;
    }

    // C ref: pager.c do_look() end — after the do-while breaks (ans<0, i.e.
    // ESC or getpos's own !force "Done." quit) it only restores flags.verbose
    // and returns; it never touches the message window itself.  getpos()
    // already left the right thing on the top line: ESC's own branch cleared
    // it (msg_given was TRUE there, so C's exitgetpos clear_nhwindow ran),
    // while the "Done." quit set msg_given=FALSE specifically to SUPPRESS
    // that clear, so "Done." is meant to persist as the visible message here.
    // Clearing it unconditionally (as this used to) wiped "Done." before the
    // next screen render ever showed it.
    game.context.move = 0;
}

export { getpos_tip, getpos, getpos_render, jump_landing, is_valid_jump_pos, get_valid_jump_position, jump_hilite_first_cursor, distu };

// ═════════════════════════════════════════════════════════════════════════════
// hack.c completeness block — INERT.
//
// Nothing above this line calls anything below it.  These are hack.c functions
// the port had no JS home for, added with C's names, control flow and RNG order
// so a future caller can wire them up without re-deriving them.  Wiring is
// deliberately left undone: js/cmd.js owns domove()/moverock() and js/allmain.js
// owns the moveloop, and both already have their own inline equivalents of the
// hack.c functions that were NOT added here.
// ═════════════════════════════════════════════════════════════════════════════

// ── shared local helpers ────────────────────────────────────────────────────

// C ref: do_name.h YMonnam(mtmp) — upstart(y_monnam(mtmp)).
function YMonnam(mtmp) { return upstart(y_monnam(mtmp)); }
// C ref: mondata.h type_is_pname(ptr).  Private at js/do_name.js:57.
function type_is_pname(ptr) { return (mflags2_of(ptr) & M2_PNAME) !== 0; }

// ── hack.c:73-95  the `anything` union constructors ─────────────────────────

// C ref: hack.c:71 gt.tmp_anything — all four *_to_any() builders return a
// pointer to ONE static, so two results ALIAS: f(long_to_any(1), long_to_any(2))
// passes the same pointer twice, both reading 2.  Modelled as one shared object.
// obj_to_any() is not repeated here: js/timeout.js:563 _obj_to_any() already has
// the faithful union form.  (js/invent.js:780 also defines one, but as the
// identity function, in that file's block of private no-op stubs; it has no
// callers, so it is not a live menu-identifier producer.)
const tmp_anything = {
    a_void: null, a_obj: null, a_monst: null, a_char: 0, a_schar: 0,
    a_uchar: 0, a_ushort: 0, a_int: 0, a_uint: 0, a_long: 0, a_ulong: 0,
    a_iflags: 0,
};

// C ref: decl.c cg.zeroany.
function zeroany_tmp() {
    for (const k of Object.keys(tmp_anything)) tmp_anything[k] = 0;
    tmp_anything.a_void = null;
    tmp_anything.a_obj = null;
    tmp_anything.a_monst = null;
    return tmp_anything;
}

// C's `anything` is a UNION, so writing a_uint/a_long/a_monst also makes a_void
// read non-NULL — and non-NULL a_void is wintty.c tty_add_menu()'s
// selectability marker (cf. js/coloratt.js:79-83, which models the same thing).
// C ref: hack.c:73 uint_to_any(ui).
export function uint_to_any(ui) {
    const any = zeroany_tmp();
    any.a_uint = ui;
    any.a_void = ui;
    return any;
}

// C ref: hack.c:81 long_to_any(lng).
export function long_to_any(lng) {
    const any = zeroany_tmp();
    any.a_long = lng;
    any.a_void = lng;
    return any;
}

// C ref: hack.c:89 monst_to_any(mtmp).
export function monst_to_any(mtmp) {
    const any = zeroany_tmp();
    any.a_monst = mtmp;
    any.a_void = mtmp;
    return any;
}

// ── hack.c:247-333  moverock() message + teardown helpers ───────────────────
// (moverock_core() itself is already implemented inline as moverock() in
//  js/cmd.js:3789ff, so it is not duplicated here.)

// C ref: hack.c:247 cannot_push_msg(otmp, sx, sy) — the boulder-won't-budge
// line, after cannot_push() has decided the hero can't get past it either.
export async function cannot_push_msg(otmp, sx, sy) {
    const u = game.u;
    const what = the(xname(otmp));

    if (u.usteed)
        await pline(`${YMonnam(u.usteed)} tries to move ${what}, but cannot.`);
    else
        await pline(`You try to move ${what}, but in vain.`);
    if (Blind())
        feel_location(sx, sy);
}

// C ref: hack.c:315 rock_disappear_msg(otmp) — a pushed boulder that the
// destination square swallows (pit, hole, water, trapdoor).
export async function rock_disappear_msg(otmp) {
    const u = game.u;
    const what = the(xname(otmp));

    if (u.usteed)
        await pline(`${YMonnam(u.usteed)} pushes ${what} and suddenly it disappears!`);
    else
        await pline(`You push ${what} and suddenly it disappears!`);
}

// C ref: hack.c:327 moverock_done(sx, sy) — undo the next_boulder chaining that
// moverock_core() set up for its "boulder behind a boulder" xname(), so the pile
// reads as plain "boulder" again.  C walks svl.level.objects[sx][sy]'s nexthere
// chain; the port keeps one flat object list keyed by ox/oy/where.
export function moverock_done(sx, sy) {
    for (const otmp of game.level?.objects || []) {
        if (otmp.ox === sx && otmp.oy === sy
            && (otmp.where === OBJ_FLOOR)
            && otmp.otyp === BOULDER)
            otmp.next_boulder = 0;
    }
}

// ── hack.c:1708-1783  the a11y "you notice a monster" announcements ──────────

// C ref: hack.c:1735 notice_mons_cmp() — qsort comparator putting the nearest
// monster first.  C's qsort is unstable; Array.prototype.sort has been stable
// since ES2019, so equal distances keep list order here.
export function notice_mons_cmp(m1, m2) {
    return distu(m1.mx, m1.my) - distu(m2.mx, m2.my);
}

// C ref: display.c set_msg_xy(x, y) — remembers which square the next message
// is about.  js/display.js's live pline() reads game.a11y.msg_loc (and always
// resets it) to prefix a message with a direction string when a11y.accessiblemsg
// is set; #lookaround (js/cmd.js) is the other writer.
export function set_msg_xy(x, y, origin) {
    (game.a11y || (game.a11y = {})).msg_loc = { x, y, origin };
}

// C ref: hack.c:1708 notice_mon(mtmp) — announce a newly spotted monster once,
// and forget it again when it stops being spottable.  Gated on the
// `spot_monsters` boolean rc option (optlist.h:706-708: &a11y.mon_notices) —
// js/options.js's set_boolean() has no special case for it, so it falls
// through to `result.flags.spot_monsters` (the generic default: branch) and
// game.a11y.mon_notices is never written by anything.  Read the option from
// where it actually lands rather than introducing a whole a11y namespace.
export function notice_mon_text(mtmp) {
    const a11y = game.a11y || {};
    let text = null;

    if (game.flags?.spot_monsters && !a11y.mon_notices_blocked) {
        const spot = canspotmon(mtmp)
            && !(is_hider_flag(mtmp.data)
                 && (mtmp.mundetected
                     || M_AP_TYPE(mtmp) === M_AP_FURNITURE
                     || M_AP_TYPE(mtmp) === M_AP_OBJECT));

        if (spot && !mtmp.mspotted && !DEADMONSTER(mtmp)) {
            mtmp.mspotted = true;
            const nam = x_monnam(mtmp,
                                 (mtmp.mtame && !Hallucination_u()) ? ARTICLE_YOUR /* 228576628 */
                                 : (!has_mgivenname(mtmp)
                                    && !type_is_pname(mtmp.data)) ? ARTICLE_A
                                 : ARTICLE_NONE,
                                 (mtmp.mpeaceful && !mtmp.mtame) ? 'peaceful' : null,
                                 has_mgivenname(mtmp) ? SUPPRESS_SADDLE : 0, false);
            text = `You ${canseemon_shared(mtmp) ? 'see' : 'notice'} ${nam}.`;
        } else if (!spot) {
            mtmp.mspotted = false;
        }
    }
    return text;
}

export async function notice_mon(mtmp) {
    const text = notice_mon_text(mtmp);
    if (text === null) return;
    set_msg_xy(mtmp.mx, mtmp.my);
    // C ref: pline.c pline() leaves toplin==NEED_MORE, so a second
    // notice printed in the same batch (notice_all_mons() iterates
    // every newly-spottable monster) appends to the first with two
    // spaces instead of replacing it ("You see your little dog.  You
    // see a lichen."), matching update_topl()'s port of that
    // accumulation — see [[pline-vs-update-topl-trap]].
    await update_topl(text);
}

// C ref: flag.h notice_mon_off()/notice_mon_on() — nestable block on the
// a11y monster notices (a11y.mon_notices_blocked is a counter).
export function notice_mon_off() {
    const a11y = game.a11y || (game.a11y = {});
    a11y.mon_notices_blocked = (a11y.mon_notices_blocked || 0) + 1;
}
export function notice_mon_on() {
    const a11y = game.a11y || (game.a11y = {});
    if ((a11y.mon_notices_blocked = (a11y.mon_notices_blocked || 0) - 1) < 0)
        a11y.mon_notices_blocked = 0;
}

// C ref: vision.c vision_recalc() tail `notice_all_mons(TRUE)`.  vision_recalc()
// is synchronous in this port but notice_mon() prints, so the two passes of
// notice_all_mons() run here (they decide which monsters get announced and
// reset mspotted) and the announcements are queued in game._noticeQueue.  The
// queue is drained, in order, before the next topline message (pline /
// update_topl) and before the next key read (input.js nhgetch), which is where
// C's message would already have been printed relative to every observer.
// docrt() runs vision_recalc(2) (nothing spottable, so every mspotted resets)
// then vision_recalc(0), which is why a full redraw re-announces monsters.
export function notice_all_mons_queue(reset) {
    const a11y = game.a11y || {};
    if (!(game.flags?.spot_monsters && !a11y.mon_notices_blocked))
        return;
    /* the level array is creation order, C's fmon chain is newest-first; the
       distance sort below is stable, so equal distances keep fmon order */
    const fmon = (game.level?.monsters || []).slice().reverse();
    let cnt = 0;
    for (const mtmp of fmon) {
        if (DEADMONSTER(mtmp)) continue;
        if (canspotmon(mtmp)) cnt++;
        else if (reset) mtmp.mspotted = false;
    }
    if (!cnt) return;
    const arr = [];
    for (const mtmp of fmon) {
        if (DEADMONSTER(mtmp)) continue;
        if (!canspotmon(mtmp)) mtmp.mspotted = false;
        else if (arr.length < cnt) arr.push(mtmp);
    }
    if (!arr.length) return;
    arr.sort(notice_mons_cmp);
    // notice_mon()'s decision (and its mspotted update) is made NOW, while the
    // monster is still in sight; only the printing is deferred.
    for (const mtmp of arr) {
        const text = notice_mon_text(mtmp);
        if (text !== null)
            (game._noticeQueue || (game._noticeQueue = [])).push({
                text, x: mtmp.mx, y: mtmp.my, origin: { ux: game.u.ux, uy: game.u.uy },
            });
    }
}

export async function flush_notice_queue(render = false) {
    const q = game._noticeQueue;
    if (!q || !q.length || game._noticeFlushing) return;
    game._noticeQueue = [];
    game._noticeFlushing = true;
    try {
        const a11y = game.a11y || (game.a11y = {});
        const lag = game._lagLog || [];
        game._lagLog = [];
        let qi = -1;
        for (const { text, x, y, a11y: force, origin } of q) {
            qi++;
            // C ref: display.c:2066-2069 -> pline.c:180: coord_desc() runs
            // inside show_glyph(), before any subsequent hero movement.
            set_msg_xy(x, y, origin);
            /* cells newsym()ed after this announcement was queued are not on
               screen yet when C's pline() pages it */
            const undo = lag.filter((e) => e.qlen > qi);
            for (let k = undo.length - 1; k >= 0; k--) applyDisp(undo[k].loc, undo[k].before);
            /* show_glyph(): tmp_accessiblemsg = a11y.accessiblemsg;
               a11y.accessiblemsg = TRUE; pline_xy(); restore */
            const tmp_accessiblemsg = a11y.accessiblemsg;
            if (force) a11y.accessiblemsg = true;
            await update_topl(text);
            if (force) a11y.accessiblemsg = tmp_accessiblemsg;
            for (const e of undo) applyDisp(e.loc, e.after);
        }
        // The caller is about to read a key: paint what was just printed.
        if (render) await flush_screen(1);
    } finally {
        game._noticeFlushing = false;
    }
}
hooks.noticeQueue = notice_all_mons_queue;
hooks.flushNotices = flush_notice_queue;

// C ref: hack.c:1744 notice_all_mons(reset) — announce every spottable monster,
// nearest first.  The two passes are C's and differ: pass 1 only clears
// mspotted when `reset`, pass 2 clears it unconditionally.  Keeping both
// matters because pass 1's count caps how many pass 2 collects.
export async function notice_all_mons(reset) {
    const a11y = game.a11y || {};
    if (!(game.flags?.spot_monsters && !a11y.mon_notices_blocked))
        return;

    const fmon = (game.level?.monsters || []).slice().reverse(); /* fmon: newest first */
    let cnt = 0;

    for (const mtmp of fmon) {
        if (DEADMONSTER(mtmp)) continue;
        if (canspotmon(mtmp)) cnt++;
        else if (reset) mtmp.mspotted = false;
    }
    if (!cnt)
        return;

    const arr = [];
    for (const mtmp of fmon) {
        if (DEADMONSTER(mtmp)) continue;
        if (!canspotmon(mtmp)) mtmp.mspotted = false;
        else if (arr.length < cnt) arr.push(mtmp);
    }

    if (arr.length) {
        // C: tty update_topl() decides itself whether the pending line fits
        // on one row with the notice or must be paged with --More--.
        arr.sort(notice_mons_cmp);
        for (const mtmp of arr)
            await notice_mon(mtmp);
    }
}

// ── hack.c:1852  one-shot gameplay tips ─────────────────────────────────────

// C ref: hack.c:1852 handle_tip(tip) — show a tip once per game, tracked in
// svc.context.tips as bit `1 << tip`.
//
export async function handle_tip(tip) {
    if (!game.flags?.tips)
        return false;

    const c = game.context;
    if (tip >= 0 && tip < NUM_TIPS && !((c.tips || 0) & (1 << tip))) {
        c.tips = (c.tips || 0) | (1 << tip);
        /* the "Tip:" prefix is a hint to use of OPTIONS=!tips to suppress */
        switch (tip) {
        case TIP_ENHANCE:
            await pline('(Tip: use the #enhance command to advance them.)');
            break;
        case TIP_SWIM:
            await pline(`(Tip: use '${cmd_visctrl(cmd_from_func('do_reqmenu'))}' prefix to step in if you really want to.)`);
            break;
        case TIP_UNTRAP_MON:
            await pline('(Tip: perhaps #untrap would help?)');
            break;
        case TIP_GETPOS:
            await show_getpos_tip_window(); /* l_nhcore_call(NHCORE_GETPOS_TIP) */
            break;
        default:
            /* C: impossible("Unknown tip in handle_tip(%i)", tip) */
            break;
        }
        return true;
    }
    return false;
}


// ── hack.c:2996  the per-step run delay ─────────────────────────────────────

// C ref: options.c:217 runmodes[] — this port stores flags.runmode as its option
// NAME rather than the RUN_* enum, so map back.
const RUNMODES = ['teleport', 'run', 'walk', 'crawl'];
function runmode_value() {
    const i = RUNMODES.indexOf(game.flags?.runmode);
    return i < 0 ? RUN_LEAP : i;
}

// C ref: windows curs_on_u() — park the cursor on the hero.  The recorded cursor
// is placed by js/display.js flush_screen() instead.
function curs_on_u() { /* no-op */ }

// C ref: hack.c:2996 runmode_delay_output() — the per-step display pause while
// running or in a multi-turn action.  The load-bearing part for a recorder is
// `disp.time_botl = flags.time`: moveloop() suppresses time_botl while running,
// and this is the only thing that puts it back, so without it T: never
// refreshes during a run.
// C ref: hack.c:3035 overexert_hp() — HP loss or passing out from overexerting
// yourself (encumbrance in the turn loop, combat via overexertion()).
export async function overexert_hp() {
    const u = game.u;
    const polyd = !!u.Upolyd;
    const hp = polyd ? (u.mh ?? 0) : (u.uhp ?? 0);
    if (hp > 1) {
        if (polyd) u.mh = hp - 1;
        else u.uhp = hp - 1;
        game.botl = true;
    } else {
        await pline('You pass out from exertion!');
        await exercise(A_CON, false);
        const { fall_asleep } = await import('./zap.js');
        await fall_asleep(-10, false);
    }
}

// C ref: allmain.c:473-481 moveloop_core() — `if (disp.botl || disp.botlx) {
// bot(); curs_on_u(); } else if (disp.time_botl) { timebot(); curs_on_u(); }`
// then `m_everyturn_effect(&gy.youmonst)`.  curs_on_u() is flush_screen(1), so
// a dirty status line also paints every pending map glyph (a monster's
// trap-door fall, say) before the next prompt's --More-- in a run/travel
// continuation.  A hero polymorphed into a fog cloud lays down its vapour
// (create_gas_cloud's rn2(3)) in EVERY moveloop_core() iteration, so each
// continuation step pays it before lookaround()+domove().
async function moveloop_bot() {
    const dirty = !!(game.botl || game.botlx || game.time_botl);
    await bot();
    if (dirty) await flush_screen(1);
    await m_everyturn_effect(game.u);
}

export async function runmode_delay_output() {
    const runmode = runmode_value();

    if ((svc_context_run() || game.multi) && runmode !== RUN_TPORT) {
        /* tport: show nothing until we stop.  leap: every 7th move (relative to
           the turn counter, not to the start of running).  walk and crawl
           (visual debugging): every step. */
        if (runmode !== RUN_LEAP || !((game.moves == null ? 0 : (game.moves | 0)) % 7)) {
            /* moveloop() suppresses time_botl when running */
            const time_botl = !!game.flags?.time;
            game.time_botl = time_botl;
            if (game.disp) game.disp.time_botl = time_botl;
            // C ref: display.c curs_on_u() == flush_screen(1), which runs
            // bot()/timebot() right now (consuming disp.botl/time_botl) AND
            // paints every pending map glyph.  While the hero sleeps or is
            // paralysed this every-7th-turn flush is the only map update the
            // terminal gets, so a --More-- raised mid-turn shows that frame.
            await flush_screen(1);
            curs_on_u();
            await nh_delay_output();
            if (runmode === RUN_CRAWL) {
                await nh_delay_output();
                await nh_delay_output();
                await nh_delay_output();
                await nh_delay_output();
            }
        }
    }
}

// ── hack.c:3064  the vibrating-square clue ──────────────────────────────────

// C ref: stairs.c On_stairs(x, y).  Private copies also live at js/artifact.js and
// js/dogmove.js; invocation_pos() is shared from trap.js.
function On_stairs(x, y) {
    return stairway_at(x, y) != null;
}
// C ref: objects[] CANDELABRUM_OF_INVOCATION; js/apply.js:1470 holds the same
// private literal.
const CANDELABRUM_OF_INVOCATION = 262;

// C ref: hack.c:3064 invocation_message() — the "strange vibration" clue printed
// on the vibrating square.  Consumes no RNG.  Note that it nomul(0)s BEFORE the
// message, so a run stops on the square it lands on.
export async function invocation_message() {
    const u = game.u;

    if (invocation_pos(u.ux, u.uy) && !On_stairs(u.ux, u.uy)) {
        let buf;
        const otmp = carrying(CANDELABRUM_OF_INVOCATION);

        nomul(0); /* stop running or travelling */
        if (u.usteed)
            buf = `beneath ${y_monnam(u.usteed)}`;
        else if (Levitation_fu() || Flying_fu())
            buf = 'beneath you';
        else
            buf = `under your ${makeplural(body_part(FOOT))}`;

        await You_feel(`a strange vibration ${buf}.`);
        (u.uevent = u.uevent || {}).uvibrated = 1;
        if (otmp && otmp.spe === 7 && otmp.lamplit)
            await pline(`${The(xname(otmp))} ${
                Blind() ? 'throbs palpably' : 'glows with a strange light'}!`);
    }
}

// ── hack.c:3466-3495  room contents queries ─────────────────────────────────

// C ref: hack.c:3466 monstinroom(mdat, roomno) — the first live monster of
// species `mdat` inside room `roomno`.  C's
// `strchr(in_rooms(mx, my, 0), roomno + ROOMOFFSET)` becomes includes():
// js/shkroom.js in_rooms() returns the room numbers as an array, already
// ROOMOFFSET-based to match levl[][].roomno.
export function monstinroom(mdat, roomno) {
    for (const mtmp of (game.level?.monsters || []).slice().reverse()) { /* fmon: newest first */
        if (DEADMONSTER(mtmp))
            continue;
        if (mtmp.data?.pmidx === mdat?.pmidx
            && in_rooms(mtmp.mx, mtmp.my, 0).includes(roomno + ROOMOFFSET))
            return mtmp;
    }
    return null;
}

// C ref: hack.c:3482 furniture_present(furniture, roomno) — does room `roomno`
// contain a square of terrain type `furniture`?  The inside_room() test is what
// handles irregularly shaped rooms, whose bounding box covers other squares.
export function furniture_present(furniture, roomno) {
    /* C: `&svr.rooms[roomno]` — the flat array, so a subroom's index (>
       MAXNROFROOMS) resolves too; roomAt() takes the ROOMOFFSET-based number. */
    const sroom = roomAt(roomno + ROOMOFFSET);
    if (!sroom)
        return false;

    const ly = sroom.ly, hy = sroom.hy, lx = sroom.lx, hx = sroom.hx;
    for (let y = ly; y <= hy; ++y)
        for (let x = lx; x <= hx; ++x)
            if (game.level?.at(x, y)?.typ === furniture && inside_room(sroom, x, y))
                return true;
    return false;
}

// ── hack.c:4247  the showdamage option's per-hit line ───────────────────────

// C ref: hack.c:4247 showdamage(dmg) — losehp()'s "[HP -3, 12 left]" trailer.
// iflags.showdamage is set by OPTIONS=showdamage (options.js set_boolean).
export async function showdamage(dmg) {
    const iflags = game.iflags, u = game.u;

    if (!iflags?.showdamage || !dmg)
        return;

    await pline(`[HP ${-dmg}, ${u?.Upolyd ? u.mh : u.uhp} left]`);
}
