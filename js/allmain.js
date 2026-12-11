// allmain.js — Main game loop.
// C ref: allmain.c — newgame, moveloop, moveloop_core.
//
// Game start-up (newgame) and the per-turn driver.
// Real mklev.js handles level generation for screen parity.

import { Half_physical_damage_hero, Hunger_hero, Wounded_legs_hero, Levitation_hero, Unchanging_hero } from './youprop.js';
import { ROLE_PM_BASE, FAST, COLNO } from './const.js';
import { NetHackPanic, NetHackGameOver } from './panic.js';
import { game, hooks, svc_context_run, register_process_static } from './gstate.js';
import { undo_vars } from './undo.js';
import { rn2, rnd, rn1 } from './rng.js';
import { nhgetch } from './input.js';
import { NO_COLOR, DEC_TO_UNICODE } from './terminal.js';
import { mklev, l_nhcore_init, u_on_upstairs, makelevel_fill_and_mineralize } from './mklev.js';
import { makedog, update_mlstmv } from './dog.js';
import { rhack, domove, dosearch, dosearch0, donull, monster_nearby, finish_do_repeat } from './cmd.js';
import { Hallucination_u, docrt, cls, bot, flush_screen, pline, topl_more, update_topl, have_warning, m_at, status_hold, bot_snapshot } from './display.js';
import { disp_cell_color } from './display.js';
import { vision_recalc, vision_reset, init_vision_globals, Blind } from './vision.js';
import { phase_of_the_moon, friday_13th, NEW_MOON, FULL_MOON, night } from './calendar.js';
import { init_objects } from './o_init.js';
import { init_dungeons, mark_level_saved } from './dungeon.js';
import { name_to_pmidx, monster_by_pmidx } from './makemon.js';
import { movemon, mcalcdistress, mcalcmove, base_mmove, fmonOrder } from './mon.js';
import { terrain_effects } from './mon.js';
import { run_regions, clear_regions } from './region.js';
import { makemon_rnd_spawn, flush_group_newsyms } from './makemon.js';
import { objects } from './mkobj.js';
import { mflags1_of, M1_CARNIVORE, M1_HERBIVORE, M1_METALLIVORE }
    from './monflags_data.js';
import { dosounds } from './sounds.js';
import { age_spells } from './spell.js';
import { newuhs, paranoid_query } from './eat.js';
import { sysopt } from './cfgfiles.js';
import { reset_eat } from './eat.js';
import { adj_erinys } from './makemon.js';
import { find_ac, u_init_skills_discoveries, moveloop_preamble_startup,
         race_attrmin, race_attrmax, u_init_inventory_attrs } from './u_init.js';
import { newhp, newpw, adjabil } from './exper.js';
import { com_pager_legacy } from './questpgr.js';
import { roles, races, aligns, genders, Hello, rankName, ROLE_PRIEST, randrole, quest_monster_fixups_for_role, align_str, plname_is_generic, plnamesuffix } from './role.js';
import { Unaware,
         ROLE_MALE, ROLE_FEMALE, NORMAL_SPEED, A_STR, A_WIS, A_INT, A_DEX, A_CON,
    SLT_ENCUMBER, MOD_ENCUMBER, HVY_ENCUMBER, EXT_ENCUMBER,
    A_ORIGINAL, A_CURRENT, Upolyd,
    Is_waterlevel, Is_airlevel, ismnum, POLY_NOFLAGS, TT_LAVA, In_endgame, TIMEOUT, INTRINSIC, WRITING,
    is_pool } from './const.js';
import { near_capacity, reroll_menu, setnotworn, freeinv, clear_splitobjs, worn_extrinsic, Slow_digestion, paintMenuLine, Breathless_hero } from './invent.js';
import { describe_decor } from './invent.js';
import { menuHeadStyle } from './menuattr.js';
import { exercise, acurr_eff, change_luck } from './attrib.js';
import { settrack } from './track.js';
import { nh_timeout, do_storms } from './timeout.js';
import { genTutorialLevel } from './tutorial.js';
import { find_level, recalc_mapseen } from './dungeon.js';
import { livelog_printf, LL_ACHIEVE, LL_DEBUG } from './livelog.js';
import { check_special_room } from './shkroom.js';
import { runtime_info_init } from './mdlib.js';
import { map_menu_cmd, mapped_menu_cmds, default_menu_cmds } from './options.js';
import { rcfile_mention_decor } from './options.js';

// C ref: allmain.c mvl_change is process-local, not part of saved context.
let mvl_change = 0;
register_process_static(() => { mvl_change = 0; });
undo_vars(() => [mvl_change], (v) => [mvl_change] = v, 'mvl_change');

const PM_KNIGHT = 4;
const PM_WIZARD = 12;

// Resolve the role's PM number from game.initrole (index or name).
function gameRoleMnum() {
    if (Number.isInteger(game.initrole))
        return roles[game.initrole]?.mnum ?? game.initrole;
    const name = String(game.initrole || '').toLowerCase();
    return roles.find((r) => r.name?.m?.toLowerCase() === name)?.mnum ?? null;
}

// C ref: role.c role_init() — the RNG-visible parts: the Master of Thieves'
// quest-monster fixup, the Archeologist/Wizard nemesis gender (the only quest
// monster with no gender flag, role.c:2059), and the Priest's borrowed pantheon
// (the only role with no gods of its own).
function role_init() {
    const role = roles[game.initrole];
    quest_monster_fixups_for_role(game.initrole, name_to_pmidx, monster_by_pmidx);
    const name = role?.name?.m?.toLowerCase();
    if (name === 'wizard' || name === 'archeologist')
        game.quest_nemgend = (rn2(100) < 50) ? 1 : 0;
    if (game.initrole === ROLE_PRIEST) {
        let pantheon;
        do {
            pantheon = randrole(false);
        } while (pantheon === ROLE_PRIEST);
        game.pantheon = pantheon;
    }
}

// C ref: u_init.c u_init_misc() — level-0 HP and Pw, then the handedness roll.
async function u_init_misc() {
    const g = game;
    g.u = g.u || {};
    g.u.ulevel = 0;
    g.u.uhp = g.u.uhpmax = g.u.uhppeak = newhp();
    g.u.uen = g.u.uenmax = g.u.uenpeak = newpw();
    await adjabil(0, 1);
    g.u.ulevel = g.u.ulevelmax = 1;
    // u.uhandedness = rn2(10) ? RIGHT_HANDED : LEFT_HANDED.
    g.u.uleft_handed = (rn2(10) === 0);
    // C ref: u_init.c u_init_misc() `u.uhunger = 900; u.uhs = NOT_HUNGRY;`
    g.u.uhunger = 900;
    g.u.uhs = 1 /* NOT_HUNGRY */;
    g.u.uhandedness = g.u.uleft_handed ? 1 /* LEFT_HANDED */ : 0 /* RIGHT_HANDED */;
}

// C ref: allmain.c welcome() — svp.plname (the name in play; "wizard" when a
// debug-mode game never got an explicit -u name).
export function welcomePlname() {
    return game.flags?.debug ? 'wizard' : (game.plname || 'Hero');
}

// C ref: allmain.c welcome(TRUE) — the " <align> [<gender>] <race> <role>" buf
// shared by the greeting pline and the "entered the dungeon" livelog line.
function welcomeBuf() {
    const role = roles[game.initrole];
    const race = races[game.initrace] || races[0];
    const align = aligns[game.initalign];
    const female = !!game.flags?.female;

    let buf = ` ${align?.adj || 'neutral'}`;
    // Gender word: only when role has no fixed female name and allows both.
    if (!role?.name?.f
        && (role?.allow & (ROLE_MALE | ROLE_FEMALE)) === (ROLE_MALE | ROLE_FEMALE))
        buf += ` ${female ? 'female' : 'male'}`;
    const roleNm = (female && role?.name?.f) ? role.name.f : role?.name?.m;
    buf += ` ${race.adj} ${roleNm}`;
    return buf;
}

// C ref: allmain.c welcome(TRUE) — startup greeting message text.
function welcomeMessage() {
    return `${Hello(gameRoleMnum())} ${welcomePlname()}, welcome to NetHack!`
        + `  You are a${welcomeBuf()}.`;
}

// C ref: allmain.c newgame()
export async function newgame(rc) {
    const g = game;
    // C ref: allmain.c newgame() `notice_mon_off()` — welcome messages come
    // before any monster is noticed; notice_mon_on() follows welcome(TRUE).
    (game.a11y || (game.a11y = {})).mon_notices_blocked = ((game.a11y || {}).mon_notices_blocked || 0) + 1;

    // C ref: mons[] is pristine at process start in C, and restore.c:727 calls
    // adj_erinys(u.ualign.abuse) when reloading a save.  This port runs many
    // games in one process and adj_erinys() mutates the shared mons[] /
    // MFLAGS1[] / MATTK[] tables, so reset the erinys to its abuse-0 state here
    // or a previous session's abuse would leak into this one.  No RNG.
    adj_erinys(0);

    // C ref: allmain.c newgame() init_objects(), role_init(), init_dungeons(),
    // u_init_misc(), in C's order.
    init_objects();
    /* role_init() -> plnamesuffix(): a generic name (typed at the first
       askname()) is blanked and asked for again */
    if (plname_is_generic() && game._askname) {
        game.plname = '';
        await game._askname();      /* no second genericusers test: do/while */
        plnamesuffix(true);
    }
    role_init();
    // C ref: dungeon.c init_dungeons() -> nhl_init() loads nhlib.lua, whose
    // shuffle of its alignment table is rn2(3) then rn2(2) before the dungeon
    // definition is read.
    rn2(3); rn2(2);
    init_dungeons();
    await u_init_misc();

    // C ref: allmain.c l_nhcore_init() — shuffle align[] for Lua
    // Consumes rn2(3), rn2(2) matching session indices 309-310
    l_nhcore_init();

    // Keep the full dungeon model init_dungeons() materialized (dungeons[],
    // sp_levchn[], branches[], tune[]); the wizard ^V print_dungeon level menu
    // and the dungeon.js lookups read it from _full_dungeon.
    g._full_dungeon = {
        dungeons: g.dungeons,
        branches: g.branches,
        sp_levchn: g.sp_levchn,
        n_dgns: g.n_dgns,
        tune: g.tune,
        knox_level: g.knox_level,
        stronghold_level: g.stronghold_level,
    };

    // The REAL dungeons[]/branches[] stay in place so later level generation,
    // e.g. a wizard ^V teleport to dlvl 2/3, sees the true branch placement:
    // mk_knox_portal() (mklev.c:2638) must judge Is_branchlev(&u.uz) against
    // the real Gnomish Mines branch entrance on dlvl 2-4.
    g.u = g.u || {};
    g.u.uz = { dnum: 0, dlevel: 1 };
    g.u.uz0 = { dnum: 0, dlevel: 0 }; /* u_init.c:979-984 */
    g.flags = g.flags || {};

    // C ref: allmain.c newgame() — role_init() sets gu.urole, gu.urace and
    // u.ualign.type BEFORE mklev(), and makemon()'s peace_minded() reads all
    // three: u.ualign.type/.record are the sgn test and the rn2(16 + record)
    // modulus, and gu.urace supplies race_peaceful/race_hostile's love/hate
    // masks.  They used to be assigned AFTER makelevel_fill_and_mineralize(), so
    // every room-fill monster saw ual=0 and a human hero: an orc Wizard's goblin
    // hit the human hatemask (M2_GNOME|M2_ORC) and returned hostile with NO
    // RNG, where C draws rn2(16) and rn2(5).  That one missing pair shifted the
    // whole rest of chargen, including the attribute rolls.
    {
        const at = aligns[game.initalign]?.value;
        if (at !== undefined) {
            g.u.ualign = g.u.ualign || {};
            g.u.ualign.type = at;
            if (g.u.ualign.record === undefined)
                g.u.ualign.record = roles[game.initrole]?.initrecord ?? 0;
        }
        // C ref: role.c `gu.urace = races[flags.initrace]` — the WHOLE entry.
        // Assigning only `adj` left urace.mnum/selfmask/filecode/noun undefined
        // for every reader in js/ (eat.js your_race, bones.js filecode,
        // invent.js, end.js, display.js showrace).
        if (!g.urace) g.urace = { ...(races[game.initrace] || races[0]) };
        // C ref: role.c role_init() `gu.urole = roles[flags.initrole]` also
        // runs before mklev(); mksobj()'s G_NOCORPSE fallback reads
        // gu.urole.mnum for a corpse made during level creation (makeniche's
        // iron-bars corpse).  newgame_real() replaces this after mklev.
        if (roles[game.initrole]) g.urole = { ...roles[game.initrole] };
    }

    // C ref: u_init.c u_init_misc() sets u.umonnum = u.umonster =
    // gu.urole.mnum, and allmain.c newgame() calls u_init_misc() (line 794)
    // BEFORE mklev() (line 807) — the same "must run before mklev" ordering
    // already applied to ualign/urace just above. mksobj_init()'s ARMOR_CLASS
    // switch reads Role_if(PM_SAMURAI) via umonnum to erodeproof a Samurai's
    // starting-level splint mail (mkobj.c:1104-1105 `svm.moves <= 1 ||
    // In_quest`). This port used to set umonnum only in u_init_role()
    // (js/u_init.js), which newgame() calls AFTER mklev(), so
    // umonnum was still undefined during the real level-1 room fill: the
    // lacquer branch never fired and mkobj_erosions() rolled the erosion RNG
    // (rn2(100)/rn2(80)/rn2(80)/rn2(1000)) that C skips for that armor piece,
    // desyncing every later draw in the fill loop (seed0030 segment 8, step
    // 1345 / idx 35947). u_init_role()'s own `if (umonnum == null)` guard
    // makes its later assignment a no-op once this has already run.
    g.u.umonnum = g.u.umonster = ROLE_PM_BASE + gameRoleMnum();
    // C ref: u_init.c:993 set_uasmon() right after umonnum = umonster = urole.mnum.
    // The role's player-monster form carries mresists (Barbarian/Healer MR_POISON,
    // Valkyrie MR_COLD, ...), so the FROMFORM bits (u.formprops) exist from turn 1
    // and survive sit.c attrcurse()'s `H... &= ~INTRINSIC`.
    (await import('./polyself.js')).set_uasmon(false);

    // Real mklev generates the level with correct room positions
    // Structural phase consumes RNG for rooms/corridors/doors/stairs
    await mklev();

    // C ref: mklev.c mklev(): getbones() returns before makelevel() and its
    // fill/mineralize phase when it loaded a legacy level.
    if (!g._bones_loaded) await makelevel_fill_and_mineralize();

    // C ref: dog.c makedog() - create the starting pet after level fill.
    await u_on_upstairs();
    // C ref: allmain.c:810 check_special_room(FALSE) — seeds u.urooms/u.ushops
    // for the starting square before the first move computes an entry delta.
    await check_special_room(false);
    // C ref: allmain.c:812 `if (MON_AT(u.ux, u.uy)) mnexto(m_at(u.ux, u.uy), RLOC_NOMSG)`
    // (a bones-level occupant of the arrival square moves aside).
    {
        const occupant = m_at(game.u.ux, game.u.uy);
        if (occupant) {
            const { mnexto } = await import('./mon.js');
            await mnexto(occupant, 0x0004 /* RLOC_NOMSG */);
        }
    }
    await makedog();

    // C ref: allmain.c newgame() u_init_inventory_attrs() — role/race
    // attributes and starting inventory, after makedog().
    u_init_inventory_attrs();
    await newgame_real(rc);
}

