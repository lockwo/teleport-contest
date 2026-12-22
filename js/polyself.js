// polyself.js — polymorph-self subsystem.
// C ref: src/polyself.c — set_uasmon, uasmon_maxStr, polymon, newman, dropp,
// break_armor, drop_weapon, dobreathe.  domonability (src/cmd.c) lives here
// too since it is tightly coupled to can_breathe/dobreathe and this module
// has no reverse dependency on cmd.js.
//
// The interactive "Become what kind of monster? [type the name]" getlin loop
// (the front half of polyself.c polyself()) lives in extcmd-handlers.js next
// to wiz_polyself, matching that file's existing wiz_genesis/create_particular
// split (getlin shell there, pure logic in the C-file-matching module here).

import { Levitation_hero, Flying_hero, Swimming_hero, Stunned_hero, Stone_resistance_hero, Sick_resistance_hero, See_invisible_hero } from './youprop.js';
import { game, hooks } from './gstate.js';
import { s_suffix } from './hacklib.js';
import { rn1, rn2, rnd, d, rnl } from './rng.js';
import { update_topl, urgent_topl, newsym, see_monsters, y_n, status_hold, hold_botl_xl, hold_botl_rank, hold_botl_hp, You_feel, Hallucination_u } from './display.js';
// C ref: win/tty/topl.c pline()/update_topl() — this module always uses
// update_topl() (never the simpler pline()) because every message here can be
// immediately followed by another one from the same command (polymon()'s
// "You turn into a gnome!" + break_armor()'s "You shrink out of your cloak!"
// + encumber_msg()'s load message + the "Use the command #monster..." tips);
// update_topl() is the function that appends-or-flushes-with-"--More--"
// (pline() just clobbers the pending line, dropping earlier messages).
const pline = update_topl;
import { exercise, acurr_eff } from './attrib.js';
import { find_ac, race_attrmax, race_attrmin, race_attrmax_of } from './u_init.js';
import { encumber_msg, freeinv, dropx, xname, near_capacity,
    youmonst_data_pub, makeknown, simple_typename, worn_extrinsic, WA_ARMF, poly_gender } from './invent.js';
import { Breathless_hero } from './invent.js';
import { ansimpleoname } from './invent.js';
import { makeplural } from './plural.js';
import { title_to_mon } from './botl.js';
import { base_mmove } from './mon.js';
import { weapon_descr } from './weapon.js';
import { objects as OBJECTS, maybe_adjust_light } from './mkobj.js';
import { place_object, WEAPON_CLASS, is_flimsy } from './mkobj.js';
import { helm_simple_name } from './do_wear.js';
import { the, simpleonames } from './objnam.js';
import { makesingular } from './plural.js';
import { rndexp, newhp, newpw, adjabil, update_rank, rank_of, setuhpmax } from './exper.js';
import { newuhs } from './eat.js';
import { monster_by_pmidx, name_to_pmidx, pmname_of_pmidx, golemhp_js as golemhp,
    is_home_elemental, MGEND_MALE, MGEND_FEMALE, MGEND_NEUTRAL,
    infravision } from './makemon.js';
import { livelog_printf, LL_CONDUCT, LL_MINORAC } from './livelog.js';
import { A_STR, A_INT, A_WIS, A_CON, A_DEX, A_CHA, A_MAX, TT_PIT, TT_BURIEDBALL,
    IS_FOUNTAIN, IS_POOL, IS_LAVA, IS_AIR, In_endgame, Is_airlevel, Is_waterlevel,
    POLY_CONTROLLED, POLY_MONSTER, POLY_REVERT, POLY_LOW_CTRL,
    is_pool, is_pool_or_lava } from './const.js';
// C ref: hack.h bodypart NECK; prop.h I_SPECIAL / FROMOUTSIDE / FROMRACE — the
// float_vs_flight() / steed_vs_stealth() / polysense() ports below need them.
import { NECK, I_SPECIAL, FROMOUTSIDE, FROMRACE, FROMFORM, LEVITATION, FLYING } from './const.js';
import { TT_BEARTRAP, TT_WEB, TT_LAVA, TT_INFLOOR, SICK_ALL,
    DISMOUNT_POLY } from './const.js';
import { Unaware } from './const.js';
import { Unchanging_hero, Polymorph_control_hero } from './youprop.js';
// C ref: hack.h enum bodypart_types — mbodypart()/body_part() selectors.
import { ARM, EYE, FINGER, FINGERTIP, FOOT, HAND, HANDED, HEAD, LEG, TOE,
    HAIR, NOSE, STOMACH, OBJ_FLOOR } from './const.js';
import { is_hider_flag, hides_under_flag, is_were_flag, likes_gems_flag, strongmonst_flag, is_male_flag, is_flyer_flag, mflags1_of, M1_CLING, M1_SLITHY, M1_NOEYES, M1_NOHEAD, M1_BREATHLESS, M1_AMORPHOUS, M1_UNSOLID, lays_eggs_flag, mindless, msound_of, is_swimmer_flag, is_female_flag, is_neuter_flag, is_orc_flag, is_elf_flag, is_dwarf_flag, is_gnome_flag, is_giant_flag, is_undead_flag, nohands, humanoid, polyok_flag, mflags2_of, M2_HUMAN, M2_ELF, M2_DWARF, M2_GNOME, M2_ORC, M2_PNAME, is_demon_flag, M1_SEE_INVIS, M1_TPORT, M1_TPORT_CNTRL, M1_SWIM, M1_WALLWALK, M1_REGEN, is_whirly, is_animal, noncorporeal, is_golem, flaming, touch_petrifies } from './monflags_data.js';
import { attacktype, mattk_of, AT_BREA, AT_SPIT, AT_GAZE, AT_CLAW, AT_EXPL,
    AT_ENGL, AT_HUGS, AD_MAGM, AD_CONF, AD_FIRE, AD_ELEC, AD_HALU, AD_RBRE,
    AD_BLND, AD_DRST, AD_STCK, AD_WRAP, AD_COLD, dmgtype, sticks } from './monattk_data.js';
import { dmgtype_fromattack, poly_when_stoned } from './mondata.js';
import { monsterList, DEADMONSTER, set_ustuck, were_beastie, counter_were, Protection_from_shape_changers } from './mon.js';
import { monster_nearby, waterbody_name } from './cmd.js';
import { races, roles, genders } from './role.js';
import { Blind } from './vision.js';
import { surface, ceiling, In_hell, hliquid, has_ceiling } from './dungeon.js';
import { t_at } from './trap.js';
import { SPIKED_PIT } from './const.js';
import { emits_light, new_light_source, del_light_source, LS_MONSTER,
    HERO, arti_light_radius, artifact_light } from './light.js';

// ── real (not session-specific) monster-index constants (mons[] order) ──
const PM_HUMAN = 260;
const PM_ORC = 72;
const PM_GIANT = 169;
const PM_ELF = 264;
const PM_GRAY_DRAGON = name_to_pmidx('gray dragon');
let _uruk = -2, _orccap = -2;
function PM_URUK_HAI() { if (_uruk === -2) _uruk = name_to_pmidx('Uruk-hai'); return _uruk; }
function PM_ORC_CAPTAIN() { if (_orccap === -2) _orccap = name_to_pmidx('orc-captain'); return _orccap; }
const PM_CAVE_SPIDER = name_to_pmidx('cave spider');
const PM_GIANT_SPIDER = name_to_pmidx('giant spider');
const PM_MIND_FLAYER = name_to_pmidx('mind flayer');
const PM_MASTER_MIND_FLAYER = name_to_pmidx('master mind flayer');
const PM_AIR_ELEMENTAL = name_to_pmidx('air elemental');
const PM_MARILITH = name_to_pmidx('marilith');
const PM_WINGED_GARGOYLE = name_to_pmidx('winged gargoyle');
const PM_FLOATING_EYE = name_to_pmidx('floating eye');
const PM_MEDUSA_PS = name_to_pmidx('Medusa');
const PM_GREMLIN = name_to_pmidx('gremlin');
const PM_GIANT_EEL = name_to_pmidx('giant eel');
const PM_ELECTRIC_EEL = name_to_pmidx('electric eel');
// C ref: monflag.h MS_SHRIEK (the MS_* enum is not carried symbolically by
// monflags_data.js, which only exports the handful peace_minded() needs).
const MS_SHRIEK = 18;
// role-local race enum used by u_init.js's RACE_ATTRMAX/RACE_ATTRMIN tables
// (0..4 == human/elf/dwarf/gnome/orc), NOT a mons[] pmidx.
const RACE_LOCAL = { HUMAN: 0, ELF: 1, DWARF: 2, GNOME: 3, ORC: 4 };

// C ref: include/monflag.h MZ_* body-size enum.
const MZ_SMALL = 1, MZ_LARGE = 3;

// C ref: mondata.h:122 `#define can_breathe(ptr) attacktype(ptr, AT_BREA)`;
// polyself.c:1039/1043 use attacktype(uptr, AT_SPIT) / (uptr, AT_GAZE)
// directly.  These were name-keyed Sets, which answered FALSE for every
// species not listed: the AT_BREA set was missing 5 of 19 (red naga, Nazgul,
// iron golem, Chromatic Dragon, Ixoth), AT_SPIT 3 of 4 (black/guardian naga,
// Juiblex), and the AT_GAZE set named floating eye, which has no AT_GAZE at
// all (its mattk is a passive AT_NONE/AD_PLYS) while missing all 5 real
// gazers.  monattk_data.js is the generated mattk[] from the recorder's
// monsters.h, so go through attacktype() instead.
export function can_breathe(mdat) { return attacktype(mdat, AT_BREA); }
function has_spit(mdat) { return attacktype(mdat, AT_SPIT); }
function has_gaze(mdat) { return attacktype(mdat, AT_GAZE); }
function is_floater(mdat) { return !!mdat && (mdat.mlet === 'e' || mdat.mlet === 'y'); }
function is_unicorn_pm(mdat) { return !!mdat && mdat.mlet === 'u' && likes_gems_flag(mdat); }
function is_mind_flayer_pm(mdat) {
    return !!mdat && (mdat.pmidx === PM_MIND_FLAYER || mdat.pmidx === PM_MASTER_MIND_FLAYER);
}
function is_vampire_pm(mdat) { return !!mdat && mdat.mlet === 'V'; }
function webmaker(mdat) { return !!mdat && (mdat.pmidx === PM_CAVE_SPIDER || mdat.pmidx === PM_GIANT_SPIDER); }
// C ref: mondata.h is_clinger(ptr) — M1_CLING.
function is_clinger(mdat) { return !!mdat && (mflags1_of(mdat) & M1_CLING) !== 0; }
// C ref: mondata.h eggs_in_water(ptr).
function eggs_in_water(mdat) {
    return lays_eggs_flag(mdat) && mdat?.mlet === ';' && is_swimmer_flag(mdat);
}
// C ref: trap.c:1030 set_utrap(tim, typ) — mark the hero trapped for `tim`
// turns (0 frees).  Lives here, beside float_vs_flight(), so trap.js and the
// modules that cannot import it without a cycle share ONE copy.
export function set_utrap(tim, typ) {
    const u = game.u;
    if (!u) return;
    /* C: if (!u.utrap ^ !tim) disp.botl = TRUE; */
    if (!u.utrap !== !tim) game.botl = true;
    u.utrap = tim;
    u.utraptype = tim ? typ : 0 /* TT_NONE */;
    float_vs_flight(); /* maybe block Lev and/or Fly */
}
// C ref: mondata.h telepathic(ptr) — the three telepathy-granting forms.
function telepathic(mdat) {
    return !!mdat && (mdat.pmidx === PM_FLOATING_EYE
        || mdat.pmidx === PM_MIND_FLAYER || mdat.pmidx === PM_MASTER_MIND_FLAYER);
}
// C ref: mondata.h haseyes(ptr) — !(mflags1 & M1_NOEYES).
function haseyes(mdat) { return !!mdat && (mflags1_of(mdat) & M1_NOEYES) === 0; }
function bigmonst(mdat) { return !!mdat && (mdat.msize ?? 0) >= MZ_LARGE; }
function cantwield(mdat) { return nohands(mdat) || !!mdat?.verysmall; }
function is_placeholder_pm(pmidx) {
    return pmidx === PM_ORC || pmidx === PM_GIANT || pmidx === PM_ELF || pmidx === PM_HUMAN;
}
// C ref: mondata.c sliparm/breakarm.
function sliparm(mdat) { return is_whirly(mdat) || (mdat?.msize ?? 0) <= MZ_SMALL || noncorporeal(mdat); }
function breakarm(mdat) {
    if (sliparm(mdat)) return false;
    return bigmonst(mdat) || ((mdat?.msize ?? 0) > MZ_SMALL && !humanoid(mdat))
        || mdat?.pmidx === PM_MARILITH || mdat?.pmidx === PM_WINGED_GARGOYLE;
}

import { an } from './hacklib.js';
function rounddiv(x, y) {
    let divsgn = 1;
    if (y < 0) { divsgn = -divsgn; y = -y; }
    if (x < 0) { divsgn = -divsgn; x = -x; }
    let r = Math.trunc(x / y);
    const m = x % y;
    if (2 * m >= y) r++;
    return divsgn * r;
}

// C ref: obj.h is_sword(otmp) — a WEAPON_CLASS item whose oc_skill lies in
// P_SHORT_SWORD(5)..P_SABER(9).  (Note the C macro's low bound is
// P_SHORT_SWORD, NOT P_DAGGER as the older comment block above it suggests.)
const P_NONE = 0, P_SHORT_SWORD = 5, P_SABER = 9;
function is_sword(obj) {
    if (!obj || obj.oclass !== WEAPON_CLASS) return false;
    const sk = OBJECTS[obj.otyp]?.oc_skill ?? P_NONE;
    return sk >= P_SHORT_SWORD && sk <= P_SABER;
}

// C ref: polyself.c dropp(obj) — the dropx() jacket used by break_armor()/
// drop_weapon() to put a worn/wielded item the new form can't keep onto the
// floor under the hero.  C chains dropp -> dropx -> dropy -> dropz, and
// do.c dropz() ends with encumber_msg(): shedding armor mid-polymorph is
// exactly when the new form's much smaller weight_cap() first gets compared
// against the load, so the "Your movements are slowed slightly because of
// your load." line belongs HERE (inside break_armor, before polymon's own
// find_ac()) rather than at polymon's trailing encumber_msg().  That ordering
// is observable: the status line bot() last wrote is the one from the
// "You shrink out of your cloak!" pline, i.e. with the cloak's AC still
// counted, and the encumbrance message's own --More-- freezes it there.
async function dropp(obj) {
    if (!obj) return;
    await dropx(obj);
}

// C ref: polyself.c break_armor() — shed worn armor that no longer fits the
// new form.  Every arm is C's, including the two gates that used to be folded
// into `nohands || verysmall`: the helmet has a SEPARATE has_horns() arm
// (horns pierce a flimsy hat instead of knocking it off) and the boots arm
// also fires for slithy forms and centaurs.
// C ref: mondata.c num_horns(ptr) — four two-horned and four one-horned forms.
// Resolved by name off mons[] so a table reshuffle cannot re-point them.
let _hornPmidx = null;
function num_horns(ptr) {
    if (!_hornPmidx) {
        _hornPmidx = new Map();
        for (const n of ['horned devil', 'minotaur', 'Asmodeus', 'balrog'])
            _hornPmidx.set(name_to_pmidx(n), 2);
        for (const n of ['white unicorn', 'gray unicorn', 'black unicorn', 'ki-rin'])
            _hornPmidx.set(name_to_pmidx(n), 1);
        _hornPmidx.delete(-1);
    }
    return _hornPmidx.get(ptr?.pmidx) || 0;
}
function has_horns(ptr) { return num_horns(ptr) > 0; }
// C ref: mondata.h slithy(ptr) — M1_SLITHY.
function slithy(ptr) { return !!ptr && (mflags1_of(ptr) & M1_SLITHY) !== 0; }
const S_CENTAUR_CLS = 29;

// ── mbodypart(): the per-form anatomy tables ─────────────────────────────────
// C ref: polyself.c mbodypart(mon, part) / body_part(part), indexed by
// hack.h enum bodypart_types (js/const.js ARM..STOMACH).  js/invent.js carries
// a humanoid-only body_part() whose comment says "the contest hero is never
// polymorphed"; that answer is wrong for every polymorphed form and for every
// monster mbodypart() is asked about, so the real dispatch lives here beside
// the rest of polyself.c.
//
// mons[].mcls is C's mptr->mlet (the monsym.h S_* class index, NOT the display
// char, which a symset can remap).
const S_BLOB_CLS = 2, S_COCKATRICE_CLS = 3, S_DOG_CLS = 4, S_EYE_CLS = 5,
      S_FELINE_CLS = 6, S_JELLY_CLS = 10, S_LEPRECHAUN_CLS = 12,
      S_NYMPH_CLS = 14, S_ORC_CLS = 15, S_RODENT_CLS = 18, S_SPIDER_CLS = 19,
      S_UNICORN_CLS = 21, S_VORTEX_CLS = 22, S_WORM_CLS_BP = 23,
      S_LIGHT_CLS = 25, S_ANGEL_CLS = 27, S_DRAGON_CLS_BP = 30,
      S_ELEMENTAL_CLS = 31, S_FUNGUS_CLS = 32, S_GIANT_CLS = 34,
      S_MUMMY_CLS = 39, S_PUDDING_CLS = 42, S_QUANTMECH_CLS = 43,
      S_VAMPIRE_CLS = 48, S_YETI_CLS = 51, S_ZOMBIE_CLS = 52,
      S_HUMAN_CLS = 53, S_EEL_CLS_BP = 57;

const HUMANOID_PARTS = ['arm', 'eye', 'face', 'finger',
    'fingertip', 'foot', 'hand', 'handed',
    'head', 'leg', 'light headed', 'neck',
    'spine', 'toe', 'hair', 'blood',
    'lung', 'nose', 'stomach'];
const JELLY_PARTS = ['pseudopod', 'dark spot', 'front',
    'pseudopod extension', 'pseudopod extremity', 'pseudopod root', 'grasp',
    'grasped', 'cerebral area', 'lower pseudopod', 'viscous', 'middle',
    'surface', 'pseudopod extremity', 'ripples', 'juices', 'surface',
    'sensor', 'stomach'];
const ANIMAL_PARTS = ['forelimb', 'eye', 'face',
    'foreclaw', 'claw tip', 'rear claw',
    'foreclaw', 'clawed', 'head',
    'rear limb', 'light headed', 'neck',
    'spine', 'rear claw tip', 'fur',
    'blood', 'lung', 'nose',
    'stomach'];
const BIRD_PARTS = ['wing', 'eye', 'face', 'wing',
    'wing tip', 'foot', 'wing', 'winged',
    'head', 'leg', 'light headed', 'neck',
    'spine', 'toe', 'feathers', 'blood',
    'lung', 'bill', 'stomach'];
const HORSE_PARTS = ['foreleg', 'eye', 'face',
    'forehoof', 'hoof tip', 'rear hoof',
    'forehoof', 'hooved', 'head',
    'rear leg', 'light headed', 'neck',
    'backbone', 'rear hoof tip', 'mane',
    'blood', 'lung', 'nose',
    'stomach'];
const SPHERE_PARTS = ['appendage', 'optic nerve', 'body', 'tentacle',
    'tentacle tip', 'lower appendage', 'tentacle', 'tentacled', 'body',
    'lower tentacle', 'rotational', 'equator', 'body', 'lower tentacle tip',
    'cilia', 'life force', 'retina', 'olfactory nerve', 'interior'];
const FUNGUS_PARTS = ['mycelium', 'visual area', 'front',
    'hypha', 'hypha', 'root',
    'strand', 'stranded', 'cap area',
    'rhizome', 'sporulated', 'stalk',
    'root', 'rhizome tip', 'spores',
    'juices', 'gill', 'gill',
    'interior'];
