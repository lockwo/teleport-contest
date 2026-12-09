// end.js — hero death / done() flow.
//
// C ref: src/end.c — done_in_by(), done(), savelife().
// Life saving restores HP and releases any holder or engulfer before the
// interrupted turn resumes.

import { NetHackGameOver } from './panic.js';
import { nh_terminate } from './panic.js';
import { the } from './objnam.js';
import { rawPrintBias, setFinalCursor, raw_putstr } from './rawprint.js';
import { MGIVENNAME, OBJ_FREE, PARANOID_BONES } from './const.js';
import { A_ORIGINAL, A_CURRENT } from './const.js';
import { setONAME } from './const.js';
import { game } from './gstate.js';
import { dungeon_display_name, stashBoxes, contentsTree } from './extension-branch.js';
import { Goodbye } from './role.js';
import { midnight, night, getnow, yyyymmdd } from './calendar.js';
// C ref: monflag.h G_GENOD / G_EXTINCT — the two mvitals[].mvflags "gone" bits.
import { G_GENOD, G_EXTINCT, G_NOCORPSE, COUNTING, WRITING, FREEING, NON_PM, LOW_PM, In_quest, In_endgame, Is_knox_level, Is_astralevel, PLNMSG_OK_DONT_DIE } from './const.js';

// C ref: end.c:1536 -- " on dungeon level N" is omitted in the endgame and in
// single-level branches (Fort Ludios); the quest reports its own dunlev(), not
// its depth.
function dungeon_level_phrase(uz, depth) {
    if (In_endgame(uz) || Is_knox_level(uz)) return '';
    return ` on dungeon level ${In_quest(uz) ? (uz.dlevel | 0) : depth}`;
}

// end.h death codes (subset).  DIED=0; GENOCIDED separates the death codes
// that leave a tombstone/bones from the ones that don't (QUIT/ESCAPED/
// ASCENDED); PANICKED separates "real" deaths from program panics in done().
const DIED = 0;
const ESCAPED = 14;   // C: hack.h:497
const ASCENDED = 15;  // C: hack.h:498
const GENOCIDED = 10;
const PANICKED = 11;
const QUIT = 13;

// C ref: end.c ends[] — "when you %s" phrasing per death code (also the
// "You %s in <dungeon>" verb for the score summary).
const ENDS = [
    'died', 'choked', 'were poisoned', 'starved', 'drowned', 'burned',
    'dissolved in the lava', 'were crushed', 'turned to stone',
    'turned into slime', 'were genocided', 'panicked', 'were tricked',
    'quit', 'escaped', 'ascended',
];
// C ref: end.c deaths[] — noun form used when no killer text is available.
const DEATHS = [
    'died', 'choked', 'poisoned', 'starvation', 'drowning', 'burning',
    'dissolving under the heat and pressure', 'crushed', 'turned to stone',
    'turned into slime', 'genocided', 'panic', 'trickery', 'quit',
    'escaped', 'ascended',
];

// C ref: hack.h plur(x) — "" when x == 1, "s" otherwise.

// C ref: restore.c:583 "wizard and discover are actually flags.debug and
// flags.explore".  Our rc parser records `playmode:explore` as
// flags.playmode === 'explore' and never sets flags.explore, so reading only
// flags.discover (as this file used to) answered FALSE for every explore game:
// done() then skipped the "Die?" paranoid query entirely and killed a hero C
// keeps alive.  Same predicate as bones.js is_discover() / insight.js.
function is_discover() {
    const f = game.flags || {};
    return !!(f.explore || f.discover || f.playmode === 'explore');
}
// C ref: options.c optfn_playmode() — `playmode:debug` sets wizard.
function is_wizard() { return !!game.flags?.debug; }

// Sum the coins carried directly in `inv` (C ref: engrave.c money_cnt — does NOT
// descend into containers; that is hidden_gold()'s job).
// C ref: dungeon.c:1338 deepest_lev_reached(noquest) — the deepest DEPTH the
// hero reached in any dungeon, not the depth they happened to die on.
function deepest_lev_reached_js(noquest = false) {
    const dgns = game.dungeons || [];
    let ret = 0;
    for (let i = 0; i < dgns.length; i++) {
        const d = dgns[i];
        if (!d || (noquest && i === game.quest_dnum)) continue;
        const dl = d.dunlev_ureached || 0;
        if (!dl) continue;
        const dep = (d.depth_start ?? 1) + dl - 1;
        if (dep > ret) ret = dep;
    }
    return ret;
}

function money_toplevel(inv) {
    let s = 0;
    for (const o of inv) if (o && o.oclass === COIN_CLASS) s += o.quan || 0;
    return s;
}
// C ref: invent.c hidden_gold(TRUE) — total gold stashed inside carried
// containers (recursively).  Kept separate from money_toplevel() so the score
// calculation mirrors end.c (umoney = money_cnt + hidden_gold).
function hidden_gold_inv(inv) {
    let s = 0;
    for (const o of inv) {
        if (o?.cobj) {
            for (const c of o.cobj) {
                if (c?.oclass === COIN_CLASS) s += c.quan || 0;
                if (c?.cobj) s += hidden_gold_inv([c]);
            }
        }
    }
    return s;
}
const COIN_CLASS = 12; // mkobj.js COIN_CLASS

// C ref: end.c really_done() endgame display + rip.c outrip() + topten().
// Reached from done_selfzap()/done() once the hero has actually died (the
// wizard-mode "Die?" query was accepted and, if bones are possible, "Save
// bones?" answered).  Renders the tombstone page, the tty window-teardown
// --More-- acknowledgements, and (in wizard/discover mode) the topten
// "score list will not be checked" line, driving nhgetch() at each boundary so
// every frame is captured.  nh_terminate() captures the last screen and ends
// the game without another read.
export async function outrip_and_score(how) {
    const disp = game?.nhDisplay;
    const { nhgetch } = await import('./input.js');
    if (!disp?.putstr) { // no display (shouldn't happen in replay) — just end.
        game.program_state = game.program_state || {};
        game.program_state.gameover = true;
        return;
    }
    const { genl_outrip } = await import('./rip.js');
    const u = game.u;
    const NO_COLOR = 8; // terminal.js NO_COLOR (default fg; emits no SGR escape)
    const ROWS = 24;

    // ── gather the values engraved / printed ──
    const plname = game.plname || game.svp?.plname || 'wizard';
    const female = !!game.flags?.female;
    const roleName = (female && game.urole?.name?.f)
        ? game.urole.name.f
        : (game.urole?.name?.m || 'Adventurer');
    const inv = Array.isArray(game.invent) ? game.invent
        : (Array.isArray(game.gi?.invent) ? game.gi.invent : []);
    // umoney = money_cnt(invent) + hidden_gold(TRUE); gd.done_money = umoney.
    const umoney = money_toplevel(inv) + hidden_gold_inv(inv) + hidden_gold_inv(stashBoxes());

    // depth of the death level (dnum 0 -> depth == dlevel).
    const uz = u?.uz || { dnum: 0, dlevel: 1 };
    const dungeonName = dungeon_display_name(game.dungeons?.[uz.dnum]) || 'The Dungeons of Doom';
    const depth = (game.dungeons?.[uz.dnum]?.depth_start ?? 1) + (uz.dlevel | 0) - 1;

    // C ref: end.c really_done() score calc + dungeon.c:1338 deepest_lev_reached().
    // Using the CURRENT depth loses 50 points per level for any hero who
    // descends and then climbs back before dying.
    const deepest = deepest_lev_reached_js(false) || depth;
    let tmp = umoney - (u?.umoney0 || 0);
    if (tmp < 0) tmp = 0;
    if (how < PANICKED) tmp -= Math.trunc(tmp / 10);
    tmp += 50 * (deepest - 1);
    if (deepest > 20) tmp += 1000 * ((deepest > 30) ? 10 : deepest - 20);
    const urexp = (u?.urexp || 0) + tmp;

    // Death description for the tombstone (formatkiller with NO_KILLER_PREFIX
    // just yields killer.name).  ends[]/deaths[] fall back for the summary.
    const deathText = game._killer_name || DEATHS[how] || 'died';
    const year = Math.trunc(yyyymmdd(getnow()) / 10000) % 10000; /* rip.c genl_outrip(): yyyymmdd(when) / 10000 */
    const moves = (game.moves == null ? 0 : (game.moves | 0));

    // ── build the endgame TEXT window (24 lines), C ref rip.c + end.c ──
    const lines = [];
    // C ref: end.c:1393, live tty stones exclude genocide and honor tombstone.
    // ESCAPED/ASCENDED/QUIT get the text summary alone.
    const stone = how < GENOCIDED && game.flags?.tombstone !== false;
    if (stone) {
        lines.push('');                                // 0 (genl_outrip leading "")
        for (const r of genl_outrip(plname, umoney, deathText, year))
            lines.push(r);                             // 1..15 (stone)
        lines.push('');                                // 16 (genl_outrip trailing "")
        lines.push('');                                // 17
    }
    lines.push(`${Goodbye(game.urole?.mnum)} ${plname} the ${roleName}...`); // 18
    lines.push('');                                    // 19
    lines.push((how !== ESCAPED && how !== ASCENDED)
        ? `You ${ENDS[how]} in ${dungeonName}${dungeon_level_phrase(uz, depth)}`
          + ` with ${urexp} point${plur(urexp)},`
        : `You ${how === ASCENDED ? 'went to your reward' : 'escaped from the dungeon'}`
          + ` with ${urexp} point${plur(urexp)},`);    // 20
    lines.push(`and ${umoney} piece${plur(umoney)} of gold, after ${moves} move${plur(moves)}.`); // 21
    lines.push(`You were level ${u?.ulevel || 1} with a maximum of ${u?.uhpmax || 0}`
        + ` hit point${plur(u?.uhpmax || 0)} when you ${ENDS[how]}.`); // 22
    lines.push('');                                    // 23

    const MORE = '--More--';
    const drawMore = (row) => {
        for (let i = 0; i < MORE.length; i++) disp.setCell(i, row, MORE[i], NO_COLOR, 0);
        disp.setCursor(MORE.length, row); // cursor one past --More-- (col 8)
    };

    // C ref: getline.c xwaitforspace(quitchars) behind every dmore() — only
    // " \r\n\033" dismiss the page; any other key rings the bell and waits
    // again WITHOUT redrawing, so it is recorded as a repeat of the same frame.
    const waitforspace = async () => {
        for (;;) {
            const k = await nhgetch();
            if (k === 27) game._dismissMore = 1;
            if (k === 32 || k === 13 || k === 10 || k === 27 || (game._dismissMore && k === game._dismissMore)) return k;
        }
    };

    // C tty process_text_window() pages the endwin TEXT window (this function's
    // `lines`, 24 rows for a stoned death) 23 (ROWS-1) lines at a time, each page
    // pausing with --More-- on the last row; the final page (here just the
    // trailing blank line) gets the same --More-- pause via display_nhwindow's
    // teardown.  Every page uses dmore()/xwaitforspace() quitchar semantics.
    const PAGE = ROWS - 1;
    const npages = Math.max(1, Math.ceil(lines.length / PAGE));
    let ripCancelled = false;
    for (let p = 0; p < npages && !ripCancelled; p++) {
        disp.clearScreen();
        for (let i = 0; i < PAGE; i++) {
            const t = lines[p * PAGE + i];
            if (t) disp.putstr(0, i, t, NO_COLOR, 0);
        }
        drawMore(ROWS - 1);
        // wintty.c:1821 — ESC sets WIN_CANCELLED and abandons every remaining page.
        ripCancelled = (await waitforspace()) === 27;
    }

    // topten() in wizard/discover mode: raw_print("") then raw_print(msg) — two
    // lines to the bare screen (no --More--); cursor ends on the row after.
    // C ref: topten.c topten() wizard branch + tty raw_print.
    disp.clearScreen();
    const wizard = !!game.flags?.debug;
    const msg = `Since you were in ${wizard ? 'wizard' : 'discover'} mode,`
        + ' the score list will not be checked.';
    disp.putstr(0, 1 + rawPrintBias(), msg, NO_COLOR, 0);
    setFinalCursor(disp, 2 + rawPrintBias());
    await nh_terminate();
}

let _display = null;
async function deps() {
    if (!_display) _display = await import('./display.js');
    return _display;
}

// C ref: end.c savelife(how) — put the hero back into a viable state after a
// declined death.  givehp = 50 + 10*(ACURR(A_CON)/2), clamped to uhpmax; the
// hero is immobilized for the rest of the turn (multi = -1) and unmul() will
// announce nomovemsg ("You survived that attempt on your life.") when the turn
// completes.
async function savelife(_how) {
    const u = game.u;
    if ((u.ulevel ?? 1) < 1) u.ulevel = 1;
    {
        const { minuhpmax, setuhpmax } = await import('./exper.js');
        const uhpmin = minuhpmax(10);
        if ((u.uhpmax ?? 0) < uhpmin) setuhpmax(uhpmin, true);
    }
    const con = (await import('./attrib.js')).acurr_eff(4); // ACURR(A_CON)
    const givehp = 50 + 10 * Math.trunc(con / 2);
    u.uhp = Math.min(u.uhpmax, givehp);
    if (u.Upolyd) u.mh = Math.min(u.mhmax, givehp);
    // C end.c savelife():752 sets disp.botl after restoring HP.  Death froze
    // the last real status draw; the next pline must publish the recovered
    // HP, including any monster attacks which follow in that same turn.
    delete game._botlFrozen;
    game.botl = true;
    // C ref: eat.c init_uhunger() — a revived hungry hero starts again at the
    // standard nutrition level, which also clears any hunger-derived temporary
    // strength penalty.  It is deterministic and does not consume RNG.
    if ((u.uhunger ?? 900) < 500 || _how === 1 /* CHOKING */) {
        if (u.uhs !== 1 || (u.atemp?.a?.[0] || 0) < 0) game.botl = true;
        u.uhunger = 900;
        u.uhs = 1; // NOT_HUNGRY
        if ((u.atemp?.a?.[0] || 0) < 0) {
            u.atemp.a[0] = 0;
            const { encumber_msg } = await import('./invent.js');
            await encumber_msg();
        }
    }
    // C ref: end.c:722-726 — cure impending doom of sickness the hero won't
    // have time to fix.
    if ((((u.uprops?.Sick | 0) & 0x00ffffff /* TIMEOUT */)) === 1) {
        const { make_sick } = await import('./potion.js');
        await make_sick(0, null, false, 0x03 /* SICK_ALL */);
    }
    // gn.nomovemsg = "You survived that attempt on your life."; context.move = 0;
    // gm.multi = -1 (can't move again during the current turn).  The moveloop's
    // unmul() will print nomovemsg when ++multi reaches 0.
    game.nomovemsg = 'You survived that attempt on your life.';
    game.context = game.context || {};
    game.context.move = 0;
    game.multi = -1;
    // No nomul(), so no end_running(): a travel's run == 8 outlives it.
    if (game.context.run === 8) game._travel_leftover = true;
    // C ref: end.c:736 multi_reason for a death that follows immediately.
    game.multi_reason = game.urole?.mnum === 10 /* PM_TOURIST role index */
        ? 'being toyed with by Fate' : 'attempting to cheat Death';
    // C ref: end.c:739 savelife() — `if (u.utrap && u.utraptype == TT_LAVA)
    // reset_utrap(FALSE)`: a hero revived out of lava is no longer stuck in it.
    if (u.utrap && u.utraptype === 4 /* TT_LAVA */) {
        const { reset_utrap } = await import('./trap.js');
        await reset_utrap(false);
    }
    // C ref: end.c:741 — the arise-as-undead choice done_in_by() made for the
    // death that was just averted must not leak into a later death.
    u.ugrave_arise = NON_PM;
    // C ref: end.c:742 HUnchanging = 0L
    if (u.uprops) u.uprops.HUnchanging = 0;
    u.HUnchanging = 0;
    // C ref: end.c:744 — if (!svc.context.mon_moving) endmultishot(FALSE)
    if (!game.context?.mon_moving) {
        const { endmultishot } = await import('./dothrow.js');
        await endmultishot(false);
    }
    // C ref: end.c:743 curs_on_u() == flush_screen(1): publishes the restored
    // status line (bot()) at once, before any later same-turn damage.
    {
        const dd = await deps();
        await dd.flush_screen(1);
    }
    if (u.uswallow) {
        const { expels } = await import('./mhitu.js');
        await expels(u.ustuck, u.ustuck.data, true);
    } else if (u.ustuck) {
        const { Monnam, mon_nam } = await import('./uhitm.js');
        const { sticks } = await import('./monattk_data.js');
        const { monster_by_pmidx } = await import('./makemon.js');
        const { update_topl } = await import('./display.js');
        if (u.Upolyd && sticks(monster_by_pmidx(u.umonnum)))
            await update_topl(`You release ${mon_nam(u.ustuck)}.`);
        else
            await update_topl(`${Monnam(u.ustuck)} releases you.`);
        const { unstuck } = await import('./mon.js');
        await unstuck(u.ustuck);
    }
}