// Game start for roles whose real u_init ran (wizard/knight): render
// the real role/attrs/HP/Pw/AC, the legacy legend (if enabled) and the
// welcome line.  C ref: allmain.c newgame() lines ~815-843.
async function newgame_real(rc) {
    const g = game;
    const mnum = gameRoleMnum();
    const role = roles[game.initrole];

    // C ref: u_init.c u_init() — flags.initgend is copied to flags.female
    // BEFORE anything reads a rank title.  It used to be set ~30 lines below
    // the urole assignment, so `rankName(role, flags.female)` always saw
    // undefined and every female hero got the male rank ("Plunderer" for an orc
    // Barbarian where C says "Plunderess").
    g.flags = g.flags || {};
    // options.c:7352 defers mention_decor until after the tutorial query.
    const mentionDecor = g.flags.mention_decor;
    g.flags.mention_decor = false;
    if (g.flags.female === undefined) g.flags.female = (game.initgend === 1);

    // Wire up urole/urace/ualign and level for the status line.
    g.urole = { name: { m: role?.name?.m, f: role?.name?.f },
                // C ref: role.c roles[].allow (gender/race/alignment mask),
                // read by insight.c background_enlightenment().
                allow: role?.allow,
                rank: { m: rankName(game.initrole, !!g.flags?.female) },
                mnum,
                // C ref: role.c roles[] spell-statistics block; drives
                // spell.c percent_success().
                spel: role?.spel,
                // C ref: role.c roles[] ldrnum/guardnum/neminum — read by
                // domonnoise/mon.c quest-guardian code through gu.urole.
                ldrnum: hooks.quest_info?.(36), guardnum: hooks.quest_info?.(38),
                neminum: hooks.quest_info?.(37) };
    g.urace = { ...(races[game.initrace] || races[0]) };
    const alignType = aligns[game.initalign]?.value ?? 0;
    // C ref: attrib.c init_align — u.ualign.record = gu.urole.initrecord; and
    // u_init.c u_init_misc — u.ublesscnt = 300 (no prayers just yet), u.uluck =
    // 0.  ugangr (number of times the god has been angered) starts at 0.  These
    // feed pray.c can_pray()/angrygods() (p_type, maxanger) when the hero prays.
    g.u.ualign = { type: alignType, record: role?.initrecord ?? 0 };
    // C ref: u_init.c u_init_misc() — u.ualignbase[A_CURRENT] = u.ualignbase[A_ORIGINAL] = u.ualign.type.
    g.u.ualignbase = { [A_CURRENT]: alignType, [A_ORIGINAL]: alignType };
    g.u.ublesscnt = 300;
    // C ref: allmain.c newgame() init_artifacts() -> artifact.c
    // hack_artifacts(): the hero's role-gift and quest artifacts take the
    // hero's alignment.  Existence bookkeeping is left to mklev's own use.
    (await import('./artifact.js')).hack_artifacts();
    g.u.uluck = g.u.uluck ?? 0;
    g.u.moreluck = g.u.moreluck ?? 0;
    g.u.ugangr = g.u.ugangr ?? 0;
    g.u.ulevel = 1; g.u.ulevelmax = 1; g.u.uexp = 0;
    g.u.uz = g.u.uz || { dnum: 0, dlevel: 1 };
    g.u.umonnum = ROLE_PM_BASE + mnum;
    g.moves = 1;
    g.flags = g.flags || {};
    if (g.flags.female === undefined)
        g.flags.female = (game.initgend === 1);
    // Pre-find_ac armor class is 0 (matches the legend-step status line).
    g.u.uac = 0;

    init_vision_globals();
    vision_reset();
    vision_recalc(0);
    await cls();
    await docrt();
    await flush_screen(1);
    await bot();
    /* C ref: tty status fields are republished only when changed; the legend
       pager still shows the weapon/armor fields of the first bot(), which
       ran before u_init_inventory() (no weapon, nothing worn). */
    status_hold('weapon', 'Bare-hnds');
    status_hold('armor', 'Naked');
    status_hold('bareh', true);
    bot_snapshot(true);

    // C ref: allmain.c:817-823 — the OPTIONS=reroll confirm-or-reroll menu,
    // right after the first post-mklev bot() and before u_init_skills_
    // discoveries()/the legend pager below.  u_init_inventory_attrs() is
    // already a full, faithful port of C's own reroll body (init_attr(75) +
    // vary_init_attr() re-rolls St/Dx/Co/In/Wi/Ch, u_init_role()/u_init_race()
    // clears and regenerates starting inventory), so re-running it here is
    // the whole reroll, matching C exactly.
    let last_reroll_time = Math.floor(Date.now() / 1000), cur_reroll_time;
    let rerolls_this_second = 0;
    reroll: while (g.u.uroleplay?.reroll && await reroll_menu()) {
        if (sysopt.maxrerollrate > 0) {
            for (;;) {
                cur_reroll_time = Math.floor(Date.now() / 1000);
                if (last_reroll_time !== cur_reroll_time) {
                    last_reroll_time = cur_reroll_time;
                    rerolls_this_second = 1;
                    break;
                }
                if (rerolls_this_second < sysopt.maxrerollrate) {
                    ++rerolls_this_second;
                    break;
                }
                if (!await paranoid_query(true, 'Continue rerolling?'))
                    break reroll;
            }
        }
        g.u.uroleplay.numrerolls = (g.u.uroleplay.numrerolls | 0) + 1;
        u_init_inventory_attrs();
        await bot();
    }

    // C ref: allmain.c:824. Initialize skills, spell power and AC after the
    // first bot() but before the legacy pager. The already-published status
    // stays unchanged while the underlying hero state is ready for play.
    u_init_skills_discoveries();
    find_ac();

    // C ref: allmain.c — com_pager("legacy") when the legacy option is on.
    // The legend menu overlays the already-drawn map (clearing only its own
    // columns) and the status line underneath still shows pre-find_ac AC (0).
    const legacyOn = (g.flags?.legacy !== false);
    if (legacyOn) {
        await com_pager_legacy();
    }

    // C ref: allmain.c newgame():837-838 save_currentstate() under INSURANCE.
    // savelev(WRITING) purges detached monsters before writing the chain and
    // resets each engraving's text pointer to its buffer start.
    mark_level_saved(true);
    if (game.iflags?.purge_monsters) await (await import('./mon.js')).dmonsfree();
    await (await import('./engrave.js')).save_engravings(WRITING);

    // C ref: allmain.c:914 and pline.c:239-274. The greeting's pline owns
    // the flush. A hidden greeting must leave the published pre-AC status
    // intact, rather than forcing a redraw before message filtering.
    await pline(welcomeMessage());
    // C ref: allmain.c newgame():843-848 — notice_all_mons(TRUE) runs right
    // after welcome(TRUE), announcing every monster already visible from the
    // starting square (gated on the `spot_monsters` rc option).  Was entirely
    // missing here; notice_all_mons() itself only got called from a level
    // teleport (teleport.js), never from game start, so a spot_monsters
    // session's opening "You see X.--More--" screen(s) never appeared and
    // every following keystroke was fed to a game that hadn't blocked on them
    // the way C's recording did — an immediate, permanent input desync.
    // (notice_all_mons() itself pages the still-pending welcome line with its
    // own --More-- ONLY when it actually has something to announce — see
    // hack.js — so this call is a no-op, including its screen effects, for
    // every session that doesn't set spot_monsters.)
    const { notice_all_mons, notice_mon_on } = await import('./hack.js');
    notice_mon_on();
    /* C: `if (a11y.glyph_updates) dolookaround(); else notice_all_mons(TRUE);`
       (glyph_updates is the `mention_map` boolean) */
    if (g.flags?.mention_map) {
        const { dolookaround } = await import('./cmd.js');
        await dolookaround();
    } else {
        await notice_all_mons(true);
    }
    // C ref: allmain.c welcome(TRUE) — "guarantee that 'major' event category
    // is never empty": the very first gamelog line.
    livelog_printf(LL_ACHIEVE, `${welcomePlname()} the${welcomeBuf()} entered the dungeon`);

    // C ref: allmain.c moveloop_preamble() — runs right after newgame().
    // The moon-phase / Friday-the-13th greeting is the first thing printed
    // after welcome(); because the welcome line is still on the top line,
    // printing it forces a "--More--" on the welcome message first.
    const preambleShownMore = await moveloop_preamble_messages();

    // C ref: allmain.c moveloop_preamble() — the new-game-only rndencode/
    // seer_turn rolls fire right after the moon-phase/Friday-13th messages
    // (still inside moveloop_preamble(), before maybe_do_tutorial()/
    // moveloop_core()'s first real command read).
    await moveloop_preamble_startup();

    // C ref: allmain.c moveloop_preamble():74 — `reset_justpicked(gi.invent);
    // (void) pickup(1);` (autopickup at the initial location).  It sits between
    // the rnd(9000) and rnd(30) rolls in C but draws nothing itself on the
    // start square, so it goes after moveloop_preamble_startup() alongside the
    // other RNG-free tail of that routine.  Not calling it at all was invisible
    // while every recorded rc had mention_decor off AND nothing under the start
    // square; with 'mention_decor' this is what prints the "There is a
    // staircase up out of the dungeon here." that pages the moon-phase line.
    {
        const { pickup, reset_justpicked } = await import('./pickup.js');
        const { inventoryArray } = await import('./invent.js');
        reset_justpicked(inventoryArray());
        await pickup(1);
    }

    // C ref: allmain.c moveloop_preamble():91-110 — everything after the
    // new-game pickup(1) and BEFORE moveloop() calls maybe_do_tutorial():
    // encumber_msg() in case autopickup grabbed something heavy, a deferred
    // see_monsters(), u.uz0.dlevel = u.uz.dlevel (so u_on_newpos() stops treating
    // every move as a level change), context.move = 0 and in_moveloop = 1
    // (o_init.c discover_object()'s gem_learned() price hook and
    // dog.c initedog()'s first-pet livelog read it).
    // C ref: allmain.c moveloop_preamble() `disp.botlx = TRUE;` (for STATUS_HILITES):
    // the first moveloop_core() bot() is a full update (it is also where
    // botl.c's rndencode/update_all hack for the gold field fires).
    game.botlx = true;
    if (game.disp) game.disp.botlx = true;
    {
        const { encumber_msg } = await import('./invent.js');
        await encumber_msg();
    }
    if (game.defer_see_monsters) {
        game.defer_see_monsters = false;
        const { see_monsters } = await import('./display.js');
        await see_monsters();
    }
    game.u.uz0.dlevel = game.u.uz.dlevel;
    game.context.move = 0;
    game.program_state = game.program_state || {};
    game.program_state.in_moveloop = 1;

    // C ref: allmain.c moveloop() -> maybe_do_tutorial().  When the tutorial
    // wasn't disabled in the rc, a menu asking "Do you want a tutorial?" is
    // displayed; showing that menu flushes the pending top-line message,
    // which forces its "--More--" first (if not already acknowledged).
    if (!(await maybe_do_tutorial(preambleShownMore)) && find_level('tut-1'))
        await rcfile_mention_decor(rc); // allmain.c:588
    await rcfile_mention_decor(rc); // allmain.c:601
    if (mentionDecor !== undefined) g.flags.mention_decor = mentionDecor;
}

// C ref: allmain.c moveloop_preamble() — the new-game moon-phase /
// Friday-13th messages.  These are the second message after welcome(), so
// they trigger the welcome line's "--More--" prompt before being shown.
async function moveloop_preamble_messages() {
    const g = game;
    g.flags = g.flags || {};
    let shown = false;
    // unixmain.c prints the explore banner before moveloop_preamble().
    if (g.flags.explore || g.flags.discover || g.flags.playmode === 'explore') {
        await pline('You are in non-scoring explore/discovery mode.');
        shown = true;
    }
    // C ref: allmain.c:56-67. Luck changes after each pline returns, so a
    // pager still sees the state from before the message it interrupts.
    g.flags.moonphase = phase_of_the_moon();
    if (g.flags.moonphase === FULL_MOON) {
        await pline('You are lucky!  Full moon tonight.');
        change_luck(1);
        shown = true;
    } else if (g.flags.moonphase === NEW_MOON) {
        await pline('Be careful!  New moon tonight.');
        shown = true;
    }
    g.flags.friday13 = friday_13th();
    if (g.flags.friday13) {
        await pline('Watch out!  Bad things can happen on Friday the 13th.');
        change_luck(-1);
        shown = true;
    }
    return shown;
}

// C ref: allmain.c maybe_do_tutorial() + options.c ask_do_tutorial().
// When the tutorial option wasn't set in the rc, a NHW_MENU asking the
// player is displayed.  Our recorded sessions all answer "no".
async function maybe_do_tutorial(preambleShownMore) {
    const g = game;
    if (g.tutorial_set_in_config) {
        // C ref: options.c ask_do_tutorial() — a tutorial option set in the rc,
        // on or off, is obeyed without asking.  "OPTIONS=!tutorial" => no
        // prompt and no tutorial; "OPTIONS=tutorial" => no prompt, straight to
        // the deferred "Entering the tutorial." goto.
        if (!g.flags.tutorial) return;
        await do_tutorial_goto();
    } else {
        // Showing the menu flushes the pending top-line message.  If the moon
        // phase preamble already paged the welcome line, the message currently
        // on the top line is the preamble; otherwise it's the welcome line, or
        // nothing at all, if that line had wrapped and paged itself already
        // (see the same guard above).
        // C ref: wintty.c tty_display_nhwindow(NHW_MENU): `if (toplin ==
        // TOPLINE_NEED_MORE) tty_display_nhwindow(WIN_MESSAGE, TRUE)`, whose
        // `cw->flags & WIN_CANCELLED` (== WIN_STOP) test returns before more()
        // when ESC dismissed the welcome line's --More--.
        if (game._pending_message && !game._winStop) await topl_more();
        await ask_do_tutorial();
    }

    // C ref: maybe_do_tutorial() tutorial-yes branch — ask_do_tutorial() set up
    // game._tutorial_level via do_tutorial_goto().  Page the deferred-goto
    // "Entering the tutorial." message (over the previous level), then swap in
    // the tutorial level and present its arrival.
    if (g._tutorial_pending_enter) {
        g._tutorial_pending_enter = false;
        // Step-13 screen: "Entering the tutorial.--More--" over the previous
        // level (game.level not yet swapped).
        await pline('Entering the tutorial.');
        // C: the --More-- comes from the docrt()/cls() of goto_level() finding
        // toplin == NEED_MORE.  After an ESC'd --More-- (WIN_STOP) the message
        // is silently accumulated, toplin stays empty, and no --More-- shows.
        if (!game._winStop) await topl_more();
        // C more(): ttyDisplay->toplin = TOPLINE_EMPTY once the line is paged, so
        // the arrival's first message starts a fresh line instead of paging this
        // one a second time.
        game._toplin = 0;
        await enter_tutorial_level();
        return true;
    }
}

// Deferred entry to the freshly-generated tut-1 level: swap game.level, place
// the hero on the teleport_region, then present the arrival (the hero stands on
// the "Move around with ..." engraving, so the engraving "feel" message pages).
async function enter_tutorial_level() {
    const g = game;
    // C ref: do.c:1509-1510 goto_level() runs tutorial(TRUE) -> nhlib.lua
    // tutorial_enter() -> nh.gamestate() BEFORE the level is made and before the
    // Tourist's new-level more_experienced(): the saved copy of `u` (restored
    // verbatim on tutorial exit) must not include the tutorial's XP.
    await sequester_inventory_for_tutorial();
    // C ref: do.c:1637,1642 goto_level() vision_recalc(2) and update_mlstmv() before savelev() of the
    // level being left (whose lastseentyp genTutorialLevel() already set aside): the hero's starting
    // level is kept so leaving the tutorial re-enters it (not remade).
    const tutorialSeen = g.lastseentyp;
    g.lastseentyp = g._tutorial_prev_lastseentyp;
    vision_recalc(2);
    await update_mlstmv();
    g.lastseentyp = tutorialSeen;
    mark_level_saved();
    (g._level_store ||= {})[`${g.u.uz.dnum}:${g.u.uz.dlevel}`] = {
        level: g.level, stairs: g.stairs, omoves: g.moves ?? 0,
        billobjs: g.billobjs,
        utrack: g._utrack, utcnt: g._utcnt, utpnt: g._utpnt,
        regions: g.regions, regionMoves: g.moves ?? 0,
        updest: g.updest, dndest: g.dndest,
        exclusion_zones: g.exclusion_zones, lastseentyp: g._tutorial_prev_lastseentyp,
    };
    g._tutorial_prev_lastseentyp = null;
    // C ref: save.c savelev() -> save_regions(), whose release_data() arm runs
    // clear_regions(): the region list belongs to the level being left (e.g. a
    // themed cloud room on the starting level), so it must not stay live and
    // paint gas-cloud glyphs over the tutorial map.
    clear_regions();
    g.billobjs = [];
    g.level = g._tutorial_level;
    g.stairs = g._tutorial_stairs || null;
    [g.updest, g.dndest] = g._tutorial_dests;
    g.fmon = g.level.monsters;
    g._in_tutorial = true;

    // Now u.uz officially becomes the tutorial level (status -> "Tutorial:1").
    const dest = g._tutorial_dest || { dnum: g.tutorial_dnum, dlevel: 1 };
    g.u.uz = { dnum: dest.dnum, dlevel: dest.dlevel };
    // C ref: do.c:1697 goto_level() — the deepest level reached in this dungeon.
    const dng = g.dungeons?.[dest.dnum];
    if (dng && dest.dlevel > (dng.dunlev_ureached | 0)) dng.dunlev_ureached = dest.dlevel;

    // C ref: do.c goto_level() `if (new)` — describe_level(dloc, 2) logs
    // "entered level 1, the Tutorial" (LL_DEBUG, still listed by #chronicle).
    livelog_printf(LL_DEBUG, 'entered level 1, the Tutorial');
    // C ref: do.c:1961 goto_level() `if (new)` — a Tourist gets reward XP of
    // level_difficulty() for each new level, the tutorial included.
    {
        const PM_TOURIST = 10;   /* role index, as in do.js goto_level() */
        if (g.urole?.mnum === PM_TOURIST) {
            const { level_difficulty } = await import('./dungeon.js');
            const { more_experienced, newexplevel } = await import('./exper.js');
            more_experienced(level_difficulty(), 0);
            await newexplevel();
        }
    }
    // C ref: do.c:1967 goto_level() `assign_level(&u.uz0, &u.uz)` — without it
    // domagicportal()'s `!on_level(&u.uz, &u.uz0)` guard made the tutorial's
    // exit portal inert (uz0 still named the starting level).
    g.u.uz0 = { dnum: g.u.uz.dnum, dlevel: g.u.uz.dlevel };
    mark_level_saved(true);

    // Hero placement: teleport_region {9,3} (Lua) -> abs cell {12,6}.
    g.u.ux = g.u.ux0 = 12; g.u.uy = g.u.uy0 = 6; // dungeon.c:1624 u_on_newpos() on a new level
    g.u.dx = 0; g.u.dy = 0;
    // C ref: dungeon.c u_on_newpos() — a new level leaves iflags.terrain_typ
    // unclassified (MAX_TYPE) so the arrival re-runs classify_terrain().
    (g.iflags = g.iflags || {}).terrain_typ = 37; /* MAX_TYPE */
    if (g.u.umovement == null) g.u.umovement = NORMAL_SPEED;
    // C ref: do.c:1633,1994 goto_level() check_special_room(TRUE), then
    // (FALSE): the room lists restart on the tutorial level.
    const { check_special_room } = await import('./shkroom.js');
    await check_special_room(true);
    await check_special_room(false);

    // Reset vision for the new level and redraw.  C ref: goto_level() ->
    // vision_reset(); docrt(); flush_screen(-1).
    g.vision_full_recalc = 0;
    vision_reset();
    vision_recalc(0);
    await docrt();
    await bot();      // status line now shows "Tutorial:1" (In_tutorial true).
    await flush_screen(1);

    // C ref: arrival on an engraved square reads the engraving aloud: first
    // "Something is engraved here on the floor.", then "You read: <text>." —
    // each paged with --More--.  These are the recorded step-14 / step-15
    // screens.  No PRNG (the engraving is non-degradable).
    // C ref: do.c goto_level() pickup(1) -> check_here() -> describe_decor()
    // (pickup.c:437): tut-1.lua turned mention_decor on, so prev_decor is set.
    await describe_decor();
    const ep = engr_at_tut(g.u.ux, g.u.uy);
    if (ep) {
        if (ep.engr_type === 3 /*BURN*/)
            await pline('Something is burned into the floor here.');
        else
            await pline('Something is engraved here on the floor.');
        // C ref: topl.c more() — an ESC at the earlier --More-- set WIN_STOP,
        // so these plines are swallowed and there is nothing to page.
        if (!g._winStop) await topl_more();
        await pline(`You read: "${ep.actualText}".`);
        if (!g._winStop) await topl_more();
        // C ref: engrave.c read_engr_at() — Strcpy(remembered, actual);
        // eread = erevealed = 1.  This arrival path bypasses read_engr_at().
        ep.rememberedText = ep.actualText;
        ep.eread = 1;
        ep.erevealed = 1;
    }
    g._pending_message = '';

    // C recomputes armor class on the next moveloop turn, after the arrival
    // messages, even though the worn items have already been set aside.
    find_ac();
}