const VORTEX_PARTS = ['region', 'eye', 'front',
    'minor current', 'minor current', 'lower current',
    'swirl', 'swirled', 'central core',
    'lower current', 'addled', 'center',
    'currents', 'edge', 'currents',
    'life force', 'center', 'leading edge',
    'interior'];
const SNAKE_PARTS = ['vestigial limb', 'eye', 'face', 'large scale',
    'large scale tip', 'rear region', 'scale gap', 'scale gapped', 'head',
    'rear region', 'light headed', 'neck', 'length', 'rear scale', 'scales',
    'blood', 'lung', 'forked tongue', 'stomach'];
const WORM_PARTS = ['anterior segment', 'light sensitive cell',
    'clitellum', 'setae', 'setae', 'posterior segment',
    'segment', 'segmented', 'anterior segment',
    'posterior', 'over stretched', 'clitellum',
    'length', 'posterior setae', 'setae', 'blood',
    'skin', 'prostomium', 'stomach'];
const SPIDER_PARTS = ['pedipalp', 'eye', 'face', 'pedipalp', 'tarsus',
    'claw', 'pedipalp', 'palped', 'cephalothorax',
    'leg', 'spun out', 'cephalothorax', 'abdomen',
    'claw', 'hair', 'hemolymph', 'book lung',
    'labrum', 'digestive tract'];
const FISH_PARTS = ['fin', 'eye', 'premaxillary', 'pelvic axillary',
    'pelvic fin', 'anal fin', 'pectoral fin', 'finned',
    'head', 'peduncle', 'played out', 'gills',
    'dorsal fin', 'caudal fin', 'scales', 'blood',
    'gill', 'nostril', 'stomach'];
// C ref: polyself.c not_claws[] — claw attacks are overloaded in mons[], so
// these humanoid classes still say "hand".
const NOT_CLAWS_CLS = [S_HUMAN_CLS, S_MUMMY_CLS, S_ZOMBIE_CLS, S_ANGEL_CLS,
    S_NYMPH_CLS, S_LEPRECHAUN_CLS, S_QUANTMECH_CLS, S_VAMPIRE_CLS, S_ORC_CLS,
    S_GIANT_CLS];

const PM_OWLBEAR = name_to_pmidx('owlbear');
const PM_MUMAK = name_to_pmidx('mumak');
const PM_MASTODON = name_to_pmidx('mastodon');
const PM_SHARK = name_to_pmidx('shark');
const PM_JELLYFISH = name_to_pmidx('jellyfish');
const PM_KRAKEN = name_to_pmidx('kraken');
const PM_RAVEN = name_to_pmidx('raven');
const PM_KI_RIN = name_to_pmidx('ki-rin');
const PM_ROTHE = name_to_pmidx('rothe');
const PM_STALKER = name_to_pmidx('stalker');
const PM_STONE_GOLEM = name_to_pmidx('stone golem');
// 3.7 merged incubus/succubus into one row; both names resolve to it.
const PM_AMOROUS_DEMON = name_to_pmidx('amorous demon');
const PM_DEATH = name_to_pmidx('Death');
const PM_BLACK_DRAGON = name_to_pmidx('black dragon');
const PM_BABY_GRAY_DRAGON = name_to_pmidx('baby gray dragon');
const PM_GHOUL = name_to_pmidx('ghoul');
const PM_BLACK_LIGHT = name_to_pmidx('black light');
const PM_SILVER_DRAGON = name_to_pmidx('silver dragon');
const PM_BAT = name_to_pmidx('bat');
const PM_GIANT_BAT = name_to_pmidx('giant bat');
const PM_VAMPIRE_BAT = name_to_pmidx('vampire bat');
const PM_FOG_CLOUD = name_to_pmidx('fog cloud');
const PM_WOLF = name_to_pmidx('wolf');
const PM_GREEN_SLIME = name_to_pmidx('green slime');
const PM_FIRE_VORTEX = name_to_pmidx('fire vortex');
const PM_FLAMING_SPHERE = name_to_pmidx('flaming sphere');
const PM_FIRE_ELEMENTAL = name_to_pmidx('fire elemental');
const PM_SALAMANDER = name_to_pmidx('salamander');
const PM_COCKATRICE = name_to_pmidx('cockatrice');
const PM_CHICKATRICE = name_to_pmidx('chickatrice');
const PM_CLERIC = name_to_pmidx('cleric');
const PM_ALIGNED_CLERIC = name_to_pmidx('aligned cleric');

// C ref: polyself.c:33 no_longer_petrify_resistant[].
const no_longer_petrify_resistant = 'No longer petrify-resistant, you';
const MZ_HUGE = 4;
const CORPSE_OTYP = 265;
// C ref: youprop.h Stoned / Slimed / Sick and the resistances polymon() tests;
// the port's uprops spellings plus the current form's FROMFORM bit.
function uprop_any(...keys) {
    const u = game.u || {};
    return keys.some((k) => (u.uprops?.[k] | 0) > 0 || !!u[k]);
}
function Stoned_u() { return (game.u?.uprops?.Stoned | 0) > 0; }
function Slimed_u() { return (game.u?.uprops?.Slimed | 0) > 0; }
function Sick_u() { return (game.u?.uprops?.Sick | 0) > 0 || !!game.u?.sick; }
export function Stone_resistance_u() { return Stone_resistance_hero(); }
hooks.Stone_resistance_u = Stone_resistance_u;
function Sick_resistance_u() { return Sick_resistance_hero(); }
// C ref: trap.c instapetrify(str).
export async function instapetrify(str) {
    if (Stone_resistance_u())
        return;
    if (poly_when_stoned(youmonst_data_pub()) && await polymon(PM_STONE_GOLEM))
        return;
    await urgent_topl('You turn to stone...');
    game.killer = { format: 1 /* KILLED_BY */, name: str || '' };
    /* formatkiller(how = STONING): "petrified by " + str */
    game._killer_name = (await import('./topten.js')).formatkiller(256, 8 /* STONING */, false);
    const { done } = await import('./end.js');
    await done(8 /* STONING */);
}
// C ref: trap.c selftouch(arg) — touching a wielded cockatrice corpse once
// the new form (or lost gloves) no longer protects the hero.
export async function selftouch(arg) {
    const uwep = game.uwep;
    if (uwep && uwep.otyp === CORPSE_OTYP
        && touch_petrifies(monster_by_pmidx(uwep.corpsenm)) && !Stone_resistance_u()) {
        const nm = monster_by_pmidx(uwep.corpsenm)?.name || '';
        await pline(`${arg} touch the ${nm} corpse.`);
        await instapetrify(`${an(nm)} corpse`);
        /* life-saved; unwield the corpse if we can't handle it */
        if (!game.uarmg && !Stone_resistance_u()) {
            const { uwepgone } = await import('./wield.js');
            await uwepgone();
        }
    }
}

export function mbodypart(mon, part) {
    const mptr = mon?.data || null;
    // C impossible("mbodypart: bad part %d") for part <= NO_PART; the upper
    // bound is C's implicit array extent.
    if (!mptr || !(part >= ARM && part <= STOMACH)) return 'mystery part';
    const mcls = mptr.mcls | 0, mndx = mptr.pmidx;

    /* some special cases */
    if (mcls === S_DOG_CLS || mcls === S_FELINE_CLS || mcls === S_RODENT_CLS
        || mndx === PM_OWLBEAR) {
        switch (part) {
        case HAND: return 'paw';
        case HANDED: return 'pawed';
        case FOOT: return 'rear paw';
        case ARM: case LEG: return HORSE_PARTS[part]; /* "foreleg", "rear leg" */
        default: break; /* other parts fall through to animal_parts[] */
        }
    } else if (mcls === S_YETI_CLS) {
        /* opposable thumbs: yeti/sasquatch, monkey/ape */
        return HUMANOID_PARTS[part];
    }
    if ((part === HAND || part === HANDED)
        && humanoid(mptr) && attacktype(mptr, AT_CLAW)
        && !NOT_CLAWS_CLS.includes(mcls)
        && mndx !== PM_STONE_GOLEM && mndx !== PM_AMOROUS_DEMON)
        return (part === HAND) ? 'claw' : 'clawed';
    if ((mndx === PM_MUMAK || mndx === PM_MASTODON) && part === NOSE)
        return 'trunk';
    if (mndx === PM_SHARK && part === HAIR)
        return 'skin'; /* sharks don't have scales */
    if ((mndx === PM_JELLYFISH || mndx === PM_KRAKEN)
        && (part === ARM || part === FINGER || part === HAND || part === FOOT
            || part === TOE))
        return 'tentacle';
    if (mndx === PM_FLOATING_EYE && part === EYE)
        return 'cornea';
    if (humanoid(mptr) && (part === ARM || part === FINGER || part === FINGERTIP
                           || part === HAND || part === HANDED))
        return HUMANOID_PARTS[part];
    if (mcls === S_COCKATRICE_CLS)
        return (part === HAIR) ? SNAKE_PARTS[part] : BIRD_PARTS[part];
    if (mndx === PM_RAVEN) return BIRD_PARTS[part];
    if (mcls === S_CENTAUR_CLS || mcls === S_UNICORN_CLS || mndx === PM_KI_RIN
        || (mndx === PM_ROTHE && part !== HAIR))
        return HORSE_PARTS[part];
    if (mcls === S_LIGHT_CLS) {
        if (part === HANDED) return 'rayed';
        if (part === ARM || part === FINGER || part === FINGERTIP
            || part === HAND) return 'ray';
        return 'beam';
    }
    if (mndx === PM_STALKER && part === HEAD) return 'head';
    if (mcls === S_EEL_CLS_BP && mndx !== PM_JELLYFISH) return FISH_PARTS[part];
    if (mcls === S_WORM_CLS_BP) return WORM_PARTS[part];
    if (mcls === S_SPIDER_CLS) return SPIDER_PARTS[part];
    if (slithy(mptr) || (mcls === S_DRAGON_CLS_BP && part === HAIR))
        return SNAKE_PARTS[part];
    if (mcls === S_EYE_CLS) return SPHERE_PARTS[part];
    if (mcls === S_JELLY_CLS || mcls === S_PUDDING_CLS || mcls === S_BLOB_CLS
        || mndx === PM_JELLYFISH)
        return JELLY_PARTS[part];
    if (mcls === S_VORTEX_CLS || mcls === S_ELEMENTAL_CLS)
        return VORTEX_PARTS[part];
    if (mcls === S_FUNGUS_CLS) return FUNGUS_PARTS[part];
    if (humanoid(mptr)) return HUMANOID_PARTS[part];
    return ANIMAL_PARTS[part];
}

// C ref: polyself.c body_part(part) == mbodypart(&gy.youmonst, part).
export function body_part(part) {
    return mbodypart({ data: youmonst_data_pub() }, part);
}

// C ref: mondata.c eyecount(ptr) — 0 for an eyeless form, 1 for the two
// one-eyed ones, 2 otherwise.
const PM_CYCLOPS = name_to_pmidx('Cyclops');
export function eyecount(ptr) {
    return !haseyes(ptr) ? 0
        : (ptr?.pmidx === PM_CYCLOPS || ptr?.pmidx === PM_FLOATING_EYE) ? 1 : 2;
}
// C ref: invent.c useup(obj) — the item is DESTROYED, not dropped.
function useup_worn(otmp) {
    otmp.owornmask = 0;
    freeinv(otmp);
}
// C ref: polyself.c break_armor() — shed worn armor that no longer fits the
// new form, running each slot's *_off()/Armor_gone() side effects (speed
// boots "slow down", extrinsics, AC) before the item is used up or dropped.
/* Every completed set_uasmon() gets a distinct serial.  The callbacks
   polymon() and break_armor() run can change the hero's form again, and
   anything after such a callback would configure (and clean up again) a
   form the hero no longer has. */
let uasmon_generation = 0;

async function break_armor() {
    const uptr = game.u.data;
    const my_generation = uasmon_generation;
    const W = await import('./do_wear.js');
    const { yname, Blindf_off } = await import('./invent.js');
    const { vtense } = await import('./dothrow.js');
    const cancel_if_donning = (o) => { if (W.donning(o)) W.cancel_don(); };
    let otmp;

    if (breakarm(uptr)) {
        if ((otmp = game.uarm) != null) {
            cancel_if_donning(otmp);
            /* for gold DSM, we don't want Armor_gone() to report that it
               stops shining _after_ we've been told that it is destroyed */
            if (otmp.lamplit) {
                const { end_burn } = await import('./timeout.js');
                await end_burn(otmp, false);
            }
            await pline('You break out of your armor!');
            await exercise(A_STR, false);
            await W.Armor_gone();
            useup_worn(otmp);
        }
        if ((otmp = game.uarmc) != null
            /* mummy wrapping adapts to small and very big sizes */
            && (otmp.otyp !== MUMMY_WRAPPING_OTYP || !WrappingAllowed(uptr))) {
            if (otmp.otyp === MUMMY_WRAPPING_OTYP) {
                /* doesn't have a clasp to break open */
                await pline(`Your ${W.cloak_simple_name(otmp)} tears apart!`);
                await W.Cloak_off();
                useup_worn(otmp);
            } else if (otmp.otyp === ALCHEMY_SMOCK_OTYP) {
                await pline(`The knot on your ${W.cloak_simple_name(otmp)} is pulled apart!`);
                await W.Cloak_off();
                await dropp(otmp);
            } else {
                await pline(`The clasp on your ${W.cloak_simple_name(otmp)} breaks open!`);
                await W.Cloak_off();
                await dropp(otmp);
            }
        }
        if ((otmp = game.uarmu) != null) {
            await pline('Your shirt rips to shreds!');
            game.uarmu = null;
            useup_worn(otmp);
        }
    } else if (sliparm(uptr)) {
        if ((otmp = game.uarm) != null && racial_exception_u(otmp) < 1) {
            cancel_if_donning(otmp);
            await pline('Your armor falls around you!');
            await W.Armor_gone();
            await dropp(otmp);
        }
        if ((otmp = game.uarmc) != null
            && (otmp.otyp !== MUMMY_WRAPPING_OTYP || !WrappingAllowed(uptr))) {
            if (is_whirly(uptr))
                await pline(`Your ${W.cloak_simple_name(otmp)} falls, unsupported!`);
            else
                await pline(`You shrink out of your ${W.cloak_simple_name(otmp)}!`);
            await W.Cloak_off();
            await dropp(otmp);
        }
        if ((otmp = game.uarmu) != null) {
            if (is_whirly(uptr)) await pline('You seep right through your shirt!');
            else await pline('You become much too small for your shirt!');
            game.uarmu = null;
            otmp.owornmask = 0;
            await dropp(otmp);
        }
    }
    if (has_horns(uptr)) {
        if ((otmp = game.uarmh) != null) {
            if (is_flimsy(otmp) && !W.donning(otmp)) {
                /* Future possibilities: This could damage/destroy helmet */
                const hornbuf = `horn${num_horns(uptr) === 1 ? '' : 's'}`;
                await pline(`Your ${hornbuf} ${vtense(hornbuf, 'pierce')} through ${yname(otmp)}.`);
            } else {
                cancel_if_donning(otmp);
                await pline(`Your ${helm_simple_name(otmp)} falls to the ${surface(game.u.ux, game.u.uy)}!`);
                await W.Helmet_off();
                await dropp(otmp);
            }
        }
    }
    if (nohands(uptr) || uptr?.verysmall) {
        if ((otmp = game.uarmg) != null) {
            cancel_if_donning(otmp);
            /* Drop weapon along with gloves */
            await pline(`You drop your gloves${game.uwep ? ' and weapon' : ''}!`);
            await drop_weapon(0);
            await W.Gloves_off();
            /* Glib manipulation (ends immediately) handled by Gloves_off */
            await dropp(otmp);
        }
        /* drop_weapon() above can release an artifact whose invoked
           levitation is keeping the hero up; landing in water or lava
           reverts the form, and every test below asks about 'uptr', the
           form the hero no longer has.  Stop at sub-block boundaries. */
        if (uasmon_generation !== my_generation)
            return;
        if ((otmp = game.uarms) != null) {
            await pline('You can no longer hold your shield!');
            await W.Shield_off();
            await dropp(otmp);
        }
        if ((otmp = game.uarmh) != null) {
            cancel_if_donning(otmp);
            await pline(`Your ${helm_simple_name(otmp)} falls to the ${surface(game.u.ux, game.u.uy)}!`);
            await W.Helmet_off();
            await dropp(otmp);
        }
    }
    if (uasmon_generation !== my_generation)
        return; /* as above */
    if (nohands(uptr) || uptr?.verysmall || slithy(uptr) || uptr?.mlet === 'C') {
        if ((otmp = game.uarmf) != null) {
            cancel_if_donning(otmp);
            if (is_whirly(uptr)) await pline('Your boots fall away!');
            else await pline(`Your boots ${uptr?.verysmall ? 'slide' : 'are pushed'} off your feet!`);
            await W.Boots_off();
            await dropp(otmp);
        }
    }
    if (uasmon_generation !== my_generation)
        return; /* as above; Boots_off() -> spoteffects() is another
                   re-entrant boundary */
    /* not armor, but eyewear shouldn't stay worn without a head to wear
       it/them on; amulet stays worn */
    if ((otmp = game.ublindf) != null && !has_head_poly(uptr)) {
        let eyewear = OBJECTS[otmp.otyp]?.oc_name || OBJECTS[otmp.otyp]?.name || 'blindfold';
        if (eyewear.startsWith('pair of ')) eyewear = eyewear.slice(8);
        await pline(`Your ${eyewear} ${vtense(eyewear, 'fall')} off!`);
        await Blindf_off(null); /* Null: skip usual off mesg */
        await dropp(otmp);
    }
    /* rings stay worn even when no hands */
}
const MUMMY_WRAPPING_OTYP = 138, ALCHEMY_SMOCK_OTYP = 144;
// C ref: obj.h WrappingAllowed(mptr).
function WrappingAllowed(ptr) {
    const sz = ptr?.msize ?? 0;
    return humanoid(ptr) && sz >= MZ_SMALL && sz <= MZ_HUGE && !noncorporeal(ptr)
        && ptr?.mlet !== 'C' && ptr?.pmidx !== PM_WINGED_GARGOYLE
        && ptr?.pmidx !== PM_MARILITH;
}
// C ref: worn.c racial_exception(&youmonst, obj) — raceptr(you) is the
// current form while polymorphed; hobbits may wear elven armor.
const ELVEN_ARMOR_OTYPS = new Set([89, 127, 139, 153, 169]); /* helm, mithril, cloak, shield, boots */
function racial_exception_u(obj) {
    const ptr = game.u?.Upolyd ? youmonst_data_pub()
        : monster_by_pmidx(race_mons_row(game.urace?.mnum ?? 0));
    return (ptr?.name === 'hobbit' && ELVEN_ARMOR_OTYPS.has(obj?.otyp)) ? 1 : 0;
}