// C ref: end.c done(how) — for how < PANICKED, zero the hero's HP, then (in
// wizard/explore mode) offer the paranoid "Die?" query.  Declining runs
// savelife() and lets play continue; accepting ends the game.  Only the
// wizard-mode decline path is exercised by the contest sessions.
// C ref: end.c:1303-1319 — the hero's corpse and grave, created between
// disclose() and savebones() ("grave creation should be after disclosure so it
// doesn't have this grave in the current level's features for #overview").
//
//   corpse = mk_named_object(CORPSE, &mons[mnum], u.ux, u.uy, svp.plname);
//   make_grave(u.ux, u.uy, pbuf);
//
// mk_named_object() is mkcorpstat(CORPSE, NULL, ptr, x, y, CORPSTAT_INIT) plus
// oname().  Skipping it cost 29 RNG calls on every bones-eligible death:
// next_ident's rnd(2), the 23 rn2 @ rndmonst_adj that mksobj's rndmonnum()
// rolls for the CORPSE's placeholder corpsenm, and start_corpse_timeout's 5
// (seed0030 seg6 step 247 idx 0-28, verified against the C recorder).  The
// draws happen even though the corpsenm is immediately overwritten with the
// hero's race.  make_grave() itself draws nothing when given a text.
//
// C's guard is `u.ugrave_arise == NON_PM && !(mvitals[u.umonnum].mvflags &
// G_NOCORPSE)`.  The `how`-based special values (PANICKED/BURNING/DISSOLVED/
// STONING/TURNED_SLIME, end.c:1206-1218) all leave ugrave_arise != NON_PM, so
// they are excluded here directly; done_in_by() below additionally sets
// game.u.ugrave_arise from the KILLER's monster type (end.c:326-340) whenever
// a wraith/mummy/zombie-maker/human-killing-vampire/ghoul is the killer —
// that arise-as-undead case must ALSO skip this block, or mksobj(CORPSE)'s
// wasted rndmonnum() draws run when C's real corpse+grave creation never
// happens at all (heldout-blind bl044 step 546 boundary: the human-zombie
// kill of an orc hero rolls no further RNG in the recording once
// can_make_bones() returns).
// C: `int mnum = !Upolyd ? gu.urace.mnum : u.umonnum;` reduced to the RACE
// name.
// Shared by make_hero_corpse_and_grave() (the corpse's species) and
// compute_ugrave_arise() (the race's mummy/zombie form).
function hero_race_name() {
    return String(game.urace?.noun || game.urace?.name
                  || game.initrace || 'human').toLowerCase();
}

// C ref: end.c:326-340 (inside done_in_by()) — maintain u.ugrave_arise from
// the KILLER's monster type before really_done() decides whether an ordinary
// corpse+grave gets left behind.  Only reached for a real monster killer;
// done_in_by()'s other callers (potion.js, spell.js, trap.js self-inflicted
// deaths) pass mtmp === null, matching C's callers of done() directly
// (never through done_in_by()) — u.ugrave_arise is simply left at whatever
// it held before (NON_PM absent any prior death this game, mirrored here by
// leaving `arise` seeded from the current value rather than resetting it).
async function compute_ugrave_arise(mtmp) {
    let arise = game.u?.ugrave_arise ?? NON_PM;
    const ptr = mtmp?.data;
    if (!ptr) return arise;
    const { zombie_maker } = await import('./monmove.js');
    const { name_to_pmidx } = await import('./makemon.js');
    const S_WRAITH = 49, S_MUMMY = 39, S_VAMPIRE = 48, PM_GHOUL = 246;
    const raceName = hero_race_name();
    if (ptr.mcls === S_WRAITH) {
        arise = name_to_pmidx('wraith');
    } else if (ptr.mcls === S_MUMMY && name_to_pmidx(`${raceName} mummy`) !== NON_PM) {
        arise = name_to_pmidx(`${raceName} mummy`);
    } else if (zombie_maker(mtmp) && name_to_pmidx(`${raceName} zombie`) !== NON_PM) {
        arise = name_to_pmidx(`${raceName} zombie`);
    } else if (ptr.mcls === S_VAMPIRE && raceName === 'human') {
        arise = name_to_pmidx('vampire');
    } else if (ptr.pmidx === PM_GHOUL) {
        arise = PM_GHOUL;
    }
    // C: `if (u.ugrave_arise >= LOW_PM && (mvitals[ugrave_arise].mvflags &
    // G_GENOD)) u.ugrave_arise = NON_PM;` — a genocided arise-form reverts to
    // an ordinary corpse instead.
    if (arise >= LOW_PM && ((game.mvitals?.[arise]?.mvflags | 0) & G_GENOD))
        arise = NON_PM;
    return arise;
}

async function make_hero_corpse_and_grave(how) {
    const DISSOLVED = 6;
    if (how === PANICKED || how === BURNING || how === DISSOLVED
        || how === STONING || how === TURNED_SLIME)
        return null;
    if ((game.u?.ugrave_arise ?? NON_PM) !== NON_PM)
        return null;
    // C: `!(svm.mvitals[u.umonnum].mvflags & G_NOCORPSE)`.  C seeds mvflags
    // from mons[].geno & G_NOCORPSE (allmain.c), so a hero dying polymorphed
    // into a nocorpse form (wererat, undead) leaves no corpse or grave.
    const { mon_nocorpse } = await import('./makemon.js');
    if ((((game.mvitals?.[game.u?.umonnum]?.mvflags | 0) & G_NOCORPSE) !== 0)
        || (game.u?.Upolyd && mon_nocorpse(game.u.umonnum)))
        return null;
    try {
        const u = game.u;
        const x = u?.ux, y = u?.uy;
        if (!x && !y) return null;
        const { mkcorpstat, CORPSE } = await import('./mkobj.js');
        const { name_to_pmidx } = await import('./makemon.js');
        const { make_grave } = await import('./engrave.js');
        const { CORPSTAT_INIT } = await import('./const.js');
        // C: `int mnum = !Upolyd ? gu.urace.mnum : u.umonnum;`  Resolve the
        // race's monster by name (mons[] carries "human"/"elf"/"dwarf"/
        // "gnome"/"orc" as the player-race entries).
        const mnum = u.Upolyd ? u.umonnum : name_to_pmidx(hero_race_name());
        const corpse = mkcorpstat(CORPSE, null, mnum ?? null, x, y,
                                  CORPSTAT_INIT);
        const plname = game.plname || game.u?.uname || 'Hero';
        if (corpse) setONAME(corpse, plname);
        // C: Sprintf(pbuf, "%s, ", plname); formatkiller(...); make_grave().
        const loc = game.level.at(x, y), typ = loc.typ;
        make_grave(x, y, `${plname}, ${killer_epitaph(how)}`);
        /* a new grave (make_grave() only ever sets GRAVE): "corpse isn't buried" (end.c:1320) */
        if (loc.typ !== typ) loc.emptygrave = 1;
        return corpse;
    } catch {
        return null;   // never break the death sequence over a bones artifact
    }
}

// C ref: topten.c formatkiller(..., how, TRUE) as used for the headstone text.
function killer_epitaph(how) {
    const kn = game._killer_name || '';
    if (kn) return kn;
    return DEATHS[how] || 'died';
}

// C ref: end.c:851 done_object_cleanup() — deal with objects left in an
// abnormal state by the death blow.  The hero can die *while* a missile is in
// transit (an arrow that mortally wounds them is still OBJ_FREE: out of the
// thrower's inventory and not yet on the map), and savebones() would lose it.
// C puts it on the map at u.ux+u.dx, u.uy+u.dy — the square the hero was
// facing — falling back to the hero's own square when that isn't accessible,
// deliberately bypassing flooreffects().  No RNG.
// Only the thrown/kicked-missile arm is modelled: inven_inuse()'s disposable
// items and the Punished uball/uchain limbo have no counterpart here (nothing
// in js/ leaves them OBJ_FREE), and perm_invent is never on.
async function done_object_cleanup() {
    try {
        const u = game.u;
        if (!u) return;
        // C ref: end.c:857 — killed while using a disposable item (quaffing a
        // potion of holy water as a chaotic hero): make sure it is gone prior to
        // inventory disclosure and bones creation.
        await (await import('./restore.js')).inven_inuse(true);
        const { place_object } = await import('./mkobj.js');
        const { stackobj } = await import('./invent.js');
        const { isok, ACCESSIBLE, IS_DOOR, D_CLOSED, D_LOCKED, db_under_typ } = await import('./const.js');
        // monmove.c:2188 accessible() == ACCESSIBLE(typ) && !closed_door(x,y).
        const accessible = (x, y) => {
            const lev = game.level?.at?.(x, y);
            /* SURFACE_AT: the terrain under a raised drawbridge */
            return !!lev && ACCESSIBLE(lev.typ === 19 /*DRAWBRIDGE_UP*/ ? db_under_typ(lev.drawbridgemask) : lev.typ)
                && !(IS_DOOR(lev.typ) && (lev.doormask & (D_CLOSED | D_LOCKED)));
        };
        let ox = (u.ux | 0) + (u.dx | 0), oy = (u.uy | 0) + (u.dy | 0);
        if (!isok(ox, oy) || !accessible(ox, oy)) { ox = u.ux; oy = u.uy; }
        const floor = game.level?.objects || [];
        for (const key of ['thrownobj', 'kickedobj']) {
            const obj = game[key];
            // C tests `where == OBJ_FREE`; ours is the mirror test that the
            // object reached neither the map nor an inventory.
            if (obj && !floor.includes(obj) && !(game.invent || []).includes(obj)) {
                place_object(obj, ox, oy);
                stackobj(obj);
            }
            game[key] = null;
        }
        // C ref: end.c:889 — if a Punished hero dies during level change (drag_down()
        // from falling downstairs), uball and uchain are in limbo; put them back on
        // the floor.  placebc_core()'s newsym(u.ux, u.uy) draws the hero.
        if (u.uchain && u.uchain.where === OBJ_FREE) {
            const { lift_covet_and_placebc, override_restriction } = await import('./ball.js');
            await lift_covet_and_placebc(override_restriction);
            // The departing-level frame goto_level() holds is the physical screen
            // drag_down()'s cls() already blanked; the glyph buffer now holds only
            // the hero newsym()ed by placebc_core().
            if (game._screenBlank) {
                const { thaw_screen_for_level_change } = await import('./display.js');
                thaw_screen_for_level_change();
            }
        }
    } catch { /* cleanup is best-effort; never break the death sequence */ }
}

// C ref: decl.h svk.killer {name, format}: rebuild it from the pre-formatted
// "<killed_by_prefix[how]>[a/an ]<name>" text when a death path set only
// game._killer_name.  A text without the prefix is NO_KILLER_PREFIX.
async function sync_killer_from_text(how) {
    const text = game._killer_name;
    const killer = svk_killer();
    const { killed_by_prefix, formatkiller } = await import('./topten.js');
    if (!text) {
        if (!killer.name) {
            // end.c:1064-1070 supplies the default before reporting death.
            killer.name = DEATHS[how];
            if (how === GENOCIDED) killer.format = NO_KILLER_PREFIX;
            else if (how === STARVING || how === BURNING) killer.format = KILLED_BY;
        }
        game._killer_name = formatkiller(256, how, false);
        return;
    }
    if (killer.name && formatkiller(256, how, false) === text)
        return;
    const pfx = String(killed_by_prefix[how] ?? 'killed by ');
    let rest = text, format = NO_KILLER_PREFIX;
    if (pfx && text.startsWith(pfx)) {
        rest = text.slice(pfx.length);
        const m = /^an? (.*)$/.exec(rest);
        if (m) { rest = m[1]; format = KILLED_BY_AN; } else format = KILLED_BY;
    } else if (text.startsWith('killed by ')) {
        rest = text.slice('killed by '.length);
        const m = /^an? (.*)$/.exec(rest);
        if (m) { rest = m[1]; format = KILLED_BY_AN; } else format = KILLED_BY;
    }
    killer.name = rest;
    killer.format = format;
}