// C ref: nhlib.lua tutorial_enter() -> nhlua.c nhl_gamestate() — stash the
// hero's inventory and state (js/nhlua.js tutorial()).
async function sequester_inventory_for_tutorial() {
    await (await import('./nhlua.js')).tutorial(true);
}

function engr_at_tut(x, y) {
    return (game.level?.engravings || []).find((e) => e.engr_x === x && e.engr_y === y) || null;
}

// Render the "Do you want a tutorial?" NHW_MENU exactly as the tty corner
// menu does and read the y/n response.  C ref: options.c ask_do_tutorial,
// win/tty/wintty.c process_menu_window.  The menu re-displays (adding a
// "(Please choose...)" line) whenever the user confirms without selecting.
async function ask_do_tutorial() {
    const disp = game.nhDisplay;
    if (!disp?.putstr) { game._pending_message = ''; return; }
    const cols = 80;

    const renderMenu = (pass) => {
        const lines = [
            { text: 'Do you want a tutorial?', ...menuHeadStyle() },
            { text: '' },
            { text: 'y - Yes, do a tutorial' },
            { text: 'n - No, just start play' },
            { text: '' },
            { text: 'Put "OPTIONS=!tutorial" in .nethackrc to skip this query.' },
        ];
        if (pass > 0) lines.push({ text: "(Please choose 'y' or 'n'.)" });
        lines.push({ text: '(end)', morestr: true });

        // C ref: tty_end_menu computes cw->cols = max(strlen(str) + 2) over all
        // menu items (the +2 is a leading and trailing space).  The corner
        // menu's offx (window origin column) is then
        //   offx = max(10, cols - cw->cols - 1)   [wintty.c finalize disp]
        // and each menu line is drawn as a leading space at column offx plus
        // the text at offx+1, after cl_end() clears from offx to end-of-line.
        let maxlen = 0;
        for (const l of lines) if (l.text.length > maxlen) maxlen = l.text.length;
        const maxcol = maxlen + 2;
        const offx = (game.flags?.menu_overlay ?? game.iflags?.menu_overlay) === false
            ? 0 : Math.max(10, cols - maxcol - 1);  /* !menu_overlay forces offx 0 */

        // The acknowledged top-line message no longer belongs on screen.  When
        // a long welcome line wrapped its "--More--" onto grid row 1 (cols
        // 0..7), the tutorial menu must clear it AND restore the map cell that
        // was underneath.  C ref: the message window is cleared when the menu
        // window is raised.  Clear grid rows 0 (message) and 1 (wrap) fully,
        // then redraw the map there before overlaying the menu.
        for (let c = 0; c < cols; c++) {
            disp.setCell(c, 0, ' ', NO_COLOR, 0);
            disp.setCell(c, 1, ' ', NO_COLOR, 0);
        }
        /* a full-screen (offx 0) menu: process_menu_window() term_clear_screen() */
        if (offx === 0 && disp.clearScreen) disp.clearScreen();
        // Restore the map underneath grid row 1 (map y == 0).
        if (game.level && offx !== 0) {
            for (let x = 1; x < cols + 1; x++) {
                const loc = game.level.at(x, 0);
                if (!loc?.disp_ch || loc.disp_ch === ' ') continue;
                const ch = loc.disp_decgfx ? (DEC_TO_UNICODE[loc.disp_ch] || loc.disp_ch) : loc.disp_ch;
                disp.setCell(x - 1, 1, ch, disp_cell_color(loc), loc.disp_attr ?? 0);
            }
        }
        // Overlay the menu: each row, cl_end() clears from offx (the leading
        // space column) to end-of-line, then the text is drawn at offx+1.  The
        // map columns left of offx stay visible underneath (e.g. the room's
        // left wall), matching C's corner-menu overlay.
        for (let i = 0; i < lines.length; i++) {
            for (let c = offx; c < cols; c++) disp.setCell(c, i, ' ', NO_COLOR, 0);
            if (lines[i].text)
                paintMenuLine(disp, offx + 1, i, lines[i], !lines[i].morestr);
        }
        const endRow = lines.length - 1;
        menuOffx = offx; menuEndRow = endRow;
        disp.setCursor(offx + 7, endRow);
    };
    let menuOffx = 0, menuEndRow = 0;

    // C ref: getline.c hooked_tty_getlin() ends with
    // clear_nhwindow(WIN_MESSAGE) ("clean up after ourselves"), which wipes the
    // message row the prompt occupied (here, the menu's own title row); then
    // process_menu_window()'s non-redraw arm just puts the cursor back at
    // tty_curs(window, strlen(morestr) + 2, page_lines).
    const after_getlin = () => {
        for (let c = 0; c < cols; c++) disp.setCell(c, 0, ' ', NO_COLOR, 0);
        disp.setCursor(menuOffx + 7, menuEndRow);
    };

    // C ref: win/tty/wintty.c process_menu_window() for this PICK_ONE menu.
    // resp[] holds the page's selectors ("yn", the explicit choices), then
    // " 0123456789\033\n\r" and default_menu_cmds; xwaitforspace() bells on
    // anything else without redrawing.  Digits accumulate a count, and ESC
    // while counting only stops the count (wintty.c:1604) instead of
    // cancelling the menu.
    const SELECTORS = 'yn';
    const RESP = SELECTORS + ' ' + '0123456789\x1b\n\r' + mapped_menu_cmds() + default_menu_cmds;
    const { hooked_tty_getlin, pmatchi } = await import('./extcmd-handlers.js');
    const ITEMS = [{ sel: 'y', str: 'y - Yes, do a tutorial' },
                   { sel: 'n', str: 'n - No, just start play' }];

    let pass = 0;
    renderMenu(pass++);
    let counting = false, count = 0, reset_count = true;
    for (;;) {
        if (reset_count) { counting = false; count = 0; } else reset_count = true;
        // C ref: getline.c:250: the remembered dismiss key also ends the wait.
        // An unrecognized menu command then resets a pending count.
        const dismiss = game._dismissMore;
        let c, idx;
        do { c = await nhgetch(); if (c === 27) game._dismissMore = 1; idx = RESP.indexOf(String.fromCharCode(c)); }
        while (idx < 0 && c !== dismiss);       // tty_nhbell(), re-read
        let ch = String.fromCharCode(c);
        if (idx < 0 || idx >= SELECTORS.length) { // map_menu_cmd() unless explicit
            ch = map_menu_cmd(ch);
            c = ch.charCodeAt(0);
        }
        if (idx >= 0 && idx < SELECTORS.length) { // MENU_EXPLICIT_CHOICE
            if (ch === 'y') { game._tutorial_yes = true; await do_tutorial_goto(); }
            break;
        }
        if (ch >= '0' && ch <= '9') {
            count = count * 10 + (c - 48);
            if (count !== 0) { counting = true; reset_count = false; }
            continue;
        }
        if (c === 27) {                         // cancel, or just stop a count
            if (!counting) break;               // ESC => no tutorial
            continue;
        }
        if (c === 32 || c === 13 || c === 10) { // commit with nothing selected
            renderMenu(pass++);                 // select_menu() returned 0
            continue;
        }
        if (ch === ':') {                       // MENU_SEARCH
            const tmpbuf = await hooked_tty_getlin('Search for:', null);
            after_getlin();
            if (!tmpbuf || tmpbuf[0] === '\x1b') continue;
            const searchbuf = '*' + tmpbuf + '*';
            const hit = ITEMS.find((it) => pmatchi(searchbuf, it.str));
            if (hit) {                          // PICK_ONE finishes on first hit
                if (hit.sel === 'y') { game._tutorial_yes = true; await do_tutorial_goto(); }
                break;
            }
            continue;
        }
        // The remaining default_menu_cmds are page moves on a one-page menu or
        // PICK_ANY-only bulk selections: no-ops here.
    }
    game._pending_message = '';
    // options.c returns the answer in a local and leaves flags.tutorial set;
    // FIELDS.md 4.6 still exports a declined tutorial as tutorialEnabled false
    game._tutorial_declined = !game._tutorial_yes;
}

// C ref: allmain.c maybe_do_tutorial() tutorial-yes branch:
//   assign_level(&u.ucamefrom, &u.uz); iflags.nofollowers = TRUE;
//   schedule_goto(&sp->dlevel, ...); deferred_goto(); ...
// Generates the tut-1 special level (consuming its full PRNG sequence) and
// schedules entry.  The level swap + hero placement + "Something is engraved
// here" message are deferred to the --More-- acknowledgement (see
// enter_tutorial_level), so the recorded step-13 screen still shows the
// previous level under the "Entering the tutorial." top-line message.
async function do_tutorial_goto() {
    const g = game;
    const u = g.u;
    g.u.ucamefrom = { dnum: u.uz?.dnum ?? 0, dlevel: u.uz?.dlevel ?? 1 };

    // C ref: goto_level() sets u.uz to the destination BEFORE mklev() runs, so
    // level-relative state (dungeon_alignment for align_shift, level_difficulty)
    // reflects the tut-1 branch during generation.  The Tutorial dungeon is
    // treated as chaotic (DUNGEON_ALIGN_BY_DNUM), which the corpse/monster
    // generation weights depend on.  We do NOT redraw the status line here, so
    // the recorded step-13 screen keeps the previous "Dlvl:1" line; the
    // "Tutorial:1" line appears once bot() runs at the deferred enter.
    // C ref: do.c:1643 goto_level() recalc_mapseen() for the level being left, before mklev();
    // check_special_room(TRUE) has already emptied u.urooms there (do.c:1633), so the room the
    // hero stands in is not marked seen.  enter_tutorial_level() makes that call itself.
    const urooms = g.u.urooms;
    g.u.urooms = [];
    await recalc_mapseen();
    g.u.urooms = urooms;
    const sp = find_level('tut-1');
    const dest = sp?.dlevel || { dnum: g.tutorial_dnum ?? u.uz.dnum, dlevel: 1 };
    g.u.uz0 = { dnum: u.uz.dnum, dlevel: u.uz.dlevel };
    g.u.uz = { dnum: dest.dnum, dlevel: dest.dlevel };

    // The Tutorial branch isn't materialized in the (DoD-only) JS dungeon
    // graph, but hole_destination()/dng_bottom() need its level count (2: tut-1,
    // tut-2) so the trap door's hole_destination rolls rn2(4) like C.  Provide a
    // minimal entry (depth_start 1 -> level_difficulty 1; NO flags.align so
    // dungeon_alignment falls through to DUNGEON_ALIGN_BY_DNUM = chaotic).
    if (g.dungeons && g.tutorial_dnum != null && !g.dungeons[g.tutorial_dnum]) {
        g.dungeons[g.tutorial_dnum] = {
            dname: 'The Tutorial', depth_start: 1, num_dunlevs: 2, flags: {},
        };
    }

    // Generate the new tutorial level into game._tutorial_level (PRNG: getbones
    // + align shuffle + solidfill lit + all des.* feature rolls + fixup).  This
    // does NOT swap game.level — the previous level stays on screen under the
    // deferred "Entering the tutorial." top-line message.
    // C ref: save.c savelev_core() writes svl.lastseentyp into the departing
    // level's file before mklev()'s init_mapseen() wipes the live array; keep
    // the departing level's array for enter_tutorial_level()'s stash.
    g._tutorial_prev_lastseentyp = g.lastseentyp;
    genTutorialLevel();

    // Restore u.uz to the PREVIOUS level so the step-13 screen (rendered while
    // the "Entering the tutorial." --More-- pages) still shows the old map's
    // "Dlvl:1" status.  enter_tutorial_level() sets u.uz to the tutorial for
    // real once that --More-- is acknowledged.
    g.u.uz = { dnum: g.u.uz0.dnum, dlevel: g.u.uz0.dlevel };
    g._tutorial_dest = { dnum: dest.dnum, dlevel: dest.dlevel };

    // Deferred goto: the message paging + level swap + hero placement all
    // happen back in maybe_do_tutorial() (enter_tutorial_level).
    game._tutorial_pending_enter = true;
}

// C ref: youprop.h HFast & INTRINSIC; adjabil() stores role grants here too.
export function youHaveFast() {
    return ((((game.u?.uprops?.HFast | 0) | (game.u?.HFast | 0)) & INTRINSIC) !== 0);
}

// C ref: hack.h Very_fast == ((HFast & ~INTRINSIC) || EFast).  EFast is the
// extrinsic word u.uprops[FAST].extrinsic: setworn() sets it for worn speed
// boots (objects[SPEED_BOOTS].oc_oprop == FAST), dragon_armor_handling() sets it
// by hand for blue dragon scales/mail (u.efastArm here).  It is read from the
// word, not from the uarmf pointer: nhl_gamestate() memcpy()s the pre-tutorial
// `u` back on tutorial exit, after setworn() re-wore the boots, so a hero
// wearing speed boots after the tutorial has EFast zero and rolls
// u_calc_moveamt()'s Fast branch (allmain.c:131), not the Very_fast one (:127).
// The (HFast & ~INTRINSIC) term is the TIMEOUT half: a timed FAST (potion of
// speed, #wizintrinsic) counts as Very_fast, not merely Fast.
function youHaveVeryFast() {
    return !!worn_extrinsic(FAST) || !!game.u?.efastArm
        || ((((game.u?.uprops?.HFast | 0) | (game.u?.HFast | 0)) & TIMEOUT) !== 0);
}
export { youHaveVeryFast };

// C ref: hack.h Searching — does the hero have intrinsic Searching (HSearching)?
// Role-granted, timed/granted HSearching and worn/wielded ESearching.  When set, the moveloop runs dosearch0(1) each turn.
function youHaveSearching() {
    return !!(game.u?.uprops?.HSearching || game.u?.HSearching
        || worn_extrinsic(34 /* SEARCHING */));
}
export { youHaveSearching };

// C ref: youprop.h Teleportation == (HTeleportation || ETeleportation).  The
// extrinsic half is the worn-item store invent.js maintains
// (worn_extrinsics_on/off, prop.h TELEPORT=46); the flat u.uprops aliases only
// ever hold the intrinsic half, so a worn ring of teleportation never rolled
// moveloop_core()'s per-turn rn2(85).
function youHaveTeleportationIntrinsic() {
    const p = game.u?.uprops;
    /* FROMFORM bit: polyself.js set_uasmon() u.formprops */
    return !!(p?.HTeleportation || p?.ETeleportation || worn_extrinsic(46 /*TELEPORT*/)
        || game.u?.formprops?.Teleportation);
}

// C ref: youprop.h Polymorph == (HPolymorph || EPolymorph).  Same story as
// Teleportation above (prop.h POLYMORPH=61, i.e. a worn ring of polymorph).
function youHavePolymorph() {
    const p = game.u?.uprops;
    return !!(p?.HPolymorph || p?.EPolymorph || worn_extrinsic(61 /*POLYMORPH*/));
}

// C ref: youprop.h Unchanging == (HUnchanging || EUnchanging).
function youHaveUnchanging() {
    return Unchanging_hero();
}

// C ref: youprop.h Breathless == (HMagical_breathing || EMagical_breathing ||
// breathless(gy.youmonst.data)): invent.js Breathless_hero() carries all three.
function youHaveBreathless() {
    return Breathless_hero();
}

// C ref: youprop.h Half_physical_damage == (HHalf_physical_damage ||
// EHalf_physical_damage).
function youHaveHalfPhysicalDamage() {
    return Half_physical_damage_hero();
}

// C ref: youprop.h Sleepy == (HSleepy || ESleepy).  js/extcmd-handlers.js's
// WIZINTRINSIC_PROPS table documents this port's key for Sleepy as the bare
// 'Sleepy' field (not H/E-split); checked here too as a defensive fallback.
function youHaveSleepy() {
    const p = game.u?.uprops;
    return !!(p?.Sleepy || p?.HSleepy || p?.ESleepy);
}

// C ref: monsym.h S_EEL — mons[].mlet class index for eels/sharks/kraken
// (matches the local S_EEL copies in js/botl.js, js/monmove.js, js/sounds.js).
const S_EEL = 57;

// C ref: allmain.c u_calc_moveamt(wtcap) — gives the hero movement points for
// the turn.  When riding and the hero moved, moveamt = mcalcmove(usteed, TRUE)
// (rolls rn2(NORMAL_SPEED)); otherwise moveamt = youmonst.data->mmove
// (== NORMAL_SPEED for a human) plus a possible Fast free-action bonus
// (Very_fast: +NORMAL_SPEED on rn2(3)!=0; Fast: +NORMAL_SPEED on rn2(3)==0).
// The base amount is then reduced by encumbrance (Burdened -1/4, Stressed -1/2,
// Strained -3/4, Overtaxed -7/8) — this is why a Burdened hero (e.g. after a
// bear trap wounds a leg) moves slower and monsters get more moves per hero
// command.  The result is added to u.umovement.
function u_calc_moveamt(wtcap) {
    const u = game.u;
    if (!u) return;
    let moveamt;
    if (u.usteed && u.umoved) {
        // inline=true: a fresh single roll, distinct from the steed's
        // reallocation-loop roll (C ref allmain.c:121 mcalcmove(u.usteed,TRUE)).
        moveamt = mcalcmove(u.usteed, true, true); // rn2(NORMAL_SPEED) rounding roll
    } else {
        // C ref: allmain.c:123 — moveamt = gy.youmonst.data->mmove.  Every
        // playable role's mons[] entry has mmove == NORMAL_SPEED, so this is
        // only observable while polymorphed (red dragon 9, gnome 6): a slower
        // form yields extra monster rounds per hero action.  u.data is not
        // cleared when Upolyd drops without set_uasmon() (nhlua.c
        // nhl_gamestate() restore), exactly like youmonst.data in C.
        moveamt = u.data ? base_mmove({ data: u.data }) : NORMAL_SPEED;
        if (youHaveVeryFast()) {
            if (rn2(3) !== 0) moveamt += NORMAL_SPEED;
        } else if (youHaveFast()) {
            if (rn2(3) === 0) moveamt += NORMAL_SPEED;
        }
    }
    // C ref: allmain.c u_calc_moveamt() switch (wtcap) — encumbrance penalty.
    switch (wtcap) {
    case SLT_ENCUMBER: moveamt -= Math.trunc(moveamt / 4); break;
    case MOD_ENCUMBER: moveamt -= Math.trunc(moveamt / 2); break;
    case HVY_ENCUMBER: moveamt -= Math.trunc((moveamt * 3) / 4); break;
    case EXT_ENCUMBER: moveamt -= Math.trunc((moveamt * 7) / 8); break;
    default: break; // UNENCUMBERED / OVERLOADED: no reduction
    }
    u.umovement = (u.umovement || 0) + moveamt;
    if (u.umovement < 0) u.umovement = 0;
}