// C ref: polyself.c drop_weapon(alone) — shed a wielded weapon the new form
// can't use.
async function drop_weapon(alone) {
    const u = game.u;
    if (!game.uwep) return;
    if (!alone || cantwield(u.data)) {
        /* C: canletgo(uwep, "") — a welded weapon is released (unwielded)
           but stays in inventory */
        const { canletgo } = await import('./invent.js');
        const candropwep = await canletgo(game.uwep, '');
        const candropswapwep = !u.twoweap || await canletgo(game.uswapwep, '');
        if (alone) {
            const what = (candropwep && candropswapwep) ? 'drop' : 'release';
            let which = is_sword(game.uwep) ? 'sword' : weapon_descr(game.uwep);
            if (u.twoweap) {
                const whichtoo = is_sword(game.uswapwep) ? 'sword'
                                                         : weapon_descr(game.uswapwep);
                if (which !== whichtoo) which = 'weapon';
            }
            // C ref: polyself.c:1327 — a stacked wielded weapon pluralizes:
            // "You find you must drop your daggers!".
            if ((game.uwep.quan || 1) !== 1 || u.twoweap) which = makeplural(which);
            // C ref: the_your[!!strncmp(which, "corpse", 6)]: "the" for a
            // corpse, else "your".
            const theYour = which.startsWith('corpse') ? 'the' : 'your';
            await pline(`You find you must ${what} ${theYour} ${which}!`);
        }
        /* if either uwep or wielded uswapwep is flagged as 'in_use' then don't
           drop it; leave that action to the caller (or caller's caller, &c) */
        const { uwepgone, uswapwepgone } = await import('./wield.js');
        let otmp;
        if (u.twoweap) {
            otmp = game.uswapwep;
            uswapwepgone();
            if (!otmp.in_use && candropswapwep) await dropx(otmp);
        }
        otmp = game.uwep;
        await uwepgone();
        if (!otmp.in_use && candropwep) await dropx(otmp);
    } else {
        const { could_twoweap } = await import('./wield.js');
        if (!could_twoweap(u.data)) {
            const { untwoweapon } = await import('./invent.js');
            await untwoweapon();
        }
    }
}

// C ref: polyself.c set_uasmon() — update youmonst.data + the form-derived
// intrinsics.  C's PROPSET() sets or clears a FROMFORM bit on ~25 properties;
// this port's u.uprops is a flat value per property (other sources share the
// same slot), so the FROMFORM bits live in their own map, u.formprops, read
// through fromform(<C property name>) by the property predicates.
export function set_uasmon(polyd = game.u.umonnum !== game.u.umonster) {
    const u = game.u;
    u.Upolyd = polyd;
    /* C: mdat = &mons[u.umonnum]; youmonst_data() reads the youmonst.data
       mirror (u.data), which this call is about to replace */
    const mdat = monster_by_pmidx(u.umonnum);
    const was_vampshifter = valid_vampshiftform(u.mcham, mdat?.pmidx);
    // C ref: mondata.c:13 set_mon_data() — leftover movement points are prorated
    // when the new form is SLOWER.  Human->gnome takes u.umovement 12 -> 6, which
    // changes how many turns every later hero command costs.
    // (u.data is unset before the first polymorph in this port; every
    // player-monster form has mmove == NORMAL_SPEED, hence the 12 default.)
    if (u.umovement) {
        const old_speed = u.data ? base_mmove({ data: u.data }) : 12;
        const new_speed = base_mmove({ data: mdat });
        if (new_speed < old_speed && old_speed > 0)
            u.umovement = Math.trunc((u.umovement * new_speed) / old_speed);
    }
    u.data = mdat;

    /* vampire base form for #monster shapeshifting (C: youmonst.cham) */
    if (Protection_from_shape_changers())
        u.mcham = NON_PM;
    else if (u.Upolyd && is_vampire_pm(mdat))
        u.mcham = mdat.pmidx;
    /* assume hero-as-chameleon/doppelganger/sandestin doesn't change shape */
    else if (!(u.Upolyd && was_vampshifter))
        u.mcham = NON_PM;

    const mr = mdat?.mresists | 0;
    const f1 = mflags1_of(mdat);
    u.formprops = {
        Fire_resistance: !!(mr & 0x01), Cold_resistance: !!(mr & 0x02),
        Sleep_resistance: !!(mr & 0x04), Disint_resistance: !!(mr & 0x08),
        Shock_resistance: !!(mr & 0x10), Poison_resistance: !!(mr & 0x20),
        Acid_resistance: !!(mr & 0x40), Stone_resistance: !!(mr & 0x80),
        /* resists_drli() with the wielded weapon suppressed */
        Drain_resistance: is_undead_flag(mdat) || is_demon_flag(mdat)
            || is_were_flag(mdat) || (u.ulycn ?? NON_PM) >= LOW_PM_IDX
            || mdat?.pmidx === PM_DEATH || is_vampshifter_u()
            /* defended(): an adult dragon counts as wearing its own scales,
               and black dragon scales defend against AD_DRLI */
            || mdat?.pmidx === PM_BLACK_DRAGON,
        Antimagic: dmgtype(mdat, AD_MAGM) || mdat?.pmidx === PM_BABY_GRAY_DRAGON
            || dmgtype(mdat, AD_RBRE),
        Sick_resistance: mdat?.mlet === 'F' || mdat?.pmidx === PM_GHOUL,
        Stunned: mdat?.pmidx === PM_STALKER || is_bat(mdat),
        Halluc_resistance: dmgtype(mdat, AD_HALU),
        See_invisible: (f1 & M1_SEE_INVIS) !== 0,
        Telepat: telepathic(mdat),
        /* Infravision uses mons[race] rather than mons[role] */
        Infravision: !!infravision(u.Upolyd ? mdat
            : monster_by_pmidx(race_mons_row(game.urace?.mnum ?? 0))),
        Invis: mdat?.pmidx === PM_STALKER || mdat?.pmidx === PM_BLACK_LIGHT,
        Teleportation: (f1 & M1_TPORT) !== 0,
        Teleport_control: (f1 & M1_TPORT_CNTRL) !== 0,
        Levitation: is_floater(mdat),
        Flying: is_flyer_flag(mdat) && !is_floater(mdat),
        Swimming: (f1 & M1_SWIM) !== 0,
        Passes_walls: (f1 & M1_WALLWALK) !== 0,
        Regeneration: (f1 & M1_REGEN) !== 0,
        Reflecting: mdat?.pmidx === PM_SILVER_DRAGON,
        Blinded: !haseyes(mdat),
        Blnd_resist: dmgtype_fromattack(mdat, AD_BLND, AT_EXPL)
            || dmgtype_fromattack(mdat, AD_BLND, AT_GAZE),
    };

    u.uprops = u.uprops || {};
    // C ref: polyself.c:88 PROPSET(HALLUC_RES, dmgtype(mdat, AD_HALU)).
    u.uprops.HHalluc_resistance = ((u.uprops.HHalluc_resistance | 0) & ~FROMFORM)
        | (u.formprops.Halluc_resistance ? FROMFORM : 0);
    u.uhallu = Hallucination_u();
    // C ref: polyself.c:99-100 PROPSET(FLYING, (is_flyer(mdat) && !is_floater(mdat))).
    // u.uprops.Flying gates trap.c immune_to_trap()/pooleffects(), timeout.c's
    // u.umoved branch and invent.c's wounded-legs term.
    // PROPSET() toggles ONLY the FROMFORM bit; a timed or worn source of the
    // same property (e.g. a levitation timeout) must survive the form change.
    u.uprops.Flying = ((u.uprops.Flying | 0) & ~FROMFORM) | (u.formprops.Flying ? FROMFORM : 0);
    u.uprops.Levitation = ((u.uprops.Levitation | 0) & ~FROMFORM) | (u.formprops.Levitation ? FROMFORM : 0);
    // C ref: polyself.c:96 PROPSET(BLINDED, !haseyes(mdat)) — an eyeless form
    // (vortex, black pudding, ...) is blind for as long as it lasts.  Kept in
    // its OWN field rather than u.blinded: u.blinded is a TIMEOUT that
    // timeout.js counts down, and C carries this on a separate FROMFORM bit.
    u.uprops.BlindedFromForm = (u.Upolyd && u.formprops.Blinded) ? 1 : 0;
    if (!game.program_state?.restoring)
        float_vs_flight(); /* maybe toggle (BFlying & I_SPECIAL) */
    polysense();
    // C ref: polyself.c:153 — set_uasmon() ends with disp.botl = TRUE, so the
    // status is ALREADY dirty by the time polymon's break_armor() -> dropp() ->
    // encumber_msg() runs, and the FIRST pline after the form change publishes
    // the new HD/HP *and* the new (much smaller) weight_cap's "Burdened".
    game.botl = true;
    // C ref: polyself.c:123 status_initialize(REASSESS_ONLY) ends with
    // disp.botlx = TRUE, so the next bot() repaints every status field.
    game.botlx = true;
    // ... and sets gu.update_all, so that bot() resends EVERY field through
    // status_update() (see display.js botl_flush).
    game._statusUpdateAll = true;
    game._engineUpdateAll = true;
    // botl.c status_initialize() fldenabl: tty's status_activefields[] for
    // BL_XP/BL_EXP/BL_HD are fixed here and stay put until the next
    // reassessment, even if u.umonnum later changes without set_uasmon()
    // (nhlua.c nhl_gamestate() restoring the pre-tutorial `struct u`).
    game._ttyPolyFields = !!u.Upolyd;
    game.were_changes = 0;
    ++uasmon_generation;
}
// C ref: set_uasmon()'s PROPSET(prop, FROMFORM) bit for the current form.
export function fromform(prop) {
    return !!game.u?.formprops?.[prop];
}
// C ref: mon.c valid_vampshiftform(base, form).
function valid_vampshiftform(base, form) {
    if (ismnum(base) && is_vampire_pm(monster_by_pmidx(base)))
        return form === PM_VAMPIRE_BAT || form === PM_FOG_CLOUD
            || (form === PM_WOLF && base === PM_VAMPIRE_LEADER);
    return false;
}
// C ref: mondata.h is_bat(ptr).
function is_bat(mdat) {
    const i = mdat?.pmidx;
    return i === PM_BAT || i === PM_GIANT_BAT || i === PM_VAMPIRE_BAT;
}

// C ref: polyself.c uasmon_maxStr().
export function uasmon_maxStr() {
    const mndx = game.u.umonnum;
    const mdat = monster_by_pmidx(mndx);
    let raceLocal = null;
    // C ref: polyself.c:1085-1088 — orc captains and Uruk-hai are the two orcs
    // that KEEP mndx (and so get no player-race cap), because they retain
    // 18/100 where a hero orc is limited to 18/50.
    if (is_orc_flag(mdat)) {
        if (mndx !== PM_URUK_HAI() && mndx !== PM_ORC_CAPTAIN())
            raceLocal = RACE_LOCAL.ORC;
    } else if (is_elf_flag(mdat)) raceLocal = RACE_LOCAL.ELF;
    else if (is_dwarf_flag(mdat)) raceLocal = RACE_LOCAL.DWARF;
    else if (is_gnome_flag(mdat)) raceLocal = RACE_LOCAL.GNOME;
    // C's is_human() arm is #if 0'd out ("use the mons[] value for humans"),
    // but character_race(PM_HUMAN) still answers the human race, so the
    // placeholder keeps human bounds.
    else if (mndx === PM_HUMAN) raceLocal = RACE_LOCAL.HUMAN;

    if (raceLocal != null) {
        const amax = race_attrmax_of(raceLocal);
        return amax[A_STR];
    }
    if (strongmonst_flag(mdat)) {
        const liveH = is_giant_flag(mdat) && !is_undead_flag(mdat);
        // attrib.h:36-37 STR18(x) == 18+x, STR19(x) == 100+x.  This used to
        // return a bare 19 for STR19(19); 19 is the ENCODING for 18/01, so
        // every live giant form showed St:18/01 instead of St:19.
        return liveH ? 119 : 118;
    }
    return 18;
}

// C ref: role.c races[].individual / .noun as consumed by polyself.c newman().
// role.js's races[] carries noun/adj but not the RoleName `individual`, which
// in C is {"man","woman"} for human and {0,0} for every other player race.
function urace_newform(female) {
    const idx = Number.isInteger(game.initrace)
        ? game.initrace
        : races.findIndex((r) => r.name?.toLowerCase() === String(game.initrace || '').toLowerCase());
    const race = races[idx >= 0 ? idx : 0] || races[0];
    if (race?.name === 'human') return female ? 'woman' : 'man';
    return race?.noun || 'human';
}

// C ref: attrib.c redist_attr() — reroll AMAX for every attribute but Int/Wis
// after a level change (newman()).  ATTRMAX/ATTRMIN read the hero's fixed
// race bounds (gu.urace), unaffected by the current polymorphed form.
function redist_attr() {
    const u = game.u;
    const attrmax = race_attrmax();
    const attrmin = race_attrmin();
    for (let i = 0; i < A_MAX; i++) {
        if (i === A_INT || i === A_WIS) continue;
        const tmp = u.amax.a[i];
        u.amax.a[i] += (rn2(5) - 2);
        if (u.amax.a[i] > attrmax[i]) u.amax.a[i] = attrmax[i];
        if (u.amax.a[i] < attrmin[i]) u.amax.a[i] = attrmin[i];
        u.acurr.a[i] = Math.trunc((u.acurr.a[i] * u.amax.a[i]) / tmp);
        if (u.acurr.a[i] < attrmin[i]) u.acurr.a[i] = attrmin[i];
    }
}

// C ref: do_name.c pmname(pm, mgender) — a NAMS() species carries distinct
// male/female names ("gnome lord"/"gnome lady", "priest"/"priestess"), and
// every polyself message prints the one matching flags.female.  Using
// mons[].pmnames[NEUTRAL] instead makes a female hero "turn into a gnome
// lord".  Lazily imported: uhitm.js owns the gendered-name map and pulling it
// in statically would put polyself.js on uhitm's import chain.
let _mon_pmname = null;
export async function pmname_of(mdat, female) {
    if (!_mon_pmname) ({ mon_pmname: _mon_pmname } = await import('./uhitm.js'));
    return _mon_pmname({ data: mdat, female: !!female });
}

