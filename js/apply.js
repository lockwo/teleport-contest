// apply.js: #apply, #rub, and the queued command pass after wielding a tool.
//
// C ref: apply.c doapply()/apply_ok()/use_stethoscope().
//
// RNG faithfulness: the only path exercised by the owned starter sessions is
// applying a STETHOSCOPE.  The crucial RNG-faithful detail is the
// "one free use per turn" rule (apply.c:313-341):
//
//   res = (gh.hero_seq == svc.context.stethoscope_seq) ? ECMD_TIME : ECMD_OK;
//   svc.context.stethoscope_seq = gh.hero_seq;
//
// The first stethoscope use of a turn returns ECMD_OK (NO game turn passes,
// so the per-turn block — movemon / mcalcmove / maybe_generate_rnd_mon /
// gethungry — does NOT run and consumes NO RNG); a second use in the same
// hero_seq costs the turn.  Without this, the port would (wrongly) advance a
// turn on a self-probe, desynchronising the PRNG stream against C — which is
// exactly the seed0016 divergence: C records 0 RNG for the stethoscope-self
// step, the port was firing a whole per-turn block there.
//
// hero_seq is `svm.moves << 3` (allmain.c); since `a c .` here is the hero's
// very first action before any turn has elapsed, stethoscope_seq (init 0) and
// hero_seq differ on the first use, giving the free ECMD_OK.

import { makeplural } from './plural.js';
import { Levitation_hero, Fumbling_hero, Passes_walls_hero, Wounded_legs_hero, Deaf_hero, Stunned_hero, See_invisible_hero, Stone_resistance_hero } from './youprop.js';
import { HBlinded_hero, Blinded_hero, Blindfolded_hero } from './youprop.js';
import { game, svc_context_run } from './gstate.js';
import { cvt_sdoor_to_door } from './detect.js';
import { Blind as Blind_vision } from './vision.js';
import { Hallucination_u } from './display.js';
import { s_suffix, plur, an } from './hacklib.js';
import { CQ_CANNED, CMDQ_KEY, CMDQ_EXTCMD, NO_KILLER_PREFIX, KILLED_BY, PARANOID_BREAKWAND, COST_SPLAT,
         ECMD_OK, ECMD_TIME, ECMD_CANCEL, ECMD_FAIL, Trap_Killed_Mon } from './const.js';
import { clear_flags, SUPPRESS_IT, SUPPRESS_INVISIBLE, SUPPRESS_MAPPEARANCE } from './const.js';
import { rn2, rnd, rn1, rnl, d } from './rng.js';
import { shuffle_int_array } from './rnd.js';
import { begin_burn, end_burn } from './timeout.js';

import {
    TOOL_CLASS, WAND_CLASS, SPBOOK_CLASS, POTION_CLASS, WEAPON_CLASS,
    COIN_CLASS, MAGIC_MARKER, SPE_BLANK_PAPER,
    SPE_BOOK_OF_THE_DEAD, POT_OIL, objects, mksobj, weight, base_oc_cost,
} from './mkobj.js';
import { DESCR_BY_OTYP } from './o_descr_data.js';
// Leaf data module (no imports of its own), so a static import is cycle-free.
import { mflags1_of, mflags2_of, msound_of } from './monflags_data.js';
import { find_mac, species } from './worn.js';
import {
    SDOOR, SCORR, DOOR, CORR, D_LOCKED, D_CLOSED, STONE, STATUE_TRAP,
    IS_FURNITURE, IS_AIR, IS_ROOM, IS_WALL, IS_DOOR, HAND, FACE, NOSE, HEAD,
    STOMACH, TIMEOUT,
    ZAP_POS, isok, M_AP_OBJECT,
} from './const.js';
import { accessible } from './monmove.js';
// C ref: apply.c do_break_wand() — the shared explode() call, its direction
// table, the dig-a-pit-vs-hole choice, and the room type the digging branch
// treats as "no liquid to fill it".
import {
    EXPL_MAGICAL, EXPL_FIERY, EXPL_FROSTY, N_DIRS, xdir, ydir,
    DIGCHECK_FAILED, DIGCHECK_FAIL_BOULDER, PIT, HOLE, ROOM, ICE,
    MELT_ICE_AWAY, NO_MM_FLAGS, OBJ_FREE, OBJ_FLOOR, OBJ_INVENT, OBJ_MINVENT,
    GETOBJ_SUGGEST, GETOBJ_EXCLUDE, GETOBJ_EXCLUDE_INACCESS } from './const.js';
import { S_EYE, S_LIGHT } from './symbols.js';
import { surface as surface_word, ceiling } from './dungeon.js';

// C ref: include/onames.h — STETHOSCOPE object type index (mkobj.js OBJECTS
// row [237, "STETHOSCOPE", ...]).  Defined locally to avoid threading a new
// export through mkobj.js.
const STETHOSCOPE = 237;
const SPE_NOVEL = 408; // mkobj.js OBJECT_DATA — novel (a spellbook subtype)

// C ref: include/onames.h — lamp/lantern object types rubbed by dorub().
const BRASS_LANTERN = 226, OIL_LAMP = 227, MAGIC_LAMP = 228;
// Graystones and royal jelly route to use_stone/use_royal_jelly (not exercised).
// C ref: objclass.h enum obj_class_types — GEM_CLASS is 13; the 9 that used to
// be here is SCROLL_CLASS, so dorub()'s graystone arm could never fire.
const GEM_CLASS = 13, FOOD_CLASS = 7, RING_CLASS = 4, RANDOM_CLASS = 0;
// Applicable foods (mkobj.js OBJECT_DATA indices).
const EUCALYPTUS_LEAF = 276, LUMP_OF_ROYAL_JELLY_OTYP = 286, CREAM_PIE = 287;
const BANANA = 281;       // apply_ok DOWNPLAYs a banana while hallucinating
const BULLWHIP_OTYP = 82; // mkobj.js OBJECT_DATA otyp column
const STATUE_OTYP = 476;  // mkobj.js STATUE
// skills.h P_SKILL levels used by calc_pole_range().
const P_SKILLED = 3, P_EXPERT = 4;

// C ref: include/onames.h — the lock-picking tools (mkobj.js OBJECTS rows).
const SKELETON_KEY = 221, LOCK_PICK = 222, CREDIT_CARD = 223;
// C ref: include/onames.h SACK/OILSKIN_SACK/BAG_OF_HOLDING (mkobj.js rows).
const SACK_OTYP = 217, OILSKIN_SACK_OTYP = 218, BAG_OF_HOLDING_OTYP = 219;
// C ref: include/onames.h LARGE_BOX/CHEST/ICE_BOX/BAG_OF_TRICKS.
const LARGE_BOX_OTYP = 214, CHEST_OTYP = 215, ICE_BOX_OTYP = 216,
      BAG_OF_TRICKS_OTYP = 220;


// Lazily-imported deps (invent.js / display.js pull cmd.js transitively, so we
// avoid a static import cycle).
let _invent = null;
let _display = null;
let _cmd = null;
let _uhitm = null;
let _vision = null;
let _enhance = null;
let _pager = null;
async function loadDeps() {
    if (!_invent) _invent = await import('./invent.js');
    if (!_display) _display = await import('./display.js');
    if (!_cmd) _cmd = await import('./cmd.js');
    if (!_uhitm) _uhitm = await import('./uhitm.js');
    if (!_vision) _vision = await import('./vision.js');
    if (!_enhance) _enhance = await import('./enhance.js');
    if (!_pager) _pager = await import('./pager.js');
}

// C ref: do_name.c x_monnam — the article+name string for a monster.  Routed
// through uhitm.js's port (lazily, to avoid a static import cycle).
function x_monnam(mtmp, article, adjective, suppress, called) {
    return _uhitm.x_monnam(mtmp, article, adjective, suppress, called);
}

// C ref: apply.c apply_ok() — getobj() callback: which carried items are
// suggested / selectable for "use or apply".  Faithful to the starter classes
// (tools/wands/spellbooks are SUGGEST; coins DOWNPLAY; applicable weapons
// SUGGEST).  Anything else is selectable-but-not-suggested.
function apply_ok(obj) {
    const I = _invent;
    const EXCLUDE = I ? I.GETOBJ_EXCLUDE : -3;
    const EXCLUDE_SELECTABLE = I ? I.GETOBJ_EXCLUDE_SELECTABLE : 0;
    const DOWNPLAY = I ? I.GETOBJ_DOWNPLAY : 1;
    const SUGGEST = I ? I.GETOBJ_SUGGEST : 2;

    if (!obj) return EXCLUDE;

    if (obj.oclass === TOOL_CLASS || obj.oclass === WAND_CLASS
        || obj.oclass === SPBOOK_CLASS)
        return SUGGEST;

    if (obj.oclass === COIN_CLASS) return DOWNPLAY;

    // C ref: apply.c apply_ok() — is_pick/is_axe/is_pole/BULLWHIP all SUGGEST.
    // A Knight's starting lance is the common case; the blanket
    // EXCLUDE_SELECTABLE left it off the apply prompt's suggested-letter list.
    if (obj.oclass === WEAPON_CLASS) {
        if (I && (I.is_pick(obj) || I.is_axe(obj) || I.is_pole(obj)))
            return SUGGEST;
        if (obj.otyp === BULLWHIP_OTYP) return SUGGEST;
        return EXCLUDE_SELECTABLE;
    }

    if (obj.oclass === POTION_CLASS) {
        // C ref: apply.c apply_ok() — only an UNIDENTIFIED potion downplays; an
        // identified one is SUGGESTed when it is oil and otherwise falls
        // through to EXCLUDE_SELECTABLE below.  Returning DOWNPLAY for every
        // potion set getobj()'s forceprompt, so 'a' with nothing applicable
        // raised the prompt instead of printing "You don't have anything to
        // use or apply." (holy water is type-known from turn 1).
        // C's oc_name_known: an object with no randomized appearance is
        // type-known from init_objects (see invent.js not_fully_identified).
        const typeKnown = !!objects[obj.otyp]?.oc_name_known
            || DESCR_BY_OTYP[obj.otyp] == null;
        if (!obj.dknown || !typeKnown) return DOWNPLAY;
        if (obj.otyp === POT_OIL) return SUGGEST;
    }

    // C ref apply.c:4185 — certain foods are applicable (cream pie -> facial,
    // eucalyptus leaf -> cure, royal jelly -> eat).  These are SUGGESTed so the
    // apply prompt lists their invlet (e.g. the wished cream pie 'o').
    if (obj.otyp === CREAM_PIE || obj.otyp === EUCALYPTUS_LEAF
        || obj.otyp === LUMP_OF_ROYAL_JELLY_OTYP)
        return SUGGEST;

    // C ref: apply.c:4190 — a hallucinating hero can "phone" a banana.
    if (obj.otyp === BANANA && !!game.u?.uhallu) return DOWNPLAY;

    // C ref: apply.c:4193 — a gray stone is SUGGESTed unless the hero KNOWS it
    // isn't a touchstone.  Omitting the whole branch dropped every carried
    // luckstone/loadstone/flint/touchstone out of the apply prompt's
    // suggested-letter list, which is printed verbatim on the topline.
    if (is_graystone_otyp(obj.otyp)) {
        if (!obj.dknown) return SUGGEST;
        if (obj.otyp !== TOUCHSTONE
            && (objects[TOUCHSTONE]?.oc_name_known
                || objects[obj.otyp]?.oc_name_known))
            return EXCLUDE_SELECTABLE;
        return SUGGEST;
    }

    return EXCLUDE_SELECTABLE;
}

// C ref: allmain.c — gh.hero_seq is `svm.moves << 3`.  `svm.moves` (the turn
// counter) is game.moves in the port; before the first turn elapses it is the
// startup value, distinct from the init-0 stethoscope_seq below.
function hero_seq() {
    return game.hero_seq ?? ((game.moves || 0) << 3);
}

const MZ_TINY = 0, MZ_SMALL = 1, MZ_MEDIUM = 2, MZ_LARGE = 3, MZ_HUGE = 4,
      MZ_GIGANTIC = 7;

// ── music.c ────────────────────────────────────────────────────────────────
const LEATHER_DRUM_OTYP = 257;
// C ref: apply.c:4373-4384 — the ten otyps that reach do_play_instrument().
// HORN_OF_PLENTY (252) is deliberately NOT one of them.
const INSTRUMENT_OTYPS = new Set([247 /*WOODEN_FLUTE*/, 248 /*MAGIC_FLUTE*/,
    249 /*TOOLED_HORN*/, 250 /*FROST_HORN*/, 251 /*FIRE_HORN*/,
    253 /*WOODEN_HARP*/, 254 /*MAGIC_HARP*/, 256 /*BUGLE*/,
    257 /*LEATHER_DRUM*/, 258 /*DRUM_OF_EARTHQUAKE*/]);

// C ref: prop.h Deaf — the hero can't hear.  Never set for these heroes but
// the stethoscope's first guard reads it.
function Deaf() { return Deaf_hero(); }

const TIN_OPENER = 239; // mkobj.js OBJECT_DATA index

// C ref: engrave.c freehand() — `!uwep || !welded(uwep) || (!bimanual(uwep)
// && (!uarms || !uarms->cursed))`.  welded() (wield.c) sets bknown on a
// weld-prone cursed uwep, so even a refused-then-declined wand break teaches
// the curse ("a cursed tin opener (wielded)").
function freehand() {
    const uwep = game.uwep;
    return !uwep || !_invent.welded(uwep)
        || (!_invent.bimanual(uwep) && (!game.uarms || !game.uarms.cursed));
}

// C ref: apply.c use_stethoscope() — read a direction, then report on the
// hero (self), an adjacent monster (mstatusline, with the mimic/hidden reveal),
// or the empty square ("You hear nothing special.").
async function use_stethoscope(obj) {
    const { is_whirly } = await import('./monflags_data.js');
    const interference = !!(game.u?.uswallow && is_whirly(game.u.ustuck?.data)
                            && !rn2(role_is(3 /* PM_HEALER */) ? 10 : 3));
    // C ref: apply.c:326 — three guards BEFORE getdir(), each returning ECMD_OK
    // WITHOUT reading a direction key.  Getting that wrong is a keystroke-count
    // bug, not a message bug: the direction key would be handed to the command
    // parser instead.
    if (_invent.nohands_youmonst()) {
        await _display.pline('You have no hands!');   /* not body_part(HAND) */
        return ECMD_OK;
    }
    if (Deaf()) {
        await _display.pline("You can't hear anything!");
        return ECMD_OK;
    }
    if (!freehand()) {
        await _display.pline(`You have no free ${_invent.body_part(HAND)}.`);
        return ECMD_OK;
    }
    // getdir(): read a direction.  '.'/'s' => self (dx=dy=dz=0).
    const dir = await _cmd.getdir();
    if (!dir) return ECMD_CANCEL; // ESC

    // res: first use of this turn is free (ECMD_OK), a repeat costs the turn.
    game.context = game.context || {};
    const seq = hero_seq();
    const res = { v: (seq === game.context.stethoscope_seq) ? ECMD_TIME : ECMD_OK };
    game.context.stethoscope_seq = seq;
    game.bhitpos = { x: game.u.ux, y: game.u.uy }; /* apply.c:343 tentative, reset below */
    game.notonhead = !!game.u.uswallow;

    const { update_topl } = await import('./display.js');
    const { m_at, newsym, map_invisible, feel_newsym } = await import('./display.js');
    const u = game.u;

    // C ref: apply.c:361 — the up/down arm.  Aiming '>' at the floor probes
    // whatever corpse or statue lies there; '<' only reports that the hero
    // can't reach the ceiling.  The old port ignored dz entirely, so `a<tool><`
    // fell through to the adjacent-square scan (rx,ry == the hero's own square)
    // and printed "You hear nothing special.".
    const mstat = (await import('./zap.js')).mstatusline;
    const { Monnam } = await import('./do_name.js');
    if (u.usteed && dir.dz > 0) {
        if (interference) {
            await update_topl(`${Monnam(u.ustuck)} interferes.`);
            await mstat(u.ustuck);
        } else await mstat(u.usteed);
        return res.v;
    } else if (u.uswallow && (dir.dx || dir.dy || dir.dz)) {
        await mstat(u.ustuck);
        return res.v;
    } else if (u.uswallow && interference) {
        await update_topl(`${Monnam(u.ustuck)} interferes.`);
        await mstat(u.ustuck);
        return res.v;
    } else if (dir.dz) {
        const { can_reach_floor, cant_reach_floor } = await import('./engrave.js');
        if (ap_Underwater()) {
            await _display.You_hear('faint splashing.');
        } else if (dir.dz < 0 || !can_reach_floor(true)) {
            await cant_reach_floor(u.ux, u.uy, dir.dz < 0, true, false);
        } else if (await its_dead(u.ux, u.uy, res)) {
            /* message already given */
        } else if ((await import('./const.js')).Is_stronghold(u.uz)) {
            await _display.You_hear('the crackling of hellfire.');
        } else {
            await update_topl(`The ${surface_word(u.ux, u.uy)} seems healthy enough.`);
        }
        return res.v;
    }

    // C ref: apply.c:381 — a CURSED stethoscope has a 1-in-2 chance of
    // reporting the hero's own heartbeat instead, and that rn2(2) is drawn on
    // every use of a cursed one.  It was missing entirely.
    if (obj?.cursed && !rn2(2)) {
        await _display.You_hear('your heart beat.');
        return res.v;
    }

    // C ref: apply.c:386 confdir(FALSE) — a confused or stunned hero probes a
    // RANDOM direction, and that rn2 is drawn before the square is chosen.
    const d = confdir_apply(dir);

    // Self (dx==dy==0): ustatusline().
    if (!d.dx && !d.dy) {
        await (await import('./zap.js')).ustatusline();
        return res.v;
    }

    const rx = u.ux + d.dx, ry = u.uy + d.dy;

    // C ref: apply.c:407 — isok() bounds check.  Off-map -> "faint typing noise".
    if (!isok(rx, ry)) {
        await _display.You_hear('a faint typing noise.');
        return ECMD_OK;
    }

    const mtmp = m_at(rx, ry);
    if (mtmp) {
        game.bhitpos = { x: rx, y: ry }; /* apply.c:399 */
        game.notonhead = (mtmp.mx !== rx || mtmp.my !== ry);
        const mnm = x_monnam(mtmp, /*ARTICLE_A*/ 2, null, SUPPRESS_IT | SUPPRESS_INVISIBLE | SUPPRESS_MAPPEARANCE, false);
        const spotted = _uhitm.canspotmon(mtmp);
        if (mtmp.mundetected) {
            // C ref: apply.c:418 — the "hidden there" line is gated on
            // !canspotmon; the mundetected clear + newsym are not.
            if (!spotted) await update_topl(`There is ${mnm} hidden there.`);
            mtmp.mundetected = 0;
            newsym(mtmp.mx, mtmp.my);
        } else if (mtmp.m_ap_type && mtmp.mappearance) {
            // C ref: apply.c:410 — a disguised monster (mimic) is exposed.
            //   "That <thing> is really <a monster>."
            const { what, plural: use_plural } = await stethoscope_appearance(mtmp);
            await seemimic(mtmp);
            await update_topl(
                `${use_plural ? 'Those' : 'That'} ${what} ${use_plural ? 'are' : 'is'} really ${mnm}.`);
        } else if (game.flags?.verbose !== false && !spotted) {
            // C ref: apply.c use_stethoscope() gates this message on verbose.
            await update_topl(`There is ${mnm} there.`);
        }
        await (await import('./zap.js')).mstatusline(mtmp);
        // C ref: apply.c use_stethoscope() rechecks visibility after revealing.
        if (!_uhitm.canspotmon(mtmp)) map_invisible(rx, ry);
        return res.v;
    }

    // C ref: apply.c:470 — an 'I' mark with nothing under it is cleared.
    if (unmap_invisible_at(rx, ry))
        await update_topl('The invisible monster must have moved.');

    // C ref: apply.c:474 — the stethoscope FINDS secret doors and passages.
    // "a hollow sound.  This must be a secret door!", and the square really
    // becomes a DOOR/CORR: skipping this left a permanently hidden door on a
    // map C had already revealed.
    const lev = game.level?.at(rx, ry);
    if (lev && lev.typ === SDOOR) {
        await _display.You_hear('a hollow sound.  This must be a secret door!');
        cvt_sdoor_to_door(lev);
        _vision.recalc_block_point(rx, ry);
        feel_newsym(rx, ry);
        return res.v;
    }
    if (lev && lev.typ === SCORR) {
        await _display.You_hear('a hollow sound.  This must be a secret passage!');
        lev.typ = CORR; clear_flags(lev);
        _vision.unblock_point(rx, ry);
        feel_newsym(rx, ry);
        return res.v;
    }

    // C ref: apply.c:483 — a corpse/statue on the target square gets its own
    // report; only an otherwise empty square says "nothing special".
    if (!await its_dead(rx, ry, res))
        await update_topl('You hear nothing special.');
    return res.v;
}

// C ref: display.c unmap_invisible(x, y) — clear a remembered "sensed but
// unseen monster" mark.  Returns TRUE if there was one.
function unmap_invisible_at(x, y) {
    const loc = game.level?.at(x, y);
    if (!game.level?.flags?.hero_memory || !loc?.invisMon) return false;
    _display.unmap_object(x, y);
    _display.newsym(x, y);
    return true;
}

// C ref: cmd.c confdir(FALSE) — while confused (1-in-5) or stunned, the probed
// direction is replaced by a random one.  dirs_ord/xdir/ydir mirror cmd.js's
// private copies of the same C tables.
const DIRS_ORD_A = [0, 2, 4, 6, 1, 3, 5, 7];
const XDIR_A = [-1, -1, 0, 1, 1, 1, 0, -1];
const YDIR_A = [0, -1, -1, -1, 0, 1, 1, 1];
const PM_GRID_BUG_A = 116;
function confdir_apply(dir) {
    const u = game.u;
    const stunned = (u?.uprops?.Stun || 0) > 0 || !!u?.Stunned || !!u?.formprops?.Stunned;
    const confused = (u?.uprops?.Confusion || 0) > 0;
    const impaired = stunned || (confused && !rn2(5));
    if (!impaired) return dir;
    const kmax = (u?.umonnum === PM_GRID_BUG_A) ? 4 : 8;
    const k = DIRS_ORD_A[rn2(kmax)];
    return { dx: XDIR_A[k], dy: YDIR_A[k], dz: 0 };
}


// C ref: apply.c its_dead(rx, ry, resp) — report on a corpse or statue at
// (rx, ry).  Returns TRUE when it said something (and, for the Hallucination
// arm, sets resp.v = ECMD_TIME).
async function its_dead(rx, ry, resp) {
    await loadDeps();
    const CORPSE_OTYP = 265; // mkobj.js OBJECT_DATA — corpse
    const { monster_by_pmidx } = await import('./makemon.js');
    const { can_reach_floor } = await import('./engrave.js');
    /* topmost first == C's nexthere order */
    const objs = _invent.objects_at(rx, ry);
    let corpse = objs.find((o) => o.otyp === CORPSE_OTYP) || null;
    let statue = objs.find((o) => o.otyp === STATUE_OTYP) || null;
    if (!can_reach_floor(true)) { /* levitation or unskilled riding */
        corpse = null;
        /* you can't reach tiny statues */
        while (statue && (monster_by_pmidx(statue.corpsenm)?.msize | 0) === MZ_TINY)
            statue = objs.slice(objs.indexOf(statue) + 1).find((o) => o.otyp === STATUE_OTYP) || null;
    }
    /* when both corpse and statue are present, pick the uppermost one */
    if (corpse && statue) {
        if (objs.indexOf(statue) < objs.indexOf(corpse)) corpse = null;
        else statue = null;
    }
    const more_corpses = !!corpse
        && objs.slice(objs.indexOf(corpse) + 1).some((o) => o.otyp === CORPSE_OTYP);
    if (!corpse && !statue) return false;

    const Blind = Blind_vision();
    const healer = role_is(3 /* PM_HEALER */);
    if (ap_Hallucination()) {
        let buf;
        if (!corpse) {
            buf = "You're both stoned";
        } else if ((corpse.quan || 1) === 1 && !more_corpses) {
            let gndr = 2; /* neuter: "it" */
            const mtmp = (await import('./mkobj.js')).get_mtraits(corpse, false);
            const ptr = monster_by_pmidx(corpse.corpsenm);
            if (mtmp) {
                /* C ref: apply.c its_dead(): mtmp->data = &mons[mtmp->mnum];
                   gndr = pronoun_gender(mtmp, PRONOUN_NO_IT) */
                mtmp.data = monster_by_pmidx(mtmp.mnum ?? corpse.corpsenm);
                const { pronoun_gender } = await import('./mondata.js');
                gndr = pronoun_gender(mtmp, 1 /* PRONOUN_NO_IT */);
            } else {
                const m2 = mflags2_of(ptr);
                if (m2 & 0x20000 /* M2_FEMALE */) gndr = 1;
                else if (m2 & 0x10000 /* M2_MALE */) gndr = 0;
            }
            buf = `${['He', 'She', 'It'][gndr]}'s dead`;
        } else {
            buf = "They're dead";
        }
        await _display.You_hear(`a voice say, "${buf}, Jim."`);
        resp.v = ECMD_TIME;
        return true;
    }
    if (corpse) {
        const here = (game.u?.ux === rx && game.u?.uy === ry);
        let one = ((corpse.quan || 1) === 1) && !more_corpses, reviver = false;
        if (Blind) _display.map_object(corpse, true);
        if (healer) {
            const { obj_has_timer } = await import('./timeout.js');
            const { REVIVE_MON } = await import('./const.js');
            let c = corpse;
            do {
                if (obj_has_timer(c, REVIVE_MON)) reviver = true;
                else c = objs.slice(objs.indexOf(c) + 1).find((o) => o.otyp === CORPSE_OTYP) || null;
            } while (c && !reviver);
        }
        await _display.pline(
            `You determine that ${one ? (here ? 'this' : 'that')
                                     : (here ? 'these' : 'those')}`
            + ` unfortunate being${one ? '' : 's'} ${one ? 'is' : 'are'}${reviver ? ' mostly' : ''} dead.`);
        return true;
    }
    // statue
    const mptr = monster_by_pmidx(statue.corpsenm);
    const { humanoid } = await import('./monflags_data.js');
    let what;
    if (Blind) {
        what = `${(game.u?.ux === rx && game.u?.uy === ry) ? 'This' : 'That'} ${
            humanoid(mptr) ? 'person' : 'creature'}`;
    } else {
        const { obj_pmname } = await import('./do_name.js');
        const { type_is_pname } = await import('./objnam.js');
        what = obj_pmname(statue);
        if (!type_is_pname(mptr)) what = ap_The(what);
    }
    let how = 'fine';
    if (healer) {
        const { t_at } = await import('./trap.js');
        const ttmp = t_at(rx, ry);
        if (ttmp && ttmp.ttyp === STATUE_TRAP) how = 'extraordinary';
        else if (statue.cobj && (statue.cobj.length ?? 0) > 0) how = 'remarkable';
    }
    await _display.pline(`${what} is in ${how} health for a statue.`);
    return true;
}


// C ref: mon.c seemimic(mtmp) — a discovered mimic drops its object/furniture
// appearance and is redrawn as its true form.
async function seemimic(mtmp) {
    const { seemimicLocal } = await import('./uhitm.js');
    seemimicLocal(mtmp);
}

// C ref: apply.c use_stethoscope() M_AP_OBJECT/M_AP_FURNITURE branch — the
// "<what>" the disguised monster was pretending to be.  For an object appearance
// it is simple_typename(mappearance) (objnam.c: the bare type name with any
// trailing description stripped); for furniture it is the cmap explanation.
async function stethoscope_appearance(mtmp) {
    const { M_AP_TYPE, M_AP_FURNITURE, M_AP_MONSTER } = await import('./const.js');
    const t = M_AP_TYPE(mtmp);
    if (t === M_AP_FURNITURE) {
        const { defsyms } = await import('./symbols.js');
        return { what: defsyms[mtmp.mappearance]?.explanation ?? 'thing', plural: false };
    }
    if (t === M_AP_MONSTER) {
        /* ignore Hallucination here */
        const { monster_by_pmidx } = await import('./makemon.js');
        const { mon_pmname } = await import('./do_name.js');
        const pm = monster_by_pmidx(mtmp.mappearance);
        return { what: pm ? mon_pmname({ data: pm, female: !!mtmp.female }) : 'thing',
                 plural: false };
    }
    const otyp = mtmp.mappearance;
    const { init_dummyobj, SLIME_MOLD } = await import('./mkobj.js');
    const { is_boots, is_gloves } = await import('./do_wear.js');
    const odummy = init_dummyobj({}, otyp, 1);
    const mcorpsenm = MCORPSENM(mtmp);
    let what;
    if (otyp === SLIME_MOLD && mcorpsenm != null && mcorpsenm >= 0) {
        const { simpleonames } = await import('./objnam.js');
        odummy.spe = mcorpsenm;
        what = simpleonames(odummy);
    } else {
        what = _invent.simple_typename(otyp);
    }
    return { what,
             plural: is_boots(odummy) || is_gloves(odummy) || otyp === LENSES };
}