async function done(how) {
    const d = await deps();
    const u = game.u;
    const stopprint = !!game._done_stopprint;

    // C ref: end.c:1023 done() — `if (how == TRICKED)`: a wizard-mode hero
    // survives (the killer name is cleared, paniclog() has no file here).
    if (how === TRICKED) {
        const killer = svk_killer();
        if (killer.name || game._killer_name) {
            killer.name = '';       /* paniclog("trickery", killer.name) has no file here */
            game._killer_name = '';
        }
        if (is_wizard()) {
            /* the recorder suppresses the "You are a very tricky wizard, it
               seems." message for deterministic replay (end.c done()) */
            killer.format = KILLED_BY_AN; /* reset to 0 */
            return;
        }
    }

    /* C: every caller of done() has filled svk.killer (name + format) first;
       this port's callers fill the pre-formatted game._killer_name string, so
       enlightenment / topten, which read svk.killer, must see the same state. */
    if (how < PANICKED)
        await sync_killer_from_text(how);

    // C ref: end.c:1071 — mortality counts every actual death attempt before
    // a life-saving amulet, debug fuzzer, or declined wizard "Die?" prompt can
    // revive the hero.  It drives enlightenment and the final disclosure.
    if (how < PANICKED)
        u.umortality = (u.umortality || 0) + 1;

    // how < PANICKED: force HP to zero (it may already be <= 0) and redraw
    // bot.  Skip the forced status update when quitting via a 'q' answer to
    // "Dump core?" (done_stopprint) — end.c done(): disp.botl = FALSE etc.
    // C ref: end.c:1044 — the forced status update comes FIRST (end.c:1048),
    // and only then does end.c:1071 zero u.uhp, with no second bot().  Doing it
    // in the other order let the zeroed HP reach the endgame screens.
    if (!(how === QUIT && stopprint)) {
        game.botlx = true; // end.c:1045 `disp.botlx = TRUE; bot();`
        game._botlxKeepScreen = true; // no window covered the status rows
        d.freeze_botl();
        try { await d.bot(); } finally { delete game._botlxKeepScreen; }
        // end.c:1071 then zeroes u.uhp with disp.botl set but no bot(): the
        // status rows keep what this bot() drew until the next real bot().
        if (!game._botlFrozen && game._botlLast) game._botlFrozen = game._botlLast;
    }
    if (how < PANICKED
        && (u.uhp !== 0 || (u.Upolyd && u.mh !== 0))) {
        // C ref: end.c:1072-1078. A later pline can publish the zeroed HP.
        u.uhp = 0;
        if (u.mh != null) u.mh = 0;
        game.botl = true;
    }

    // C ref: end.c:1081 — `if (Lifesaved && (how <= GENOCIDED))`.  Lifesaved is
    // the LIFESAVED extrinsic, conferred only by a worn amulet of life saving.
    let survive = false;
    const uamul = game.uamul || game.u?.uamul;
    const I_ls = await import('./invent.js');
    if (uamul && uamul.otyp === 202 /*AMULET_OF_LIFE_SAVING*/ && how <= GENOCIDED
        && I_ls.worn_extrinsic(68 /* LIFESAVED */)) {
        const I = I_ls;
        // C ref: end.c:1077 sets disp.botl = TRUE after zeroing uhp, so the
        // plines below reach bot() with a LIVE status line again.
        game._botlFrozen = null;
        game.botl = true;
        await d.update_topl('But wait...');
        I.makeknown(202);
        const { Blind } = await import('./vision.js');
        await d.update_topl(`Your medallion ${!Blind() ? 'begins to glow' : 'feels warm'}!`);
        if (how === CHOKING)
            await d.update_topl('You vomit ...');
        await d.You_feel('much better!');
        await d.update_topl('The medallion crumbles to dust!');
        I.useup(uamul);
        // C ref: end.c:1093 adjattrib(A_CON, -1, TRUE): also resets AEXE(A_CON).
        await (await import('./attrib.js')).adjattrib(4 /* A_CON */, -1, 1);
        await savelife(how);
        if (how === GENOCIDED) {
            await d.update_topl('Unfortunately you are still genocided...');
        } else {
            // C ref: end.c:1098-1101 — formatkiller(killbuf, BUFSZ, how, FALSE)
            // A nested death in savelife() can clear the killer. Format its
            // current value, including an()'s diagnostic, before returning.
            const { formatkiller } = await import('./topten.js');
            const { livelog_printf, LL_LIFESAVE } = await import('./livelog.js');
            const killbuf = formatkiller(256, how, false);
            await d.flush_impossibles();
            livelog_printf(LL_LIFESAVE, `averted death (${killbuf})`);
            survive = true;
        }
    }

    // explore/wizard mode: offer the "Die?" paranoid query — but only for
    // how <= GENOCIDED (end.c done()); QUIT/ESCAPED/ASCENDED skip it outright.
    // paranoid_query shows the deferred "You die...--More--" first
    // (game._yn_need_more) then "Die? [yn] (n)".  A 'y' would end the game;
    // the contest player declines.
    const wizard = is_wizard();
    const discover = is_discover();
    if (!survive && (wizard || discover) && how <= GENOCIDED) {
        // C ref: topl.c tty_yn_function() — `if (toplin == TOPLINE_NEED_MORE &&
        // !(flags & WIN_STOP)) more();`.  game._yn_need_more already carries the
        // NEED_MORE state pline() left behind, so a hero killed with nothing
        // pending (slimed_to_death() right after a dismissed --More--) gets the
        // "Die?" prompt directly, with no empty --More-- first.
        // C ref: end.c:1112 paranoid_query(ParanoidDie, "Die?") — with
        // paranoid_confirmation:die the answer is typed ("yes"), else a y/n.
        let ans;
        if (((game.flags?.paranoia_bits | 0) & 0x0004) !== 0) {
            const { paranoid_ynq } = await import('./eat.js');
            ans = (await paranoid_ynq(true, 'Die?', false));
        } else {
            ans = await d.y_n('Die?', 'yn\x1b', 'n', false); /* paranoid_ynq(): addcmdq FALSE */
        }
        if (ans !== 'y') {
            // "OK, so you don't die." (update_topl so it concatenates with the
            // monster-move messages that follow this turn), then savelife().
            // adjattrib(A_CON,-1,TRUE): no RNG (Con stays above its minimum) and
            // the status keeps showing the bonus-adjusted value, so leave the
            // displayed Con untouched.
            await d.update_topl(`OK, so you don't ${how === CHOKING ? 'choke' : 'die'}.`);
            game.last_msg = PLNMSG_OK_DONT_DIE;
            await savelife(how);
            survive = true;
        }
    }

    if (!survive) {
        // C ref: end.c:1144 really_done() — "The game is now over...": set before
        // anything else, so shkname() no longer hallucinates a random name for
        // paybill()'s "takes all your possessions" line.
        game.program_state = game.program_state || {};
        game.program_state.gameover = true;
        // C ref: end.c:1152 really_done() — "render vision subsystem
        // inoperative" (vision_recalc() early-returns from here on).
        (game.iflags = game.iflags || {}).vision_inited = false;
        // C ref: end.c:1157 — `if (!program_state.panicking) done_object_cleanup()`,
        // run before disclosure and before bones are written.
        await done_object_cleanup();
        // C ref: end.c really_done():1167-1168 — latch before disclosure.
        game.iflags.at_night = night();
        game.iflags.at_midnight = midnight();
        if (game.moves <= 1 && how < PANICKED && !stopprint) {
            const { currency } = await import('./invent.js');
            await d.update_topl(`Do not pass Go.  Do not collect 200 ${currency(200)}.`);
        }
        // C ref: end.c really_done(how) — the hero really dies.  Before the
        // disclosure/topten teardown, really_done computes
        //   bones_ok = (how < GENOCIDED) && can_make_bones();
        // (end.c:1201).  can_make_bones() draws a single rn2(1 + (depth>>2))
        // ("fewer ghosts on low levels"); on the Gnomish-Mines death level
        // (depth 3, depth>>2 == 0) that is rn2(1)=0, after which it returns
        // FALSE (no bones written — !wizard, and the harness has no bones file
        // anyway).  This one draw sits between the death blow and the next
        // segment's o_init shuffle, so emitting it keeps the RNG stream aligned
        // across the death boundary (seed0030 step-73).  savebones()/the actual
        // bones-file write is never reached here (bones_ok is FALSE).
        // This port keeps a parallel pre-formatted killer string in
        // game._killer_name; death paths that only filled game.killer (explode.c's
        // gas spore blast) leave it empty, so derive it from the real killer.
        if (!game._killer_name && game.killer?.name) {
            const { formatkiller } = await import('./topten.js');
            game._killer_name = formatkiller(256, how, false);
        }
        let bones_ok = false;
        if (how < GENOCIDED) {
            const { can_make_bones } = await import('./bones.js');
            bones_ok = can_make_bones();
        }
        // C ref: end.c:1206-1218 — maintain u.ugrave_arise for the special hows.
        {
            const { LEAVESTATUE: LEAVESTATUE_ } = await import('./const.js');
            const BURNING_ = 5, DISSOLVED_ = 6, STONING_ = 8, TURNED_SLIME_ = 9;
            if (how === PANICKED) game.u.ugrave_arise = NON_PM - 3;
            else if (how === BURNING_ || how === DISSOLVED_) game.u.ugrave_arise = NON_PM - 2;
            else if (how === STONING_) game.u.ugrave_arise = LEAVESTATUE_;
            else if (how === TURNED_SLIME_) {
                /* green slime may have been genocided after the hero was infected */
                const { name_to_pmidx } = await import('./makemon.js');
                const slime = name_to_pmidx('green slime');
                if (!((game.mvitals?.[slime]?.mvflags | 0) & G_GENOD))
                    game.u.ugrave_arise = slime;
            }
        }
        // C ref: end.c:1203-1204 — a boulder/statue still mid-flight from a
        // rolling-boulder trap when the hero dies gets dropped at its
        // recorded launch_drop_spot() square instead of vanishing; no RNG.
        if (bones_ok) {
            const { launch_in_progress, force_launch_placement } = await import('./trap.js');
            if (launch_in_progress()) force_launch_placement();
        }
        // C ref: end.c:1238 really_done() — `taken = paybill((how == ESCAPED)
        // ? -1 : (how != QUIT), silently)`, immediately after the bones_ok
        // computation and before display_nhwindow(WIN_MESSAGE) pages the
        // "You die..." line.  An angry shopkeeper the hero died next to takes
        // everything, and that message shares the death topline.
        // C ref: end.c:1232 done() — `fixup_death(how)`: drop/replace a
        // while-helpless reason that is the cause of death itself.
        fixup_death(how);
        let taken = false;
        if (how !== PANICKED && !stopprint) {
            const { paybill } = await import('./shk.js');
            const before = game._pending_message;
            taken = !!await paybill(how === ESCAPED ? -1 : (how !== QUIT ? 1 : 0), !!stopprint);
            // C ref: end.c:1239 — paygd(silently): the vault guard collects the
            // hero's gold ("Your N zorkmids goes into the Magic Memory Vault.").
            const { paygd } = await import('./vault.js');
            // C ref: pline.c vpline() `if (u.ux) flush_screen(1)` ->
            // display.c:2236 `if (disp.botl || disp.botlx) bot()`.  done() has
            // just forced u.uhp to 0 and set disp.botl, so the shopkeeper's
            // "takes all your possessions" pline redraws the status with HP:0.
            let redrawn = false;
            const redraw = () => {
                redrawn = true;
                if (game._pending_message !== before) { delete game._botlFrozen; d.freeze_botl(); }
            };
            // paygd() redraws between its message and freeinv() zeroing the $ field.
            await paygd(!!stopprint, redraw);
            if (!redrawn) redraw();
        }
        // C ref: end.c:1240 really_done() — clearpriests(): a priest away from
        // its own shrine level must not be saved into bones.
        if (how !== PANICKED) {
            const { clearpriests } = await import('./priest.js');
            await clearpriests();
        }

        if (stopprint) {
            // C ref: end.c disclose() — every one of its six category blocks
            // is gated on "!done_stopprint", so a 'q' answer to the wizard-
            // mode "Dump core?" query (set via done_stopprint++ in done2())
            // skips all of them outright; the tombstone is unreachable too
            // (outrip() requires how < GENOCIDED, and QUIT is 13).  What's
            // left is topten()'s wizard/discover branch: a bare score-skipped
            // notice, no table.
            await quit_final_message();
        } else {
            // C ref: end.c really_done() — the death tail.  This used to be
            // gated on `!wizard && !discover`, i.e. a wizard/explore hero who
            // answered 'y' to "Die?" got NO disclosure, NO tombstone and NO
            // score notice at all; C runs the identical really_done() for them
            // and only swaps topten()'s high-score table for the "score list
            // will not be checked" line (topten.c:725).  After the bones check,
            // display_nhwindow(WIN_MESSAGE, FALSE) pages the still-unseen
            // "You die..." top line with --More--, then disclose() offers its
            // six end-of-game queries before the tombstone/topten teardown.
            // C ref: end.c really_done() display_nhwindow(WIN_MESSAGE,
            // FALSE): a death notice or the turn-one "Do not pass Go" is
            // pending even when its writer used pline's soft topline state.
            // tty_display_nhwindow() returns at once while WIN_CANCELLED
            // (== WIN_STOP, set by an ESC'd --More--) is set.
            if (!game._winStop && (game._toplin === 1
                || (game._pending_message
                    && game._toplinSoft === game._pending_message))) {
                await d.topl_more();
                game._toplin = 0;
                game._toplinSoft = null;
                game._pending_message = '';
                // wintty.c:1876-1877: after more(), tty_clear_nhwindow(WIN_MESSAGE)
                // erases the paged line, so an automatic disclosure menu that
                // follows overlays a blank top row.
                game.nhDisplay?.clearRow?.(0);
            } else {
                // C ref: wintty.c:1880 forgets an acknowledged message without
                // erasing it. A subsequent automatic corner menu must retain it.
                await d.display_nhwindow_message();
            }
            // Acking that --More-- is where the deferred status redraw lands:
            // every frame from the first disclosure prompt on shows the zeroed
            // HP, while the "You die..." --More-- frames still show the value
            // done()'s own bot() left (nothing, when uhp was exactly -1).
            // An automatic ('+i') inventory listing asks nothing: select_menu()
            // holds bot_disabled, so the death-time status stays up until the
            // listing is gone (disclose() thaws it there).
            if (!auto_inventory_disclosure()) delete game._botlFrozen;
            // C ref: end.c really_done():1252-1262 — "needed for both
            // inventory disclosure and dumplog": for how != PANICKED, run
            // `discover_object(obj->otyp, TRUE, TRUE, FALSE)` over the pack
            // plus known/bknown/dknown/rknown=1 and set_cknown_lknown(), so
            // disclose()'s 'i' listing shows true names/enchantments.
            // The fourth argument is credit_hero and C passes FALSE here: a
            // DEAD hero is not credited with a Wisdom exercise for learning
            // what they were carrying (C even notes "observe_object not
            // necessary after discover_object").  Routing this through
            // fully_identify_obj() instead used makeknown(), i.e.
            // credit_hero TRUE, so every not-yet-name-known pack item spent
            // an extra exercise(A_WIS) rn2(19) that C never draws — the
            // whole post-death stream (savebones' mksobj(CORPSE) ->
            // next_ident/rndmonnum/start_corpse_timeout) then read one draw
            // late (mirror44 seed0108 idx 2465).
            if (how !== PANICKED) {
                const invmod = await import('./invent.js');
                const { discover_object } = await import('./o_init.js');
                const inv = Array.isArray(game.invent) ? game.invent
                    : (Array.isArray(game.gi?.invent) ? game.gi.invent : []);
                for (const obj of [...inv, ...contentsTree(stashBoxes())]) {
                    discover_object(obj.otyp, true, true, false);
                    obj.known = obj.bknown = obj.dknown = obj.rknown = 1;
                    invmod.set_cknown_lknown(obj);
                    // C ref: end.c really_done():1266 — resolve Schroedinger's
                    // cat now (rn2(2) in observe_quantum_cat, no cat made); a
                    // live cat leaves the box flag set and is scored later.
                    if (SchroedingersBox(obj)) {
                        if (!game._schroedingers_cat) {
                            const { observe_quantum_cat } = await import('./pickup.js');
                            await observe_quantum_cat(obj, false, false);
                            if (SchroedingersBox(obj)) game._schroedingers_cat = true;
                        } else {
                            obj.spe = 0;
                        }
                    }
                }
            }
            const clean = await disclose(how, taken);
            // C ref: end.c:1297-1298, dog.c:831: collect escaping pets now.
            // A ridden pet drops protected objects before entering mydogs.
            if (how === ESCAPED || how === ASCENDED) {
                const { keepdogs } = await import('./dog.js');
                await keepdogs(true);
            }
            // C ref: end.c really_done() — "finish_paybill should be called
            // after disclosure but before bones": the shopkeeper who took the
            // hero's possessions gets them dropped on the shop floor (the
            // rn2(5)/rn2(8) drop_upon_death() draws) BEFORE the grave and
            // corpse are made.
            if (bones_ok && taken) {
                const { finish_paybill } = await import('./shk.js');
                await finish_paybill();
            }
            const corpse = bones_ok ? await make_hero_corpse_and_grave(how) : null;
            // C ref: end.c:1351-1360 — announce arising even without bones.
            if (clean && (game.u?.ugrave_arise ?? NON_PM) >= LOW_PM) {
                const { monster_by_pmidx } = await import('./makemon.js');
                const { an } = await import('./objnam.js');
                const { display_nhwindow_message } = await import('./display.js');
                const arisen = monster_by_pmidx(game.u.ugrave_arise);
                if (arisen) {
                    await d.update_topl(`Your ${arisen.name === 'green slime'
                        ? 'revenant persists' : 'body rises from the dead'} as ${an(arisen.name)}...`);
                    await display_nhwindow_message();
                }
            }
            if (bones_ok) {
                // C ref: end.c:1367 — `if (!wizard || paranoid_query(
                // ParanoidBones, "Save bones?")) savebones(...)`.  Without
                // paranoid_confirmation:bones this is a plain yn() defaulting
                // to 'n'; with it, cmd.c:5643-5684 asks for a typed "yes".
                // 'n' skips the bones file but the game still ends.
                let save_bones = true;
                if (wizard && (((game.flags?.paranoia_bits) | 0) & PARANOID_BONES)) {
                    const { paranoid_query } = await import('./eat.js');
                    save_bones = await paranoid_query(true, 'Save bones?');
                } else if (wizard) save_bones = (await d.y_n('Save bones?', 'yn', 'n', false)) === 'y'; /* paranoid_ynq(): FALSE */
                if (save_bones) {
                    const { savebones } = await import('./bones.js');
                    await savebones(how, corpse || game._death_corpse || null);
                }
            }
            // C ref: end.c really_done() — a 'q' partway through disclose()
            // (this file's `clean`, C's global done_stopprint) skips the
            // tombstone/goodbye/summary text but topten()'s score notice
            // still runs; it is NOT a gate on calling really_done()'s tail
            // at all (that used to skip this entirely for a 'q' answer).
            await real_death_epilogue(how, wizard || discover, !clean);
        }
        // C ref: end.c really_done() ends in nh_terminate(): the process is
        // gone, so nothing after the fatal done() call may run (no extra RNG
        // draws or messages from the caller).  The outermost moveloop_core()
        // absorbs the sentinel.
        throw new NetHackGameOver();
    } else {
        // C ref: end.c:1119-1123 done() — `if (survive)` clears the killer
        // (life saving, or a wizard/explore hero declining "Die?").
        const killer = svk_killer();
        killer.name = '';
        game._killer_name = '';
        killer.format = KILLED_BY_AN;
    }
}

// C ref: topten.c topten() wizard/discover branch — reached once bones/
// disclose/tombstone are all unreachable (done_stopprint, how >= GENOCIDED):
// a blank line then "Since you were in wizard mode, the score list will not
// be checked." (no --More--, no table), and the game ends.
async function quit_final_message() {
    const disp = game?.nhDisplay;
    if (!disp?.putstr) {
        game.program_state = game.program_state || {};
        game.program_state.gameover = true;
        return;
    }
    const { nhgetch } = await import('./input.js');
    const NO_COLOR = 8; // terminal.js NO_COLOR
    const wizard = !!game.flags?.debug;
    disp.clearScreen();
    const msg = `Since you were in ${wizard ? 'wizard' : 'discover'} mode,`
        + ' the score list will not be checked.';
    disp.putstr(0, 1 + rawPrintBias(), msg, NO_COLOR, 0);
    // C ref: end.c really_done() tail — "if (done_stopprint) { raw_print("");
    // raw_print(""); }" right before nh_terminate(): two more blank-line
    // cursor advances (no visible text change) when quitting via 'q'.
    setFinalCursor(disp, (game._done_stopprint ? 4 : 2) + rawPrintBias());
    await nh_terminate();
}