// C ref: polyself.c polymon(mntmp) — (try to) make a mntmp monster out of the
// player.  The gender-flip roll for a form with no fixed gender is gated by
// gs.sex_change_ok (game.sex_change_ok here), which polyself() raises only
// around its final newman()/polymon() call — were/vampire shifts and the
// stone-golem rescue never roll it.
export async function polymon(mntmp) {
    const u = game.u;
    let mdatNew = monster_by_pmidx(mntmp);
    if (!mdatNew) return 0;
    const olddat = youmonst_data_pub();
    const sticking = sticks(olddat) && !!u.ustuck && !u.uswallow;
    const was_blind = !!Blind();
    const was_hiding_under = !!u.uundetected && hides_under_flag(olddat);
    let dochange = false, was_expelled = false;

    if ((game.mvitals?.[mntmp]?.mvflags ?? 0) & 0x02 /* G_GENOD */) {
        await You_feel(`rather ${await pmname_of(mdatNew, game.flags.female)}-ish.`);
        exercise(A_WIS, true);
        return 0;
    }

    u.uconduct = u.uconduct || {};
    // `undefined++` is NaN, and NaN is falsy forever: the counter never left 0
    // so #conduct always said "You have never changed form."
    u.uconduct.polyselfs = u.uconduct.polyselfs | 0;
    if (!u.uconduct.polyselfs++) {
        livelog_printf(LL_CONDUCT,
            `changed form for the first time, becoming ${an(await pmname_of(mdatNew, game.flags.female))}`);
    }

    await exercise(A_CON, false);
    exercise(A_WIS, true);

    if (!u.Upolyd) {
        u.macurr = { a: (u.acurr.a || []).slice() };
        u.mamax = { a: (u.amax.a || []).slice() };
        u.mfemale = !!game.flags.female;
    } else {
        // C: `u.acurr = u.macurr` sets no disp.botl, so a pline before the new
        // form's stats are set still shows the old St on the status line.
        status_hold('str', acurr_eff(A_STR));
        status_hold('dex', acurr_eff(A_DEX));
        status_hold('con', acurr_eff(A_CON));
        status_hold('int', acurr_eff(A_INT));
        status_hold('wis', acurr_eff(A_WIS));
        status_hold('cha', acurr_eff(A_CHA));
        u.acurr = { a: (u.macurr.a || []).slice() };
        u.amax = { a: (u.mamax.a || []).slice() };
        hold_botl_rank();
        game.flags.female = !!u.mfemale;
        update_rank(); /* C's bot() derives the title from flags.female */
    }

    const ym = u;
    /* if stuck mimicking gold, stop immediately */
    if ((game.multi | 0) < 0 && ym?.m_ap_type === 2 /* M_AP_OBJECT */
        && olddat?.mlet !== 'm') {
        const { unmul } = await import('./vault.js');
        await unmul('');
    }
    /* if becoming a non-mimic, stop mimicking anything */
    if (mdatNew.mlet !== 'm') {
        u.m_ap_type = 0; /* M_AP_NOTHING */
        u.mappearance = 0;
    }
    if (is_male_flag(mdatNew)) {
        if (game.flags.female) dochange = true;
    } else if (is_female_flag(mdatNew)) {
        if (!game.flags.female) dochange = true;
    } else if (!is_neuter_flag(mdatNew) && mntmp !== u.ulycn) {
        if (game.sex_change_ok && !rn2(10)) dochange = true;
    }

    let ustuckNam = '';
    if (u.ustuck) {
        const { Some_Monnam } = await import('./do_name.js');
        ustuckNam = Some_Monnam(u.ustuck);
    }

    const turnedInto = game.u.umonnum !== mntmp;
    let buf = turnedInto ? '' : 'new ';
    if (dochange) {
        hold_botl_rank();
        game.flags.female = !game.flags.female;
        update_rank();
        buf += (is_male_flag(mdatNew) || is_female_flag(mdatNew)) ? '' : (game.flags.female ? 'female ' : 'male ');
    }
    buf += await pmname_of(mdatNew, game.flags.female);
    await pline(`You ${turnedInto ? 'turn into' : 'feel like'} ${an(buf)}!`);

    if (Stoned_u() && poly_when_stoned(mdatNew)) {
        /* poly_when_stoned already checked stone golem genocide */
        mntmp = PM_STONE_GOLEM;
        mdatNew = monster_by_pmidx(mntmp);
        const { make_stoned } = await import('./potion.js');
        await make_stoned(0, 'You turn to stone!', 0, null);
    }

    u.mtimedone = rn1(500, 500);
    const old_light = emits_light(u.data);
    u.umonnum = mntmp;
    set_uasmon(true);
    uasmon_light(old_light);
    /* callbacks below can re-enter code which changes the form again;
       stop configuring it once that happens */
    const my_generation = uasmon_generation;

    const newMaxStr = uasmon_maxStr();
    if (strongmonst_flag(mdatNew)) {
        u.acurr.a[A_STR] = newMaxStr;
        u.amax.a[A_STR] = newMaxStr;
    } else {
        u.amax.a[A_STR] = newMaxStr;
        if (u.acurr.a[A_STR] > u.amax.a[A_STR]) u.acurr.a[A_STR] = u.amax.a[A_STR];
    }

    if (Stone_resistance_u() && Stoned_u()) { /* parnes@eniac.seas.upenn.edu */
        const { make_stoned } = await import('./potion.js');
        await make_stoned(0, 'You no longer seem to be petrifying.', 0, null);
    }
    if (Sick_resistance_u() && Sick_u()) {
        const { make_sick } = await import('./potion.js');
        await make_sick(0, null, false, SICK_ALL);
        await pline('You no longer feel sick.');
    }
    if (Slimed_u()) {
        const { make_slimed } = await import('./potion.js');
        if (flaming(youmonst_data_pub()))
            await make_slimed(0, 'The slime burns away!');
        else if (mntmp === PM_GREEN_SLIME)
            await make_slimed(0, null); /* do it silently */
    }
    await check_strangling(false); /* maybe stop strangling */
    if (nohands(youmonst_data_pub())) {
        const { make_glib } = await import('./potion.js');
        await make_glib(0);
    }

    // C ref: polyself.c polymon() — `u.mhmax = ...; u.mh = u.mhmax;` set no
    // disp.botl.  When a pline between set_uasmon() and here already ran bot()
    // (check_strangling(FALSE)'s "You are no longer being strangled."), the
    // status row keeps showing u.mh/u.mhmax as that bot() drew them (HP:0(0)
    // for a hero polymorphing from human form) until a later bot().
    hold_botl_hp();
    const mlvl = mdatNew.mlevel | 0;
    if (mdatNew.mlet === 'D' && mntmp >= PM_GRAY_DRAGON) {
        // C ref: polyself.c:858 In_endgame ? 8*mlvl : 4*mlvl + d(mlvl,4).
        u.mhmax = In_endgame(u.uz) ? (8 * mlvl) : (4 * mlvl + d(mlvl, 4));
    } else if (is_golem(mdatNew)) {
        // C ref: golems.c golemhp(type) — a fixed per-species table, NOT
        // mlvl*10 (straw/paper are 20 at mlevel 3/3, clay is 70 at 11...).
        u.mhmax = golemhp(mntmp);
    } else {
        u.mhmax = !mlvl ? rnd(4) : d(mlvl, 8);
        // C ref: polyself.c:869 — an elemental on its own home plane is 3x.
        if (is_home_elemental(mdatNew)) u.mhmax *= 3;
    }
    u.mh = u.mhmax;

    if ((u.ulevel || 1) < mlvl) {
        u.mtimedone = Math.floor(u.mtimedone * (u.ulevel || 1) / mlvl);
    }

    if (game.uskin && mntmp !== armor_to_dragon(game.uskin.otyp))
        await skinback(false);
    // C ref: polyself.c polymon() — the new form's u.mh/u.mhmax leave disp.botl
    // dirty, so the NEXT pline()'s flush_screen(1) runs bot(), and bot()
    // recomputes BL_CAP from a live near_capacity().  That pline is
    // break_armor()'s "You shrink out of your <cloak>!", which is why seed0108
    // step 78 shows "Burdened" on its --More-- while AC is still the
    // pre-find_ac() value.  This port's status row is live except for the
    // capacity field, which encumber_msg() publishes, so publish it here.
    game._curcap = near_capacity();
    await break_armor();
    await drop_weapon(1);
    /* break_armor() -> Boots_off() -> spoteffects() and drop_weapon()
       releasing an invoked levitation artifact can revert the form */
    if (uasmon_generation !== my_generation)
        return 1;
    find_ac(); /* (repeated below) */
    /* if hiding under something and can't hide anymore, unhide now;
       but don't auto-hide when not already hiding-under */
    if (was_hiding_under && !hides_under_flag(youmonst_data_pub()))
        u.uundetected = 0;

    // C ref: polyself.c:891-893 — DRAWS rn1(6,2).  Changing form while in a
    // pit resets the escape countdown.
    if (u.utrap && u.utraptype === TT_PIT) set_utrap(rn1(6, 2), TT_PIT);
    if (was_blind && !Blind()) { /* previous form was eyeless */
        u.blinded = 1;           /* set_itimeout(&HBlinded, 1L) */
        const { make_blinded_hero } = await import('./potion.js');
        await make_blinded_hero(0, true); /* remove blindness */
    }
    newsym(u.ux, u.uy); /* Change symbol */

    /* you now know what an egg of your type looks like */
    if (lays_eggs_flag(youmonst_data_pub())) {
        const { learn_egg_type } = await import('./timeout.js');
        const { egg_type_from_parent } = await import('./mon.js');
        await learn_egg_type(mntmp);
        /* make queen bees recognize killer bee eggs */
        await learn_egg_type(egg_type_from_parent(mntmp, true));
    }

    const newdat = youmonst_data_pub();
    const unsolid_new = (mflags1_of(newdat) & M1_UNSOLID) !== 0;
    if (u.uswallow && u.ustuck) {
        /* if new form can't be swallowed, make engulfer expel hero */
        const usiz = newdat?.msize ?? 0;
        if (unsolid_new || usiz >= MZ_HUGE
            || ((u.ustuck.data?.msize ?? 0) < usiz && !is_whirly(u.ustuck.data))) {
            let expels_mesg = true;
            if (unsolid_new) {
                const { canspotmon } = await import('./uhitm.js');
                if (canspotmon(u.ustuck)) {
                    const { Monnam } = await import('./do_name.js');
                    ustuckNam = Monnam(u.ustuck);
                }
                await pline(`${ustuckNam} can no longer contain you.`);
                expels_mesg = false;
            }
            const { expels } = await import('./mhitu.js');
            await expels(u.ustuck, u.ustuck.data, expels_mesg);
            was_expelled = true;
            /* expels() ends in spoteffects(), which can revert the hero */
            if (uasmon_generation !== my_generation)
                return 1;
        }
    } else if (u.ustuck && !sticking && (sticks(newdat) || unsolid_new)) {
        /* being held; if now capable of holding, make holder release */
        const { canspotmon } = await import('./uhitm.js');
        if (canspotmon(u.ustuck)) {
            const { Monnam } = await import('./do_name.js');
            ustuckNam = Monnam(u.ustuck);
        }
        set_ustuck(null);
        await pline(`${ustuckNam} loses its grip on you.`);
    } else if (sticking && !sticks(newdat)) {
        /* was holding onto u.ustuck but no longer capable of that */
        await uunstick();
    }

    if (u.usteed) {
        if (touch_petrifies(u.usteed.data) && !Stone_resistance_u() && rnl(3)) {
            const { mon_nam } = await import('./do_name.js');
            await pline(`${no_longer_petrify_resistant} touch ${mon_nam(u.usteed)}.`);
            await instapetrify(`riding ${an(await pmname_of(u.usteed.data, !!u.usteed.female))}`);
        }
        const { can_ride, dismount_steed } = await import('./steed.js');
        if (!can_ride(u.usteed))
            await dismount_steed(DISMOUNT_POLY);
    }
    /* dismount_steed() -> teleds() -> spoteffects(), and instapetrify()
       above can call polymon() directly */
    if (uasmon_generation !== my_generation)
        return 1;

    find_ac();
    const Lev = Levitation_hero();
    const Fly = Flying_hero();
    if (((!Lev && !u.ustuck && !Fly && is_pool_or_lava(u.ux, u.uy))
         || (u.uinwater && !Swimming_hero()))
        /* if expelled above, expels() already called spoteffects() */
        && !was_expelled) {
        const { spoteffects } = await import('./trap.js');
        await spoteffects(true);
        if (uasmon_generation !== my_generation)
            return 1;
    }
    if (fromform('Passes_walls') && u.utrap
        && (u.utraptype === TT_INFLOOR || u.utraptype === TT_BURIEDBALL)) {
        if (u.utraptype === TT_INFLOOR) {
            await pline('The rock seems to no longer trap you.');
        } else {
            await pline('The buried ball is no longer bound to you.');
            const { buried_ball_to_freedom } = await import('./dig.js');
            await buried_ball_to_freedom();
        }
        await (await import('./trap.js')).reset_utrap(true);
    } else if ((mntmp === PM_FIRE_ELEMENTAL || mntmp === PM_SALAMANDER)
               && u.utrap && u.utraptype === TT_LAVA) {
        await pline(`The ${hliquid('lava')} now feels soothing.`);
        await (await import('./trap.js')).reset_utrap(true);
    }
    const amorph = (mflags1_of(newdat) & M1_AMORPHOUS) !== 0;
    if (amorph || is_whirly(newdat) || unsolid_new) {
        if (u.uball) {
            await pline('You slip out of the iron chain.');
            const { unpunish } = await import('./read.js');
            unpunish();
        } else if (u.utrap && u.utraptype === TT_BURIEDBALL) {
            await pline('You slip free of the buried ball and chain.');
            const { buried_ball_to_freedom } = await import('./dig.js');
            await buried_ball_to_freedom();
        }
    }
    if (u.utrap && (u.utraptype === TT_WEB || u.utraptype === TT_BEARTRAP)
        && (amorph || is_whirly(newdat) || unsolid_new
            || ((newdat?.msize ?? 0) <= MZ_SMALL && u.utraptype === TT_BEARTRAP))) {
        await pline(`You are no longer stuck in the ${u.utraptype === TT_WEB ? 'web' : 'bear trap'}.`);
        await (await import('./trap.js')).reset_utrap(true);
    }
    if (webmaker(newdat) && u.utrap && u.utraptype === TT_WEB) {
        await pline('You orient yourself on the web.');
        await (await import('./trap.js')).reset_utrap(true);
    }
    await check_strangling(true); /* maybe start strangling */

    game.botl = true;
    // C ref: polyself.c:1016-1018 — vision_full_recalc + see_monsters().  A
    // blind hero keeps a stale monster glyph on screen until something
    // newsym()s that square; without this pass the pre-poly 'e' never cleared.
    game.vision_full_recalc = 1;
    await see_monsters();
    await encumber_msg();

    const { retouch_equipment } = await import('./artifact.js');
    await retouch_equipment(2);
    /* a cross-aligned artifact blast here can take u.mh below 1 and
       rehumanize(); stone-to-flesh can call polymon() directly */
    if (uasmon_generation !== my_generation)
        return 1;
    if (!game.uarmg)
        await selftouch(no_longer_petrify_resistant);

    if (game.flags.verbose) {
        const mightHide = is_hider_flag(mdatNew) || hides_under_flag(mdatNew);
        if (can_breathe(mdatNew)) await pline('Use the command #monster to use your breath weapon.');
        if (has_spit(mdatNew)) await pline('Use the command #monster to spit venom.');
        if (mdatNew.mlet === 'n') await pline('Use the command #monster to remove an iron ball.');
        if (has_gaze(mdatNew)) await pline('Use the command #monster to gaze at monsters.');
        if (mightHide && webmaker(mdatNew)) await pline('Use the command #monster to hide or to spin a web.');
        else if (mightHide) await pline('Use the command #monster to hide.');
        else if (webmaker(mdatNew)) await pline('Use the command #monster to spin a web.');
        if (is_were_flag(mdatNew)) await pline('Use the command #monster to summon help.');
        if (u.umonnum === PM_GREMLIN) await pline('Use the command #monster to multiply in a fountain.');
        if (is_unicorn_pm(mdatNew)) await pline('Use the command #monster to use your horn.');
        if (is_mind_flayer_pm(mdatNew)) await pline('Use the command #monster to emit a mental blast.');
        if (msound_of(mdatNew) === MS_SHRIEK) await pline('Use the command #monster to shriek.');
        if (is_vampire_pm(mdatNew) || is_vampshifter_u()) await pline('Use the command #monster to change shape.');
        // C ref: polyself.c:1069-1073 — the giant/electric eel exclusion is on
        // the FORM, and eggs_in_water() picks the verb.
        if (lays_eggs_flag(mdatNew) && game.flags.female
            && !(mdatNew.pmidx === PM_GIANT_EEL || mdatNew.pmidx === PM_ELECTRIC_EEL)) {
            await pline(`Use the command #sit to ${eggs_in_water(mdatNew) ? 'spawn in the water' : 'lay an egg'}.`);
        }
    }
    return 1;
}

// C ref: polyself.c change_sex(); svp.pl_character takes the new sex's role
// name here (polyself.c:324-327) and nowhere else after character creation.
export function change_sex() {
    const u = game.u;
    const ptr = youmonst_data_pub();
    hold_botl_rank();
    if (!u.Upolyd
        || (!is_male_flag(ptr) && !is_female_flag(ptr) && !is_neuter_flag(ptr)))
        game.flags.female = !game.flags.female;
    if (u.Upolyd) /* poly'd: also change saved sex */
        u.mfemale = !u.mfemale;
    game.pl_character = (u.Upolyd ? u.mfemale : game.flags.female) && game.urole.name.f
        ? game.urole.name.f : game.urole.name.m;
    if (!u.Upolyd) {
        u.umonnum = u.umonster;
    } else if (u.umonnum === PM_AMOROUS_DEMON) {
        game.flags.female = !game.flags.female;
        set_uasmon();
    }
    /* C's status line derives the title from flags.female at every bot(); this
       port caches it in urole.rank.m (exper.js update_rank), so refresh it. */
    update_rank();
}

// C ref: polyself.c polyman(fmt, arg) + newman() — fail-to-poly / werecritter
// path: revert to human form, with a level/attribute/HP/PW reroll.
export async function newman() {
    const u = game.u;
    const oldlvl = u.ulevel || 1;
    let newlvl = oldlvl + rn1(5, -2);
    if (newlvl > 127 || newlvl < 1) {
        // C ref: polyself.c:343-344 `goto dead` — jumps straight past
        // u.ulevel's own assignment (line 358) and every reroll below
        // (adjabil, rndexp, redist_attr, per-level newhp()/newpw(),
        // rn1(500,500)); the hero's level/HP/attributes are left exactly as
        // they were ("old level is still intact (in case of lifesaving)").
        await newman_dead();
        return;
    }
    const MAXULEV = 30;
    if (newlvl > MAXULEV) newlvl = MAXULEV;
    if (newlvl < oldlvl) u.ulevelmax = (u.ulevelmax || oldlvl) - (oldlvl - newlvl);
    if ((u.ulevelmax || 0) < newlvl) u.ulevelmax = newlvl;
    // C ref: polyself.c:358 — u.ulevel changes with no disp.botl, so adjabil()'s
    // "You feel stealthy!" --More-- still shows the pre-newman Xp and rank.
    hold_botl_xl();
    u.ulevel = newlvl;

    const oldgend = poly_gender();
    // C ref: polyself.c newman() — `if (gs.sex_change_ok && !rn2(10))`.
    if (game.sex_change_ok && !rn2(10))
        change_sex();

    await adjabil(oldlvl, u.ulevel, (msg) => pline(msg));

    u.uexp = rndexp(false);

    redist_attr();

    let hpmax = u.uhpmax || 0;
    for (let i = 0; i < oldlvl; i++) hpmax -= (u.uhpinc?.[i] || 0);
    hpmax = rounddiv(hpmax * rn1(4, 8), 10);
    for (let i = 0; (u.ulevel = i) < newlvl; i++) hpmax += newhp();
    if (hpmax < u.ulevel) hpmax = u.ulevel;
    u.uhp = rounddiv((u.uhp || 0) * hpmax, u.uhpmax || 1);
    setuhpmax(hpmax, true); /* might reduce u.uhp */

    let enmax = u.uenmax || 0;
    for (let i = 0; i < oldlvl; i++) enmax -= (u.ueninc?.[i] || 0);
    enmax = rounddiv(enmax * rn1(4, 8), 10);
    for (let i = 0; (u.ulevel = i) < newlvl; i++) enmax += newpw();
    if (enmax < u.ulevel) enmax = u.ulevel;
    u.uen = rounddiv((u.uen || 0) * enmax, (u.uenmax || 1) < 1 ? 1 : (u.uenmax || 1));
    u.uenmax = enmax;

    u.uhunger = rn1(500, 500);
    if (Sick_u()) {
        const { make_sick } = await import('./potion.js');
        await make_sick(0, null, false, SICK_ALL);
    }
    if (Stoned_u()) {
        const { make_stoned } = await import('./potion.js');
        await make_stoned(0, null, 0, null);
    }

    // C ref: polyself.c:419-435 — a non-positive rerolled HP either survives
    // at 1 HP (Polymorph_control, "even when Stunned || Unaware") or falls
    // into the same dead: arm the out-of-range newlvl check above uses,
    // except u.ulevel/HP HAVE already been rerolled here (they stay as-is).
    if (u.uhp <= 0) {
        if (Polymorph_control()) {
            if (u.uhp <= 0) u.uhp = 1;
        } else {
            await newman_dead();
            return;
        }
    }

    await newuhs(false);
    update_rank();

    // C ref: polyself.c:446-450 — newform = races[].individual.f/.m, else
    // races[].noun.  Only human has an individual noun ("man"/"woman"); an
    // elf/dwarf/gnome/orc hero gets "You feel like a new elf!" etc.  The
    // gender read is the SAVED one (u.mfemale while Upolyd), not the current
    // form's, because polyman() below is about to restore it.
    const newform = urace_newform(u.Upolyd ? !!u.mfemale : !!game.flags.female);
    await polyman('You feel like a new %s!', newform);

    const newgend = poly_gender();
    /* C ref: polyself.c:446-452 — newman() bypasses achievements for new
       ranks attained and doesn't log "new <form>" when that isn't
       accompanied by a level change. */
    if (newlvl !== oldlvl)
        livelog_printf(LL_MINORAC,
                       `became experience level ${newlvl} as a new ${newform}`);
    else
        livelog_newform(true, oldgend, newgend);

    if (Slimed_u()) {
        await pline('Your body transforms, but there is still slime on you.');
        const { make_slimed } = await import('./potion.js');
        await make_slimed(10, null);
    }

    game.botl = true;
    await see_monsters();
    await encumber_msg();

    const { retouch_equipment } = await import('./artifact.js');
    await retouch_equipment(2);
    if (!game.uarmg)
        await selftouch(no_longer_petrify_resistant);
}

// C ref: polyself.c:424-433, the `dead:` label newman() falls into either
// straight from the out-of-range newlvl check or from a non-positive
// rerolled HP without Polymorph_control.  done(DIED) is C's own done(), so a
// declined wizard/explore-mode "Die?" (or an amulet of life saving) survives
// it exactly the way any other death does; C's comment "must have been
// life-saved to get here" is why only newuhs()+encumber_msg() follow — no
// polyman() "You feel like a new %s!", because the level/form roll never
// took effect.
async function newman_dead() {
    await urgent_topl("Your new form doesn't seem healthy enough to survive.");
    const { done, DIED } = await import('./end.js');
    game._killer_name = 'killed by an unsuccessful polymorph';  // KILLED_BY_AN
    await done(DIED);
    await newuhs(false);
    await encumber_msg();
}

// C ref: polyself.c polyman(fmt, arg) — the shared "return to human form"
// tail used by both newman() and (eventually) rehumanize().
async function polyman(fmt, arg) {
    const u = game.u;
    const was_blind = Blind();
    const had_see_invis = See_invisible_hero();
    const sticking = sticks(u.data) && !!u.ustuck && !u.uswallow;
    const old_light = emits_light(u.data);
    if (u.Upolyd) {
        u.acurr = { a: (u.macurr.a || []).slice() };
        u.amax = { a: (u.mamax.a || []).slice() };
        u.umonnum = u.umonster;
        hold_botl_rank();
        game.flags.female = !!u.mfemale;
        update_rank();
    }
    set_uasmon();
    uasmon_light(old_light);

    u.mh = u.mhmax = 0;
    u.mtimedone = 0;
    await skinback(false);
    u.uundetected = 0;

    if (sticking)
        await uunstick();
    find_ac();
    // C ref: polyself.c:223-228 — leaving a form that mimics something (also the
    // slime countdown's green-slime hack) stops the mimicry.
    if (u.m_ap_type) {
        if ((game.multi | 0) < 0) {
            const { unmul } = await import('./vault.js');
            await unmul('');
        }
        u.m_ap_type = 0;
        u.mappearance = 0;
    }

    newsym(u.ux, u.uy);

    // C's rehumanize() uses urgent_pline here.  It must override WIN_STOP when
    // the fatal form damage was acknowledged with ESC, otherwise the return
    // form (and the following sight-restoration message) disappears.
    await urgent_topl(fmt.replace('%s', arg));
    /* check whether player foolishly genocided self while poly'd */
    if (ugenocided()) {
        /* intervening activity might have clobbered genocide info */
        const { find_delayed_killer, dealloc_killer, done } = await import('./end.js');
        const { POLYMORPH, GENOCIDED, KILLED_BY } = await import('./const.js');
        const kptr = find_delayed_killer(POLYMORPH);

        game.killer = game.killer || { name: '', format: KILLED_BY, id: 0, next: null };
        if (kptr && kptr.name) {
            game.killer.format = kptr.format;
            game.killer.name = kptr.name;
        } else {
            game.killer.format = KILLED_BY;
            game.killer.name = 'self-genocide';
        }
        dealloc_killer(kptr);
        await done(GENOCIDED);
    }

    if (See_invisible_hero() !== had_see_invis) {
        const { set_mimic_blocking } = await import('./display.js');
        set_mimic_blocking(); /* See_invisible just toggled */
    }

    if (u.twoweap) {
        const { could_twoweap } = await import('./wield.js');
        if (!could_twoweap(youmonst_data_pub())) {
            const { untwoweapon } = await import('./invent.js');
            await untwoweapon();
        }
    }

    // C ref: polyself.c:254-256 — DRAWS rn1(6,2).  Reverting to human while in
    // a pit resets the escape countdown, exactly as polymon() does.
    if (u.utrap && u.utraptype === TT_PIT) set_utrap(rn1(6, 2), TT_PIT);
    if (was_blind && !Blind()) { /* reverting from eyeless */
        status_hold('blind', false); /* no bot() until toggle_blindness() */
        u.blinded = 1;           /* set_itimeout(&HBlinded, 1L) */
        const { make_blinded_hero } = await import('./potion.js');
        await make_blinded_hero(0, true); /* remove blindness */
    }
    await check_strangling(true);

    {
        const { Levitation_fu, spoteffects } = await import('./trap.js');
        if (!Levitation_fu() && !u.ustuck && is_pool_or_lava(u.ux, u.uy))
            await spoteffects(true);
    }

    await see_monsters();
}