// C ref: objclass.h OBJ_DESCR(objects[i]) — the (shuffled) appearance word.
// objnam.js keeps the same accessor but does not export it.
function apply_obj_descr(otyp) {
    const ocl = objects[otyp];
    if (!ocl) return null;
    const idx = ocl.oc_descr_idx != null ? ocl.oc_descr_idx : otyp;
    return DESCR_BY_OTYP[idx] ?? null;
}

// C ref: apply.c doapply() — the #apply ('a') command.  Returns an ECMD_* code.
export async function doapply() {
    await loadDeps();

    // C ref: apply.c:4223 — both guards run BEFORE getobj(), so a refused
    // 'a' consumes no item-letter key.
    if (_invent.nohands_youmonst()) {
        await _display.pline("You aren't able to use or apply tools in your current form.");
        return ECMD_OK;
    }
    if (await _invent.check_capacity()) return ECMD_OK;
    const obj = await _invent.getobj('use or apply', apply_ok);
    if (!obj) return ECMD_CANCEL;

    const ref = { obj };
    const { retouch_object, arti_speak } = await import('./artifact.js');
    if (!(await retouch_object(ref, false)))
        return ECMD_TIME; /* evading your grasp costs a turn */
    if (game.extensions?.listeners.has('object_used')
        && await (await import('./extensions.js')).extensionObjectEvent(ref.obj, 'apply')) return ECMD_TIME;
    let res = await doapply_obj(ref.obj);
    /* This assumes that anything that potentially destroyed obj has kept
     * track of it and cleared oartifact before this point. */
    if (ref.obj.oartifact && !(res & ECMD_CANCEL)
        && ((await arti_speak(ref.obj)) & ECMD_TIME))
        res = ECMD_TIME; /* sets the time bit if the artifact speaks */
    return res;
}

// C ref: apply.c doapply()'s otyp switch for the chosen tool.
async function doapply_obj(obj) {
    if (objects[obj.otyp]?.mod_id && !objects[obj.otyp].mod_box) {
        await _display.pline("Sorry, I don't know how to use that.");
        return ECMD_OK;
    }

    // C ref apply.c:4232-4240 — three class-level dispatches BEFORE the otyp
    // switch.  "You cannot apply that here." is not a NetHack string: printing
    // it put a fabricated topline on screen and, worse, swallowed the
    // confirmation / --More-- keystrokes that C's own handlers consume, so the
    // rest of the session read one keystroke ahead of C.
    if (obj.oclass === WAND_CLASS) return await do_break_wand(obj);
    if (obj.oclass === SPBOOK_CLASS) return await flip_through_book(obj);
    if (obj.oclass === COIN_CLASS) return await flip_coin(obj);

    if (obj.otyp === STETHOSCOPE) {
        return await use_stethoscope(obj);
    }

    // C ref: apply.c:4333-4336 — bells spend a turn even if muffled.
    if (obj.otyp === BELL || obj.otyp === BELL_OF_OPENING) {
        await use_bell({ obj });
        return ECMD_TIME;
    }

    // C ref: apply.c:4349-4351 — applying oil always spends a turn,
    // including attempts blocked by swallowing or being underwater.
    if (obj.otyp === POT_OIL) {
        await light_cocktail({ obj });
        return ECMD_TIME;
    }
    if (obj.otyp === EXPENSIVE_CAMERA) return await use_camera(obj);

    // C ref apply.c:4361 — applying a magic marker writes a scroll/spellbook.
    if (obj.otyp === MAGIC_MARKER) {
        const { dowrite } = await import('./write.js');
        return await dowrite(obj);
    }

    // C ref: apply.c `case TINNING_KIT: use_tinning_kit(obj); break;` — res is
    // never reassigned in this case, so (per doapply()'s `int res = ECMD_TIME`
    // default) applying a tinning kit ALWAYS costs a turn, even when nothing
    // happens (no tins left, no corpse picked). use_tinning_kit() is exported
    // by THIS file (line ~3232, module-local); only the dispatch arm was
    // missing, so applying it fell through to "Sorry, I don't know how to use
    // that." instead of prompting for a corpse to tin.
    if (obj.otyp === TINNING_KIT) {
        await use_tinning_kit(obj);
        return ECMD_TIME;
    }

    // C ref: apply.c `case TIN_OPENER: res = use_tin_opener(obj);` — wields the
    // opener (if not already wielded) then starts opening a carried tin.
    // js/eat.js:3461 exports the full C port (use_tin_opener); only this
    // dispatch arm was missing, so every apply of a tin opener fell through to
    // "Sorry, I don't know how to use that." instead. eat.js returns the real
    // hack.h bit values (ECMD_TIME_=0x01, ECMD_CANCEL_=0x02); this file's own
    // ECMD_TIME/ECMD_CANCEL are renumbered (2/1), so translate rather than
    // pass the code straight through.
    if (obj.otyp === TIN_OPENER) {
        const { use_tin_opener } = await import('./eat.js');
        return await use_tin_opener(obj);
    }

    // C ref apply.c:4258 — applying a cream pie immerses the hero's face in it.
    if (obj.otyp === CREAM_PIE) {
        return await use_cream_pie(obj);
    }

    // C ref apply.c:4285 — a lock pick / skeleton key / credit card picks a
    // lock: pick_lock() prompts for a direction and unlocks an adjacent door /
    // a container underfoot.  Non-zero result (DID/LEARNED_SOMETHING) -> a turn
    // elapsed (ECMD_TIME); PICKLOCK_DID_NOTHING (0) -> no turn (ECMD_OK).
    // C ref apply.c:4277 — a carried sack / oilskin sack / bag of holding opens
    // the "Do what with your bag?" loot menu (use_container(&obj, TRUE, FALSE)).
    // Falling through to the yafm below handed the menu's keystrokes to the
    // command parser instead (seed0012 steps 259-264).
    // C ref apply.c:4271-4278 `case LARGE_BOX: case CHEST: case ICE_BOX:
    // case SACK: case BAG_OF_HOLDING: case OILSKIN_SACK: res =
    // use_container(&obj, TRUE, FALSE);` — applying ANY carried container opens
    // the loot menu, boxes included (they are carryable and appliable even
    // though they can only be unlocked on the floor).
    if (obj.otyp === SACK_OTYP || obj.otyp === OILSKIN_SACK_OTYP
        || obj.otyp === BAG_OF_HOLDING_OTYP
        || obj.otyp === LARGE_BOX_OTYP || obj.otyp === CHEST_OTYP
        || obj.otyp === ICE_BOX_OTYP || objects[obj.otyp]?.mod_box) {
        // C ref: pickup.c use_container() head — a held container that is
        // locked never reaches the "Do what with" menu, and a trapped one
        // springs its trap instead.  (js/extcmd-handlers.js owns the menu
        // half of use_container(); this preamble is the part a carried BOX
        // needs, since bags are never locked or trapped.)
        // C ref: pickup.c:2988 `if (!u_handsy()) return ECMD_OK;` precedes all of it.
        if (!(await (await import('./pickup.js')).u_handsy())) return ECMD_OK;
        if (!obj.lknown) {
            obj.lknown = 1;
            _invent.update_inventory();
        }
        if (obj.olocked) {
            await _display.pline(`${_invent.Tobjnam(obj, 'are')} locked.`);
            await _display.pline('You must put it down to unlock.');
            return ECMD_OK;
        }
        if (obj.otrapped) {
            await _display.pline(`You open ${ap_the(_invent.xname(obj))}...`);
            const { chest_trap } = await import('./trap.js');
            await chest_trap(obj, HAND, false);
            // C: even if the trap fails, this turn is used up.
            if ((game.multi ?? 0) >= 0) {
                const { nomul } = await import('./hack.js');
                nomul(-1);
                game.multi_reason = 'opening a container';
                game.nomovemsg = '';
            }
            return ECMD_TIME;
        }
        const { use_container_held } = await import('./extcmd-handlers.js');
        return await use_container_held(obj) ? ECMD_TIME : ECMD_OK;
    }

    // C ref apply.c:4279 `case BAG_OF_TRICKS: (void) bagotricks(obj, FALSE,
    // (int *) 0); break;` — res stays ECMD_TIME (the default), so applying it
    // always costs the turn, empty or not.
    if (obj.otyp === BAG_OF_TRICKS_OTYP) {
        const { bagotricks } = await import('./makemon.js');
        await bagotricks(obj, false, null);
        return ECMD_TIME;
    }

    if (obj.otyp === LOCK_PICK || obj.otyp === SKELETON_KEY || obj.otyp === CREDIT_CARD) {
        const r = await _cmd.pick_lock(obj);
        return r ? ECMD_TIME : ECMD_OK;
    }

    // C ref: apply.c:4340 — the ten musical instruments dispatch to
    // do_play_instrument() (music.c, now ported in full).
    if (INSTRUMENT_OTYPS.has(obj.otyp)) {
        const { do_play_instrument } = await import('./music.js');
        return await do_play_instrument(obj);
    }

    // C ref: apply.c:4396 `case FLINT: case LUCKSTONE: case LOADSTONE:
    // case TOUCHSTONE: res = use_stone(obj);` — rub something on a graystone.
    if (is_graystone_otyp(obj.otyp)) return await use_stone(obj);

    // C ref: apply.c:4265 `case BULLWHIP: res = use_whip(obj); break;` — the
    // whip is a WEAPON_CLASS item apply_ok() SUGGESTs, so it is offered at the
    // "use or apply" prompt for every hero who carries one (an Archeologist
    // starts wielding theirs in slot a).  use_whip() lives in dothrow.js, which
    // reached it only from dofire()'s empty-quiver arm; without this branch the
    // apply path fell through to "Sorry, I don't know how to use that." and
    // swallowed the direction key that follows.
    if (obj.otyp === BULLWHIP_OTYP) {
        // C ref: apply.c use_whip(): an unwielded whip is wielded first, then
        // `cmdq_add_ec(CQ_CANNED, doapply); cmdq_add_key(CQ_CANNED,
        // obj->invlet); return ECMD_TIME;` so the wield's turn elapses (monsters
        // move) before the queued doapply asks for a direction.
        if (obj !== game.uwep) {
            if (await _invent.wield_tool(obj, 'lash')) return await reapply_after_wield(obj);
            return ECMD_OK;
        }
        const DT = await import('./dothrow.js');
        return await DT.use_whip(obj, () => _cmd.getdir());
    }

    // C ref apply.c:4337 `case CANDELABRUM_OF_INVOCATION: use_candelabrum(obj);
    // break;` — res is never reassigned, so applying it always costs a turn.
    // use_candelabrum() is exported by this file (line ~2935); only the
    // dispatch arm was missing, so it fell through to "Sorry, I don't know
    // how to use that." instead.
    if (obj.otyp === CANDELABRUM_OF_INVOCATION) {
        await use_candelabrum(obj);
        return ECMD_TIME;
    }

    // C ref apply.c:4340-4342 `case WAX_CANDLE: case TALLOW_CANDLE:
    // use_candle(&obj); break;` — likewise always costs a turn.  use_candle()
    // (line ~2996) takes C's `struct obj **` as a one-field box so it can null
    // out / replace the caller's obj after splitobj(); only the dispatch arm
    // was missing.
    if (obj.otyp === WAX_CANDLE || obj.otyp === TALLOW_CANDLE) {
        await use_candle({ obj });
        return ECMD_TIME;
    }

    // C ref apply.c:4344-4347 `case OIL_LAMP: case MAGIC_LAMP:
    // case BRASS_LANTERN: use_lamp(obj); break;` — always costs a turn.
    // use_lamp() (line ~3115) is a faithful port; only the dispatch arm was
    // missing, so lighting/extinguishing any lamp or lantern fell through to
    // "Sorry, I don't know how to use that." instead.
    if (obj.otyp === OIL_LAMP || obj.otyp === MAGIC_LAMP || obj.otyp === BRASS_LANTERN) {
        await use_lamp(obj);
        return ECMD_TIME;
    }

    // C ref: apply.c:4303-4308 — either whistle costs a turn.
    if (obj.otyp === TIN_WHISTLE) {
        await use_whistle(obj);
        return ECMD_TIME;
    }
    if (obj.otyp === MAGIC_WHISTLE) {
        await use_magic_whistle(obj);
        return ECMD_TIME;
    }

    // C ref apply.c:4400 default: — a polearm strikes at a distance, a
    // pick/axe digs.  Both are SUGGESTed by apply_ok(), so both are ordinary
    // picks at the "use or apply" prompt (a Knight's lance is invlet 'b', an
    // Archeologist's/dwarf's pick-axe is a starting item).
    if (_invent.is_pole(obj)) return await use_pole(obj, false);
    // C ref: apply.c:4292/4413 default: -> dig.c use_pick_axe(obj).
    if (_invent.is_pick(obj) || _invent.is_axe(obj)) {
        const { use_pick_axe, USE_PICK_AXE_REWIELDED, USE_PICK_AXE_DIG }
            = await import('./dig.js');
        const r = await use_pick_axe(obj);
        if (r === USE_PICK_AXE_REWIELDED) return await reapply_after_wield(obj);
        if (r === USE_PICK_AXE_DIG) return ECMD_TIME;
        return r === 1 ? ECMD_CANCEL : ECMD_OK;
    }

    // C ref apply.c:4244 — case BLINDFOLD/LENSES: toggle via the shared
    // Blindf_on/Blindf_off wear helpers; cursed() refuses removal.  res stays
    // ECMD_TIME in every arm (including "already wearing").
    if (obj.otyp === BLINDFOLD_OTYP || obj.otyp === LENSES) {
        if (obj === game.ublindf) {
            if (!(await _invent.curse_blocks_removal(obj)))
                await _invent.Blindf_off(obj);
        } else if (!game.ublindf) {
            await _invent.Blindf_on(obj);
        } else {
            const ub = game.ublindf;
            await _display.pline(`You are already ${
                ub.otyp === TOWEL ? 'covered by a towel'
                : ub.otyp === BLINDFOLD_OTYP ? 'wearing a blindfold'
                : 'wearing lenses'}.`);
        }
        return ECMD_TIME;
    }
    // C ref apply.c: case TOWEL: res = use_towel(obj);
    if (obj.otyp === TOWEL) return await use_towel(obj);

    // C ref apply.c:4358 `case CRYSTAL_BALL: use_crystal_ball(&obj); break;` —
    // res is never reassigned, so applying a crystal ball always costs a turn.
    if (obj.otyp === CRYSTAL_BALL) {
        const { use_crystal_ball } = await import('./detect.js');
        await use_crystal_ball({ obj });
        return ECMD_TIME;
    }

    // C ref: apply.c:4263-4300 — the remaining otyp arms.  Each use_*() below
    // is ported in this file (or steed.js / mkobj.js) and returns this file's
    // ECMD numbering except where noted.
    if (obj.otyp === MIRROR) return await use_mirror(obj);
    if (obj.otyp === LEASH) return await use_leash(obj);
    if (obj.otyp === SADDLE_OTYP) {
        const { use_saddle } = await import('./steed.js');
        // steed.js returns the hack.h bits (ECMD_TIME 0x01, ECMD_CANCEL 0x02)
        return await use_saddle(obj);
    }
    if (obj.otyp === CAN_OF_GREASE) return await use_grease(obj);
    if (obj.otyp === GRAPPLING_HOOK) return await use_grapple(obj);
    if (obj.otyp === FIGURINE) return await use_figurine({ obj });
    if (obj.otyp === LUMP_OF_ROYAL_JELLY_OTYP) return await use_royal_jelly({ obj });
    if (obj.otyp === UNICORN_HORN) {
        await use_unicorn_horn({ obj });
        return ECMD_TIME;
    }
    if (obj.otyp === HORN_OF_PLENTY_OTYP) { /* not a musical instrument */
        const { hornoplenty } = await import('./mkobj.js');
        await hornoplenty(obj, false, null);
        return ECMD_TIME;
    }
    if (obj.otyp === LAND_MINE || obj.otyp === BEARTRAP_OTYP) {
        await use_trap(obj);
        return ECMD_TIME;
    }
    if (obj.otyp === EUCALYPTUS_LEAF) {
        /* MRKR: Every Australian knows that a gum leaf makes an excellent
         * whistle, especially if your pet is a tame kangaroo named Skippy. */
        if (obj.blessed) {
            await use_magic_whistle(obj);
            /* sometimes the blessing will be worn off */
            if (!rn2(49)) {
                if (!_vision.Blind()) {
                    const { hcolor } = await import('./do_name.js');
                    await _display.pline(`${_invent.Yobjnam2(obj, 'glow')} ${hcolor('brown')}.`);
                    const { set_bknown } = await import('./mkobj.js');
                    set_bknown(obj, 1);
                }
                const { unbless } = await import('./mkobj.js');
                unbless(obj);
            }
        } else {
            await use_whistle(obj);
        }
        return ECMD_TIME;
    }
    if (obj.otyp === BANANA && ap_Hallucination()) {
        await _display.pline('It rings! ... But no-one answers.');
        return ECMD_TIME;
    }
    // Any other tool isn't exercised; mirror C's "I don't know how to use that"
    // (C returns ECMD_FAIL here, which like ECMD_OK costs no turn).
    await _display.pline("Sorry, I don't know how to use that.");
    return ECMD_FAIL;
}

// C ref: apply.c flip_through_book(obj) — applying a spellbook.  Always costs
// the turn.  makeknown(SPE_BLANK_PAPER) on the blank arm is a real discovery
// (it changes later inventory/discoveries text), not just a message.
async function flip_through_book(obj) {
    await loadDeps();
    if (game.u?.uinwater) {
        await _display.pline("You don't want to get the pages even more soggy, do you?");
        return ECMD_OK;
    }
    const hallu = !!game.u?.uhallu;
    const blind = Blind_vision();
    // C ref: objnam.c thesimpleoname(obj) — "the " + minimal_xname(): the
    // user-supplied name and a novel's title are suppressed, and an unknown
    // book stays "the spellbook".
    const { thesimpleoname } = await import('./objnam.js');
    await _display.pline(
        `You flip through the pages of ${thesimpleoname(obj)}.`);
    if (obj.otyp === SPE_BOOK_OF_THE_DEAD) {
        if (!Deaf()) {
            await _display.You_hear(`the pages make an unpleasant ${
                hallu ? 'chuckling' : 'rustling'} sound.`);
        } else if (!blind) {
            const { hcolor } = await import('./do_name.js');
            await _display.You_see(`the pages glow faintly ${hcolor('red')}.`);
        } else {
            await _display.You_feel('the pages tremble.');
        }
    } else if (blind) {
        await _display.pline(`The pages feel ${
            hallu ? 'freshly picked' : 'rough and dry'}.`);
    } else if (obj.otyp === SPE_BLANK_PAPER) {
        await _display.pline(`This spellbook ${
            hallu ? "doesn't have much of a plot"
                  : 'has nothing written in it'}.`);
        _invent.makeknown(obj.otyp);
    } else if (hallu) {
        await _display.pline('You enjoy the animated initials.');
    } else if (obj.otyp === SPE_NOVEL) {
        await _display.pline('This looks like it might be interesting to read.');
    } else {
        // C ref: apply.c:4510 fadeness[] indexed by min(spestudied,
        // MAX_SPELL_STUDY); MAX_SPELL_STUDY is 3 (spell.h).
        const fadeness = ['fresh', 'slightly faded', 'very faded',
                          'extremely faded', 'barely visible'];
        const findx = Math.min(obj.spestudied || 0, 3);
        await _display.pline(`The${objects[obj.otyp]?.oc_magic ? ' magical' : ''
            } ink in this spellbook is ${fadeness[findx]}.`);
    }
    return ECMD_TIME;
}

// C ref: apply.c flip_coin(obj) — the coin-flipping easter egg.  Draws
// rn2(ACURR(A_DEX)) when Dex is below 10, then rn2(2) for heads/tails (or
// rn2(100) while hallucinating).  Always ECMD_TIME.
async function flip_coin(obj) {
    await loadDeps();
    const { acurr_eff } = await import('./attrib.js');
    const A_DEX = 3; // attrib.h — [Str,Int,Wis,Dex,Con,Cha]
    const dex = acurr_eff(A_DEX);
    await _display.pline(`You flip ${an(_invent.cxname_singular(obj))}.`);
    let lose_coin = false;
    if (game.u?.uinwater) {
        await _display.pline('It tumbles away.');
        lose_coin = true;
    } else if (ap_Glib() || ap_Fumbling() || (dex < 10 && !rn2(dex))) {
        /* fingers_or_gloves(FALSE): never the gloves, whatever is worn */
        await _display.pline(`It slips between your ${
            makeplural(_invent.body_part(3 /* FINGER */))}.`);
        lose_coin = true;
    }
    if (lose_coin) {
        let otmp = obj;
        if ((otmp.quan || 1) > 1) otmp = _invent.splitobj(otmp, 1);
        await _invent.dropx(otmp);
        return ECMD_TIME;
    }
    if (ap_Hallucination()) {
        await _display.pline(rn2(100) ? 'Wow, a double header!'
                             : 'The coin miraculously lands on its edge!');
    } else {
        await _display.pline(`It comes up ${rn2(2) ? 'heads' : 'tails'}.`);
    }
    return ECMD_TIME;
}

// apply.c do_break_wand() otyp constants (onames.h, matching mkobj.js's table).
const WAN_LIGHT_OTYP = 410, WAN_SECRET_DOOR_DETECTION_OTYP = 411,
      WAN_ENLIGHTENMENT_OTYP = 412, WAN_CREATE_MONSTER_OTYP = 413,
      WAN_WISHING_OTYP = 414, WAN_STASIS_OTYP = 415, WAN_NOTHING_OTYP = 416,
      WAN_STRIKING_OTYP = 417, WAN_UNDEAD_TURNING_OTYP = 421,
      WAN_POLYMORPH_OTYP = 422, WAN_CANCELLATION_OTYP = 423,
      WAN_TELEPORTATION_OTYP = 424, WAN_OPENING_OTYP = 425,
      WAN_LOCKING_OTYP = 426, WAN_PROBING_OTYP = 427, WAN_DIGGING_OTYP = 428,
      WAN_MAGIC_MISSILE_OTYP = 429, WAN_FIRE_OTYP = 430, WAN_COLD_OTYP = 431,
      WAN_DEATH_OTYP = 433, WAN_LIGHTNING_OTYP = 434;

// C ref: apply.c do_break_wand(obj) — applying a wand breaks it.  C blocks on
// "Are you really sure you want to break <wand>?" and consumes that keystroke;
// answering 'n' is fully faithful (ECMD_OK, no RNG).  Answering 'y' prints the
// break line, then dispatches a per-otyp effect: the two explosion helpers
// (broken_wand_explode/discard_broken_wand below) and the zap primitives they
// share with weffects() (zappable/zapsetup/zapwrapup/bhitm/bhitpile/
// zapyourself, all in js/zap.js) were already ported for that other caller —
// this switch is the missing wiring, not new game logic.
async function do_break_wand(obj) {
    await loadDeps();
    const A = await ap_load();
    const { acurr_eff } = await import('./attrib.js');
    const A_STR = 0; // attrib.h — [Str,Int,Wis,Dex,Con,Cha]
    // C: objdescr_is(obj, "balsa") || objdescr_is(obj, "glass") — compares the
    // SHUFFLED appearance, so it must go through oc_descr_idx.
    const descr = apply_obj_descr(obj.otyp) || '';
    const is_fragile = /balsa|glass/.test(descr);
    // C ref: apply.c do_break_wand() -- the nohands/freehand guards precede the
    // strength test and the confirmation prompt.
    if (_invent.nohands_youmonst()) {
        await _display.pline(`You can't break ${_invent.yname(obj)} without hands!`);
        return ECMD_OK;
    } else if (!freehand()) {
        await _display.pline(`Your ${makeplural(_invent.body_part(HAND))} are occupied!`);
        return ECMD_OK;
    }
    if (acurr_eff(A_STR) < (is_fragile ? 5 : 10)) {
        await _display.pline(`You don't have the strength to break ${
            _invent.yname(obj)}!`);
        return ECMD_OK;
    }
    const { safe_qbuf } = await import('./pickup.js');
    const { paranoid_ynq } = await import('./eat.js');
    const ans = await paranoid_ynq(
        ((game.flags?.paranoia_bits | 0) & PARANOID_BREAKWAND) !== 0,
        safe_qbuf('Are you really sure you want to break ', '?', obj,
                  _invent.yname, _invent.ysimple_name, 'the wand'),
        false);
    if (ans !== 'y') return ECMD_OK;
    await _display.pline(
        `Raising ${_invent.yname(obj)} high above your ${_invent.body_part(HEAD)},`
                         + ` you ${is_fragile ? 'snap' : 'break'} it in two!`);

    // C ref: apply.c do_break_wand() — `if (obj->unpaid) { check_unpaid(obj);
    // costly_alteration(obj, COST_DSTROY); }`, done before freeinv() so the wand
    // leaves the bill.
    if (obj.unpaid) {
        const shkm = await import('./shk.js');
        await shkm.check_unpaid(obj);
        await shkm.costly_alteration(obj, 11 /* COST_DSTROY */);
    }
    const u = game.u;
    game.current_wand = obj;
    A.invent.freeinv(obj);
    // C: setnotworn(obj) -- the wand may be the wielded weapon (uwep), the
    // alternate weapon or the quiver; freeinv() leaves those slots set.
    A.invent.setnotworn(obj);

    if (!(await A.zap.zappable(obj))) {
        await _display.pline('But nothing else happens...');
        await discard_broken_wand();
        return ECMD_TIME;
    }
    // Put back the charge zappable() just consumed, then apply do_break_wand's
    // own "a used-up wand breaks harder" bump.
    obj.spe = (obj.spe | 0) + 1;
    if (!obj.spe) obj.spe = rnd(3);

    obj.ox = u.ux; obj.oy = u.uy;
    let dmg = obj.spe * 4;
    let affects_objects = false;
    let shop_damage = false;
    let fillmsg = false;

    switch (obj.otyp) {
    case WAN_OPENING_OTYP:
        if (u?.ustuck) {
            await A.zap.release_hold();
            if (obj.dknown) A.invent.makeknown(WAN_OPENING_OTYP);
            await discard_broken_wand();
            return ECMD_TIME;
        }
        /* FALLTHRU */
    case WAN_WISHING_OTYP:
    case WAN_NOTHING_OTYP:
    case WAN_LOCKING_OTYP:
    case WAN_PROBING_OTYP:
    case WAN_ENLIGHTENMENT_OTYP:
    case WAN_SECRET_DOOR_DETECTION_OTYP:
    case WAN_STASIS_OTYP:
        await _display.pline('But nothing else happens...');
        await discard_broken_wand();
        return ECMD_TIME;

    case WAN_DEATH_OTYP:
    case WAN_LIGHTNING_OTYP:
        await broken_wand_explode(obj, dmg * 4, EXPL_MAGICAL);
        return ECMD_TIME;
    case WAN_FIRE_OTYP:
        await broken_wand_explode(obj, dmg * 2, EXPL_FIERY);
        return ECMD_TIME;
    case WAN_COLD_OTYP:
        await broken_wand_explode(obj, dmg * 2, EXPL_FROSTY);
        return ECMD_TIME;
    case WAN_MAGIC_MISSILE_OTYP:
        await broken_wand_explode(obj, dmg, EXPL_MAGICAL);
        return ECMD_TIME;

    case WAN_STRIKING_OTYP:
        // Soundeffect(se_wall_of_force, 65) is a no-op build without
        // SYSTEM_SOUNDS (sndprocs.h) — nothing to port.
        await _display.pline('A wall of force smashes down around you!');
        dmg = d(1 + obj.spe, 6); /* normally 2d12 */
        /* FALLTHRU */
    case WAN_CANCELLATION_OTYP:
    case WAN_POLYMORPH_OTYP:
    case WAN_TELEPORTATION_OTYP:
    case WAN_UNDEAD_TURNING_OTYP:
        affects_objects = true;
        break;
    default:
        break;
    }

    // Magical explosion and its visual effect occur before the per-otyp
    // effects below (C's comment, verbatim).
    await A.explodemod.explode(obj.ox, obj.oy, -(obj.otyp), rnd(dmg),
                               WAND_CLASS, EXPL_MAGICAL);
    A.zap.zapsetup(); /* prepare for potential feedback from polymorph */

    // This makes it hit the hero last, so the hero sees the action first.
    for (let i = 0; i <= N_DIRS; i++) {
        const x = obj.ox + xdir[i], y = obj.oy + ydir[i];
        game.bhitpos = { x, y }; /* C: gb.bhitpos.x = x; gb.bhitpos.y = y (before isok) */
        if (!ap_isok(x, y)) continue;

        if (obj.otyp === WAN_DIGGING_OTYP) {
            const { dig_check, fillholetyp, digactualhole, liquid_flow, BY_OBJECT, watch_dig }
                = await import('./dig.js');
            const dcres = dig_check(BY_OBJECT, x, y);
            if (dcres < DIGCHECK_FAILED || dcres === DIGCHECK_FAIL_BOULDER) {
                const loc = game.level?.at(x, y);
                const typ0 = loc?.typ ?? 0;
                if (IS_WALL(typ0) || IS_DOOR(typ0)) {
                    /* normally pits/holes don't anger guards, but a dug
                       wall/door does */
                    await watch_dig(null, x, y, true);
                    if (A.shkroom.in_rooms(x, y, SHOPBASE_A)?.length)
                        shop_damage = true;
                }
                if (typ0 === ICE) {
                    const { spot_stop_timers } = await import('./timeout.js');
                    await spot_stop_timers(x, y, MELT_ICE_AWAY);
                }
                const typ = fillholetyp(x, y, false);
                if (typ !== ROOM) {
                    if (loc) { loc.typ = typ; clear_flags(loc); }
                    await liquid_flow(x, y, typ, A.trap.t_at(x, y),
                        fillmsg ? null : 'Some holes are quickly filled with %s!');
                    fillmsg = true;
                } else {
                    const canDigDown = A.trap.Can_dig_down(u?.uz);
                    const ttyp = (rn2(obj.spe) < 3 || (!canDigDown && !loc?.candig))
                        ? PIT : HOLE;
                    await digactualhole(x, y, BY_OBJECT, ttyp);
                }
            }
            await A.trap.fill_pit(x, y);
            await maybe_dunk_boulders(x, y);
            A.vision.recalc_block_point(x, y);
            continue;
        } else if (obj.otyp === WAN_CREATE_MONSTER_OTYP) {
            /* u.ux,u.uy creates it near the hero — x,y might create it in rock */
            await A.makemon.makemon_announced(null, u.ux, u.uy, NO_MM_FLAGS);
            continue;
        } else if (x !== u.ux || y !== u.uy) {
            const mon = A.display.m_at(x, y);
            if (mon) await A.zap.bhitm(mon, obj);
            if (affects_objects && A.invent.objects_at(x, y).length) {
                await A.zap.bhitpile(obj, x, y);
                if (game.botl) await _display.bot(); /* potion effects */
            }
        } else {
            if (affects_objects && A.invent.objects_at(x, y).length) {
                await A.zap.bhitpile(obj, x, y);
                if (game.botl) await _display.bot(); /* potion effects */
            }
            const damage = await A.zap.zapyourself(obj, false);
            if (damage) {
                const him = game.flags?.female ? 'her' : 'him';
                await A.zap.losehp(A.zap.Maybe_Half_Phys(damage),
                    `killed ${him}self by breaking a wand`, NO_KILLER_PREFIX);
            }
            if (game.botl) await _display.bot(); /* blindness */
        }
    }

    await A.zap.zapwrapup(); /* potentially give post zap/break feedback */

    /* Note: if player fell thru, this call is a no-op.
       Damage is handled in digactualhole in that case */
    if (shop_damage) {
        const { pay_for_damage } = await import('./shk.js');
        await pay_for_damage('dig into', false);
    }

    if (obj.otyp === WAN_LIGHT_OTYP) {
        const { litroom } = await import('./read.js');
        await litroom(true, obj); /* only needs to be done once */
    }

    await discard_broken_wand();
    return ECMD_TIME;
}