// C ref: dungeon.c depth() — logical depth of a d_level within its dungeon.
// Returns null when the referenced dungeon entry isn't materialized (the
// gameplay-session newgame() installs a single-level stub for dnum 0), so
// callers can fall back to the shallow default rather than mis-deriving it.
function levelDepth(lev) {
    if (!lev) return null;
    const dng = game.dungeons?.[lev.dnum];
    if (!dng || dng.depth_start == null) return null;
    return dng.depth_start + lev.dlevel - 1;
}

// C ref: allmain.c maybe_generate_rnd_mon() — small chance of a new monster.
//   rn2(u.uevent.udemigod ? 25
//       : (depth(&u.uz) > depth(&stronghold_level)) ? 50 : 70)
// The bound tightens (more frequent spawns) once the hero is past the
// stronghold, and again after becoming a demigod.  We derive the bound from
// the live dungeon depth when it's reliably materialized, and otherwise fall
// back to 70 — which matches every shallow position the gameplay sessions
// actually reach before any spawn would fire.
async function maybe_generate_rnd_mon() {
    let bound = 70;
    if (game.u?.uevent?.udemigod) {
        bound = 25;
    } else {
        const here = levelDepth(game.u?.uz);
        const sh = levelDepth(game.stronghold_level);
        if (here != null && sh != null && here > sh)
            bound = 50;
    }

    if (!rn2(bound)) {
        // C ref: makemon((struct permonst *)0, 0, 0, NO_MM_FLAGS).  Faithfully
        // spawn a random monster at a random good position, consuming the full
        // makemon_rnd_goodpos / rndmonst / next_ident / newmonhp / gender /
        // group / m_initweap+m_initinv / saddle RNG sequence.  The gameplay
        // sessions replay from the seed (level generated by the real mklev), so
        // the floor terrain + vision are materialized in parity, which is what
        // the goodpos position search depends on.  Only seed0103/seed0104 reach
        // an in-game spawn with the RNG stream still matching; every other
        // spawning session has already diverged before its first spawn.
        await makemon_rnd_spawn();
    }
}

// C ref: allmain.c moveloop_core() — the per-turn work that happens when the
// hero has spent a move.  Faithful order: monster movement, then the
// once-per-turn block (mcalcdistress, movement reallocation, ambient
// effects).  Runs the real (general) machinery over materialized monsters.
// Exported so the multi-turn run/travel loop in hack.js can run the same
// per-turn machinery between its inline domove() steps (a run executes many
// turns within a single command, with no nhgetch between them).
export async function moveloop_turn() {
    const g = game;
    g.context = g.context || {};
    g.u = g.u || {};

    // C ref: allmain.c moveloop_core() — `if (svc.context.move) { ... }`.
    // The hero spent this command's move, so deduct NORMAL_SPEED.  u.umovement
    // is kept >= NORMAL_SPEED at the end of every turn (the hero is "ready" for
    // the next command), so seed it on first use.
    if (g.u.umovement == null) g.u.umovement = NORMAL_SPEED;
    g.u.umovement -= NORMAL_SPEED;

    const { encumber_msg } = await import('./invent.js');

    // C ref: allmain.c moveloop_core():
    //   do {                                       // "hero can't move yet"
    //       svc.context.mon_moving = TRUE;
    //       do { monscanmove = movemon();
    //            if (u.umovement >= NORMAL_SPEED) break; } while (monscanmove);
    //       svc.context.mon_moving = FALSE;
    //       if (!monscanmove && u.umovement < NORMAL_SPEED) { ...once-per-turn }
    //   } while (u.umovement < NORMAL_SPEED);
    //
    // movemon() returns whether ANY monster still has a full NORMAL_SPEED left
    // (game._somebody_can_move).  A fast pet (kitten mmove 18, pony 16) that
    // accumulated >= 24 movement this turn therefore takes a SECOND movemon
    // step within the same hero command — that 2nd step (the pet now adjacent
    // to the hero -> dog_goal appr==0 -> invent obj_resists scan) is where the
    // divergence lived.  We mirror the C control flow exactly.
    do {
        // C ref: allmain.c:208 — check before each monster movement round.
        await encumber_msg();
        g.context.mon_moving = true;
        if (g.level.pending_terrain_effects) await terrain_effects();
        let monscanmove;
        do {
            monscanmove = await movemon();
            if (g.u.umovement >= NORMAL_SPEED) break; // hero's turn again
        } while (monscanmove);
        g.context.mon_moving = false;

        // C ref: allmain.c moveloop_core():220 — mvl_wtcap = near_capacity();
        // recomputed after the monster-movement loop (monster actions can change
        // the hero's burden), and used below to scale the hero's movement ration.
        const mvl_wtcap = near_capacity();

        if (!monscanmove && g.u.umovement < NORMAL_SPEED) {
            // Both hero and all monsters are out of steam -> advance a turn.
            // C ref: allmain.c:229-233 — the movement-reallocation loop walks
            // fmon with NO deadness filter ("dead monsters will have been
            // purged at end of their previous round of moving").  That holds
            // for everything killed while monsters move, but a monster killed
            // INSIDE mcalcdistress() (a sessile one standing in lava, via
            // m_calcdistress -> minliquid -> xkilled) is still linked in fmon
            // and still takes its mcalcmove() rn2(NORMAL_SPEED) draw.  Snapshot
            // the live monsters first so those victims keep their slot.
            g.were_changes = 0;
            const preDistress = fmonOrder().filter((m) => !(m.mhp != null && m.mhp <= 0));
            const preSet = new Set(preDistress);
            await mcalcdistress();
            // C walks the fmon chain here, which is newest-first because
            // makemon prepends each monster.  The level array is creation
            // order, so use the same shared ordering as movemon(); assigning
            // the six rounding draws to the wrong monsters changes who gets
            // the next action even when the raw RNG stream is unchanged.
            const postSet = new Set(game.level?.monsters || []);
            const realloc = [
                // monsters made during mcalcdistress sit at the head of fmon
                ...fmonOrder().filter((m) => !preSet.has(m) && !(m.mhp != null && m.mhp <= 0)),
                // pre-existing ones: still linked, or killed (not migrated away)
                ...preDistress.filter((m) => postSet.has(m) || (m.mhp != null && m.mhp <= 0)),
            ];
            for (const mtmp of realloc) {
                const mmove = mcalcmove(mtmp, true);
                if (!(mtmp.mhp != null && mtmp.mhp <= 0))
                    mtmp.movement = (mtmp.movement || 0) + mmove;
            }
            await maybe_generate_rnd_mon();

            // C ref: allmain.c — u_calc_moveamt(mvl_wtcap); settrack();  The
            // hero's movement-point reallocation (Fast roll / steed mcalcmove /
            // encumbrance penalty) happens here, between maybe_generate_rnd_mon
            // and the once-per-turn block (matches the recorded RNG position).
            u_calc_moveamt(mvl_wtcap);

            // C ref: allmain.c — settrack() records the hero's footprint each
            // turn so out-of-sight pets can follow the hero's trail (dog_goal).
            settrack();

            g.moves = (g.moves || 1) + 1;
            /* C ref: allmain.c:260 — distinct every time the hero moves */
            g.hero_seq = (g.moves | 0) << 3;
            // C ref: allmain.c:262-263 — `if (flags.time && !svc.context.run)
            // disp.time_botl = TRUE; /* 'moves' just changed */`.
            if (g.flags?.time && !svc_context_run())
                g.time_botl = true;

            // C ref: allmain.c:271-273 — slippery fingers drop rings/weapons
            // before the timer decrements, including its final active turn.
            if (g.u.uprops?.Glib)
                await (await import('./do_wear.js')).glibr();
            await nh_timeout();

            // C ref: allmain.c moveloop_core():274 — run_regions() ages every
            // active gas-cloud region and fires its per-turn inside-effect for
            // the hero/monsters it currently contains, right after nh_timeout()
            // and before the ublesscnt countdown.
            await run_regions();

            // C ref: allmain.c moveloop_core() — once-per-turn "if (u.ublesscnt)
            // u.ublesscnt--;" (the prayer timeout countdown), between run_regions
            // and the regen_hp heal check.  No RNG; gates pray.c can_pray().
            if (g.u.ublesscnt) g.u.ublesscnt--;

            // C ref: allmain.c moveloop_core() — regen_hp(wtcap) is called (at
            // allmain.c:294, right after the moves++ once-per-turn header and
            // well BEFORE dosounds) only when the hero is below max HP.  For a
            // non-polymorphed, unencumbered starter hero it rolls a single
            // rn2(100): heal = (u.ulevel + ACURR(A_CON)) > rn2(100).  An
            // uninjured hero (uhp == uhpmax, the usual case) skips the call
            // entirely, so this is RNG-inert for every full-health turn.
            // C ref: allmain.c:287 — while u.uinvulnerable (prayer invulnerability
            // during a coaligned #pray occupation) the heal check is skipped
            // entirely AND wtcap is forced to UNENCUMBERED for the rest of the
            // turn block, so NO rn2(100) is rolled for the injured hero on those
            // turns and the overexert/regen_pw encumbrance gates see 0.
            let turn_wtcap = mvl_wtcap;
            if (g.u.uinvulnerable) turn_wtcap = 0 /* UNENCUMBERED */;
            else await regen_hp(turn_wtcap);

            // C ref: allmain.c:299-304 — "moving around while encumbered is hard
            // work": a hero above MOD_ENCUMBER who moved loses 1 HP every 30
            // turns (every 10 once Overtaxed).  Draws no RNG itself, but the HP
            // loss puts the hero below uhpmax, which is exactly what arms
            // regen_hp's rn2(100) on later turns — the same shape as the
            // exerper() encumbrance branch that was worth 1202 screens.
            if (turn_wtcap > MOD_ENCUMBER && g.u.umoved) {
                const period = (turn_wtcap < EXT_ENCUMBER) ? 30 : 10;
                if (!((g.moves || 0) % period))
                    await (await import('./hack.js')).overexert_hp();
            }

            // C ref: allmain.c:305 regen_pw(wtcap) — power regeneration, called
            // right after the regen_hp/overexert block and BEFORE dosounds.  Was
            // missing entirely: seed4500 step 515 draws rn2(2) here (Knight at
            // ulevel 15 => period 15, upper 2 from Wi:14 + In:7) between
            // regen_hp's rn2(100) and dosounds' rn2(200), and skipping it shifted
            // the rest of that turn and every turn after it.
            await regen_pw(turn_wtcap);

            // C ref: allmain.c moveloop_core():307-340 — intrinsic Teleportation
            // and the Polymorph/lycanthropy "delayed change" timer, both under
            // !u.uinvulnerable (prayer invulnerability suppresses these too, same
            // as the regen_hp/regen_pw checks above).  No current session grants
            // HTeleportation/ETeleportation, HPolymorph/EPolymorph, or a valid
            // u.ulycn, so every rn2 draw below is unreached today (short-
            // circuited by its guard) — kept faithful for parity with any future
            // session that reaches one of those states.
            if (!g.u.uinvulnerable) {
                if (youHaveTeleportationIntrinsic() && rn2(85) === 0) {
                    const old_ux = g.u.ux, old_uy = g.u.uy;
                    // C ref: teleport.c tele(void) -> scrolltele((struct obj*)0).
                    const { scrolltele } = await import('./read.js');
                    await scrolltele(null);
                    if (g.u.ux !== old_ux || g.u.uy !== old_uy) {
                        // C ref: allmain.c:321 — `if (!next_to_u()) check_leash(...)`.
                        {
                            const A = await import('./apply.js');
                            if (!(await A.next_to_u()))
                                await A.check_leash(old_ux, old_uy);
                        }
                        // C ref: allmain.c — "clear doagain keystrokes"; these
                        // run unconditionally once the hero's position changed.
                        if (g._cmdq_canned) g._cmdq_canned.length = 0;
                        if (g._cmdq_repeat) g._cmdq_repeat.length = 0;
                    }
                }

                if ((mvl_change === 1 && !youHavePolymorph())
                    || (mvl_change === 2 && !ismnum(g.u.ulycn)))
                    mvl_change = 0;

                if (youHavePolymorph() && rn2(100) === 0) {
                    mvl_change = 1;
                } else if (ismnum(g.u.ulycn) && !g.u.Upolyd
                           && rn2(80 - 20 * (night() ? 1 : 0)) === 0) {
                    mvl_change = 2;
                }

                if (mvl_change && !youHaveUnchanging()) {
                    if ((g.multi ?? 0) >= 0) {
                        const { stop_occupation } = await import('./hack.js');
                        await stop_occupation();
                        if (mvl_change === 1) {
                            const { polyself } = await import('./polyself.js');
                            await polyself(POLY_NOFLAGS);
                        } else {
                            const { you_were } = await import('./polyself.js');
                            await you_were();
                        }
                        mvl_change = 0;
                    }
                }
            }

            // C ref: allmain.c moveloop_core() — intrinsic autosearch.  Runs
            // every turn before dosounds when the hero has Searching (and the
            // level isn't noautosearch and multi >= 0).  dosearch0(1) consumes
            // rnl(7-fund) per adjacent hidden door/passage and rnl(8) per
            // adjacent unseen trap; RNG-inert in the common open-room case.
            if (youHaveSearching() && !g.level?.flags?.noautosearch
                && (g.multi == null || g.multi >= 0))
                await dosearch0(1);
            if (have_warning()) {
                const { warnreveal } = await import('./detect.js');
                await warnreveal();
            }
            if (g.were_changes) {
                /* update innate intrinsics (mainly Drain_resistance) */
                const { set_uasmon } = await import('./polyself.js');
                set_uasmon(!!g.u.Upolyd);
            }

            // once-per-turn things: ambient sounds + hunger + spell aging +
            // periodic exercise.  (nh_timeout consumes no RNG for the starter
            // sessions.)  C order: dosounds, do_storms, gethungry, age_spells,
            // exerchk, invault, ..., u_wipe_engr.
            // C ref: allmain.c:343-345 — mkot_trap_warn(); dosounds(); do_storms();
            await (await import('./artifact.js')).mkot_trap_warn();
            await dosounds();
            await do_storms();
            game._hunger_msgs = [];
            await gethungry();
            const hungerMsgs = game._hunger_msgs;
            game._hunger_msgs = null;
            if (hungerMsgs.faintDuration !== undefined) {
                const { stop_occupation, nomul } = await import('./hack.js');
                const { unfaint } = await import('./eat.js');
                await stop_occupation(true);
                await update_topl('You faint from lack of food.');
                g.u.uprops ||= {};
                g.u.uprops.HDeaf = (g.u.uprops.HDeaf || 0) + hungerMsgs.faintDuration;
                nomul(-hungerMsgs.faintDuration);
                g.multi_reason = 'fainted from lack of food';
                g.nomovemsg = 'You regain consciousness.';
                g.afternmv = unfaint;
                if (!Levitation_hero())
                    await (await import('./polyself.js')).selftouch('Falling, you');
            }
            for (const m of hungerMsgs) {
                if (m === null) await (await import('./hack.js')).stop_occupation(true);
                else if (typeof m === 'object') (await import('./hack.js')).end_running(true);
                else await update_topl(m);
            }
            if (hungerMsgs.uhs !== undefined) {
                g.u.uhs = hungerMsgs.uhs;
                g.botl = true;     // C newuhs(): `u.uhs = newhs; disp.botl = TRUE; bot();`
                await bot();
            }
            age_spells(); // C ref: spell.c age_spells — decrnknow each turn (no RNG)
            await exerchk();
            // C ref: allmain.c:357 invault() — the vault-guard timer.  Runs
            // every turn (it clears u.uinvault when the hero isn't in a vault)
            // and after VAULT_GUARD_TIME turns inside one it makemon()s the
            // guard, which is a 70-call burst (seed0012 step 266 call 187).
            {
                const { invault } = await import('./vault.js');
                await invault();
            }

            // C ref: allmain.c:358 — `if (u.uhave.amulet) amulet();`.  It sits
            // between invault() and the u_wipe_engr roll and draws rn2(15) plus
            // an rn2(40) per sleeping Wizard, every turn the hero carries it.
            if (g.u?.uhave?.amulet) {
                const { amulet } = await import('./wizard.js');
                await amulet();
            }

            // u_wipe_engr check: rn2(40 + ACURR(A_DEX) * 3).  acurr order is
            // [Str, Int, Wis, Dex, Con, Cha] -> Dex is index 3.  C ACURR()
            // includes atemp/abon, so wounded legs (atemp[DEX] = -1) lowers the
            // effective Dex used by this roll.
            const dex = acurr_eff(3);
            if (!rn2(40 + dex * 3)) {
                const cnt = rnd(3);
                const { wipe_engr_at, can_reach_floor } = await import('./engrave.js');
                if (can_reach_floor(true)) wipe_engr_at(g.u.ux, g.u.uy, cnt, false);
            }

            // C ref: allmain.c:362 — once the Wizard is dead the hero is
            // harassed on a countdown; intervene() itself rolls rn2(6) and
            // then whatever its arm needs, and the reload is rn1(200, 50).
            if (g.u?.uevent?.udemigod && !g.u.uinvulnerable) {
                if (g.u.udg_cnt) g.u.udg_cnt--;
                if (!g.u.udg_cnt) {
                    const { intervene } = await import('./wizard.js');
                    await intervene();
                    g.u.udg_cnt = rn1(200, 50);
                }
            }

            // C ref: allmain.c:373-377 — "vision will be updated as bubbles
            // move".  The Planes of Water and Air redraw their whole bubble
            // chain once per turn (and the Plane of Fire its fumaroles), in
            // this slot, i.e. after u_wipe_engr/intervene and before the
            // multi<0 countdown.
            if (Is_waterlevel(g.u?.uz) || Is_airlevel(g.u?.uz)) {
                const { movebubbles } = await import('./mkmaze.js');
                await movebubbles();
            } else if (g.level?.flags?.fumaroles) {
                const { fumaroles } = await import('./mkmaze.js');
                await fumaroles();
            }

            // C ref: allmain.c moveloop_core():380 — the multi<0 countdown sits
            // at the END of the once-per-turn block (after dosounds/gethungry/
            // u_wipe_engr &c.).  While the hero is immobile (e.g. a nomul(-3)
            // #pray occupation or "jumping around" after #jump), each elapsed
            // turn counts toward 0; when it reaches 0 the hero is freed (unmul),
            // which announces the pending nomovemsg and runs ga.afternmv.  Placing
            // it here (not right after moves++) matters when afternmv clears
            // u.uinvulnerable — the turn's dosounds/regen_hp/gethungry must have
            // already run (skipped, under invulnerability) BEFORE prayer_done.
            if ((g.multi ?? 0) < 0) {
                // C ref: allmain.c:381 — runmode_delay_output() BEFORE the
                // countdown: its every-7th-turn flush_screen() is the only map
                // repaint a sleeping/paralysed hero's terminal gets.
                await (await import('./hack.js')).runmode_delay_output();
                if (++g.multi === 0) {
                    // unmul(NULL): hero regains control.  C ref: hack.c unmul()
                    // — botl, the pending (or default "You can move again.")
                    // nomovemsg through update_topl (so a still-pending NEED_MORE
                    // top line fires its --More-- first), u.usleep = 0, then the
                    // after-no-move callback ga.afternmv (e.g. prayer_done()).
                    await (await import('./vault.js')).unmul(null);
                    /* if unmul caused a level change, take it now */
                    if (g.u.utotype) {
                        const { deferred_goto } = await import('./do.js');
                        await deferred_goto();
                    }
                }
                // nh_timeout() predicted from multi < -1 (_helpless_at_timeout) that
                // the hero stays helpless through the next iteration, which is what
                // lets the next timeout see umoved reset by allmain.c:513.  A death
                // later in this turn-end (run_regions -> savelife's `multi = -1`)
                // makes ++multi free the hero instead, so the prediction is void and
                // the hero's next action keeps its own umoved through the next turn.
                if ((g.multi ?? 0) >= 0) g._helpless_at_timeout = false;
            }
        }
    } while (g.u.umovement < NORMAL_SPEED);

    /* C ref: allmain.c:396 — moves*8 + n for n == 1..7 */
    g.hero_seq = ((g.hero_seq ?? ((g.moves | 0) << 3)) | 0) + 1;

    // C ref: allmain.c:403 — monster actions and timeouts can change the load.
    await encumber_msg();
    // C ref: allmain.c:406 — expire temporary status highlights.
    if (g.iflags?.hilite_delta) {
        const { status_eval_next_unhilite } = await import('./botl.js');
        status_eval_next_unhilite();
    }

    // C ref: allmain.c:409 — clairvoyance bookkeeping (rn1(31,15)) sits in the
    // "once-per-hero-took-time" block AFTER the do-while, so it fires once per
    // hero move, not once per turn.  A Burdened hero gets 9 movement points per
    // turn, so ~every 4th command loops twice and the two placements differ.
    if (g.context.seer_turn != null && g.moves >= g.context.seer_turn) {
        if ((g.u?.uhave?.amulet || Clairvoyant()) && !In_endgame(g.u?.uz)
            && !BClairvoyant()) {
            const { do_vicinity_map } = await import('./detect.js');
            await do_vicinity_map(null);
        }
        g.context.seer_turn = g.moves + rn1(31, 15);
    }
    // C ref: allmain.c:424-432 — sink into lava, else re-evaluate water/lava
    // under a hero who did not move, then redraw the underwater view.
    if (g.u?.utrap && g.u.utraptype === TT_LAVA) {
        const { sink_into_lava } = await import('./trap.js');
        await sink_into_lava();
    } else if (!g.u?.umoved) {
        const { pooleffects } = await import('./trap.js');
        await pooleffects(false);
    }
    if (g.u?.uinwater) {
        const { under_water } = await import('./display.js');
        await under_water(0);
    } else if (g.u?.uburied) {
        const { under_ground } = await import('./display.js');
        await under_ground(0);
    }
    await (await import('./mon.js')).see_nearby_monsters();
}