// ── polyself.c polyself() and its name-resolution helpers ────────────────────

// C ref: include/defsym.h MONSYM(idx, ch, basename, sym, desc) — the monster
// CLASS table.  name_to_monclass() matches a typed word against `desc`, so a
// controlled polymorph accepts "dragon", "major demon" or "ant or other
// insect" as readily as the class letter.  Transcribed whole: a subset
// covering only the classes one corpus happens to name answers 0 (== "I've
// never heard of such monsters") for every other class.
const DEF_MONSYMS = [
    [1, 'a', 'ant or other insect'], [2, 'b', 'blob'], [3, 'c', 'cockatrice'],
    [4, 'd', 'dog or other canine'], [5, 'e', 'eye or sphere'],
    [6, 'f', 'cat or other feline'], [7, 'g', 'gremlin'], [8, 'h', 'humanoid'],
    [9, 'i', 'imp or minor demon'], [10, 'j', 'jelly'], [11, 'k', 'kobold'],
    [12, 'l', 'leprechaun'], [13, 'm', 'mimic'], [14, 'n', 'nymph'],
    [15, 'o', 'orc'], [16, 'p', 'piercer'], [17, 'q', 'quadruped'],
    [18, 'r', 'rodent'], [19, 's', 'arachnid or centipede'],
    [20, 't', 'trapper or lurker above'], [21, 'u', 'unicorn or horse'],
    [22, 'v', 'vortex'], [23, 'w', 'worm'],
    [24, 'x', 'xan or other mythical/fantastic insect'], [25, 'y', 'light'],
    [26, 'z', 'zruty'], [27, 'A', 'angelic being'], [28, 'B', 'bat or bird'],
    [29, 'C', 'centaur'], [30, 'D', 'dragon'], [31, 'E', 'elemental'],
    [32, 'F', 'fungus or mold'], [33, 'G', 'gnome'], [34, 'H', 'giant humanoid'],
    [35, 'I', 'invisible monster'], [36, 'J', 'jabberwock'],
    [37, 'K', 'Keystone Kop'], [38, 'L', 'lich'], [39, 'M', 'mummy'],
    [40, 'N', 'naga'], [41, 'O', 'ogre'], [42, 'P', 'pudding or ooze'],
    [43, 'Q', 'quantum mechanic'], [44, 'R', 'rust monster or disenchanter'],
    [45, 'S', 'snake'], [46, 'T', 'troll'], [47, 'U', 'umber hulk'],
    [48, 'V', 'vampire'], [49, 'W', 'wraith'], [50, 'X', 'xorn'],
    [51, 'Y', 'apelike creature'], [52, 'Z', 'zombie'], [53, '@', 'human or elf'],
    [54, ' ', 'ghost'], [55, "'", 'golem'], [56, '&', 'major demon'],
    [57, ';', 'sea monster'], [58, ':', 'lizard'], [59, '~', 'long worm tail'],
    [60, ']', 'mimic'],
];
const MAXMCLASSES = 61;
const S_MIMIC_CLS = 13, S_MIMIC_DEF_CLS = 60, S_WORM_CLS = 23,
      S_WORM_TAIL_CLS = 59, S_INVISIBLE_CLS = 35, S_LICH_CLS = 38,
      S_DRAGON_CLS = 30, S_DEMON_CLS = 56, S_XAN_CLS = 24, S_EEL_CLS = 57;

// C ref: monsym.h def_char_to_monclass(ch).
function def_char_to_monclass(ch) {
    for (const [idx, sym] of DEF_MONSYMS) if (sym === ch) return idx;
    return MAXMCLASSES;
}

// Native name and polymorph loops exclude extension species.
import { NUMMONS as NATIVE_MONSTER_COUNT } from './disprng.js';
const LOW_PM_IDX = 0, NON_PM = -1;
let _SPECIAL_PM = -1;
function NUMMONS() {
    return NATIVE_MONSTER_COUNT;
}
function SPECIAL_PM() {
    if (_SPECIAL_PM < 0) _SPECIAL_PM = name_to_pmidx('long worm tail');
    return _SPECIAL_PM;
}
// Two mons[] rows share a name for each werecreature (animal form first, then
// the '@' human form), so the alt-spelling table has to address them by
// occurrence rather than by name_to_pmidx()'s first-hit answer.
function nth_pmidx_by_name(name, nth) {
    let seen = 0;
    for (let i = 0; i < NUMMONS(); i++)
        if (monster_by_pmidx(i)?.name === name && seen++ === nth) return i;
    return NON_PM;
}

// C ref: mondata.c name_to_monplus()'s alt_spl names[] — alternate spellings,
// outdated names and irregular plurals, matched as a whole leading WORD before
// the mons[] scan.  Table order is C's; first match wins.  Entries whose
// target species this port's mons[] slice lacks resolve to NON_PM and fall
// through to the general scan rather than being dropped from the table.
const ALT_SPELLINGS = [
    ['grey dragon', 'gray dragon', 2], ['baby grey dragon', 'baby gray dragon', 2],
    ['grey unicorn', 'gray unicorn', 2], ['grey ooze', 'gray ooze', 2],
    ['gray-elf', 'Grey-elf', 2], ['mindflayer', 'mind flayer', 2],
    ['master mindflayer', 'master mind flayer', 2],
    ['aligned priest', 'aligned cleric', 0], ['aligned priestess', 'aligned cleric', 1],
    ['high priest', 'high cleric', 0], ['high priestess', 'high cleric', 1],
    ['master of thief', 'Master of Thieves', 2], ['master thief', 'Master of Thieves', 2],
    ['master of assassin', 'Master Assassin', 2],
    ['master-lich', 'master lich', 2], ['masterlich', 'master lich', 2],
    ['invisible stalker', 'stalker', 2], ['high-elf', 'elven monarch', 2],
    ['wood-elf', 'Woodland-elf', 2], ['wood elf', 'Woodland-elf', 2],
    ['woodland nymph', 'wood nymph', 2], ['halfling', 'hobbit', 2],
    ['genie', 'djinni', 2],
    ['human wererat', ['wererat', 1], 2], ['human werejackal', ['werejackal', 1], 2],
    ['human werewolf', ['werewolf', 1], 2],
    ['rat wererat', ['wererat', 0], 2], ['jackal werejackal', ['werejackal', 0], 2],
    ['wolf werewolf', ['werewolf', 0], 2],
    ['ki rin', 'ki-rin', 2], ['kirin', 'ki-rin', 2], ['uruk hai', 'Uruk-hai', 2],
    ['orc captain', 'orc-captain', 2], ['woodland elf', 'Woodland-elf', 2],
    ['green elf', 'Green-elf', 2], ['grey elf', 'Grey-elf', 2],
    ['gray elf', 'Grey-elf', 2],
    ['elf lady', 'elf-noble', 1], ['elf lord', 'elf-noble', 0],
    ['elf noble', 'elf-noble', 2], ['olog hai', 'Olog-hai', 2],
    ['arch lich', 'arch-lich', 2], ['archlich', 'arch-lich', 2],
    ['incubi', 'amorous demon', 0], ['succubi', 'amorous demon', 1],
    ['violet fungi', 'violet fungus', 2], ['homunculi', 'homunculus', 2],
    ['baluchitheria', 'baluchitherium', 2], ['lurkers above', 'lurker above', 2],
    ['cavemen', 'cave dweller', 0], ['cavewomen', 'cave dweller', 1],
    ['watchmen', 'watchman', 2], ['djinn', 'djinni', 2], ['mumakil', 'mumak', 2],
    ['erinyes', 'erinys', 2],
];

// Every pmnames[] slot of every mons[] row: [name, pmidx, mgender].  C's
// name_to_monplus() walks mons[] rows in index order and, within a row, MALE
// then FEMALE then NEUTRAL, keeping the LONGEST match — so build the rows in
// that same order.
let _PMNAME_ROWS = null;
function pmnameRows() {
    if (_PMNAME_ROWS) return _PMNAME_ROWS;
    const rows = [];
    for (let i = 0; i < NUMMONS(); i++) {
        const mdat = monster_by_pmidx(i);
        if (!mdat) continue;
        // C ref: mondata.c name_to_monplus() `if (!mons[i].pmnames[mgend]) continue;`
        // — monst.c NAM(name) leaves pmnames[MALE] and pmnames[FEMALE] NULL, so
        // ONLY a NAMS(m,f,n) species offers a male/female slot.  Pushing the
        // neutral name as a MALE row made every ordinary species report
        // gender_name_var == MALE, which create_particular turns into MM_MALE and
        // makemon() then skips its `female = rn2(2)` roll.
        const male = pmname_of_pmidx(i, MGEND_MALE), female = pmname_of_pmidx(i, MGEND_FEMALE);
        const gendered = (male && male !== mdat.name) || (female && female !== mdat.name);
        if (gendered) {
            if (male) rows.push([male, i, MGEND_MALE]);
            if (female && female !== male) rows.push([female, i, MGEND_FEMALE]);
        }
        if (mdat.name) rows.push([mdat.name, i, MGEND_NEUTRAL]);
    }
    _PMNAME_ROWS = rows;
    return rows;
}

// C ref: mondata.c name_to_monplus(in_str, &remainder, &gender).  Returns
// { mntmp, gvariant, rest }: `rest` is the part of in_str after the matched
// name (C's *remainder_p), or null when nothing was matched/consumed.
// `gvariant` is the matched pmnames[] slot, or -1 when no monster matched.
// `forced` marks an alt_spl[] hit, which overwrites a caller's gender outright
// (a pmnames[] hit never lets NEUTRAL override an explicit male/female).
export function name_to_monplus(in_str) {
    in_str = String(in_str || '');
    let str = in_str, off = 0;
    let gvariant = -1, matchgend = -1;

    if (str.startsWith('a ')) off = 2;
    else if (str.startsWith('an ')) off = 3;
    else if (str.startsWith('the ')) off = 4;
    str = str.slice(off);

    const vi = str.toLowerCase().indexOf('vortices');
    if (vi >= 0) str = str.slice(0, vi + 4) + 'ex';
    else if (str.length > 3 && /ies$/i.test(str)
             && (str.length < 7 || !/zombies$/i.test(str)))
        str = str.slice(0, -3) + 'y';
    else if (str.length > 3 && /ves$/i.test(str)) str = str.slice(0, -3) + 'f';

    const lower = str.toLowerCase();
    for (const [alt, real, gh] of ALT_SPELLINGS) {
        if (!lower.startsWith(alt)) continue;
        const c = lower[alt.length];
        if (c !== undefined && c !== ' ' && c !== "'") continue;
        const pm = Array.isArray(real) ? nth_pmidx_by_name(real[0], real[1])
                                       : name_to_pmidx(real);
        if (pm >= LOW_PM_IDX)
            return { mntmp: pm, gvariant: gh, forced: true, rest: in_str.slice(off + alt.length) };
    }

    let mntmp = NON_PM, len = 0;
    for (const [nm, idx, mgend] of pmnameRows()) {
        const nl = nm.length;
        if (nl <= len || !lower.startsWith(nm.toLowerCase())) continue;
        const rest = lower.slice(nl);
        if (rest === '') { mntmp = idx; len = nl; matchgend = mgend; break; }
        if (rest[0] === ' ' || rest === 's' || rest.startsWith('s ')
            || rest === "'" || rest.startsWith("' ") || rest === "'s"
            || rest.startsWith("'s ") || rest === 'es' || rest.startsWith('es ')) {
            mntmp = idx; len = nl; matchgend = mgend;
        }
    }
    if (mntmp === NON_PM) {
        const out = { title_length: 0 };
        mntmp = title_to_mon(str, out);
        len = out.title_length;
    }
    if (matchgend !== -1) gvariant = matchgend;
    return { mntmp, gvariant, rest: len ? in_str.slice(off + len) : null };
}

// C ref: mondata.c name_to_mon(in_str, &gender); gvariant is NEUTRAL when
// nothing set the gender (callers that pass no gender variable ignore it).
export function name_to_mon(in_str) {
    const r = name_to_monplus(in_str);
    return { mntmp: r.mntmp, gvariant: r.gvariant === -1 ? MGEND_NEUTRAL : r.gvariant };
}

// C ref: mondata.c name_to_monclass(in_str, mndx_p).  klass is 0 for no match.
const CLASS_FALSEMATCH = ['an', 'the', 'or', 'other', 'or other'];
const CLASS_TRUEMATCH = [
    ['long worm', 'long worm', 0], ['demon', null, S_DEMON_CLS],
    ['devil', null, S_DEMON_CLS], ['bug', null, S_XAN_CLS],
    ['fish', null, S_EEL_CLS],
];
export async function name_to_monclass(in_str) {
    let mndx = NON_PM;
    const s = String(in_str || '');
    if (!s) return { klass: 0, mndx };
    if (s.length === 1) {
        let i = def_char_to_monclass(s);
        if (i === S_MIMIC_DEF_CLS) i = S_MIMIC_CLS;
        else if (i === S_WORM_TAIL_CLS) { i = S_WORM_CLS; mndx = name_to_pmidx('long worm'); }
        else if (i === MAXMCLASSES) i = (s === 'I') ? S_INVISIBLE_CLS : 0;
        return { klass: i, mndx };
    }
    if (s.toLowerCase() === 'long') return { klass: 0, mndx };
    const sing = String(makesingular(s));
    const lower = sing.toLowerCase();
    if (CLASS_FALSEMATCH.includes(lower)) return { klass: 0, mndx };
    for (const [nm, monName, klass] of CLASS_TRUEMATCH) {
        if (lower !== nm) continue;
        if (monName) {
            const pm = name_to_pmidx(monName);
            if (pm >= LOW_PM_IDX)
                return { klass: monster_by_pmidx(pm)?.mcls ?? 0, mndx: pm };
        }
        return { klass, mndx };
    }
    for (const [idx, , explain] of DEF_MONSYMS) {
        const x = explain.toLowerCase();
        const p = x.indexOf(lower);
        if (p < 0) continue;
        if (p !== 0 && x[p - 1] !== ' ') continue;
        const after = x[p + lower.length];
        if (after === undefined || after === ' ') return { klass: idx, mndx };
    }
    const found = name_to_mon(sing);
    if (found.mntmp !== NON_PM)
        return { klass: monster_by_pmidx(found.mntmp)?.mcls ?? 0, mndx: found.mntmp };
    return { klass: 0, mndx };
}

// C ref: makemon.c mk_gen_ok(mndx, mvflagsmask, genomask).
const G_UNIQ_F = 0x1000, G_NOHELL_F = 0x0800, G_HELL_F = 0x0400,
      G_NOGEN_F = 0x0200, G_FREQ_F = 0x0007, G_GENOD_F = 0x02;
function mvflags_of(mndx) { return game.mvitals?.[mndx]?.mvflags ?? 0; }
function geno_of(mndx) { return monster_by_pmidx(mndx)?.geno ?? 0; }
function mk_gen_ok(mndx, mvflagsmask, genomask) {
    if (mvflags_of(mndx) & mvflagsmask) return false;
    if (geno_of(mndx) & genomask) return false;
    return !is_placeholder_pm(mndx);
}

// C ref: makemon.c mkclass_poly(class) — a G_FREQ-weighted random member of a
// monster class, for a controlled polymorph that named a CLASS.  Genocided
// types are skipped, extinct ones are acceptable, and polyok() is deliberately
// NOT checked here (polyself() re-rolls).
export function mkclass_poly(klass) {
    let first, num = 0;
    for (first = LOW_PM_IDX; first < SPECIAL_PM(); first++)
        if (monster_by_pmidx(first)?.mcls === klass) break;
    if (first === SPECIAL_PM()) return NON_PM;

    let gmask = (G_NOGEN_F | G_UNIQ_F);
    if (rn2(9) || klass === S_LICH_CLS)
        gmask |= (In_hell(game.u?.uz) ? G_NOHELL_F : G_HELL_F);

    for (let last = first; last < SPECIAL_PM()
         && monster_by_pmidx(last)?.mcls === klass; last++)
        if (mk_gen_ok(last, G_GENOD_F, gmask)) num += geno_of(last) & G_FREQ_F;
    if (!num) return NON_PM;

    for (num = rnd(num); num > 0; first++)
        if (mk_gen_ok(first, G_GENOD_F, gmask)) num -= geno_of(first) & G_FREQ_F;
    first--; /* correct an off-by-one error */
    return first;
}

// C ref: obj.h Is_dragon_scales/Is_dragon_mail + polyself.c armor_to_dragon().
// objects[] runs GRAY..YELLOW scale mail then GRAY..YELLOW scales in the same
// colour order mons[] runs the adult dragons — the identity artifact.js:625
// already relies on for the inverse map.
let _dragonOtyps = null;
function dragonOtyps() {
    if (!_dragonOtyps) {
        const find = (nm) => OBJECTS.findIndex((o) => o && o.name === nm);
        _dragonOtyps = {
            mail0: find('gray dragon scale mail'), mail1: find('yellow dragon scale mail'),
            scal0: find('gray dragon scales'), scal1: find('yellow dragon scales'),
        };
    }
    return _dragonOtyps;
}
function Is_dragon_mail(obj) {
    const t = dragonOtyps();
    return !!obj && t.mail0 >= 0 && obj.otyp >= t.mail0 && obj.otyp <= t.mail1;
}
function Is_dragon_scales(obj) {
    const t = dragonOtyps();
    return !!obj && t.scal0 >= 0 && obj.otyp >= t.scal0 && obj.otyp <= t.scal1;
}
function Is_dragon_armor(obj) { return Is_dragon_mail(obj) || Is_dragon_scales(obj); }
function armor_to_dragon(atyp) {
    const t = dragonOtyps();
    if (t.mail0 >= 0 && atyp >= t.mail0 && atyp <= t.mail1)
        return PM_GRAY_DRAGON + (atyp - t.mail0);
    if (t.scal0 >= 0 && atyp >= t.scal0 && atyp <= t.scal1)
        return PM_GRAY_DRAGON + (atyp - t.scal0);
    return NON_PM;
}

// C ref: youprop.h Unchanging / Polymorph_control (youprop.js readers).
const PROP_UNCHANGING = 63;
const Unchanging = Unchanging_hero;
// timeout.c's polymorph countdown needs the same predicate (its Unchanging arm
// re-arms u.mtimedone instead of reverting).
export { Unchanging as Unchanging_poly };
const Polymorph_control = Polymorph_control_hero;
function Stunned() {
    return Stunned_hero();
}
// C ref: mondata.h your_race(ptr) == (mflags2 & gu.urace.selfmask).
const RACE_SELFMASK = { human: M2_HUMAN, elven: M2_ELF, dwarven: M2_DWARF,
    gnomish: M2_GNOME, orcish: M2_ORC };