// C ref: apply.c:3567 use_cream_pie(obj) — the hero immerses their face in a
// (wished/applied) cream pie.  "You immerse your face in the cream pie."; then,
// because a cream pie can_blnd(), blindinc = rnd(25) and the hero is blinded:
// "You can't see through all the sticky goop on your face." (the !wasblind ->
// Blind branch).  The pie is used up; returns ECMD_OK (no game turn).
async function use_cream_pie(obj) {
    await loadDeps();
    const { update_topl } = await import('./display.js');
    const { Blind } = await import('./vision.js');
    const u = game.u;
    const wasblind = Blind(); // Blind before
    // C ref: apply.c use_cream_pie() — a stack is split first (splitobj()'s
    // nextoid() draws rnd(2)) and only ONE pie is smeared and used up.
    let several = false;
    if ((obj.quan || 1) > 1) {
        several = true;
        obj = _invent.splitobj(obj, 1);
    }
    if (ap_Hallucination()) {
        await update_topl('You give yourself a facial.');
    } else {
        const { xname, the } = await import('./objnam.js');
        const { makeplural } = await import('./plural.js');
        await update_topl(`You immerse your ${_invent.body_part(FACE)} in ${several ? 'one of ' : ''}${
            several ? makeplural(the(xname(obj))) : the(xname(obj))}.`);
    }
    // can_blnd(0, youmonst, AT_WEAP, cream pie): FALSE with no eyes or when
    // Blindfolded (ublindf other than LENSES).
    const { youmonst_data } = await import('./invent.js');
    const { eyecount } = await import('./polyself.js');
    const blindfolded = Blindfolded_hero();
    if (eyecount(youmonst_data()) !== 0 && !blindfolded) {
        const blindinc = rnd(25);
        const wascreamed = (u.ucreamed || 0) > 0;
        u.ucreamed = (u.ucreamed || 0) + blindinc;
        // make_blinded() runs toggle_blindness -> vision_recalc(0) BEFORE the
        // goop pline, so the --More-- screen already has monsters blanked.
        const { make_blinded_hero } = await import('./potion.js');
        await make_blinded_hero((u.blinded || 0) + blindinc, false);
        if (!Blind() || (Blind() && wasblind))
            await update_topl(`There's ${wascreamed ? 'more ' : ''}sticky goop all over your ${_invent.body_part(FACE)}.`);
        else
            await update_topl(`You can't see through all the sticky goop on your ${_invent.body_part(FACE)}.`);
    }
    // C ref: apply.c:3597-3599 setnotworn(obj); costly_alteration(obj, COST_SPLAT)
    // bills an unpaid pie ("You splatter that cream pie, you pay for it!"),
    // then obj_extract_self + delobj.
    await (await import('./shk.js')).costly_alteration(obj, COST_SPLAT);
    consume_applied_pie(obj);
    return ECMD_OK;
}

// Remove the applied cream pie from inventory (C: setnotworn + obj_extract_self
// + delobj).  invent.js's useupall removes the whole (quan-1) stack.
//
// C ref apply.c:3603 use_cream_pie() ends with delobj(obj), and
// invent.c:1446 delobj_core() rolls obj_resists(obj, 0, 0) on the object before
// destroying it.  A cream pie is not an Amulet/invocation tool/Rider corpse, so
// obj_resists falls to its `rn2(100)` branch (zap.c:1469) and returns FALSE.
// That single rn2(100) must be emitted here for RNG parity — without it the
// goblin's following dochug/distfleeck stream is shifted by one call (the
// seed0108 step-56 divergence).  useupall() does not emit it, so do it
// explicitly, in C order (after the inventory removal that obj_extract_self
// performs, immediately before the object is freed).
function consume_applied_pie(obj) {
    try {
        if (_invent && typeof _invent.useupall === 'function') {
            _invent.useupall(obj);
            // delobj() -> obj_resists(obj, 0, 0): plain rn2(100) for a cream pie.
            rn2(100);
        } else { obj.where = OBJ_FREE; rn2(100); }
    } catch (e) { /* ignore */ }
}

// C ref: do.c:2390 dowipe() — the #wipe command.  When creamed, C does NOT wipe
// in the command turn; it calls set_occupation(wipeoff, ...) and returns
// ECMD_TIME.  The wipeoff() occupation then runs on the FOLLOWING turn from the
// move loop (allmain.c moveloop_core(): after the command turn's monster moves).
// This split matters: in the command turn the hero is STILL creamed/blind, so
// monsters move while the hero can't see; only after wipeoff() runs does the
// hero regain sight.  Modelling the wipe inline (regaining sight before the
// command turn's monsters move) desynced the pet's distfleeck/dog_move stream
// for the rest of seed0108 (the step-62 divergence).
//
// When already clean (ucreamed == 0), C prints "Your <body_part(FACE)> is already
// clean." and returns ECMD_TIME with no occupation.
export async function dowipe() {
    await loadDeps();
    const { update_topl } = await import('./display.js');
    const u = game.u;
    if ((u?.ucreamed || 0) > 0) {
        // set_occupation(wipeoff, "wiping off your <face>", 0): the move loop
        // runs wipeoff() next turn.
        game._wipe_occupation = true;
        game.occupation_txt = `wiping off your ${_invent.body_part(FACE)}`;
        return ECMD_TIME;
    }
    await update_topl(`Your ${_invent.body_part(FACE)} is already clean.`);
    return ECMD_TIME;
}

// C ref: do.c:2361 wipeoff() — the #wipe occupation, run each turn from the move
// loop.  Subtracts min(ucreamed,4) and min(BlindedTimeout,4); when Blinded hits
// 0 it prints "You've got the glop off." and make_blinded(0, TRUE) regains sight
// ("You can see again.").  Returns 1 while still busy (clearing more than one
// tick's worth), 0 when finished.  The seed0108 hero is creamed by rnd(25)=3, so
// a single tick fully clears it (returns 0).
export async function wipeoff() {
    await loadDeps();
    const { update_topl, status_hold } = await import('./display.js');
    // C ref: do.c:2371, reducing HBlinded does not publish a new status line.
    status_hold('blind', Blind_vision());
    const u = game.u;
    const udelta = Math.min(u?.ucreamed || 0, 4);
    const ldelta = Math.min(u?.blinded || 0, 4);
    if (u) {
        u.ucreamed = (u.ucreamed || 0) - udelta;
        u.blinded = (u.blinded || 0) - ldelta;
    }
    if ((u?.blinded || 0) <= 0) {
        if (u) { u.blinded = 0; u.ucreamed = 0; }
        await update_topl(`You've got the glop off.`);
        const { gulp_blnd_check } = await import('./mhitu.js');
        if (!await gulp_blnd_check()) {
            u.blinded = 1;
            const { make_blinded_hero } = await import('./potion.js');
            await make_blinded_hero(0, true);
        }
        return 0; // occupation finished
    } else if ((u?.ucreamed || 0) === 0) {
        await update_topl(`Your ${_invent.body_part(FACE)} feels clean now.`);
        return 0;
    }
    return 1; // still busy
}

// C ref: apply.c rub_ok() — getobj() classifier for #rub.  Lamps/lanterns,
// graystones and royal jelly are SUGGESTed; everything else is EXCLUDEd (and,
// because rub_ok(NULL) returns EXCLUDE, there is no "- " hands entry in the
// prompt — matching the recorded "What do you want to rub? [n or ?*]").
const LUMP_OF_ROYAL_JELLY = LUMP_OF_ROYAL_JELLY_OTYP; // mkobj.js index 286
// graystones (mkobj.js indices) — rub_ok SUGGESTs these (not exercised here).
const LUCKSTONE = 470, LOADSTONE = 471, TOUCHSTONE = 472, FLINT = 473;
function is_graystone_otyp(otyp) {
    return otyp === FLINT || otyp === LUCKSTONE || otyp === LOADSTONE
        || otyp === TOUCHSTONE;
}
// C ref: objclass.h enum obj_material_types — the materials use_stone()
// branches on.
const MAT_LIQUID = 1, MAT_WAX = 2, MAT_CLOTH = 6, MAT_LEATHER = 7,
      MAT_WOOD = 8, MAT_SILVER = 14, MAT_GOLD = 15, MAT_GLASS = 19,
      MAT_GEMSTONE = 20, MAT_MINERAL = 21;
// C ref: decl.c c_obj_colors[] indexed by objects[].oc_color (color.h CLR_*).
const C_OBJ_COLORS = [
    'black', 'red', 'green', 'brown', 'blue', 'magenta', 'cyan', 'gray',
    'transparent', 'orange', 'bright green', 'yellow', 'bright blue',
    'bright magenta', 'bright cyan', 'white',
];
const RUBBER_HOSE_OTYP = 78; // mkobj.js OBJECT_DATA — the other is_flimsy item
// C ref: obj.h:418 is_flimsy(otmp) — oc_material <= LEATHER, or a rubber hose.
function is_flimsy_obj(obj) {
    return (objects[obj?.otyp]?.material ?? 99) <= MAT_LEATHER
        || obj?.otyp === RUBBER_HOSE_OTYP;
}
// C ref: hack.h Role_if(pm)/Race_if(pm) — gu.urole.malenum / gu.urace.malenum.
// This port carries the 0-based role/race indices instead of the PM_ numbers.
const ROLE_ARCHEOLOGIST = 0, RACE_GNOME = 3;
function role_is(idx) { return (game.urole?.mnum ?? -1) === idx; }
function race_is(idx) { return (game.urace?.mnum ?? -1) === idx; }
// C ref: apply.c touchstone_ok() — getobj() callback used once the touchstone
// itself is identified: coins and UNidentified gems are the useful targets.
function touchstone_ok(obj) {
    const I = _invent;
    if (!obj) return I.GETOBJ_EXCLUDE;
    if (obj.oclass === COIN_CLASS) return I.GETOBJ_SUGGEST;
    if (obj.oclass === GEM_CLASS
        && !(obj.dknown && objects[obj.otyp]?.oc_name_known))
        return I.GETOBJ_SUGGEST;
    return I.GETOBJ_DOWNPLAY;
}

// C ref: apply.c use_stone(tstone) — rub something on a graystone.  Reached
// from doapply()'s FLINT/LUCKSTONE/LOADSTONE/TOUCHSTONE case and from dorub()'s
// graystone arm.  A touchstone the hero has not identified prompts with
// any_obj_ok ("[*]"); once identified it prompts with touchstone_ok, which
// suggests coins and unidentified gems only.
async function use_stone(tstone) {
    await loadDeps();
    const I = _invent;
    const O = await import('./o_init.js');
    const Z = await import('./zap.js');
    const blind = _vision.Blind();
    const hallu = ap_Hallucination();
    const scritch = '"scritch, scritch"';

    if (!blind) O.observe_object(tstone);
    const known = tstone.otyp === TOUCHSTONE && tstone.dknown
        && !!objects[TOUCHSTONE]?.oc_name_known;
    const stonebuf = `rub on the stone${plur(tstone.quan)}`;
    const obj = await I.getobj(stonebuf, known ? touchstone_ok : I.any_obj_ok,
                               I.GETOBJ_PROMPT);
    if (!obj) return ECMD_CANCEL;

    if (obj === tstone && Number(obj.quan) === 1) {
        await _display.pline(`You can't rub ${ap_the(_invent.xname(obj))} on itself.`);
        return ECMD_OK;
    }

    if (tstone.otyp === TOUCHSTONE && tstone.cursed
        && obj.oclass === GEM_CLASS && !is_graystone_otyp(obj.otyp)
        && !Z.obj_resists(obj, 80, 100)) {
        if (blind) await _display.You_feel('something shatter.');
        else if (hallu) await _display.pline('Oh, wow, look at the pretty shards.');
        else await _display.pline(`A sharp crack shatters ${
            Number(obj.quan) > 1 ? 'one of ' : ''}${ap_the(_invent.xname(obj))}.`);
        I.useup(obj);
        return ECMD_TIME;
    }

    if (blind) { await _display.pline(scritch); return ECMD_TIME; }
    if (hallu) { await _display.pline('Oh wow, man: Fractals!'); return ECMD_TIME; }

    let do_scratch = false, streak_color = null;
    const material = objects[obj.otyp]?.material ?? 0;
    // C ref: apply.c:2745 — a non-gemstone, non-mineral ring is neither gem nor
    // ring for the purposes of the switch below.
    let oclass = obj.oclass;
    if (oclass === RING_CLASS && material !== MAT_GEMSTONE
        && material !== MAT_MINERAL)
        oclass = RANDOM_CLASS;

    if (oclass === GEM_CLASS || oclass === RING_CLASS) {
        // C ref: apply.c:2752 — only the GLASS arm `break`s before the shared
        // streak_color assignment; the tstone-isn't-a-touchstone arm falls into
        // it, so a scratch there ALSO names a colour.
        let glass_break = false;
        if (tstone.otyp !== TOUCHSTONE) {
            do_scratch = true;
        } else if (obj.oclass === GEM_CLASS
                   && (tstone.blessed
                       || (!tstone.cursed && (role_is(ROLE_ARCHEOLOGIST)
                                              || race_is(RACE_GNOME))))) {
            I.makeknown(TOUCHSTONE);
            I.makeknown(obj.otyp);
            await I.prinv(null, obj, 0);
            return ECMD_TIME;
        } else if (material === MAT_GLASS) {
            do_scratch = true;
            glass_break = true;
        }
        if (!glass_break)
            streak_color = C_OBJ_COLORS[objects[obj.otyp]?.oc_color ?? 7];
    } else {
        switch (material) {
        case MAT_CLOTH:
            await _display.pline(`${_invent.Tobjnam(tstone, 'look')} a little more polished now.`);
            return ECMD_TIME;
        case MAT_LIQUID:
            if (!obj.known)
                await _display.pline('You must think this is a wetstone, do you?');
            else
                await _display.pline(`${_invent.Tobjnam(tstone, 'are')} a little wetter now.`);
            return ECMD_TIME;
        case MAT_WAX: streak_color = 'waxy'; break;
        case MAT_WOOD: streak_color = 'wooden'; break;
        case MAT_GOLD: do_scratch = true; streak_color = 'golden'; break;
        case MAT_SILVER: do_scratch = true; streak_color = 'silvery'; break;
        default:
            // C ref: apply.c:2790 — flimsy things streak but never scratch.
            if (is_flimsy_obj(obj))
                streak_color = C_OBJ_COLORS[objects[obj.otyp]?.oc_color ?? 7];
            else
                do_scratch = (tstone.otyp !== TOUCHSTONE);
            break;
        }
    }

    const stones = `stone${plur(tstone.quan)}`;
    if (do_scratch)
        await _display.pline(`You make ${streak_color ? `${streak_color} ` : ''
            }scratch marks on the ${stones}.`);
    else if (streak_color)
        await _display.You_see(`${streak_color} streaks on the ${stones}.`);
    else
        await _display.pline(scritch);
    return ECMD_TIME;
}

function rub_ok(obj) {
    const I = _invent;
    const EXCLUDE = I ? I.GETOBJ_EXCLUDE : -3;
    const SUGGEST = I ? I.GETOBJ_SUGGEST : 2;
    if (!obj) return EXCLUDE;
    if (obj.otyp === OIL_LAMP || obj.otyp === MAGIC_LAMP
        || obj.otyp === BRASS_LANTERN || is_graystone_otyp(obj.otyp)
        || obj.otyp === LUMP_OF_ROYAL_JELLY)
        return SUGGEST;
    return EXCLUDE;
}

// C ref: apply.c dorub() — the #rub command.  Returns an ECMD_* code.
export async function dorub() {
    await loadDeps();
    // C ref: apply.c:1789 — a handless polymorph form can't rub anything; this
    // runs BEFORE getobj(), so the refusal consumes no item-letter key.
    if (_invent.nohands_youmonst()) {
        await _display.pline("You aren't able to rub anything without hands.");
        return ECMD_OK;
    }
    const obj = await _invent.getobj('rub', rub_ok, _invent.GETOBJ_NOFLAGS);
    if (!obj) return ECMD_CANCEL;

    if (obj.oclass === GEM_CLASS || obj.oclass === FOOD_CLASS) {
        // C ref: apply.c dorub() — graystone -> use_stone, royal jelly ->
        // use_royal_jelly; any other gem/food: "Sorry, I don't know how to
        // use that." (no turn).
        if (is_graystone_otyp(obj.otyp)) return await use_stone(obj);
        if (obj.otyp === LUMP_OF_ROYAL_JELLY) return await use_royal_jelly({ obj });
        await _display.pline("Sorry, I don't know how to use that.");
        return ECMD_OK;
    }

    if (obj !== game.uwep) {
        if (await _invent.wield_tool(obj, 'rub')) {
            // C ref: apply.c:1807-1810 — spend the wield turn, then run
            // dorub again with the selected lamp before requesting a new key.
            return await reapply_after_wield(obj, dorub);
        }
        return ECMD_OK;
    }

    // obj == uwep: the rub-the-wielded-lamp branch (apply.c:1819-1840).
    if (game.uwep.otyp === MAGIC_LAMP) {
        if ((game.uwep.spe || 0) > 0 && !rn2(3)) {
            const lamp = game.uwep;
            await (await import('./shk.js')).check_unpaid_usage(lamp, true); /* unusual item use */
            /* bones preparation:  perform the lamp transformation before
               releasing the djinni in case the latter turns out to be fatal */
            lamp.otyp = OIL_LAMP;
            lamp.spe = 0; /* for safety */
            lamp.age = rn1(500, 1000);
            if (lamp.lamplit) await begin_burn(lamp, true);
            await (await import('./potion.js')).djinni_from_bottle(lamp);
            _invent.makeknown(MAGIC_LAMP);
            _invent.update_inventory();
        } else if (rn2(2)) {
            await _display.pline(`You ${!_vision.Blind() ? 'see a puff of' : 'smell'} smoke.`);
        } else {
            await _display.pline('Nothing happens.');
        }
    } else if (game.uwep.otyp === BRASS_LANTERN) {
        await _display.pline('Rubbing the electric lamp is not particularly rewarding.');
        await _display.pline('Anyway, nothing exciting happens.');
    } else {
        await _display.pline('Nothing happens.');
    }
    return ECMD_TIME;
}

// C ref: apply.c calc_pole_range() — min is always 4; max grows with the
// wielded pole's weapon skill (4 at Unskilled/Basic, 5 Skilled, 8 Expert).
function calc_pole_range() {
    const min_range = 4;
    let max_range = 4;
    const typ = _enhance.uwep_skill_type();
    const lvl = typ ? _enhance.p_skill_of(typ) : 0;
    if (lvl >= P_EXPERT) max_range = 8;
    else if (lvl === P_SKILLED) max_range = 5;
    return { min_range, max_range };
}

// C ref: display.h glyph_is_poleable(G). Use the displayed or remembered
// glyph, not a real statue or invisible marker hidden underneath another glyph.
function glyph_is_poleable(glyph) {
    return glyph.kind === 'monster' || glyph.kind === 'invisible'
        || (glyph.kind === 'object' && glyph.otyp === STATUE_OTYP);
}

function statue_at(x, y) {
    for (const o of (game.level?.objects || []))
        if (o && o.otyp === STATUE_OTYP && o.ox === x && o.oy === y) return true;
    return false;
}

function distu_sq(x, y) {
    const dx = x - (game.u?.ux ?? 0), dy = y - (game.u?.uy ?? 0);
    return dx * dx + dy * dy;
}

// C ref: apply.c get_valid_polearm_position(x, y).
function valid_polearm_position(x, y, min_range, max_range) {
    if (!isok(x, y)) return false;
    const d = distu_sq(x, y);
    if (d < min_range || d > max_range) return false;
    return _vision.cansee(x, y)
        || (_vision.couldsee(x, y) && glyph_is_poleable(_pager.pg_glyph_at(x, y)));
}

// C ref: apply.c find_poleable_mon(pos) — scan the isqrt(max_range) box for
// EXACTLY ONE poleable square; two or more candidates means "can't guess", so
// the caller's cc stays where it was.  Tame/peaceful monsters are skipped
// unless the hero is impaired.  No RNG.
function find_poleable_mon(pos, min_range, max_range) {
    const u = game.u;
    const impaired = !!(ap_Confusion() || ap_Stunned() || ap_Hallucination());
    const rt = Math.floor(Math.sqrt(max_range));
    const lo_x = Math.max(u.ux - rt, 1), hi_x = Math.min(u.ux + rt, 79);
    const lo_y = Math.max(u.uy - rt, 0), hi_y = Math.min(u.uy + rt, 20);
    let mx = 0, my = 0;
    for (let x = lo_x; x <= hi_x; ++x) {
        for (let y = lo_y; y <= hi_y; ++y) {
            if (!valid_polearm_position(x, y, min_range, max_range)) continue;
            const glyph = _pager.pg_glyph_at(x, y);
            const mtmp = _display.m_at(x, y);
            if (!impaired && glyph.kind === 'monster' && mtmp
                && (mtmp.mtame || (mtmp.mpeaceful && game.flags?.confirm !== false)))
                continue;
            const isStatue = glyph.kind === 'object' && glyph.otyp === STATUE_OTYP;
            if (glyph_is_poleable(glyph) && (!isStatue || impaired)) {
                if (mx) return false; /* more than one candidate location */
                mx = x; my = y;
            }
        }
    }
    if (!mx) return false;
    pos.x = mx; pos.y = my;
    return true;
}

// C ref: dig.c use_pick_axe():1100 and apply.c use_pole():3441 — a weapon-tool
// that had to be wielded first re-queues its own command:
//     cmdq_add_ec(CQ_CANNED, doapply); cmdq_add_key(CQ_CANNED, obj->invlet);
//     return ECMD_TIME;
// rhack() returns, moveloop_core() spends the turn the wield cost, and the next
// rhack() dispatches the queued command without reading a key — so the whole
// thing is ONE input boundary for the player.  invent.js dofire() models the
// same cmdq_add_ec pair this way.
async function reapply_after_wield(obj, command = doapply) {
    const { end_turn_callbacks, moveloop_turn, moveloop_input_redraw } = await import('./allmain.js');
    const extended = !!game.extensions?.modules.length;
    game.context = game.context || {};
    game.context.move = extended ? 1 : 0;
    // C ref: cmd.c rhack(). The wield returned ECMD_TIME from a command
    // other than dokick, so the kicked location resets before monsters move.
    game.kickedloc = { x: 0, y: 0 };
    game._cmdqAbandonRetry = false;
    // C ref: dig.c use_pick_axe() `cmdq_add_ec(CQ_CANNED, doapply);
    // cmdq_add_key(CQ_CANNED, obj->invlet)`: both sit in CQ_CANNED while the
    // wield turn runs, so a getlin() reached in that turn drains them.
    const CM = await import('./cmd.js');
    CM.cmdq_add_ec(CQ_CANNED, command);
    _invent.cmdq_add_key(CQ_CANNED, obj.invlet);
    const moves_before = game.moves;
    // The command that wielded the tool spent time. Finish its pass before
    // monsters move, while the retry and its item letter are still queued.
    if (extended) await end_turn_callbacks();
    await moveloop_turn();
    // C ref: allmain.c moveloop_core():473-479 — in the next iteration, AFTER the
    // once-per-input redraw (a hallucinating hero's see_monsters()/see_objects()
    // display-RNG draws), `if (disp.botl || disp.botlx) { bot(); curs_on_u(); }
    // else if (disp.time_botl) { timebot(); curs_on_u(); }`; curs_on_u() is
    // flush_screen(1).  A message printed during the turn already flushed at
    // vpline() time, before the pet or monster finished moving, and the queued
    // command never reaches parse()'s flush_screen(1).  So the map a later
    // --More-- freezes is the one painted here, redrawn cells included.
    const flush_if_status_dirty = async () => {
        if (game.botl || game.botlx
            || (game.flags?.time && !svc_context_run() && game.moves !== moves_before))
            await _display.flush_screen(1);
    };
    if (game._cmdqAbandonRetry) {
        await flush_if_status_dirty();
        if (extended && game.multi < 0) return ECMD_TIME; // next pass is helpless
        return ECMD_OK;
    }
    // C ref: the queued command is the next moveloop_core() iteration, whose
    // once-per-input redraw runs after the monster phase and before rhack().
    // When the queue was abandoned (the hero died/was interrupted during the
    // wield turn) the caller's own iteration head runs that redraw instead;
    // doing it here too would draw the display RNG twice.
    await moveloop_input_redraw();
    await flush_if_status_dirty();
    // C ref: windows.c getlin() reached during the turn (a monster read an
    // unidentified scroll: docall "Call a scroll labeled ...") pops the
    // queued doapply (any non-KEY entry ends its drain) and leaves the invlet
    // KEY behind, which rhack() then runs as a fresh command key ('e' = eat).
    const head = game._cmdq_canned?.[0];
    // Only a dispatched entry starts another command pass. Otherwise the
    // wield's callback already finished the last pass for the outer loop.
    if (extended && head) game._end_turn_cb_ran = false;
    if (!(head && head.typ === CMDQ_EXTCMD && head.ec_entry === CM.ext_func_tab_from_func(command))) {
        const cq = _invent.cmdq_pop(CQ_CANNED);
        if (cq && cq.typ === CMDQ_KEY) {
            await CM.rhack(cq.key);
            // rhack() dispatches ECMD_TIME by setting context.move rather than
            // returning a value.  Propagate that result through this inline
            // wield-turn seam so the following action still gets its turn.
            return game.context?.move ? ECMD_TIME : ECMD_OK;
        }
        _invent.cmdq_clear(CQ_CANNED);
        return ECMD_OK;
    }
    _invent.cmdq_pop(CQ_CANNED); /* rhack() pops the queued command */
    if (game.extensions?.listeners.has('cmd_before')) {
        const answer = await (await import('./extensions.js')).extensionEvent('cmd_before', head.ec_entry.ef_txt);
        if (answer === false) {
            CM.reset_cmd_vars(true);
            // The enclosing rhack must not put the vetoed retry back on CQ_REPEAT.
            game.context._getobj_cancelled = true;
            return ECMD_OK;
        }
        // The function wasn't called, so its invlet remains the next canned key.
        if (answer === 'handled') return ECMD_TIME;
    }
    // C ref: cmd.c:3731-3735 rhack() records the queued command alone on
    // CQ_REPEAT; getobj()'s cmdq fast path pops this invlet without recording
    // it (invent.c:2050), so only its later prompts' keys follow.
    await _invent.record_canned_repeat(command);
    return await command();
}