// C ref: end.c done2() — the '#quit' command.  Confirms via paranoid_query
// (ParanoidQuit off: a plain "[yn] (n)" prompt, on: a typed "yes"), then in
// wizard mode offers ynq("Dump core?").  Declining the core dump either way
// falls through to done(QUIT); answering 'q' there sets done_stopprint,
// which done()/disclose() key off of to skip straight to the score-skipped
// notice.  The tutorial-abandon branch (no tutorial support in this port)
// and the 'y' core-dump branch (an immediate process abort with no further
// screens) aren't exercised by any recorded session.
export async function doquit() {
    const d = await deps();
    // C ref: end.c done2() — in the tutorial the first question offers to
    // abandon it; 'y' skips the paranoid_query and schedules the trip back to
    // u.ucamefrom.
    const u = game.u;
    const abandon_tutorial = !!u?.uz && u.uz.dnum === game.tutorial_dnum
        && (await d.y_n('Switch from the tutorial back to regular play?', 'yn', 'n')) === 'y';
    const { paranoid_ynq } = await import('./eat.js');
    const ParanoidQuit = (((game.flags?.paranoia_bits) | 0) & 0x0002) !== 0;
    if (abandon_tutorial
        || (await paranoid_ynq(ParanoidQuit, 'Really quit without saving?', false)) !== 'y') {
        // C ref: end.c:105 — the declined arm opens with
        // clear_nhwindow(WIN_MESSAGE), so the prompt line is wiped rather than
        // left standing under the next command.
        game._pending_message = '';
        game._toplin = 0;
        if (d.flush_screen) await d.flush_screen(1);
        if ((game.multi | 0) > 0) (await import('./hack.js')).nomul(0);
        if ((game.multi | 0) === 0 && u) {
            u.uinvulnerable = false; /* avoid ctrl-C bug -dlc */
            u.usleep = 0;
        }
        if (abandon_tutorial) {
            const { schedule_goto } = await import('./do.js');
            const { UTOTYPE_ATSTAIRS } = await import('./const.js');
            schedule_goto(u.ucamefrom, UTOTYPE_ATSTAIRS, 'Resuming regular play.', null);
        }
        return 0; // ECMD_OK: declined, keep playing
    }

    const wizard = !!game.flags?.debug;
    if (wizard) {
        const c = await d.y_n('Dump core?', 'ynq', 'q');
        if (c === 'q') game._done_stopprint = (game._done_stopprint || 0) + 1;
    }
    await done(QUIT);
    return 0;
}

// C ref: flag.h:110-115 — the six values flags.end_disclose[] can hold.
const DISCLOSE_PROMPT_DEFAULT_YES = 'y';
const DISCLOSE_PROMPT_DEFAULT_NO = 'n';
const DISCLOSE_PROMPT_DEFAULT_SPECIAL = '?'; // v/g only: prompt, default 'a'
const DISCLOSE_YES_WITHOUT_PROMPT = '+';
const DISCLOSE_NO_WITHOUT_PROMPT = '-';
const DISCLOSE_SPECIAL_WITHOUT_PROMPT = '#'; // v/g only: no prompt, use 'a'
// C ref: decl.c:54 `const char disclosure_options[] = "iavgco";` — the array
// order is inventory, attributes, vanquished, genocided, conduct, overview.
const disclosure_options = 'iavgco';

// C ref: end.c:477 should_query_disclose_option(category, &defquery) — map one
// end_disclose[] setting to {prompt?, default answer}.  Any value outside the
// six DISCLOSE_* constants falls through C's final `else` to prompt-with-'n'.
function should_query_disclose_option(end_disclose, category) {
    const disclose = end_disclose[category];
    switch (disclose) {
    case DISCLOSE_YES_WITHOUT_PROMPT:     return { ask: false, defquery: 'y' };
    case DISCLOSE_SPECIAL_WITHOUT_PROMPT: return { ask: false, defquery: 'a' };
    case DISCLOSE_NO_WITHOUT_PROMPT:      return { ask: false, defquery: 'n' };
    case DISCLOSE_PROMPT_DEFAULT_YES:     return { ask: true, defquery: 'y' };
    case DISCLOSE_PROMPT_DEFAULT_SPECIAL: return { ask: true, defquery: 'a' };
    default:                              return { ask: true, defquery: 'n' };
    }
}

// C ref: options.c:1442 optfn_disclose() req == do_set — parse the `disclose:`
// rc value into flags.end_disclose[].  Ported as the real character walk rather
// than a lookup of the two spellings the public corpus happens to use
// (`-i -a -v -g -c -o` and `yi ya yv yg yc yo`), because every other
// combination — `+i`, `#v`, `?g`, `disclose:all`, `!disclose`, `ki` (killed ->
// vanquished), `di` (dungeon -> overview) — is equally legal in an rc file.
function parse_end_disclose() {
    // C ref: options.c:7211 initoptions_init() — every category starts at
    // DISCLOSE_PROMPT_DEFAULT_NO.
    const end_disclose = {};
    for (const c of disclosure_options) end_disclose[c] = DISCLOSE_PROMPT_DEFAULT_NO;
    const raw = game.flags?.disclose;
    if (raw === undefined || raw === null) return end_disclose; // option absent
    // C: `op = string_for_opt(opts, TRUE)` yields empty_optstr for a bare
    // `disclose` with no ':value'; `!disclose` arrives with negated set.  Our
    // rc parser turns both of those into a boolean, so recover them here —
    // String(false) would otherwise be scanned as the letters f/a/l/s/e and set
    // the 'a' category.
    let negated = false, op;
    if (raw === true) op = '';
    else if (raw === false) { op = ''; negated = true; }
    else op = String(raw);
    // C: "disclose" without a value means "all with prompting" and negated
    // means "none without prompting".
    if (op === '' || op.toLowerCase() === 'all' || op.toLowerCase() === 'none') {
        if (op !== '' && op.toLowerCase() === 'none') negated = true;
        for (const c of disclosure_options)
            end_disclose[c] = negated ? DISCLOSE_NO_WITHOUT_PROMPT
                                      : DISCLOSE_PROMPT_DEFAULT_YES;
        return end_disclose;
    }
    const valid_settings = DISCLOSE_PROMPT_DEFAULT_YES + DISCLOSE_PROMPT_DEFAULT_NO
        + DISCLOSE_PROMPT_DEFAULT_SPECIAL + DISCLOSE_YES_WITHOUT_PROMPT
        + DISCLOSE_NO_WITHOUT_PROMPT + DISCLOSE_SPECIAL_WITHOUT_PROMPT;
    let prefix_val = null;
    for (const ch of op) {
        let c = ch.toLowerCase(); // C: lowc(*op) — a prefix may be capitalised
        if (c === 'k') c = 'v'; // killed -> vanquished
        if (c === 'd') c = 'o'; // dungeon -> overview
        if (disclosure_options.includes(c)) {
            if (prefix_val !== null) {
                let pv = prefix_val;
                // The two 'a' (sort-order) settings only mean anything for the
                // vanquished/genocided lists; elsewhere they degrade to yes.
                if (c !== 'v' && c !== 'g') {
                    if (pv === DISCLOSE_PROMPT_DEFAULT_SPECIAL) pv = DISCLOSE_PROMPT_DEFAULT_YES;
                    if (pv === DISCLOSE_SPECIAL_WITHOUT_PROMPT) pv = DISCLOSE_YES_WITHOUT_PROMPT;
                }
                end_disclose[c] = pv;
                prefix_val = null;
            } else {
                // "For backward compatibility, no prefix is required, and the
                // presence of a i,a,g,v, or c without a prefix sets the
                // corresponding value to DISCLOSE_YES_WITHOUT_PROMPT."
                end_disclose[c] = DISCLOSE_YES_WITHOUT_PROMPT;
            }
        } else if (valid_settings.includes(c)) {
            prefix_val = c;
        } else if (c === ' ') {
            /* do nothing */
        } else {
            // C: config_error_add("Unknown disclose parameter '%c'") then
            // `return optn_err` — the rest of the value is never scanned, but
            // the settings applied so far stand.
            break;
        }
    }
    return end_disclose;
}

// C ref: end.c:620 disclose(how, taken) — the six end-of-game disclosure
// queries, in disclosure_options order (i, a, v, g, c, o).  Content renderers:
// 'i' -> invent.js display_inventory_interactive(); 'a'/'c' -> insight.js
// show_attributes_disclosure()/show_conduct_disclosure(); 'v' -> insight.js
// list_vanquished(); 'o' -> extcmd-handlers.js
// show_overview_disclosure().  Every block is gated on !done_stopprint, which a
// 'q' answer sets — so 'q' suppresses the remaining queries AND (back in
// really_done) the tombstone window and the score list; returning `false` is how
// that reaches the caller.
// disclose()'s inventory step runs without a y/n query (end_disclose '+i').
function auto_inventory_disclosure() {
    const inv = Array.isArray(game.invent) ? game.invent
        : (Array.isArray(game.gi?.invent) ? game.gi.invent : []);
    if (!inv.length && !stashBoxes().some(Has_contents)) return false;
    const { ask, defquery } = should_query_disclose_option(parse_end_disclose(), 'i');
    return !ask && defquery === 'y';
}

async function disclose(how, taken = false) {
    const d = await deps();
    const end_disclose = parse_end_disclose();
    const inv = Array.isArray(game.invent) ? game.invent
        : (Array.isArray(game.gi?.invent) ? game.gi.invent : []);
    const final = (how >= PANICKED) ? 1 : 2; // ENL_GAMEOVERALIVE : ENL_GAMEOVERDEAD
    // C ref: decl.c ynqchars = "ynq"; queued ESC is validated by cmd.c:5559.
    const ynqchars = 'ynq';
    let stopprint = false;

    async function query(category, qbuf) {
        const { ask, defquery } = should_query_disclose_option(end_disclose, category);
        return ask ? await d.y_n(qbuf, ynqchars, defquery) : defquery;
    }

    const stashes = stashBoxes().filter(Has_contents);
    if (inv.length || stashes.length) {
        // C ref: end.c:626 — when a shopkeeper confiscated everything before the
        // hero died (paybill() returned TRUE), the question is about what they
        // HAD rather than about identifying what they still carry.
        const qbuf = taken
            ? `Do you want to see what you had when you ${(how === QUIT) ? 'quit' : 'died'}?`
            : 'Do you want your possessions identified?';
        const c = await query('i', qbuf);
        if (c === 'y') {
            const invmod = await import('./invent.js');
            // C ref: end.c disclose() / wintty.c tty_display_nhwindow(): when
            // disclosure is automatic, no query clears the prior tty screen.
            // The menu overlays the existing map and quit/death topline.
            game._disclose_inventory_auto = !should_query_disclose_option(end_disclose, 'i').ask;
            try {
                if (inv.length) await invmod.display_inventory_interactive(null, false);
            } finally {
                delete game._disclose_inventory_auto;
                delete game._botlFrozen;
            }
            // C ref: wintty.c erase_menu_or_text(): a full-screen (offx == 0)
            // inventory menu is torn down by docrt(), whose cls() blanks the
            // status window; no bot() runs before the container windows open.
            if (!(game._menuOffx > 0)) {
                game._statusClsBlank = true;
                game.botlx = true;
            }
            // C ref: end.c:641 `container_contents(gi.invent, TRUE, TRUE,
            // FALSE)` — one "Contents of the <box>:" window per carried
            // container, recursing into nested ones.
            await container_contents(inv, true, true, false);
            for (const box of stashes) await container_contents([box], true, true, false);
        }
        if (c === 'q') stopprint = true;
    }

    if (!stopprint) {
        const c = await query('a', 'Do you want to see your attributes?');
        if (c === 'y') {
            const { show_attributes_disclosure } = await import('./insight.js');
            await show_attributes_disclosure(final);
        }
        if (c === 'q') stopprint = true;
    }

    const insight = await import('./insight.js');
    if (!stopprint) {
        // C ref: insight.c:2826 list_vanquished(defquery, ask) — the prompt only
        // exists when some species has died.  ntypes > 1 widens the answer set to
        // ynaqchars ("[ynaq]"); with exactly one type 'a' is accepted but not
        // advertised, and a defquery of 'a' (from `disclose:#v` / `?v`) is
        // demoted to 'y' because there is nothing to sort.
        const ntypes = insight.vanquished_ntypes();
        if (ntypes > 0) {
            const q = should_query_disclose_option(end_disclose, 'v');
            let defquery = q.defquery;
            const resp = (ntypes > 1) ? 'ynaq\x1b' : 'ynq\x1b a';
            if (ntypes <= 1 && defquery === 'a') defquery = 'y';
            const c = q.ask
                ? await d.y_n('Do you want an account of creatures vanquished?', resp, defquery)
                : defquery;
            if (c === 'q') stopprint = true;
            // 'a' with more than one type first asks for a sort order via
            // set_vanq_order() inside list_vanquished().
            if (c === 'y' || c === 'a') await insight.list_vanquished(c, q.ask, true);
        }
    }
    if (!stopprint) {
        // C ref: end.c:665 list_genocided(defquery, ask): asks (ngone > 0) and
        // shows the "Genocided/Extinct species:" window itself.
        const q = should_query_disclose_option(end_disclose, 'g');
        const before = game.program_state_stopprint | 0;
        await insight.list_genocided(q.defquery, q.ask);
        if ((game.program_state_stopprint | 0) > before) stopprint = true;
    }

    if (!stopprint) {
        // C ref: end.c:670 — the question gains " and achievements" whenever
        // count_achievements() > 0 (u.uachieved is non-empty).
        const acnt = Array.isArray(game.u?.uachieved) ? game.u.uachieved.length : 0;
        const c = await query('c',
            `Do you want to see your conduct${(acnt > 0) ? ' and achievements' : ''}?`);
        if (c === 'y') {
            await insight.show_conduct_disclosure(final);
        }
        if (c === 'q') stopprint = true;
    }

    if (!stopprint) {
        const c = await query('o', 'Do you want to see the dungeon overview?');
        if (c === 'y') {
            const { show_overview_disclosure } = await import('./extcmd-handlers.js');
            await show_overview_disclosure(final, how);
        }
        if (c === 'q') stopprint = true;
    }

    if (stopprint) game._done_stopprint = (game._done_stopprint || 0) + 1;
    return !stopprint;
}