function your_race_pm(mdat) {
    const mask = RACE_SELFMASK[game.urace?.adj] || 0;
    return !!mdat && (mflags2_of(mdat) & mask) !== 0;
}
function ismnum(x) { return Number.isInteger(x) && x >= LOW_PM_IDX && x < NUMMONS(); }
// C ref: objnam.c:1121 the_unique_pm() — pname monsters, the high cleric and the
// long worm tail are not "the"-prefixed; the Wizard of Yendor always is.
function the_unique_pm(mdat) {
    if (!mdat || type_is_pname(mdat)) return false;
    let uniq = ((mdat.geno | 0) & G_UNIQ_F) !== 0;
    if (mdat.name === 'high cleric' || mdat.name === 'long worm tail') uniq = false;
    if (mdat.name === 'Wizard of Yendor') uniq = true;
    return uniq;
}
function type_is_pname(mdat) { return !!mdat && (mflags2_of(mdat) & M2_PNAME) !== 0; }

// C ref: polyself.c rehumanize() — leave monster form.  Reached from the
// u.mtimedone countdown (timeout.c), from losing the form's last hit point
// (mhitu.c losehp), and from wizard-mode #polyself onto your own role.
// mhitu.js already dynamic-imports this name; until now polyself.js exported
// no such function, so that call silently did nothing and a poly'd hero could
// be beaten past 0 monster HP and stay in the form.
export async function rehumanize() {
    const u = game.u;
    const fp = u.uprops || {};
    const was_flying = !!Flying_hero();

    /* You can't revert back while unchanging */
    if (Unchanging()) {
        if ((u.mh | 0) < 1) {
            game._killer_name = 'killed while stuck in creature form'; /* NO_KILLER_PREFIX */
            const { done, DIED } = await import('./end.js');
            await done(DIED);
            /* can get to here if declining to die in explore or wizard mode;
               since we're wearing an amulet of unchanging we can't be wearing
               an amulet of life-saving */
            return; /* don't rehumanize after all */
        } else if (game.uamul && OBJECTS[game.uamul.otyp]?.oc_oprop === PROP_UNCHANGING) {
            await pline(`Your ${simpleonames(game.uamul)} fails!`);
            (await import('./o_init.js')).observe_object(game.uamul);
            makeknown(game.uamul.otyp);
        }
    }

    await polyman('You return to %s form!', game.urace?.adj || 'human');

    if ((u.uhp | 0) < 1) {
        /* can only happen if some bit of code reduces u.uhp instead of u.mh
           while poly'd */
        await pline('Your old form was not healthy enough to survive.');
        game._killer_name = `killed by reverting to unhealthy ${game.urace?.adj || 'human'} form`;
        const { done, DIED } = await import('./end.js');
        await done(DIED);
    }
    (await import('./hack.js')).nomul(0);

    game.botl = true;
    game.vision_full_recalc = 1;
    await encumber_msg();
    const { update_inventory } = await import('./invent.js');
    await update_inventory();
    if (was_flying && !Flying_hero() && u.usteed) {
        const { mon_nam } = await import('./do_name.js');
        await pline(`You and ${mon_nam(u.usteed)} return gently to the ${surface(u.ux, u.uy)}.`);
    }
    const { retouch_equipment } = await import('./artifact.js');
    await retouch_equipment(2);
    if (!game.uarmg)
        await selftouch(no_longer_petrify_resistant);
}

// C ref: were.c:230 set_ulycn(which) — lycanthropy is being caught or cured;
// no shape change happens here (that's you_were()/you_unwere() below).
// `which` is NON_PM to cure, or the ANIMAL-form pmidx (e.g. PM_WEREWOLF) to
// infect.  set_uasmon() re-derives every form-based intrinsic (DRAIN_RES
// among them, via resists_drli()'s u.ulycn test) from the (unchanged)
// u.umonnum, matching C exactly even though this port's set_uasmon() only
// tracks a handful of those bits today.
export function set_ulycn(which) {
    const u = game.u;
    if (!u) return;
    u.ulycn = which;
    set_uasmon(game.u.Upolyd);
}

// C ref: flag.h PARANOID_WERECHANGE (0x0100) / ParanoidWerechange.  Off by
// default (flags.paranoia_bits starts as PRAY|SWIM|TRAP), so accepting a
// were-change prompt normally only needs a single 'y'.
function ParanoidWerechange() {
    return (((game.flags?.paranoia_bits) | 0) & 0x0100) !== 0;
}
// C ref: were.c:191 you_were(void) — the hero (currently human-form
// lycanthrope) shifts into their animal were-form.  Draws no RNG of its own;
// the only thing that can consume input is the confirmation prompt under
// Polymorph_control.
export async function you_were() {
    const u = game.u;
    if (!u) return;
    if (Unchanging() || u.umonnum === u.ulycn) return;
    const controllable_poly = Polymorph_control() && !(Stunned() || Unaware());
    if (controllable_poly) {
        // C: `pmname(...) + 4` skips the "were" prefix to name just the beast.
        const beastPtr = monster_by_pmidx(u.ulycn);
        const beastName = (beastPtr?.name || '').slice(4) || 'creature';
        if (!(await (await import('./eat.js')).paranoid_query(ParanoidWerechange(),
                `Do you want to change into ${an(beastName)}?`)))
            return;
    } else if (monster_nearby()) {
        return;
    }
    game.were_changes = (game.were_changes || 0) + 1;
    await polymon(u.ulycn);
}

// C ref: were.c:212 you_unwere(purify) — leave animal were-form, or (purify)
// cure lycanthropy outright (holy water, wolfsbane, prayer).
export async function you_unwere(purify) {
    const u = game.u;
    if (!u) return;
    if (purify) {
        await You_feel('purified.');
        set_ulycn(NON_PM);                       // C: cure lycanthropy
    }
    const controllable_poly = Polymorph_control() && !(Stunned() || Unaware());
    if (!Unchanging() && is_were_flag(u.data)
        && !monster_nearby()
        && (!controllable_poly
            || !(await (await import('./eat.js')).paranoid_query(ParanoidWerechange(), 'Remain in beast form?')))) {
        await rehumanize();
    } else if (is_were_flag(u.data) && !u.mtimedone) {
        u.mtimedone = rn1(200, 200);              // 40% of initial were change
    }
}

// C ref: polyself.c:215. Install the form's light before armor and weapon changes.
function uasmon_light(old_light) {
    const u = game.u;
    let new_light = emits_light(u.data);
    if (old_light !== new_light) {
        if (old_light) del_light_source(LS_MONSTER, HERO);
        if (new_light === 1) ++new_light; /* otherwise it's undetectable */
        if (new_light) new_light_source(u.ux, u.uy, new_light, LS_MONSTER, HERO);
    }
}

// C ref: polyself.c:627-661 `do_merge:` — dragon scale MAIL reverts to scales
// and the armor merges into uskin.
async function do_merge_dragon_armor(mntmp) {
    const uarm = game.uarm;
    if (!uarm) return;
    if (mvflags_of(mntmp) & G_GENOD_F) return;
    const t = dragonOtyps();
    const was_lit = uarm.lamplit;
    const arm_light = artifact_light(uarm) ? arti_light_radius(uarm) : 0;
    if (Is_dragon_scales(uarm)) {
        await pline('You merge with your scaly armor.');
    } else {
        const nm = String(xname(uarm)).replace(' dragon ', ' ');
        await pline(`Your ${nm} reverts to scales as you merge with them.`);
        uarm.otyp += t.scal0 - t.mail0;
        (await import('./o_init.js')).observe_object(uarm);
        game.botl = true; /* AC is changing */
    }
    game.uskin = uarm;
    game.uarm = null;
    /* save/restore hack */
    uskin_mark(game.uskin);
    if (was_lit) await maybe_adjust_light(game.uskin, arm_light);
    const { update_inventory } = await import('./invent.js');
    await update_inventory();
}
function uskin_mark(o) { o.owornmask = (o.owornmask | 0) | I_SPECIAL; }

// C ref: polyself.c polyself(psflags) — THE self-polymorph entry point, shared
// by the wand/spell/potion of polymorph, a polymorph trap, a fountain quaff, a
// magic throne, eating a chameleon/genetic-engineer corpse and #polyself.
// Every RNG draw below is C's, in C's order (verified against a recorded C
// trace):
//   rn2(20)  polyself.c:490  system shock, when there is no control source
//   rn2(3)   polyself.c:558  orc/elf/giant placeholder substitution
//   rn2(9)+rnd(n)            mkclass_poly(), when a CLASS was named
//   rn2(330) polyself.c:702  rn1(SPECIAL_PM - LOW_PM, LOW_PM) random form
//   rn2(5)   polyself.c:712  the "newman() instead" roll, skipped for
//                            forcecontrol (wizard #polyself) but NOT for a
//                            ring of polymorph control
// DEFERRED (no supporting state in this port): the vampire-shifter arm
// (youmonst.cham is never set to a vampire-form value), retouch_equipment,
// selftouch and polysense.  The lycanthrope arm below IS wired: were.c
// set_ulycn() (js/polyself.js) now sets a real u.ulycn from eat.c's
// were-corpse effect and uhitm.c's AD_WERE bite.
export async function polyself(psflags) {
    const u = game.u;
    if (!u) return;
    let mntmp = NON_PM, tryct;
    let forcecontrol = (psflags & POLY_CONTROLLED) !== 0;
    const low_control = (psflags & POLY_LOW_CTRL) !== 0;
    let monsterpoly = (psflags & POLY_MONSTER) !== 0;
    const formrevert = (psflags & POLY_REVERT) !== 0;
    const draconian = !!game.uarm && Is_dragon_armor(game.uarm);
    const iswere = ismnum(u.ulycn);
    const isvamp = is_vampire_pm(u.data) || is_vampshifter_u();
    let controllable_poly = Polymorph_control() && !(Stunned() || Unaware());

    if (Unchanging()) {
        await pline('You fail to transform!');
        return;
    }
    /* being Stunned|Unaware doesn't negate this aspect of Poly_control */
    if (!Polymorph_control() && !forcecontrol && !draconian && !iswere && !isvamp) {
        if (rn2(20) > acurr_eff(A_CON)) {
            await pline('You shudder for a moment.');
            const { losehp_do } = await import('./do.js');
            await losehp_do(rnd(30), 'system shock');
            await exercise(A_CON, false);
            return;
        }
    }
    const old_light = emits_light(u.data);

    if (formrevert) {
        mntmp = ismnum(u.mcham) ? u.mcham : NON_PM;
        monsterpoly = true;
        controllable_poly = false;
    }
    if (forcecontrol && low_control && (draconian || monsterpoly || isvamp || iswere))
        forcecontrol = false;
    if (monsterpoly && isvamp)
        return await poly_vampyr(mntmp, controllable_poly, old_light);

    if (controllable_poly || forcecontrol) {
        tryct = 5;
        let accepted = false;
        do {
            mntmp = NON_PM;
            const { hooked_tty_getlin } = await import('./extcmd-handlers.js');
            const raw = await hooked_tty_getlin('Become what kind of monster? [type the name]', null);
            let buf = mungspaces(raw);
            if (buf === '\x1b' || (buf.length && buf[0] === '\x1b')) {
                if (forcecontrol) {            /* wizard mode #polyself */
                    await pline('Never mind.');
                    return;
                }
                buf = '*';                      /* resort to random */
            }
            if (buf === '*' || buf === 'random') {
                tryct = 0;   /* skips the thats_enough_tries message */
                continue;
            }
            let klass = 0;
            ({ mntmp } = name_to_mon(buf));
            let by_class = (mntmp < LOW_PM_IDX);
            if (!by_class && is_placeholder_pm(mntmp)
                && !your_race_pm(monster_by_pmidx(mntmp)) && mntmp !== PM_HUMAN) {
                /* far less general than mkclass() */
                if (mntmp === PM_ORC)
                    mntmp = rn2(3) ? name_to_pmidx('hill orc') : name_to_pmidx('Mordor orc');
                else if (mntmp === PM_ELF)
                    mntmp = rn2(3) ? name_to_pmidx('Green-elf') : name_to_pmidx('Grey-elf');
                else if (mntmp === PM_GIANT)
                    mntmp = rn2(3) ? name_to_pmidx('stone giant') : name_to_pmidx('hill giant');
            }
            for (;;) {
                if (by_class) {
                    by_class = false;
                    ({ klass, mndx: mntmp } = await name_to_monclass(buf));
                    if (klass && mntmp === NON_PM)
                        mntmp = (draconian && klass === S_DRAGON_CLS)
                            ? armor_to_dragon(game.uarm.otyp) : mkclass_poly(klass);
                }
                const mdat = mntmp >= LOW_PM_IDX ? monster_by_pmidx(mntmp) : null;
                if (mntmp < LOW_PM_IDX) {
                    await pline(klass ? "You can't polymorph into any of those."
                                      : "I've never heard of such monsters.");
                } else if (game.flags?.debug && u.Upolyd
                           && (mntmp === game.u.umonster
                               /* "priest" and "priestess" match the monster
                                  rather than the role; override that unless
                                  the text explicitly contains "aligned" */
                               || (game.u.umonster === PM_CLERIC
                                   && mntmp === PM_ALIGNED_CLERIC
                                   && !/aligned/i.test(buf)))) {
                    /* wizard mode: picking your own role while poly'd reverts
                       without newman()'s level/sex-change chance */
                    await rehumanize();
                    return;   /* rehumanize() extinguishes u-as-mon light */
                } else if (iswere && (were_beastie(mntmp) === u.ulycn
                                      || mntmp === counter_were(u.ulycn)
                                      || (u.Upolyd && mntmp === PM_HUMAN))) {
                    return await poly_shift_were(mntmp, old_light);
                } else if (!polyok_flag(mdat)
                           && !(mntmp === PM_HUMAN
                                || (your_race_pm(mdat) && !((mdat.geno | 0) & G_UNIQ_F))
                                || mntmp === game.u.umonster)) {
                    /* mkclass_poly() can pick a !polyok() candidate; if so,
                       usually try again */
                    if (klass) {
                        if (rn2(3) || --tryct > 0) { by_class = true; continue; }
                        ++tryct;
                    }
                    let pm_name = await pmname_of(mdat, game.flags?.female);
                    if (the_unique_pm(mdat)) pm_name = the(pm_name);
                    else if (!type_is_pname(mdat)) pm_name = an(pm_name);
                    await pline(`You can't polymorph into ${pm_name}.`);
                } else {
                    accepted = true;
                }
                break;
            }
            if (accepted) break;
        } while (--tryct > 0);

        if (!tryct) await pline("That's enough tries!");
        /* allow skin merging, even when polymorph is controlled */
        if (draconian && (tryct <= 0 || mntmp === armor_to_dragon(game.uarm.otyp)))
            return await poly_merge_dragon(old_light);
        if (isvamp && (tryct <= 0 || mntmp === PM_WOLF || mntmp === PM_FOG_CLOUD
                       || is_bat(monster_by_pmidx(mntmp))))
            return await poly_vampyr(mntmp, controllable_poly, old_light);
    } else if (draconian) {
        /* special changes that don't require polyok() */
        return await poly_merge_dragon(old_light);
    } else if (iswere) {
        return await poly_shift_were(mntmp, old_light);
    } else if (isvamp) {
        return await poly_vampyr(mntmp, controllable_poly, old_light);
    }

    if (mntmp < LOW_PM_IDX) {
        tryct = 200;
        do {
            /* randomly pick an "ordinary" monster */
            mntmp = rn1(SPECIAL_PM() - LOW_PM_IDX, LOW_PM_IDX);
            if (polyok_flag(monster_by_pmidx(mntmp)) && !is_placeholder_pm(mntmp)) break;
        } while (--tryct > 0);
    }

    /* polyok() fails either if everything is genocided, or if we deliberately
       chose something illegal to force newman(). */
    const mdatFinal = monster_by_pmidx(mntmp);
    game.sex_change_ok = (game.sex_change_ok | 0) + 1;
    if (!polyok_flag(mdatFinal) || (!forcecontrol && !rn2(5)) || your_race_pm(mdatFinal))
        await newman();
    else
        await polymon(mntmp);
    game.sex_change_ok--; /* reset */
}

// C ref: polyself.c polyself() `do_merge:` — dragon armor merges into skin,
// then the shared `polymon(mntmp)` tail (no sex-change roll on this path).
async function poly_merge_dragon(old_light) {
    const mntmp = armor_to_dragon(game.uarm.otyp);
    await do_merge_dragon_armor(mntmp);
    await polymon(mntmp);
}
// C ref: polyself.c polyself() `do_shift:` — a lycanthrope's own form.
async function poly_shift_were(mntmp, old_light) {
    const u = game.u;
    if (u.Upolyd && were_beastie(mntmp) !== u.ulycn)
        mntmp = PM_HUMAN; /* Illegal; force newman() */
    else
        mntmp = u.ulycn;
    if (mntmp === PM_HUMAN) await newman(); /* werecritter */
    else await polymon(mntmp);
}
// C ref: polyself.c polyself() `do_vampyr:` — a vampire (or vampire in
// bat/fog/wolf shape) picks a shifted form.
async function poly_vampyr(mntmp, controllable_poly, old_light) {
    const u = game.u;
    const cur = youmonst_data_pub();
    if (mntmp < LOW_PM_IDX || ((monster_by_pmidx(mntmp)?.geno | 0) & G_UNIQ_F)) {
        mntmp = (cur?.pmidx === PM_VAMPIRE_LEADER && !rn2(10)) ? PM_WOLF
              : !rn2(4) ? PM_FOG_CLOUD : PM_VAMPIRE_BAT;
        if (ismnum(u.mcham) && !is_vampire_pm(cur) && !rn2(2))
            mntmp = u.mcham;
    }
    if (controllable_poly) {
        const nm = monster_by_pmidx(mntmp)?.name || '';
        if ((await y_n(`Become ${an(nm)}?`)) !== 'y')
            return;
    }
    /* if polymon fails, "you feel" message has been given so don't follow
       up with another polymon or newman */
    if (mntmp === PM_HUMAN) await newman();
    else await polymon(mntmp);
}

import { ECMD_OK, ECMD_TIME, ECMD_CANCEL } from './const.js';
import { mungspaces } from './hacklib.js';

// C ref: polyself.c dobreathe() — #monster's breath-weapon action.
export async function dobreathe() {
    const u = game.u;
    if (u.uprops?.Strangled) {
        await pline("You can't breathe.  Sorry.");
        return ECMD_OK;
    }
    if ((u.uen || 0) < 15) {
        await pline("You don't have enough energy to breathe!");
        return ECMD_OK;
    }
    u.uen -= 15;
    game.botl = true;

    if (!(await (await import('./cmd.js')).getdir()))
        return ECMD_CANCEL;

    // C ref: attacktype_fordmg(youmonst.data, AT_BREA, AD_ANY) — the FIRST
    // AT_BREA slot; C's macro walks mattk[] in order and returns that slot.
    const mattk = mattk_of(u.data).find((a) => a.aatyp === AT_BREA);
    if (!mattk) {
        /* C: impossible("bad breath attack?") */
    } else if (!u.dx && !u.dy && !u.dz) {
        await (await import('./zap.js')).ubreatheu(mattk);
    } else {
        // C ref: hack.h BZ_U_BREATH(BZ_OFS_AD(adtyp)) == 20 + |adtyp-AD_MAGM|%10.
        await (await import('./zap.js')).ubuzz(
            20 + (Math.abs(mattk.adtyp - AD_MAGM) % 10), mattk.damn);
    }
    return ECMD_TIME;
}

// C ref: polyself.c dospit() — #monster for a venom spitter: the direction is
// asked first (getdir() eats the key), then a venom object marked as the
// hero's (spe = 1) is thrown.
async function dospit() {
    if (!(await (await import('./cmd.js')).getdir()))
        return ECMD_CANCEL;
    const u = game.u;
    const mattk = mattk_of(u.data).find((a) => a.aatyp === AT_SPIT);
    if (!mattk) {
        /* C: impossible("bad spit attack?") */
    } else {
        const venom = (mattk.adtyp === AD_BLND || mattk.adtyp === AD_DRST)
            ? 'splash of blinding venom' : 'splash of acid venom';
        const { mksobj } = await import('./mkobj.js');
        const otmp = mksobj(OBJECTS.findIndex((o) => o.name === venom), true, false);
        otmp.spe = 1; /* to indicate it's yours */
        await (await import('./invent.js')).throwit(otmp, 0);
    }
    return ECMD_TIME;
}