// C ref: apply.c use_pole(obj, autohit) — reached from dofire() as
// use_pole(uwep, TRUE) when the quiver is empty and a polearm is wielded.
// With autohit set there is NO "Where do you want to hit?" prompt and no
// getpos(): the target is whatever find_poleable_mon() uniquely picks, else
// the last-hit monster, else the hero's own square — which is why an empty
// room answers "Don't know what to hit."  RNG-free unless a hit lands.
export async function use_pole(obj, autohit) {
    await loadDeps();
    const u = game.u;

    /* Are you allowed to use the pole? */
    if (u.uswallow) {
        await _display.pline(not_enough_room);
        return ECMD_OK;
    }
    if (obj !== game.uwep) {
        // C ref: apply.c:3443 — an unwielded polearm is wielded first
        // ("You now wield a lance."), then doapply is re-queued on the canned
        // command stack so the second pass takes the obj == uwep branch.
        // dofire() only ever calls this with uwep, so before doapply()
        // dispatched here this arm was dead code that returned silently.
        if (await _invent.wield_tool(obj, 'swing')) {
            // C: cmdq_add_ec(CQ_CANNED, doapply); cmdq_add_key(CQ_CANNED,
            // obj->invlet); return ECMD_TIME -> moveloop spends the wield turn,
            // then rhack() pops the queue and re-runs doapply with obj == uwep,
            // reaching the "spot to hit" getpos.  No nhgetch separates them.
            return await reapply_after_wield(obj);
        }
        return ECMD_OK;
    }
    const { min_range, max_range } = calc_pole_range();

    if (!autohit) {
        await _display.update_topl('Where do you want to hit?');
        await _display.flush_screen(1);
    }
    const cc = { x: u.ux, y: u.uy };
    const hitm = game.context?.polearm?.hitmon;
    if (!find_poleable_mon(cc, min_range, max_range) && hitm && !hitm.mdead
        && (await import('./mon.js')).sensemon(hitm)
        && distu_sq(hitm.mx, hitm.my) <= max_range
        && distu_sq(hitm.mx, hitm.my) >= min_range) {
        cc.x = hitm.mx; cc.y = hitm.my;
    }
    if (!autohit) {
        // C ref: apply.c:3463 — getpos_sethilite(display_polearm_positions,
        // get_valid_polearm_position) then getpos(&cc, TRUE, "the spot to
        // hit").  Without this the targeting keystrokes fell through to the
        // command parser and ran phantom turns.  getpos_sethilite() forces a
        // redraw of every valid position (display_polearm_positions' box is
        // -3..3), which leaves the FIRST frame's cursor one past the last
        // redrawn cell, exactly as hack.js jump_hilite_first_cursor() models
        // for #jump.
        const { getpos, jump_hilite_first_cursor } = await import('./hack.js');
        const TIP_GETPOS = 1 << 3; /* 1 << const.js TIP_GETPOS */
        if (!game.flags?.tips || ((game.context?.tips || 0) & TIP_GETPOS)) {
            const hc = jump_hilite_first_cursor(
                (x, y) => valid_polearm_position(x, y, min_range, max_range), 3, false);
            if (hc && game.nhDisplay?.setCursor) game.nhDisplay.setCursor(hc[0], hc[1]);
        }
        const picked = await getpos('the spot to hit', cc.x, cc.y,
                                    (x, y) => valid_polearm_position(
                                        x, y, min_range, max_range),
                                    /*force=*/true,
                                    /*verbose=*/game.flags?.verbose !== false,
                                    false, false, display_polearm_positions);
        if (!picked) return ECMD_CANCEL; // ESC
        cc.x = picked.x; cc.y = picked.y;
    }
    const glyph = _pager.pg_glyph_at(cc.x, cc.y); // C ref: apply.c:3471

    // C ref: apply.c use_pole() returns ECMD_FAIL for each of these refusals: no turn, like ECMD_OK, but
    // rhack() runs reset_cmd_vars(TRUE) and clears CQ_REPEAT (a following ^A has nothing to repeat).
    const d = distu_sq(cc.x, cc.y);
    if (d > max_range) {
        await _display.update_topl('Too far!');
        game.context._getobj_cancelled = true;
        return ECMD_OK;
    } else if (d < min_range) {
        if (autohit && cc.x === u.ux && cc.y === u.uy)
            await _display.update_topl("Don't know what to hit.");
        else
            await _display.update_topl('Too close!');
        game.context._getobj_cancelled = true;
        return ECMD_OK;
    } else if (!_vision.cansee(cc.x, cc.y) && !glyph_is_poleable(glyph)) {
        await _display.update_topl("You won't hit anything if you can't see that spot.");
        game.context._getobj_cancelled = true;
        return ECMD_OK;
    } else if (!_vision.couldsee(cc.x, cc.y)) {
        await _display.update_topl("You can't reach that spot from here.");
        game.context._getobj_cancelled = true;
        return ECMD_OK;
    }

    // C ref: apply.c:3489-3562 — attack the monster there (thitmonst with the
    // wielded polearm, HMON_APPLIED), or the statue/boulder/terrain arms.
    if (game.context) (game.context.polearm ||= {}).hitmon = null;
    game.bhitpos = { x: cc.x, y: cc.y };
    const mtmp = _display.m_at(cc.x, cc.y);
    let freehit = false;
    if (mtmp) {
        // rhack() starts every command with svc.context.move = 1; attack_checks
        // clears it only when the hero declines "Really attack?".
        if (game.context) game.context.move = 1;
        if (await _uhitm.attack_checks(mtmp, game.uwep))
            return game.context?.move ? ECMD_TIME : ECMD_OK;
        if (await _uhitm.overexertion())
            return ECMD_TIME; /* burn nutrition; maybe pass out */
        (game.context.polearm ||= {}).hitmon = mtmp;

        if (snickersnee_used_dist_attk(obj)) {
            await _display.pline("The blade doesn't reach there!");
            game.context._getobj_cancelled = true; /* ECMD_FAIL */
            return ECMD_OK;
        }

        await _uhitm.check_caitiff(mtmp);
        game.notonhead = (game.bhitpos.x !== mtmp.mx || game.bhitpos.y !== mtmp.my);

        /* Snickersnee allows one free hit from a distance per turn */
        if (obj === game.uwep && obj.oartifact === ART_SNICKERSNEE_A) {
            freehit = (game.moves !== game.context.snickersnee_turn);
            game.context.snickersnee_turn = game.moves;
            if (freehit && !Deaf())
                await _display.pline('Shkinng!'); /* /sha-kin!/ */
        }

        await _invent.thitmonst(mtmp, game.uwep);
    } else if (glyph.kind === 'object' && glyph.otyp === STATUE_OTYP
               && statue_at(cc.x, cc.y)) {
        const T = await import('./trap.js');
        const t = T.t_at(cc.x, cc.y);
        if (t && t.ttyp === STATUE_TRAP
            && await T.activate_statue_trap(t, t.tx, t.ty, false)) {
            ; /* feedback has been give by animate_statue() */
        } else {
            await _display.pline('Thump!  Your blow bounces harmlessly off the statue.');
            const { wake_nearto } = await import('./mon.js');
            await wake_nearto(cc.x, cc.y, 25);
        }
    } else {
        /* no monster here and no statue seen or remembered here */
        unmap_invisible_at(cc.x, cc.y);
        const loc = game.level?.at(cc.x, cc.y);
        if (glyph.kind === 'object' && glyph.otyp === BOULDER
            && _invent.sobj_at(BOULDER, cc.x, cc.y)) {
            await _display.pline('Thump!  Your blow bounces harmlessly off the boulder.');
            const { wake_nearto } = await import('./mon.js');
            await wake_nearto(cc.x, cc.y, 25);
        } else if (!accessible(cc.x, cc.y) || IS_FURNITURE(loc?.typ | 0)) {
            // C ref: apply.c:3546 uses accessible(), which also excludes closed doors.
            /* similar to 'F'orcefight with a melee weapon; we know that
               the spot can be seen or we wouldn't have gotten this far */
            await _display.pline(`You uselessly attack ${await pole_target_name(cc.x, cc.y)}.`);
        } else {
            await _display.pline('You miss; there is no one there to hit.');
        }
    }
    const { wipe_engr_at, engr_at } = await import('./engrave.js');
    if (engr_at(u.ux, u.uy)) wipe_engr_at(u.ux, u.uy, 2, false); /* u_wipe_engr(2) */
    return freehit ? ECMD_OK : ECMD_TIME;
}

// C ref: apply.c use_pole() "uselessly attack %s" operand — stone/solid rock,
// else the displayed terrain's defsyms[] explanation with "the".
async function pole_target_name(x, y) {
    const typ = game.level?.at(x, y)?.typ | 0;
    if (typ === STONE || typ === SCORR) return 'stone';
    const cmap = await pole_cmap_name(x, y);
    return cmap ? `the ${cmap}` : 'an unknown obstacle';
}

// C ref: defsyms[glyph_to_cmap(glyph)].explanation for the DISPLAYED terrain glyph
// (null when the glyph is not a map-feature glyph).
async function pole_cmap_name(x, y) {
    const { pg_glyph_at } = await import('./pager.js');
    const { defsyms, MAXPCHARS } = await import('./symbols.js');
    /* this port's live display is the cell model: pager.js pg_glyph_at() is its
       glyph_at(), and a map-feature glyph carries the defsyms[] index */
    const glyph = pg_glyph_at(x, y);
    const cm = glyph.kind === 'cmap' ? glyph.cmap : -1;
    return (cm >= 0 && cm < MAXPCHARS && defsyms[cm]) ? defsyms[cm].explanation : null;
}


// ═════════════════════════════════════════════════════════════════════════════
// apply.c, translated but DELIBERATELY NOT WIRED UP.
//
// Everything below this banner is reachable only from other functions in this
// block: no pre-existing call site above it calls into it, and no body above it
// was changed.  Translating a function is safe; changing WHEN it runs reorders
// the shared RNG draw stream and forfeits every screen after that point, so
// wiring these up belongs in a separate, measured pass.
//
// SKIPPED as already ported under a different name
// ([[duplicate-reimplementation-shadows-faithful-port]]):
//   get_valid_polearm_position(x, y)  ->  valid_polearm_position(x, y, min, max)
//     above.  Same predicate; C reads the gp.polearm_range_* globals that
//     calc_pole_range() writes, this port passes them as arguments.
//
// RNG ORDER.  Each function draws in C's order.  Where a C callee has no port
// at all, the call site is kept IN POSITION behind an `ap_`-prefixed shim that
// draws nothing — so landing the real callee later restores the draw without
// moving anything else.  A shim never takes a C name, so it cannot claim
// another C file's coverage in a C-name coverage count.
//
// The ap_ shims below now delegate to the real ports (mintrap, make_familiar,
// hurtle, boulder_hits_pool, revive_corpse, tele_to_rnd_pet, enexto, timers).
// ═════════════════════════════════════════════════════════════════════════════

// Lazily-imported modules for the block above's C callees.  Loaded on first use
// so this file keeps its "no static invent.js/display.js/cmd.js import" rule
// (those three pull cmd.js transitively and would form a cycle).
let _ap = null;
async function ap_load() {
    if (_ap) return _ap;
    // also warms _invent/_display/_cmd/_uhitm/_vision/_enhance, which the
    // pre-existing helpers this block reuses (freehand(), Deaf(), invent.js Tobjnam(),
    // seemimic(), calc_pole_range(), ...) read directly.
    await loadDeps();
    const [
        invent, display, cmd, uhitm, vision, enhance, makemon, mon, monmove,
        trap, teleport, potion, lightsrc, zap, sounds, do_name, attrib,
        do_wear, hackmod, pickup, explodemod, muse, shkroom, detect, vault,
        eat, mkroom, monattk, weapon, mhitu, shk,
    ] = await Promise.all([
        import('./invent.js'), import('./display.js'), import('./cmd.js'),
        import('./uhitm.js'), import('./vision.js'), import('./enhance.js'),
        import('./makemon.js'), import('./mon.js'), import('./monmove.js'),
        import('./trap.js'), import('./teleport.js'), import('./potion.js'),
        import('./light.js'), import('./zap.js'), import('./sounds.js'),
        import('./do_name.js'), import('./attrib.js'), import('./do_wear.js'),
        import('./hack.js'), import('./pickup.js'), import('./explode.js'),
        import('./muse.js'), import('./shkroom.js'), import('./detect.js'),
        import('./vault.js'), import('./eat.js'),
        import('./mkroom.js'), import('./monattk_data.js'), import('./weapon.js'),
        import('./mhitu.js'), import('./shk.js'),
    ]);
    _ap = { invent, display, cmd, uhitm, vision, enhance, makemon, mon, monmove,
            trap, teleport, potion, lightsrc, zap, sounds, do_name, attrib,
            do_wear, hackmod, pickup, explodemod, muse, shkroom, detect, vault,
            eat, mkroom, monattk, weapon, mhitu, shk };
    return _ap;
}

// ── C ref: include/onames.h — the apply.c otyps, as mkobj.js OBJECT_DATA row
// indices (read off the loaded table, not guessed).  OIL_LAMP / MAGIC_LAMP /
// BRASS_LANTERN / POT_OIL / CREAM_PIE / EGG-adjacent food otyps are already
// declared near the top of this file.
const SADDLE_OTYP = 235, HORN_OF_PLENTY_OTYP = 252;
const TALLOW_CANDLE = 224, WAX_CANDLE = 225, EXPENSIVE_CAMERA = 229,
      MIRROR = 230, CRYSTAL_BALL = 231, LENSES = 232, BLINDFOLD_OTYP = 233, TOWEL = 234, LEASH = 236,
      TINNING_KIT = 238, CAN_OF_GREASE = 240, FIGURINE = 241,
      LAND_MINE = 243, BEARTRAP_OTYP = 244, TIN_WHISTLE = 245,
      MAGIC_WHISTLE = 246, BELL = 255, GRAPPLING_HOOK = 260,
      UNICORN_HORN = 261, CANDELABRUM_OF_INVOCATION = 262,
      BELL_OF_OPENING = 263, EGG = 266, TIN_OTYP = 296, BOULDER = 475;

// ── C ref: include/monsym.h/defsym.h MONSYM() indices, and include/monsters.h
// PM_ indices (verified against makemon.js's loaded mons[] by name).
const S_MIMIC = 13, S_NYMPH = 14, S_VAMPIRE = 48, S_GHOST = 54, S_EEL = 57;
const PM_KILLER_BEE = 1, PM_QUEEN_BEE = 5, PM_FLOATING_EYE = 28,
      PM_WOOD_NYMPH = 67, PM_WATER_NYMPH = 68, PM_MOUNTAIN_NYMPH = 69,
      PM_LONG_WORM = 114, PM_UMBER_HULK = 225, PM_MEDUSA = 284,
      PM_AMOROUS_DEMON = 290;
// C ref: monst.h is_vampshifter(mon) — mon->cham is one of the vampire forms
// (the same three pmidx js/mon.js and js/dogmove.js use).
const PM_VAMPIRE = 226, PM_VAMPIRE_LEADER = 227, PM_VLAD_THE_IMPALER = 228;

// C ref: include/monflag.h MS_SILENT — "makes no sound".
const MS_SILENT = 0;
// C ref: include/global.h MAXULEV, include/hack.h COLNO/ROWNO.
const MAXULEV_A = 30, COLNO_A = 80, ROWNO_A = 21;
// C ref: include/prop.h — the seven property indices use_unicorn_horn() puts
// into its trouble_list[], and include/you.h SICK_ALL / SICK_NONVOMITABLE.
const P_STUNNED = 13, P_CONFUSION = 14, P_BLINDED = 15, P_DEAF = 16,
      P_SICK = 17, P_VOMITING = 20, P_HALLUC = 23;
const SICK_ALL_A = 0x03, SICK_NONVOMITABLE_A = 0x02;
// C ref: include/eat.h HOMEMADE_TIN, include/hack.h NO_MINVENT / MM_NOMSG,
// include/monst.h RLOC_* and include/hack.h XKILL_NOMSG, include/mon.h FM_FMON,
// include/trap.h NO_TRAP_FLAGS / FORCEBUNGLE, include/you.h WEAK,
// include/monflag.h G_GENOD|G_EXTINCT == G_GONE.
const HOMEMADE_TIN_A = 1, NO_MINVENT_A = 0x1, MM_NOMSG_A = 0x20000;
const RLOC_NONE_A = 0x0, RLOC_NOMSG_A = 0x4, RLOC_MSG_A = 0x2;
const XKILL_NOMSG_A = 0x1, FM_FMON_A = 0x1;
const NO_TRAP_FLAGS_A = 0x0, FORCEBUNGLE_A = 0x04;
const WEAK_A = 3, G_GONE_A = 0x03;
// C ref: include/trap.h — the two trap types use_trap()/set_trap() arm.
const BEAR_TRAP_TTYP = 5, LANDMINE_TTYP = 6;
// C ref: include/attrib.h — [Str, Int, Wis, Dex, Con, Cha].
const A_STR_A = 0, A_DEX_A = 3, A_CON_A = 4, A_CHA_A = 5;
// C ref: include/skills.h P_NONE / P_BASIC / P_RIDING (P_SKILLED / P_EXPERT are
// already declared above for calc_pole_range()).
const P_NONE_A = 0, P_BASIC_A = 2, P_RIDING_A = 37;
// C ref: include/rm.h — the typ codes use_trap() and figurine_location_checks()
// test.  AIR/CLOUD are the two Plane-of-Air/Water catch-alls; POOL is the first
// non-obstructing typ, so IS_OBSTRUCTED(t) is (t < POOL).
const POOL_A = 16, TREE_A = 13, AIR_A = 35, CLOUD_A = 36;
const STAIRS_A = 26, LADDER_A = 27, FOUNTAIN_A = 28, THRONE_A = 29,
      SINK_A = 30, GRAVE_A = 31, ALTAR_A = 32;
// C ref: include/decl.h c_common_strings (src/decl.c:39).
const nothing_happens = 'Nothing happens.';
const nothing_seems_to_happen = 'Nothing seems to happen.';
const c_something = 'something', c_Something = 'Something';
// C ref: apply.c:472/3274 — the file-scope format strings.
const whistle_str = 'produce a %s whistling sound.';
const alt_whistle_str = 'produce a %s, sharp vibration.';
const not_enough_room = "There's not enough room here to use that.";
const where_to_hit = 'Where do you want to hit?';
const cant_see_spot = "won't hit anything if you can't see that spot.";
const cant_reach = "can't reach that spot from here.";
const no_elbow_room = "don't have enough elbow-room to maneuver.";
const look_str_fmt = 'look %s.';

// Intrinsic timeout storage.  Blindness and form-granted stun also carry
// non-timed sources, which the unicorn horn must exclude separately.
function ap_prop(name) {
    const p = game.u?.uprops;
    if (!p) return 0;
    return (p[`H${name}`] | 0) || (p[name] | 0) || 0;
}
function ap_Underwater() { return !!game.u?.uinwater; }
function ap_Levitation() { return Levitation_hero(); }
/* youprop.h: Fumbling == (HFumbling || EFumbling); EFumbling is the worn-item
   (fumble boots / gauntlets of fumbling) extrinsic */
function ap_Fumbling() { return Fumbling_hero(); }
function ap_Glib() { return ap_prop('Glib') > 0; }
function ap_Confusion() { return ((game.u?.uconf | 0) > 0) || ap_prop('Confusion') > 0; }
function ap_Stunned() { return Stunned_hero(); }
function ap_Hallucination() {
    return Hallucination_u();
}
function ap_Blinded() { return Blinded_hero(); }
function ap_Invis() { return !!_ap.monmove.Invis(); }
function ap_See_invisible() { return See_invisible_hero(); }
function ap_Free_action() { return !!_invent?.Free_action(); }
function ap_Passes_walls() { return Passes_walls_hero(); }
function ap_Upolyd() { return !!game.u?.Upolyd; }
function ap_ucreamed() { return game.u?.ucreamed | 0; }
// C ref: youprop.h Wounded_legs == (HWounded_legs || EWounded_legs); trap.js
// set_wounded_legs() stores both words on u itself.
function ap_Wounded_legs() { return Wounded_legs_hero(); }
// C ref: attrib.h ATEMP(x) — the temporary attribute delta.
function ap_ATEMP(i) { return game.u?.atemp?.a?.[i] | 0; }
// C ref: hacklib.c sgn(x).
function ap_sgn(x) { return x < 0 ? -1 : x > 0 ? 1 : 0; }
// C ref: hacklib.c isqrt(val) — integer square root, no floating point.
function ap_isqrt(val) {
    let rt = 0, odd = 1;
    while (val >= odd) { val -= odd; odd += 2; rt += 1; }
    return rt;
}
// C ref: hacklib.c dist2(x1, y1, x2, y2) and mondata.h mdistu(mon).
function ap_dist2(x1, y1, x2, y2) {
    const dx = x1 - x2, dy = y1 - y2;
    return dx * dx + dy * dy;
}
function ap_mdistu(mon) { return ap_dist2(mon.mx, mon.my, game.u.ux, game.u.uy); }
// C ref: mon.h DEADMONSTER(mon).
function ap_DEADMONSTER(mon) { return !mon || (mon.mhp | 0) <= 0; }
// C ref: the `fmon` chain.  makemon() PREPENDS (makemon.c:1249), so C visits
// monsters newest-first; js/mon.js keeps them in creation order and reverses a
// snapshot for exactly this reason (its fmonOrder() is private).
function ap_fmon() {
    const list = game.level?.monsters || [];
    const out = new Array(list.length);
    for (let i = 0; i < list.length; i++) out[i] = list[list.length - 1 - i];
    return out;
}
// C ref: gi.invent — the hero's pack as an array (js/invent.js inventoryArray()).
function ap_invent() {
    if (Array.isArray(game.invent)) return game.invent;
    if (Array.isArray(game.gi?.invent)) return game.gi.invent;
    return [];
}
// C ref: hack.h u_at(x, y) / mondata.h um_dist(x, y, n).
function ap_u_at(x, y) { return game.u?.ux === x && game.u?.uy === y; }
function ap_um_dist(x, y, n) {
    return Math.abs(game.u.ux - x) > n || Math.abs(game.u.uy - y) > n;
}
// C ref: hack.h distu(x, y) — squared distance from the hero.
function ap_distu(x, y) { return ap_dist2(x, y, game.u.ux, game.u.uy); }
// C ref: hack.h isok(x, y).
function ap_isok(x, y) { return x >= 0 && x < COLNO_A && y >= 0 && y < ROWNO_A; }
// C ref: rm.h IS_FURNITURE / IS_OBSTRUCTED / IS_TREE / closed_door.
function ap_IS_FURNITURE(typ) { return typ >= STAIRS_A && typ <= ALTAR_A; }
function ap_IS_OBSTRUCTED(typ) { return typ < POOL_A; }
function ap_IS_TREE(typ) {
    return typ === TREE_A || (!!game.level?.flags?.arboreal && typ === 0 /*STONE*/);
}
function ap_closed_door(x, y) {
    const loc = game.level?.at(x, y);
    return !!loc && IS_DOOR(loc.typ) && !!((loc.doormask | 0) & (D_LOCKED | D_CLOSED));
}
// C ref: dungeon.h Is_airlevel/Is_waterlevel — this port stores the two Plane
// levels on `game`; the typ-based AIR/CLOUD tests below are C's own fallbacks.
function ap_Is_airlevel() {
    const uz = game.u?.uz, al = game.air_level;
    return !!uz && !!al && uz.dnum === al.dnum && uz.dlevel === al.dlevel;
}
function ap_Is_waterlevel() {
    const uz = game.u?.uz, wl = game.water_level;
    return !!uz && !!wl && uz.dnum === wl.dnum && uz.dlevel === wl.dlevel;
}

// C ref: display.c glyph_at(x, y) / display.h glyph_is_poleable().
// The position display uses the same glyph-based predicate as use_pole().
const DISP_BEAM_A = -1, DISP_END_A = -7;   // include/display.h