// C ref: end.c really_done() tail for a normal (non-wizard, non-discover)
// death: outrip() renders the tombstone into a TEXT window whose teardown
// pages two more blank --More-- acknowledgements, then topten() reports the
// score.  The scores "record" file is always empty in this harness (no
// state persists a real high-score list), so the just-died entry is always
// rank 1 ("You made the top ten list!"); other rank0/skip_scores branches
// of topten() are not reachable here.
// `scoreSkipped` == (wizard || discover): topten() then prints the "score list
// will not be checked" notice in place of the high-score table (topten.c:725)
// and the 'record' file is left alone.
async function real_death_epilogue(how, scoreSkipped = false, stopprint = false) {
    const disp = game?.nhDisplay;
    const { nhgetch } = await import('./input.js');
    if (!disp?.putstr) return;
    const { genl_outrip } = await import('./rip.js');
    const { roles, races, genders, aligns } = await import('./role.js');
    const u = game.u;
    const NO_COLOR = 8;
    const ATR_BOLD = 2;
    const ROWS = 24;
    const COLNO = 80;

    const plname = game.plname || game.svp?.plname || 'wizard';
    const female = !!game.flags?.female;
    // C ref: end.c really_done() — an ascended hero is "the Demigod(dess)".
    const roleName = (how === ASCENDED)
        ? (female ? 'Demigoddess' : 'Demigod')
        : (female && game.urole?.name?.f)
            ? game.urole.name.f
            : (game.urole?.name?.m || 'Adventurer');
    const inv = Array.isArray(game.invent) ? game.invent
        : (Array.isArray(game.gi?.invent) ? game.gi.invent : []);
    const possessions = inv.concat(stashBoxes());
    const umoney = money_toplevel(inv) + hidden_gold_inv(possessions);

    const uz = u?.uz || { dnum: 0, dlevel: 1 };
    const dungeonName = Is_astralevel(uz) ? 'The Astral Plane'
        : (dungeon_display_name(game.dungeons?.[uz.dnum]) || 'The Dungeons of Doom');
    // deepest_lev_reached(FALSE) approximated by the current depth (matches
    // outrip_and_score's own simplification for these single-descent deaths).
    const depth = (game.dungeons?.[uz.dnum]?.depth_start ?? 1) + (uz.dlevel | 0) - 1;

    const deepest2 = deepest_lev_reached_js(false) || depth;
    let tmp = umoney - (u?.umoney0 || 0);
    if (tmp < 0) tmp = 0;
    if (how < PANICKED) tmp -= Math.trunc(tmp / 10);
    tmp += 50 * (deepest2 - 1);
    if (deepest2 > 20) tmp += 1000 * ((deepest2 > 30) ? 10 : deepest2 - 20);
    if (how === ASCENDED && u.ualign.type === u.ualignbase[A_ORIGINAL]) {
        const subtotal = (u.urexp || 0) + tmp;
        tmp += u.ualignbase[A_CURRENT] === u.ualignbase[A_ORIGINAL] ? subtotal : Math.trunc(subtotal / 2);
    }
    // C ref: end.c:1452-1459: score the chain populated by keepdogs(TRUE).
    const pets = (how === ESCAPED || how === ASCENDED)
        ? (game.gm?.mydogs || []) : [];
    // C ref: end.c:1427-1449 — an escape or ascent scores the gems and amulets
    // in the pack (a glass gem counts as one worthless-glass slot) and the
    // artifacts, before the pets' hit points are added.
    let valuables_pts = 0;
    if (how === ESCAPED || how === ASCENDED) {
        const { base_oc_cost } = await import('./mkobj.js');
        for (const val of gv.valuables)
            for (let i = 0; val.list && i < val.size; i++) val.list[i].count = 0;
        get_valuables(possessions);
        for (const val of gv.valuables)
            for (let i = 0; val.list && i < val.size; i++)
                if (val.list[i].count !== 0)
                    valuables_pts += val.list[i].count * base_oc_cost(val.list[i].typ);
        await artifact_score(possessions, true, null);
    }
    let urexp = (u?.urexp || 0) + tmp + valuables_pts;
    for (const pet of pets) if (pet.mtame) urexp += pet.mhp;
    // C ref: end.c:1463 — a live Schroedinger's cat adds d(adj_lev(housecat), 8).
    const schroedcat = (how === ESCAPED || how === ASCENDED) && !!game._schroedingers_cat;
    if (schroedcat) {
        const { adj_lev, monster_by_pmidx } = await import('./makemon.js');
        const { d } = await import('./rng.js');
        let cat = null;
        for (let i = 0; !cat && i < 400; i++)
            if (monster_by_pmidx(i)?.name === 'housecat') cat = monster_by_pmidx(i);
        urexp += d(adj_lev(cat), 8);
    }
    u.urexp = urexp; // really_done() persists this before topten() reads it

    const deathText = game._killer_name || DEATHS[how] || 'died';
    const year = Math.trunc(yyyymmdd(getnow()) / 10000) % 10000; /* rip.c genl_outrip(): yyyymmdd(when) / 10000 */
    const moves = (game.moves == null ? 0 : (game.moves | 0));

    // C ref: end.c really_done() — every rip/goodbye/summary line is written
    // through `dump_forward_putstr(endwin, 0, str, done_stopprint)`, whose
    // 4th arg SKIPS the actual putstr() (dumplog-only) once done_stopprint is
    // set; `endwin` itself is never even created unless `!done_stopprint ||
    // flags.tombstone` (end.c:1390).  disclose()'s own 'q' answer sets that
    // SAME global, so a 'q' partway through disclosure (this session:
    // "attributes?" answered with ESC, which maps to 'q' when the response
    // set offers one) skips the whole tombstone+goodbye+summary block, not
    // just disclose()'s own remaining queries — only topten()'s score
    // notice below is unconditional.
    if (!stopprint) {
        const lines = [];
        // C ref: end.c:1393, genocide has no live stone even though dumplog does.
        const stone = how < GENOCIDED && game.flags?.tombstone !== false;
        if (stone) {
            lines.push('');
            for (const r of genl_outrip(plname, umoney, deathText, year)) lines.push(r);
            lines.push('');
            lines.push('');
        }
        lines.push(`${Goodbye(game.urole?.mnum)} ${plname} the ${roleName}...`);
        lines.push('');
        if (how === ESCAPED || how === ASCENDED) {
            const withcat = pets.length || schroedcat;
            if (withcat) {
                const { mon_nam } = await import('./do_name.js');
                lines.push(`You${pets.map((pet) => ` and ${mon_nam(pet)}`).join('')}`
                    + (schroedcat ? " and Schroedinger's cat" : ''));
            }
            lines.push(`${withcat ? '' : 'You '}${how === ASCENDED ? 'went to your reward' : 'escaped from the dungeon'}`
                + ` with ${urexp} point${plur(urexp)},`);
            // C ref: end.c:1481-1519 — list artifacts, then the valuables
            // (gems first, then amulets), greatest count first.
            const endwin = { lines };
            await artifact_score(possessions, false, endwin);
            const { base_oc_cost, mksobj } = await import('./mkobj.js');
            const { xname, obfree, currency } = await import('./invent.js');
            const { discover_object } = await import('./o_init.js');
            for (const val of gv.valuables) {
                if (!val.list) continue;
                sort_valuables(val.list, val.size);
                for (let i = 0; i < val.size; i++) {
                    const typ = val.list[i].typ, count = val.list[i].count;
                    if (count === 0) continue;
                    let pbuf;
                    if (objects_[typ].oc_class !== GEM_CLASS_ || typ <= LAST_REAL_GEM_) {
                        const otmp = mksobj(typ, false, false);
                        discover_object(otmp.otyp, true, true, false);
                        otmp.dknown = 1; /* seen it (blindness fix) */
                        otmp.known = 1;  /* for fake amulets */
                        setONAME(otmp, null);
                        otmp.quan = count;
                        pbuf = `${String(count).padStart(8)} ${xname(otmp)}`
                            + ` (worth ${count * base_oc_cost(typ)} ${currency(2)}),`;
                        obfree(otmp, null);
                    } else {
                        pbuf = `${String(count).padStart(8)} worthless piece${plur(count)}`
                            + ' of colored glass,';
                    }
                    lines.push(pbuf);
                }
            }
        } else {
            // C ref: end.c outrip_and_score():1523 — a fatal sky teleport
            // leaves the hero outside the dungeon, not on dungeon level 0.
            const outside = uz.dnum === 0 && uz.dlevel <= 0;
            lines.push(`You ${outside ? (uz.dlevel < 0 ? 'passed away' : ENDS[how]) : ENDS[how]}`
                + (outside ? ' beyond the confines of the dungeon'
                   : ` in ${dungeonName}${dungeon_level_phrase(uz, depth)}`)
                + ` with ${urexp} point${plur(urexp)},`);
        }
        lines.push(`and ${umoney} piece${plur(umoney)} of gold, after ${moves} move${plur(moves)}.`);
        lines.push(`You were level ${u?.ulevel || 1} with a maximum of ${u?.uhpmax || 0}`
            + ` hit point${plur(u?.uhpmax || 0)} when you ${ENDS[how]}.`);
        lines.push('');

        const MORE = '--More--';
        const drawMore = (row) => {
            for (let i = 0; i < MORE.length; i++) disp.setCell(i, row, MORE[i], NO_COLOR, 0);
            disp.setCursor(MORE.length, row);
        };

        // C ref: getline.c xwaitforspace(quitchars) behind every dmore() — only
        // " \r\n\033" dismiss; any other key rings the bell and waits again without
        // redrawing, so it records as a repeat of the same frame.
        const waitforspace = async () => {
            for (;;) {
                const k = await nhgetch();
                if (k === 27) game._dismissMore = 1;
                if (k === 32 || k === 13 || k === 10 || k === 27 || (game._dismissMore && k === game._dismissMore)) return k;
            }
        };

        // C ref: wintty.c process_text_window() — the endgame TEXT window is paged
        // 23 lines at a time with --More-- on row 23 of EVERY page (including the
        // last).  A death's text is exactly 24 lines (blank + 15 rip rows + 2 blank
        // + goodbye + blank + 3 summary + trailing blank), so it pages as a full
        // page then a blank one; a QUIT's is 6 lines -> a single page.
        const PAGE = ROWS - 1;
        // C ref: wintty.c compress_str() + tty_putstr() NHW_TEXT arm — a line of CO (80)
        // or more characters has its space runs squeezed and is then broken at the last
        // space before the final column, the remainder becoming the next window line.
        const wrapped = [];
        const text_putstr = (str) => {
            const CO = 80;
            if (str.length >= CO || str.includes('\n')) {
                str = str.replace(/\n/g, ' ').replace(/ +/g, ' ').replace(/^ /, '').replace(/ $/, '');
            }
            wrapped.push(str);
            if (str.length + 1 > CO) {
                let i = CO - 1;
                while (i && str[i] !== ' ' && str[i] !== '\n') i--;
                if (i) {
                    wrapped[wrapped.length - 1] = str.slice(0, i);
                    text_putstr(str.slice(i + 1));
                }
            }
        };
        for (const l of lines) text_putstr(l);
        const npages = Math.max(1, Math.ceil(wrapped.length / PAGE));
        let ripCancelled = false;
        for (let p = 0; p < npages && !ripCancelled; p++) {
            disp.clearScreen();
            for (let i = 0; i < PAGE; i++) {
                const t = wrapped[p * PAGE + i];
                if (t) disp.putstr(0, i, t, NO_COLOR, 0);
            }
            drawMore(ROWS - 1);
            ripCancelled = (await waitforspace()) === 27;
        }
    }

    // C ref: topten() — "assure minimum number of points": t0->points is
    // floored to 0 when under sysopt.pointsmin (always 1: POINTSMIN's
    // config-file floor is max(POINTSMIN,1)).
    const scorePoints = urexp < 1 ? 0 : urexp;

    // topten() real (non-wizard) output.
    // C ref: end.c:1579-1581 exits the tty before raw topten output.
    if (scoreSkipped) {
        // C ref: topten.c:725 — `if (wizard || discover) { if (how != PANICKED)
        // { topten_print(""); topten_print("Since you were in %s mode, the score
        // list will not be checked."); } goto showwin; }`.  No table, no record
        // update, and the window is still displayed.
        disp.clearScreen();
        // C ref: end.c really_done() tail — `if (done_stopprint) { raw_print("");
        // raw_print(""); }` runs right before nh_terminate(), AFTER topten()
        // returns: two more blank-line cursor advances with no visible text
        // change (see quit_final_message(), which already applies this for the
        // "Dump core?" 'q' path).  `stopprint` here is disclose()'s own 'q'
        // (this session: "attributes?" answered with ESC, which maps to 'q'),
        // so it needs the same +2.
        if (how !== PANICKED) {
            const msg = `Since you were in ${is_wizard() ? 'wizard' : 'discover'} mode,`
                + ' the score list will not be checked.';
            disp.putstr(0, 1 + rawPrintBias(), msg, NO_COLOR, 0);
            setFinalCursor(disp, (stopprint ? 4 : 2) + rawPrintBias());
        } else {
            setFinalCursor(disp, (stopprint ? 2 : 0) + rawPrintBias());
        }
        await nh_terminate();
        return;
    }
    const roleFC = roles[game.initrole]?.filecode || '?';
    const raceFC = races[game.initrace]?.filecode || '?';
    const genderFC = genders[female ? 1 : 0]?.filecode || '?';
    const alignFC = aligns.find(a => a.value === (u?.ualign?.type ?? 0))?.filecode || '?';
    // C ref: topten.c:694 formatkiller(t0->death, sizeof t0->death, how, TRUE);
    // its ", while <multi_reason>" tail only lands when it fits in DTHSZ + 1.
    let tableDeath = deathText;
    if ((game.multi ?? 0) < 0) {
        const room = 100 - deathText.length;
        const why = game.multi_reason;
        if (why && String(why).length + 9 <= room) tableDeath += `, while ${why}`;
        else if (17 <= room) tableDeath += ', while helpless';
    }
    // C ref: topten.c:684 t0->maxlvl = deepest_lev_reached(TRUE).
    const entry = {
        points: scorePoints, name: plname, plrole: roleFC, plrace: raceFC,
        plgend: genderFC, plalign: alignFC, death: tableDeath, dungeonName,
        deathdnum: uz.dnum, knoxDnum: -99, // Fort Ludios unreachable here
        deathlev: depth, maxlvl: deepest_lev_reached_js(true) || depth, hp: u?.uhp ?? 0, maxhp: u?.uhpmax ?? 0,
        urexp,
    };
    const tt = topten_list(entry);

    // C ref: topten.c topten() gates the "You made the top ten list!" banner,
    // outheader() and every table row on `!done_stopprint`, and end.c
    // really_done() then raw_print("")s twice before nh_terminate().  A 'q'
    // (or ESC) answer to any disclose() prompt therefore ends the process with
    // nothing more to show or read: the recorder's last step is the key that
    // answered the prompt, and its screen is the cleared tty with the cursor
    // below those blank lines.  The record file is still updated.  The one
    // exception is the HUP topten_print()s that are NOT gated on
    // done_stopprint: "You didn't beat your previous score of N points."
    // (between two blank lines) is raw_print()ed once the tty is gone, so that
    // frame is captured as the last one.
    if (stopprint) {
        topten_record_write(tt);
        disp.clearScreen();
        const row = rawPrintBias();
        if (tt.notbeaten) {
            raw_putstr(disp, row + 1, tt.notbeaten, NO_COLOR, 0);
            // topten_print("") x2 around the message, then really_done()'s two
            // raw_print("")s for done_stopprint.
            setFinalCursor(disp, row + 5);
            await nh_terminate();
        }
        // HUP topten_print("") (topten.c:754), then really_done()'s two
        // raw_print("")s: the screen the exit leaves, which takes no further
        // capture because the key that answered the prompt already took it.
        setFinalCursor(disp, row + 3);
        game.program_state = game.program_state || {};
        game.program_state.gameover = true;
        return;
    }

    // Blank --More-- acknowledgements (endwin teardown): two when the entry
    // makes the list (each of seed0030's diverse deaths scores real points and
    // gets the "You made the top ten list!" banner), one when it doesn't
    // (seed0009's Tutorial death, floored to 0 points; seed0030's Samurai quit).
    // (blank trailing page handled by the pager above)

    disp.clearScreen();
    // No-reset reference recorder: teardown clears the shadow, but preserves
    // the raw cursor (termcap.c:876-936, wintty.c:810-844).
    let row = rawPrintBias();
    const printLine = (text, so) => {
        raw_putstr(disp, row++, text, NO_COLOR, so ? ATR_BOLD : 0);
    };
    printLine('', false);              // C: HUP topten_print("") before the list
    if (tt.notbeaten) { printLine(tt.notbeaten, false); printLine('', false); }
    if (tt.banner) { printLine(tt.banner, false); printLine('', false); }
    if (!tt.skip_scores) printLine(topten_outheader(COLNO), false);
    for (const e of tt.shown) {
        if (e.blank) { printLine('', false); continue; }
        for (const l of topten_outentry(e.rank, e.entry, e.so, COLNO))
            printLine(l, e.so);
    }
    setFinalCursor(disp, row);
    topten_record_write(tt);

    await nh_terminate();
}

// ── the persistent 'record' (high-score) file ──
//
// C ref: topten.c topten().  RECORD survives from one game to the next, so in a
// multi-segment session every death after the first prints the WHOLE accumulated
// list, not just the fresh entry.  The harness shares one Web-Storage handle
// across a session's segments (frozen/score.sh: "storage ... makes save/restore
// + bones persist across segments"), which is what stands in for that file here.
const RECORD_KEY = 'nethack.record';
// sysopt: sys.c:66-69 clamps the config.h values.  PERS_IS_UID is 1 on unix, and
// every segment of a session runs as the same uid, so the "same person" half of
// the PERSMAX test is always TRUE and only the role filecode distinguishes.
const PERSMAX = 3, ENTRYMAX = 100, POINTSMIN = 1;

function topten_record_read() {
    const storage = game.storage;
    if (!storage || typeof storage.getItem !== 'function') return [];
    try {
        const blob = storage.getItem(RECORD_KEY);
        const arr = blob ? JSON.parse(blob) : null;
        return Array.isArray(arr) ? arr : [];
    } catch { return []; }
}

// C: the record file is rewritten (with the merged list) only when flg was set,
// i.e. only when this game's entry was inserted or an over-PERSMAX entry dropped.
function topten_record_write(tt) {
    const storage = game.storage;
    if (!tt.flg || !storage || typeof storage.setItem !== 'function') return;
    try { storage.setItem(RECORD_KEY, JSON.stringify(tt.list)); } catch { /*noop*/ }
}

// C ref: hacklib.c ordin(n).
function ordin(n) {
    const dd = n % 10;
    return (dd === 0 || dd > 3 || Math.trunc((n % 100) / 10) === 1) ? 'th'
         : (dd === 1 ? 'st' : dd === 2 ? 'nd' : 'rd');
}