// C ref: objects.h ring/amulet otyps read by gethungry()'s accessory cases.
const RIN_PROTECTION = 178, RIN_HUNGER = 184, RIN_CONFLICT = 186,
      RIN_SLOW_DIGESTION = 193, FAKE_AMULET_OF_YENDOR = 212, MEAT_RING = 270;
const FROMFORM_BIT = 0x10000000;
const OC_CHARGED = 1; // objects[].oc_charged, packed into the JS `flags` field

function wornRing(otyp) {
    return game.uleft?.otyp === otyp || game.uright?.otyp === otyp;
}
// C ref: eat.c gethungry() — `(HRegeneration & ~FROMFORM) || (ERegeneration &
// ~(W_ARTI | W_WEP))`, i.e. regeneration that isn't from the current polyform
// (u.formprops, never in the H word here) or from a carried/wielded artifact.
function eats_from_regeneration() {
    return ((game.u?.uprops?.HRegeneration | 0) & ~FROMFORM_BIT) !== 0
        || (worn_extrinsic(57 /* REGENERATION */) & ~(0x2000 /* W_ARTI */ | 0x100 /* W_WEP */)) !== 0;
}
// C ref: eat.c:3203 `HConflict || (EConflict & ~W_ARTI)` (W_ARTI == 0x2000).
function ringConflict() {
    return !!(game.u?.uprops?.HConflict) || (worn_extrinsic(44 /*CONFLICT*/) & ~0x2000) !== 0;
}
// C ref: mondata.h carnivorous/herbivorous/metallivorous — a polyform that eats
// none of those burns no ordinary nutrition (it only pays the accessory cost).
function youmonst_eats() {
    const u = game.u;
    if (!u?.Upolyd) return true; // every player-monster form is M1_OMNIVORE
    const f1 = u.data ? (mflags1_of(u.data) ?? 0) : 0;
    return !!(f1 & (M1_CARNIVORE | M1_HERBIVORE | M1_METALLIVORE));
}
// C ref: eat.c gethungry() cases 4 and 12 — a worn ring only costs nutrition if
// it actually does something: nonzero enchantment, or an uncharged type, or a
// +0 ring of protection that is the hero's ONLY source of protection.  C tests
// the latter on the EProtection word (worn_extrinsic(PROTECTION)) with this
// ring's slot bit stripped; the left ring's case also lets a second +0 ring of
// protection on the right hand count as nothing.
function ring_costs_nutrition(ring, otherRing, slotbit) {
    if (!ring || ring.otyp === MEAT_RING) return false;
    if (ring.spe) return true;
    if (!(objects[ring.otyp]?.flags & OC_CHARGED)) return true;
    if (ring.otyp !== RIN_PROTECTION) return false;
    const eprot = worn_extrinsic(59 /* PROTECTION */) & ~slotbit;
    if (eprot === 0) return true;
    return slotbit === 0x00020000 /* W_RINGL */ && eprot === 0x00040000 /* W_RINGR */
        && !!otherRing && otherRing.otyp === RIN_PROTECTION && !otherRing.spe;
}

// C ref: eat.c gethungry() — per-turn hunger.  While u.uinvulnerable (prayer
// invulnerability) C returns immediately ("you don't feel hungrier"), so NO
// rn2(20) is rolled on those turns.  Otherwise: an eater (all player forms are
// omnivores) that isn't slow-digesting loses 1 nutrition/turn; an Unaware
// (asleep/unconscious) hero burns at 1/10 (the rn2(10) is evaluated only when
// Unaware, per C's `!Unaware || !rn2(10)` short-circuit).  The rn2(20)
// "accessorytime" roll always fires and its odd/even cases pay the extra
// regeneration / encumbrance / hunger-ring / conflict / worn-accessory costs.
// None of that draws RNG, but u.uhunger picks which exercise() exerper() runs
// (a different rn2 modulus) and drives the HUNGRY/WEAK status + messages.
// Exported: hack.c overexertion() ("combat increases metabolism") calls this
// SAME function once per melee attack, in addition to the once-per-turn call
// below — uhitm.js's overexertion() imports it to stay faithful.
export async function gethungry() {
    const u = game.u;
    if (!u || u.uinvulnerable || game.iflags?.debug_hunger) return;
    const consume = Unaware() ? (rn2(10) === 0) : true;
    if (consume && youmonst_eats() && !Slow_digestion())
        u.uhunger = (u.uhunger ?? 900) - 1;
    const accessorytime = rn2(20);
    if (accessorytime & 1) { /* odd */
        if (eats_from_regeneration()) u.uhunger = (u.uhunger ?? 900) - 1;
        if (near_capacity() > 1 /* SLT_ENCUMBER */)
            u.uhunger = (u.uhunger ?? 900) - 1;
    } else { /* even */
        if (Hunger_hero()) u.uhunger = (u.uhunger ?? 900) - 1;
        if (ringConflict()) u.uhunger = (u.uhunger ?? 900) - 1;
        switch (accessorytime) { // even cases among 0..19 only
        case 0:
            if (Slow_digestion() && !wornRing(RIN_SLOW_DIGESTION))
                u.uhunger = (u.uhunger ?? 900) - 1;
            break;
        case 4:
            if (ring_costs_nutrition(game.uleft, game.uright, 0x00020000 /* W_RINGL */))
                u.uhunger = (u.uhunger ?? 900) - 1;
            break;
        case 8:
            if (game.uamul && game.uamul.otyp !== FAKE_AMULET_OF_YENDOR)
                u.uhunger = (u.uhunger ?? 900) - 1;
            break;
        case 12:
            if (ring_costs_nutrition(game.uright, game.uleft, 0x00040000 /* W_RINGR */))
                u.uhunger = (u.uhunger ?? 900) - 1;
            break;
        case 16:
            if (u.uhave?.amulet) u.uhunger = (u.uhunger ?? 900) - 1;
            break;
        default:
            break;
        }
    }
    // C ref: eat.c gethungry() tail — `newuhs(TRUE)`.  This used to re-derive
    // u.uhs inline from the thresholds "because the covered sessions never
    // cross HUNGRY"; a 900-nutrition hero crosses 150 around turn 750, which
    // several sessions reach.  The real newuhs() also emits the transition
    // messages, sets ATEMP(A_STR) = -1 on WEAK (status line), and draws
    // rn2(20 - uhunger/10) once FAINTING — none of which the inline copy did.
    await newuhs(true);
}

// C ref: allmain.c regen_hp(wtcap) — natural HP regeneration.  Only the
// non-polymorphed starter path is modelled: when the hero is below max HP and
// not over-encumbered, roll rn2(100) and heal by 1 when (ulevel + Con) beats
// it (plus Regeneration/Sleepy bonuses, neither set for the starter sessions).
// The single rn2(100) is the RNG-relevant effect; the heal keeps uhp tracking
// so the roll stops firing once the hero is back to full.  The caller invokes
// this only when uhp < uhpmax, mirroring the C guard at allmain.c:290.
// C ref: allmain.c interrupt_multi: full recovery stops voluntary repeated
// actions, but not running or travel. Verbose feedback uses Norep semantics.
async function interrupt_multi(msg) {
    const g = game;
    // C: `gm.multi > 0 && !context.travel && !context.run`; run_leftover8 is
    // the run == 8 left behind by a finished travel (hack.js travel_walk) and
    // stale_run the run == 2/3 left by a g/G prefix whose next key was unbound.
    if ((g.multi ?? 0) > 0 && !g.context?.travel && !g.context?.run
        && !g.context?.run_leftover8 && !g.context?.stale_run) {
        const { nomul } = await import('./hack.js');
        nomul(0);
        if (g.flags?.verbose !== false && msg && g._prevmsg !== msg)
            await update_topl(msg);
    }
}

async function regen_hp(wtcap = 0) {
    const u = game.u;
    if (!u) return;
    // C ref: allmain.c:622 — encumbrance_ok = (wtcap < MOD_ENCUMBER ||
    // !u.umoved).  A Stressed-or-worse hero who MOVED this turn regenerates
    // nothing and (critically) rolls NO rn2(100); previously this was hardcoded
    // true, so such a hero drew an extra rn2(100) every turn.
    const encumbrance_ok = (wtcap < MOD_ENCUMBER) || !u.umoved;
    // C ref: allmain.c:631 — the Upolyd half heals u.mh and NEVER rolls
    // rn2(100); only the !Upolyd else-branch does.  Without this split a
    // polymorphed hero (whose u.uhp is still the pre-poly injured value)
    // keeps drawing the human rn2(100) every turn, desyncing the stream.
    if (u.Upolyd) {
        // C ref: allmain.c:632 — "shouldn't happen", but if a polymorphed
        // hero's mh already dropped to 0 this reverts them to human form.
        if (u.mh < 1) {
            const { rehumanize } = await import('./polyself.js');
            await rehumanize();
        } else if (u.data?.mcls === S_EEL && !is_pool(u.ux, u.uy)
                   && !Is_waterlevel(u.uz) && !youHaveBreathless()) {
            // C ref: allmain.c:637 — an eel stranded out of water loses hp,
            // similar to monster eels; the rate of loss slows as hp drops.
            // The guard is plain Regeneration, not U_CAN_REGEN(): a Sleepy
            // hero who is asleep still rolls rn2(u.mh) and rn2(8) here.
            if (u.mh > 1 && !Regeneration() && rn2(u.mh) > rn2(8)
                && (!youHaveHalfPhysicalDamage() || !((game.moves || 0) % 2))) {
                u.mh -= 1;
                game.botl = true; // C ref: allmain.c:646-647
            }
        } else if (u.mh < u.mhmax) {
            if (u_can_regen() || (encumbrance_ok && !((game.moves || 0) % 20))) {
                u.mh += 1;
                game.botl = true; // C ref: allmain.c:646-647
                if (u.mh === u.mhmax) await interrupt_multi('You are in full health.');
            }
        }
        return;
    }
    if (!(u.uhp < u.uhpmax)) return;            // C: guarded call (allmain.c:290)
    if (!encumbrance_ok && !u_can_regen()) return; // C ref: allmain.c:652
    const con = acurr_eff(A_CON);
    let heal = ((u.ulevel || 1) + con) > rn2(100) ? 1 : 0;
    // C ref: allmain.c:661 U_CAN_REGEN() — Regeneration, or Sleepy and asleep,
    // grants an extra +1 heal each turn.
    if (u_can_regen()) heal += 1;
    // C ref: allmain.c:663 — a Sleepy hero who is asleep heals one more point
    // on top of the U_CAN_REGEN() bonus above.
    if (youHaveSleepy() && u.usleep) heal += 1;
    if (heal) {
        game.botl = true; // C ref: allmain.c:667
        u.uhp += heal;
        if (u.uhp > u.uhpmax) u.uhp = u.uhpmax;
        // C ref: allmain.c:673 "stop voluntary multi-turn activity if now
        // fully healed".
        if (u.uhp === u.uhpmax) await interrupt_multi('You are in full health.');
    }
}

// C ref: allmain.c regen_pw(wtcap) — periodic power regeneration.  Fires only
// while uen < uenmax AND either Energy_regeneration or the move counter hits a
// role/level-dependent period:
//
//     !(moves % ((MAXULEV + 8 - u.ulevel) * (Role_if(PM_WIZARD) ? 3 : 4) / 6))
//
// so a level-15 Knight regenerates every (30 + 8 - 15) * 4 / 6 == 15 moves.  The
// single draw is rn1(upper, 1) where upper = (WIS + INT) / 15 + 1, which for
// Wi:14 In:7 is 2 — the rn2(2) seed4500 records at allmain.c:612.  The int
// division is deliberate (C integer arithmetic), and the guard order matters:
// the modulo is only evaluated when uen < uenmax, so a hero at full power draws
// nothing.
const MAXULEV = 30;             // C ref: include/you.h MAXULEV
const PM_WIZARD_ROLE = 12;      // roles[] index, not a mons[] index
async function regen_pw(wtcap = 0) {
    const g = game, u = g.u;
    if (!u) return;
    if (!(u.uen < u.uenmax)) return;
    const wizard_role = (g.urole?.mnum ?? -1) === PM_WIZARD_ROLE;
    const period = Math.trunc((MAXULEV + 8 - (u.ulevel || 1))
                              * (wizard_role ? 3 : 4) / 6);
    const energy_regen = !!(u.uprops?.Energy_regeneration || u.uprops?.HEnergy_regeneration
                            || worn_extrinsic(58 /* ENERGY_REGENERATION */));
    // C: `(wtcap < MOD_ENCUMBER && !(moves % period)) || Energy_regeneration`.
    // The wtcap half used to be dropped as "always UNENCUMBERED", so a Stressed
    // hero below max Pw drew an rn1(upper,1) that C never draws.  A period of 0
    // would be a division by zero in C, which cannot happen for ulevel<=MAXULEV.
    const due = wtcap < MOD_ENCUMBER
        && period > 0 && ((g.moves ?? 0) % period) === 0;
    if (!due && !energy_regen) return;
    let upper = Math.trunc((acurr_eff(A_WIS) + acurr_eff(A_INT)) / 15) + 1;
    // C: `if (EMagical_breathing) upper += 2;` — the EXTRINSIC word only (a worn
    // amulet of magical breathing), not the intrinsic/timed one.
    if (worn_extrinsic(52 /* MAGICAL_BREATHING */)) upper += 2;
    u.uen += rn1(upper, 1);
    if (u.uen > u.uenmax) u.uen = u.uenmax;
    game.botl = true; // C ref: allmain.c:615
    if (u.uen === u.uenmax) await interrupt_multi('You feel full of energy.');
}

// C ref: youprop.h Regeneration — HRegeneration || ERegeneration (a worn ring
// of regeneration, RIN_REGENERATION otyp 179, on either ring finger, or any
// other extrinsic source).
const RIN_REGENERATION_OTYP = 179;
function Regeneration() {
    const g = game;
    return (g.uleft && g.uleft.otyp === RIN_REGENERATION_OTYP)
        || (g.uright && g.uright.otyp === RIN_REGENERATION_OTYP)
        || HRegeneration()
        || (((g.u?.uprops_extrinsic || {})[57 /* REGENERATION */] | 0) !== 0);
}
// C ref: allmain.c:621 U_CAN_REGEN() (Regeneration || (Sleepy && u.usleep)).
function u_can_regen() {
    return Regeneration() || (youHaveSleepy() && !!game.u?.usleep);
}