// C ref: trap.c mintrap(mtmp, mintrapflags) — js/monmove.js mon_mintrap().
async function ap_mintrap(mtmp, flags) {
    const A = await ap_load();
    return await A.monmove.mon_mintrap(mtmp, flags);
}
// C ref: dog.c make_familiar(otmp, x, y, quietly) — js/dog.js owns the port.
async function ap_make_familiar(otmp, x, y, quietly) {
    const { make_familiar } = await import('./dog.js');
    return await make_familiar(otmp, x, y, quietly);
}
// C ref: detect.c openit() — open nearby doors, boxes, or a swallowing monster.
async function ap_openit() {
    const A = await ap_load();
    return await A.detect.openit();
}
// C ref: mkroom.c mkundead() — Bell of Opening summons without reviving corpses.
async function ap_mkundead(mm, revive_corpses, mmflags) {
    const A = await ap_load();
    const { morguemon } = await import('./sp_lev.js');
    return await A.mkroom.mkundead(mm, revive_corpses, mmflags, {
        level_difficulty: (await import('./dungeon.js')).level_difficulty,
        morguemon,
        enexto: (x, y, ptr) => A.teleport.enexto_gpflags(x, y, ptr, 0),
        makemon: async (ptr, x, y, flags) => {
            const mon = A.makemon.makemon(ptr, x, y, flags);
            await A.makemon.makemon_appears_msg(mon, x, y, flags);
            return mon;
        },
    });
}
// C ref: dothrow.c hurtle(dx, dy, range, verbose).
async function ap_hurtle(dx, dy, range, verbose) {
    const { hurtle } = await import('./dothrow.js');
    await hurtle(dx, dy, range, verbose);
}
// C ref: dbridge.c boulder_hits_pool(otmp, rx, ry, pushing) — js/do.js owns it.
async function ap_boulder_hits_pool(otmp, rx, ry, pushing) {
    const { boulder_hits_pool } = await import('./do.js');
    return await boulder_hits_pool(otmp, rx, ry, pushing);
}
// C ref: do.c:2111 revive_corpse(corpse) — ported at js/do.js revive_corpse().
async function ap_revive_corpse(corpse) {
    const { revive_corpse } = await import('./do.js');
    return await revive_corpse(corpse);
}
// C ref: teleport.c tele_to_rnd_pet().
async function ap_tele_to_rnd_pet() {
    const { tele_to_rnd_pet } = await import('./teleport.js');
    await tele_to_rnd_pet();
}
// C ref: zap.c:3861-4093 bhit() for weapon == FLASHED_LIGHT (camera / lit-object
// flash) or INVIS_BEAM (an applied mirror).  Only FLASHED_LIGHT draws the
// S_flashbeam beam (tmp_at(DISP_BEAM, ...) records each square the hero can
// see, and tmp_at(DISP_END) newsym()s every one of them back, which while
// hallucinating draws the display RNG), lights each square with
// show_transient_light(), and passes through invisible monsters calling
// flash_hits_mon() on them.  INVIS_BEAM shows nothing and has no light source
// (zap.c:3867, 3916, 4081, 4125); it continues through a monster only when
// that monster is invisible and cannot perceive invisible things (zap.c:4011).
async function ap_bhit_beam(dx, dy, range, obj, flashed) {
    const A = await ap_load();
    const D = A.display;
    let x = game.u.ux, y = game.u.uy, hit = null;
    if (flashed)
        await D.tmp_at(DISP_BEAM_A, D.fn_cmap_to_glyph(79 /* S_flashbeam */));
    while (range-- > 0) {
        x += dx; y += dy;
        if (!isok(x, y)) { x -= dx; y -= dy; break; }
        const loc = game.level.at(x, y);
        if (flashed && !Blind_vision())
            await A.lightsrc.show_transient_light(null, x, y);
        let mon = A.display.m_at(x, y);
        if (flashed && mon && M_AP_TYPE(mon) === M_AP_OBJECT)
            mon = null;
        if (mon) {
            game.notonhead = (x !== mon.mx || y !== mon.my);
            if (flashed) {
                if (!mon.minvis) { hit = mon; break; }
                obj.ox = game.u.ux; obj.oy = game.u.uy;
                await A.uhitm.flash_hits_mon(mon, obj);
            } else if (!mon.minvis || ap_perceives(mon.data)) {
                hit = mon; break;
            }
        }
        if (!ZAP_POS(loc.typ)
            || (IS_DOOR(loc.typ) && (loc.doormask & (D_CLOSED | D_LOCKED)))) {
            x -= dx; y -= dy; break;
        }
        if (flashed) {
            /* 'I' present but no monster: erase; do this before tmp_at() */
            if (loc.invisMon && A.vision.cansee(x, y)) {
                D.unmap_object(x, y);
                D.newsym(x, y);
            }
            await D.tmp_at(x, y);
            if (A.vision.cansee(x, y)) {
                D.show_glyph_cell(x, y, '!', 15 /* CLR_WHITE */, false);
                await D.flush_screen(0); /* display.c tmp_at(): make sure it shows up */
            }
            await D.nh_delay_output();
        }
    }
    game.bhitpos = { x, y }; /* zap.c:3892-3922, 4123: where the beam stopped */
    if (flashed)
        await D.tmp_at(DISP_END_A, 0);
    return hit;
}
// C ref: teleport.c enexto(cc, xx, yy, mdat) == enexto_gpflags(.., NO_MM_FLAGS);
// the result is written into the caller's `cc` out-parameter.
async function ap_enexto(cc, xx, yy, mdat) {
    const { enexto_gpflags } = await import('./teleport.js');
    const r = enexto_gpflags(xx, yy, mdat, 0);
    if (!r) return false;
    cc.x = r.x;
    cc.y = r.y;
    return true;
}
// C ref: getpos.c get_adjacent_loc(prompt, emsg, x, y, cc) — getdir() plus a
// bounds check.  Ported here (it is the only thing use_leash() needs) rather
// than stubbed, so the leash path really reads one direction key.
async function ap_get_adjacent_loc(prompt, emsg, x, y, cc) {
    const A = await ap_load();
    const dir = await A.cmd.getdir(prompt);
    if (!dir) {
        game.context._getobj_cancelled = false; // get_adjacent_loc() callers return ECMD_OK
        await A.display.pline('Never mind.');
        return false;
    }
    const new_x = x + dir.dx, new_y = y + dir.dy;
    if (!ap_isok(new_x, new_y)) {
        if (emsg) await A.display.pline(emsg);
        return false;
    }
    cc.x = new_x; cc.y = new_y;
    cc.dx = dir.dx; cc.dy = dir.dy; cc.dz = dir.dz;
    return true;
}
// C ref: cmd.c set_occupation(set_trap, txt, 0) — allmain.js's moveloop runs
// set_trap() each turn while game._trap_occupation is set (hack.js OCC_SLOTS
// supplies the "You stop setting the trap." interrupt text).
function ap_set_occupation(_fn, txt, _xtime) {
    game._trap_occupation = true;
    game.occupation_txt = txt;
}
async function ap_add_damage(x, y, cost) {
    await (await import('./shk.js')).add_damage(x, y, cost);
}
async function ap_use_unpaid_trapobj(otmp, x, y) {
    await (await import('./shk.js')).use_unpaid_trapobj(otmp, x, y);
}
// C ref: sounds.c Soundeffect()/Hero_playnotes() and objnam.c obj_to_instr() —
// the audio layer has no port and draws nothing.
function ap_Soundeffect(_se, _volume) {}
function ap_Hero_playnotes(_instr, _notes, _volume) {}
function ap_obj_to_instr(_obj) { return 0; }
// C ref: trap.c feeltrap(trap).
async function ap_feeltrap(trap) {
    const { feeltrap } = await import('./trap.js');
    feeltrap(trap);
}
// C ref: mon.c mnexto(mtmp, rlocflags).
async function ap_mnexto(mtmp, rlocflags) {
    const { mnexto } = await import('./mon.js');
    return mnexto(mtmp, rlocflags);
}
// C ref: mon.c xkilled(mtmp, xkill_flags) — js/uhitm.js killed() is this port's
// xkilled (see its own comment); XKILL_NOMSG maps to { nomsg: true }.
async function ap_xkilled(mtmp, flags) {
    const A = await ap_load();
    return await A.uhitm.killed(mtmp, { nomsg: !!(flags & XKILL_NOMSG_A) });
}
// C ref: hacklib.c upstart()/an()/the() and Tobjnam-adjacent helpers; this
// block keeps private copies of these one-liners.
function ap_upstart(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
// C ref: objnam.c the().
import { the as ap_the } from './objnam.js';
function ap_The(s) { return ap_upstart(ap_the(s)); }
// C ref: objnam.c vtense(subj, verb) — the faithful copy lives in js/plural.js
// (an absent subject is treated as plural by this file's callers).
import { vtense } from './plural.js';
import { invocation_pos } from './trap.js';
import { M_AP_TYPE, MCORPSENM, is_pool, is_lava, is_pool_or_lava } from './const.js';
import { PLNMSG_enum } from './const.js';
import { change_luck } from './attrib.js';
const ap_vtense = (subj, verb) => (!subj ? verb : vtense(subj, verb));
// C ref: do_name.c mhis(mtmp) / mhe(mtmp).
// C ref: shk.c Shk_Your(buf, obj)/shk_your(buf, obj) — the shopkeeper's/monster's
// name for unpaid shop goods or a monster's pack, else "your "/"the ".
async function ap_shk_your(obj) {
    const A = await ap_load();
    const owner = A.invent.shk_your(obj);
    return owner ? `${owner} ` : '';
}
async function ap_Shk_Your(obj) { return ap_upstart(await ap_shk_your(obj)); }
// C ref: objnam.c Yname2(obj) — "Your <xname>" / "The <xname>".
async function ap_Yname2(obj) {
    const A = await ap_load();
    return A.invent.Yname2(obj);
}
// C ref: objnam.c thesimpleoname(obj) — "the " + minimal_xname().
async function ap_thesimpleoname(obj) {
    const { thesimpleoname } = await import('./objnam.js');
    return thesimpleoname(obj);
}
// C ref: mondata.h — the flag predicates apply.c uses, as monflags_data.js
// M1_/M2_ bit tests (js/ has no shared mondata.js for these).
function ap_unsolid(ptr) { return (mflags1_of(ptr) & 0x100000) !== 0; }     /* M1_UNSOLID */
function ap_nolimbs(ptr) { return (mflags1_of(ptr) & 0x6000) === 0x6000; }  /* M1_NOLIMBS */
function ap_has_head(ptr) { return (mflags1_of(ptr) & 0x8000) === 0; }      /* !M1_NOHEAD */
function ap_breathless(ptr) { return (mflags1_of(ptr) & 0x400) !== 0; }     /* M1_BREATHLESS */
function ap_humanoid(ptr) { return (mflags1_of(ptr) & 0x20000) !== 0; }     /* M1_HUMANOID */
function ap_haseyes(ptr) { return (mflags1_of(ptr) & 0x1000) === 0; }       /* !M1_NOEYES */
function ap_perceives(ptr) { return (mflags1_of(ptr) & 0x1000000) !== 0; }  /* M1_SEE_INVIS */
function ap_passes_walls(ptr) { return (mflags1_of(ptr) & 0x8) !== 0; }     /* M1_WALLWALK */
function ap_hides_under(ptr) { return (mflags1_of(ptr) & 0x80) !== 0; }     /* M1_CONCEAL */
function ap_is_flyer(ptr) { return (mflags1_of(ptr) & 0x1) !== 0; }         /* M1_FLY */
function ap_is_floater(ptr) { return ptr?.mcls === 5; }                     /* S_EYE */
function ap_is_demon(ptr) { return (mflags2_of(ptr) & 0x100) !== 0; }       /* M2_DEMON */
function ap_strongmonst(ptr) { return (mflags2_of(ptr) & 0x4000000) !== 0; }/* M2_STRONG */
function ap_throws_rocks(ptr) { return (mflags2_of(ptr) & 0x8000000) !== 0; }/* M2_ROCKTHROW */
function ap_nohands(ptr) { return (mflags1_of(ptr) & 0x2000) !== 0; }       /* M1_NOHANDS */
function ap_slithy(ptr) { return (mflags1_of(ptr) & 0x80000) !== 0; }       /* M1_SLITHY */
// C ref: mondata.h bigmonst(ptr) — msize >= MZ_LARGE (3 in this file's MZ_
// table above, which is the one size_str() uses).
function ap_bigmonst(ptr) { return (ptr?.msize | 0) >= MZ_LARGE; }
// C ref: mondata.h verysmall(ptr) — msize < MZ_SMALL.
function ap_verysmall(ptr) { return (ptr?.msize | 0) < MZ_SMALL; }
// C ref: mondata.h is_unicorn(ptr) — S_UNICORN with the M2_NOPOLY marker; this
// port has no S_UNICORN constant, so match the three species by name.
const AP_UNICORN_NAMES = new Set(['white unicorn', 'gray unicorn', 'black unicorn']);
function ap_is_unicorn(ptr) { return AP_UNICORN_NAMES.has(ptr?.name); }
// C ref: mondata.h is_vampire(ptr) / monst.h is_vampshifter(mon).
function ap_is_vampire(ptr) { return ptr?.mcls === S_VAMPIRE; }
function ap_is_vampshifter(mon) {
    return mon?.cham === PM_VAMPIRE || mon?.cham === PM_VAMPIRE_LEADER
        || mon?.cham === PM_VLAD_THE_IMPALER;
}
// C ref: monst.h M_AP_TYPE(mon) — M_AP_NOTHING is 0.
function ap_M_AP_TYPE(mon) { return mon?.m_ap_type | 0; }
// C ref: mkobj.c Is_candle(otmp) — TALLOW_CANDLE or WAX_CANDLE.
function ap_Is_candle(obj) {
    return obj?.otyp === TALLOW_CANDLE || obj?.otyp === WAX_CANDLE;
}
// C ref: do_wear.c inaccessible_equipment(obj, NULL, FALSE) — the verb==NULL
// (message-free) path, which is all grease_ok() needs.  js/do_wear.js's port is
// async purely for its pline(), so it cannot be used from a getobj callback.
function ap_inaccessible_equipment_quiet(obj) {
    if (!obj || !(obj.owornmask | 0)) return false;
    if (obj === game.uarm && game.uarmc) return true;
    if (obj === game.uarmu && (game.uarm || game.uarmc)) return true;
    if ((obj === game.uleft || obj === game.uright) && game.uarmg) return true;
    return false;
}
// C ref: invent.c carried(obj).
function ap_carried(obj) { return ap_invent().includes(obj); }
// C ref: polyself.c body_part(part) — the hero's current form's part name
// (vortex "front", animal "head", ...).  Needs _invent, which every caller
// has loaded through ap_load()/loadDeps().
const ap_body = (part) => _invent.body_part(part);
// C ref: polyself.c mbodypart(mon, part) for another monster's part.
async function ap_mbodypart(mon, part) {
    return (await import('./polyself.js')).mbodypart(mon, part);
}

// C ref: potion.c make_sick/make_blinded/make_confused/make_stunned/
// make_vomiting/make_deaf/make_hallucinated and eat.c vomit(): the real ports
// (each prints its own feedback); dynamic imports avoid module-init cycles.
async function ap_make_sick(xtime, cause, talk, type) {
    await (await import('./potion.js')).make_sick(xtime, cause, talk, type);
}
async function ap_make_blinded(xtime, talk) {
    await (await import('./potion.js')).make_blinded_hero(xtime, talk);
}
async function ap_make_confused(xtime, talk) {
    await (await import('./potion.js')).make_confused(xtime, talk);
}
async function ap_make_stunned(xtime, talk) {
    await (await import('./mhitu.js')).make_stunned_u(xtime, talk);
}
async function ap_make_vomiting(xtime, talk) {
    await (await import('./potion.js')).make_vomiting(xtime, talk);
}
async function ap_make_deaf(xtime, talk) {
    await (await import('./potion.js')).make_deaf(xtime, talk);
}
async function ap_make_hallucinated(xtime, talk, mask) {
    return await (await import('./potion.js')).make_hallucinated(xtime, talk, mask);
}
async function ap_vomit() { await (await import('./eat.js')).vomit(); }
// C ref: invent.c Blindf_off(otmp) — js/invent.js's copy is private.
async function ap_Blindf_off(obj) { await (await import('./invent.js')).Blindf_off(obj); }
// C ref: mhitu.c gulp_blnd_check() — js/mhitu.js exports the real one.
async function ap_gulp_blnd_check() {
    const A = await ap_load();
    return A.mhitu.gulp_blnd_check();
}
// C ref: objnam.c simpleonames(obj) — the unadorned object name ("mirror",
// "looking glass"); no user-assigned name or artifact name attached.
async function ap_simpleonames(obj) {
    return (await import('./objnam.js')).simpleonames(obj);
}
// C ref: vision.h MONSEEN_* and vision.c howmonseen(mon) (js/pager.js owns it).
const MONSEEN_NORMAL = 0x0001, MONSEEN_SEEINVIS = 0x0002,
      MONSEEN_INFRAVIS = 0x0004;
async function ap_howmonseen(mtmp) {
    return (await import('./pager.js')).howmonseen(mtmp);
}

// C ref: apply.c:60 do_blinding_ray(obj) — the camera / lit-object flash.  Not
// in coverage.mjs's missing list only because js/artifact.js carries a
// `do_blinding_ray: null` hook-table key that its `name:` regex counts.
export async function do_blinding_ray(obj) {
    const A = await ap_load();
    const u = game.u;
    const mtmp = await ap_bhit_beam(u.dx, u.dy, COLNO_A, obj, true);

    obj.ox = u.ux; obj.oy = u.uy; /* flash_hits_mon() wants this */
    if (mtmp) {
        await A.uhitm.flash_hits_mon(mtmp, obj);
        if (obj.otyp === EXPENSIVE_CAMERA)
            await A.mon.see_monster_closeup(mtmp, true); /* TRUE for photo */
    }
    /* normally bhit() would do this but for FLASHED_LIGHT we want it
       to be deferred until after flash_hits_mon() */
    await A.lightsrc.transient_light_cleanup();
}

// C ref: apply.c:79 use_camera(obj).  RNG: the cursed 1-in-2 self-zap roll,
// drawn AFTER consume_obj_charge().
export async function use_camera(obj) {
    const A = await ap_load();
    const u = game.u;

    if (ap_Underwater()) {
        await A.display.pline('Using your camera underwater would void the warranty.');
        return ECMD_OK;
    }
    // C's getdir() writes u.dx/u.dy/u.dz and returns a boolean; this port
    // returns the triple, so store it where do_blinding_ray() reads it.
    const dir = await A.cmd.getdir(null);
    if (!dir) return ECMD_CANCEL;
    u.dx = dir.dx; u.dy = dir.dy; u.dz = dir.dz;

    if ((obj.spe | 0) <= 0) {
        await A.display.pline(nothing_happens);
        return ECMD_TIME;
    }
    await A.invent.consume_obj_charge(obj, true);

    if (obj.cursed && !rn2(2)) {
        await A.zap.zapyourself(obj, true);
    } else if (u.uswallow) {
        await A.display.pline(`You take a picture of ${
            s_suffix(A.do_name.mon_nam(u.ustuck))} ${await ap_mbodypart(u.ustuck, STOMACH)}.`);
    } else if (u.dz) {
        await A.display.pline(`You take a picture of the ${
            (u.dz > 0) ? surface_word(u.ux, u.uy) : ceiling(u.ux, u.uy)}.`);
    } else if (!u.dx && !u.dy) {
        /* TODO:  we ought to have a "selfie" joke here... */
        await A.zap.zapyourself(obj, true);
    } else {
        await do_blinding_ray(obj);
    }
    return ECMD_TIME;
}

// C ref: apply.c:112 use_towel(obj).  RNG: rn2(3) for the cursed switch, then
// EITHER rn1(10,3) (case 2 grease, case 1 face-gunk) OR rn2(2) (case 1's
// cock-eyed/crooked blindfold shove) — never both.
export async function use_towel(obj) {
    const A = await ap_load();
    const u = game.u;
    const drying_feedback = (obj === game.uwep);

    if (!freehand()) {
        await A.display.pline(`You have no free ${ap_body(HAND)}!`);
        return ECMD_OK;
    } else if (obj === game.ublindf) {
        await A.display.pline("You cannot use it while you're wearing it!");
        return ECMD_OK;
    } else if (obj.cursed) {
        let old;

        switch (rn2(3)) {
        case 2:
            old = ap_prop('Glib');
            await A.potion.make_glib(old + rn1(10, 3)); /* + 3..12 */
            await A.display.pline(`Your ${makeplural(ap_body(HAND))} ${
                old ? 'are filthier than ever' : 'get slimy'}!`);
            if (A.weapon.is_wet_towel(obj))
                A.weapon.dry_a_towel(obj, -1, drying_feedback);
            return ECMD_TIME;
        case 1:
            if (!game.ublindf) {
                old = ap_ucreamed();
                u.ucreamed = old + rn1(10, 3);
                await A.display.pline(`Yecch!  Your ${ap_body(FACE)} ${
                    old ? 'has more' : 'now has'} gunk on it!`);
                await ap_make_blinded((game.u?.blinded | 0) + u.ucreamed - old, true);
            } else {
                const what = (game.ublindf.otyp === LENSES) ? 'lenses'
                    : (obj.otyp === game.ublindf.otyp) ? 'other towel'
                                                       : 'blindfold';
                if (game.ublindf.cursed) {
                    await A.display.pline(`You push your ${what} ${
                        rn2(2) ? 'cock-eyed' : 'crooked'}.`);
                } else {
                    const saved_ublindf = game.ublindf;
                    await A.display.pline(`You push your ${what} off.`);
                    await ap_Blindf_off(game.ublindf);
                    await A.invent.dropx(saved_ublindf);
                }
            }
            if (A.weapon.is_wet_towel(obj))
                A.weapon.dry_a_towel(obj, -1, drying_feedback);
            return ECMD_TIME;
        case 0:
            break;
        default:
            break;
        }
    }

    if (ap_Glib()) {
        await A.potion.make_glib(0);
        await A.display.pline(`You wipe off your ${
            !game.uarmg ? makeplural(ap_body(HAND))
                        : A.do_wear.gloves_simple_name(game.uarmg)}.`);
        if (A.weapon.is_wet_towel(obj))
            A.weapon.dry_a_towel(obj, -1, drying_feedback);
        return ECMD_TIME;
    } else if (ap_ucreamed()) {
        game.u.blinded = Math.max(0, (game.u.blinded | 0) - ap_ucreamed());
        u.ucreamed = 0;
        if (!ap_Blinded()) {
            await A.display.pline("You've got the glop off.");
            if (!await ap_gulp_blnd_check()) {
                game.u.blinded = 1;
                await ap_make_blinded(0, true);
            }
        } else {
            await A.display.pline(`Your ${ap_body(FACE)} feels clean now.`);
        }
        if (A.weapon.is_wet_towel(obj))
            A.weapon.dry_a_towel(obj, -1, drying_feedback);
        return ECMD_TIME;
    }

    await A.display.pline(`Your ${ap_body(FACE)} and ${
        makeplural(ap_body(HAND))} are already clean.`);

    return ECMD_OK;
}

// C ref: apply.c:475 use_whistle(obj).  No direct RNG; wake_nearby() and
// vault_summon_gd() draw.
export async function use_whistle(obj) {
    const A = await ap_load();

    if (!(await import('./mondata.js')).can_blow()) {
        await A.display.pline('You are incapable of using the whistle.');
    } else if (ap_Underwater()) {
        await A.display.pline(`You blow bubbles through ${A.invent.yname(obj)}.`);
    } else {
        if (Deaf())
            await A.display.You_feel(`rushing air tickle your ${ap_body(NOSE)}.`);
        else
            await A.display.pline(`You ${
                whistle_str.replace('%s', obj.cursed ? 'shrill' : 'high')}`);
        ap_Soundeffect(/*se_shrill_whistle*/ 0, 50);
        await A.cmd.wake_nearby(true);
        if (obj.cursed)
            await A.vault.vault_summon_gd();
    }
}

// C ref: apply.c:495 use_magic_whistle(obj).  RNG: the cursed rn2(2) malfunction
// roll, then a SECOND rn2(2) gating tele_to_rnd_pet() (short-circuited by
// noteleport_level only AFTER that draw).
export async function use_magic_whistle(obj) {
    const A = await ap_load();

    if (!(await import('./mondata.js')).can_blow()) {
        await A.display.pline('You are incapable of using the whistle.');
    } else if (obj.cursed && !rn2(2)) {
        await A.display.pline(`You produce a ${ap_Underwater() ? 'very ' : ''}high-${
            Deaf() ? 'frequency vibration' : 'pitched humming noise'}.`);
        await A.cmd.wake_nearby(true);
        if (!rn2(2) && !A.monmove.noteleport_level({ data: A.invent.youmonst_data() }))
            await ap_tele_to_rnd_pet();
    } else {
        /* it's magic!  it works underwater too (at a higher pitch) */
        const fmt = Deaf() ? alt_whistle_str : whistle_str;
        await A.display.pline(`You ${fmt.replace('%s',
            ap_Hallucination() ? 'normal'
            : (ap_Underwater() && !Deaf()) ? 'strange, high-pitched'
              : 'strange')}`);
        ap_Soundeffect(/*se_shrill_whistle*/ 0, 80);
        await magic_whistled(obj);
    }
}

// C ref: apply.c:517 magic_whistled(obj) — teleport every tame monster (except
// the steed) next to the hero, then summarise.  RNG comes from mnexto() and
// mintrap(); the message-counting is RNG-free.
//
// DEFERRED: C brackets mintrap() with `iflags.last_msg = PLNMSG_enum` and treats
// "last_msg changed" as "a trap message printed", which routes that pet into the
// `trapped` count and skips its seen/unseen bookkeeping.  This port has no
// iflags.last_msg, so the trap-message case falls through to the nseen/oseen
// arms below.  RNG-neutral either way.
export async function magic_whistled(obj) {
    const A = await ap_load();
    let mnam = null;
    let shiftbuf = '', appearbuf = '', disappearbuf = '';
    let shift = 0, appear = 0, disappear = 0, trapped = 0;
    const already_discovered = !!objects[obj.otyp]?.oc_name_known;

    /* stasis prevents magic-whistling */
    if ((game.level?.flags?.stasis_until | 0) >= (game.moves | 0))
        return;

    for (const mtmp of ap_fmon()) {
        if (ap_DEADMONSTER(mtmp)) continue;
        /* only tame monsters are affected; steed is already at your location */
        if (!mtmp.mtame || mtmp === game.u.usteed) continue;
        if (mtmp.mtrapped) {
            /* no longer in previous trap (affects mintrap) */
            mtmp.mtrapped = 0;
            await A.trap.fill_pit(mtmp.mx, mtmp.my);
        }

        const oseen = A.uhitm.canspotmon(mtmp); /* old 'seen' status */
        if (oseen) /* get name in case it's one we'll remember */
            mnam = A.do_name.y_monnam(mtmp); /* before mnexto() */
        /* mimic must be revealed before we know whether it actually moves */
        if (ap_M_AP_TYPE(mtmp))
            await seemimic(mtmp);
        const omx = mtmp.mx, omy = mtmp.my;
        await ap_mnexto(mtmp, !already_discovered ? RLOC_MSG_A : RLOC_NONE_A);

        if (mtmp.mx !== omx || mtmp.my !== omy) {
            if (mtmp.mundetected) { /* reveal non-mimic hider that moved */
                mtmp.mundetected = 0;
                A.display.newsym(mtmp.mx, mtmp.my);
            }
            game.last_msg = PLNMSG_enum; /* not a specific message */
            if (await ap_mintrap(mtmp, NO_TRAP_FLAGS_A)
                === Trap_Killed_Mon)
                change_luck(-1);
            if (game.last_msg !== PLNMSG_enum) {
                ++trapped;
                continue;
            }
            const nseen = ap_DEADMONSTER(mtmp) ? false : A.uhitm.canspotmon(mtmp);

            if (nseen) {
                mnam = A.do_name.y_monnam(mtmp);
                if (oseen) {
                    if (++shift === 1) shiftbuf = `${mnam} shifts location`;
                } else {
                    if (++appear === 1) appearbuf = `${mnam} appears`;
                }
            } else if (oseen) {
                if (++disappear === 1) disappearbuf = `${mnam} disappears`;
            }
        }
    }

    // C ref: apply.c:1170 HowMany(n) — cardinal names up to four, then vague.
    const HowMany = (n) => ((n < 2) ? 'sqrt(-1)'
        : (n === 2) ? 'two' : (n === 3) ? 'three' : (n === 4) ? 'four'
          : (n <= 7) ? 'several' : 'many');

    let buf = '';
    if (!already_discovered) {
        /* message(s) were handled by rloc(); pets merely disappearing does not
           discover the whistle */
        if (shift + appear + trapped > 0)
            A.invent.makeknown(obj.otyp);
    } else {
        if (shift > 0) {
            if (shift > 1)
                shiftbuf = `${HowMany(shift)} creatures shift locations`;
            buf = ap_upstart(shiftbuf);
        }
        if (appear > 0) {
            if (appear > 1)
                appearbuf = `${HowMany(appear)} ${
                    (shift === 0) ? 'creatures'
                    : (shift === 1) ? 'other creatures' : 'others'} appear`;
            if (shift === 0) buf = ap_upstart(appearbuf);
            else buf += `${disappear ? ',' : ' and'} ${appearbuf}`;
        }
        if (disappear > 0) {
            if (disappear > 1)
                disappearbuf = `${HowMany(disappear)} ${
                    (shift === 0 && appear === 0) ? 'creatures'
                    : (shift < 2 && appear < 2) ? 'other creatures'
                      : 'others'} disappear`;
            if (shift + appear === 0) buf = ap_upstart(disappearbuf);
            else buf += `${(shift && appear) ? ',' : ''} and ${disappearbuf}`;
        }
    }
    if (buf) await A.display.pline(`${buf}.`);
}

// C ref: apply.c:697 number_leashed() — how many carried leashes are in use.
export function number_leashed() {
    let i = 0;
    for (const obj of ap_invent())
        if (obj.otyp === LEASH && (obj.leashmon | 0) !== 0) i++;
    return i;
}

// C ref: apply.c:710 o_unleash(otmp) — otmp is about to be destroyed or stolen.
export async function o_unleash(otmp) {
    const A = await ap_load();
    for (const mtmp of ap_fmon())
        if (mtmp.m_id === (otmp.leashmon | 0)) {
            mtmp.mleashed = 0;
            break;
        }
    otmp.leashmon = 0;
    A.invent.update_inventory();
}

// C ref: apply.c:725 m_unleash(mtmp, feedback) — mtmp is about to die or become
// untame.
export async function m_unleash(mtmp, feedback) {
    const A = await ap_load();
    if (feedback) {
        if (A.uhitm.canspotmon(mtmp) && cansee_mon_ap(mtmp)) {
            A.display.set_msg_mon(mtmp);
            await A.display.pline(`${A.do_name.Monnam(mtmp)} pulls free of ${
                A.do_name.mhis(mtmp)} leash!`);
        } else
            await A.display.pline('Your leash falls slack.');
    }
    const otmp = get_mleash(mtmp);
    if (otmp) {
        otmp.leashmon = 0;
        A.invent.update_inventory();
    }
    mtmp.mleashed = 0;
}

// C ref: display.h canseemon(mon) — canspotmon() minus the sensemon half.
// js/dogmove.js keeps its own private copy of this one-liner.
function cansee_mon_ap(mtmp) {
    const loc = game.level?.at(mtmp.mx, mtmp.my);
    return !!loc && !mtmp.minvis && !mtmp.mundetected;
}

// C ref: apply.c:745 unleash_all() — the hero is about to die (for bones).
export function unleash_all() {
    for (const otmp of ap_invent())
        if (otmp.otyp === LEASH) otmp.leashmon = 0;
    for (const mtmp of ap_fmon())
        mtmp.mleashed = 0;
}

// C ref: apply.c:760 leashable(mtmp).
export function leashable(mtmp) {
    return mtmp.data?.pmidx !== PM_LONG_WORM
        && !ap_unsolid(mtmp.data)
        && (!ap_nolimbs(mtmp.data) || ap_has_head(mtmp.data));
}

// C ref: apply.c:29 MAXLEASHED.
const MAXLEASHED = 2;

// C ref: apply.c:768 use_leash(obj).  RNG-free.
export async function use_leash(obj) {
    const A = await ap_load();
    const u = game.u;
    const cc = { x: 0, y: 0 };

    if (u.uswallow) {
        await A.display.pline(`You can't ${
            (!obj.leashmon ? `leash ${A.do_name.mon_nam(u.ustuck)} from inside.`
             : (obj.leashmon === (u.ustuck.m_id | 0))
               ? `unleash ${A.do_name.mon_nam(u.ustuck)} from inside.`
               : `unleash anything from inside ${A.do_name.mon_nam(u.ustuck)}.`)}`);
        return ECMD_OK;
    }
    if (!obj.leashmon && number_leashed() >= MAXLEASHED) {
        await A.display.pline('You cannot leash any more pets.');
        return ECMD_OK;
    }

    if (!await ap_get_adjacent_loc(null, null, u.ux, u.uy, cc))
        return ECMD_OK;

    if (ap_u_at(cc.x, cc.y)) {
        if (u.usteed && (cc.dz | 0) > 0) {
            const mtmp = u.usteed;
            await use_leash_core(obj, mtmp, cc, 1);
            return ECMD_TIME;
        }
        await A.display.pline('Leash yourself?  Very funny...');
        return ECMD_OK;
    }

    /* From here on out, return value is ECMD_TIME == a move is used. */
    const mtmp = A.display.m_at(cc.x, cc.y);
    if (!mtmp) {
        await A.display.pline('There is no creature there.');
        unmap_invisible_at(cc.x, cc.y);
        return ECMD_TIME;
    }

    await use_leash_core(obj, mtmp, cc, A.uhitm.canspotmon(mtmp) ? 1 : 0);
    return ECMD_TIME;
}

// C ref: apply.c:820 use_leash_core(obj, mtmp, cc, spotmon).  RNG-free.
export async function use_leash_core(obj, mtmp, cc, spotmon) {
    const A = await ap_load();
    const loc = game.level?.at(cc.x, cc.y);

    if (!spotmon && !loc?.invisMon) {
        /* for the unleash case, we don't verify whether this unseen
           monster is the creature attached to the current leash */
        await A.display.pline(`You fail to ${obj.leashmon ? 'un' : ''}leash something.`);
        A.display.map_invisible(cc.x, cc.y);
    } else if (!mtmp.mtame) {
        await A.display.pline(`${A.do_name.Monnam(mtmp)} ${
            (!obj.leashmon) ? 'cannot be' : 'is not'} leashed!`);
    } else if (!obj.leashmon) {
        /* applying a leash which isn't currently in use */
        if (mtmp.mleashed) {
            await A.display.pline(`This ${
                spotmon ? A.do_name.l_monnam(mtmp) : 'creature'} is already leashed.`);
        } else if (ap_unsolid(mtmp.data)) {
            await A.display.pline('The leash would just fall off.');
        } else if (ap_nolimbs(mtmp.data) && !ap_has_head(mtmp.data)) {
            await A.display.pline(`${A.do_name.Monnam(mtmp)} has no extremities the leash would fit.`);
        } else if (!leashable(mtmp)) {
            let lmonnam = A.do_name.l_monnam(mtmp);
            if (cc.x !== mtmp.mx || cc.y !== mtmp.my)
                lmonnam = `${s_suffix(lmonnam)} tail`;
            await A.display.pline(`The leash won't fit onto ${
                spotmon ? 'your ' : ''}${lmonnam}.`);
        } else {
            await A.display.pline(`You slip the leash around ${
                spotmon ? 'your ' : ''}${A.do_name.l_monnam(mtmp)}.`);
            mtmp.mleashed = 1;
            obj.leashmon = mtmp.m_id | 0;
            mtmp.msleeping = 0;
            A.invent.update_inventory();
        }
    } else {
        /* applying a leash which is currently in use */
        if (obj.leashmon !== (mtmp.m_id | 0)) {
            await A.display.pline('This leash is not attached to that creature.');
        } else if (obj.cursed) {
            await A.display.pline('The leash would not come off!');
            set_bknown_ap(obj, 1);
        } else {
            mtmp.mleashed = 0;
            obj.leashmon = 0;
            A.invent.update_inventory();
            await A.display.pline(`You remove the leash from ${
                spotmon ? 'your ' : ''}${A.do_name.l_monnam(mtmp)}.`);
        }
    }
}

// C ref: mkobj.c set_bknown(obj, onoff) — js/mkobj.js exports the real one; this
// wrapper only exists so the sync call sites above stay sync.
function set_bknown_ap(obj, onoff) { obj.bknown = onoff ? 1 : 0; }

// C ref: apply.c:879 get_mleash(mtmp) — the carried leash attached to mtmp.
export function get_mleash(mtmp) {
    for (const otmp of ap_invent())
        if (otmp.otyp === LEASH && (otmp.leashmon | 0) === mtmp.m_id)
            return otmp;
    return null;
}

// C ref: apply.c:890 mleashed_next2u(mtmp) — the get_iter_mons() callback
// next_to_u() runs: drag a leashed pet along, or snap the leash.  Returns TRUE
// to make next_to_u() answer FALSE (i.e. the hero may not leave the level).
export async function mleashed_next2u(mtmp) {
    const A = await ap_load();
    if (mtmp.mleashed) {
        if (!A.monmove.m_next2u(mtmp))
            await ap_mnexto(mtmp, RLOC_NOMSG_A);
        if (!A.monmove.m_next2u(mtmp)) {
            const otmp = get_mleash(mtmp);

            if (!otmp)
                return true; /* impossible("leashed-unleashed mon?") */

            if (otmp.cursed)
                return true;
            mtmp.mleashed = 0;
            otmp.leashmon = 0;
            A.invent.update_inventory();
            await A.display.You_feel(`${
                (number_leashed() > 1) ? 'a' : 'the'} leash go slack.`);
        }
    }
    return false;
}

// C ref: apply.c:919 next_to_u() — FALSE when a leashed pet cannot follow the
// hero off the level (mleashed_next2u() may drag it adjacent, or snap the
// leash, as a side effect), or when the steed carries the Amulet.  C's
// get_iter_mons() walks fmon newest-first and stops at the first monster whose
// callback answers TRUE, so with two leashed pets the order decides which one
// is mnexto()'d first and which messages/RNG draws happen.
export async function next_to_u() {
    const u = game.u;
    for (const mtmp of ap_fmon()) {
        if (ap_DEADMONSTER(mtmp)) continue;
        if (await mleashed_next2u(mtmp)) return false;
    }
    /* no pack mules for the Amulet */
    if (u.usteed) {
        const { mon_has_amulet } = await import('./wizard.js');
        if (mon_has_amulet(u.usteed)) return false;
    }
    return true;
}

// C ref: apply.c:930 check_leash(x, y) — the hero is moving from <x,y>; choke,
// snap or tug every leash whose pet is now further away.  RNG, in order:
// rnd(2) for the cursed-leash damage (only when um_dist(...,5) is FALSE, so the
// `||` short-circuit matters), rn2(mtmp->mtame) for the tameness drop, and
// rn2(3) for the growl/yelp/whimper pick.
export async function check_leash(x, y) {
    const A = await ap_load();
    const u = game.u;

    for (const otmp of ap_invent()) {
        if (otmp.otyp !== LEASH || (otmp.leashmon | 0) === 0)
            continue;
        const mtmp = A.lightsrc.find_mid(otmp.leashmon, FM_FMON_A);
        if (!mtmp) {
            /* impossible("leash in use isn't attached to anything?") */
            otmp.leashmon = 0;
            continue;
        }
        if (ap_dist2(u.ux, u.uy, mtmp.mx, mtmp.my)
            > ap_dist2(x, y, mtmp.mx, mtmp.my)) {
            if (!ap_um_dist(mtmp.mx, mtmp.my, 3)) {
                /* still close enough */
            } else if (otmp.cursed && !ap_breathless(mtmp.data)) {
                if (ap_um_dist(mtmp.mx, mtmp.my, 5)
                    || (mtmp.mhp -= rnd(2)) <= 0) {
                    const save_pacifism = u.uconduct?.killer;

                    await A.display.pline(`Your leash chokes ${
                        A.do_name.mon_nam(mtmp)} to death!`);
                    await ap_xkilled(mtmp, XKILL_NOMSG_A);
                    /* life-saving doesn't ordinarily reset this */
                    if (!ap_DEADMONSTER(mtmp) && u.uconduct)
                        u.uconduct.killer = save_pacifism;
                } else {
                    A.display.set_msg_mon(mtmp);
                    await A.display.pline(`${A.do_name.Monnam(mtmp)} is choked by the leash!`);
                    /* tameness eventually drops to 1 here (never 0) */
                    if (mtmp.mtame && rn2(mtmp.mtame))
                        mtmp.mtame--;
                }
            } else {
                if (ap_um_dist(mtmp.mx, mtmp.my, 5)) {
                    await A.display.pline(`${
                        s_suffix(A.do_name.Monnam(mtmp))} leash snaps loose!`);
                    await m_unleash(mtmp, false);
                } else {
                    await A.display.pline('You pull on the leash.');
                    if (msound_of(mtmp.data) !== MS_SILENT)
                        switch (rn2(3)) {
                        case 0: await A.sounds.growl(mtmp); break;
                        case 1: await A.sounds.yelp(mtmp); break;
                        default: await A.sounds.whimper(mtmp); break;
                        }
                }
            }
        }
    }
}

// C ref: apply.c:996 beautiful() — the Charisma adjective.  RNG-free; async only
// because acurr() lives behind this block's lazy attrib.js import.
export async function beautiful() {
    const A = await ap_load();
    const { poly_gender } = await import('./invent.js');
    const cha = A.attrib.acurr_eff(A_CHA_A);

    /* don't bother complaining about the sexism; NetHack is not real life */
    return ((cha >= 25) ? 'sublime'            /* 25 is the maximum possible */
        : (cha >= 19) ? 'splendorous'          /* note: not "splendiferous" */
          : (cha >= 16) ? ((poly_gender() === 1) ? 'beautiful' : 'handsome')
            : (cha >= 14) ? ((poly_gender() === 1) ? 'winsome' : 'amiable')
              : (cha >= 11) ? 'cute'
                : (cha >= 9) ? 'plain'
                  : (cha >= 6) ? 'homely'
                    : (cha >= 4) ? 'ugly'
                      : 'hideous');            /* 3 is the minimum possible */
}

// C ref: apply.c:1017 use_mirror(obj).  RNG, in C's order:
//   rn2(2)                     cursed mirror fogs up
//   rnd(MAXULEV + 6 - ulevel)  floating-eye self-gaze paralysis, gated by
//                              `!Hallucination || !rn2(4)` (the rn2(4) is only
//                              drawn while hallucinating)
//   d(3, 4)                    umber-hulk self-confusion
//   d(m_lev, damd) then rn2(4) monster floating eye freeze (BOTH always drawn,
//                              the rn2(4) overriding tmp with 120)
//   rn2(5)                     the "frightened by its reflection" gate, drawn
//                              only after the four !is_unicorn/... tests pass
//   d(2, 4)                    monflee duration
export async function use_mirror(obj) {
    const A = await ap_load();
    const u = game.u;

    const dir = await A.cmd.getdir(null);
    if (!dir) return ECMD_CANCEL;
    u.dx = dir.dx; u.dy = dir.dy; u.dz = dir.dz;

    const invis_mirror = ap_Invis();
    const useeit = !A.vision.Blind() && (!invis_mirror || ap_See_invisible());
    const uvisage = await beautiful();
    const mirror = await ap_simpleonames(obj); /* "mirror" or "looking glass" */

    if (obj.cursed && !rn2(2)) {
        if (!A.vision.Blind())
            await A.display.pline(`The ${mirror} fogs up and doesn't reflect!`);
        else
            await A.display.pline(nothing_seems_to_happen);
        return ECMD_TIME;
    }
    if (!u.dx && !u.dy && !u.dz) {
        if (!useeit) {
            await A.display.pline(`You can't see your ${uvisage} ${ap_body(FACE)}.`);
        } else if (u.umonnum === PM_FLOATING_EYE && ap_Upolyd()) {
            if (ap_Free_action()) {
                await A.display.pline('You stiffen momentarily under your gaze.');
            } else {
                if (ap_Hallucination())
                    await A.display.pline(`Yow!  The ${mirror} stares back!`);
                else
                    await A.display.pline("Yikes!  You've frozen yourself!");
                if (!ap_Hallucination() || !rn2(4)) {
                    A.hackmod.nomul(-rnd(MAXULEV_A + 6 - (u.ulevel | 0)));
                    game.multi_reason = 'gazing into a mirror';
                }
                game.nomovemsg = 0; /* default, "you can move again" */
            }
        } else if (ap_Upolyd() && (ap_is_vampire(A.invent.youmonst_data())
                                   || ap_is_vampshifter({ cham: game.u?.mcham }))) {
            await A.display.pline("You don't have a reflection.");
        } else if (u.umonnum === PM_UMBER_HULK && ap_Upolyd()) {
            await A.display.pline("Huh?  That doesn't look like you!");
            await ap_make_confused(ap_prop('Confusion') + d(3, 4), false);
        } else if (ap_Hallucination()) {
            await A.display.pline(`You ${look_str_fmt.replace('%s', A.do_name.hcolor(null))}`);
        } else if (ap_prop('Sick') > 0) {
            await A.display.pline(`You ${look_str_fmt.replace('%s', 'peaked')}`);
        } else if ((u.uhs | 0) >= WEAK_A) {
            await A.display.pline(`You ${look_str_fmt.replace('%s', 'undernourished')}`);
        } else if (ap_Upolyd()) {
            await A.display.pline(`You look like ${
                an(A.makemon.monster_by_pmidx(u.umonnum)?.name || c_something)}.`);
        } else {
            await A.display.pline(`You look as ${uvisage} as ever.`);
        }
        return ECMD_TIME;
    }
    if (u.uswallow) {
        if (useeit)
            await A.display.pline(`You reflect ${
                s_suffix(A.do_name.mon_nam(u.ustuck))} ${await ap_mbodypart(u.ustuck, STOMACH)}.`);
        return ECMD_TIME;
    }
    if (ap_Underwater()) {
        if (useeit)
            await A.display.pline(`You ${ap_Hallucination()
                ? 'give the fish a chance to fix their makeup'
                : 'reflect the murky water'}.`);
        return ECMD_TIME;
    }
    if (u.dz) {
        if (useeit)
            await A.display.pline(`You reflect the ${
                (u.dz > 0) ? surface_word(u.ux, u.uy) : ceiling(u.ux, u.uy)}.`);
        return ECMD_TIME;
    }

    // C ref: zap.c bhit(u.dx, u.dy, COLNO, INVIS_BEAM, 0, 0, &obj).
    const mtmp = await ap_bhit_beam(u.dx, u.dy, COLNO_A, obj, false);
    if (!mtmp || !ap_haseyes(mtmp.data) || game.notonhead)
        return ECMD_TIME;

    /* couldsee(mtmp->mx, mtmp->my) is implied by the fact that bhit()
       targeted it, so we can ignore possibility of X-ray vision */
    const vis = A.uhitm.canspotmon(mtmp) && cansee_mon_ap(mtmp);
    const SEENMON = MONSEEN_NORMAL | MONSEEN_SEEINVIS | MONSEEN_INFRAVIS;
    const how_seen = vis ? await ap_howmonseen(mtmp) : 0;
    /* whether monster is able to use its vision-based capabilities */
    const monable = !mtmp.mcan && (!mtmp.minvis || ap_perceives(mtmp.data));
    const mlet = mtmp.data?.mcls;

    if (mtmp.msleeping) {
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} is too tired to look at your ${mirror}.`);
    } else if (!mtmp.mcansee) {
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} can't see anything right now.`);
    } else if (invis_mirror && !ap_perceives(mtmp.data)) {
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} fails to notice your ${mirror}.`);
        /* infravision doesn't produce an image in the mirror */
    } else if ((how_seen & SEENMON) === MONSEEN_INFRAVIS) {
        if (vis) /* (redundant) */
            await A.display.pline(`${A.do_name.monverbself(mtmp,
                A.do_name.Monnam(mtmp), 'are', 'too far away to see')} in the dark.`);
        /* some monsters do special things */
    } else if (mlet === S_VAMPIRE || mlet === S_GHOST || ap_is_vampshifter(mtmp)) {
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} doesn't have a reflection.`);
    } else if (monable && mtmp.data === A.makemon.monster_by_pmidx(PM_MEDUSA)) {
        if (await A.muse.mon_reflects(mtmp, 'The gaze is reflected away by %s %s!'))
            return ECMD_TIME;
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} is turned to stone!`);
        game.stoned = true;
        await A.uhitm.killed(mtmp);
    } else if (monable && mtmp.data === A.makemon.monster_by_pmidx(PM_FLOATING_EYE)) {
        let tmp = d(mtmp.m_lev | 0,
                    (A.monattk.mattk_of(mtmp.data)[0]?.damd | 0));
        if (!rn2(4))
            tmp = 120;
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} is frozen by its reflection.`);
        else
            await A.display.You_hear(`${c_something} stop moving.`);
        ap_paralyze_monst(mtmp, (mtmp.mfrozen | 0) + tmp);
    } else if (monable && mtmp.data === A.makemon.monster_by_pmidx(PM_UMBER_HULK)) {
        if (vis)
            await A.display.pline(`${A.do_name.Monnam(mtmp)} confuses itself!`);
        mtmp.mconf = 1;
    } else if (monable && (mlet === S_NYMPH
                           || mtmp.data === A.makemon.monster_by_pmidx(PM_AMOROUS_DEMON))) {
        if (vis) {
            await A.display.pline(`${A.do_name.monverbself(mtmp,
                A.do_name.Monnam(mtmp), 'admire', null)} in your ${mirror}.`);
            await A.display.pline(`${ap_upstart(A.do_name.mhe(mtmp))} takes it!`);
        } else {
            await A.display.pline(`It steals your ${mirror}!`);
        }
        A.invent.setnotworn(obj); /* in case mirror was wielded */
        A.invent.freeinv(obj);
        A.makemon.mpickobj(mtmp, obj);
        if (!await A.teleport.tele_restrict(mtmp))
            await A.teleport.rloc(mtmp, RLOC_MSG_A);
    } else if (!ap_is_unicorn(mtmp.data) && !ap_humanoid(mtmp.data)
               && !ap_is_demon(mtmp.data)
               && (!mtmp.minvis || ap_perceives(mtmp.data)) && rn2(5)) {
        let do_react = true;

        if (mtmp.mfrozen) {
            if (vis)
                await A.display.pline(`You discern no obvious reaction from ${
                    A.do_name.mon_nam(mtmp)}.`);
            else
                await A.display.You_feel('a bit silly gesturing the mirror in that direction.');
            do_react = false;
        }
        if (do_react) {
            if (vis)
                await A.display.pline(`${A.do_name.Monnam(mtmp)} is frightened by its reflection.`);
            await (await import('./monmove.js')).monflee(mtmp, d(2, 4), false, false);
        }
    } else if (!A.vision.Blind()) {
        if (mtmp.minvis && !ap_See_invisible()) {
            /* nothing */
        } else if ((mtmp.minvis && !ap_perceives(mtmp.data))
                   /* redundant: can't get here if these are true */
                   || !ap_haseyes(mtmp.data) || game.notonhead || !mtmp.mcansee) {
            await A.display.pline(`${A.do_name.Monnam(mtmp)} doesn't seem to notice ${
                A.do_name.mhis(mtmp)} reflection.`);
        } else {
            await A.display.pline(`${A.do_name.Monnam(mtmp)} ignores ${
                A.do_name.mhis(mtmp)} reflection.`);
        }
    }
    return ECMD_TIME;
}