// C ref: topten.c topten() — merge t0 into the record list, decide rank0 and
// which entries get displayed.  Returns { list, shown, banner, notbeaten, flg }.
function topten_list(t0) {
    const stored = topten_record_read();
    const list = [];
    let rank = 1, occ_cnt = PERSMAX, rank0 = -1, rank1 = 0, flg = 0;
    let notbeaten = null;
    for (let i = 0; ; i++) {
        // i >= stored.length is the zero-points sentinel a short record file
        // reads back as (readentry() at EOF).
        const src = i < stored.length ? stored[i] : null;
        const pts = src ? (src.points < POINTSMIN ? 0 : src.points) : 0;
        if (rank0 < 0 && pts < t0.points) {
            rank0 = rank++;
            list.push(t0);
            occ_cnt--;
            flg++;
        }
        if (pts === 0) break;
        const t1 = { ...src, points: pts };
        if (t1.plrole === t0.plrole && --occ_cnt <= 0) {
            if (rank0 < 0) {
                rank0 = 0;
                rank1 = rank;
                notbeaten = `You didn't beat your previous score of ${pts} points.`;
            }
            // occ_cnt < 0: this entry is over the per-person limit, so it is
            // dropped from the rewritten file (C reuses the node and continues).
            if (occ_cnt < 0) { flg++; continue; }
        }
        list.push(t1);
        if (rank <= ENTRYMAX) rank++;
        if (rank > ENTRYMAX) break;
    }

    let banner = null;
    if (flg && rank0 > 0) {
        banner = rank0 <= 10
            ? 'You made the top ten list!'
            : `You reached the ${rank0}${ordin(rank0)} place on the top ${ENTRYMAX} list.`;
    }
    if (rank0 === 0) rank0 = rank1;
    if (rank0 <= 0) rank0 = rank;

    // C ref: topten.c:843 skip_scores; flags.end_top/end_around/end_own come
    // from the scores option (options.js optfn_scores, defaults 3/2/false).
    const END_TOP = game.flags?.end_top ?? 3, END_AROUND = game.flags?.end_around ?? 2,
          END_OWN = game.flags?.end_own ?? false;
    const skip_scores = !END_TOP && !END_AROUND && !END_OWN;
    const shown = [];
    for (let i = 0; i < list.length && !skip_scores; i++) {
        const r = i + 1;
        if (!(r <= END_TOP
              || (r >= rank0 - END_AROUND && r <= rank0 + END_AROUND)
              || (END_OWN && list[i].name === t0.name))) continue;
        if (r === rank0 - END_AROUND && rank0 > END_TOP + END_AROUND + 1 && !END_OWN)
            shown.push({ rank: -1, entry: null, so: false, blank: true });
        if (r !== rank0) shown.push({ rank: r, entry: list[i], so: false });
        else if (!rank1) shown.push({ rank: r, entry: list[i], so: true });
        else {
            shown.push({ rank: r, entry: list[i], so: true });
            shown.push({ rank: 0, entry: t0, so: true });
        }
    }
    // C: "if (rank0 >= rank) outentry(0, t0, TRUE)" — this game's entry did not
    // make the list (or fell past its end), so it is appended rankless.
    if (rank0 >= rank) shown.push({ rank: 0, entry: t0, so: true });
    return { list, shown, banner, notbeaten, flg, skip_scores };
}

// C ref: topten.c outheader() — the column header line, padded so "Hp [max]"
// lands flush against the right edge (COLNO - 9 == where the padding stops).
function topten_outheader(COLNO) {
    let line = ' No  Points     Name';
    while (line.length < COLNO - 9) line += ' ';
    line += 'Hp [max]';
    return line;
}

// C ref: topten.c outentry(rank, t1, so) — format one score-list entry,
// word-wrapping across as many lines as needed so the "Hp [max]" column
// stays aligned at the right edge.  Handles the "escaped"/"ascended"
// branches (topten.c:973-984) plus the plain "died in <dungeon> [on level
// N]" contest death (starved/choked/poisoned/crushed/petrified); the
// astral-plane wording (topten.c:1004-1028) is not reachable here.  `so`
// (standout) pads each line to COLNO-1 for the bold render, matching the
// just-died entry.
function topten_outentry(rank, entry, so, COLNO) {
    let linebuf = rank ? String(rank).padStart(3) : '   ';
    // C: "%10ld", t1->points ? t1->points : u.urexp — a points-floored-to-0
    // entry still shows the raw score it would have had.
    const pts = entry.points ? entry.points : (entry.urexp || 0);
    linebuf += ` ${String(pts).padStart(10)}  ${entry.name.slice(0, 10)}`;
    linebuf += `-${entry.plrole}`;
    if (entry.plrace !== '?') linebuf += `-${entry.plrace}`;
    linebuf += `-${entry.plgend}`;
    if (entry.plalign !== '?') linebuf += `-${entry.plalign} `;
    else linebuf += ' ';

    let secondLine = true;
    const death = entry.death;
    // C: topten.c:973-984 — "escaped"/"ascended" get their own wording and
    // never carry a second line (a "died in <dungeon>" second line makes
    // no sense for either).
    if (death.startsWith('escaped')) {
        linebuf += `escaped the dungeon ${
            death.slice(7, 9) === ' (' ? death.slice(7 + 2) : ''}[max level ${entry.maxlvl}]`;
        // fixup for closing paren in "escaped... with...Amulet)[max..."
        const bp = linebuf.indexOf(')');
        if (bp >= 0) {
            linebuf = (entry.deathdnum === game.astral_level?.dnum)
                ? linebuf.slice(0, bp)
                : `${linebuf.slice(0, bp)} ${linebuf.slice(bp + 1)}`;
        }
        secondLine = false;
    } else if (death.startsWith('ascended')) {
        linebuf += `ascended to demigod${entry.plgend[0] === 'F' ? 'dess' : ''}-hood`;
        secondLine = false;
    } else {
        if (death.startsWith('quit')) { linebuf += 'quit'; secondLine = false; }
        else if (death.startsWith('died of st')) { linebuf += 'starved to death'; secondLine = false; }
        else if (death.startsWith('choked')) linebuf += `choked on h${entry.plgend[0] === 'F' ? 'er' : 'is'} food`;
        else if (death.startsWith('poisoned')) linebuf += 'was poisoned';
        else if (death.startsWith('crushed')) linebuf += 'was crushed to death';
        else if (death.startsWith('petrified by ')) linebuf += 'turned to stone';
        else linebuf += 'died';
        // C: svd.dungeons[t1->deathdnum].dname — resolved against the CURRENT game's
        // dungeon table, so a record entry written by an earlier game re-reads it.
        const dname = dungeon_display_name(game.dungeons?.[entry.deathdnum]) || entry.dungeonName;
        linebuf += ` in ${dname}`;
        if (entry.deathdnum !== entry.knoxDnum) linebuf += ` on level ${entry.deathlev}`;
        if (entry.deathlev !== entry.maxlvl) linebuf += ` [max ${entry.maxlvl}]`;
        if (death.startsWith('quit ')) linebuf += death.slice(4);
    }
    linebuf += '.';

    if (secondLine) {
        const d0 = death.charAt(0).toUpperCase() + death.slice(1);
        linebuf += `  ${d0}.`;
        linebuf = linebuf.replace('; the ', ', the ');
    }

    const printed = [];
    let lngr = linebuf.length;
    const hppos0 = COLNO - 10; // sizeof "  Hp [max]" - sizeof ""
    while (lngr >= hppos0) {
        let bp = linebuf.length;
        while (!(bp < linebuf.length && linebuf[bp] === ' ' && bp < hppos0)) {
            bp--;
            if (bp < 0) break;
        }
        if (15 >= bp) bp = hppos0 - 1;
        if (bp > 5 && linebuf.slice(bp - 5, bp) === ' [max') bp -= 5;
        const carry = linebuf[bp] !== ' ' ? linebuf.slice(bp) : linebuf.slice(bp + 1);
        printed.push(linebuf.slice(0, bp));
        linebuf = `${' '.repeat(15)} ${carry}`;
        lngr = linebuf.length;
    }

    const hpbuf = entry.hp <= 0 ? '-' : String(entry.hp);
    const hppos = COLNO - 7 - hpbuf.length;
    if (linebuf.length <= hppos) {
        while (linebuf.length < hppos) linebuf += ' ';
        linebuf += hpbuf;
        const pad = entry.maxhp < 10 ? '  ' : entry.maxhp < 100 ? ' ' : '';
        linebuf += ` ${pad}[${entry.maxhp}]`;
    }
    printed.push(linebuf);

    if (!so) return printed;
    return printed.map((t) => {
        let s = t;
        while (s.length < COLNO - 1) s += ' ';
        return s;
    });
}

// C ref: objnam.c an() — indefinite article.
import { an, plur, upstart } from './hacklib.js';

// C ref: end.c done_in_by() — the killer's real species survives a shape change.
async function killer_text_for_monster(mtmp) {
    const { ismnum, M_AP_MONSTER, G_UNIQ } = await import('./const.js');
    const { monster_by_pmidx, pmname_of_pmidx } = await import('./makemon.js');
    const { Mgender } = await import('./do_name.js');
    const { type_is_pname, the_unique_pm, an: article } = await import('./objnam.js');
    const ptr = mtmp.data;
    if (ptr.killer) return `killed by ${article(ptr.killer)}`;
    const champtr = ismnum(mtmp.cham) ? monster_by_pmidx(mtmp.cham) : ptr;
    const mimicker = mtmp.m_ap_type === M_AP_MONSTER;
    if (champtr && (champtr.pmidx !== ptr.pmidx || mimicker)) {
        const mgender = Mgender(mtmp);
        const realname = pmname_of_pmidx(champtr.pmidx, mgender);
        const fakeptr = mimicker ? monster_by_pmidx(mtmp.mappearance) : ptr;
        let fakename = pmname_of_pmidx(fakeptr.pmidx, mgender);
        const { is_vampshifter } = await import('./monmove.js');
        const vampire = is_vampshifter(mtmp);
        if (!mimicker && vampire && realname.includes('vampire')
            && fakename === 'vampire bat') fakename = 'bat';
        const shape = vampire || type_is_pname(fakeptr) ? fakename
            : the_unique_pm(fakeptr) ? `the ${fakename}` : article(fakename);
        let name = vampire ? `${realname} in ${shape} form`
            : `${realname} ${mimicker ? 'disguised as' : 'imitating'} ${shape}`;
        const { Hallucination_u } = await import('./display.js');
        const { canspotmon } = await import('./uhitm.js');
        if (Hallucination_u() && canspotmon(mtmp))
            name = `hallucinogen-distorted ${name}`;
        if (mtmp.minvis) name = `invisible ${name}`;
        const unique = mimicker && (ptr.geno & G_UNIQ)
            && (ptr.name !== 'high cleric' || mtmp.ispriest);
        return `killed by ${unique
            ? (type_is_pname(ptr) ? name : `the ${name}`) : article(name)}`;
    }
    // C ref: end.c:264-271 — a shopkeeper killer gets an honorific and NO
    // article (killer.format = KILLED_BY).  formatkiller() (topten.c:137) then
    // rewrites every ',' in the stored name to ';'; outentry() reverses it for
    // the on-screen topten table only (js/end.js:856), so the stored form must
    // carry the semicolon or the tombstone's word wrap comes out wrong.
    if (mtmp?.isshk) {
        // C ref: end.c:265 — shkname(mtmp) (a hallucinating hero draws a random
        // shopkeeper name off the core RNG here), shkname_is_pname() being a
        // '-'/'+'/'=' prefix on ESHK(mtmp)->shknam (no honorific then).
        const { shkname } = await import('./shkroom.js');
        const shknm = shkname(mtmp);
        const raw = mtmp.eshk?.shknam || '';
        const honorific = '-+='.includes(raw[0] || '\0') ? '' : (mtmp.female ? 'Ms. ' : 'Mr. ');
        const { Hallucination_u: hallu_shk } = await import('./display.js');
        const { canspotmon: spot_shk } = await import('./uhitm.js');
        const adj = `${mtmp.minvis ? 'invisible ' : ''}${
            hallu_shk() && spot_shk(mtmp) ? 'hallucinogen-distorted ' : ''}`;
        return `killed by ${adj}${honorific}${shknm}; the shopkeeper`;
    }
    // C ref: end.c:198-216, 217-222, 260-278 — the plain (non-imitator,
    // non-shopkeeper) killer: a unique monster is "the <name>" (KILLED_BY, no
    // article added later), a named ghost "the ghost of <name>", then
    // "invisible "/"hallucinogen-distorted " adjectives, then a ghost's "of
    // <name>", a priest/minion's m_monnam(), or the species with " called
    // <name>" for a named monster.
    const { m_monnam } = await import('./do_name.js');
    const given = MGIVENNAME(mtmp);
    const isghost = ptr?.name === 'ghost';
    let buf = '', by_an = true;
    if ((ptr.geno & G_UNIQ) && !(ptr.name === 'high cleric' && !mtmp.ispriest)) {
        if (!type_is_pname(ptr)) buf += 'the ';
        by_an = false;
    }
    if (isghost && given) { buf += 'the '; by_an = false; }
    if (mtmp.minvis) buf += 'invisible ';
    const { Hallucination_u: hallu_u } = await import('./display.js');
    const { canspotmon: spot_u } = await import('./uhitm.js');
    if (hallu_u() && spot_u(mtmp)) buf += 'hallucinogen-distorted ';
    if (isghost) {
        buf += 'ghost';
        if (given) buf += ` of ${given}`;
    } else if (mtmp.ispriest || mtmp.isminion) {
        buf += m_monnam(mtmp);
    } else {
        buf += pmname_of_pmidx(ptr.pmidx, Mgender(mtmp));
        if (given) buf += ` called ${given}`;
    }
    return `killed by ${by_an ? article(buf) : buf}`;
}
// C ref: end.c done_in_by(mtmp, how) — a monster killed the hero.  Announces
// "You die..." then runs done(how).
export async function done_in_by(mtmp, how = DIED) {
    const d = await deps();
    // C ref end.c:195 — You((how == STONING) ? "turn to stone..." : "die...").
    await d.update_topl(how === STONING ? 'You turn to stone...' : 'You die...');
    game._killer_mon = mtmp || null;
    if (mtmp) {
        /* killer_text_for_monster() builds "killed by <name>"; the real prefix depends on `how`
           (topten.c killed_by_prefix[]: "petrified by a cockatrice", "turned to slime by ...") */
        const { killed_by_prefix } = await import('./topten.js');
        const txt = await killer_text_for_monster(mtmp);
        game._killer_name = (how !== DIED && txt.startsWith('killed by ') && killed_by_prefix[how])
            ? killed_by_prefix[how] + txt.slice('killed by '.length) : txt;
        /* C ref: end.c:286-316 — multi_reason points into multireasonbuf as
           "<m_id>:<reason>"; when that monster is also the killer, cut the
           reason at its first space ("paralyzed by a ghoul" -> "paralyzed") so
           the death reads "killed by a ghoul, while paralyzed." */
        const mrb = game.multireasonbuf;
        const mrm = typeof mrb === 'string' ? /^(\d+):(.)/.exec(mrb) : null;
        if (mrm && game.multi_reason === mrb.slice(mrb.indexOf(':') + 1)
            && (mtmp.m_id >>> 0) === +mrm[1]) {
            const sp = mrb.indexOf(' ');
            if (sp >= 0) game.multireasonbuf = mrb.slice(0, sp);
            game.multi_reason = game.multireasonbuf.slice(game.multireasonbuf.indexOf(':') + 1);
        }
    }
    // C ref: end.c:326-340 — maintain u.ugrave_arise from the killer's type
    // before done(how)'s really_done() decides the corpse+grave/message fate.
    game.u = game.u || {};
    game.u.ugrave_arise = await compute_ugrave_arise(mtmp);
    await done(how);
}

export { done, savelife, DIED, ESCAPED };

// ═════════════════════════════════════════════════════════════════════════════
// INERT TRANSLATIONS of src/end.c — functions this file had no counterpart for.
//
// Nothing below is called from existing code.  They exist so a later, MEASURED
// pass can wire them up one call site at a time: reordering RNG draws forfeits
// every screen after the reorder, so translation and wiring are separate waves.
// Each keeps the C name, C control flow, and C order of operations (which is
// what fixes the draw order for whoever wires it up).
//
// TWO end.c symbols are NOT here because they are already ported under other
// names — a second copy would be the duplicate-reimplementation trap:
//   done2()      -> doquit() above (same body: paranoid_query "Really quit
//                   without saving?", wizard ynq "Dump core?", done(QUIT)).
//   really_done() -> folded into done()'s `if (!survive)` block above, plus
//                   real_death_epilogue() / outrip_and_score().
// ═════════════════════════════════════════════════════════════════════════════