// C ref: polyself.c doremove() — #monster for a nymph: shed the ball & chain.
async function doremove() {
    const u = game.u;
    if (!u.uball) { /* C: !Punished */
        if (u.utrap && u.utraptype === TT_BURIEDBALL) {
            await pline(`The ball and chain are buried firmly in the ${surface(u.ux, u.uy)}.`);
            return ECMD_OK;
        }
        await pline('You are not chained to anything!');
        return ECMD_OK;
    }
    const { unpunish } = await import('./read.js');
    unpunish();
    return ECMD_TIME;
}

// C ref: polyself.c dogaze() — #monster for a gazer.  The three refusal gates
// and the energy cost are ported; the per-monster gaze loop is deferred (it
// needs destroy_items/ignite_items for AD_FIRE and a y_n confirm per peaceful
// target).  C draws no RNG before the loop, so the gates are exact.
async function dogaze() {
    const u = game.u;
    const adtyp = (mattk_of(u.data).find((a) => a.aatyp === AT_GAZE) || {}).adtyp ?? 0;
    if (adtyp !== AD_CONF && adtyp !== AD_FIRE)
        return ECMD_OK; // C: impossible("gaze attack %d?")
    if (Blind()) {
        await pline("You can't see anything to gaze at.");
        return ECMD_OK;
    } else if (u.uhallu) {
        await pline("You can't gaze at anything you can see.");
        return ECMD_OK;
    }
    if ((u.uen || 0) < 15) {
        await pline('You lack the energy to use your special gaze!');
        return ECMD_OK;
    }
    u.uen -= 15;
    game.botl = true;
    const { fmonOrder } = await import('./mon.js');
    const { canseemon_shared } = await import('./display.js');
    const { couldsee } = await import('./vision.js');
    const { Invis } = await import('./monmove.js');
    const { l_monnam, y_monnam } = await import('./do_name.js');
    const { mon_nam, Monnam } = await import('./do_name.js');
    const { perceives_flag } = await import('./monflags_data.js');
    const { M_AP_TYPE, M_AP_FURNITURE, M_AP_OBJECT } = await import('./const.js');
    const { resists_fire } = await import('./mondata.js');
    const { setmangry, killed } = await import('./uhitm.js');
    const flags = game.flags || {};
    const confused = !!u.uconf;
    const see_invis = See_invisible_hero();
    let looked = 0;

    for (const mtmp of fmonOrder()) {
        if (DEADMONSTER(mtmp))
            continue;
        if (canseemon_shared(mtmp) && couldsee(mtmp.mx, mtmp.my)) {
            looked++;
            if (Invis() && !perceives_flag(mtmp.data)) {
                await pline(`${Monnam(mtmp)} seems not to notice your gaze.`);
            } else if (mtmp.minvis && !see_invis) {
                await pline(`You can't see where to gaze at ${Monnam(mtmp)}.`);
            } else if (M_AP_TYPE(mtmp) === M_AP_FURNITURE
                       || M_AP_TYPE(mtmp) === M_AP_OBJECT) {
                looked--;
                continue;
            } else if ((flags.safe_pet ?? true) && mtmp.mtame && !confused) {
                await pline(`You avoid gazing at ${y_monnam(mtmp)}.`);
            } else {
                if (flags.confirm !== false && mtmp.mpeaceful && !confused) {
                    const qbuf = `Really ${adtyp === AD_CONF ? 'confuse' : 'attack'} ${mon_nam(mtmp)}?`;
                    if (await y_n(qbuf) !== 'y')
                        continue;
                }
                await setmangry(mtmp, true);
                if (mtmp.msleeping || !(mtmp.mcanmove ?? 1) || mtmp.mstun
                    || !mtmp.mcansee || !haseyes(mtmp.data)) {
                    looked--;
                    continue;
                }
                /* No reflection check for consistency with when a monster
                 * gazes at *you*--only medusa gaze gets reflected then. */
                if (adtyp === AD_CONF) {
                    if (!mtmp.mconf)
                        await pline(`Your gaze confuses ${mon_nam(mtmp)}!`);
                    else
                        await pline(`${Monnam(mtmp)} is getting more and more confused.`);
                    mtmp.mconf = 1;
                } else if (adtyp === AD_FIRE) {
                    let dmg = d(2, 6);
                    const orig_dmg = dmg, lev = u.ulevel | 0;

                    await pline(`You attack ${mon_nam(mtmp)} with a fiery gaze!`);
                    if (resists_fire(mtmp)) {
                        await pline(`The fire doesn't burn ${mon_nam(mtmp)}!`);
                        dmg = 0;
                    }
                    if (lev > rn2(20)) {
                        const { destroy_items, ignite_items } = await import('./zap.js');
                        dmg += await destroy_items(mtmp, AD_FIRE, orig_dmg);
                        await ignite_items(mtmp.minvent);
                    }
                    if (dmg)
                        mtmp.mhp -= dmg;
                    if (DEADMONSTER(mtmp) || mtmp.mhp < 1)
                        await killed(mtmp);
                }
                /* For consistency with passive() in uhitm.c, this only
                 * affects you if the monster is still alive. */
                if (DEADMONSTER(mtmp) || mtmp.mhp < 1)
                    continue;

                if (mtmp.data?.pmidx === PM_FLOATING_EYE && !mtmp.mcan) {
                    const { Free_action } = await import('./invent.js');
                    if (!Free_action()) {
                        const { nomul } = await import('./hack.js');
                        await pline(`You are frozen by ${s_suffix(mon_nam(mtmp))} gaze!`);
                        nomul(((u.ulevel | 0) > 6 || rn2(4))
                              ? -d((mtmp.m_lev | 0) + 1, mattk_of(mtmp.data)[0].damd)
                              : -200);
                        game.multi_reason = "frozen by a monster's gaze";
                        game.nomovemsg = 0;
                        return ECMD_TIME;
                    } else
                        await pline(`You stiffen momentarily under ${s_suffix(mon_nam(mtmp))} gaze.`);
                }
                /* Technically this one shouldn't affect you at all because
                 * the Medusa gaze is an active monster attack that only
                 * works on the monster's turn, but for it to *not* have an
                 * effect would be too weird. */
                if (mtmp.data?.pmidx === PM_MEDUSA_PS && !mtmp.mcan) {
                    await pline(`Gazing at the awake ${l_monnam(mtmp)} is not a very good idea.`);
                    /* as if gazing at a sleeping anything is fruitful... */
                    await urgent_topl('You turn to stone...');
                    game.killer = { format: 1 /* KILLED_BY */, name: "deliberately meeting Medusa's gaze" };
                    game._killer_name = (await import('./topten.js')).formatkiller(256, 8 /* STONING */, false);
                    const { done } = await import('./end.js');
                    await done(8 /* STONING */);
                }
            }
        }
    }
    if (!looked)
        await pline('You gaze at no place in particular.');
    return ECMD_TIME;
}

// C ref: polyself.c dosummon() — #monster for a lycanthrope.
async function dosummon() {
    const u = game.u;
    if ((u.uen || 0) < 10) {
        await pline('You lack the energy to send forth a call for help!');
        return ECMD_OK;
    }
    u.uen -= 10;
    game.botl = true;
    await pline('You call upon your brethren for help!');
    exercise(A_WIS, true);
    const { were_summon } = await import('./mon.js');
    const { total } = await were_summon(u.data, true);
    if (!total) await pline('But none arrive.');
    return ECMD_TIME;
}

// C ref: polyself.c dohide() — #monster for a hider.  The refusal gates and the
// u.uundetected/newsym state changes are ported; the hides_under 'trice-corpse
// instapetrify branch is deferred (invent.js's instapetrify is a no-op stub).
async function dohide() {
    const u = game.u;
    const mdat = u.data;
    const ismimic = mdat?.mlet === 'm';
    const on_ceiling = is_clinger(mdat) || Flying_hero();

    if (u.ustuck || (u.utrap && (u.utraptype !== TT_PIT || on_ceiling))) {
        const digests = (ptr) => mattk_of(ptr).some((a) => a.aatyp === AT_ENGL && a.adtyp === 26 /* AD_DGST */);
        await pline(`You can't hide while you're ${!u.ustuck ? 'trapped'
            : u.uswallow ? (digests(u.ustuck.data) ? 'swallowed' : 'engulfed')
            : !sticks(mdat) ? 'being held'
            : humanoid(u.ustuck.data) ? 'holding someone' : 'holding that creature'}.`);
        if (u.uundetected || (ismimic && u.m_ap_type)) {
            u.uundetected = 0;
            u.m_ap_type = 0;
            newsym(u.ux, u.uy);
        }
        return ECMD_OK;
    }
    if (mdat?.mlet === ';' && !is_pool(u.ux, u.uy)) {
        if (IS_FOUNTAIN(game.level?.at?.(u.ux, u.uy)?.typ))
            await pline('The fountain is not deep enough to hide in.');
        else
            await pline(`There is no ${hliquid('water')} to hide in here.`);
        u.uundetected = 0;
        return ECMD_OK;
    }
    if (hides_under_flag(mdat)) {
        const otop = obj_at_hero();
        if (!otop) {
            await pline('There is nothing to hide under here.');
            u.uundetected = 0;
            return ECMD_OK;
        }
        /* otmp is null iff the entire pile consists of 'trice corpses */
        const pile = (game.level?.objects || []).filter((o) => o.where === OBJ_FLOOR
            && o.ox === u.ux && o.oy === u.uy).reverse();
        let ct = 0, k = 0;
        for (; k < pile.length && pile[k].otyp === CORPSE_OTYP
               && touch_petrifies(monster_by_pmidx(pile[k].corpsenm)); k++)
            ct += pile[k].quan || 1;
        if (k === pile.length && !Stone_resistance_u()) {
            const { cxname } = await import('./objnam.js');
            const otop = pile[0];
            let corpse_name = cxname(otop);
            /* for the plural case, we'll say "cockatrice corpses" or
               "chickatrice corpses" depending on the top of the pile */
            if (ct === 1)
                corpse_name = an(corpse_name);
            await pline(`Hiding under ${corpse_name}${ct === 1 ? '' : 's'} is a fatal mistake...`);
            await instapetrify(`hiding under ${corpse_name}${ct === 1 ? '' : 's'}`);
            /* only reach here if life-saved */
            u.uundetected = 0;
            return ECMD_TIME;
        }
    }
    /* Planes of Air and Water */
    if (on_ceiling && !has_ceiling(u.uz)) {
        await pline('There is nowhere to hide above you.');
        u.uundetected = 0;
        return ECMD_OK;
    }
    if (is_hider_flag(mdat) && !Flying_hero()
        && (Is_airlevel(u.uz) || Is_waterlevel(u.uz))) { /* floor hider */
        await pline('There is nowhere to hide beneath you.');
        u.uundetected = 0;
        return ECMD_OK;
    }
    if (u.uundetected || (ismimic && u.m_ap_type)) {
        await youhiding(1); /* "You are already hiding ..." */
        return ECMD_OK;
    }
    if (ismimic) {
        u.m_ap_type = 2 /* M_AP_OBJECT */;
        u.mappearance = 0 /* STRANGE_OBJECT */;
    } else {
        u.uundetected = 1;
    }
    newsym(u.ux, u.uy);
    await youhiding(0); /* "You are now hiding ..." */
    return ECMD_TIME;
}

// C ref: sounds.c youhiding(via_enlghtmt, msgflag) — the shared "hiding ..."
// phrase.  dohide's '#monster' message and insight.c's ^X Status line both
// build it; the mimic ("mimicking a <object>") and eel ("in the water") suffixes
// follow the C arms.
export function youhiding_buf() {
    const u = game.u;
    const mdat = u.data;
    let buf = 'hiding';
    if (u.m_ap_type) {
        // mimic; hero is only able to mimic a strange object or gold, so the
        // furniture and monster cases skip the details (C does the same).
        buf = 'mimicking';
        if (u.m_ap_type === 2 /* M_AP_OBJECT */) buf += ` ${an(simple_typename(u.mappearance))}`;
        else if (u.m_ap_type === 1 /* M_AP_FURNITURE */) buf += ' something';
        else if (u.m_ap_type === 3 /* M_AP_MONSTER */) buf += ' someone';
    } else if (u.uundetected) {
        if (mdat?.mlet === ';') {
            if (is_pool(u.ux, u.uy)) buf += ` in the ${waterbody_name(u.ux, u.uy)}`;
        } else if (hides_under_flag(mdat)) {
            // C: ansimpleoname(o) — article + simple object name.
            const o = obj_at_hero();
            if (o) buf += ` underneath ${ansimpleoname(o)}`;
        } else if (is_clinger(mdat) || Flying_hero()) {
            buf += ` on the ${ceiling(u.ux, u.uy)}`;
        } else if (u.utrap && u.utraptype === TT_PIT) {
            const trap = t_at(u.ux, u.uy);
            buf += ` in a ${trap?.ttyp === SPIKED_PIT ? 'spiked ' : ''}pit`;
        } else {
            buf += ` on the ${surface(u.ux, u.uy)}`;
        }
    }
    return buf;
}

// C ref: sounds.c youhiding(via_enlghtmt=FALSE, msgflag) — the '#monster'
// phrasing ("You are now/already hiding ...").
async function youhiding(msgflag) {
    await pline(`You are ${msgflag ? 'already' : 'now'} ${youhiding_buf()}.`);
}

// C ref: polyself.c domindblast() — #monster for a mind flayer.  The loop
// DRAWS: rn2(2) for a telepath, rn2(10) for everyone else, then rnd(15) for
// each monster it locks onto — so skipping it desynchronizes the stream even
// though the blast itself is "just" damage.
async function domindblast() {
    const u = game.u;
    if ((u.uen || 0) < 10) {
        await pline('You concentrate but lack the energy to maintain doing so.');
        return ECMD_OK;
    }
    u.uen -= 10;
    game.botl = true;

    await pline('You concentrate.');
    await pline('A wave of psychic energy pours out.');
    const { wakeupAttack, killed, mon_nam } = await import('./uhitm.js');
    const BOLT_LIM = 8;
    // C ref: `for (mtmp = fmon; mtmp; mtmp = nmon)` — newest-first, and the
    // next link is cached before the body can kill mtmp.
    for (const mtmp of fmonOrder()) {
        if (DEADMONSTER(mtmp)) continue;
        if (mdistu(mtmp) > BOLT_LIM * BOLT_LIM) continue;
        if (mtmp.mpeaceful) continue;
        if (mindless(mtmp.data)) continue;
        const u_sen = telepathic(mtmp.data) && !mtmp.mcansee;
        if (u_sen || (telepathic(mtmp.data) && rn2(2)) || !rn2(10)) {
            const dmg = rnd(15);
            // C: wake it first, but don't anger a peaceful it won't survive.
            await wakeupAttack(mtmp, dmg > mtmp.mhp);
            await pline(`You lock in on ${s_suffix(mon_nam(mtmp))} ${
                u_sen ? 'telepathy'
                : telepathic(mtmp.data) ? 'latent telepathy' : 'mind'}.`);
            mtmp.mhp -= dmg;
            if (DEADMONSTER(mtmp)) await killed(mtmp);
        }
    }
    return ECMD_TIME;
}

// C ref: the `fmon` chain — makemon prepends, so C visits newest-first.
function fmonOrder() {
    const list = monsterList();
    const out = new Array(list.length);
    for (let i = 0; i < list.length; i++) out[i] = list[list.length - 1 - i];
    return out;
}
// C ref: hack.h mdistu(mon) == distu(mon->mx, mon->my).
function mdistu(mtmp) {
    const u = game.u;
    const dx = mtmp.mx - (u?.ux ?? 0), dy = mtmp.my - (u?.uy ?? 0);
    return dx * dx + dy * dy;
}

// C ref: polyself.c dospinweb() — #monster for a spider.
async function dospinweb() {
    const u = game.u;
    const x = u.ux, y = u.uy;
    const TR = await import('./trap.js');
    const C = await import('./const.js');
    let ttmp = TR.t_at(x, y);
    const typ = game.level?.at?.(x, y)?.typ;
    /* disallow webs on water, lava, air & cloud */
    const reject_terrain = is_pool_or_lava(x, y) || IS_AIR(typ);
    if (Levitation_hero() || reject_terrain) {
        await pline(`You must be on ${reject_terrain ? 'solid' : 'the'} ground to spin a web.`);
        return ECMD_OK;
    }
    if (u.uswallow) {
        const { mon_nam } = await import('./do_name.js');
        const ust = u.ustuck;
        await pline(`You release web fluid inside ${mon_nam(ust)}.`);
        if (is_animal(ust.data)) {
            const { expels } = await import('./mhitu.js');
            await expels(ust, ust.data, true);
            return ECMD_OK;
        }
        if (is_whirly(ust.data)) {
            const att = mattk_of(ust.data).find((a) => a.aatyp === AT_ENGL);
            if (att) {
                let sweep = '';
                switch (att.adtyp) {
                case AD_FIRE: sweep = 'ignites and '; break;
                case AD_ELEC: sweep = 'fries and '; break;
                case AD_COLD: sweep = 'freezes, shatters and '; break;
                default: break;
                }
                await pline(`The web ${sweep}is swept away!`);
            }
            return ECMD_OK;
        } /* default: a nasty jelly-like creature */
        await pline(`The web dissolves into ${mon_nam(ust)}.`);
        return ECMD_OK;
    }
    if (u.utrap) {
        await pline('You cannot spin webs while stuck in a trap.');
        return ECMD_OK;
    }
    exercise(A_DEX, true);
    if (ttmp) {
        switch (ttmp.ttyp) {
        case C.PIT:
        case C.SPIKED_PIT:
            await pline('You spin a web, covering up the pit.');
            TR.deltrap(ttmp);
            await (await import('./dig.js')).bury_objs(x, y);
            newsym(x, y);
            return ECMD_TIME;
        case C.SQKY_BOARD:
            await pline('The squeaky board is muffled.');
            TR.deltrap(ttmp);
            newsym(x, y);
            return ECMD_TIME;
        case C.TELEP_TRAP:
        case C.LEVEL_TELEP:
        case C.MAGIC_PORTAL:
        case C.VIBRATING_SQUARE:
            await pline('Your webbing vanishes!');
            return ECMD_OK;
        case C.WEB:
            await pline('You make the web thicker.');
            return ECMD_TIME;
        case C.HOLE:
        case C.TRAPDOOR:
            await pline(`You web over the ${ttmp.ttyp === C.TRAPDOOR ? 'trap door' : 'hole'}.`);
            TR.deltrap(ttmp);
            newsym(x, y);
            return ECMD_TIME;
        case C.ROLLING_BOULDER_TRAP:
            await pline('You spin a web, jamming the trigger.');
            TR.deltrap(ttmp);
            newsym(x, y);
            return ECMD_TIME;
        case C.ARROW_TRAP:
        case C.DART_TRAP:
        case C.BEAR_TRAP:
        case C.ROCKTRAP:
        case C.FIRE_TRAP:
        case C.LANDMINE:
        case C.SLP_GAS_TRAP:
        case C.RUST_TRAP:
        case C.MAGIC_TRAP:
        case C.ANTI_MAGIC:
        case C.POLY_TRAP:
            await pline('You have triggered a trap!');
            await TR.dotrap(ttmp, 0);
            return ECMD_TIME;
        default:
            return ECMD_OK;
        }
    } else if ((await import('./display.js')).stairway_at(x, y)) {
        /* cop out: don't let them hide the stairs */
        await pline(`Your web fails to impede access to the ${typ === C.STAIRS ? 'stairs' : 'ladder'}.`);
        return ECMD_TIME;
    }
    ttmp = TR.maketrap(x, y, C.WEB);
    if (ttmp) {
        await pline('You spin a web.');
        ttmp.madeby_u = 1;
        TR.feeltrap(ttmp);
        if ((await import('./shkroom.js')).in_rooms(x, y, C.SHOPBASE).length)
            await (await import('./shk.js')).add_damage(x, y, C.SHOP_WEB_COST);
    }
    return ECMD_TIME;
}