const PM_MONK = 5;

// C ref: attrib.c exerper() — periodic exercise accumulation.  On every 10th
// turn, a hunger-state exercise (and any encumbrance exercise) fires; on every
// 5th turn, status-affliction exercises fire.  Each exercise() emits rn2(19)
// (gain) or rn2(2) (loss) when |AEXE| < AVAL.  For the starter sessions the
// hero is NOT_HUNGRY (uhunger ~900) and UNENCUMBERED with no afflictions, so
// the only roll is exercise(A_CON, TRUE) on moves % 10 == 0 — but we mirror the
// full C control flow (hunger/encumbrance/status) so it stays correct if state
// changes.  near_capacity() is UNENCUMBERED (0) for the starter pack.
async function exerper() {
    const g = game;
    const u = g.u || {};
    const moves = g.moves || 1;
    const isMonk = gameRoleMnum() === PM_MONK;
    if (moves % 10 === 0) {
        // Hunger Checks.  uhunger defaults to the C starting value (900 ->
        // NOT_HUNGRY) when not explicitly tracked.
        const uhunger = u.uhunger ?? 900;
        if (uhunger > 1000) {            // SATIATED
            await exercise(A_DEX, false);
            if (isMonk) await exercise(A_WIS, false);
        } else if (uhunger > 150) {      // NOT_HUNGRY
            await exercise(A_CON, true);
        } else if (uhunger > 50) {       // HUNGRY -> no exercise
            /* (no case in C) */
        } else if (uhunger > 0) {        // WEAK
            await exercise(A_STR, false);
            if (isMonk) await exercise(A_WIS, true);
        } else {                         // FAINTING / FAINTED
            await exercise(A_CON, false);
        }

        // Encumbrance Checks — C ref: attrib.c:552-566.  Omitting these because
        // "the starter sessions are never encumbered" cost seed4500 1202 screens:
        // a burdened hero draws one exercise(A_STR,TRUE) rn2(19) here that we
        // never drew, desyncing from step 643 on.
        switch (near_capacity()) {
        case 2:                                    // MOD_ENCUMBER
            await exercise(A_STR, true);
            break;
        case 3:                                    // HVY_ENCUMBER
            await exercise(A_STR, true);
            await exercise(A_DEX, false);
            break;
        case 4:                                    // EXT_ENCUMBER
            await exercise(A_DEX, false);
            await exercise(A_CON, false);
            break;
        }
    }

    if (moves % 5 === 0) {
        // C ref: attrib.c exerper() status checks (attrib.c:570-583).  Each
        // active affliction exercises an attribute; the loss cases roll rn2(2).
        // For the starter sessions Clairvoyant/Regeneration/Sick/Vomiting/
        // Confusion/Hallucination/Fumbling/Stun are all clear, but a BEAR TRAP
        // (or other leg wound) sets Wounded_legs, so a dismounted wounded hero
        // rolls exercise(A_DEX, FALSE) every 5th turn — the seed0004 wounded-leg
        // struggle rn2(2)@exercise that gates the rest of the trapped sequence.
        if (HClairvoyant() && !BClairvoyant()) await exercise(A_WIS, true);
        if (HRegeneration()) await exercise(A_STR, true);
        if (Sick() || Vomiting()) await exercise(A_CON, false);
        if (Confusion() || Hallucination()) await exercise(A_WIS, false);
        if ((Wounded_legs() && !u.usteed) || Fumbling() || HStun())
            await exercise(A_DEX, false);
    }
}

// C ref: include/youprop.h — the hero affliction predicates exerper() consults.
// Only Wounded_legs is ever set in the contest starter sessions (by a bear
// trap); the others are stubbed to their always-false starter value but kept
// so the control flow mirrors C exactly if those statuses become tracked.
function Wounded_legs() {
    const u = game.u || {};
    return Wounded_legs_hero();
}
// C ref: youprop.h HClairvoyant/BClairvoyant/Clairvoyant.  HClairvoyant carries
// the intrinsic bits plus the timeout (#wizintrinsic, priest donation);
// BClairvoyant is set while a non-Wizard wears a cornuthaum (spell.js does the
// same test); EClairvoyant is the worn-item extrinsic (a Wizard's cornuthaum).
function HClairvoyant() { return !!((game.u?.uprops?.HClairvoyant | 0) & (INTRINSIC | TIMEOUT)); }
function BClairvoyant() {
    return game.uarmh?.otyp === 93 /* CORNUTHAUM */ && gameRoleMnum() !== PM_WIZARD;
}
export function Clairvoyant() {
    return (!!((game.u?.uprops?.HClairvoyant | 0) || worn_extrinsic(35 /*CLAIRVOYANT*/)))
        && !BClairvoyant();
}
// C ref: youprop.h:343 — intrinsic regeneration includes timeout and FROMFORM.
function HRegeneration() { return !!(game.u?.uprops?.HRegeneration || game.u?.HRegeneration || game.u?.formprops?.Regeneration); }
function Sick() { return ((game.u?.uprops?.Sick || 0) > 0) || !!(game.u?.sick); }
function Vomiting() { return (game.u?.uprops?.Vomiting || 0) > 0; }
function Confusion() { return ((game.u?.uprops?.Confusion || 0) > 0) || !!(game.u?.uconf || game.u?.HConfusion); }
// C ref: youprop.h Hallucination == (HHallucination && !Halluc_resistance)
function Hallucination() { return Hallucination_u(); }
function Fumbling() { return !!(game.u?.HFumbling || game.u?.EFumbling || worn_extrinsic(25 /* FUMBLING */)); } /* youprop.h (HFumbling || EFumbling): EFumbling is the worn-item extrinsic */
function HStun() { return ((game.u?.uprops?.Stun || 0) > 0) || !!game.u?.Stunned || !!(game.u?.HStun || game.u?.ustun) || !!game.u?.formprops?.Stunned; }

// C ref: attrib.c exertext[A_MAX][2] (exerchk's own explanation, in attribute order).
const EXERTEXT = [
    ['exercising diligently', 'exercising properly'],           // Str
    [null, null],                                               // Int
    ['very observant', 'paying attention'],                     // Wis
    ['working on your reflexes', 'working on reflexes lately'], // Dex
    ['leading a healthy life-style', 'watching your health'],   // Con
    [null, null],                                               // Cha
];

// C ref: attrib.c exerchk() -> adjattrib(i, mod_val, -1): the real adjattrib()
// sets disp.botl BEFORE its "You feel <x>!" pline, so the status line at that
// message's --More-- already shows the new stats and encumbrance.
async function exerchk_adjattrib(ndx, incr) {
    const { adjattrib } = await import('./attrib.js');
    return adjattrib(ndx, incr, -1);
}

// C ref: attrib.c exerchk() — periodic accumulation (exerper) then, once
// svm.moves crosses context.next_attrib_check (starts at 600) AND the hero is
// not mid-multi, a per-attribute test that rolls rn2(AVAL) per exercised attr,
// applies the resulting attribute change, and rolls rn1(200,800) to reschedule.
async function exerchk() {
    const g = game;
    await exerper();

    if (g.context?.next_attrib_check == null)
        g.context = Object.assign(g.context || {}, { next_attrib_check: 600 });

    const moves = g.moves || 1;
    // C ref: attrib.c:607 `if (svm.moves >= next_attrib_check && !gm.multi)`.
    // The gm.multi gate was dropped as "never mid-occupation"; a hero who is
    // helpless or running a counted occupation on the check turn makes C skip
    // the WHOLE block — including the rn1(200,800) reschedule — so the check
    // re-fires on the next turn.  Running it anyway drew rn2(AVAL)+rn1(200,800)
    // that C does not, on the first sessions long enough to reach move 600.
    if (moves >= g.context.next_attrib_check && !(g.multi || 0)) {
        const AVAL = 50;
        const aexe = g.u?.aexe?.a || [];
        const acurr = g.u?.acurr?.a || [];
        // C ref: attrib.h ATTRMIN(i)/ATTRMAX(i) read gu.urace.attr{min,max}[i],
        // NOT a flat 3/18: an elf caps Con at 16 and an orc caps Int/Wis/Cha at
        // 16, so those attrs stop being testable one or two points sooner.  The
        // exercise ceiling is additionally capped at 18 ("can't exceed 18 via
        // exercise even if actual max is higher" — Str's 118 becomes 18).
        const amin = race_attrmin(), amax = race_attrmax();
        for (let i = 0; i < 6; i++) {
            const ax = aexe[i] || 0;
            if (!ax) continue;          // Int/Cha and untouched attrs
            const mod_val = ax > 0 ? 1 : -1;
            const halve = () => { aexe[i] = (Math.abs(ax) >> 1) * mod_val; };
            const base = acurr[i] ?? 0; // ABASE (abon/atemp live elsewhere)
            const lolim = amin[i] ?? 3;
            const hilim = Math.min(amax[i] ?? 18, 18);
            if ((ax < 0) ? (base <= lolim) : (base >= hilim)) {
                halve();
                continue;
            }
            // C ref: attrib.c:637 — a polymorphed hero can only be tested on
            // Wisdom; the other accumulators just decay, drawing no rn2(AVAL).
            if (g.u?.Upolyd && i !== A_WIS) {
                halve();
                continue;
            }
            // rn2(AVAL) > (|ax|*2/3 for non-Wis else |ax|) -> skip (no change)
            const thresh = (i !== A_WIS) ? Math.trunc(Math.abs(ax) * 2 / 3) : Math.abs(ax);
            if (rn2(AVAL) > thresh) {
                halve();
                continue;
            }
            // C ref: attrib.c:657 — `if (adjattrib(i, mod_val, -1)) { AEXE(i) =
            // ax = 0; You("%s %s.", ...); }`.  The attribute change itself was
            // omitted (only the accumulator was halved), so a hero who had been
            // exercising never actually gained the point C gives them — a
            // permanent status-line divergence for any session past move 600,
            // and it feeds every later ACURR-keyed roll.  Draws no RNG: the
            // guards above keep ABASE strictly inside [ATTRMIN, ATTRMAX], so
            // adjattrib's rn2() underflow arm cannot fire.
            let changed_ax = ax;
            if (await exerchk_adjattrib(i, mod_val)) {
                changed_ax = 0;
                await pline(`You ${mod_val > 0 ? 'must have been' : "haven't been"}`
                    + ` ${EXERTEXT[i][mod_val > 0 ? 0 : 1]}.`);
            }
            aexe[i] = (Math.abs(changed_ax) >> 1) * mod_val;
        }
        g.context.next_attrib_check += rn1(200, 800);
    }
}

// C ref: allmain.c moveloop_core():452-470 — the head of the once-per-player-
// input block: find_ac(), then `if (!svc.context.mv || Blind)` the
// hallucination / telepathy / warning redraw and its vision_recalc().  C runs
// it at the top of EVERY moveloop_core() iteration, and each continuation step
// of a run or travel is its own iteration, so hack.js's inline run/travel loops
// call this between a step's elapsed turn and the next lookaround()+domove().
// While running (context.mv) only a Blind hero gets the redraw: a blind,
// hallucinating runner re-randomises its warnings at every step.
export async function moveloop_input_redraw() {
    const g = game;
    // find_ac() runs once per player input, right after the amulet-wish block
    // and BEFORE bot(), so any AC change a command or a monster's turn produced
    // (erosion, a corroded suit, a spe change) is on the status line of the
    // very next captured screen.  RNG-free and idempotent — find_ac() is this
    // port's only writer of u.uac.
    find_ac();
    if (g.context?.mv && !Blind()) return;
    // C ref: cmd.c rhack() — the 'm' prefix and its command are ONE rhack()
    // call (`goto got_prefix_input`), so no moveloop_core() iteration, and no
    // once-per-input redraw (a hallucinating hero's display-rng draws), runs
    // between them.  Our do_reqmenu returns early; _m_fresh marks that gap.
    if (g.context?._m_fresh) return;
    // C ref: wintty.c process_menu_window()/tty_display_nhwindow() — a window
    // that stays open across several keystrokes (the #enhance skill list, the
    // attributes window, a paged text window) blocks INSIDE its rhack() call,
    // so no moveloop_core() iteration runs between its keys.  This port reads
    // those keys one per runSegment step, and the redraw below made a
    // hallucinating hero pay see_monsters()/see_objects() display-rng draws on
    // every page key (in one recorded game, 6 draws C never
    // makes), desynchronising every later random glyph.
    if (g._modal_screen) return;
    const dsp = await import('./display.js');
    if (Hallucination()) {
        // `see_monsters(); see_objects(); see_traps(); if (u.uswallow)
        // swallowed(0);` — a hallucinating hero's map is re-randomised on every
        // keystroke, and each redraw costs display-RNG draws, which is what
        // makes the recorded colours advance frame by frame.  While swallowed,
        // see_monsters()/objects/traps() all go through newsym(), which returns
        // immediately (display.c "only permit updating the hero when
        // swallowed"), so swallowed(0)'s eight swallow_to_glyph() picks are
        // the whole cost.
        await dsp.see_monsters();
        dsp.see_objects();
        dsp.see_traps();
        if (g.u?.uswallow) await dsp.swallowed(0);
    } else {
        // The `else if (Unblind_telepat || Warning || Warn_of_mon ||
        // any_visible_region()) see_monsters();` arm.  Telepathy, warning
        // glyphs, warned-of monsters and region-obscured monsters are all
        // keyed on the HERO's position, so they have to be redrawn once per
        // input or they linger where the monster no longer sets them
        // (seed0360 wizard1: two '2's stayed put after a 'k').
        const { any_visible_region } = await import('./region.js');
        const { Unblind_telepat } = await import('./worn.js');
        const _up = g.u?.uprops || {};
        const warn_of_mon = !!((_up.HWarn_of_mon | 0) || (_up.EWarn_of_mon | 0)
            || ((g.u?.uprops_extrinsic || {})[32 /* WARN_OF_MON */] | 0));
        if (dsp.have_warning() || Unblind_telepat() || warn_of_mon || any_visible_region())
            await dsp.see_monsters();
    }
    if (g.vision_full_recalc) {
        vision_recalc(0);
        /* C ref: vision_recalc() tail notice_all_mons() pline()s synchronously,
           before this input's key read and before any monster of the NEXT turn
           moves, so the --More-- it may raise pages over this map. */
        if (g._noticeQueue?.length) await hooks.flushNotices();
    }
}

// The command's deferred travel precedes its end_turn listeners. Travel
// queued by those listeners belongs to the following pass.
export async function post_command_goto() {
    if (game._lvltport_dest) await (await import('./do.js')).run_deferred_lvltport();
    if (game.u.utotype) await (await import('./do.js')).deferred_goto();
}

// C ref: allmain.c:558 — `if (gl.luacore && nhcb_counts[NHCB_END_TURN])
// nh_callback_run("end_turn")`, the last thing every moveloop_core() iteration
// does.  hack.js's inline run/travel loops take one iteration per step, so they
// call this after each domove(); `_end_turn_cb_ran` tells the enclosing
// moveloop_core() (whose rhack() ran those steps) not to run it a second time.
export async function end_turn_callbacks() {
    const g = game;
    finish_do_repeat();
    if (g.extensions?.modules.length) await post_command_goto();
    g._end_turn_cb_ran = true;
    // allmain.c:541 — `if (gv.vision_full_recalc) vision_recalc(0)` follows
    // every domove()/rhack() and precedes the NEXT iteration's turn work, so a
    // run step's flag is consumed here before takeTurn() (whose monster moves
    // may raise it again for the redraw block at the head of the next
    // iteration).  It precedes the callback in C too, so the callback's --More--
    // pages over an up-to-date map.
    if (g.vision_full_recalc) {
        vision_recalc(0);
        g.vision_full_recalc = 0;
        /* C ref: vision_recalc() tail notice_all_mons() pline()s here, after the
           hero's action and BEFORE movemon() runs: "You see a newt." pages
           (--More--) over the map as the action left it, not after the pets and
           monsters of the following turn have moved. */
        if (g._noticeQueue?.length) await hooks.flushNotices();
    }
    // C ref: allmain.c:549-557 — "when running in non-tport mode, this gets
    // done through domove()": otherwise every 7th step of a multi-turn action
    // (gm.multi % 7, or svm.moves % 7 while traveling) flushes the map, and a
    // running hero with the 'time' option gets the whole status line marked
    // dirty, so the next bot() publishes T: mid-run (a teleport-mode travel's
    // --More-- shows it).  flags.runmode is stored by name here (hack.js).
    if ((!svc_context_run() || g.flags?.runmode === 'teleport') && g.multi
        && (!g.context.travel ? !(g.multi % 7) : !((g.moves | 0) % 7))) {
        if (g.flags?.time && svc_context_run()) g.botl = true;
    }
    if (g._tutorial_active) await (await import('./nhlua.js')).tutorial_turn();
    if (!g.program_state?.gameover && g.extensions?.listeners.has('end_turn')) {
        await (await import('./extensions.js')).extensionEvent('end_turn', { timeSpent: !!g.context.move });
        await flush_screen(1);
    }
}

// C ref: end.c done() -> really_done() -> nh_terminate(): once the hero has
// really died the process exits, so nothing after the fatal call runs.  done()
// throws NetHackGameOver after the endgame display; the outermost
// moveloop_core() absorbs it, leaving program_state.gameover set (the guard at
// the top of moveloop_core_body() makes every later call a no-op), so
// every caller (runSegment, moveloop, index.html, the playability runner)
// just sees a normal return.  A nested call (nh.doturn from Lua) lets it pass.
let moveloop_core_depth = 0;
export async function moveloop_core() {
    moveloop_core_depth++;
    try {
        await moveloop_core_body();
    } catch (e) {
        if (!(e instanceof NetHackGameOver) || moveloop_core_depth > 1) throw e;
    } finally {
        moveloop_core_depth--;
    }
}