// C ref: const.js has these but end.js only imports the two mvflags bits; pull
// in the rest separately rather than editing the existing import line.
import { ismnum as ismnum_, TIMEOUT as TIMEOUT_ } from './const.js';
import { rn2 as rn2_ } from './rng.js';
import { the_unique_obj } from './objnam.js';
import {
    objects as objects_, AMULET_CLASS as AMULET_CLASS_, GEM_CLASS as GEM_CLASS_,
    FIRST_REAL_GEM as FIRST_REAL_GEM_, LAST_REAL_GEM as LAST_REAL_GEM_,
    STATUE as STATUE_, BAG_OF_TRICKS as BAG_OF_TRICKS_, POT_WATER as POT_WATER_,
    AMULET_OF_YENDOR as AMULET_OF_YENDOR_, LARGE_BOX as LARGE_BOX_,
} from './mkobj.js';
import { Is_container as is_container_otyp } from './mkobj.js';

// hack.h:484-495 death codes end.js did not already name.
const CHOKING = 1, POISONING = 2, STARVING = 3, DROWNING = 4, BURNING = 5;
const STONING = 8, TURNED_SLIME = 9, TRICKED = 12;
// hack.h:602-604 killer.format.
const KILLED_BY_AN = 0, KILLED_BY = 1, NO_KILLER_PREFIX = 2;
// objects.h markers: MARKER(FIRST_AMULET, AMULET_OF_ESP) = 201,
// MARKER(LAST_AMULET, AMULET_OF_YENDOR) = 213,
// MARKER(LAST_GLASS_GEM, WORTHLESS_VIOLET_GLASS) = 469.
const FIRST_AMULET = 201, LAST_AMULET = AMULET_OF_YENDOR_, LAST_GLASS_GEM = 469;
// objects.h otyps artifact_score() scores alongside the real artifacts.
const BELL_OF_OPENING = 263, CANDELABRUM_OF_INVOCATION = 262,
      SPE_BOOK_OF_THE_DEAD = 409;
// potion otyp used by fuzzer_savelife()'s restore-ability remedy.
const POT_RESTORE_ABILITY = 298;
// objclass.h F_UNIQUE (mirrors the non-exported js/mkobj.js:173).
const F_UNIQUE = 64;
// flag.h:240 `fuzzer_off` — first value of the debug_fuzzer enum.
const fuzzer_off = 0;
// config.h:737 DUMPLOG_MSG_COUNT, and the build flag itself: the recorder's
// config.h leaves `#define DUMPLOG` commented out (line 669), so dumplog is
// compiled OUT and dump_everything() reduces to nhUse(how); nhUse(when).
const DUMPLOG = false;
const DUMPLOG_MSG_COUNT = 50;

// ── local stand-ins for helpers this port keeps private in other files ──

// C ref: hack.h isspace() as used by wordcount()/bel_copy1().
function isspace_(ch) { return ch === ' ' || ch === '\t' || ch === '\n'
                             || ch === '\v' || ch === '\f' || ch === '\r'; }

// C ref: hacklib.c nowrap_add(a, i) — saturating add used for u.urexp so a
// huge score cannot wrap negative.
function nowrap_add(a, i) {
    a = a | 0 ? a : (a || 0);
    return (a + i < 0) ? Number.MAX_SAFE_INTEGER : a + i;
}

// C ref: potion.c:75 set_itimeout(&which, val) — `*which &= ~TIMEOUT;
// *which |= itimeout(val)`.  js/ has no set_itimeout(); the pattern is inlined
// at its call sites (js/invent.js:3809).  Named with the trailing underscore so
// this end.c lane does not claim potion.c coverage for a private helper.
function set_itimeout_(cur, val) {
    return ((cur | 0) & ~TIMEOUT_) | Math.min(val, TIMEOUT_);
}

// C ref: objects.h OBJ_NAME(objects[otyp]).
function OBJ_NAME(o) { return o?.name || ''; }

// C ref: obj.h Has_contents / Is_container / SchroedingersBox.  js/invent.js
// (372/378) and js/pickup.js:154 keep private copies of these; end.js has none.
function Has_contents(obj) { return !!(obj?.cobj && obj.cobj.length); }
// C ref: obj.h:337 Is_container(o) == otyp in [LARGE_BOX..BAG_OF_TRICKS]. This
// port's otyp numbering runs LARGE_BOX=214..BAG_OF_TRICKS=220 (js/mkobj.js),
// NOT the literal C header values — js/invent.js:397-405 already carries this
// exact fix (its own comment: "the enumerated list stopped at BAG_OF_HOLDING,
// so a bag of tricks was never a container").
function Is_container(obj) {
    return is_container_otyp(obj?.otyp);
}
// C ref: obj.h SchroedingersBox(o) — a large box with spe==1 made by the
// bones/quantum-mechanic path; mirrors js/pickup.js:154.
function SchroedingersBox(obj) { return !!obj && obj.otyp === 216 && obj.spe === 1; }

// C ref: objnam.c the()/upstart()/thesimpleoname() — private in js/pickup.js
// (189/202) and js/do_name.js:411.

// C ref: win/tty/wintty.c putstr — the dumplog-only call sites below pass
// window 0 (no live dumplog window in this port), so this stays a no-op sink
// for them; container_contents() renders through extcmd-handlers.js's
// draw_corner_window() instead (frozen/terminal.js owns the real grid).
function putstr(win, _attr, str) {
    if (win && Array.isArray(win.lines)) win.lines.push(str);
}

// C ref: allmain.c gh.hero_seq == (svm.moves << 3) + hero moves this turn;
// mirrors the private js/apply.js:213.  gd.done_seq lives on the game state.
function hero_seq() { return game.hero_seq ?? ((game.moves | 0) << 3); }

// ── done1 / done_intr / done_hangup: the signal entry points ────────────────

// C ref: end.c:68 done1(sig) — the SIGINT handler and the keyboard-interrupt
// route into done2().  There are no POSIX signals in the replay harness, so the
// signal() calls have no counterpart; everything else translates.
export async function done1(_sig_unused) {
    // (void) signal(SIGINT, SIG_IGN);
    const iflags = game.iflags || (game.iflags = {});
    iflags.debug_fuzzer = fuzzer_off;
    if (game.flags?.ignintr) {
        // (void) signal(SIGINT, done1);
        const d = await deps();
        // clear_nhwindow(WIN_MESSAGE) — same mapping doquit()'s declined arm uses.
        game._pending_message = '';
        game._toplin = 0;
        // curs_on_u(); wait_synch();
        if (d.flush_screen) await d.flush_screen(1);
        if ((game.multi | 0) > 0) {
            const { nomul } = await import('./hack.js');
            nomul(0);
        }
    } else {
        await doquit(); // C: (void) done2()
    }
}

// C ref: end.c:154 done_intr(sig) — SIGINT during the endgame teardown: stop
// printing the rest of it, then ignore further SIGINT/SIGQUIT.
export function done_intr(_sig_unused) {
    game._done_stopprint = (game._done_stopprint || 0) + 1; // done_stopprint++
    // (void) signal(SIGINT, SIG_IGN); (void) signal(SIGQUIT, SIG_IGN);
}

// C ref: end.c:169 done_hangup(sig) — SIGHUP: note the hangup, disarm the
// handler, then fall into done_intr().
export function done_hangup(sig) {
    const ps = game.program_state || (game.program_state = {});
    ps.done_hup = (ps.done_hup || 0) + 1;
    // sethanguphandler(SIG_IGN);
    done_intr(sig);
}

// ── fixup_death ─────────────────────────────────────────────────────────────

// C ref: end.c:349 death_fixups[] — "some special cases for overriding
// while-helpless reason".
const death_fixups = [
    { why: STONING, unmulti: 1, exclude: 'getting stoned', include: null },
    { why: STARVING, unmulti: 0, exclude: 'fainted from lack of food',
      include: 'fainted' },
];

// C ref: end.c:366 fixup_death(how) — clear away while-helpless when the cause
// of death caused the helplessness ("petrified by <foo> while getting stoned").
export function fixup_death(how) {
    if (game.multi_reason) {
        for (let i = 0; i < death_fixups.length; ++i)
            if (death_fixups[i].why === how
                && death_fixups[i].exclude === game.multi_reason) {
                if (death_fixups[i].include) /* substitute alternate reason */
                    game.multi_reason = death_fixups[i].include;
                else /* remove the helplessness reason */
                    game.multi_reason = null;
                game.multireasonbuf = ''; /* dynamic buf stale either way */
                if (death_fixups[i].unmulti) /* possibly hide helplessness */
                    game.multi = 0;
                break;
            }
    }
}

// ── the dumplog pair (compiled out of the recorder build) ───────────────────

// C ref: windows.c:1366 dump_redirect(onoff) — swaps windowprocs for the
// dump_* set, but only when a dumplog file was opened; with none, in_dumplog
// is forced FALSE, which is what makes dump_everything()'s body unreachable
// here even if DUMPLOG were defined.
function dump_redirect(onoff_flag) {
    const iflags = game.iflags || (game.iflags = {});
    iflags.in_dumplog = game.dumplog_file ? onoff_flag : false;
}

// C ref: end.c:519 dump_plines() — the ^P message ring, oldest first, one space
// of indentation.  gs.saved_plines[] is a DUMPLOG_MSG_COUNT-entry circular
// buffer that this port does not keep (no saved_pline_index either), so the
// loop reads whatever ring the wiring pass installs.
export function dump_plines() {
    let buf = ' '; /* one space for indentation */
    putstr(0, 0, 'Latest messages:');
    const saved_plines = game.saved_plines || [];
    for (let i = 0, j = (game.saved_pline_index | 0); i < DUMPLOG_MSG_COUNT;
         ++i, j = (j + 1) % DUMPLOG_MSG_COUNT) {
        const strp = saved_plines[j];
        if (strp) {
            // copynchars(&buf[1], *strp, BUFSZ - 1 - 1)
            buf = ' ' + String(strp).slice(0, 254);
            putstr(0, 0, buf);
        }
    }
}

// C ref: end.c:542 dump_everything(how, when) — the whole end-of-game dump.
// Guarded exactly as C is: without DUMPLOG the function is `nhUse(how);
// nhUse(when);`, and even with it, dump_redirect() leaves in_dumplog FALSE
// unless a dumplog file was opened.  Statement order preserved; the parts with
// no js/ counterpart are named in comments rather than silently dropped.
export async function dump_everything(how, when) {
    if (!DUMPLOG) return; // C: #else nhUse(how); nhUse(when);
    dump_redirect(true);
    if (!game.iflags?.in_dumplog)
        return;

    // unported: init_symbols() — revert to the default symbol set.

    // unported: putstr(0, 0, getversionstring(pbuf, sizeof pbuf)); one-line
    // version ID including build date+time.
    putstr(0, 0, '');

    // game start and end date+time to disambiguate version date+time.
    // unported: yyyymmddhhmmss(ubirthday) / yyyymmddhhmmss(when).
    putstr(0, 0, '');

    // character name and basic role info.
    const female = !!game.flags?.female;
    putstr(0, 0, `${game.plname || ''}, ${game.u?.ualign?.adj || ''}`
        + ` ${female ? 'female' : 'male'} ${game.urace?.adj || ''}`
        + ` ${(female && game.urole?.name?.f) ? game.urole.name.f
                                              : (game.urole?.name?.m || '')}`);
    putstr(0, 0, '');

    // info about current game state.
    // unported: dump_map(); do_statusline1(); do_statusline2().
    putstr(0, 0, '');

    dump_plines();
    putstr(0, 0, '');
    putstr(0, 0, 'Inventory:');
    const I = await import('./invent.js');
    await I.display_inventory(null, true);
    const inv = Array.isArray(game.invent) ? game.invent : [];
    await container_contents(inv, true, true, false);
    // enlightenment(BASICENLIGHTENMENT | MAGICENLIGHTENMENT, final)
    const final = (how >= PANICKED) ? 1 : 2; // ENL_GAMEOVERALIVE : ENL_GAMEOVERDEAD
    const insight = await import('./insight.js');
    for (const ln of insight.enlightenment_lines(final)) putstr(0, 0, ln);
    putstr(0, 0, '');

    // overview of the game up to this point.
    // unported: show_gamelog(final) — js/insight.js:860 keeps it private.
    putstr(0, 0, '');
    // unported: show_spells() — ends with a blank line.
    const { show_skills } = await import('./weapon.js');
    await show_skills(); /* ends with a blank line */
    await insight.show_conduct_disclosure(final); // show_conduct(final)
    putstr(0, 0, '');
    const { show_overview_disclosure } = await import('./extcmd-handlers.js');
    await show_overview_disclosure(final, how); // show_overview(final, how)
    putstr(0, 0, '');
    await insight.list_vanquished('d', false);
    putstr(0, 0, '');
    await insight.list_genocided('d', false);
    putstr(0, 0, '');
    dump_redirect(false);
}

// ── the valuables machinery (really_done's ESCAPED/ASCENDED branch) ─────────

// C ref: decl.h:155 `struct valuable_data amulets[LAST_AMULET + 1 -
// FIRST_AMULET]` and decl.h:417 `gems[LAST_REAL_GEM + 1 - FIRST_REAL_GEM + 1]`
// (the extra slot collects every glass gem), wired up by decl.c:1132-1137 as
// gv.valuables = {gems, amulets, NULL} — GEMS FIRST, which is the order
// really_done() lists them in.
const N_AMULETS = LAST_AMULET + 1 - FIRST_AMULET;
const N_GEMS = LAST_REAL_GEM_ + 1 - FIRST_REAL_GEM_ + 1;
const ga = { amulets: Array.from({ length: N_AMULETS },
                                 () => ({ count: 0, typ: 0 })) };
const gg = { gems: Array.from({ length: N_GEMS },
                              () => ({ count: 0, typ: 0 })) };
export const gv = {
    valuables: [
        { list: gg.gems, size: N_GEMS },
        { list: ga.amulets, size: N_AMULETS },
        { list: null, size: 0 },
    ],
};

// C ref: end.c:763 get_valuables(list) — collect amulets and gems from an
// inventory or container list, ignoring all artifacts.  "The list always
// remains intact."  No RNG.
export function get_valuables(list) {
    let i;
    for (const obj of (list || [])) {
        if (Has_contents(obj)) {
            get_valuables(obj.cobj);
        } else if (obj.oartifact) {
            continue;
        } else if (obj.oclass === AMULET_CLASS_) {
            i = obj.otyp - FIRST_AMULET;
            if (!ga.amulets[i].count) {
                ga.amulets[i].count = obj.quan;
                ga.amulets[i].typ = obj.otyp;
            } else
                ga.amulets[i].count += obj.quan; /* always adds one */
        } else if (obj.oclass === GEM_CLASS_ && obj.otyp <= LAST_GLASS_GEM) {
            /* last+1: combine all glass gems into one slot */
            i = Math.min(obj.otyp, LAST_REAL_GEM_ + 1) - FIRST_REAL_GEM_;
            if (!gg.gems[i].count) {
                gg.gems[i].count = obj.quan;
                gg.gems[i].typ = obj.otyp;
            } else
                gg.gems[i].count += obj.quan;
        }
    }
}

// C ref: end.c:798 sort_valuables(list, size) — insertion sort, greatest count
// to the front; empty slots are left where they are.  No RNG.
export function sort_valuables(list, size) {
    let j;
    /* move greater quantities to the front of the list */
    for (let i = 1; i < size; i++) {
        if (list[i].count === 0)
            continue;              /* empty slot */
        const ltmp = { ...list[i] }; /* structure copy */
        for (j = i; j > 0; --j) {
            if (list[j - 1].count >= ltmp.count)
                break;
            list[j] = list[j - 1];
        }
        list[j] = ltmp;
    }
}

// C ref: end.c:825-846 — odds_and_ends() sits inside a `#if 0` block: it was
// used for 3.6.0/3.6.1 and Schroedinger's cat is handled in really_done() as of
// 3.6.2.  Translated for completeness; note the rn2(2) it draws, which is what
// moved into really_done()'s observe_quantum_cat() call.
const CAT_CHECK = 2;
export function odds_and_ends(list, what) {
    for (const otmp of (list || [])) {
        switch (what) {
        case CAT_CHECK: /* Schroedinger's Cat */
            /* Ascending is deterministic */
            if (SchroedingersBox(otmp))
                return !!rn2_(2);
            break;
        }
        if (Has_contents(otmp))
            return odds_and_ends(otmp.cobj, what);
    }
    return false;
}