// C ref: svl.level.objects[u.ux][u.uy] — HEAD of the floor pile under the
// hero.  place_object() prepends, so our flat array's LAST match is C's head.
function obj_at_hero() {
    const u = game.u;
    const list = game.level?.objects || [];
    for (let i = list.length - 1; i >= 0; i--) {
        const o = list[i];
        if (o.where === OBJ_FLOOR && o.ox === u.ux && o.oy === u.uy) return o;
    }
    return null;
}

// C ref: cmd.c domonability() — #monster: use the current polymorphed form's
// special ability.  The chain below is C's exact if/else-if ORDER, which the
// previous version had wrong twice: C tries dosummon() BEFORE dohide()/
// dospinweb(), and domindblast() BEFORE the gremlin/unicorn/shriek branches.
export async function domonability() {
    const u = game.u;
    const mdat = u.data;
    const might_hide = !!mdat && (is_hider_flag(mdat) || hides_under_flag(mdat));
    let c = '\0';

    // C ref: cmd.c:897-901 — decl.c hidespinchars[] == "hsq", default 'q'.
    // This prompt READS A KEY.  Skipping it (as this used to) does not make it
    // free: the 'h'/'s'/'q' the player typed is still in the input stream and
    // the command parser executes it as a command.
    if (might_hide && webmaker(mdat)) {
        const { yn_function } = await import('./extcmd-handlers.js');
        c = await yn_function('Hide [h] or spin a web [s]?', 'hsq', 'q', true);
        if (c === 'q' || c === '\x1b')
            return ECMD_OK;
    }
    if (mdat && can_breathe(mdat)) {
        return await dobreathe();
    } else if (mdat && has_spit(mdat)) {
        return await dospit();
    } else if (mdat && mdat.mlet === 'n') {
        return await doremove();
    } else if (mdat && has_gaze(mdat)) {
        return await dogaze();
    } else if (mdat && is_were_flag(mdat)) {
        return await dosummon();
    } else if (c !== '\0' ? c === 'h' : might_hide) {
        return await dohide();
    } else if (c !== '\0' ? c === 's' : webmaker(mdat)) {
        return await dospinweb();
    } else if (mdat && is_mind_flayer_pm(mdat)) {
        return await domindblast();
    } else if (u.umonnum === PM_GREMLIN) {
        if (IS_FOUNTAIN(game.level?.at?.(u.ux, u.uy)?.typ)) {
            const { split_mon } = await import('./potion.js');
            if (await split_mon(u, null)) {
                const { dryup } = await import('./fountain.js');
                await dryup(u.ux, u.uy, true);
            }
        } else if (is_pool(u.ux, u.uy)) {
            /* is_pool: might be wearing water walking boots or amulet of
               magical breathing */
            const { split_mon } = await import('./potion.js');
            await split_mon(u, null);
        } else {
            await pline('There is no fountain here.');
        }
    } else if (mdat && is_unicorn_pm(mdat)) {
        // C ref: cmd.c domonability() `use_unicorn_horn((struct obj **) 0)`.
        await (await import('./apply.js')).use_unicorn_horn(null);
        return ECMD_TIME;
    } else if (msound_of(mdat) === MS_SHRIEK) {
        await pline('You shriek.');
        if (u.uburied)
            await pline('Unfortunately sound does not carry well through rock.');
        else
            (await import('./monmove.js')).aggravate();
    } else if ((mdat && is_vampire_pm(mdat)) || is_vampshifter_u()) {
        return await dopoly();
    } else if (u.usteed && can_breathe(u.usteed.data)) {
        /* C ref: cmd.c domonability() — a breathing steed obeys #monster */
        const { pet_ranged_attk } = await import('./dogmove.js');
        await pet_ranged_attk(u.usteed, true);
        return ECMD_TIME;
    } else if (u.Upolyd) {
        await pline('Any special ability you may have is purely reflexive.');
    } else {
        await pline("You don't have a special ability in your normal form!");
    }
    return ECMD_OK;
}

export { is_placeholder_pm, PM_HUMAN, PM_ORC, PM_GIANT, PM_ELF };

// ════════════════════════════════════════════════════════════════════════════
// polyself.c: the ten functions that had no counterpart here.
//
// INERT: nothing in js/ calls anything below.  The existing deferral comments
// that name these (polyself.js:620-621 for float_vs_flight/steed_vs_stealth/
// polysense, :1395 for polysense, :1901 for dopoly, js/do_wear.js:330 and
// js/invent.js:1033/3650/3833 and js/read.js:1074 and js/cmd.js:3680 for
// float_vs_flight) still describe the LIVE behaviour; wiring them up is a
// separate, scored change.
//
// The blocking-property gap this exposes, once: C keeps three "blocked" masks
// (BFlying / BLevitation / BStealth) alongside the H<prop>/E<prop> pair, and
// Levitation/Flying/Stealth are all defined as "(H|E) && !B".  This port has
// only the H/E halves (js/dbridge.js:948 HProp(), js/do_wear.js:204 BStealth()
// recomputes the riding rule inline), so the writes below land in fields that
// NO reader consults.  Reported rather than papered over.
// ════════════════════════════════════════════════════════════════════════════

// C ref: onames.h AMULET_OF_STRANGULATION (js/eat.js:1902, js/dogmove.js:78).
const AMULET_OF_STRANGULATION_OTYP = 203;
// C ref: monflag.h M2_HUMAN|M2_ELF — polysense()'s vampire warntype mask.
// C ref: mons[] rows polysense() switches on.
const PM_PURPLE_WORM = name_to_pmidx('purple worm');
const PM_BABY_PURPLE_WORM = name_to_pmidx('baby purple worm');
const PM_SHRIEKER = name_to_pmidx('shrieker');
const PM_VAMPIRE = name_to_pmidx('vampire');
const PM_VAMPIRE_LEADER = name_to_pmidx('vampire leader');
const PM_MANES = name_to_pmidx('manes');

// C ref: youprop.h — the uprops fields the three blocked-mask writers touch.
function uprops_of() { const u = game.u; return (u.uprops = u.uprops || {}); }
// C ref: youprop.h HLevitation/ELevitation, HFlying/EFlying.  These read the
// H/E halves ONLY (see the header note): C's Levitation macro also demands
// !BLevitation.  The extrinsic half is invent.js's worn_extrinsic() store (boots
// of levitation, a ring or amulet), not u.uprops.E<Prop>: float_vs_flight() must
// see it or a hero levitating by worn gear never gets BFlying|I_SPECIAL, and
// hack.c switch_terrain()'s `else if (BFlying)` arm (which float_vs_flight()'s
// unconditional disp.botl = TRUE makes publish the status line on EVERY step
// while levitating) never fires.
function HELevitation(mask_armf = false) {
    const p = game.u?.uprops || {};
    let ext = worn_extrinsic(LEVITATION);
    if (mask_armf) ext &= ~WA_ARMF;   /* weight_cap(): ELevitation &= ~W_ARMF */
    return (p.HLevitation | 0) || (p.ELevitation | 0) || (p.Levitation | 0) || ext;
}
function HEFlying() {
    const p = game.u?.uprops || {};
    return (p.HFlying | 0) || (p.EFlying | 0) || (p.Flying | 0)
        || worn_extrinsic(FLYING);
}

// C ref: polyself.c:131 float_vs_flight() — "Levitation overrides Flying; set
// or clear BFlying|I_SPECIAL".  Called from every place that changes
// levitation, flight or floor-trapping.  No RNG.
export function float_vs_flight(mask_armf = false) {
    const u = game.u;
    const p = uprops_of();
    const stuck_in_floor = !!(u.utrap && u.utraptype !== TT_PIT);

    /* floating overrides flight; so does being trapped in the floor */
    if (HELevitation(mask_armf) || (HEFlying() && stuck_in_floor))
        p.BFlying = (p.BFlying | 0) | I_SPECIAL;
    else
        p.BFlying = (p.BFlying | 0) & ~I_SPECIAL;
    /* being trapped on the ground (bear trap, web, molten lava survived with
       fire resistance, former lava solidified via cold, tethered to a buried
       iron ball) overrides floating -- the floor is reachable */
    if (HELevitation(mask_armf) && stuck_in_floor)
        p.BLevitation = (p.BLevitation | 0) | I_SPECIAL;
    else
        p.BLevitation = (p.BLevitation | 0) & ~I_SPECIAL;

    /* riding blocks stealth unless hero+steed fly, so a change in flying
       might cause a change in stealth */
    steed_vs_stealth();

    game.botl = true;
}

// C ref: polyself.c:158 steed_vs_stealth() — riding blocks stealth unless
// hero+steed fly (Flying/Levitation include their blocked masks).  No RNG.
export function steed_vs_stealth() {
    const u = game.u;
    const p = uprops_of();
    if (u.usteed && !Flying_hero() && !Levitation_hero())
        p.BStealth = (p.BStealth | 0) | FROMOUTSIDE;
    else
        p.BStealth = (p.BStealth | 0) & ~FROMOUTSIDE;
}

// C ref: mondata.h has_head(ptr) — !(mflags1 & M1_NOHEAD).
function has_head_poly(ptr) { return (mflags1_of(ptr) & M1_NOHEAD) === 0; }
// C ref: mondata.c:591 can_be_strangled(&gy.youmonst) — headless forms are
// immune (no neck), as are mindless forms that do not breathe.  The hero can
// never be mindless while unpolymorphed, but a mindless polyform confers the
// protection.  js/uhitm.js:2405 has the monster-side copy (unexported).
function can_be_strangled_u() {
    const ptr = youmonst_data_pub();
    if (!has_head_poly(ptr)) return false;
    const nobrainer = mindless(ptr);
    const nonbreathing = Breathless_hero();
    return !nobrainer || !nonbreathing;
}

// C ref: polyself.c:168 check_strangling(on) — for changing into (on=FALSE) or
// out of (on=TRUE) a form that is immune to strangulation.  Called by polymon()
// / polyman() / rehumanize() around the form change.  No RNG.
export async function check_strangling(on) {
    const u = game.u;
    /* on -- maybe resume strangling */
    if (on) {
        const was_strangled = ((u.uprops?.Strangled | 0) !== 0);

        /* when Strangled is already set, polymorphing from one vulnerable form
           into another causes the counter to be reset */
        if (game.uamul && game.uamul.otyp === AMULET_OF_STRANGULATION_OTYP
            && can_be_strangled_u()) {
            u.uprops = u.uprops || {};
            u.uprops.Strangled = 6;
            game.botl = true;
            await pline(`Your ${simpleonames(game.uamul)} ${
                was_strangled ? 'still constricts' : 'begins constricting'
            } your ${body_part(NECK)}!`); /* "throat" */
            makeknown(AMULET_OF_STRANGULATION_OTYP);
        }

    /* off -- maybe block strangling */
    } else {
        if (u.uprops?.Strangled && !can_be_strangled_u()) {
            u.uprops.Strangled = 0;
            game.botl = true;
            await pline('You are no longer being strangled.');
        }
    }
}

// C ref: polyself.c:307 livelog_newform(viapoly, oldgend, newgend) — log a
// message if a NON-poly'd hero's gender has changed (newman()/change_sex()).
// No RNG.  C's own TODO notes the rest of newman()'s logging ought to move here.
export function livelog_newform(viapoly, oldgend, newgend) {
    const u = game.u;

    if (!u.Upolyd) {
        if (newgend !== oldgend) {
            /* C ref: you.h Role_switch == gu.urole.mnum; this port's
               roles[].mnum is the 0-based ROLE index (js/role.js:25), which is
               also what exper.js rank_of() wants */
            const urole = game.urole || roles[0];
            const oldrole = (oldgend && urole.name.f) ? urole.name.f : urole.name.m;
            const newrole = (newgend && urole.name.f) ? urole.name.f : urole.name.m;
            const oldrank = rank_of(u.ulevel, urole.mnum, !!oldgend);
            const newrank = rank_of(u.ulevel, urole.mnum, !!newgend);
            /* C: Sprintf(buf, "%.10s %.30s", genders[flags.female].adj, newrank) */
            const buf = `${String(genders[game.flags?.female ? 1 : 0]?.adj || '')
                .slice(0, 10)} ${String(newrank).slice(0, 30)}`;
            livelog_printf(LL_MINORAC, `${viapoly ? 'polymorphed' : 'transformed'
                } into ${an(newrole !== oldrole ? newrole
                    : newrank !== oldrank ? newrank : buf)}`);
        }
    }
}

// C ref: mondata.h is_vampire(ptr) — the 'V' class minus the vampire bat.
// polyself.js:116 is_vampire_pm() already answers this from mlet.
// C ref: mondata.h is_vampshifter(mon) — a shapeshifter whose base form is a
// vampire (mon->cham names it).  js/monmove.js:1490 and js/artifact.js:636 hold
// unexported copies; for the hero, u.mcham is the equivalent field.
function is_vampshifter_u() {
    const cham = game.u?.mcham;
    if (cham == null || cham < 0) return false;
    const nm = monster_by_pmidx(cham)?.name;
    return nm === 'vampire' || nm === 'vampire leader'
        || nm === 'Vlad the Impaler';
}

// C ref: polyself.c:1877 dopoly() — #monster for a vampire (or vampshifter)
// hero: shift form.  polyself(POLY_MONSTER) is where any RNG happens.
export async function dopoly() {
    const u = game.u;
    const savedat = youmonst_data_pub();

    if (is_vampire_pm(savedat) || is_vampshifter_u()) {
        await polyself(POLY_MONSTER);
        if (savedat !== youmonst_data_pub()) {
            await pline(`You transform into ${
                an(await pmname_of(youmonst_data_pub(), !!Ugender_poly()))}.`);
            newsym(u.ux, u.uy);
        }
    }
    return ECMD_TIME;
}
// C ref: you.h:555 Ugender == ((Upolyd ? u.mfemale : flags.female) ? 1 : 0).
function Ugender_poly() {
    const u = game.u;
    return (u?.Upolyd ? u.mfemale : game.flags?.female) ? 1 : 0;
}

// C ref: polyself.c:1941 uunstick() — the hero's grip on u.ustuck is broken
// (losing a sticky form, or the victim escaping).  set_ustuck() must run BEFORE
// the pline(), because Monnam() of a freed monster is what C prints.  No RNG.
export async function uunstick() {
    const u = game.u;
    const mtmp = u.ustuck;

    if (!mtmp) {
        /* C: impossible("uunstick: no ustuck?") */
        return;
    }
    set_ustuck(null); /* before pline() */
    const { Monnam } = await import('./do_name.js');
    await pline(`${Monnam(mtmp)} is no longer in your clutches.`);
}

// C ref: polyself.c:1954 skinback(silently) — a dragon-scale-mail hero reverts:
// the merged scales come back out of the uskin slot into uarm.  The
// `owornmask &= ~I_SPECIAL` undoes the save/restore hack that keeps uskin out
// of the normal worn-slot bookkeeping.  No RNG.
export async function skinback(silently) {
    if (game.uskin) {
        const old_light = arti_light_radius(game.uskin);

        if (!silently) await pline('Your skin returns to its original form.');
        game.uarm = game.uskin;
        game.uskin = null;
        /* undo save/restore hack */
        game.uarm.owornmask = (game.uarm.owornmask | 0) & ~I_SPECIAL;

        if (artifact_light(game.uarm))
            await maybe_adjust_light(game.uarm, old_light);
    }
}

// C ref: polyself.c:2236 polysense() — "some species have awareness of other
// species".  Sets svc.context.warntype (a species index + permonst pointer, or
// a monster-flag mask for the vampire case) and the FROMRACE bit of
// HWarn_of_mon.  No RNG.
export function polysense() {
    const u = game.u;
    const ctx = (game.context = game.context || {});
    const p = uprops_of();
    let warnidx = NON_PM;

    ctx.warntype = ctx.warntype || {};
    ctx.warntype.speciesidx = NON_PM;
    ctx.warntype.species = 0;
    ctx.warntype.polyd = 0;
    p.HWarn_of_mon = (p.HWarn_of_mon | 0) & ~FROMRACE;

    const mndx = u.umonnum;

    switch (mndx) {
    case PM_PURPLE_WORM:
    case PM_BABY_PURPLE_WORM:
        warnidx = PM_SHRIEKER;
        break;
    case PM_VAMPIRE:
    case PM_VAMPIRE_LEADER:
        ctx.warntype.polyd = M2_HUMAN | M2_ELF;
        p.HWarn_of_mon = (p.HWarn_of_mon | 0) | FROMRACE;
        return;
    default:
        break;
    }
    if (ismnum(warnidx)) {
        ctx.warntype.speciesidx = warnidx;
        ctx.warntype.species = monster_by_pmidx(warnidx);
        p.HWarn_of_mon = (p.HWarn_of_mon | 0) | FROMRACE;
    }
}

// C ref: polyself.c:2265 ugenocided() — TRUE iff the hero's role or race has
// been genocided.  No RNG.
//
// C indexes svm.mvitals[] with gu.urole.mnum / gu.urace.mnum, which ARE mons[]
// rows there.  In this port roles[].mnum / races[].mnum are 0-based role/race
// indices (js/role.js:25 / :162), so both have to be mapped to the mons[] row
// first.
const PM_ARCHEOLOGIST_ROW = 331;   /* js/monmove.js:6018 */
let _race_rows = null;
function race_mons_row(raceidx) {
    if (!_race_rows) {
        _race_rows = [PM_HUMAN, PM_ELF, name_to_pmidx('dwarf'),
                      name_to_pmidx('gnome'), PM_ORC];
    }
    return _race_rows[raceidx] ?? NON_PM;
}
export function ugenocided() {
    const roleRow = PM_ARCHEOLOGIST_ROW + (game.urole?.mnum ?? 0);
    const raceRow = race_mons_row(game.urace?.mnum ?? 0);
    return !!((mvflags_of(roleRow) & G_GENOD_F)
              || (mvflags_of(raceRow) & G_GENOD_F));
}

// C ref: mondata.h:218 weirdnonliving(ptr) == is_golem(ptr) || mlet == S_VORTEX.
function weirdnonliving_poly(ptr) {
    return is_golem(ptr) || (!!ptr && ptr.mlet === 'v');
}
// C ref: mondata.h:219 nonliving(ptr) == is_undead(ptr) || ptr == &mons[PM_MANES]
// || weirdnonliving(ptr).
function nonliving_poly(ptr) {
    return is_undead_flag(ptr) || (!!ptr && ptr.pmidx === PM_MANES)
        || weirdnonliving_poly(ptr);
}

// C ref: polyself.c:2273 udeadinside() — how the hero feels "inside" after
// self-genocide of role or race.  Living (including demons) reads "dead",
// undead plus manes read "condemned", golems plus vortices read "empty".
// No RNG.
export function udeadinside() {
    const ptr = youmonst_data_pub();
    return !nonliving_poly(ptr)
        ? 'dead'                                /* living, including demons */
        : !weirdnonliving_poly(ptr)
            ? 'condemned'                       /* undead plus manes */
            : 'empty';                          /* golems plus vortices */
}

// C ref: polyself.c ugolemeffects().
export async function ugolemeffects(damtype, dam) {
    const u = game.u;
    const ptr = youmonst_data_pub();
    let heal = 0;
    if (damtype === AD_ELEC && ptr?.name === 'flesh golem')
        heal = Math.trunc((dam + 5) / 6);
    else if (damtype === AD_FIRE && ptr?.name === 'iron golem')
        heal = dam;
    if (heal && u.mh < u.mhmax) {
        u.mh = Math.min(u.mh + heal, u.mhmax);
        game.botl = true;
        await pline('Strangely, you feel better than before.');
        await exercise(A_STR, true);
    }
}