// C ref: mhitm_ad.c paralyze_monst(mon, amt) — js/mhitm_ad.js exports the same body.
function ap_paralyze_monst(mon, amt) {
    mon.mcanmove = 0;
    mon.mfrozen = Math.min(amt | 0, 127);
    mon.meating = 0; /* terminate any meal-in-progress */
    mon.mstrategy = (mon.mstrategy | 0) & ~0x20000000 /* STRAT_WAITFORU */;
}
// C ref: invent.c setnotworn(obj) — js/invent.js's copy is private.

// C ref: include/timeout.h TIMER_OBJECT / FIG_TRANSFORM, include/trap.h
// TT_BURIEDBALL (verified against js/const.js's own values).
const TIMER_OBJECT_A = 3, FIG_TRANSFORM_A = 6, TT_BURIEDBALL_A = 6;
// C ref: include/mkroom.h SHOPBASE.
const SHOPBASE_A = 14;
// C ref: timeout.c start_timer/stop_timer — the live object-timer queue is
// js/mkobj.js's (run by run_object_timers()); both are RNG-free (the CALLER
// rolls the delay).
async function ap_start_timer(when, _kind, action, obj) {
    const { start_object_timer } = await import('./mkobj.js');
    return start_object_timer(when, action, obj);
}
async function ap_stop_timer(action, obj) {
    const { stop_object_timer } = await import('./mkobj.js');
    return stop_object_timer(obj, action);
}

// C ref: apply.c:1201 use_bell(&obj) — `optr` is C's `struct obj **`, modelled
// as a one-field box { obj } so the callee can clear the caller's reference the
// way `*optr = 0` does.  RNG, in order: rn2(4) for the cursed nymph summon,
// obj_resists(obj, 93, 100) (which itself draws rn2(100)), then rn2(3) for the
// nymph's parting gift and rnd(2) for its nomul().
export async function use_bell(optr) {
    const A = await ap_load();
    const obj = optr.obj;
    const u = game.u;
    let wakem = false, learno = false;
    const ordinary = (obj.otyp !== BELL_OF_OPENING || !obj.spe);
    const invoking = (obj.otyp === BELL_OF_OPENING
                      && invocation_pos(u.ux, u.uy)
                      && !ap_On_stairs(u.ux, u.uy));

    ap_Hero_playnotes(ap_obj_to_instr(obj), 'C', 100);
    await A.display.pline(`You ring ${ap_the(A.invent.xname(obj))}.`);

    if (ap_Underwater() || (u.uswallow && ordinary)) {
        await A.display.pline('But the sound is muffled.');

    } else if (invoking && ordinary) {
        /* needs to be recharged... */
        await A.display.pline('But it makes no sound.');
        learno = true; /* help player figure out why */

    } else if (ordinary) {
        let mtmp = null;
        if (obj.cursed && !rn2(4)
            /* note: once any of them are gone, we stop all of them */
            && !(((game.mvitals?.[PM_WOOD_NYMPH]?.mvflags | 0) & G_GONE_A))
            && !(((game.mvitals?.[PM_WATER_NYMPH]?.mvflags | 0) & G_GONE_A))
            && !(((game.mvitals?.[PM_MOUNTAIN_NYMPH]?.mvflags | 0) & G_GONE_A))
            && (mtmp = A.makemon.makemon(A.makemon.mkclass(S_NYMPH, 0),
                                         u.ux, u.uy,
                                         NO_MINVENT_A | MM_NOMSG_A)) != null) {
            await A.display.pline(`You summon ${A.do_name.a_monnam(mtmp)}!`);
            if (!A.zap.obj_resists(obj, 93, 100)) {
                await A.display.pline(`${A.invent.Tobjnam(obj, 'have')} shattered!`);
                A.invent.useup(obj);
                optr.obj = null;
            } else {
                switch (rn2(3)) {
                default:
                    break;
                case 1:
                    await A.muse.mon_adjust_speed(mtmp, 2, null);
                    break;
                case 2: /* no explanation; it just happens... */
                    game.nomovemsg = '';
                    game.multi_reason = null;
                    A.hackmod.nomul(-rnd(2));
                    break;
                }
            }
        }
        wakem = true;

    } else {
        /* charged Bell of Opening */
        await A.invent.consume_obj_charge(obj, true);

        if (u.uswallow) {
            if (!obj.cursed)
                await ap_openit();
            else
                await A.display.pline(nothing_happens);

        } else if (obj.cursed) {
            const mm = { x: u.ux, y: u.uy };
            await ap_mkundead(mm, false, NO_MINVENT_A);
            wakem = true;

        } else if (invoking) {
            await A.display.pline(`${A.invent.Tobjnam(obj, 'issue')} an unsettling shrill sound...`);
            obj.age = game.moves;
            learno = true;
            wakem = true;

        } else if (obj.blessed) {
            let res = 0;

            if (u.uchain) {
                const { unpunish } = await import('./read.js');
                unpunish();
                res = 1;
            } else if (u.utrap && u.utraptype === TT_BURIEDBALL_A) {
                await ap_buried_ball_to_freedom();
                res = 1;
            }
            res += await ap_openit();
            switch (res) {
            case 0:
                await A.display.pline(nothing_happens);
                break;
            case 1:
                await A.display.pline(`${c_Something} opens...`);
                learno = true;
                break;
            default:
                await A.display.pline('Things open around you...');
                learno = true;
                break;
            }

        } else { /* uncursed */
            if (await A.detect.findit() !== 0)
                learno = true;
            else
                await A.display.pline(nothing_happens);
        }

    } /* charged BofO */

    if (learno) {
        A.invent.makeknown(BELL_OF_OPENING);
        obj.known = 1;
    }
    if (wakem)
        await A.cmd.wake_nearby(true);
}

// C ref: stairs.c On_stairs(x, y); invocation_pos() is shared from trap.js.
function ap_On_stairs(x, y) {
    /* C: On_stairs(x, y) == stairway_at(x, y) != NULL (js/display.js) */
    return !!_ap.display.stairway_at(x, y);
}
// C ref: dig.c buried_ball_to_freedom().
async function ap_buried_ball_to_freedom() {
    const { buried_ball_to_freedom } = await import('./dig.js');
    await buried_ball_to_freedom();
}

// C ref: apply.c:1318 use_candelabrum(obj).  RNG-free.
export async function use_candelabrum(obj) {
    const A = await ap_load();
    const u = game.u;
    const s = (obj.spe !== 1) ? 'candles' : 'candle';

    if (obj.lamplit) {
        await A.display.pline(`You snuff the ${s}.`);
        await end_burn(obj, true);
        return;
    }
    if ((obj.spe | 0) <= 0) {
        await A.display.pline(`This ${A.invent.xname(obj)} has no ${s}.`);
        /* only output tip if candles are in inventory */
        let otmp = null;
        for (const o of ap_invent())
            if (ap_Is_candle(o)) { otmp = o; break; }
        if (otmp)
            await A.display.pline(`To attach candles, apply them instead of the ${
                A.invent.xname(obj)}.`);
        return;
    }
    if (ap_Underwater()) {
        await A.display.pline('You cannot make fire under water.');
        return;
    }
    if (u.uswallow || obj.cursed) {
        if (!A.vision.Blind())
            await A.display.pline(`The ${s} ${ap_vtense(s, 'flicker')} for a moment, then ${
                ap_vtense(s, 'die')}.`);
        return;
    }
    if (obj.spe < 7) {
        await A.display.pline(`There ${ap_vtense(s, 'are')} only ${obj.spe} ${s} in ${
            ap_the(A.invent.xname(obj))}.`);
        if (!A.vision.Blind())
            await A.display.pline(`${obj.spe === 1 ? 'It is' : 'They are'} lit.  ${
                A.invent.Tobjnam(obj, 'shine')} dimly.`);
    } else {
        await A.display.pline(`${ap_The(A.invent.xname(obj))}'s ${s} burn${
            A.vision.Blind() ? '.' : ' brightly!'}`);
    }
    if (!invocation_pos(u.ux, u.uy) || ap_On_stairs(u.ux, u.uy)) {
        await A.display.pline(`The ${s} ${ap_vtense(s, 'are')} being rapidly consumed!`);
        /* this used to be obj->age /= 2, rounding down; an age of
           1 would yield 0, confusing begin_burn() ... round up instead */
        obj.age = Math.trunc(((obj.age | 0) + 1) / 2);
        if (obj.age === 0)
            obj.age = 1; /* impossible("Candelabrum with candles but no fuel?") */
    } else {
        if (obj.spe === 7) {
            if (A.vision.Blind())
                await A.display.pline(`${A.invent.Tobjnam(obj, 'radiate')} a strange warmth!`);
            else
                await A.display.pline(`${A.invent.Tobjnam(obj, 'glow')} with a strange light!`);
        }
        obj.known = 1;
    }
    await begin_burn(obj, false);
}