// C ref: end.c:907 artifact_score(list, counting, endwin) — "called twice;
// first to calculate total, then to list relevant items".  No RNG.  C is void
// and synchronous; async here only because arti_cost/discover_object/currency
// live behind dynamic imports in this file.
export async function artifact_score(list, counting, endwin) {
    const { arti_cost, artiname } = await import('./artifact.js');
    const { discover_object } = await import('./o_init.js');
    const { currency } = await import('./invent.js');
    for (const otmp of (list || [])) {
        if (otmp.oartifact || otmp.otyp === BELL_OF_OPENING
            || otmp.otyp === SPE_BOOK_OF_THE_DEAD
            || otmp.otyp === CANDELABRUM_OF_INVOCATION) {
            const value = arti_cost(otmp);            /* zorkmid value */
            const points = Math.trunc(value * 5 / 2); /* score value */
            if (counting) {
                game.u.urexp = nowrap_add(game.u.urexp, points);
            } else {
                discover_object(otmp.otyp, true, true, false);
                /* not observe_object; dead characters don't observe */
                otmp.known = otmp.dknown = otmp.bknown = otmp.rknown = 1;
                /* assumes artifacts don't have quan > 1 */
                putstr(endwin, 0,
                    `${the_unique_obj(otmp) ? 'The ' : ''}`
                    + `${otmp.oartifact ? artiname(otmp.oartifact)
                                        : OBJ_NAME(objects_[otmp.otyp])}`
                    + ` (worth ${value} ${currency(value)}`
                    + ` and ${points} points)`);
            }
        }
        if (Has_contents(otmp))
            await artifact_score(otmp.cobj, counting, endwin);
    }
}

// ── fuzzer_savelife ─────────────────────────────────────────────────────────

// C ref: end.c:945 fuzzer_savelife(how) — "when dying while running the debug
// fuzzer, [almost] always keep going".  Reached only from done() when
// iflags.debug_fuzzer is set, which no recorded session does.
//
// DRAW ORDER (this is the part that matters when it gets wired):
//   rn2(done_seq > hero_seq + 2 ? 2 : 10)      gate
//   rn2(3)                                     ONLY if ismnum(u.ulycn)
//   [POT_WATER remedy: mksobj + peffects draws]
//   rn2(3)                                     ONLY if remedies != 0
//   [POT_RESTORE_ABILITY remedy: mksobj + peffects draws]
//   rn2(3 + 3 * remedies)
//   rn2(3) x8                                  per eligible property, in
//                                              prop.h index order 1..8
//   rn2(5 + 5 * remedies)                      drawn even though C's body is
//                                              empty ("might confer ...")
export async function fuzzer_savelife(how) {
    const ps = game.program_state || (game.program_state = {});
    /*
     * Some debugging code pulled out of done() to unclutter it.
     * 'done_seq' is maintained in done().
     */
    if (!ps.panicking && how !== PANICKED && how !== TRICKED) {
        await savelife(how);

        /* periodically restore characteristics plus lost experience levels or
           cure lycanthropy or both */
        if (!rn2_(((game.done_seq | 0) > hero_seq() + 2) ? 2 : 10)) {
            const { mksobj, bless } = await import('./mkobj.js');
            const { obfree } = await import('./invent.js');
            const { peffects } = await import('./potion.js');
            const u = game.u;
            let potion, proptim, remedies = 0;

            /* get rid of temporary potion with obfree() rather than useup()
               because it doesn't get entered into inventory */
            if (ismnum_(u.ulycn ?? -1) && !rn2_(3)) {
                potion = mksobj(POT_WATER_, true, false);
                bless(potion);
                await peffects(potion);
                obfree(potion, null);
                ++remedies;
            }
            if (!remedies || rn2_(3)) {
                potion = mksobj(POT_RESTORE_ABILITY, true, false);
                bless(potion);
                await peffects(potion);
                obfree(potion, null);
                ++remedies;
            }
            if (!rn2_(3 + 3 * remedies)) {
                /* confer temporary resistances for first 8 properties:
                   fire, cold, sleep, disint, shock, poison, acid, stone.
                   C indexes u.uprops[propidx].intrinsic/.extrinsic; this port
                   splits those into u.H<name> / u.E<name> (js/attrib.js:247),
                   so index -> name via prop.h's enum order. */
                for (let propidx = 1; propidx <= 8; ++propidx) {
                    const nm = PROP_NAMES_1_8[propidx];
                    if (!u[`H${nm}`] && !u[`E${nm}`]
                        && (proptim = rn2_(3)) > 0) /* 0..2 */
                        u[`H${nm}`] = set_itimeout_(u[`H${nm}`],
                                                    2 * proptim + 1); /* 3 or 5 */
                }
                ++remedies;
            }
            if (!rn2_(5 + 5 * remedies)) {
                /* might confer temporary Antimagic (magic resistance)
                 * or even Invulnerable */
            }
        }
        /* clear stale cause of death info after life-saving */
        const killer = svk_killer();
        killer.name = '';
        killer.format = 0;
        game._killer_name = ''; /* this port's parallel killer string */

        /*
         * Guard against getting stuck in a loop if we die in one of the few
         * ways where life-saving isn't effective.
         */
        const seq = game.done_seq | 0; /* C: gd.done_seq++ > ... (post-incr) */
        game.done_seq = seq + 1;
        if (seq > hero_seq() + 100) {
            if (!is_wizard())
                return false; /* can't deal with it */
            // unported: cmdq_add_ec(CQ_CANNED, wiz_makemap) — js/ has no cmdq.
        }

        return true;
    }
    return false; /* panic or too many consecutive deaths */
}

// C ref: prop.h:1-8 FIRE_RES..STONE_RES, as the H*/E* field names this port
// uses for intrinsic/extrinsic (js/artifact.js:546-551).
const PROP_NAMES_1_8 = [
    null, 'Fire_resistance', 'Cold_resistance', 'Sleep_resistance',
    'Disint_resistance', 'Shock_resistance', 'Poison_resistance',
    'Acid_resistance', 'Stone_resistance',
];

// ── container_contents ──────────────────────────────────────────────────────

// C ref: end.c:1594 container_contents(list, identified, all_containers,
// reportempty) — "used for disclosure and for the ':' choice when looting a
// container".  No RNG.
//
// The (box, FALSE, FALSE, TRUE) flavour is ALREADY LIVE, folded into
// js/extcmd-handlers.js render_container_contents() with the tty corner-window
// renderer inlined.  Do not wire this over that call site without replacing it
// — two copies of the same window is the duplicate-reimplementation trap.  The
// other flavour, disclose()'s (gi.invent, TRUE, TRUE, FALSE) recursion
// (end.c:641), is wired in disclose() below.
export async function container_contents(list, identified, all_containers,
                                         reportempty) {
    const I = await import('./invent.js');
    const { discover_object } = await import('./o_init.js');
    const { draw_corner_window } = await import('./extcmd-handlers.js');
    const { nhgetch } = await import('./input.js');
    const d = await deps();

    for (const box of (list || [])) {
        if (Is_container(box) || box.otyp === STATUE_) {
            if (!box.cknown || (identified && !box.lknown)) {
                box.cknown = 1; /* we're looking at the contents now */
                if (identified)
                    box.lknown = 1;
                I.update_inventory();
            }
            if (box.otyp === BAG_OF_TRICKS_) {
                continue; /* wrong type of container */
            } else if (box.cobj && box.cobj.length) {
                /* at this stage, the SchroedingerBox() flag is only set if the
                   cat inside the box is alive */
                const cat = SchroedingersBox(box);
                const lines = [{ text: `Contents of ${the(I.xname(box))}:` },
                                { text: '' }];
                /* C: buf[0] = buf[1] = ' ' — two leading spaces per item */
                if (box.cobj.length && !cat) {
                    // options.c defaults: sortloot 'l' (loot), sortpack on.
                    const sortloot_opt = game.flags?.sortloot ?? 'l';
                    const sortflags =
                        ((sortloot_opt === 'l' || sortloot_opt === 'f')
                             ? I.SORTLOOT_LOOT : 0)
                        | (game.flags?.sortpack !== false ? I.SORTLOOT_PACK : 0);
                    const sortedcobj = I.sortloot(box.cobj, sortflags, false,
                                                  null);
                    for (const srtc of sortedcobj) {
                        const obj = srtc.obj;
                        if (!obj) break;
                        if (identified) {
                            discover_object(obj.otyp, true, true, false);
                            obj.dknown = 1; /* observe_object unnecessary */
                            obj.known = obj.bknown = obj.rknown = 1;
                            if (Is_container(obj) || obj.otyp === STATUE_)
                                obj.cknown = obj.lknown = 1;
                        }
                        // doname_with_price() is private to js/invent.js;
                        // floor_object_name() is its exported wrapper (:545).
                        lines.push({ text: '  ' + I.floor_object_name(obj) });
                    }
                    I.unsortloot(sortedcobj);
                } else if (cat) {
                    lines.push({ text: "  Schroedinger's cat!" });
                }
                let maxcol = 0;
                for (const ln of lines) maxcol = Math.max(maxcol, ln.text.length + 1);
                draw_corner_window(lines, maxcol, '--More--', 0);
                // C ref: win/tty/wintty.c process_text_window() ->
                // dmore(cw, quitchars); decl.c quitchars = " \r\n\033" — any
                // other key rings the bell and leaves the window up (same
                // xwaitforspace() loop topl_more_ext already implements for
                // the plain --More--).
                for (;;) {
                    const k = await nhgetch();
                    if (k === 27) game._dismissMore = 1;
                    const kc = (k === 27) ? '\x1b' : String.fromCharCode(k);
                    if (kc === ' ' || kc === '\r' || kc === '\n' || kc === '\x1b'
                        || (game._dismissMore && k === game._dismissMore)) break;
                }
                // C ref: end.c:1658 destroys the contents window before
                // recursing or displaying the next container.
                await I.dismiss_invent_screen(true);
                if (all_containers)
                    await container_contents(box.cobj, identified, true,
                                             reportempty);
            } else if (reportempty) {
                // thesimpleoname(box) == the(xname(box)) (js/pickup.js:202)
                await d.pline(`${upstart(the(I.xname(box)))} is empty.`);
                // display_nhwindow(WIN_MESSAGE, FALSE)
            }
        }
        if (!all_containers)
            break;
    }
}

// ── the delayed-killer list ─────────────────────────────────────────────────

// C ref: decl.h svk.killer is `struct kinfo { name[]; format; id; next }` and
// the delayed killers hang off its .next chain.  This port keeps game.killer =
// {name, format} (js/explode.js:456, js/pickup.js:518); give it the id/next
// fields C's list walk needs.
//
// NOTE js/eat.js:1316 and js/monmove.js:7378 use a separate
// game._delayed_killer STRING for the two delayed killers they need.  A wiring
// pass must REPLACE those, not shadow them.
function svk_killer() {
    if (!game.killer)
        game.killer = { name: '', format: KILLED_BY_AN, id: 0, next: null };
    if (game.killer.next === undefined)
        game.killer.next = null;
    return game.killer;
}

// C ref: end.c:1707 delayed_killer(id, format, killername) — "set a delayed
// killer, ensure non-delayed killer is cleared out".
export function delayed_killer(id, format, killername) {
    const killer = svk_killer();
    let k = find_delayed_killer(id);

    if (!k) {
        /* no match, add a new delayed killer to the list */
        k = { id, format: 0, name: '', next: killer.next };
        killer.next = k;
    }

    k.format = format;
    k.name = killername ? killername : '';
    killer.name = '';
}

// C ref: end.c:1726 find_delayed_killer(id).
export function find_delayed_killer(id) {
    let k;
    for (k = svk_killer().next; k !== null && k !== undefined; k = k.next) {
        if (k.id === id)
            break;
    }
    return k || null;
}

// C ref: end.c:1738 dealloc_killer(kptr) — unlink and free one delayed killer.
export function dealloc_killer(kptr) {
    const killer = svk_killer();
    let prev = killer, k;

    if (!kptr)
        return;
    for (k = killer.next; k !== null && k !== undefined; k = k.next) {
        if (k === kptr)
            break;
        prev = k;
    }

    if (!k) {
        // impossible("dealloc_killer (#%d) not on list", kptr->id)
        const { impossible } = _display || {};
        if (impossible) impossible(`dealloc_killer (#${kptr.id}) not on list`);
    } else {
        prev.next = k.next;
        /* free(k); debugpline1("freed delayed killer #%d", kptr->id); */
    }
}

// C ref: end.c:1760 save_killers(nhfp) — write svk.killer plus every delayed
// killer, then (when freeing) drop the chain.  hack.h:971-972:
// update_file(nhfp) == mode & (COUNTING | WRITING), release_data == mode &
// FREEING.  js/storage.js is frozen and owns its own format, so Sfo_kinfo()
// here just appends the record to whatever sink nhfp carries.
export function save_killers(nhfp) {
    if (update_file(nhfp)) {
        for (let kptr = svk_killer(); kptr; kptr = kptr.next)
            Sfo_kinfo(nhfp, kptr, 'kinfo');
    }
    if (release_data(nhfp)) {
        const killer = svk_killer();
        while (killer.next) {
            const kptr = killer.next.next;
            /* free(svk.killer.next) */
            killer.next = kptr;
        }
    }
}

// C ref: end.c:1780 restore_killers(nhfp) — read svk.killer and re-allocate
// one successor per non-null .next as it comes back off the file.
export function restore_killers(nhfp) {
    for (let kptr = svk_killer(); kptr !== null && kptr !== undefined;
         kptr = kptr.next) {
        Sfi_kinfo(nhfp, kptr, 'kinfo');
        if (kptr.next) {
            kptr.next = { name: '', format: 0, id: 0, next: null };
        }
    }
}

// hack.h:964-972 mode bits; sfbase.c Sfo_/Sfi_ marshalling (coverage N/A).
function update_file(nhfp) { return ((nhfp?.mode | 0) & (COUNTING | WRITING)); }
function release_data(nhfp) { return ((nhfp?.mode | 0) & FREEING); }
function Sfo_kinfo(nhfp, kptr, _tag) {
    if (nhfp && Array.isArray(nhfp.records))
        nhfp.records.push({ name: kptr.name, format: kptr.format, id: kptr.id,
                            next: !!kptr.next });
}
function Sfi_kinfo(nhfp, kptr, _tag) {
    if (!nhfp || !Array.isArray(nhfp.records)) return;
    const rec = nhfp.records.shift();
    if (!rec) return;
    kptr.name = rec.name;
    kptr.format = rec.format;
    kptr.id = rec.id;
    kptr.next = rec.next ? kptr.next || {} : null;
}

// ── wordcount / bel_copy1 / build_english_list ──────────────────────────────

// C ref: end.c:1793 wordcount(p) — number of whitespace-separated words.
export function wordcount(p) {
    const s = String(p ?? '');
    let words = 0, i = 0;

    while (i < s.length) {
        while (i < s.length && isspace_(s[i]))
            i++;
        if (i < s.length)
            words++;
        while (i < s.length && !isspace_(s[i]))
            i++;
    }
    return words;
}

// C ref: end.c:1809 bel_copy1(inp, out) — copy ONE word from *inp, APPENDING at
// eos(out), and advance *inp past it.  C's char** / char* become a cursor
// object { s, i } and a buffer object { s }: `out += strlen(out)` is why out
// must be a mutable holder rather than a returned string.
export function bel_copy1(inp, out) {
    const s = String(inp.s ?? '');
    let i = inp.i | 0;
    /* out += strlen(out); -- eos() */
    while (i < s.length && isspace_(s[i]))
        i++;
    let word = '';
    while (i < s.length && !isspace_(s[i]))
        word += s[i++];
    out.s = (out.s || '') + word; /* *out++ = *in++; *out = '\0' */
    inp.i = i;
}

// C ref: end.c:1823 build_english_list(in) — "a b c" -> "a, b, or c".  Called
// from options.c for the autounlock/paranoid_confirmation value lists
// (js/cfgfiles.js:414 records it as not ported).
export function build_english_list(inp) {
    const p = { s: String(inp ?? ''), i: 0 };
    let words = wordcount(p.s);
    /* C allocs len + (words > 1 ? 3 + (words - 1) : 0) + 1 and starts the
       buffer empty because bel_copy1() appends. */
    const out = { s: '' };

    switch (words) {
    case 0:
        // impossible("no words in list")
        break;
    case 1:
        /* "single" */
        bel_copy1(p, out);
        break;
    default:
        if (words === 2) {
            /* "first or second" */
            bel_copy1(p, out);
            out.s += ' ';
        } else {
            /* "first, second, or third" */
            do {
                bel_copy1(p, out);
                out.s += ', ';
            } while (--words > 1);
        }
        out.s += 'or ';
        bel_copy1(p, out);
        break;
    }
    return out.s;
}