// C ref: allmain.c moveloop_core()
async function moveloop_core_body() {
    const g = game;
    // C ref: end.c really_done() ends the process, so no moveloop_core() runs
    // after the hero's death.  The driver keeps calling this after the
    // outermost wrapper absorbed NetHackGameOver; those calls must do nothing
    // (not run moveloop_turn() over a corpse).
    if (g.program_state?.gameover) return;
    flush_group_newsyms();      // backstop: leaders whose arrival line never ran
    // C ref: allmain.c:194 — `if (svc.context.bypasses) clear_bypasses();`
    // at the top of each moveloop_core() pass (before monsters move).
    if (g.context?.bypasses) {
        const { clear_bypasses } = await import('./worn.js');
        clear_bypasses();
    }

    // C ref: allmain.c moveloop_core() — `if (iflags.sanity_check ||
    // iflags.debug_fuzzer) sanity_check();`, once per player-input boundary,
    // before the context.move block below.  Deliberately NOT wired live here:
    // wizcmds.js's sanity_check() -> mon_sanity_check() faithfully flags every
    // starting pet ("pet without edog") because this port's pets are built
    // without a C-style edog/mnum ([[pet-pmidx-convention-mismatch]]) -- a
    // real, pre-existing representation gap, invisible on every screen, that
    // a real C game never has and never reports.  Calling this live would
    // print an impossible() message no real 'sanity_check:1' session ever
    // shows, which is worse than the option's true (silent) effect.  Left
    // inert until that pet representation is fixed; wizcmds.js's
    // sanity_check() is fully ported and callable (verified dormant-safe)
    // for whenever it is.  js/mklev.js's separate per-level
    // mklev_sanity_check() call IS wired (door/room-connectivity checks
    // only; verified clean across the whole public corpus with the option
    // forced on).

    // C ref: allmain.c:200 — `if (svc.context.resume_wish) makewish();`
    if (g.context?.resume_wish) {
        const { makewish } = await import('./extcmd-handlers.js');
        await makewish();
    }

    // Per-turn work runs at the TOP of the turn that follows a hero move,
    // mirroring the C moveloop (monsters move based on the previous command's
    // svc.context.move).
    if (g._pendingTurn) {
        g._pendingTurn = false;
        await moveloop_turn();
    }

    // C ref: allmain.c:432 — once-per-player-input reset of the split-stack context.
    clear_splitobjs();

    // C ref: allmain.c moveloop_core():445 — "the Amulet of Yendor gives a wish
    // when initially picked up": once per game, at the first player-input
    // boundary the hero holds it.  display_nhwindow(WIN_MESSAGE, TRUE) pages
    // whatever is still on the top line before the two new lines, so the wish
    // prompt gets its own input boundary (seed0373 steps 104-106).
    if (g.u?.uhave?.amulet && !g.u.uevent?.amulet_wish) {
        if (!g.u.uevent) g.u.uevent = {};
        g.u.uevent.amulet_wish = 1;
        const D = await import('./display.js');
        await D.display_nhwindow_message();
        await D.urgent_topl('The Amulet is bestowing a wish upon you!');
        // makewish() prints the verbose "You may wish for an object." itself.
        const { makewish } = await import('./extcmd-handlers.js');
        await makewish();
    }

    await moveloop_input_redraw();

    // Vision + display (C: inside `if (!svc.context.mv || Blind)`)
    if (g.vision_full_recalc && (!g.context?.mv || Blind())) {
        vision_recalc(0);
        g.vision_full_recalc = 0;
        if (g._noticeQueue?.length) await hooks.flushNotices();
    }
    // C ref: allmain.c:473-479 — `if (disp.botl || disp.botlx) { bot();
    // curs_on_u(); } else if (disp.time_botl) { timebot(); curs_on_u(); }`;
    // curs_on_u() is flush_screen(1), so a dirty status line also paints every
    // pending map glyph (the pet's moves this turn) before a counted repeat's
    // next prompt raises its --More--.
    const status_dirty = !!(g.botl || g.disp?.botl || g.botlx || g.time_botl);
    await bot();
    if (status_dirty) {
        await flush_screen(1);
    }

    // C ref: allmain.c:481 — `m_everyturn_effect(&gy.youmonst)` runs after bot()
    // and before the next command is read, so a hero polymorphed into a fog
    // cloud lays down its trail of vapor (and rolls the cloud's rn1(3,4)
    // lifespan) BEFORE this turn's screen is captured.
    {
        const { m_everyturn_effect } = await import('./monmove.js');
        await m_everyturn_effect(g.u);
    }

    // C ref: cmd.c parse() is the only flush_screen(1) before a key is read; a
    // counted repeat (`multi > 0` -> rhack(cmd_key)) never goes through it, so
    // map changes from the previous turn stay unflushed until the next pline.
    // A helpless hero (multi < 0: asleep, paralysed) reads no key, so parse()
    // is never reached either; only plines and runmode_delay_output()'s
    // every-7th-turn flush repaint the map until the hero can act again.
    // The occupation arm (allmain.c:485) returns before rhack()/parse(), so an
    // occupation turn never flushes either: the pet's moves from a dig/eat turn
    // stay unflushed until a pline (a trap found mid-dig raises its --More--
    // over the PREVIOUS frame's pet position).
    if (!((g.multi ?? 0) > 0 && !g.context?.run)
        && (g.multi ?? 0) >= 0
        && !(await import('./hack.js')).occupation_active())
        await flush_screen(1);

    // C ref: allmain.c moveloop_core():513 — `u.umoved = FALSE;` is set BEFORE
    // rhack() dispatches the command, so any command that does not relocate the
    // hero (e.g. #ride mount, search, look) leaves u.umoved FALSE.  Movement
    // commands set it TRUE again inside domove().  u_calc_moveamt() (run at the
    // top of the NEXT turn) reads this to decide whether a riding hero rolls
    // mcalcmove(usteed); a stale-TRUE umoved after a mount command made JS roll
    // an extra rn2(NORMAL_SPEED) that C does not (seed0103 divergence @ #2533).
    if (g.u) g.u.umoved = false;

    // C ref: allmain.c moveloop_core():485 — `if (gm.multi >= 0 && go.occupation)
    // { (*go.occupation)(); ...; return; }`.  When an occupation (e.g. #force's
    // forcelock) is active, the move loop RUNS THE OCCUPATION instead of reading
    // a command; the spaces in the recorded input then acknowledge the
    // occupation's --More-- prompts rather than being parsed as commands.  The
    // occupation returns 0 when finished (clear it) or 1 to continue next turn.
    if ((g.multi ?? 0) >= 0 && g._force_box) {
        const { forcelock } = await import('./extcmd-handlers.js');
        const busy = await forcelock();
        // The forcelock turn consumed game time; schedule next turn's per-turn
        // work (monsters move, etc.).
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._force_box = null;
        else if (monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the picklock occupation (set by
    // lock.c pick_lock() from #loot's autounlock).  Like #force above, the move
    // loop RUNS THE OCCUPATION instead of reading a command: each turn advances
    // usedtime and rolls rn2(100) >= chance ("still busy"), until the lock is
    // picked ("You succeed in picking the lock." + exercise) or the attempt is
    // abandoned.  The monster moves for the turn already ran above (moveloop_turn
    // via _pendingTurn), matching C's context.move -> movemon -> occupation order.
    if ((g.multi ?? 0) >= 0 && g._picklock_box) {
        const { picklock } = await import('./extcmd-handlers.js');
        const busy = await picklock();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._picklock_box = null;
        else if (monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core() — when the hero is helpless / busy with a
    // multi-turn action (gm.multi < 0, e.g. "jumping around" after #jump), no
    // command is read; instead game time keeps passing (context.move stays 1)
    // and the per-turn work runs until the multi countdown frees the hero.
    if ((g.multi ?? 0) < 0) {
        g.context = g.context || {};
        g.context.move = 1;
        if (g.extensions?.listeners.has('end_turn')) await end_turn_callbacks();
        g._pendingTurn = true;
        return;
    }

    // C ref: do_wear.c:2900 / allmain.c:485 — remove selected slots in native
    // order, spending each slot's delay before continuing to the next one.
    if (g._takeoff_occupation) {
        const { take_off } = await import('./do_wear.js');
        const busy = await take_off();
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._takeoff_occupation = null;
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the set_trap() occupation (apply.c
    // use_trap() arming a bear trap / land mine): one step per turn until the
    // time_needed countdown finishes, interrupted by an adjacent monster.
    if (g._trap_occupation) {
        const { set_trap } = await import('./apply.js');
        const busy = await set_trap();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._trap_occupation = null;
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():309 — the wipeoff occupation (set by
    // #wipe / dowipe).  Runs AFTER the command turn's monster moves and consumes
    // another game turn, so the hero regains sight only between the command turn
    // and the following turn.
    if (g._wipe_occupation) {
        const { wipeoff } = await import('./apply.js');
        const busy = await wipeoff();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._wipe_occupation = null;
        // C ref: allmain.c:501-508 — monster_nearby() interrupts the occupation.
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the eatfood() occupation (set by
    // eat.c start_eating()).  Like #wipe/#force, the move loop runs the
    // occupation step instead of reading a command: each turn advances usedtime
    // and elapses a game turn (monsters move), with no nhgetch in between, so the
    // whole multi-turn meal produces a single captured screen (the one read at
    // the next command boundary, showing "You finish eating <corpse>.").
    if (g._eat_occupation) {
        const { eatfood_step } = await import('./eat.js');
        /* C ref: allmain.c:483 — `svc.context.move = 1;` precedes the occupation
           call, so end.c savelife() (a lifesaved choke / polyself system shock
           inside the meal) leaves context.move = 0 and the monsters' phase of
           this iteration is skipped. */
        g.context = g.context || {};
        g.context.move = 1;
        const busy = await eatfood_step();
        g._pendingTurn = !!g.context.move;
        if (!busy) g._eat_occupation = null;
        // C ref: allmain.c:501-508 — after one eatfood() occupation step,
        // monster_nearby() interrupts the meal when a hostile is adjacent.
        // This is a general occupation rule; the same path is used by every
        // role and food type.
        if (busy && monster_nearby()) {
            // The monster turn has already put its message on the topline;
            // C's You("stop eating ...") appends to it rather than replacing it.
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
            g._eat_occupation = null;
            g._pendingTurn = !!g.context.move;   // stop_occupation() may finish the meal (savelife)
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the engrave() occupation (set by
    // engrave.c doengrave()'s set_occupation(engrave, "engraving", 0)).  One
    // action per turn; a carving stylus manages only ONE character per action
    // (rate 1), so an eight-character engraving is eight turns with no command
    // read in between.
    if (g._engrave_occupation) {
        const { engrave_step } = await import('./engrave.js');
        const busy = await engrave_step();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._engrave_occupation = null;
        // C ref: allmain.c:501-508 — monster_nearby() interrupts the engraving
        // occupation ("You stop engraving.") like any other.
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
            g._engrave_occupation = null;
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the opentin() occupation (set by
    // eat.c start_tin()/doeat()'s TIN branch and apply.c's tin-opener use).
    // Each turn advances usedtime and elapses a game turn, with no nhgetch in
    // between, until opentin() returns 0 (opened, given up, or interrupted).
    if (g._tin_occupation) {
        const { opentin } = await import('./eat.js');
        const busy = await opentin();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._tin_occupation = null;
        // C ref: allmain.c:501-508 — monster_nearby() interrupts ANY active
        // occupation, tin-opening included; see the _eat_occupation arm above.
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
            g._tin_occupation = null;
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the dig() occupation (set by
    // dig.c use_pick_axe2()'s set_occupation(dig, verbing, 0)).  Like #wipe/
    // #force, the move loop runs the occupation step instead of reading a
    // command: each turn rolls the effort increment (dig.c:1298) and elapses a
    // game turn (monsters move), with no nhgetch in between, until dig()
    // returns 0 (finished, wall broken through / hole dug / interrupted).
    if (g._dig_occupation) {
        const { dig } = await import('./dig.js');
        const busy = await dig();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._dig_occupation = null;
        // C ref: allmain.c:501-508 — a now-adjacent hostile monster interrupts
        // the dig occupation early ("You stop digging.").  This mirrors the
        // _eat_occupation/_tin_occupation arms above; without it a wandering
        // monster's approach was silently ignored and dig() kept being called
        // turn after turn with no interruption message or occupation-clear,
        // desyncing every RNG draw and screen from the point of contact on.
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
            g._dig_occupation = null;
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: allmain.c moveloop_core():485 — the learn() occupation (set by
    // spell.c study_book()).  An UNTIMED occupation: learn() counts
    // context.spbook.delay up toward zero itself, one turn per call, so the move
    // loop runs a game turn per step with no nhgetch between them and the whole
    // multi-turn study yields a single captured frame.
    if (g._study_occupation) {
        const { learn_step } = await import('./spell.js');
        const busy = await learn_step();
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        if (!busy) g._study_occupation = null;
        if (busy && monster_nearby()) {
            await (await import('./hack.js')).stop_occupation(true);
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output(); /* allmain.c:509 */
        return;
    }

    // C ref: cmd.c set_occupation(dosearch, "searching", gm.multi) +
    // allmain.c moveloop_core():485 `(*go.occupation)()` — a counted search
    // ("20s") arms a timed occupation so the move loop re-runs dosearch each
    // turn (decrementing gm.multi) WITHOUT reading another command key, exactly
    // like #eat/#force above.  No nhgetch fires between occupation turns, so the
    // whole run produces a single captured frame (read at the next command
    // boundary) — unless a monster-combat message overflows the top line, whose
    // blocking --More-- inside the turn's movemon() captures its own frames.
    if (g._search_occupation) {
        // C: timed_occ_fn is dosearch() itself, so once nomul(0) has zeroed
        // gm.multi its cmd_safety_prevention() refuses next to a hostile (no
        // search, "You already found a monster.") yet the turn still elapses.
        await dosearch();
        // C timed_occupation(): `if (gm.multi > 0) gm.multi--; return multi>0`.
        if ((g.multi ?? 0) > 0) g.multi -= 1;
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        // still counting down => go.occupation stays armed for next turn (C:
        // `(*go.occupation)() == 0` false).  If dosearch0 already found
        // something this turn (nomul(0)), multi is 0 here and occupation ends
        // silently, same as C's `go.occupation = 0` happening before the
        // monster_nearby() check below.
        const stillOccupied = (g.multi ?? 0) > 0;
        if (!stillOccupied) g._search_occupation = null;
        // C ref: allmain.c moveloop_core():501-508 — after running the
        // occupation for the turn, a now-adjacent hostile monster stops the
        // occupation early (stop_occupation(): "You stop searching." + nomul(0)).
        // stop_occupation() only prints when go.occupation was still set, i.e.
        // the repeat hadn't already ended this same turn.
        if (monster_nearby()) {
            // C: stop_occupation() — prints only while go.occupation is still
            // set, and ALWAYS ends in nomul(0) -> end_running(), which clears
            // the run == 8 a finished travel leaves behind (a later F-prefix
            // attack otherwise stops for the visible monster).
            await (await import('./hack.js')).stop_occupation();
            reset_eat(); /* allmain.c:508: an interrupted meal is flagged for reset */
        }
        // C ref: allmain.c:510 — interruption clears multi before the delay.
        await (await import('./hack.js')).runmode_delay_output();
        return;
    }

    // C ref: cmd.c:1931 set_occupation(donull, "waiting", gm.multi) — a counted
    // wait ("20.") is a timed occupation, exactly like the counted search above,
    // so an interruption prints "You stop waiting." and a hostile that steps
    // next to the hero ends the rest early.  donull() itself does nothing.
    if (g._wait_occupation) {
        await donull(); // timed_occ_fn == donull: safe_wait guard once multi == 0
        if ((g.multi ?? 0) > 0) g.multi -= 1;
        g.context = g.context || {};
        g.context.move = 1;
        g._pendingTurn = true;
        const stillOccupied = (g.multi ?? 0) > 0;
        if (!stillOccupied) g._wait_occupation = null;
        if (monster_nearby()) {
            await (await import('./hack.js')).stop_occupation();
            reset_eat();
        }
        await (await import('./hack.js')).runmode_delay_output();
        return;
    }

    // C ref: allmain.c moveloop_core():515 — `if (gm.multi > 0) { lookaround();
    // ... else { --gm.multi; rhack(gc.cmd_key); } }`.  A count-prefixed command
    // ("20.") REPEATS itself once per turn WITHOUT reading another key.  That
    // arm was missing, so a counted rest ran exactly ONE turn and the leftover
    // count sat in gm.multi while the loop went back to the keyboard: seed4500
    // reached its 4th #pray at turn 156 where C reaches it at 195.
    // lookaround() is a no-op for a counted non-movement command (C returns
    // from it immediately unless svc.context.run is set).  A counted WALK is
    // different: cmd.c rhack():3786-3788 arms `if (gm.multi) svc.context.mv =
    // TRUE; domove();`, so the later steps are this loop's context.mv arm
    // (allmain.c:515-526), which calls domove() directly instead of rhack().
    // The input redraw above is then skipped (a hallucinating hero's
    // see_monsters()/see_objects() display-rng draws), context.nopick from an
    // 'm' prefix persists, and rhack()'s per-command resets never run.
    let cmd_key = 0;
    let countedWalk = false;
    if ((g.multi ?? 0) > 0 && g.context?.mv && !g.context?.run) {
        const H = await import('./hack.js');
        await H.lookaround();
        await H.runmode_delay_output();
        if (!g.multi) {
            g.context.move = 0;
            return;
        }
        if (g.multi < COLNO && !(g.multi -= 1)) H.end_running(true);
        g.context.move = 1;
        countedWalk = true;
    } else if ((g.multi ?? 0) > 0 && !g.context?.mv && !g.context?.run && g._cmd_key) {
        // C ref: allmain.c:502-503 — `lookaround(); runmode_delay_output();`
        // precedes the repeat; on every 7th turn (RUN_LEAP) its curs_on_u() is
        // flush_screen(1), which paints the previous repeat's map changes
        // (e.g. magic mapping) before the next prompt raises its --More--.
        await (await import('./hack.js')).runmode_delay_output();
        g.multi -= 1;
        cmd_key = g._cmd_key;
    }

    // Read and execute one command.  rhack clears the previous command's
    // top-line message only after the capture for that command has fired
    // (i.e. after its own nhgetch returns), so a free-action message such as
    // dolook's "You see no objects here." survives onto the captured screen.
    g._end_turn_cb_ran = false;
    if (countedWalk) await domove(g.u.dx, g.u.dy, false);
    else {
        await rhack(cmd_key);
        // cmd.c:3762-3773: an accepted menu prefix reads the next key in
        // this pass, before deferred travel, redraws or end_turn callbacks.
        while (g.context._m_seen) await rhack(0);
    }

    if (!g.extensions?.modules.length) await post_command_goto();

    // C ref: allmain.c:541 — `if (gv.vision_full_recalc) vision_recalc(0);`
    // right after rhack()/deferred_goto(), before the next iteration's redraw.
    // It is part of end_turn_callbacks() below, which hack.js's inline run loop
    // has already called for its own steps: the run loop's trailing takeTurn()
    // may raise the flag again, and C only consumes THAT one in the next
    // iteration's redraw block, after see_monsters()/see_objects().
    // C ref: allmain.c:558 — `if (gl.luacore && nhcb_counts[NHCB_END_TURN])`
    // run nh_callback_run("end_turn") at the tail of moveloop_core(); only the
    // tutorial registers one (nhlib.lua tutorial_turn()).
    // A run can process the next pass's monster phase inline, then hand back
    // its (helpless) command half with move set and no input to read.
    if (!g._end_turn_cb_ran || (g.multi < 0 && g.context.move && g.extensions?.listeners.has('end_turn')))
        await end_turn_callbacks();
    g._end_turn_cb_ran = false;

    // A command that took game time schedules the per-turn work for the
    // next iteration (so the status line / map reflect the elapsed turn
    // when the next screen is captured).
    if (g.context?.move) {
        g._pendingTurn = true;
    }
}

// C ref: allmain.c moveloop()
export async function moveloop(resuming) {
    vision_recalc(0);
    await docrt();
    await flush_screen(1);

    for (;;) {
        try {
            await moveloop_core();
        } catch (e) {
            if (e instanceof NetHackPanic) break;   // panic() ends the process
            throw e;
        }
        if (game.program_state?.gameover) break;
    }
}

// ===========================================================================
// allmain.c: the remaining top-level functions, translated.  APPEND-ONLY —
// nothing above this line calls anything below it, and nothing below mutates
// state the live loop reads.  Heavy modules are pulled in with dynamic
// import() rather than a new static edge: display.js statically imports this
// file, so a static import back would flip ESM eval order.
//
// STRUCTURAL MISMATCH (reported, deliberately not rewired): C drives every
// multi-turn activity through the single `go.occupation` function pointer plus
// `ga.afternmv`, and moveloop_core() polls exactly that one slot.  This port
// instead polls named per-subsystem slots (game._wait_occupation, the
// _lvltport_dest scheduler, invent.js start_occupation(), ...).  The
// moveloop_preamble() below is therefore a faithful translation of C's model
// and NOT a drop-in for the live loop's decomposition
// (moveloop_preamble_messages() + u_init.js moveloop_preamble_startup()).
// ===========================================================================

// C ref: allmain.c:33 early_init(argc, argv) — the pre-option-parsing globals
// pass, called from main() before any window or config work.
//
// Four of its six callees have no JS counterpart because the port has no
// separate "globals" storage to initialise: decl.c decl_globals_init(),
// objects.c objects_globals_init() and monst.c monst_globals_init() copy the
// read-only template tables into the mutable per-game ones, which js/ holds as
// module-level tables that are reset per game where it matters (newgame()'s
// adj_erinys(0) is one such reset).  sys.c sys_early_init()'s RESULT for this
// build is the frozen table in js/cfgfiles.js:149.
export function early_init(argc, argv) {
    program_state_init();
    /* CRASHREPORT is not defined for this build: no crashreport_init(). */
    void argc; void argv;
    decl_globals_init();
    objects_globals_init();
    monst_globals_init();
    sys_early_init();
    runtime_info_init();
}

// C ref: decl.c program_state_init() — zero the struct, then set the two
// fields that are not zero at startup.
function program_state_init() {
    game.program_state = game.program_state || {};
    const ps = game.program_state;
    ps.gameover = 0;
    ps.something_worth_saving = 0;
    ps.in_moveloop = 0;
    ps.beyond_savefile_load = 0;
    ps.panicking = 0;
    ps.exiting = 0;
    ps.saving = ps.restoring = ps.freeing = 0;
}
// The three table-copy initialisers (decl.c/objects.c/monst.c) have no port;
// sys_early_init()'s outcome is js/cfgfiles.js:149's frozen defaults, so it is
// a no-op here. runtime_info_init() (sys.c) DOES have a real port — js/mdlib.js
// — imported above; a local no-op used to shadow it here, so nomakedefs'
// version/build-date banner never got populated and every 'V'/#version press
// showed the placeholder Hack-1.0-era default instead of the real banner.
// NOTE: early_init() itself still has no caller anywhere in this port (it is
// only ever defined/exported here) — js/jsmain.js's start() now calls
// runtime_info_init()'s real trigger directly (early_init(0, null)), since
// that is the only one of early_init()'s five sub-calls that does anything.
function decl_globals_init() { /* decl.c: no separate globals store in js/ */ }
function objects_globals_init() { /* objects.c: js/mkobj.js objects[] is live */ }
function monst_globals_init() { /* monst.c: js/makemon.js MONS[] is live */ }
function sys_early_init() { /* sys.c: see js/cfgfiles.js:149 */ }

// C ref: allmain.c:48 moveloop_preamble(resuming) — everything that happens
// once between newgame()/restore and the first moveloop_core() iteration.
export async function moveloop_preamble(resuming) {
    const g = game;
    const u = g.u;

    /* if a save file created in normal mode is now being restored in
       explore mode, treat it as normal restore followed by 'X' command
       to use up the save file and require confirmation for explore mode */
    if (resuming && g.iflags?.deferred_X) {
        const { enter_explore_mode } = await import('./cmd.js');
        await enter_explore_mode();
    }

    /* side-effects from the real world */
    g.flags = g.flags || {};
    g.flags.moonphase = phase_of_the_moon();
    if (g.flags.moonphase === FULL_MOON) {
        await pline('You are lucky!  Full moon tonight.');
        change_luck(1);
    } else if (g.flags.moonphase === NEW_MOON) {
        await pline('Be careful!  New moon tonight.');
    }
    g.flags.friday13 = friday_13th();
    if (g.flags.friday13) {
        await pline('Watch out!  Bad things can happen on Friday the 13th.');
        change_luck(-1);
    }

    if (!resuming) { /* new game */
        g.program_state = g.program_state || {};
        g.program_state.beyond_savefile_load = 1; /* for TTY_PERM_INVENT */
        g.context = g.context || {};
        g.context.rndencode = rnd(9000);
        {   /* for side-effects of starting gear */
            const { set_wear } = await import('./do_wear.js');
            await set_wear(null);
        }
        {
            const { reset_justpicked, pickup } = await import('./pickup.js');
            const { inventoryArray } = await import('./invent.js');
            reset_justpicked(inventoryArray());   /* C: gi.invent */
            await pickup(1);                      /* autopickup at start spot */
        }
        /* only matters if someday a character is able to start with
           clairvoyance; without this, the first "random" occurrence would
           always kick in on turn 1 */
        g.context.seer_turn = rnd(30);
        /* give hero initial movement points; new game only--for restore,
           pending movement points were included in the save file */
        u.umovement = NORMAL_SPEED;
        {
            const { initrack } = await import('./track.js');
            initrack();
        }
    }
    g.disp = g.disp || {};
    g.disp.botlx = true; /* for STATUS_HILITES */
    if (resuming) { /* restoring old game */
        {   /* subset of pickup() */
            const { read_engr_at } = await import('./engrave.js');
            await read_engr_at(u.ux, u.uy);
        }
        {
            const { fix_shop_damage } = await import('./shk.js');
            await fix_shop_damage();
        }
    }

    {   /* in case they auto-picked up something */
        const { encumber_msg } = await import('./invent.js');
        await encumber_msg();
    }
    if (g.defer_see_monsters) {
        g.defer_see_monsters = false;
        const { see_monsters } = await import('./display.js');
        await see_monsters();
    }

    u.uz0 = u.uz0 || { dnum: 0 }; /* u_init.c:979 u.uz0.dnum = 0 */
    u.uz0.dlevel = u.uz?.dlevel;
    g.context.move = 0;

    /* finish processing "--debug:fuzzer" from the command line */
    if (g.iflags?.fuzzerpending) {
        g.iflags.debug_fuzzer = true;      /* C: fuzzer_impossible_panic */
        g.iflags.fuzzerpending = false;
    }

    g.program_state.in_moveloop = 1;
    /* for perm_invent preset at startup, display persistent inventory after
       invent is fully populated and the in_moveloop flag has been set */
    if (g.iflags?.perm_invent) {
        const { update_inventory } = await import('./invent.js');
        await update_inventory();
    }
}

// C ref: allmain.c:699 init_sound_disp_gamewindows() — create the four
// windows, then show them in the order the mac port liked.
//
// This build: VIA_WINDOWPORT() is true for tty (windowprocs.status_update is
// not the genl_ stub), CHANGE_COLOR/MACOS9 are undefined, STATUS_HILITES IS
// defined (so the standalone WIN_STATUS display is compiled out) and
// TTY_PERM_INVENT is defined.
export async function init_sound_disp_gamewindows() {
    const W = await import('./wintty.js');
    const { NHW_MESSAGE, NHW_STATUS, NHW_MAP, NHW_MENU, WIN_ERR,
            MENU_BEHAVE_STANDARD, MENU_BEHAVE_PERMINV } = await import('./const.js');
    const g = game;
    let menu_behavior = MENU_BEHAVE_STANDARD;

    {
        const { activate_chosen_soundlib } = await import('./sounds.js');
        activate_chosen_soundlib();
    }

    if (g.iflags?.wc_splash_screen && !g.flags?.randomall) {
        SoundAchievement(0, sa2_splashscreen, 0);
        /* ToDo: new splash screen invocation will go here */
    } else {
        SoundAchievement(0, sa2_newgame_nosplash, 0);
    }

    g.WIN_MESSAGE = W.tty_create_nhwindow(NHW_MESSAGE);
    if (VIA_WINDOWPORT()) {
        status_initialize(false);
    } else {
        g.WIN_STATUS = W.tty_create_nhwindow(NHW_STATUS);
    }
    g.WIN_MAP = W.tty_create_nhwindow(NHW_MAP);
    g.WIN_INVEN = W.tty_create_nhwindow(NHW_MENU);
    if (g.WIN_INVEN !== WIN_ERR)
        adjust_menu_promptstyle(g.WIN_INVEN, g.iflags?.menu_headings);

    /* TTY_PERM_INVENT: WINDOWPORT(tty) holds for this build */
    if (g.WIN_INVEN !== WIN_ERR) {
        menu_behavior = MENU_BEHAVE_PERMINV;
        prepare_perminvent(g.WIN_INVEN);
    }
    /* in case of early quit where WIN_INVEN could be destroyed before ever
       having been used, use it here to pacify the Qt interface */
    W.tty_start_menu(g.WIN_INVEN, menu_behavior);
    W.tty_end_menu(g.WIN_INVEN, null);

    /*
     * The mac port is not DEPENDENT on the order of these
     * displays, but it looks a lot better this way...
     */
    /* STATUS_HILITES is defined: no display_nhwindow(WIN_STATUS, FALSE) */
    W.tty_display_nhwindow(g.WIN_MESSAGE, false);
    {
        const { clear_glyph_buffer } = await import('./display.js');
        clear_glyph_buffer();
    }
    W.tty_display_nhwindow(g.WIN_MAP, false);
    if (g.iflags?.perm_invent_pending)
        check_perm_invent_again();
}

// C ref: sounds.h SoundAchievement(dlvl, achidx, aflags) and the sa2_* enum —
// this build has no soundlib bound, so both are no-ops (js/sounds.js:1570
// activate_chosen_soundlib() selects the "no sound" lib).
const sa2_splashscreen = 1, sa2_newgame_nosplash = 2;
function SoundAchievement(_dlvl, _achidx, _aflags) { }
// C ref: winprocs.h VIA_WINDOWPORT() — TRUE when the port supplies a real
// status_update; js/wintty.js's tty_procs does, so this is TRUE for tty.
function VIA_WINDOWPORT() { return true; }
// status_initialize / adjust_menu_promptstyle / prepare_perminvent /
// check_perm_invent_again are windowport hooks; js/wintty.js:121 keeps the same
// stubs (frozen/terminal.js owns the real grid, and coverage.mjs marks
// wintty.c/windows.c N/A).
function status_initialize(_mode) { /* js/wintty.js:121 */ }
function adjust_menu_promptstyle(_win, _menu_headings) { }
function prepare_perminvent(_win) { }
function check_perm_invent_again() { }

// C ref: allmain.c:854 welcome(new_game) — the startup greeting.
// `new_game === false` means "restoring an old game".
export async function welcome(new_game) {
    const g = game;
    const u = g.u || {};
    const currentgend = Upolyd(u) ? u.mfemale : g.flags?.female,
          adrift = (u.ualign?.type !== u.ualignbase?.[A_CURRENT]);

    {
        /* nhlua.h NHCORE_START_NEW_GAME / NHCORE_RESTORE_OLD_GAME; the enum is
           private to js/nhlua.js:108, so the two values are named here. */
        const NHCORE_START_NEW_GAME = 0, NHCORE_RESTORE_OLD_GAME = 1;
        const { l_nhcore_call } = await import('./nhlua.js');
        l_nhcore_call(new_game ? NHCORE_START_NEW_GAME : NHCORE_RESTORE_OLD_GAME);
    }

    /* skip "welcome back" if restoring a doomed character */
    const { ugenocided, udeadinside } = await import('./polyself.js');
    if (!new_game && Upolyd(u) && ugenocided()) {
        /* death via self-genocide is pending */
        await pline(`You're back, but you still feel ${udeadinside()} inside.`);
        return;
    }

    if (Hallucination())
        await pline('NetHack is filmed in front of an undead studio audience.');

    /*
     * The "welcome back" message always describes your innate form
     * even when polymorphed or wearing a helm of opposite alignment.
     * Alignment is shown unconditionally for new games; for restores
     * it's only shown if it has changed from its original value.
     * Sex is shown for new games except when it is redundant; for
     * restores it's only shown if different from its original value.
     */
    let buf = '';
    if (new_game || u.ualignbase?.[A_ORIGINAL] !== u.ualignbase?.[A_CURRENT]
        || adrift)
        buf += ` ${adrift ? 'adrift ' : ''}${adrift
            ? align_str(u.ualign?.type)
            : align_str(u.ualignbase?.[A_CURRENT])}`;
    const urole = roles[game.initrole], urace = races[game.initrace] || races[0];
    if (!urole?.name?.f
        && (new_game
            ? (urole?.allow & (ROLE_MALE | ROLE_FEMALE)) === (ROLE_MALE | ROLE_FEMALE)
            : !!currentgend !== !!(game.initgend === 1)))
        buf += ` ${genders[currentgend ? 1 : 0].adj}`;
    buf += ` ${urace.adj} ${(currentgend && urole?.name?.f) ? urole.name.f
                                                           : urole?.name?.m}`;

    await pline(new_game
        ? `${Hello(gameRoleMnum())} ${welcomePlname()}, welcome to NetHack!`
          + `  You are a${buf}.`
        : `${Hello(gameRoleMnum())} ${welcomePlname()}, the${buf},`
          + ' welcome back to NetHack!');

    if (new_game) {
        /* guarantee that 'major' event category is never empty */
        livelog_printf(LL_ACHIEVE,
                       `${welcomePlname()} the${buf} entered the dungeon`);
    } else {
        /* if restoring in Gehennom, give same hot/smoky message as when
           first entering it */
        await (await import('./do.js')).hellish_smoke_mesg();
        /* remind player of the level annotation, like in goto_level() */
        const { print_level_annotation } = await import('./dungeon.js');
        await print_level_annotation();
    }
}

// C ref: allmain.c:933 do_positionbar() — build the msdos POSITIONBAR string:
// pairs of (marker, x) for every mapped staircase, then the hero.  Not compiled
// for this build (POSITIONBAR is undefined), so moveloop_core() never calls it;
// translated for completeness.  async only because js/glyphs.js is otherwise
// outside this module's static import graph.
export async function do_positionbar() {
    const { glyph_to_cmap } = await import('./glyphs.js');
    const pbar = [];

    /* TODO: use the same method as getpos() so objects don't cover stairs */
    /* FIXME: traversing 'stairs' list ignores mimics that pose as stairs */
    for (let stway = game.stairs; stway; stway = stway.next) {
        const x = stway.sx, y = stway.sy;
        const glyph = game.level?.at(x, y)?.glyph;
        const symbol = glyph_to_cmap(glyph);

        if (is_cmap_stairs(symbol)) {
            pbar.push(stway.up ? '<' : '>');
            pbar.push(String.fromCharCode(x));
        }
    }

    /* hero location */
    if (game.u?.ux) {
        pbar.push('@');
        pbar.push(String.fromCharCode(game.u.ux));
    }
    /* fence post: C's '\0' terminator is the JS string end */

    update_positionbar(pbar.join(''));
}

// C ref: sym.h:107 is_cmap_stairs(i) — S_upstair..S_brdnladder (25..32).
const S_upstair_pb = 25, S_brdnladder_pb = 32;
function is_cmap_stairs(i) { return i >= S_upstair_pb && i <= S_brdnladder_pb; }
// C ref: winprocs.h update_positionbar() — js/wintty.js:1328
// tty_update_positionbar() is the (empty) tty implementation.
function update_positionbar(pbar) { void pbar; /* js/wintty.js:1328 */ }

// C ref: allmain.c:987 timet_to_seconds(ttim) — seconds represented by a
// time_t, as a long.
export function timet_to_seconds(ttim) {
    /* for Unix-based and Posix-compliant systems, a cast to 'long' would
       suffice but the C Standard doesn't require time_t to be that simple */
    return timet_delta(ttim, 0);
}

// C ref: allmain.c:996 timet_delta(etim, stim) — difftime() in whole seconds.
// The port's clock values (game.urealtime.start_timing / finish_time) are
// seconds since the epoch, i.e. C's time_t, so difftime is a subtraction.
export function timet_delta(etim, stim) {
    /* difftime() is a STDC routine which returns the number of seconds
       between two time_t values as a 'double' */
    return Math.trunc((etim | 0) - (stim | 0));
}