// C ref: apply.c:1386 use_candle(&obj) — attach candles to the Candelabrum, or
// fall through to use_lamp() when there is none (or it is already full).
// RNG-free.  `optr` is C's `struct obj **` (see use_bell above).
export async function use_candle(optr) {
    const A = await ap_load();
    let obj = optr.obj;
    const u = game.u;
    let s = (Number(obj.quan) !== 1) ? 'candles' : 'candle';

    if (u.uswallow) {
        await A.display.pline(`You ${no_elbow_room}`);
        return;
    }

    /* obj is the candle; otmp is the candelabrum */
    const otmp = A.invent.carrying(CANDELABRUM_OF_INVOCATION);
    if (!otmp || otmp.spe === 7) {
        await use_lamp(obj);
        return;
    }

    // C ref: apply.c:1408-1415, reserve the minimal candelabrum suffix while
    // shortening the candle name, then format the candelabrum in the space left.
    const { safe_qbuf } = await import('./pickup.js');
    const { thesimpleoname } = await import('./objnam.js');
    const suffix = ` to\x1b${thesimpleoname(otmp)}?`;
    const prefix = safe_qbuf('Attach ', suffix, obj,
        A.invent.yname, thesimpleoname, s).replace(/ to\x1b.*$/, ' to ');
    const qbuf = safe_qbuf(prefix, '?', otmp,
        A.invent.yname, thesimpleoname, 'it');
    if (await A.display.y_n(qbuf) === 'n') {
        await use_lamp(obj);
        return;
    } else {
        if (Number(otmp.spe) + Number(obj.quan) > 7) {
            obj = A.invent.splitobj(obj, 7 - Number(otmp.spe));
            /* avoid a grammatical error if obj->quan gets reduced to 1 */
            s = (Number(obj.quan) !== 1) ? 'candles' : 'candle';
        } else {
            optr.obj = null;
        }

        /* The candle's age field doesn't correctly reflect the amount of fuel
           in it while it's lit ... end the burn temporarily while attaching. */
        const was_lamplit = obj.lamplit;
        if (was_lamplit)
            await end_burn(obj, true);

        await A.display.pline(`You attach ${obj.quan}${
            !otmp.spe ? '' : ' more'} ${s} to ${ap_the(A.invent.xname(otmp))}.`);
        if (!otmp.spe || otmp.age > obj.age)
            otmp.age = obj.age;
        otmp.spe = (otmp.spe | 0) + Number(obj.quan);
        if (otmp.lamplit && !was_lamplit)
            await A.display.pline(`The new ${s} magically ${ap_vtense(s, 'ignite')}!`);
        else if (!otmp.lamplit && was_lamplit)
            await A.display.pline(`${(Number(obj.quan) > 1) ? 'They go' : 'It goes'} out.`);
        if (obj.unpaid) {
            const ithem = (Number(obj.quan) > 1) ? 'them' : 'it';
            await A.display.pline(`"You ${otmp.lamplit ? 'burn' : 'use'} ${
                ithem}, you bought ${ithem}!"`);
        }
        if (Number(obj.quan) < 7 && otmp.spe === 7)
            await A.display.pline(`${ap_The(A.invent.xname(otmp))} now has seven${
                otmp.lamplit ? ' lit' : ''} candles attached.`);
        /* candelabrum's light range might increase */
        if (otmp.lamplit)
            await A.lightsrc.obj_merge_light_sources(otmp, otmp);
        /* candles are now gone */
        A.invent.useupall(obj);
        /* candelabrum's weight is changing */
        otmp.owt = weight(otmp);
        A.invent.update_inventory();
    }
}

// C ref: apply.c:1471 snuff_candle(otmp) — call in drop, throw, put in box, etc.
// Returns TRUE if a candle/candelabrum flame was extinguished.  RNG-free.
export async function snuff_candle(otmp) {
    const A = await ap_load();
    const candle = ap_Is_candle(otmp);

    if ((candle || otmp.otyp === CANDELABRUM_OF_INVOCATION) && otmp.lamplit) {
        const many = candle ? (Number(otmp.quan) > 1) : ((otmp.spe | 0) > 1);
        // C ref: apply.c:1481 — the message is shown when the object is in a
        // monster's pack and its square is visible, or (any other `where`) when
        // the hero is not blind.  js/light.js's get_obj_location() is private,
        // so read the object's own ox/oy, which it keeps in sync.
        const loc_ = A.lightsrc.get_obj_location(otmp, 0) || { x: 0, y: 0 };
        const visible = (otmp.where === OBJ_MINVENT)
            ? A.vision.cansee(loc_.x | 0, loc_.y | 0) : !A.vision.Blind();
        if (visible)
            await A.display.pline(`${await ap_Shk_Your(otmp)}${
                candle ? '' : "candelabrum's "}candle${many ? "s'" : "'s"} flame${
                many ? 's are' : ' is'} extinguished.`);
        await end_burn(otmp, true);
        return true;
    }
    return false;
}

// C ref: apply.c:1496 snuff_lit(obj) — a lit lamp/lantern/oil potion hit by
// water, put into a container, or swallowed.  RNG-free.
export async function snuff_lit(obj) {
    const A = await ap_load();

    if (obj.lamplit) {
        if (obj.otyp === OIL_LAMP || obj.otyp === MAGIC_LAMP
            || obj.otyp === BRASS_LANTERN || obj.otyp === POT_OIL) {
            const loc_ = A.lightsrc.get_obj_location(obj, 0) || { x: 0, y: 0 };
            const visible = (obj.where === OBJ_MINVENT)
                ? A.vision.cansee(loc_.x | 0, loc_.y | 0) : !A.vision.Blind();
            if (visible)
                await A.display.pline(`${await ap_Yname2(obj)} ${
                    A.invent.otense(obj, 'go')} out!`);
            await end_burn(obj, true);
            return true;
        }
        if (await snuff_candle(obj))
            return true;
    }
    return false;
}

// C ref: apply.c splash_lit(obj) — a lit light source hit by water.  A lit
// brass lantern is only snuffed when submerged (or carried off by a monster):
// otherwise it just crackles/flickers.  RNG-free.
export async function splash_lit(obj) {
    const A = await ap_load();
    const u = game.u;
    let dunk = false;

    if (obj.lamplit && obj.otyp === BRASS_LANTERN) {
        let useeit = false, uhearit = false, snuff = true;

        if (obj.where === OBJ_INVENT) {
            useeit = !A.vision.Blind();
            uhearit = !Deaf();
            /* underwater light sources aren't allowed but if hero is just
               entering water, Underwater won't be set yet */
            dunk = !!is_pool(u.ux, u.uy)
                && ((!A.trap.Levitation_fu() && !A.trap.Flying_fu() && !A.trap.Wwalking_fu())
                    || ap_Is_waterlevel());
            snuff = false;
        } else if (obj.where === OBJ_MINVENT && obj.ocarry
                   && (await import('./monflags_data.js')).humanoid(obj.ocarry.data)) {
            const mtmp = obj.ocarry;
            const x = mtmp.mx, y = mtmp.my;
            useeit = A.vision.cansee(x, y);
            uhearit = A.vision.couldsee(x, y) && ap_distu(x, y) < 5 * 5;
            const mf = await import('./monflags_data.js');
            dunk = !!is_pool(x, y)
                && ((!mf.is_flyer_flag(mtmp.data) && mtmp.data?.mcls !== S_EYE
                     && mtmp.data?.mcls !== S_LIGHT)
                    || ap_Is_waterlevel());
            snuff = false;
        }

        if (useeit || uhearit)
            await A.display.pline(`${await ap_Yname2(obj)} ${uhearit ? 'crackles' : ''}${
                (uhearit && useeit) ? ' and ' : ''}${useeit ? 'flickers' : ''}.`);
        if (!dunk && !snuff)
            return false;
    }

    const result = await snuff_lit(obj);

    /* this is simpler when we wait until after lantern has been snuffed */
    if (dunk) {
        /* drain some of the battery but don't short it out entirely */
        obj.age -= (obj.age > 200) ? 100 : Math.trunc(obj.age / 2);
    }
    return result;
}

// C ref: apply.c:1627 use_lamp(obj) — light a lamp or candle.  RNG: the cursed
// rn2(2) failure roll, then (lamps only) rn2(3) for the oil spill and d(2,10)
// for how slippery it leaves the hero.
export async function use_lamp(obj) {
    const A = await ap_load();
    const u = game.u;
    const lamp = (obj.otyp === OIL_LAMP || obj.otyp === MAGIC_LAMP) ? 'lamp'
        : (obj.otyp === BRASS_LANTERN) ? 'lantern' : null;

    /* When blind, lamps' and candles' on/off state can be distinguished by
       heat.  For brass lantern assume there is an on/off switch that can be
       felt. */
    if (obj.lamplit) {
        if (lamp) /* lamp or lantern */
            await A.display.pline(`${await ap_Shk_Your(obj)}${lamp} is now off.`);
        else
            await A.display.pline(`You snuff out ${A.invent.yname(obj)}.`);
        await end_burn(obj, true);
        return;
    }
    if (ap_Underwater()) {
        await A.display.pline(`${!ap_Is_candle(obj) ? 'This is not a diving lamp'
            : "Sorry, fire and water don't mix"}.`);
        return;
    }
    /* magic lamps with an spe == 0 (wished for) cannot be lit */
    if ((!ap_Is_candle(obj) && obj.age === 0)
        || (obj.otyp === MAGIC_LAMP && obj.spe === 0)) {
        if (obj.otyp === BRASS_LANTERN) {
            if (!A.vision.Blind())
                await A.display.pline('Your lantern is out of power.');
            else
                await A.display.pline(nothing_seems_to_happen);
        } else {
            await A.display.pline(`This ${A.invent.xname(obj)} has no oil.`);
        }
        return;
    }
    if (obj.cursed && !rn2(2)) {
        if ((obj.otyp === OIL_LAMP || obj.otyp === MAGIC_LAMP) && !rn2(3)) {
            await A.display.pline(`The lamp spills and covers your ${
                A.do_wear.fingers_or_gloves(true)} with oil.`);
            await A.potion.make_glib(ap_prop('Glib') + d(2, 10));
        } else if (!A.vision.Blind()) {
            await A.display.pline(`${A.invent.Tobjnam(obj, 'flicker')} for a moment, then ${
                A.invent.otense(obj, 'die')}.`);
        } else {
            await A.display.pline(nothing_seems_to_happen);
        }
    } else {
        if (lamp) { /* lamp or lantern */
            await (await import('./shk.js')).check_unpaid(obj);
            await A.display.pline(`${await ap_Shk_Your(obj)}${lamp} is now on.`);
        } else { /* candle(s) */
            await A.display.pline(`${s_suffix(await ap_Yname2(obj))} flame${
                plur(obj.quan)} ${A.invent.otense(obj, 'burn')}${
                A.vision.Blind() ? '.' : ' brightly!'}`);
            if (obj.unpaid && A.shk.costly_spot(u.ux, u.uy)
                && obj.age === 20 * base_oc_cost(obj.otyp)) {
                const ithem = (Number(obj.quan) > 1) ? 'them' : 'it';
                await A.display.pline(`"You burn ${ithem}, you bought ${ithem}!"`);
                await A.shk.bill_dummy_object(obj);
            }
        }
        await begin_burn(obj, false);
    }
}


// C ref: apply.c:1702 light_cocktail(&obj) — apply a potion of oil.  RNG-free.
// `optr` is C's `struct obj **` (see use_bell above).
export async function light_cocktail(optr) {
    const A = await ap_load();
    let obj = optr.obj; /* obj is a potion of oil */
    const u = game.u;

    if (u.uswallow) {
        await A.display.pline(`You ${no_elbow_room}`);
        return;
    }

    if (obj.lamplit) {
        await A.display.pline('You snuff the lit potion.');
        await end_burn(obj, true);
        /* Free & add to re-merge potion.  This averages the age of the
           potions ... don't do that unless obj is not worn. */
        if (!obj.owornmask) {
            A.invent.freeinv(obj);
            optr.obj = A.invent.addinv(obj);
        }
        return;
    } else if (ap_Underwater()) {
        await A.display.pline('There is not enough oxygen to sustain a fire.');
        return;
    }

    const split1off = (Number(obj.quan) > 1);
    if (split1off)
        obj = A.invent.splitobj(obj, 1);

    await A.display.pline(`You light ${await ap_shk_your(obj)}potion.${
        A.vision.Blind() ? '' : '  It gives off a dim light.'}`);

    if (obj.unpaid && A.shk.costly_spot(u.ux, u.uy)) {
        /* Normally we shouldn't both partially and fully charge for an item,
           but (Yendorian Fuel) Taxes are inevitable... */
        await A.shk.check_unpaid(obj);
        await A.display.pline(`"That's in addition to the cost of the potion, of course."`);
        await A.shk.bill_dummy_object(obj);
    }
    A.invent.makeknown(obj.otyp);

    await begin_burn(obj, false); /* after shop billing */
    if (split1off) {
        A.invent.obj_extract_self(obj); /* free from inv */
        obj.nomerge = 1;
        obj = await A.invent.hold_another_object(obj, 'You drop %s!',
                                                 A.invent.obj_doname(obj), null);
        if (obj)
            obj.nomerge = 0;
    }
    optr.obj = obj;
}

// C ref: apply.c:1966 display_jump_positions(on_off) — hilite every square the
// hero could jump to.  The getpos_hilitefunc; RNG-free.
export async function display_jump_positions(on_off) {
    await ap_load(); /* ap_get_valid_jump_position() reads hack.js through it */
    const { goodpos_tmp_at_begin, goodpos_tmp_at, goodpos_tmp_at_end } = await import('./getpos.js');
    if (on_off) {
        /* on */
        goodpos_tmp_at_begin();
        for (let dx = -4; dx <= 4; dx++)
            for (let dy = -4; dy <= 4; dy++) {
                const x = dx + game.u.ux, y = dy + game.u.uy;
                if (ap_get_valid_jump_position(x, y) && !ap_u_at(x, y))
                    goodpos_tmp_at(x, y);
            }
    } else {
        /* off */
        goodpos_tmp_at_end();
    }
}

// C ref: apply.c:1958 get_valid_jump_position(x, y) — already ported in
// js/hack.js (exported there); this thin wrapper only exists so
// display_jump_positions() above can stay sync.  It answers FALSE until the
// hack.js module has been loaded by something else, which is exactly when the
// unwired display loop above can never run anyway.
function ap_get_valid_jump_position(x, y) {
    const H = _ap?.hackmod;
    return H && typeof H.get_valid_jump_position === 'function'
        ? H.get_valid_jump_position(x, y) : false;
}

// C ref: apply.c:2166 tinnable(corpse).  RNG-free.
export function tinnable(corpse) {
    if (corpse.oeaten) return 0;
    const mptr = _ap?.makemon?.monster_by_pmidx(corpse.corpsenm);
    if (!mptr || !mptr.cnutrit) return 0;
    return 1;
}

// C ref: apply.c:2176 use_tinning_kit(obj).  RNG comes from mksobj() (the new
// tin's o_id / erosion rolls) and from revive_corpse() on the Rider arm; the
// tinning itself draws nothing.
export async function use_tinning_kit(obj) {
    const A = await ap_load();
    const u = game.u;

    /* This takes only 1 move.  If this is to be changed to take many moves,
     * we've got to deal with decaying corpses... */
    if ((obj.spe | 0) <= 0) {
        await A.display.pline('You seem to be out of tins.');
        return;
    }
    const { floorfood } = await import('./eat.js');
    const corpse = await floorfood('tin', 2);
    if (!corpse)
        return;
    if (corpse.oeaten) {
        await A.display.pline(`You cannot tin ${c_something} which is partly eaten.`);
        return;
    }
    const mptr = A.makemon.monster_by_pmidx(corpse.corpsenm);
    if (A.invent.touch_petrifies(corpse.corpsenm)
        && !Stone_resistance_hero() && !game.uarmg) {
        const { cxname } = await import('./objnam.js');
        const corpse_name = an(cxname(corpse));
        let kbuf = '';
        if (ap_poly_when_stoned(A.invent.youmonst_data())) {
            await A.display.pline(`You tin ${corpse_name} without wearing gloves.`);
        } else {
            await A.display.pline(`Tinning ${corpse_name} without wearing gloves is a fatal mistake...`);
            kbuf = `trying to tin ${corpse_name} without gloves`;
        }
        await (await import('./polyself.js')).instapetrify(kbuf);
    }
    if (ap_is_rider(mptr)) {
        if (await ap_revive_corpse(corpse))
            await A.display.pline('"Yes...  But War does not preserve its enemies..."');
        else
            await A.display.pline('The corpse evades your grasp.');
        return;
    }
    if ((mptr?.cnutrit | 0) === 0) {
        await A.display.pline("That's too insubstantial to tin.");
        return;
    }
    await A.invent.consume_obj_charge(obj, true);

    const can = mksobj(TIN_OTYP, false, false);
    if (can) {
        const you_buy_it = 'You tin it, you bought it!';
        can.corpsenm = corpse.corpsenm;
        can.cursed = obj.cursed;
        can.blessed = obj.blessed;
        can.owt = weight(can);
        can.known = 1;
        /* Mark tinned tins. No spinach allowed... */
        A.eat.set_tin_variety(can, HOMEMADE_TIN_A);
        if (ap_carried(corpse)) {
            if (corpse.unpaid)
                await A.display.pline(`"${you_buy_it}"`);
            A.invent.useup(corpse);
        } else {
            if (A.shk.costly_spot(corpse.ox, corpse.oy) && !corpse.no_charge)
                await A.display.pline(`"${you_buy_it}"`);
            await A.invent.useupf(corpse, 1);
        }
        await A.invent.hold_another_object(
            can, 'You make, but cannot pick up, %s.', A.invent.obj_doname(can), null);
    }
    void u;
}

// C ref: polyself.c poly_when_stoned(ptr) / mondata.h is_rider(ptr) /
// potion.c instapetrify(kptr).  js/muse.js and js/mhitm.js keep private copies
// of the first two; instapetrify() is a stub in js/invent.js too.
function ap_poly_when_stoned(ptr) {
    /* C: (ptr->mlet == S_GOLEM && ptr != &mons[PM_FLESH_GOLEM]
           && ptr != &mons[PM_STONE_GOLEM]) */
    return ptr?.mcls === 55 /* S_GOLEM */
        && ptr?.name !== 'flesh golem' && ptr?.name !== 'stone golem';
}
const AP_RIDER_NAMES = new Set(['Death', 'Pestilence', 'Famine']);
function ap_is_rider(ptr) { return AP_RIDER_NAMES.has(ptr?.name); }

// C ref: apply.c:2258 use_unicorn_horn(&obj).  RNG, in C's order:
//   cursed horn:  rn1(90, 10) for lcount FIRST, then rn2(13) picks the
//                 malfunction (`rn2(13) / 2`, so case 6 is half as likely), and
//                 case 0 may draw a further rn1(ACURR(A_CON), 20).
//   good horn:    shuffle_int_array() over the collected troubles (its rn2()s),
//                 then `rn2(d(2, blessed ? 4 : 2))` — d() is evaluated BEFORE
//                 the rn2, so the two dice come first.
// `optr` may be null (C: the prayer/quaff callers pass 0 for "no horn").
export async function use_unicorn_horn(optr) {
    const A = await ap_load();
    const PROP_COUNT = 7;
    const obj = optr ? optr.obj : null;

    if (obj && obj.cursed) {
        const lcount = rn1(90, 10);

        switch (Math.trunc(rn2(13) / 2)) { /* case 6 is half as likely */
        case 0:
            await ap_make_sick(ap_prop('Sick') ? Math.trunc(ap_prop('Sick') / 3) + 1
                                         : rn1(A.attrib.acurr_eff(A_CON_A), 20),
                         A.invent.xname(obj), true, SICK_NONVOMITABLE_A);
            break;
        case 1:
            await ap_make_blinded((game.u?.blinded | 0) + lcount, true);
            break;
        case 2:
            if (!ap_Confusion())
                await A.display.pline(`You suddenly feel ${
                    ap_Hallucination() ? 'trippy' : 'confused'}.`);
            await ap_make_confused(ap_prop('Confusion') + lcount, true);
            break;
        case 3:
            await ap_make_stunned(ap_prop('Stun') + lcount, true);
            break;
        case 4:
            if (ap_prop('Vomiting'))
                await ap_vomit();
            else
                await ap_make_vomiting(14, false);
            break;
        case 5:
            await ap_make_hallucinated(ap_prop('Hallucination') + lcount, true, 0);
            break;
        case 6:
            if (Deaf()) /* make_deaf() won't give feedback when already deaf */
                await A.display.pline(nothing_seems_to_happen);
            await ap_make_deaf(ap_prop('Deaf') + lcount, true);
            break;
        default:
            break;
        }
        return;
    }

    // C TimedTrouble excludes intrinsic source flags even when a timeout is set.
    const trouble_list = new Array(PROP_COUNT).fill(0);
    let trouble_count = 0, did_prop = 0;
    const prop_trouble = (X) => { trouble_list[trouble_count++] = X; };

    /* collect property troubles */
    if (ap_prop('Sick')) prop_trouble(P_SICK);
    if ((game.u?.blinded | 0) > ap_ucreamed()
        && !(HBlinded_hero() & ~TIMEOUT)
        && !(game.u.uswallow
             && A.monattk.attacktype_fordmg(game.u.ustuck.data, 11 /* AT_ENGL */, 11 /* AD_BLND */)))
        prop_trouble(P_BLINDED);
    if (ap_prop('Hallucination')) prop_trouble(P_HALLUC);
    if (ap_prop('Vomiting')) prop_trouble(P_VOMITING);
    if (ap_prop('Confusion')) prop_trouble(P_CONFUSION);
    if (ap_prop('Stun') && !game.u?.formprops?.Stunned) prop_trouble(P_STUNNED);
    if (ap_prop('Deaf')) prop_trouble(P_DEAF);

    if (trouble_count === 0) {
        await A.display.pline(nothing_happens);
        return;
    } else if (trouble_count > 1) {
        shuffle_int_array(trouble_list, trouble_count);
    }

    /*
     *  Chances for number of troubles to be fixed
     *               0      1      2      3      4      5      6      7
     *   blessed:  22.7%  22.7%  19.5%  15.4%  10.7%   5.7%   2.6%   0.8%
     *  uncursed:  35.4%  35.4%  22.9%   6.3%    0      0      0      0
     */
    let val_limit = rn2(d(2, (obj && obj.blessed) ? 4 : 2));
    if (val_limit > trouble_count)
        val_limit = trouble_count;

    /* fix [some of] the troubles */
    for (let val = 0; val < val_limit; val++) {
        switch (trouble_list[val]) {
        case P_SICK: await ap_make_sick(0, null, true, SICK_ALL_A); did_prop++; break;
        case P_BLINDED: await ap_make_blinded(ap_ucreamed(), true); did_prop++; break;
        case P_HALLUC: await ap_make_hallucinated(0, true, 0); did_prop++; break;
        case P_VOMITING: await ap_make_vomiting(0, true); did_prop++; break;
        case P_CONFUSION: await ap_make_confused(0, true); did_prop++; break;
        case P_STUNNED: await ap_make_stunned(0, true); did_prop++; break;
        case P_DEAF: await ap_make_deaf(0, true); did_prop++; break;
        default: break;
        }
    }

    if (did_prop) {
        game.botl = true;
    } else
        await A.display.pline(nothing_seems_to_happen);
}

// C ref: apply.c:2397 fig_transform(arg, timeout) — the FIG_TRANSFORM timer
// callback: a carried//floor figurine comes to life.  RNG: rnd(5000) when the
// spot is unusable and the timer is rescheduled, then make_familiar()'s own
// rolls.
export async function fig_transform(arg, timeout) {
    const A = await ap_load();
    const { locomotion } = await import('./monmove.js');
    const figurine = arg?.a_obj ?? arg;
    let redraw = false, suppress_see = false;

    if (!figurine)
        return; /* impossible("null figurine in fig_transform()") */

    const silent = (timeout !== game.moves); /* happened while away */
    // C: okay_spot = get_obj_location(figurine, &cc.x, &cc.y, 0).  js/light.js's
    // get_obj_location() is private, so read the object's own ox/oy (which it
    // keeps in sync) and use isok() as the "found a location" test.
    const loc0 = A.lightsrc.get_obj_location(figurine, 0);
    const cc = { x: (loc0?.x | 0), y: (loc0?.y | 0) };
    let okay_spot = !!loc0;
    if (figurine.where === OBJ_INVENT || figurine.where === OBJ_MINVENT)
        okay_spot = await ap_enexto(cc, cc.x, cc.y,
                                    A.makemon.monster_by_pmidx(figurine.corpsenm));
    if (!okay_spot || !figurine_location_checks(figurine, cc, true)) {
        /* reset the timer to try again later */
        await ap_start_timer(rnd(5000), TIMER_OBJECT_A, FIG_TRANSFORM_A, figurine);
        return;
    }

    const cansee_spot = A.vision.cansee(cc.x, cc.y);
    const mtmp = await ap_make_familiar(figurine, cc.x, cc.y, true);
    if (mtmp) {
        let and_vanish = '';
        // C: mshelter = svl.level.objects[mtmp->mx][mtmp->my] and the
        // hides_under() arm names it ("and crawl under <obj>"); this port keeps
        // a flat per-level list, so read the top object off it.
        const mshelter = ap_top_object_at(mtmp.mx, mtmp.my);
        /* [m_monnam() yields accurate mon type, overriding hallucination] */
        const monnambuf = (await import('./objnam.js')).an(
            (await import('./do_name.js')).m_monnam(mtmp));

        if ((mtmp.minvis && !ap_See_invisible())
            || (mtmp.data?.mcls === S_MIMIC && ap_M_AP_TYPE(mtmp) !== 0))
            suppress_see = true;

        if (mtmp.mundetected) {
            if (ap_hides_under(mtmp.data) && mshelter) {
                and_vanish = ` and ${locomotion(mtmp.data, 'crawl')} under ${(await import('./objnam.js')).doname_c(mshelter)}`;
            } else if (mtmp.data?.mcls === S_MIMIC || mtmp.data?.mcls === S_EEL) {
                suppress_see = true;
            } else {
                and_vanish = ' and vanish';
            }
        }

        switch (figurine.where) {
        case OBJ_INVENT:
            if (A.vision.Blind() || suppress_see)
                await A.display.You_feel(`${c_something} ${locomotion(mtmp.data, 'drop')} from your pack!`);
            else
                await A.display.You_see(`${monnambuf} ${locomotion(mtmp.data, 'drop')} out of your pack${
                    and_vanish}!`);
            break;

        case OBJ_FLOOR:
            if (cansee_spot && !silent) {
                if (suppress_see)
                    await A.display.pline(`${an(A.invent.xname(figurine))} suddenly vanishes!`);
                else
                    await A.display.You_see(`a figurine transform into ${
                        monnambuf}${and_vanish}!`);
                redraw = true; /* update figurine's map location */
            }
            break;

        case OBJ_MINVENT: {
            // C names the carrier ("<mon>'s pack" / "empty water" / "thin air");
            // canseemon(figurine->ocarry) picks between them.
            if (cansee_spot && !silent && !suppress_see) {
                const mcarry = figurine.ocarry;
                const carriedby = (mcarry && cansee_mon_ap(mcarry))
                    ? `${s_suffix(A.do_name.a_monnam(mcarry))} pack`
                    : (mcarry && is_pool(mcarry.mx, mcarry.my))
                      ? 'empty water' : 'thin air';
                await A.display.You_see(`${monnambuf} ${locomotion(mtmp.data, 'drop')} out of ${
                    carriedby}${and_vanish}!`);
            }
            break;
        }

        default: /* impossible("figurine came to life where?") */
            break;
        }
    }
    /* free figurine now */
    if (ap_carried(figurine)) {
        A.invent.useup(figurine);
    } else {
        A.invent.obj_extract_self(figurine);
        A.invent.obfree(figurine, null);
    }
    if (redraw)
        A.display.newsym(cc.x, cc.y);
}

// C ref: apply.c:2510 figurine_location_checks(obj, cc, quietly) — RNG-free.
// Sync (C's is too); the `quietly` messages route through pline lazily, so this
// port drops them when the module cache is cold.
let _fig_msg = '';
export function figurine_location_checks(obj, cc, quietly) {
    const say = (s) => { _fig_msg = quietly ? '' : s; };
    const u = game.u;

    if (ap_carried(obj) && u.uswallow) {
        say("You don't have enough room in here.");
        return false;
    }
    const x = cc ? cc.x : u.ux;
    const y = cc ? cc.y : u.uy;
    if (!ap_isok(x, y)) {
        say('You cannot put the figurine there.');
        return false;
    }
    const typ = game.level?.at(x, y)?.typ | 0;
    const mptr = _ap?.makemon?.monster_by_pmidx(obj.corpsenm);
    if (ap_IS_OBSTRUCTED(typ)
        && !(ap_passes_walls(mptr) && ap_may_passwall(x, y))) {
        say(`You cannot place a figurine in ${
            ap_IS_TREE(typ) ? 'a tree' : 'solid rock'}!`);
        return false;
    }
    if (ap_sobj_at_boulder(x, y) && !ap_passes_walls(mptr)
        && !ap_throws_rocks(mptr)) {
        say('You cannot fit the figurine on the boulder.');
        return false;
    }
    return true;
}

// C ref: hack.c may_passwall(x, y) — js/monmove.js owns the port.
function ap_may_passwall(x, y) { return _ap.monmove.may_passwall(x, y); }
// C ref: invent.c sobj_at(BOULDER, x, y) — js/invent.js exports sobj_at(), but
// this sync call site cannot await; scan the level's object list directly.
function ap_sobj_at_boulder(x, y) {
    for (const o of (game.level?.objects || []))
        if (o && o.otyp === BOULDER && o.ox === x && o.oy === y) return true;
    return false;
}

// C ref: apply.c:2543 use_figurine(&obj) — RNG comes from make_familiar().
// `optr` is C's `struct obj **` (see use_bell above).
export async function use_figurine(optr) {
    const A = await ap_load();
    const obj = optr.obj;
    const u = game.u;

    if (u.uswallow) {
        /* can't activate a figurine while swallowed */
        if (!figurine_location_checks(obj, null, false)) {
            await A.display.pline(_fig_msg);
            return ECMD_OK;
        }
    }
    const dir = await A.cmd.getdir(null);
    if (!dir) {
        game.context = game.context || {};
        game.context.move = 0;
        game.multi = 0;
        return ECMD_CANCEL;
    }
    u.dx = dir.dx; u.dy = dir.dy; u.dz = dir.dz;
    const cc = { x: u.ux + u.dx, y: u.uy + u.dy };
    /* Passing FALSE arg here will result in messages displayed */
    if (!figurine_location_checks(obj, cc, false)) {
        await A.display.pline(_fig_msg);
        return ECMD_TIME;
    }
    await A.display.pline(`You ${
        (u.dx || u.dy) ? 'set the figurine beside you'
            : (ap_Is_airlevel() || ap_Is_waterlevel()
               || is_pool(cc.x, cc.y)) ? 'release the figurine'
              : (u.dz < 0 ? 'toss the figurine into the air'
                          : 'set the figurine on the ground')} and it ${
        A.vision.Blind() ? 'supposedly ' : ''}transforms.`);
    await ap_make_familiar(obj, cc.x, cc.y, false);
    await ap_stop_timer(FIG_TRANSFORM_A, obj);
    A.invent.useup(obj);
    if (A.vision.Blind())
        A.display.map_invisible(cc.x, cc.y);
    optr.obj = null;
    return ECMD_TIME;
}

// C ref: apply.c:2584 grease_ok(obj) — the getobj() callback for what to grease.
// Note grease_ok(NULL) SUGGESTs, which is what puts the "- your hands" entry on
// the prompt.  RNG-free, and sync so it can be handed to getobj().
export function grease_ok(obj) {

    if (!obj)
        return GETOBJ_SUGGEST;

    /* note: if changing the list of ungreasable objects, also change
       special_throne_effect in sit.c */
    if (obj.oclass === COIN_CLASS)
        return GETOBJ_EXCLUDE;

    if (ap_inaccessible_equipment_quiet(obj))
        return GETOBJ_EXCLUDE_INACCESS;

    /* Possible extension: don't suggest greasing objects which are already
     * greased. */
    return GETOBJ_SUGGEST;
}

// C ref: apply.c:2603 use_grease(obj).  RNG, in order: rn2(2) for the
// cursed/fumbling slip (drawn BEFORE the getobj prompt), then rn1(6,10) when a
// cursed can smears the hero's hands or rn1(11,5) when the hero greases them
// deliberately.
export async function use_grease(obj) {
    const A = await ap_load();

    if (ap_Glib()) {
        await A.display.pline(`${A.invent.Tobjnam(obj, 'slip')} from your ${
            A.do_wear.fingers_or_gloves(false)}.`);
        await A.invent.dropx(obj);
        return ECMD_TIME;
    }

    if ((obj.spe | 0) > 0) {
        if ((obj.cursed || ap_Fumbling()) && !rn2(2)) {
            await A.invent.consume_obj_charge(obj, true);

            await A.display.pline(`${A.invent.Tobjnam(obj, 'slip')} from your ${
                A.do_wear.fingers_or_gloves(false)}.`);
            await A.invent.dropx(obj);
            return ECMD_TIME;
        }
        const otmp = await A.invent.getobj('grease', grease_ok,
                                           A.invent.GETOBJ_PROMPT);
        if (!otmp)
            return ECMD_CANCEL;
        if (await A.do_wear.inaccessible_equipment(otmp, 'grease', false))
            return ECMD_OK;
        await A.invent.consume_obj_charge(obj, true);

        const oldglib = ap_prop('Glib');
        if (otmp !== A.invent.hands_obj) {
            await A.display.pline(`You cover ${A.invent.yname(otmp)} with a thick layer of grease.`);
            otmp.greased = 1;
            if (obj.cursed && !ap_nohands(A.invent.youmonst_data())) {
                await A.potion.make_glib(oldglib + rn1(6, 10)); /* + 10..15 */
                await A.display.pline(`Some of the grease gets all over your ${
                    A.do_wear.fingers_or_gloves(true)}.`);
            }
        } else {
            await A.potion.make_glib(oldglib + rn1(11, 5)); /* + 5..15 */
            await A.display.pline(`You coat your ${
                A.do_wear.fingers_or_gloves(true)} with grease.`);
        }
    } else {
        if (obj.known)
            await A.display.pline(`${A.invent.Tobjnam(obj, 'are')} empty.`);
        else
            await A.display.pline(`${A.invent.Tobjnam(obj, 'seem')} to be empty.`);
    }
    A.invent.update_inventory();
    return ECMD_TIME;
}

// C ref: apply.c:2812 reset_trapset() — clear the pending beartrap/landmine set.
// RNG-free.  Note js/invent.js:7316 already documents the allmain.c
// reset_occupations() call site; this is the real function it names.
export function reset_trapset() {
    game.trapinfo = game.trapinfo || {};
    game.trapinfo.tobj = 0;
    game.trapinfo.force_bungle = 0;
}

// C ref: apply.c:2820 use_trap(otmp) — start arming a bear trap or land mine.
// RNG: rnl(10) for the from-the-saddle fumble chance, drawn BEFORE the y/n
// confirmation, and only when riding unskilled.
export async function use_trap(otmp) {
    const A = await ap_load();
    const u = game.u;
    let what = null;
    const levtyp = game.level?.at(u.ux, u.uy)?.typ | 0;
    const occutext = 'setting the trap';

    game.trapinfo = game.trapinfo || {};

    if (ap_nohands(A.invent.youmonst_data()))
        what = 'without hands';
    else if (ap_Stunned())
        what = 'while stunned';
    else if (u.uswallow)
        what = A.monattk.attacktype_fordmg(u.ustuck?.data, 11 /* AT_ENGL */, 26 /* AD_DGST */)
            ? 'while swallowed' : 'while engulfed';
    else if (ap_Underwater())
        what = 'underwater';
    else if (ap_Levitation())
        what = 'while levitating';
    else if (is_pool(u.ux, u.uy))
        what = 'in water';
    else if (is_lava(u.ux, u.uy))
        what = 'in lava';
    else if (ap_On_stairs(u.ux, u.uy)) {
        const stway = A.display.stairway_at(u.ux, u.uy);
        what = stway?.isladder ? 'on the ladder' : 'on the stairs';
    } else if (ap_IS_FURNITURE(levtyp) || ap_IS_OBSTRUCTED(levtyp)
             || ap_closed_door(u.ux, u.uy) || A.mkroom.t_at(u.ux, u.uy))
        what = 'here';
    else if (ap_Is_airlevel() || ap_Is_waterlevel())
        what = (levtyp === AIR_A) ? 'in midair'
            : (levtyp === CLOUD_A) ? 'in a cloud'
              : 'in this place'; /* Air/Water Plane catch-all */
    if (what) {
        await A.display.pline(`You can't set a trap ${what}!`);
        reset_trapset();
        return;
    }
    const ttyp = (otmp.otyp === LAND_MINE) ? LANDMINE_TTYP : BEAR_TRAP_TTYP;
    if (otmp === game.trapinfo.tobj
        && ap_u_at(game.trapinfo.tx, game.trapinfo.ty)) {
        await A.display.pline(`You resume setting ${await ap_shk_your(otmp)}${
            A.trap.trapname ? A.trap.trapname(ttyp, false) : 'trap'}.`);
        ap_set_occupation(set_trap, occutext, 0);
        return;
    }
    game.trapinfo.tobj = otmp;
    game.trapinfo.tx = u.ux; game.trapinfo.ty = u.uy;
    let tmp = A.attrib.acurr_eff(A_DEX_A);
    game.trapinfo.time_needed =
        (tmp > 17) ? 2 : (tmp > 12) ? 3 : (tmp > 7) ? 4 : 5;
    if (A.vision.Blind())
        game.trapinfo.time_needed *= 2;
    tmp = A.attrib.acurr_eff(A_STR_A);
    if (ttyp === BEAR_TRAP_TTYP && tmp < 18)
        game.trapinfo.time_needed += (tmp > 12) ? 1 : (tmp > 7) ? 2 : 4;
    /*[fumbling and/or confusion and/or cursed object check(s)
       should be incorporated here instead of in set_trap]*/
    if (u.usteed && A.enhance.p_skill_of(P_RIDING_A) < P_BASIC_A) {
        let chance;

        if (ap_Fumbling() || otmp.cursed)
            chance = (rnl(10) > 3);
        else
            chance = (rnl(10) > 5);
        await A.display.pline(`You aren't very skilled at reaching from ${
            A.do_name.mon_nam(u.usteed)}.`);
        const buf = `Continue your attempt to set ${
            ap_the(A.trap.trapname ? A.trap.trapname(ttyp, false) : 'trap')}?`;
        if (await A.display.y_n(buf) === 'y') {
            if (chance) {
                switch (ttyp) {
                case LANDMINE_TTYP: /* set it off */
                    game.trapinfo.time_needed = 0;
                    game.trapinfo.force_bungle = true;
                    break;
                case BEAR_TRAP_TTYP: /* drop it without arming it */
                    reset_trapset();
                    await A.display.pline(`You drop ${
                        ap_the(A.trap.trapname ? A.trap.trapname(ttyp, false) : 'trap')}!`);
                    await A.invent.dropx(otmp);
                    return;
                default:
                    break;
                }
            }
        } else {
            reset_trapset();
            return;
        }
    }
    await A.display.pline(`You begin setting ${await ap_shk_your(otmp)}${
        A.trap.trapname ? A.trap.trapname(ttyp, false) : 'trap'}.`);
    await ap_use_unpaid_trapobj(otmp, u.ux, u.uy);
    ap_set_occupation(set_trap, occutext, 0);
}

// C ref: apply.c:2915 set_trap() — the occupation routine run each turn while
// arming a beartrap or landmine.  RNG: maketrap()'s own draws, then rnl(10) for
// the cursed/fumbling bungle — SHORT-CIRCUITED behind `(otmp->cursed ||
// Fumbling)`, so a clean setter draws nothing there.
export async function set_trap() {
    const A = await ap_load();
    const u = game.u;
    game.trapinfo = game.trapinfo || {};
    const otmp = game.trapinfo.tobj;

    if (!otmp || !ap_carried(otmp)
        || !ap_u_at(game.trapinfo.tx, game.trapinfo.ty)) {
        /* trap object might have been stolen or hero teleported */
        reset_trapset();
        return 0;
    }

    if (--game.trapinfo.time_needed > 0)
        return 1; /* still busy */

    const ttyp = (otmp.otyp === LAND_MINE) ? LANDMINE_TTYP : BEAR_TRAP_TTYP;
    const ttmp = A.trap.maketrap(u.ux, u.uy, ttyp);
    if (ttmp) {
        ttmp.madeby_u = 1;
        await ap_feeltrap(ttmp);
        if (A.shkroom.in_rooms(u.ux, u.uy, SHOPBASE_A)?.length)
            await ap_add_damage(u.ux, u.uy, 0); /* schedule removal */
        if (!game.trapinfo.force_bungle)
            await A.display.pline(`You finish arming ${
                ap_the(A.trap.trapname ? A.trap.trapname(ttyp, false) : 'trap')}.`);
        if (((otmp.cursed || ap_Fumbling()) && (rnl(10) > 5))
            || game.trapinfo.force_bungle)
            await A.trap.dotrap(ttmp,
                                game.trapinfo.force_bungle ? FORCEBUNGLE_A : 0);
    } else {
        /* this shouldn't happen */
        await A.display.pline('Your trap setting attempt fails.');
    }
    A.invent.useup(otmp);
    reset_trapset();
    return 0;
}

// C ref: apply.c:3333 display_polearm_positions(on_off) — the
// getpos_hilitefunc.  RNG-free.
export async function display_polearm_positions(on_off) {
    const { goodpos_tmp_at_begin, goodpos_tmp_at, goodpos_tmp_at_end } = await import('./getpos.js');
    if (on_off) {
        /* on */
        goodpos_tmp_at_begin();
        const { min_range, max_range } = calc_pole_range();
        for (let dx = -3; dx <= 3; dx++)
            for (let dy = -3; dy <= 3; dy++) {
                const x = dx + game.u.ux, y = dy + game.u.uy;
                if (valid_polearm_position(x, y, min_range, max_range))
                    goodpos_tmp_at(x, y);
            }
    } else {
        /* off */
        goodpos_tmp_at_end();
    }
}

// C ref: apply.c:3390 could_pole_mon() — TRUE if the hero wields a polearm and
// there is at least one monster they could hit with it.  RNG-free.
export function could_pole_mon() {
    const u = game.u;
    const hitm = game.context?.polearm?.hitmon;

    if (!game.uwep || !(_ap?.invent?.is_pole?.(game.uwep)))
        return false;

    const { min_range, max_range } = calc_pole_range();

    const cc = { x: u.ux, y: u.uy };
    if (!find_poleable_mon(cc, min_range, max_range)) {
        if (hitm && !ap_DEADMONSTER(hitm) && _ap?.mon?.sensemon?.(hitm)
            && ap_mdistu(hitm) <= max_range && ap_mdistu(hitm) >= min_range)
            return true;
    } else {
        return true;
    }
    return false;
}

// C ref: apply.c:3415 snickersnee_used_dist_attk(obj) — was Snickersnee used to
// attack at distance this turn already?  RNG-free.
const ART_SNICKERSNEE_A = 19; // js/artifact.js's artilist index
export function snickersnee_used_dist_attk(obj) {
    if (obj && obj === game.uwep && obj.oartifact === ART_SNICKERSNEE_A
        && game.context?.snickersnee_turn === game.moves)
        return true;
    return false;
}

// C ref: apply.c:3606 jelly_ok(obj) — the getobj() callback for royal jelly.
export function jelly_ok(obj) {
    if (obj && obj.otyp === EGG)
        return GETOBJ_SUGGEST;
    return GETOBJ_EXCLUDE;
}

// C ref: apply.c:3615 use_royal_jelly(&obj) — rub royal jelly on an egg.
// RNG comes from splitobj()/attach_egg_hatch_timeout() (the hatch delay roll);
// use_royal_jelly itself draws nothing.  `optr` is C's `struct obj **`.
export async function use_royal_jelly(optr) {
    const A = await ap_load();
    let obj = optr.obj;
    const splitit = (Number(obj.quan) > 1);

    if (splitit)
        obj = A.invent.splitobj(obj, 1);
    /* remove from inventory so that it won't be offered as a choice
       to rub on itself */
    A.invent.freeinv(obj);

    /* right now you can rub one royal jelly on an entire stack of eggs */
    const eobj = await A.invent.getobj('rub the royal jelly on', jelly_ok,
                                       A.invent.GETOBJ_PROMPT);
    if (!eobj) {
        if (splitit) {
            A.invent.unsplitobj(obj);
            A.invent.update_inventory();
        } else {
            /* this lump was already separate; prevent merge */
            A.invent.addinv_nomerge(obj);
        }
        return ECMD_CANCEL;
    }

    await A.display.pline(`You smear royal jelly all over ${A.invent.yname(eobj)}.`);
    let useup_jelly = false;
    if (eobj.otyp !== EGG) {
        await A.display.pline(nothing_happens);
        useup_jelly = true;
    }

    if (!useup_jelly) {
        const oldcorpsenm = eobj.corpsenm;
        if (eobj.corpsenm === PM_KILLER_BEE)
            eobj.corpsenm = PM_QUEEN_BEE;

        if (obj.cursed) {
            if (eobj.timed || eobj.corpsenm !== oldcorpsenm)
                await A.display.pline(`The ${A.invent.xname(eobj)} ${
                    A.invent.otense(eobj, 'quiver')} feebly.`);
            else
                await A.display.pline(nothing_seems_to_happen);
            await ap_kill_egg(eobj);
            useup_jelly = true;
        } else {
            const was_timed = eobj.timed;
            if (eobj.corpsenm !== /*NON_PM*/ -1) {
                if (!eobj.timed)
                    await ap_attach_egg_hatch_timeout(eobj, 0);
                /* blessed royal jelly will make the hatched creature think
                   you're the parent - but has no effect if you laid the egg */
                if (obj.blessed && !eobj.spe)
                    eobj.spe = 2;
            }

            if ((eobj.timed && !was_timed) || eobj.spe === 2
                || eobj.corpsenm !== oldcorpsenm)
                await A.display.pline(`The ${A.invent.xname(eobj)} ${
                    A.invent.otense(eobj, 'quiver')} briefly.`);
            else
                await A.display.pline(nothing_seems_to_happen);
        }
    }

    /* useup_jelly: not useup() because we've already done freeinv() */
    A.invent.setnotworn(obj);
    A.invent.obfree(obj, null);
    optr.obj = null;
    return ECMD_TIME;
}

// C ref: mkobj.c kill_egg(egg) / attach_egg_hatch_timeout(egg, when) — the
// real ports live in js/timeout.js and js/mkobj.js.
async function ap_kill_egg(egg) {
    const { kill_egg } = await import('./timeout.js');
    await kill_egg(egg);
}
async function ap_attach_egg_hatch_timeout(egg, when) {
    const { attach_egg_hatch_timeout } = await import('./mkobj.js');
    await attach_egg_hatch_timeout(egg, when);
}

// C ref: apply.c:3685 grapple_range() — the hook's reach, from the wielded
// weapon's skill.  RNG-free.
export function grapple_range() {
    const typ = _ap?.enhance?.uwep_skill_type?.() ?? P_NONE_A;
    let max_range = 4;

    if (typ === P_NONE_A || (_ap?.enhance?.p_skill_of?.(typ) ?? 0) <= P_BASIC_A)
        max_range = 4;
    else if (_ap.enhance.p_skill_of(typ) === P_SKILLED)
        max_range = 5;
    else
        max_range = 8;
    return max_range;
}

// C ref: apply.c:3700 can_grapple_location(x, y).  RNG-free.
export function can_grapple_location(x, y) {
    return ap_isok(x, y) && !!_ap?.vision?.cansee?.(x, y)
        && ap_distu(x, y) <= grapple_range();
}

// C ref: apply.c:3706 display_grapple_positions(on_off) — the getpos_hilitefunc.
export async function display_grapple_positions(on_off) {
    const { goodpos_tmp_at_begin, goodpos_tmp_at, goodpos_tmp_at_end } = await import('./getpos.js');
    if (on_off) {
        /* on */
        goodpos_tmp_at_begin();
        for (let dx = -3; dx <= 3; dx++)
            for (let dy = -3; dy <= 3; dy++) {
                const x = dx + game.u.ux, y = dy + game.u.uy;
                if (can_grapple_location(x, y) && !ap_u_at(x, y))
                    goodpos_tmp_at(x, y);
            }
    } else {
        /* off */
        goodpos_tmp_at_end();
    }
}

// C ref: apply.c:3728 use_grapple(obj).  RNG, in C's order:
//   rn2(5)                 what the hook catches (the unskilled roll)
//   rn2(4)                 RE-ROLLED for a Skilled+ hero, BEFORE the menu is
//                          selected from, then rn2(20)/rn2(2) decides whether
//                          the player's menu pick overrides it
//   rnd(2)                 u_wipe_engr, gated by `tohit == 2 || !rn2(2)`
//   rn2(4) then rn2(4)     the monster arm: verysmall pull-in, then the
//                          big/strong resist roll
//   rn1(10, 10)            the "you hook yourself" damage
export async function use_grapple(obj) {
    const A = await ap_load();
    const u = game.u;
    let res = ECMD_OK;

    /* Are you allowed to use the hook? */
    if (u.uswallow) {
        await A.display.pline(not_enough_room);
        return ECMD_OK;
    }
    if (obj !== game.uwep) {
        /* "cast": grappling hook evolved from slash'em's fishing pole */
        if (await A.invent.wield_tool(obj, 'cast')) {
            // C: cmdq_add_ec(CQ_CANNED, doapply) + cmdq_add_key(invlet)
            return await reapply_after_wield(obj);
        }
        return ECMD_OK;
    }
    /* assert(obj == uwep); */

    /* Prompt for a location */
    await A.display.pline(where_to_hit);
    await A.display.flush_screen(1);
    const cc = { x: u.ux, y: u.uy };
    const picked = await A.hackmod.getpos('the spot to hit', cc.x, cc.y,
                                          can_grapple_location, true,
                                          game.flags?.verbose !== false,
                                          false, false, display_grapple_positions);
    if (!picked)
        /* ESC; uses turn iff grapnel became wielded */
        return (res | ECMD_CANCEL);
    cc.x = picked.x; cc.y = picked.y;

    /* Calculate range; unlike use_pole(), there's no minimum for range */
    const typ = A.enhance.uwep_skill_type();
    if (ap_distu(cc.x, cc.y) > grapple_range()) {
        await A.display.pline('Too far!');
        return res;
    } else if (!A.vision.cansee(cc.x, cc.y)) {
        await A.display.pline(`You ${cant_see_spot}`);
        return res;
    } else if (!A.vision.couldsee(cc.x, cc.y)) { /* Eyes of the Overworld */
        await A.display.pline(`You ${cant_reach}`);
        return res;
    }

    /* What do you want to hit? */
    let tohit = rn2(5);
    if (typ !== P_NONE_A && A.enhance.p_skill_of(typ) >= P_SKILLED) {
        // C ref: apply.c:3776 — the "Aim for what?" menu.  This port has no
        // window layer here, so select_menu() finds nothing; C's rn2(4) and the
        // override roll still have to be drawn in the same order.
        tohit = rn2(4);
        const selected = 0; /* select_menu(tmpwin, PICK_ONE, &selected) */
        if (selected > 0 && rn2(A.enhance.p_skill_of(typ) > P_SKILLED ? 20 : 2))
            tohit = selected - 1;
    }

    /* possibly scuff engraving at your feet;
       any engraving at the target location is unaffected */
    if (tohit === 2 || !rn2(2))
        await ap_u_wipe_engr(rnd(2));

    /* What did you hit? */
    switch (tohit) {
    case 0: /* Trap */
        /* FIXME -- untrap needs to deal with non-adjacent traps */
        break;
    case 1: { /* Object */
        const otmp = ap_top_object_at(cc.x, cc.y);
        if (otmp) {
            await A.display.pline(`You snag an object from the ${
                surface_word(cc.x, cc.y)}!`);
            await A.pickup.pickup_object(otmp, 1, false);
            /* If pickup fails, leave it alone */
            A.display.newsym(cc.x, cc.y);
            return ECMD_TIME;
        }
        break;
    }
    case 2: { /* Monster */
        game.bhitpos = { x: cc.x, y: cc.y };
        const mtmp = A.display.m_at(cc.x, cc.y);
        if (!mtmp)
            break;
        game.notonhead = (game.bhitpos.x !== mtmp.mx || game.bhitpos.y !== mtmp.my);
        const save_confirm = game.flags?.confirm;
        if (ap_verysmall(mtmp.data) && !rn2(4)
            && await ap_enexto(cc, u.ux, u.uy, null)) {
            if (game.flags) game.flags.confirm = false;
            await A.uhitm.attack_checks(mtmp, game.uwep);
            if (game.flags) game.flags.confirm = save_confirm;
            await A.uhitm.check_caitiff(mtmp); /* despite no damage */
            await A.display.pline(`You pull in ${A.do_name.mon_nam(mtmp)}!`);
            mtmp.mundetected = 0;
            await A.teleport.rloc_to(mtmp, cc.x, cc.y);
            return ECMD_TIME;
        } else if ((!ap_bigmonst(mtmp.data) && !ap_strongmonst(mtmp.data))
                   || rn2(4)) {
            if (game.flags) game.flags.confirm = false;
            await A.uhitm.attack_checks(mtmp, game.uwep);
            if (game.flags) game.flags.confirm = save_confirm;
            await A.uhitm.check_caitiff(mtmp);
            await A.invent.thitmonst(mtmp, game.uwep);
            return ECMD_TIME;
        }
        /* FALLTHRU */
    }
    /* FALLTHROUGH */
    case 3: /* Surface */
        if (IS_AIR(game.level?.at(cc.x, cc.y)?.typ | 0)
            || is_pool(cc.x, cc.y)) {
            await A.display.pline(`The hook slices through the ${
                surface_word(cc.x, cc.y)}.`);
        } else {
            await A.display.pline(`You are yanked toward the ${
                surface_word(cc.x, cc.y)}!`);
            await ap_hurtle(ap_sgn(cc.x - u.ux), ap_sgn(cc.y - u.uy), 1, false);
            await A.trap.spoteffects(true);
        }
        return ECMD_TIME;
    default: /* Yourself (oops!) */
        if (A.enhance.p_skill_of(typ) <= P_BASIC_A) {
            await A.display.pline('You hook yourself!');
            await A.zap.losehp(A.zap.Maybe_Half_Phys(rn1(10, 10)), 'a grappling hook', KILLED_BY);
            return ECMD_TIME;
        }
        break;
    }
    await A.display.pline(nothing_happens);
    return ECMD_TIME;
}

// C ref: engrave.c u_wipe_engr(cnt) — scuffs the engraving underfoot (rn2 draws
// via wipe_engr_at) when the hero can reach the floor.
async function ap_u_wipe_engr(cnt) {
    (await import('./engrave.js')).u_wipe_engr(cnt);
}
// C ref: do.c level_objects / OBJ_FLOOR chain — svl.level.objects[x][y] is the
// TOP object at <x,y>; this port keeps a flat per-level object list.
function ap_top_object_at(x, y) {
    const list = game.level?.objects || [];
    for (let i = list.length - 1; i >= 0; --i) {
        const o = list[i];
        if (o && o.ox === x && o.oy === y) return o;
    }
    return null;
}
// C ref: attrib.c losehp(n, knam, k_format) — js/attrib.js's losehp() is private
// (and takes only the damage; the killer strings feed the death screen, not the
// RNG), so this applies the damage here.  RNG-free either way.
// C ref: apply.c:3875 discard_broken_wand() — RNG-free.
export async function discard_broken_wand() {
    const A = await ap_load();
    const obj = game.current_wand; /* [see dozap() and destroy_items()] */
    game.current_wand = 0;
    if (obj)
        A.invent.delobj(obj);
    A.hackmod.nomul(0);
}

// C ref: apply.c:3887 broken_wand_explode(obj, dmg, expltype) — explode() draws.
export async function broken_wand_explode(obj, dmg, expltype) {
    const A = await ap_load();
    await A.explodemod.explode(game.u.ux, game.u.uy, -(obj.otyp), dmg,
                               WAND_CLASS, expltype);
    A.invent.makeknown(obj.otyp); /* explode describes the effect */
    await discard_broken_wand();
}

// C ref: apply.c:3896 maybe_dunk_boulders(x, y) — dunk any boulders at <x,y>
// into the water/lava there.  RNG comes from boulder_hits_pool().
export async function maybe_dunk_boulders(x, y) {
    const A = await ap_load();
    for (;;) {
        if (!is_pool_or_lava(x, y)) break;
        const otmp = A.invent.sobj_at(BOULDER, x, y);
        if (!otmp) break;
        A.invent.obj_extract_self(otmp);
        await ap_boulder_hits_pool(otmp, x, y, false);
    }
}

// C ref: apply.c:4430 unfixable_trouble_count(is_horn) — how many troubles a
// unicorn horn (or potion of restore ability) CANNOT fix; feeds the "you feel
// great" wording.  RNG-free.
export function unfixable_trouble_count(is_horn) {
    let unfixable_trbl = 0;

    if (ap_prop('Stoned')) unfixable_trbl++;
    if (ap_prop('Slimed')) unfixable_trbl++;
    if (ap_prop('Strangled')) unfixable_trbl++;
    if (ap_ATEMP(A_DEX_A) < 0 && ap_Wounded_legs()) unfixable_trbl++;
    if (ap_ATEMP(A_STR_A) < 0 && (game.u?.uhs | 0) >= WEAK_A) unfixable_trbl++;
    /* lycanthropy is undesirable, but it doesn't actually make you feel bad
       so don't count it as a trouble which can't be fixed */

    /*
     * Unicorn horn can fix these when they're timed but not when they aren't.
     * Potion of restore ability doesn't touch them, so they're always
     * unfixable for the not-unihorn case.
     */
    if (ap_prop('Sick') && !is_horn) unfixable_trbl++;
    if (ap_Stunned() && (!is_horn || game.u?.formprops?.Stunned)) unfixable_trbl++;
    if (ap_Confusion() && !is_horn) unfixable_trbl++;
    if (ap_Hallucination() && !is_horn) unfixable_trbl++;
    if (ap_prop('Vomiting') && !is_horn) unfixable_trbl++;
    if (Deaf() && !is_horn) unfixable_trbl++;

    return unfixable_trbl;
}
