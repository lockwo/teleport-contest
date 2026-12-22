// livesnap.js: Livesnap portable saves (phase2/README.md "Livesnap",
// phase2/state/FIELDS.md, schema phase2/state/livesnap.schema.json).  A record
// names game state by meaning; field tables pair each portable (wire) field
// with the engine field holding it, and the same tables drive both directions.
//
// Entry points
//   exportLivesnap(config, settings)  live game -> session record (FIELDS.md 0).
//       phase2.js Phase2Session.exportLivesnap() calls it at a command boundary.
//   applyLivesnap(record)  record -> live game.  phase2.js importLivesnap()
//       launches a fresh game from record.config, plays it to its first
//       command prompt, then calls this to overwrite every piece of content.
//   bootOptions(record)  rc options that make that launch create the record's
//       character without asking anything.
//
// Record layout (FIELDS.md 0, 2, 4, 8, 14)
//   { format: 'mazes-phase2-session-3', config, settings, game }
//   game.manifest: current level, part list, checkpoint (FIELDS.md 2.1).
//   game.parts.global: rng, time, identity, hero, commandContext, dungeon,
//       knowledge, progress, staticOverlays, scheduler, gameplayFlags, player,
//       history, extensions (modules), entities carried by the hero or
//       migrating, and the global light order (FIELDS.md 4, 10).
//   game.parts['level:<ledger>']: one level's flags, map columns and memory,
//       rooms, entities (monsters, objects, traps, engravings, stairs, regions,
//       worms, shop damage) and their orderings, hero track, water level (FIELDS.md 8, 9).
//   game.parts.presentation: what the screen shows (FIELDS.md 14).
//
// Field tables and codecs ("CODECS" and "FIELD TABLES" sections)
//   fieldTable(text) builds a table: one row "wirePath [enginePath [codec
//   [ifUnset=value]]]" per field.  exportFields(engineObject, TABLE, out)
//   reads each engine path, encodes it and sets the wire path in out;
//   importFields(engineObject, TABLE, record) decodes each wire field present
//   and writes the engine path.  A codec in CODECS is { toWire, toEngine }:
//   int64 decimal strings, booleans, enums by name, bitmasks as name lists or
//   flag objects, entity ids, $refs, level ids.  Short vocabularies are
//   written out in C's numbering; the long ones (terrain, map symbols,
//   objects, monsters, ...) come from the kit's ruleset registry (vocab()).
//
// Export walk (exportLivesnap, "SESSION RECORD" section)
//   levelBundles(): the current level (live members of game,
//   currentLevelBundle()) and every stored level (game._level_store, keyed
//   "dnum:dlevel") as bundles of the same shape; exportLevelDocument() writes one
//   level part per bundle; exportGlobalDocument() collects the cross-level timer
//   queue and light chains (exportTimers(), exportLightSources()) and fills the
//   global part section by section (exportRngState(), exportTimeState(), exportHero(),
//   exportCommandContextState(), exportDungeonState(), ...); exportManifest() lists the parts;
//   exportPresentation() writes the screen.
//
// Import walk (applyLivesnap, "IMPORT ENTRY" section)
//   withDefaults() first fills in every field a canonical record leaves out
//   because it equals its schema default (FIELDS.md 1, "Default elision").
//   Then importGlobalScalars() (RNG streams, time, identity, dungeon, object
//   overlays, progress, module state); importObjects() (everything else links
//   to them by id); importLevelParts() (each level part through importLevelDocument(),
//   the current one installed as game.level/game.stairs/..., the rest into
//   game._level_store); importGlobalEntities() (migrating monsters and
//   objects, hero, timers, lights); importPlayerIdentity(), importGameplayFlags(),
//   importCommandContextState(), importHistoryState(), importKnowledgeState(); then the derivations.
//
// Where each kind of state is mapped
//   levels: LevelFlags, Room, Trap, Engraving, Stairway, Region, ShopDamage tables;
//       exportLevelDocument()/importLevelDocument() (FIELDS.md 8-9)
//   monsters: Monster, PetExtra, ShopkeeperExtra, PriestExtra, MinionExtra tables;
//       exportMonster()/importMonster() (FIELDS.md 6.1)
//   objects: OBJECT and STATE_FIELDS tables; exportObject()/importObject() (7.1)
//   hero: Hero, HeroEquipment tables, PROPERTIES; exportHero()/importHero() (5.1)
//   RNG: RngStream table; exportRngStream()/importRngStream()/seededStream() (4.4)
//   display memory: MapColumns and the rememberedGlyph column (exportMap(),
//       importMap(), wireGlyph(), glyphNumber(); FIELDS.md 8.2); the drawn
//       screen in exportPresentation()/importPresentation() (FIELDS.md 14)
//   module state: exportModulesExtension() writes game.moduleState (the modules'
//       api.state, extensions/API.md "Persistent State"); importModuleState()
//       restores it (FIELDS.md 4.1.1)
//   derivations: renderLevelMemories() and redrawRestoredScreen() rebuild what
//       the engine derives instead of storing: each level's drawn memory, the
//       encumbrance cache, vision, the status line and the screen (docrt()).

import { game, svc_context_run } from './gstate.js';
import { WEAPON_CLASS, TOOL_CLASS, FOOD_CLASS, GEM_CLASS, POTION_CLASS, SPBOOK_CLASS, WAND_CLASS, BALL_CLASS, CHAIN_CLASS,
    objects, obj_timer_list, set_obj_timer_list, continue_fobj_stamps, get_mtraits, fobj, Is_pudding, GLOB_OF_GRAY_OOZE } from './mkobj.js';
import { artilist } from './artifact.js';
import { near_capacity } from './invent.js';
import { money_cnt_invent } from './shk.js';
import { menu_style, pickup_burden } from './pickup.js';
import { update_rank } from './exper.js';
import { notice_mon_off, notice_mon_on } from './hack.js';
import { set_uasmon } from './polyself.js';
import { OBJ_DESCR, disco_view, disco_commit, getBases } from './o_init.js';
import { QUEST_ROLE_DATA, quest_text_loaded, set_quest_text_loaded } from './questpgr.js';
import { align_gtitle, roles, races, aligns } from './role.js';
import { WEAPON_ODIR } from './monmove.js';
import { adj_erinys, monster_by_pmidx } from './makemon.js';
import { cls, docrt, flush_screen, bot_snapshot, status_hold, msghist, remembered_cell, glyph_parts, glyph_from_parts, m_at, Hallucination_u, paintReflectionGlyph,
    canseemon_shared, topl_screen_lines, GLYPH_INVISIBLE, show_glyph_cell, show_swallow_cell, draw_remembered_cell, status_restored_init, has_color_or_default, override_cell,
    tty_preference_update } from './display.js';
import { NO_COLOR } from './terminal.js';
import { tempHL, condtests } from './botl.js';
import { def_oc_syms } from './symbols.js';
import { COLNO, ROWNO, Is_rogue_level, STAIRS, VWALL, DBWALL, TREE, SDOOR, DRAWBRIDGE_UP, IRONBARS, DOOR, LADDER, FOUNTAIN, THRONE, SINK,
    GRAVE, ALTAR, ICE, DRAWBRIDGE_DOWN, VISITED, NON_PM, OBJ_FREE, OBJ_CONTAINED, OBJ_FLOOR, OBJ_BURIED, OBJ_MINVENT,
    OBJ_INVENT, OBJ_ONBILL, MV_KNOWS_EGG, TIMEOUT, FROMOUTSIDE, TIMER_OBJECT, MELT_ICE_AWAY, materialnm, CMDQ_KEY, CMDQ_EXTCMD, CMDQ_DIR,
    CMDQ_USER_INPUT, CMDQ_INT, PREFIXCMD, MCORPSENM, set_mcorpsenm, W_ARM, MON_OFFMAP, MON_MIGRATING, MON_LIMBO, MON_DETACH, OBJ_MIGRATING, I_SPECIAL,
    MAXULEV, MTSZ, G_GENOD, G_NOCORPSE, G_EXTINCT, CORPSTAT_GENDER, CORPSTAT_HISTORIC, M_AP_TYPMASK, M_AP_F_DKNOWN, MAXNROFROOMS, ROOMOFFSET,
    FILL_LVFLAGS, MIGR_LEFTOVERS, ACH_RNK1, ACH_RNK8, FROMFORM, LOST_NONE, LOST_THROWN, LOST_DROPPED, LOST_STOLEN, LOST_EXPLODING,
    D_NODOOR, D_BROKEN, D_ISOPEN, D_CLOSED, D_LOCKED, D_TRAPPED, W_NONDIGGABLE, W_NONPASSWALL, WM_MASK, LA_UP, LA_DOWN,
    F_LOOTED, F_WARNED, S_LPUDDING, S_LDWASHER, S_LRING, TREE_LOOTED, TREE_SWARM, T_LOOTED,
    AM_NONE, AM_CHAOTIC, AM_NEUTRAL, AM_LAWFUL, AM_MASK, AM_SHRINE, AM_SANCTUM, DB_DIR, DB_UNDER, DB_MOAT, DB_LAVA, DB_ICE, DB_FLOOR,
    ICED_POOL, ICED_MOAT, SHARED, SHARED_PLUS,
    MAX_NUM_WORMS, MAX_TYPE, UTOTYPE_ATSTAIRS, UTOTYPE_FALLING, UTOTYPE_PORTAL, UTOTYPE_RMPORTAL, UTOTYPE_DEFERRED } from './const.js';
// The kit's ruleset registry (phase2/state/nethack-5.0.0.json, FIELDS.md
// "Registry"): the record's vocabularies (terrain, map symbols, traps, room
// types, achievements, properties, object and monster keys, object state
// kinds, ...) come from it, indexed by their C numbering.
import REGISTRY from '../phase2/state/nethack-5.0.0.json' with { type: 'json' };
import SCHEMA from '../phase2/state/livesnap.schema.json' with { type: 'json' };
import { GameMap } from './game.js';
import { ledger_no } from './dungeon.js';
import { levelSolved } from './extension-branch.js';
import { isaac64_init } from './isaac64.js';
import { cmdbind_get, extcmdlist, get_changed_key_binds } from './cmd.js';
import { txt2key, parse_config_line } from './options.js';
import { TIMED_PROPS } from './timeout.js';
import { HERO as YOU, LS_OBJECT, LS_MONSTER } from './light.js';
import { p_skill_of, p_max_skill_of, p_advance_of, P_NAME } from './enhance.js';
import { init_vision_globals, vision_reset } from './vision.js';
import { create_region, mark_gas_cloud, gas_cloud_glyph } from './region.js';
import { water_statics } from './mkmaze.js';
import { LUA_VER } from './version.js';
import { NUMMONS } from './disprng.js';
import { loadSavedModules } from './restore.js';
import { restoreExtensionReflections } from './extensions.js';
import { canonicalJSON } from './extension-validate.js';
import { wish_history_list, set_wish_history } from './zap.js';
import { statics } from './undo.js';
import { MAXSPELL } from './spell.js';
import { oracle_offsets } from './rumors.js';

// ---------------------------------------------------------------- CODECS
// (FIELDS.md 1 "Field descriptor conventions"; registry enums in
// phase2/state/nethack-5.0.0.json)
const entityNumber = (id) => Number(String(id).split(':').pop());
// Vocabularies in neither the registry nor the schema are written "a|b|c", in
// the engine's numbering.
const words = (text) => text.split('|');
// A registry enum's keys, each at its C index (cIndex), else in listed order.
const vocab = (name) => REGISTRY.enums[name].reduce((list, e, i) => { list[e.cIndex ?? i] = e.key; return list; }, []);
const HUNGER_CATEGORIES = words('satiated|not hungry|hungry|weak|fainting|fainted|starved');
const DIRECTION_KEY_LAYOUTS = words('vi|vi with y-z swap|numeric keypad|numeric keypad with pc compatibility|phone keypad|phone keypad with pc compatibility');
// trap.c trapname() order, then the remembered trapped door and chest.
const TRAPS = vocab('trap');
const OBJECT_CLASSES = vocab('objectClass');
const CORPSTAT = words('unspecified|female|male|neuter'); // hack.h CORPSTAT_RANDOM, _FEMALE, _MALE, _NEUTER
const AP_KINDS = words('self|map feature|object|monster');
const MENU_STYLES = words('traditional|combination|full|partial'), BURDENS = words('unencumbered|burdened|stressed|strained|overtaxed|overloaded');
// u.uachieved holds achievement indexes (you.h ACH_*), a rank negated when
// the hero was female (insight.c record_achievement()).
const ACHIEVEMENTS = vocab('achievement');
const isRank = (a) => a >= ACH_RNK1 && a <= ACH_RNK8;

// A codec is { toWire(engine value), toEngine(wire value) }.
const codec = (toWire, toEngine) => ({ toWire, toEngine });
// A number named by its place in a vocabulary (an array or "a|b|c").
const enumOf = (keys) => {
    const list = typeof keys === 'string' ? words(keys) : keys;
    return codec((v) => list[v | 0], (k) => list.indexOf(k));
};
// A value named by the key of `map` that holds it.
const keyOfValue = (map, missing) => codec((v) => Object.keys(map).find((k) => map[k] === v) ?? missing, (k) => map[k]);
// A bitmask as the names of its set bits, or as one boolean per named bit.
const setBitNames = (bits) => codec((v) => Object.keys(bits).filter((k) => v & bits[k]), (ks) => ks.reduce((m, k) => m | bits[k], 0));
const bitList = (lowToHigh) => setBitNames(Object.fromEntries(words(lowToHigh).map((k, i) => [k, 1 << i])));
const bitFlagObject = (bits) => codec((v) => Object.fromEntries(Object.keys(bits).map((k) => [k, !!(v & bits[k])])),
    (r) => Object.keys(bits).reduce((m, k) => m | (r[k] ? bits[k] : 0), 0));
const singleBit = (b) => codec((v) => !!(v & b), (v) => (v ? b : 0));
const falseOrTrueName = (falseName, trueName) => codec((v) => (v ? trueName : falseName), (k) => k === trueName);
// An entity number as its id ("monster:12"), null for 0.
const entityIdOf = (kind) => codec((v) => (v ? `${kind}:${v}` : null), (id) => (id ? entityNumber(id) : 0));
// An option kept as one of C's code letters.
const byLetter = (text, codes) => {
    const list = words(text);
    return codec((v) => list[codes.indexOf(v)], (k) => codes[list.indexOf(k)]);
};
const roomIdOf = (roomno) => `room:${roomno - ROOMOFFSET}`;
const roomnoOf = (id) => entityNumber(id) + ROOMOFFSET;
const MAXPASSAGES = 30;
const APPEARANCE_VALUE = [() => null, (s) => MAP_SYMBOLS[s], (otyp) => objectKey(otyp), (pm) => monsterKey(pm)];
const APPEARANCE_INDEX = [() => 0, (s) => MAP_SYMBOLS.indexOf(s), (key) => objectByKey(key), (key) => monsterByKey(key)];
const u64hex = codec((v) => BigInt.asUintN(64, v).toString(16).padStart(16, '0'), (s) => BigInt(`0x${s}`));
const CODECS = {
    int: codec((v) => v | 0, (v) => v),
    int64: codec((v) => String(Math.trunc(Number(v ?? 0))), Number),
    // an unsigned long (mstrategy's STRAT_APPEARMSG is bit 31)
    unsignedInt64: codec((v) => String(v >>> 0), Number),
    bool: codec((v) => !!v, (v) => v),
    defaultOn: codec((v) => Boolean(v ?? true), (v) => v),
    bit: singleBit(1),
    negatedBool: codec((v) => !v, (v) => !v),
    locationFilter: enumOf('none|view|area'),
    string: codec((v) => (typeof v === 'string' ? v : ''), (v) => v),
    nullable: codec((v) => v ?? null, (v) => v),
    coord: codec((v) => v, (v) => v ?? [0, 0]),
    // misc_worn_check less I_SPECIAL, which asks for a gear recheck (exportMonster(); FIELDS.md 10.4)
    stripGearRecheckBit: codec((v) => String(v & ~I_SPECIAL), Number),
    levelGains: codec((v) => Array.from({ length: MAXULEV }, (_, i) => v?.[i] | 0), (v) => [...v]),
    heroTrack: codec((t) => (t || []).map((c) => [c.x, c.y]), (t) => t.map(([x, y]) => ({ x, y }))),
    // C keeps MTSZ (4) slots, zero after mon_track_clear(); this engine drops them.
    monsterTrack: codec((t) => Array.from({ length: MTSZ }, (_, i) => [t?.[i]?.x | 0, t?.[i]?.y | 0]),
        (t) => t.filter(([x]) => x).map(([x, y]) => ({ x, y }))),
    // FIELDS.md 4.6: an unset flags.suppress_alert (0) is "", never "0.0.0"
    versionOrEmpty: codec((v) => (!v ? '' : [24, 16, 8].map((b) => (v >>> b) & 255).join('.')),
        (s) => (s ? s.split('.').reduce((n, part, i) => n | (Number(part) << (24 - 8 * i)), 0) : 0)),
    luaVersionSet: codec((v) => !!v, (v) => (v ? LUA_VER : '')),
    monsterId: entityIdOf('monster'),
    fruitId: entityIdOf('fruit'),
    objectId: entityIdOf('object'),
    // a leash (always carried, so in the global part) names its monster on the current level; null when it is not there
    monsterRef: codec((v) => { const m = v && game.level.monsters.find((x) => x.m_id === v); return m ? monsterRef(m) : null; },
        (r) => (r ? entityNumber(r.$ref) : 0)),
    species: codec((v) => (v >= 0 ? monsterKey(v) : null), (k) => (k == null ? NON_PM : monsterByKey(k))),
    alignment: keyOfValue({ lawful: 1, neutral: 0, chaotic: -1, unaligned: -128 }),
    alignmentMask: codec((v) => ({ 1: 'chaotic', 2: 'neutral', 4: 'lawful' })[v & 7] ?? 'unaligned',
        (k) => ({ chaotic: 1, neutral: 2, lawful: 4 })[k] ?? 0),
    migrationTraits: setBitNames({ undead: 2, werecreature: 4, human: 8, elf: 16, dwarf: 32, gnome: 64, orc: 128, demon: 256, giant: 8192 }),
    // 64-bit words (BigInt) as 16 lower-case hex digits
    u64hex,
    u64hexList: codec((a) => a.map(u64hex.toWire), (a) => a.map(u64hex.toEngine)),
    // read.c do_genocide() sets G_GENOD | G_NOCORPSE together; readobjnam() then refuses the species' corpse
    genocidedBit: codec((v) => !!(v & G_GENOD), (v) => (v ? G_GENOD | G_NOCORPSE : 0)),
    extinctBit: singleBit(G_EXTINCT),
    lootLetterStyle: falseOrTrueName('object/inventory/both', 'a/b/c'),
    branchEndOrientation: falseOrTrueName('endpoint B upward', 'endpoint A upward'),
    sweepDirection: falseOrTrueName('counterclockwise', 'clockwise'),
    // FIELDS.md 6.1: eshk.bill_p holds shk.c's -1000 sentinel; any other value is the bill
    billRecheck: codec((v) => v === BILL_RECHECK, (v) => (v ? BILL_RECHECK : null)),
    shapeChange: enumOf('none|polymorph|lycanthropy'),
    roomType: enumOf(vocab('roomType')),
    // mapseen_feat msalign (Amask2msa()) and shoptype; 0 none or mixed, SHOPBASE-1 untended
    overviewAltarAlignment: enumOf([null, 'chaotic', 'neutral', 'lawful']),
    overviewShopType: enumOf(vocab('roomType').map((k, i, a) => (!i ? null : a[i + 1] === 'shop base' ? 'untended' : k))),
    trapType: enumOf(TRAPS),
    role: enumOf(roles.map((r) => r.name.m.toLowerCase())),
    race: enumOf(races.map((r) => r.noun)),
    alignmentByIndex: enumOf(aligns.map((a) => a.adj)),
    gender: enumOf('male|female|neuter|unspecified'),
    handedness: enumOf('right-handed|left-handed'),
    monsterSpeed: enumOf('normal|slowed|fast'),
    speciesLeftovers: singleBit(MIGR_LEFTOVERS),
    weaponCheck: enumOf('no weapon wanted|need weapon|need ranged weapon|need melee weapon|need pick-axe|need axe|need pick-axe or axe'),
    heroTrapKind: enumOf('none|bear trap|pit|web|lava|embedded in floor|buried ball'),
    lossReason: keyOfValue({ none: LOST_NONE, other: LOST_THROWN, dropped: LOST_DROPPED, stolen: LOST_STOLEN, destroyed: LOST_EXPLODING }, 'none'),
    engravingType: enumOf('none|dust|engraving|burn|mark|blood|headstone'),
    burden: enumOf(BURDENS),
    hungerCategory: enumOf(HUNGER_CATEGORIES),
    nullableHungerCategory: codec((v) => HUNGER_CATEGORIES[v] ?? null, (k) => (k ? HUNGER_CATEGORIES.indexOf(k) : null)),
    vanquishedSort: enumOf(vocab('vanquishedSort')),
    menuInvertMode: enumOf('toggle every row|skip protected rows when selecting|never toggle protected rows'),
    // iflags.num_pad, num_pad_mode (options.c optfn_number_pad()): two vi layouts, then the keypads
    directionKeyLayout: codec(([pad, mode]) => DIRECTION_KEY_LAYOUTS[pad * 2 + mode],
        (k) => { const i = DIRECTION_KEY_LAYOUTS.indexOf(k); return [i > 1, i - 2 * (i > 1)]; }),
    // doset.js and options.js read the first letter of the style, not its index.
    menuStyle: codec(() => MENU_STYLES[menu_style()], (k) => k),
    pickupBurden: codec(() => BURDENS[pickup_burden()], (k) => BURDENS.indexOf(k)),
    lastMessageKind: enumOf(
        'none|one item here|tower of flame|caught in explosion|enveloped in gas|object glows|object name only|okay do not die|back on ground|growl|hide under|monster removes item|not a specific message'),
    killerFormat: enumOf('killed by an|killed by|no prefix'),
    branchType: enumOf('stairs|no endpoint A|no endpoint B|portal'),
    exclusionZoneType: enumOf('down stair|up stair|portal|branch|teleport|up teleport|down teleport|monster generation'), // FIELDS.md 3.5, C's LR_* order
    corpseGender: codec((v) => CORPSTAT[v & CORPSTAT_GENDER], (k) => CORPSTAT.indexOf(k)),
    candyWrapper: enumOf(vocab('candyWrapper')), // read.c candy_wrappers[], by obj->spe
    speZeroIsTrue: enumOf([true, false]), // spe 1 a new candle or lamp, 0 one from a special light
    speOneIsTrue: enumOf([false, true]),
    specialContainerContents: enumOf('ordinary|Schrodinger\'s cat|royal coffers'),
    scareScrollState: enumOf('untouched|picked up'),
    mailProvenance: enumOf('normal|bones or wish|written'),
    terrain: enumOf(vocab('terrain')),
    objectClassList: codec((v) => v.map((c) => OBJECT_CLASSES[c]), (ks) => ks.map((k) => OBJECT_CLASSES.indexOf(k))),
    // flags.pickup_types: the classes' symbols, in the order the option gave them
    objectClassSymbols: codec((s) => [...(s || '')].map((c) => OBJECT_CLASSES[def_oc_syms.findIndex((o) => o.sym === c)]),
        (ks) => ks.map((k) => def_oc_syms[OBJECT_CLASSES.indexOf(k)].sym).join('')),
    runMode: keyOfValue({ none: 0, 'run past interest': 1, 'rush straight': 2, 'rush to interest': 3, 'automatic travel': 8 }, 'none'),
    discoverySort: byLetter('discovery order|loot order|alphabetical within class|alphabetical across classes', 'osca'),
    lootSort: byLetter('none|loot|full', 'nlf'),
    previousMessageDisplay: byLetter('single message|combination|full history|reversed history', 'scfr'),
    disclosurePolicy: byLetter('never|always|prompt yes|prompt no|always choose order|prompt choose order', '-+yn#?'),
    achievements: codec((v) => (v ?? []).map((a) => ({ achievement: ACHIEVEMENTS[Math.abs(a)],
        gender: !isRank(Math.abs(a)) ? null : a < 0 ? 'female' : 'male' })),
    (list) => list.map(({ achievement, gender }) => {
        const a = ACHIEVEMENTS.indexOf(achievement);
        return isRank(a) && gender === 'female' ? -a : a;
    })),
    gameLogAttributes: bitList('wish|achievement|unique monster|divine gift|life saving|conduct|artifact|genocide|killed pet|alignment|ascension dump|game dump|minor achievement|spoiler|dump only|debug'),
    sicknessKinds: bitList('food poisoning|illness'), // SICK_VOMITABLE, SICK_NONVOMITABLE
    // mon.h mstate bits other than placement
    transitState: bitFlagObject({ bubbleMoving: 0x10, endgameFree: 0x20, endgameMigrating: 0x40, obliterate: 0x80, stillArriving: 0x100 }),
    // C goto_level() flags in u.utotype (do.c UTOTYPE_*)
    destinationType: codec((v) => ({ mechanism: Object.keys(UTOTYPE).find((k) => v & UTOTYPE[k]) ?? 'ordinary',
        removePortal: !!(v & UTOTYPE_RMPORTAL), deferred: !!(v & UTOTYPE_DEFERRED) }),
    (d) => (UTOTYPE[d.mechanism] ?? 0) | (d.removePortal ? UTOTYPE_RMPORTAL : 0) | (d.deferred ? UTOTYPE_DEFERRED : 0)),
    // m_ap_type with mappearance: what a mimic or hider looks like; the
    // M_AP_F_DKNOWN bit (monst.h) is descriptionKnown
    appearance: codec(([ap, v]) => ({ kind: AP_KINDS[ap & M_AP_TYPMASK], value: APPEARANCE_VALUE[ap & M_AP_TYPMASK](v),
        ...(ap & M_AP_F_DKNOWN && { descriptionKnown: true }) }),
    ({ kind, value, descriptionKnown }) => {
        const ap = AP_KINDS.indexOf(kind);
        return [ap | (descriptionKnown && M_AP_F_DKNOWN), APPEARANCE_INDEX[ap](value)];
    }),
    wormState: codec((n) => (n ? { kind: 'level worm', wormId: `worm:${n}` } : { kind: 'none' }),
        (w) => (w.kind === 'level worm' ? entityNumber(w.wormId) : w.segmentCount)),
    // a d_level as its level id: `levelId` always, `levelIdOrNull` when it names one
    levelId: codec((d) => `level:${ledger_no(d)}`, (id) => ledgerLevel(entityNumber(id))),
    levelIdOrNull: codec((d) => levelIdOf(d), (id) => (id ? ledgerLevel(entityNumber(id)) : { dnum: 0, dlevel: 0 })),
    roomMinusOffset: codec(roomIdOf, roomnoOf),
    // vault.c egd.vroom: the rooms[] index itself, without ROOMOFFSET (FIELDS.md 8.3)
    roomIndex: codec((v) => `room:${v}`, entityNumber),
    // bones.c ebones.mnum is Role_switch, which this engine keeps as the role's
    // offset in the player-monster block of mons[]
    roleSpecies: codec((v) => monsterKey(monsterByKey('archeologist') + v), (k) => monsterByKey(k) - monsterByKey('archeologist')),
    roomIdList: codec((v) => (v || []).map(roomIdOf), (ids) => ids.map(roomnoOf)),
    branchEndpoint: codec((d) => branchEndpoint(d), (e) => branchEndpointLevel(e)),
    // ball.c bc_order(): BCPOS_DIFFER, BCPOS_CHAIN (on top), BCPOS_BALL
    bottomToTop: codec((v) => [[], ['ball', 'chain'], ['chain', 'ball']][v | 0], (a) => (a.length ? 1 + (a[0] === 'chain') : 0)),
    // u.bglyph/u.cglyph: the remembered cell under the ball or chain, with its glyph
    underlyingGlyph: codec((c) => wireGlyph(c?.glyph), (g) => { const n = glyphNumber(g); return n == null ? null : { ...remembered_cell(n), glyph: n }; }),
    // files.c choose_passage()'s context.novel.pasg[MAXPASSAGES], the first count unused
    novelPassages: codec((n) => n?.pasg?.slice(0, n.count) ?? [], (a) => ({ pasg: [...a, ...Array(MAXPASSAGES - a.length).fill(0)] })),
    objectRef: codec(objectRef, (r) => objectOf(r)),
    travelTarget: codec((c) => (c?.x > 0 ? [c.x, c.y] : null), (t) => (t ? { x: t[0], y: t[1] } : { x: 0, y: 0 })),
    propertyKey: codec((id) => PROPERTIES[id - 1][0], (key) => PROPERTIES.findIndex(([k]) => k === key) + 1),
    // a special level (s_level) by the level it describes
    specialLevelId: codec((s) => (s ? levelIdOf(s.dlevel) : null),
        (id) => (id && chainItems(game.sp_levchn).find((s) => levelIdOf(s.dlevel) === id)) || null),
    // FIELDS.md 14 display options
    symsetName: codec((v) => v || null, (k) => k ?? ''),
    // the boulder option's symoverride.S_boulder, default '`'
    codePoint: codec((c) => c?.charCodeAt(0) ?? 96, (n) => (n === 96 ? undefined : String.fromCharCode(n))),
    statusLines: enumOf('||two|three'),
    perminvMode: enumOf('none|all except gold|full including gold|||all except gold with unused letters|full including gold with unused letters||items in use'), // InvOpt*
    colorName: enumOf(vocab('color').map((k) => k.replace('bright', 'light'))), // coloratt.c colornames[]
    attribute: enumOf('none|bold|dim|italic|underline|blink||inverse'), // wintype.h ATR_*
    menuObjectSymbols: enumOf('none|headers|entries|headers and entries|entries without headers|headers or entries'),
    coordinateDisplay: byLetter('none|map|compass|full compass|screen', 'nmcfs'), // GPCOORDS_*
};
// ---------------------------------------------------------------- FIELD TABLES
// A field row is "wirePath [enginePath [codec [ifUnset=value]]]": the engine
// path is the wire path when left out, the codec the table's when left out,
// and an engine value that is null or undefined exports as `value`.  Paths are
// dotted; an engine path "x,y" pairs two members as one [x, y] coordinate.
const fieldTable = (text, tableCodec = 'int') => text.trim().split('\n').map((line) => {
    const [wire, engine = wire, codecName = tableCodec, unset] = line.trim().split(/\s+/);
    return { wire, engine, codec: CODECS[codecName],
        ifUnset: unset && JSON.parse(unset.slice('ifUnset='.length)) };
});
// Rows sharing a wire and an engine path prefix, written without them; a
// row without a codec takes `groupCodec` (else the table's).
const prefixed = (prefix, path) => (prefix ? `${prefix}.${path}` : path);
const fieldGroup = (wirePrefix, enginePrefix, rows, groupCodec = '') => rows.trim().split('\n').map((line) => {
    const [wire, engine = wire, ...codecAndUnset] = line.trim().split(/\s+/);
    const enginePaths = engine.split(',').map((p) => prefixed(enginePrefix, p)).join(',');
    return `${prefixed(wirePrefix, wire)} ${enginePaths} ${codecAndUnset.join(' ') || groupCodec}`;
}).join('\n');
const getPath = (o, p) => p.split('.').reduce((x, k) => x?.[k], o);
function setPath(o, p, v) {
    const ks = p.split('.'), last = ks.pop();
    ks.forEach((k, i) => { o = (o[k] ??= /^\d+$/.test(ks[i + 1] ?? last) ? [] : {}); });
    o[last] = v;
}
function readEngine(o, path) {
    if (!path.includes(',')) return getPath(o, path);
    return path.split(',').map((p) => getPath(o, p) | 0);
}
function writeEngine(o, path, v) {
    if (!path.includes(',')) return setPath(o, path, v);
    path.split(',').forEach((p, i) => setPath(o, p, v[i]));
}
function exportFields(o, table, out = {}, levels) {
    for (const f of table) setPath(out, f.wire, f.codec.toWire(readEngine(o, f.engine) ?? f.ifUnset, levels));
    return out;
}
function importFields(o, table, rec) {
    for (const f of table) {
        const v = getPath(rec, f.wire);
        if (v !== undefined) writeEngine(o, f.engine, f.codec.toEngine(v));
    }
    return o;
}

// ---------------------------------------------------------------- Hero, PlayerIdentity, OPTIONS, CommandContextState TABLES
// (FIELDS.md 4.2 IdentityState, 4.5 PlayerIdentity, 4.6 GameplayFlags,
// 5.1 Hero, 6.1 Monster, 12.1 CommandContextState, 12.2 HistoryState)
const ATTRS = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma'];
// FIELDS.md 5.1 Hero: game.u members (C's struct you).
const Hero = fieldTable(`
achievements uachieved achievements
position ux,uy coord
previousPosition ux0,uy0 coord
level uz levelId
previousLevel uz0 levelId
cameFromLevel ucamefrom levelIdOrNull
destinationType utotype destinationType
sicknessKinds usick_type sicknessKinds
health.current uhp
health.maximum uhpmax
health.peakMaximum uhppeak
energy.current uen
energy.maximum uenmax
energy.peakMaximum uenpeak
${fieldGroup('experience', '', `
currentLevel ulevel
experiencePoints uexp int64
highestLevelEver ulevelpeak
highestRecoverableLevel ulevelmax
scoreExperience urexp int64
levelHpGains uhpinc levelGains
levelEnergyGains ueninc levelGains`)}
hunger.nutrition uhunger
hunger.category uhs hungerCategory
movementPoints umovement
luck.base uluck
luck.carriedBonus moreluck
${fieldGroup('prayer', '', `
blessingCooldown ublesscnt
godAnger ugangr
artifactGifts ugifts
blessing ublessed
invulnerable uinvulnerable bool
demigodTurns udg_cnt`)}
${fieldGroup('combatBonuses', '', `
armorClass uac
toHit uhitinc
damage udaminc
spellProtection uspellprot
spellProtectionRemaining usptime
spellProtectionInterval uspmtime`)}
${fieldGroup('alignment', '', `
type ualign.type alignment
record ualign.record
abuse ualign.abuse
baseCurrent ualignbase.0 alignment
baseOriginal ualignbase.1 alignment`)}
direction.dx dx
direction.dy dy
direction.dz dz
moved umoved bool
corridorTurnBias last_str_turn
visionRanges.night nv_range int ifUnset=1
visionRanges.xray xray_range int ifUnset=-1
visionRanges.unblindTelepathy unblind_telepat_range
trap.kind utraptype heroTrapKind
trap.remainingTurns utrap
swallowing.active uswallow bool
swallowing.swallowedTurns uswldtim
riding.gallopTurns ugallop
riding.totalRidingTurns urideturns int64
punishment.feltMask bc_felt
punishment.ball uball objectRef
punishment.chain uchain objectRef
punishment.displayOrder bc_order bottomToTop
punishment.ballUnderlyingGlyph bglyph underlyingGlyph
punishment.chainUnderlyingGlyph cglyph underlyingGlyph
mortality umortality
moneyAtStart umoney0 int64
vaultTurns uinvault
sleepStartMove usleep int64
lycanthropeSpecies ulycn species
graveAriseSpecies ugrave_arise species
confuseMonsterCharges umconf
creamBlindnessTurns ucreamed
inWater uinwater bool
canSenseUnsafeFood uedibility bool
lastCleansedMove ucleansed int64
buried uburied bool
undetected uundetected bool
handedness uhandedness handedness
${fieldGroup('polymorph', '', `
baseSpecies umonster species
currentSpecies umonnum species
chameleonBaseSpecies mcham species ifUnset=-1
appearance m_ap_type,mappearance appearance
currentHp mh
maximumHp mhmax
remainingTurns mtimedone
savedHumanGender mfemale gender`)}
${fieldGroup('conduct', 'uconduct', `
animalFood unvegetarian
animalProduct unvegan
food
gnostic
weaponHits weaphit
kills killer
literate
objectPolymorphs polypiles
selfPolymorphs polyselfs
wishes
artifactWishes wisharti
historicElbereth hf_reserved1
sokobanCheats sokocheat
petsObtained pets
reserved1
reserved2
reserved3
reserved4 reserved4`)}
${fieldGroup('roleplay', 'uroleplay', `
blind
nudist
deaf
pauper
rerollEnabled reroll
bonesFilesLoaded numbones int
rerollsUsed numrerolls int`, 'bool')}
${fieldGroup('events', 'uevent', `
minorOracle minor_oracle
majorOracle major_oracle
readTribute read_tribute
questCalled qcalled
questExpelled qexpelled
questCompleted qcompleted
castleTuneKnowledge uheard_tune int
openedCastleDrawbridge uopened_dbridge
invoked
enteredGehennom gehennom_entered
handOfElbereth uhand_of_elbereth int
demigod udemigod
vibratingSquare uvibrated
ascended
amuletWish amulet_wish`, 'bool')}
${fieldGroup('possessions', 'uhave', `
amulet
bell
book
candelabrum menorah
questArtifact questart`, 'bool')}
${fieldGroup('rooms', '', `
currentRooms urooms
previousRooms urooms0
enteredRooms uentered
currentShops ushops
previousShops ushops0
enteredShops ushops_entered
leftShops ushops_left`, 'roomIdList')}
skills.slots weapon_slots
skills.advances skills_advanced
skills.twoWeaponing twoweap bool
${ATTRS.map((a, i) => `polymorph.savedHumanCurrentAttributes.${a} macurr.a.${i}
polymorph.savedHumanMaximumAttributes.${a} mamax.a.${i}`).join('\n')}
${ATTRS.map((a, i) => fieldGroup(`attributes.${a}`, '', `
current acurr.a.${i}
maximum amax.a.${i}
exercise aexe.a.${i}
bonus abon.a.${i}
temporary atemp.a.${i}
temporaryTimeout atime.a.${i}`)).join('\n')}
`);

// FIELDS.md 6.1 Monster: the struct monst members every monster has.
const Monster = fieldTable(`
id m_id monsterId
speciesLeftovers migflags speciesLeftovers
position mx,my coord
believedHeroPosition mux,muy coord
goal mgoal.x,mgoal.y coord
track mtrack monsterTrack
appearance m_ap_type,mappearance appearance
transitState mstate transitState
wormState wormno wormState
originalShapechangerSpecies cham species
hitPoints mhp
maximumHitPoints mhpmax
level m_lev
alignmentValue malign
movement
speed mspeed monsterSpeed
intrinsicSpeed permspeed monsterSpeed
lastMove mlstmv int64
specialCooldown mspec_used
eatingTurns meating
tameness mtame
fleeTurns mfleetim
blindTurns mblinded
frozenTurns mfrozen
strategy mstrategy unsignedInt64
trapKnowledge mtrapseen int64
intrinsicResistances mintrinsics int64
extrinsicResistances mextrinsics int64
observedHeroResistances seen_resistance int64
wornMask misc_worn_check stripGearRecheckBit
weaponPreference weapon_check weaponCheck
${fieldGroup('statuses', '', `
female
invisible minvis
invisibilityBlocked invis_blkd
intrinsicallyInvisible perminvis
cancelled mcan
buried mburied
undetected mundetected
canSee mcansee bit
revived mrevived
cloned mcloned
vengeful mavenge
fleeing mflee
sleeping msleeping
stunned mstun
canMove mcanmove bit
confused mconf
peaceful mpeaceful
trapped mtrapped
leashed mleashed
shopkeeper isshk
minion isminion
vaultGuard isgd
priest ispriest
wizard iswiz
temporarilyLit mtemplit
everSeen meverseen
currentlySpotted mspotted
wandExperienced mwandexp
generatedWithLevel mgenmklev`, 'bool')}
`);

// FIELDS.md 6.1 MonsterExtra `pet`: C's edog block (mtmp.edog).
const PetExtra = fieldTable(`
lastDropMove droptime int64
lastDropDistance dropdist
apport
lastWhistleMove whistletime int64
hungryAtMove hungrytime int64
previousGoal ogoal.x,ogoal.y coord
abuse
revivals
maximumHpPenalty mhpmax_penalty
heroTriedToKill killed_by_u bit
`);

// FIELDS.md 4.5 PlayerIdentity, from the game's selections.
const PlayerIdentity = fieldTable(`
name plname string
role initrole role
race initrace race
initialGender initgend gender
alignment initalign alignmentByIndex
fruitName svp.pl_fruit string
catName flags.catname string
dogName flags.dogname string
horseName flags.horsename string
`);
// options.c's preferred_pet letter as the species it asks for; the importer
// reads pettype from the rc file again (FIELDS.md 4.5)
const PREFERRED_PETS = { d: 'little dog', c: 'kitten', h: 'pony' };

// FIELDS.md 4.6 GameplayFlags: C's flags and iflags option fields (defaults
// are options.c's, which this engine applies when a field is unset).
const OBJECT_CLASS_ORDER = [12, 5, 2, 3, 7, 9, 10, 8, 4, 11, 6, 13, 14, 15, 16];
const GameplayFlags = fieldTable(`
${fieldGroup('', 'flags', `
acoustics acoustics defaultOn
autoDig autodig
autoQuiver autoquiver
autoOpen autoopen defaultOn
beginner
mailEnabled mail defaultOn
bonesEnabled bones defaultOn
confirmTameAttack confirm defaultOn
debugMode debug
exploreMode explore
helpEnabled help defaultOn
tipsEnabled tips defaultOn
tutorialEnabled tutorial defaultOn
ignoreInterrupts ignintr
insuranceCheckpoint checkpoint defaultOn
constantInventoryLetters invlet_constant defaultOn
mentionDecor mention_decor
mentionWalls mention_walls
timedDelay nap
pickupDropped dropped_nopick negatedBool ifUnset=true
pickup
pickupStolen pickup_stolen defaultOn
pickupThrown pickup_thrown defaultOn
pushOldWeapon pushweapon
quickFarsight quick_farsight
restOnSpace rest_on_space
safePet safe_pet defaultOn
safeWait safe_wait defaultOn
armorStatus armorstatus
darkRoom dark_room defaultOn
goldUsesUnknownClass goldX
implicitUncursed implicit_uncursed defaultOn
litCorridor lit_corridor
showOwnScores end_own
showExperience showexp
showScore showscore
showVersion showvers
silentBell silent defaultOn
sortInventory sortpack defaultOn
sparkleEffects sparkle defaultOn
standoutMore standout
terrainStatus terrainstatus
showTime time
tombstone tombstone defaultOn
verboseCombat verbose defaultOn
weaponStatus weaponstatus
showHeroAsRace showrace
travelCommandEnabled travelcmd defaultOn
fruitCreated made_fruit
fireAssist fireassist defaultOn
extendedCommandMenu extmenu
locationCommandMenu herecmd_menu
statusUpdates status_updates defaultOn
accessibleMessages accessiblemsg
eightBitInput eight_bit_tty
inventorySelectionMenus force_invmenu
popupDialogs popup_dialog
announceMonsterSpots spot_monsters
announceMapChanges mention_map
paranoidConfirmations paranoia_bits int64 ifUnset=3104
versionComponents versinfo int64 ifUnset=1
autoUnlockActions autounlock int64 ifUnset=2
pileLimit pile_limit int ifUnset=5
scoreListTop end_top int ifUnset=3
scoreListAround end_around int ifUnset=2
pickupBurden pickup_burden pickupBurden
vanquishedSort vanq_sortmode vanquishedSort
suppressAlertsBefore suppress_alert versionOrEmpty
discoverySort discosort discoverySort ifUnset="o"
lootSort sortloot lootSort ifUnset="l"
inventoryClassOrder inv_order objectClassList ifUnset=${JSON.stringify(OBJECT_CLASS_ORDER)}
pickupClasses pickup_types objectClassSymbols
menuStyle menustyle menuStyle
lootLetterStyle lootabc lootLetterStyle
runDisplayMode runmode string ifUnset="run"
${['inventory', 'attributes', 'vanquished', 'genocided', 'conduct', 'overview'].map((k, i) =>
        `disclosurePolicy.${k} end_disclose.${i} disclosurePolicy ifUnset="n"`).join('\n')}`, 'bool')}
${fieldGroup('', 'iflags', `
commandAssistance cmdassist defaultOn
autoDescribe autodescribe defaultOn
combineMetaEscape altmeta
queryMenus query_menu
showDamageMessages showdamage
messageHistoryLimit msg_history int ifUnset=20
previousMessageDisplay prevmsg_window previousMessageDisplay ifUnset="s"
showPriceQuotes pricequotes
menuInvertBehavior menuinvertmode menuInvertMode ifUnset=1
directionKeyLayout num_pad,num_pad_mode directionKeyLayout`, 'bool')}
announceMonsterMovement a11y.mon_movement bool
`);
// FIELDS.md 4.6: command bindings can also change during play.
// C keeps MSGTYPE= and AUTOPICKUP_EXCEPTION= rules from the rc file
// newest first, the order they are tested in.  get_changed_key_binds() writes
// its "BIND=<key>:<command>" lines into sbuf before its first await.
const MSGTYPE_ACTIONS = words('show|suppress repeats|hide|stop for acknowledgement'); // hack.h MSGTYP_*
function exportRules() {
    const sbuf = {};
    get_changed_key_binds(sbuf);
    return {
        commandBindings: (sbuf.str ?? '').split('\n').filter(Boolean)
            .map((line) => ({ key: line.slice(5, line.lastIndexOf(':')), command: line.slice(line.lastIndexOf(':') + 1) })),
        messageRules: (game.msgtypes ?? []).map((t) => ({ pattern: t.pattern, action: MSGTYPE_ACTIONS[t.msgtype] })),
        autopickupExceptions: (game.apelist ?? []).map((a) => ({ pattern: a.pattern, action: a.grab ? 'always pick up' : 'never pick up' })),
    };
}

// FIELDS.md 12.2 GameLogEntry: one livelog event (game.gamelog).
const GameLogEntry = fieldTable(`
move turn int64
text text nullable
attributes flags gameLogAttributes
`);
// FIELDS.md 12.2 HistoryState: the message ring, pending line and wish ring
// (zap.js) are handled in exportHistoryState()/importHistoryState(); these are the scalars.
const HistoryState = fieldTable(`
repeatSuppressionMessage _prevmsg string
versionInformationInitialized lua_ver luaVersionSet
lastMessageKind last_msg lastMessageKind
lastHidingMonster last_hider monsterId
warningArtifactVisibleMonsterCount warn_obj_cnt
lastCannibalismCheckMove _ate_brains int64
whatDoesIntroShown _dowhatdoes_once bool
lastMentionedDecor iflags.prev_decor terrain
simpleOptionsHelpEnabled _simple_options_help bool
autoSelectHintWithoutConfirmationCount gi.A_first_hint
autoSelectHintWithConfirmationCount gi.A_second_hint
`);
// The C function statics of HistoryState, kept in their modules' variables
// and reached through the names those modules give undo_vars() (undo.js).
const STATICS = fieldTable(`
returningWeaponMessageCooldownMove do_not_annoy int64
elementalSiegeMessageCooldownMove elemental_clog_msgmv int64
nextCleaverSweepDirection cleave_clockwise sweepDirection
pendingDelayedShapeChange mvl_change shapeChange
`);
// FIELDS.md 4.2 IdentityState: id counters (C's context.ident, hero_seq;
// decl.c starts hero_seq at 1 << 3, which this engine leaves unset until the
// hero's first timed action).
const IdentityState = fieldTable(`
nextEntity context_ident int64
heroSequence hero_seq int64 ifUnset=8
`);

// FIELDS.md 12.1 CommandContextState: C's svc.context.
const CommandContextState = fieldTable(`
nextClairvoyanceMove seer_turn int64
nextAttributeCheckMove next_attrib_check int64 ifUnset=600
randomizedEscapeIntroducer rndencode
startingPet startingpet_mid monsterId
startingPetSpecies startingpet_typ species
lifeLists.seenUpClose lifelist.total_seen_upclose int64
lifeLists.photographed lifelist.total_photographed int64
currentFruit current_fruit fruitId
wizardCount no_of_wizards
mysteriousForceCounter mysteryforce
warningLevel warnlevel int ifUnset=1
lastSnickersneeMove snickersnee_turn int64
lastStethoscopeMove stethoscope_seq int64
tipsShown tips int64
jingle jingle string
heroMovesThisCycle move bool
madeAmulet made_amulet bool
travel travel bool
firstTravelStep travel1 bool
forceFight forcefight bool
suppressPickup nopick bool
monstersMoving mon_moving bool
movementInProgress mv bool
objectBypassesPresent bypasses bool
doorOpenedThisMonsterTurn door_opened bool
resumeWish resume_wish bool
runMode run runMode
${fieldGroup('digging', 'digging', `
effort effort int
level level levelIdOrNull
position pos.x,pos.y coord
lastDigMove lastdigtime int64
down
chewing chew
warned
quiet quiet`, 'bool')}
tin.usedTurns tin.usedtime
tin.requiredTurns tin.reqtime
tin.object tin.tin objectRef
spellbook.remainingDelay spbook.delay
spellbook.object spbook.book objectRef
${fieldGroup('takeoff', 'takeoff', `
remainingMask mask int64
currentMask what int64
remainingDelay delay
cancelledPuttingOn cancelled_don bool
verb disrobing string`)}
${fieldGroup('meal', 'victual', `
usedTurns usedtime int
requiredTurns reqtime int
nutritionPerTurnCode nmod int
couldChoke canchoke
fullWarningGiven fullwarn
eating
resetAtTurnEnd doreset
object piece objectRef`, 'bool')}
${fieldGroup('engraving', 'engraving', `
text text string
nextCharacterIndex nextc
position pos.x,pos.y coord
actionCount actionct
type type engravingType
stylus stylus objectRef`)}
splitObjects.parent objsplit.parent_oid objectId
splitObjects.child objsplit.child_oid objectId
novel.passageIndices novel novelPassages
novel.object novel.id objectId
novel.passageCount novel.count
${fieldGroup('achievementTracking', 'achieveo', `
minesPrize mines_prize_oid
sokobanPrize soko_prize_oid
castlePrize castle_prize_oid
minetownReached minetn_reached bool`, 'objectId')}
warningTarget.objectTraits warntype.obj migrationTraits
warningTarget.polymorphedTraits warntype.polyd migrationTraits
warningTarget.species warntype.speciesidx species ifUnset=-1
tribute.enabled tribute.enabled defaultOn
`);

// The rest of CommandContextState: C globals outside svc.context, and the
// svc.context.tribute flags shknam.js and sounds.js keep on game.
const GAME_CONTEXT = fieldTable(`
tribute.bookStocked _tribute_bookstock bool
tribute.deathNoticed _tribute_Deathnotice bool
inventoryLetterCursor gl.lastinvnr int ifUnset=51
lastHitPosition bhitpos.x,bhitpos.y coord
lastMonsterCombatNoiseMove noisetime int64
lastMonsterCombatNoiseWasFar far_noise bool
lastWarningWailMove _wailmsg int64
lastShopkeeperFollowMessageMove followmsg int64
makeObjectTrapWarningCount mkot_trap_warn_count
lastBoulderPushMessageMove _bldrpushtime int64
lastPushedBoulder _bldrpush_oid objectId
lastReportedBurden _oldcap burden
monsterAlignmentCacheMove _align_shift_moves int64
monsterAlignmentCacheSpecialLevel _align_shift_lev specialLevelId
rememberedTravelTarget iflags.travelcc travelTarget
unsafeWaitWarningCount _did_nothing_flag
unsafeSearchWarningCount _already_found_flag
lastMonsterCorpseDestroyed disintegested bool
deferredDecorPending iflags.defer_decor bool
`);
// eat.c newuhs()'s static save_hs while saved_hs is set, and shk.c pick_pick()'s
// static pickmovetime, through the names their modules give undo_vars()
const CONTEXT_STATICS = fieldTable(`
savedMealHungerCategory saved_hs nullableHungerCategory
lastShopkeeperPickComplaintMove pickmovetime int64
`);

// FIELDS.md 5.1 `properties`: [registry key, youprop.h name] of every
// u.uprops[] slot, in prop.h order.  The engine keeps a slot's words as
// u.uprops.H<name> (also bare <name>), E<name> and B<name>; an intrinsic the
// current form grants (FROMFORM) lives in u.formprops instead (Stun as Stunned).
const PROPERTY_KEYS = vocab('property');
const PROPERTY_NAME_OVERRIDES = { WARN_UNDEAD: 'Undead_warning', BLND_RES: 'Blnd_resist', ADORNED: 'Adornment' };
const PROPERTIES = TIMED_PROPS.map(({ name, propertyName }, i) =>
    [PROPERTY_KEYS[i + 1], PROPERTY_NAME_OVERRIDES[name] ?? propertyName]);

// ---------------------------------------------------------------- NAMES (registry keys)
// Registry keys are C's names, made unique: class-prefixed magic items and a
// few renamed or split monsters (nethack-5.0.0.json enums.object / .monster).
const MONSTER_KEYS = vocab('monster'), OBJECT_KEYS = Object.assign(vocab('object'), vocab('objectAppearance'));
// FIELDS.md modules.v1 "Added types": a module's type is `mod:<content id>`.
const modKey = (t) => t?.mod_id && `mod:${t.mod_id}`;
const monsterKey = (i) => MONSTER_KEYS[i] ?? modKey(monster_by_pmidx(i)) ?? monster_by_pmidx(i)?.name;
// Key -> index maps over the engine's tables, which modules extend per game:
// rebuilt by every export and import.
let monsterIndex = null, objectIndex = null;
function monsterIndexMap() {
    if (!monsterIndex) {
        monsterIndex = new Map();
        for (let i = 0; monster_by_pmidx(i); i++) monsterIndex.set(monsterKey(i), i);
    }
    return monsterIndex;
}
const monsterByKey = (key) => monsterIndexMap().get(key);

// ---------------------------------------------------------------- RNG
// FIELDS.md 4.4 RngState: an ISAAC64 context (isaac64.js) as hex words.
const RngStream = fieldTable(`
accumulator a u64hex
lastResult b u64hex
counter c u64hex
remaining n
memory m u64hexList
results r u64hexList
`);
const exportRngStream = (ctx) => exportFields(ctx, RngStream, { algorithm: 'isaac64', algorithmVersion: 1, wordEncoding: 'u64-lower-hex-16' });
const importRngStream = (s) => importFields({}, RngStream, s);

// ---------------------------------------------------------------- OBJECTS
// FIELDS.md 7.1 Object: the fields every object has, then the ones its type
// selects (registry `stateKind`).
const OBJECT = fieldTable(`
id o_id objectId
quantity quan int64
weight owt int
age age int64
wornMask owornmask int64
nutritionRemaining oeaten int
blessed
cursed
knownExact known
knownDescription dknown
knownBuc bknown
knownErosionProof rknown
knownContents cknown
knownLock lknown
knownTrap tknown
unpaid
noCharge no_charge
lit lamplit
greased
globby
pickedUpPreviously pickup_prev
ghostly
lossReason how_lost lossReason
inventoryLetter invlet string
condition.primaryDamage oeroded int
condition.secondaryDamage oeroded2 int
condition.damageProof oerodeproof
condition.rechargeCount recharged int
condition.locked olocked
condition.broken obroken
condition.onIce on_ice
`, 'bool');
// obj.h:130-136: on these types C's erosion/broken bits are the flags this
// engine names separately.  [condition field, member, engine name, applies]
const BIT_ALIASES = [['primaryDamage', 'oeroded', 'orotten', (o) => o.oclass === FOOD_CLASS],
    ['primaryDamage', 'oeroded', 'odiluted', (o) => o.oclass === POTION_CLASS], ['secondaryDamage', 'oeroded2', 'norevive', (o) => o.oclass === FOOD_CLASS],
    ['broken', 'obroken', 'degraded_horn', (o) => OBJECT_KEYS[o.otyp] === 'unicorn horn'],
    ['rechargeCount', 'recharged', 'on_ice', (o) => OBJECT_KEYS[o.otyp] === 'corpse']]; // obj.h:103 on_ice
const SPECIES_STATE = fieldTable('species corpsenm species\ngender spe corpseGender'), SPECIES_ONLY = fieldTable('species corpsenm species');
const STATE_FIELDS = {
    enchantment: fieldTable('enchantment spe'),
    charges: fieldTable('charges spe'),
    corpse: SPECIES_STATE,
    figurine: SPECIES_STATE,
    statue: SPECIES_STATE,
    'candy wrapper': fieldTable('wrapper spe candyWrapper'),
    egg: SPECIES_ONLY,
    tin: SPECIES_ONLY,
    fruit: fieldTable('fruit spe fruitId'),
    towel: fieldTable('wetness spe'),
    candelabrum: fieldTable('attachedCandles spe'),
    'magic lamp': fieldTable('djinniPresent spe bit'),
    leash: fieldTable('leashedMonster leashmon monsterRef'),
    'potion origin': fieldTable('fromSink fromsink bool'),
    'spellbook study': fieldTable('studyCount spestudied'),
    novel: fieldTable('novelIndex novelidx int ifUnset=-1\nstudyCount spestudied'),
    // the kinds C keeps in obj->spe as one of a few values (mkobj.c mksobj(),
    // mkroom.c's royal coffers, pickup.c, objnam.c, write.c)
    'light origin': fieldTable('transformedFromSpecialLight spe speZeroIsTrue'),
    'special container': fieldTable('specialContents spe specialContainerContents'),
    'scare monster scroll': fieldTable('pickupState spe scareScrollState'),
    'mail scroll': fieldTable('provenance spe mailProvenance'),
    venom: fieldTable('createdByHero spe speOneIsTrue'),
    'stack variant': fieldTable('stackVariant spe'),
};
const GENERIC_OBJECTS = 18; // objects[1..17] are the per-class generic entries
const TIN_PREPARATIONS = vocab('tinPreparation');
// The registry's `stateKind` per otyp; a module's added type takes the kind
// of the type it is like.
const OBJECT_RULES = REGISTRY.enums.object.reduce((rows, e) => { rows[e.cIndex] = e; return rows; }, []);
const objectRule = (otyp) => objects[otyp].mod_like != null ? objectRule(objects[otyp].mod_like) : OBJECT_RULES[otyp];
const stateKind = (otyp) => objectRule(otyp)?.stateKind ?? 'none';
const SPE_MAX = { corpse: 3, figurine: 3, statue: 7, egg: 2, towel: 7, candelabrum: 7, 'stack variant': 7,
    'magic lamp': 1, 'light origin': 1, 'special container': 2, 'scare monster scroll': 1, 'mail scroll': 2, venom: 1,
    none: 0, leash: 0, 'potion origin': 0, 'spellbook study': 0, novel: 0 };

// ---------------------------------------------------------------- TIMERS
// FIELDS.md 10.3.  Object timers live on their object (mkobj.js obj.timers),
// melt-ice timers on their level (level.level_timers); C's single queue is
// those records in deadline order, ties by queue place (seq, mkobj.js
// timer_ids()); the id is C's tid.  The queue is batched by owner: the global
// and current-level timers first, then each stored level's in ledger order
// (bundles are listed that way).  Import numbers seq down the queue.
const TIMER_ACTIONS = words('rot organic|rot corpse|revive monster|zombify monster|burn object|hatch egg|transform figurine|shrink glob|melt ice');
// Containers precede their contents in the native object chains.
function visitObjects(list, visit, placement) {
    for (const o of list ?? []) visitObject(o, visit, placement);
}
function visitObject(o, visit, placement) {
    visit(o, placement);
    if (o.cobj?.length) visitObjects(o.cobj, visit, placement && {
        kind: 'contained', container: ref('objects', objectId(o)),
    });
}
function exportTimers(bundles) {
    const out = [];
    let batch = 0;
    const add = (t, target, kind = 'object', action = t.action) => out.push({ id: `timer:${t.tid}`, deadline: String(t.when),
        kind, action: TIMER_ACTIONS[action], target, batch, seq: t.seq });
    const scan = (list, prefix) => visitObjects(list, (o) => {
        for (const t of obj_timer_list(o)) add(t, ref('objects', objectId(o), prefix));
    });
    scan(game.invent, '');
    scan(game.migrating_objs, '');
    scan(game.gg?.gmst_invent, '');
    for (const m of game.migrating_mons ?? []) scan(m.minvent, '');
    bundles.forEach(([levelId, { level: lev }], i) => {
        batch = i;
        scan(lev.objects, levelId);
        scan(lev.buriedobjlist, levelId);
        for (const m of lev.monsters) scan(m.minvent, levelId);
        for (const t of lev.level_timers ?? [])
            add(t, { level: levelId, position: [t.where >> 16, t.where & 0xffff] }, 'level', MELT_ICE_AWAY);
    });
    return out.sort((a, b) => a.batch - b.batch || a.deadline - b.deadline || b.seq - a.seq)
        .map(({ batch: _, seq: __, ...t }) => t);
}
function importTimers(g, bundles) {
    const queue = g.scheduler?.timerQueue ?? [];
    game._timer_seq = queue.length;
    queue.forEach((id, i) => {
        const r = g.entities.timers[id], t = { when: Number(r.deadline), tid: entityNumber(id), seq: queue.length - i };
        if (r.kind === 'level') {
            const [x, y] = r.target.position;
            (bundles.get(r.target.level).level.level_timers ??= []).push({ ...t, where: (x << 16) | y });
        } else {
            const o = objectOf(r.target);
            set_obj_timer_list(o, [...obj_timer_list(o), { ...t, kind: TIMER_OBJECT, action: TIMER_ACTIONS.indexOf(r.action) }]);
        }
    });
}

// ---------------------------------------------------------------- LIGHT SOURCES
// FIELDS.md 9.4, 10.2.  light.js hangs each level's chain off level.light_base;
// a light whose target leaves with the hero or migrates (timeout.c:2558
// obj_is_local(), mon_is_local()) is global, like the target's record.
// A light is named for what it is attached to.
const isMigrating = (m) => (game.migrating_mons ?? []).includes(m);
const objIsLocal = (o) => (o.where === OBJ_CONTAINED ? objIsLocal(o.ocontainer)
    : o.where === OBJ_MINVENT ? !isMigrating(o.ocarry) : o.where === OBJ_FLOOR || o.where === OBJ_BURIED);
const lightIsGlobal = (ls) => ls.id === YOU || (ls.type === LS_OBJECT ? !objIsLocal(ls.id) : isMigrating(ls.id));
function exportLightSources(bundles, levelParts, globalEntities) {
    const order = [];
    bundles.forEach(([levelId, { level }], i) => {
        const part = levelParts[i];
        for (const ls of level.light_base ?? []) {
            const global = lightIsGlobal(ls), hero = ls.id === YOU, object = ls.type === LS_OBJECT;
            const targetId = hero ? 'hero' : object ? objectId(ls.id) : monsterId(ls.id);
            const id = `light:${targetId}`;
            // The target shares the light's part.
            const rec = { id, radius: ls.range, target: hero ? null : ref(object ? 'objects' : 'monsters', targetId) };
            if (hero) rec.heroAttached = true;
            (global ? globalEntities : (part.entities.lightSources ??= {}))[id] = rec;
            if (!global) (part.ordering.lightSources ??= []).push(id);
            order.push(ref('lightSources', id, global ? '' : levelId));
        }
    });
    return order;
}
// The current level's chain is the global order's own batch: global lights and
// the current level's, in order; other levels keep their part's order.
function importLightSources(record, bundles) {
    const { parts, manifest } = record.game;
    const make = (partId, lightId) => {
        const { radius, target } = parts[partId || 'global'].entities.lightSources[lightId];
        const object = target?.$ref.includes('/objects/'), key = refId(target);
        const id = !target ? YOU : object ? objectsById.get(key)
            : (partId ? bundles.get(partId).level.monsters : game.migrating_mons).find((m) => monsterId(m) === key);
        return { next: null, x: 0, y: 0, range: radius, type: object ? LS_OBJECT : LS_MONSTER, id, flags: 0 };
    };
    for (const [levelId, { level }] of bundles) {
        if (levelId !== manifest.currentLevel) {
            level.light_base = (parts[levelId].ordering?.lightSources ?? []).map((id) => make(levelId, id));
            continue;
        }
        level.light_base = [];
        for (const r of parts.global.ordering?.lightSources ?? []) {
            const partId = refPart(r);
            if (!partId || partId === levelId) level.light_base.push(make(partId, refId(r)));
        }
    }
}

const objectId = (o) => `object:${o.o_id}`;
const monsterId = (m) => `monster:${m.m_id}`;
// The imported object a $ref names (the record's objects, by id).
let objectsById = new Map();
const refId = (r) => (r?.$ref ?? r)?.split('/').pop();
const refPart = (r) => r.$ref.split('#')[0];
const objectOf = (r) => (r ? objectsById.get(refId(r)) ?? null : null);
// Entity records keyed by their ids.
const entityMap = (list, id, rec = (x) => x) => Object.fromEntries(list.map((x) => [id(x), rec(x)]));
const SPECIES_OBJECTS = new Set(['corpse', 'statue', 'figurine', 'egg', 'tin']);
const artifactKey = (i) => (i ? modKey(artilist[i]) ?? artilist[i]?.name ?? null : null);
const artifactIndex = key => artilist.findIndex((_, i) => artifactKey(i) === key);
function exportObject(o, placement) {
    const kind = stateKind(o.otyp), state = STATE_FIELDS[kind] ?? [];
    const rec = exportFields(o, OBJECT, {
        type: objectKey(o.otyp), placement, artifact: artifactKey(o.oartifact),
        position: placement.kind === 'floor' || placement.kind === 'buried' ? [o.ox, o.oy] : null,
        propertiesMask: '0', timersAttached: obj_timer_list(o).length, contents: (o.cobj || []).map(objectId),
        extra: { givenName: o.oextra?.oname || null, // mkobj.c save_mtraits(): a corpse's or statue's monster
            attachedMonster: o.oextra?.omonst ? exportMonster(get_mtraits(o, true)) : null,
            [o.globby ? 'billingWeight' : 'associatedIdentity']: o.globby ? o.oextra?.omid || null : CODECS.monsterId.toWire(o.oextra?.omid) },
    });
    rec.condition.hazardActive = !!(o.opoisoned || o.otrapped);
    if (rec.condition.hazardActive && objectRule(o.otyp)?.conditionSemantics.hazard === 'none') {
        rec.condition.hazardActive = false;
        rec.unmodeledState = { otrapped: 1 };
    }
    for (const [wire, , name, on] of BIT_ALIASES) if (on(o) && o[name]) rec.condition[wire] ||= wire === 'broken' || 1;
    if (placement.kind === 'migrating') rec.wornMask = '0'; // owornmask holds the arrival code
    rec.nameSource = !o.oextra?.oname ? 'none' : o.oartifact ? 'artifact' : o.ghostly ? 'bones' : 'player';
    const spe = o.spe ?? 0, max = kind === 'tin' ? 1 : SPE_MAX[kind];
    const min = kind === 'tin' && o.corpsenm >= 0 ? -TIN_PREPARATIONS.length : 0;
    if (max != null && (spe < min || spe > max)) {
        (rec.unmodeledState ??= {}).spe = spe;
        o = { ...o, spe: 0 };
    }
    exportFields(o, state, rec);
    if (kind === 'candy wrapper' && !rec.wrapper) {
        rec.wrapper = REGISTRY.enums.candyWrapper[0].key;
        (rec.unmodeledState ??= {}).spe = o.spe ?? 0;
    }
    if (kind === 'statue' && o.spe & CORPSTAT_HISTORIC) rec.historic = true;
    // FIELDS.md 7.1 egg arm: spe 1 laid by the hero (sit.c), 2 blessed royal jelly (apply.c:3670)
    if (kind === 'egg') [rec.laidByHero, rec.royalJellyUpgraded] = [o.spe === 1, o.spe === 2];
    if (kind === 'tin') { // eat.c tin_variety(): spe 1 spinach, -1-n preparation n
        rec.tinContents = o.spe === 1 ? 'spinach' : o.corpsenm >= 0 ? 'monster' : 'empty';
        rec.preparation = o.spe < 0 ? TIN_PREPARATIONS[-o.spe - 1] : null;
    }
    // FIELDS.md 7.1: a saddle keeps the monster that last wore it (steed.c:161 leashmon)
    if (rec.type === 'saddle' && o.leashmon && placement.kind !== 'migrating')
        rec.extensions = { ...rec.extensions, [SADDLE_HISTORY]: { formerCarrier: CODECS.monsterId.toWire(o.leashmon) } };
    if (objects[o.otyp].mod_like != null) elideLikeDefaults(rec, objectKey(objects[o.otyp].mod_like));
    return rec;
}
// Rebuild objects from their records; the caller links them into their
// owners' lists.
function importObject(rec) {
    const otyp = objectByKey(rec.type);
    const o = importFields({ otyp, oclass: objects[otyp].oclass, corpsenm: NON_PM, spe: 0,
        ox: 0, oy: 0, where: OBJ_FREE, ocarry: null, ocontainer: null }, OBJECT, rec);
    if (o.oclass === GEM_CLASS) o.corpsenm = 0; // mkobj.c:977, loadstone count
    if (Is_pudding(o)) o.corpsenm = monsterByKey('gray ooze') + otyp - GLOB_OF_GRAY_OOZE; // mkobj.c:967
    importFields(o, STATE_FIELDS[stateKind(otyp)] ?? [], rec);
    if (rec.historic) o.spe |= CORPSTAT_HISTORIC; // hack.h CORPSTAT_HISTORIC
    if (rec.laidByHero || rec.royalJellyUpgraded) o.spe = rec.laidByHero ? 1 : 2;
    if (rec.tinContents) o.spe = rec.tinContents === 'spinach' ? 1 : rec.preparation ? -1 - TIN_PREPARATIONS.indexOf(rec.preparation) : 0;
    if (rec.position) [o.ox, o.oy] = rec.position;
    if (rec.placement.kind === 'migrating') importMigrationPlacement(o, rec.placement);
    if (rec.artifact) o.oartifact = artifactIndex(rec.artifact);
    if (rec.condition?.hazardActive) o[o.oclass === WEAPON_CLASS ? 'opoisoned' : 'otrapped'] = true;
    if (rec.unmodeledState?.otrapped) o.otrapped = 1;
    if (rec.unmodeledState?.spe != null) o.spe = rec.unmodeledState.spe;
    for (const [, member, name, on] of BIT_ALIASES) if (on(o)) { o[name] = o[member] ? 1 : 0; o[member] = 0; }
    const { givenName, attachedMonster, associatedIdentity, billingWeight } = rec.extra ?? {};
    if (givenName || attachedMonster || associatedIdentity || billingWeight) o.oextra = { oname: givenName || null, omailcmd: null,
        omonst: attachedMonster ? Object.assign(importMonster(attachedMonster), { data: null }) : null,
        omid: billingWeight || CODECS.monsterId.toEngine(associatedIdentity) };
    if (rec.extensions?.[SADDLE_HISTORY]) o.leashmon = CODECS.monsterId.toEngine(rec.extensions[SADDLE_HISTORY].formerCarrier);
    return o;
}
const SADDLE_HISTORY = 'org.nethack.saddle-carrier-history';
// FIELDS.md 4.1.1 "Added types": `like` selects an added type's record shape
// and defaults, which a reader cannot find from the added `type`, so the
// fields of that shape at their defaults are left out, as the reference
// writes them.
const OBJECT_ARMS = SCHEMA.$defs.object.oneOf;
const SHARED_OBJECT_FIELDS = new Set(Object.keys(OBJECT_ARMS[0].properties).filter((k) => OBJECT_ARMS.every((a) => k in a.properties)));
function elideLikeDefaults(rec, likeKey) {
    const arm = OBJECT_ARMS.find(({ properties: { type } }) => type.const === likeKey || type.enum?.includes(likeKey));
    for (const [k, p] of Object.entries(arm.properties))
        if (p['x-livesnap-default'] && !SHARED_OBJECT_FIELDS.has(k) && rec[k] === p.default) delete rec[k];
}
const visitInventory = (m, visit) => visitObjects(m.minvent, visit,
    { kind: 'monster-inventory', monster: ref('monsters', monsterId(m)) });
// mkobj.c add_to_migration(): the destination in ox/oy, the arrival code in
// owornmask, the delivery species (M2 flags) in migr_species.
const MIGRATION_FLAGS = bitFlagObject({ doNotBreak: 1024, doNotScatter: 2048, toSpecies: 4096, leftovers: 8192 });
function migrationPlacement(o) {
    const code = o.owornmask | 0, species = o.migr_species > 0 ? o.migr_species : 0;
    const address = (dnum, dlevel) => (dlevel > 0 ? levelAddress(ledger_no({ dnum, dlevel })) : null);
    return { kind: 'migrating', destination: address(o.ox, o.oy), // none for species deliveries
        migrationOrigin: address(o.omigr_from_dnum | 0, o.omigr_from_dlevel | 0),
        arrival: ARRIVALS[code & 1023], ...MIGRATION_FLAGS.toWire(code), migrationTraits: CODECS.migrationTraits.toWire(species) };
}
function importMigrationPlacement(o, p) {
    const at = (a) => (a ? ledgerLevel(a.ledger) : { dnum: 0, dlevel: 0 }), to = at(p.destination), from = at(p.migrationOrigin);
    Object.assign(o, { where: OBJ_MIGRATING, ox: to.dnum, oy: to.dlevel, omigr_from_dnum: from.dnum, omigr_from_dlevel: from.dlevel,
        owornmask: MIGRATION_FLAGS.toEngine(p) | ARRIVALS.indexOf(p.arrival), migr_species: CODECS.migrationTraits.toEngine(p.migrationTraits ?? []) || NON_PM });
}
function exportObjects(visitAll) {
    const records = {};
    visitAll((o, placement) => { records[objectId(o)] = exportObject(o, placement); });
    return records;
}

// Link records' objects into their owners: contents into containers here,
// the rest by the caller.
function importObjects(entities) {
    const records = Object.values(entities ?? {});
    for (const rec of records) objectsById.set(rec.id, importObject(rec));
    for (const rec of records) {
        const o = objectsById.get(rec.id);
        o.cobj = (rec.contents ?? []).map((id) => objectsById.get(id));
        for (const c of o.cobj) { c.where = OBJ_CONTAINED; c.ocontainer = o; }
    }
}

// ---------------------------------------------------------------- MAP AND DISPLAY MEMORY
// FIELDS.md 8.2: one array per column, row-major over 80x21 squares; a column
// that holds only its default is left out.  Each column reads and writes one
// struct rm member of the engine's location (game.js makeLocation()).
const TERRAIN = vocab('terrain');
const isWall = (l) => l.typ >= VWALL && l.typ <= DBWALL;
const hasOrientation = (l) => isWall(l) || [SDOOR, DOOR, IRONBARS, DRAWBRIDGE_UP, DRAWBRIDGE_DOWN].includes(l.typ);
const DOOR_STATES = { doorway: D_NODOOR, broken: D_BROKEN, open: D_ISOPEN, closed: D_CLOSED, locked: D_LOCKED };
const doorState = (l) => Object.keys(DOOR_STATES).find((k) => DOOR_STATES[k] === (l.doormask & (D_BROKEN | D_ISOPEN | D_CLOSED | D_LOCKED))) ?? null;
// [wire, member, bit, terrain]: a boolean column kept as one bit of a member
// that means it only on that terrain.  C's five rm.flags bits are one word
// that each terrain names in part (FIELDS.md 9.8); the wall bits name dig and
// pass-wall resistance only on stone, walls, trees and bars, and other
// terrain that does not spend them on its own state keeps them as residue.
// Stairs and ladders keep none: making one assigns `ladder`, the whole word
// (mklev.c mkstairs()).  Ice made into other terrain keeps its icedpool bits.
const wallBits = (l) => l.typ <= TREE || l.typ === IRONBARS;
const WALL_INFO_BITS = W_NONDIGGABLE | W_NONPASSWALL;
const onTerrain = (...types) => (l) => types.includes(l.typ);
const noWallResidue = onTerrain(DRAWBRIDGE_UP, IRONBARS, DOOR, ALTAR, ICE, DRAWBRIDGE_DOWN, STAIRS, LADDER);
const terrainTransitionResidueBits = (l) => (l.typ <= SDOOR || noWallResidue(l) ? 0 : (l.wall_info | l.icedpool) & WALL_INFO_BITS);
const BIT_COLUMNS = [
    ['wallNonDiggable', 'wall_info', W_NONDIGGABLE, wallBits], ['wallNonPassable', 'wall_info', W_NONPASSWALL, wallBits],
    ['doorTrapped', 'doormask', D_TRAPPED],
    ['fountainBlessed', 'blessedftn', 1, FOUNTAIN], ['fountainLooted', 'looted', F_LOOTED, FOUNTAIN],
    ['fountainWarned', 'looted', F_WARNED, FOUNTAIN], ['sinkLootedPudding', 'looted', S_LPUDDING, SINK],
    ['sinkLootedDishwasher', 'looted', S_LDWASHER, SINK], ['sinkLootedRing', 'looted', S_LRING, SINK],
    ['treeLooted', 'looted', TREE_LOOTED, TREE], ['treeSwarmReleased', 'looted', TREE_SWARM, TREE],
    ['throneLooted', 'looted', T_LOOTED, THRONE], ['graveEmpty', 'emptygrave', 1, GRAVE],
    ['graveDisturbed', 'disturbed', 1, GRAVE], ['altarShrine', 'altarmask', AM_SHRINE, ALTAR],
    ['altarSanctum', 'altarmask', AM_SANCTUM, ALTAR], ['lit', 'lit', 1], ['wasLit', 'waslit', 1], ['roomEdge', 'edge', 1],
];
const ALTAR_MASKS = { unaligned: AM_NONE, chaotic: AM_CHAOTIC, neutral: AM_NEUTRAL, lawful: AM_LAWFUL };
// rm.h:224 `#define arboreal_sdoor candig`: C keeps the two facts in one bit,
// which the engine names arboreal_sdoor on a secret door and candig elsewhere.
const candigBit = (l) => !!(l.candig || l.arboreal_sdoor);
const setCandigBit = (l, v) => { if (v) l[l.typ === SDOOR ? 'arboreal_sdoor' : 'candig'] = 1; };
const isDrawbridge = onTerrain(DRAWBRIDGE_UP, DRAWBRIDGE_DOWN);
// A column naming the bits `mask` of `member` by `values`, where `on(loc)`.
const maskColumn = (wire, member, mask, values, on = () => true) => [wire, null,
    (l) => (on(l) ? Object.keys(values).find((k) => values[k] === (l[member] & mask)) ?? null : null),
    (l, v) => { if (v) l[member] = (l[member] & ~mask) | values[v]; }];
// [wire, default, read(loc), write(loc, value)] for the other columns.
const MapColumns = [
    ['terrain', 'stone', (l) => TERRAIN[l.typ], (l, v) => { l.typ = TERRAIN.indexOf(v); }],
    ['seenDirections', 0, (l) => l.seenv | 0, (l, v) => { l.seenv = v; }],
    // Residue: a staircase's direction (C keeps it in the ladder bits, which
    // no stairs field names) and wall bits the terrain leaves unnamed.
    ['terrainTransitionResidue', 0, (l) => (l.typ === STAIRS ? l.ladder & 7 : 0) | terrainTransitionResidueBits(l),
        (l, v) => { if (v & 7) l.ladder = v & 7; if (v & WALL_INFO_BITS) l.wall_info |= v & WALL_INFO_BITS; }],
    ['room', null, (l) => (l.roomno >= ROOMOFFSET ? roomIdOf(l.roomno) : null),
        (l, v) => { if (v) l.roomno = roomnoOf(v); }],
    maskColumn('roomMembershipSearch', 'roomno', -1, { 'diagonal neighbors': SHARED, 'all neighbors': SHARED_PLUS }),
    ['orientation', null, (l) => (l.horizontal ? 'horizontal' : hasOrientation(l) ? 'vertical' : null),
        (l, v) => { l.horizontal = v === 'horizontal'; }],
    ['wallMode', null, (l) => (isWall(l) || l.typ === SDOOR ? l.wall_info & WM_MASK : null),
        (l, v) => { if (v != null) l.wall_info = (l.wall_info & ~WM_MASK) | v; }],
    ['doorState', null, (l) => (l.typ === DOOR ? doorState(l) : l.typ === SDOOR && l.doormask & D_LOCKED ? 'locked' : null),
        (l, v) => { if (v) l.doormask = (l.doormask & D_TRAPPED) | DOOR_STATES[v]; }],
    ['ladderDirection', null, (l) => (l.typ === LADDER ? (l.ladder & LA_DOWN ? 'down' : 'up') : null),
        (l, v) => { if (v) l.ladder = v === 'down' ? LA_DOWN : LA_UP; }],
    maskColumn('iceOrigin', 'icedpool', -1, { pool: ICED_POOL, moat: ICED_MOAT }, onTerrain(ICE)),
    maskColumn('altarAlignment', 'altarmask', AM_MASK, ALTAR_MASKS, onTerrain(ALTAR)),
    maskColumn('drawbridgeDirection', 'drawbridgemask', DB_DIR, { north: 0, south: 1, east: 2, west: 3 }, isDrawbridge),
    maskColumn('drawbridgeSubstrate', 'drawbridgemask', DB_UNDER, { moat: DB_MOAT, lava: DB_LAVA, ice: DB_ICE, floor: DB_FLOOR }, isDrawbridge),
    ['digDownAllowed', false, candigBit, setCandigBit],
    ['arborealSecretDoor', false, candigBit, setCandigBit],
    ...BIT_COLUMNS.map(([wire, member, bit, typ]) => [wire, false,
        (l) => (typ === undefined || (typ.call ? typ(l) : l.typ === typ)) && !!(l[member] & bit),
        (l, v) => { if (v) l[member] = typeof l[member] === 'boolean' || (l[member] | 0) | bit; }]),
];
// FIELDS.md 9.8 ShopDamage: shk.js add_damage() keeps a copy of the square
// as it was (`old`); its TerrainFlagState is that copy's terrain and flag columns.
const TerrainFlagStateColumns = MapColumns.filter(([w]) => w in SCHEMA.$defs.terrainFlagState.properties);
const ShopDamage = fieldTable(`
createdMove when int64
repairCost cost int64
position place.x,place.y coord`);
const exportShopDamage = (d) => exportFields(d, ShopDamage,
    { originalTerrain: Object.fromEntries(TerrainFlagStateColumns.map(([w, , read]) => [w, read(d.old)])) });
function importShopDamage(rec) {
    const old = {};
    for (const [w, , , write] of TerrainFlagStateColumns) write(old, rec.originalTerrain[w]);
    return importFields({ typ: old.typ, old }, ShopDamage, rec);
}
// FIELDS.md 9.8: a bones level's bonesinfo (bones.c savebones()), and the
// #overview copy dungeon.c recalc_mapseen() makes of it; an array or a list.
const CemeteryEntry = fieldTable(`
who who string
deathReason how string
deathDatetime when string
position frpx,frpy coord
known bonesknown bool`);
const graves = (h) => chainItems(h).map((c) => exportFields(c, CemeteryEntry));
const ungraves = (a = []) => a.map((rec) => importFields({}, CemeteryEntry, rec));

// Squares in cell order: y outer, x inner (FIELDS.md `row-major-yx`).
function forCells(lev, fn) {
    for (let y = 0; y < ROWNO; y++) for (let x = 0; x < COLNO; x++) fn(lev.locations[x][y], x, y, y * COLNO + x);
}
function exportMap(lev, lastseentyp) {
    const columns = {}, memory = {};
    for (const [wire, dflt, read] of MapColumns) {
        const col = [];
        forCells(lev, (l) => col.push(read(l)));
        if (col.some((v) => v !== dflt)) columns[wire] = col;
    }
    const glyphs = [], seen = [];
    // display.c map_object(): while hallucinating a statue is drawn as a random monster
    // (disp_objglyph, a drawnGlyphs entry) but remembered as a random object (glyph).
    forCells(lev, (l, x, y) => { glyphs.push(wireGlyph(l.glyph)); seen.push(TERRAIN[lastseentyp?.[x]?.[y] | 0]); });
    if (glyphs.some((g) => g.kind !== 'unexplored')) memory.rememberedGlyph = glyphs;
    if (seen.some((t) => t !== 'stone')) memory.lastSeenTerrain = seen;
    return { width: COLNO, height: ROWNO, cellOrder: 'row-major-yx', columns, memory };
}
// Fills a fresh level's squares; returns its lastseentyp array.  The drawn
// memory is rendered later, once the level is installed (renderMemory).
function importMap(lev, map) {
    const lastseentyp = Array.from({ length: COLNO }, () => new Array(ROWNO).fill(0));
    forCells(lev, (l, x, y, i) => {
        for (const [wire, , , write] of MapColumns) {
            const col = map.columns?.[wire];
            if (col) write(l, col[i]);
        }
        const g = map.memory?.rememberedGlyph?.[i];
        l.glyph = g ? glyphNumber(g) : undefined;
        lastseentyp[x][y] = TERRAIN.indexOf(map.memory?.lastSeenTerrain?.[i] ?? 'stone');
    });
    return lastseentyp;
}
function renderMemory(lev) {
    forCells(lev, (l, x, y) => {
        l.remembered_glyph = l.glyph == null ? undefined : remembered_cell(l.glyph, x, y);
        l.invisMon = l.glyph === GLYPH_INVISIBLE;
    });
}

// FIELDS.md 8.2 RememberedGlyph, from the engine's glyph numbers: the
// registry's mapSymbol cmap names up to the first trap symbol.
const S_ARROW_TRAP = vocab('mapSymbol').indexOf('arrow trap'), MAP_SYMBOLS = vocab('mapSymbol').slice(0, S_ARROW_TRAP);
const WALL_SETS = words('main|Mines|Gehennom|Fort Ludios|Sokoban');
const ALTAR_GLYPHS = ['unaligned', 'chaotic', 'neutral', 'lawful', null];
const GENDER = (female) => (female ? 'female' : 'male');
function wireGlyph(glyph) {
    const p = glyph_parts(glyph);
    switch (p.kind) {
    case 'invisible': return { kind: 'invisible monster' };
    case 'warning': return { kind: 'warning', level: p.level };
    case 'monster': return { kind: 'monster', species: monsterKey(p.pm), gender: GENDER(p.female), presentation: p.presentation };
    case 'object': case 'corpse': case 'statue': {
        const detail = p.kind === 'corpse' ? { kind: 'corpse', species: monsterKey(p.pm) }
            : p.kind === 'statue' ? { kind: 'statue', species: monsterKey(p.pm), gender: GENDER(p.female) }
              : p.otyp > 0 && p.otyp < GENERIC_OBJECTS ? { kind: 'object class', objectClass: OBJECT_CLASSES[p.otyp] }
                : isAppearance(p.otyp) ? { kind: 'appearance', appearance: objectKey(p.otyp) } // a hallucinated one
                  : { kind: 'object', object: objectKey(p.otyp) };
        return p.pile ? { kind: 'object', detail, pileTop: true } : { kind: 'object', detail };
    }
    case 'cmap': {
        if (p.cmap >= S_ARROW_TRAP) return { kind: 'trap', trap: TRAPS[p.cmap - S_ARROW_TRAP + 1] };
        const g = { kind: 'terrain', symbol: MAP_SYMBOLS[p.cmap] };
        if (p.wallSet != null) g.wallSet = WALL_SETS[p.wallSet];
        if (p.altar != null && ALTAR_GLYPHS[p.altar]) g.altarAlignment = ALTAR_GLYPHS[p.altar];
        return g;
    }
    default: return { kind: p.kind };
    }
}
function glyphNumber(g) {
    const d = g.detail;
    switch (g.kind) {
    case 'unexplored': return undefined;
    case 'nothing': return glyph_from_parts({ kind: 'nothing' });
    case 'invisible monster': return glyph_from_parts({ kind: 'invisible' });
    case 'warning': return glyph_from_parts(g);
    case 'monster': return glyph_from_parts({ ...g, pm: monsterByKey(g.species), female: g.gender === 'female' });
    case 'trap': return glyph_from_parts({ kind: 'cmap', cmap: S_ARROW_TRAP + TRAPS.indexOf(g.trap) - 1 });
    case 'terrain': return glyph_from_parts({ kind: 'cmap', cmap: MAP_SYMBOLS.indexOf(g.symbol),
        wallSet: g.wallSet ? WALL_SETS.indexOf(g.wallSet) : null,
        altar: g.symbol === 'altar' ? ALTAR_GLYPHS.indexOf(g.altarAlignment ?? null) : null }); // null: Sanctum
    }
    const pile = !!g.pileTop;
    if (d.kind === 'corpse') return glyph_from_parts({ kind: 'corpse', pile, pm: monsterByKey(d.species) });
    if (d.kind === 'statue') return glyph_from_parts({ kind: 'statue', pile, pm: monsterByKey(d.species), female: d.gender === 'female' });
    const otyp = d.kind === 'object class' ? OBJECT_CLASSES.indexOf(d.objectClass) : objectByKey(d.object ?? d.appearance);
    return glyph_from_parts({ kind: 'object', pile, otyp });
}

// ---------------------------------------------------------------- MONSTERS
// FIELDS.md 6.1 MonsterExtra: C's mextra blocks, which this engine keeps both
// as direct monster fields and under mtmp.mextra.
const ShopkeeperExtra = fieldTable(`
shopRoom shoproom roomMinusOffset
shopLevel shoplevel levelIdOrNull
robbed robbed int64
credit credit int64
debit debit int64
loan loan int64
shopType shoptype roomType
following following bool
surcharge surcharge bool
dismissKops dismiss_kops bool
homePosition shk.x,shk.y coord
doorPosition shd.x,shd.y coord
visitCount visitct
breakSequence break_seq
sequenceWasPeaceful seq_peaceful bool
occupancyRecheckPending bill_p billRecheck
customerName customer string
shopkeeperName shknam string
`);
const BILL_RECHECK = -1000;
const exportBill = (shk) => (shk.bill ?? []).slice(0, shk.billct).map((bp) => exportFields(bp, BillEntry));
const PriestExtra = fieldTable(`
shrineRoom shroom roomMinusOffset
shrineLevel shrlevel levelIdOrNull
shrineAlignment shralign alignment
shrinePosition shrpos.x,shrpos.y coord
lastIntoneMove intone_time int64
lastEnterMove enter_time int64
lastHostileMove hostile_time int64
lastPeacefulMove peaceful_time int64
cheapskateCount cheapskate_count
`);
const MinionExtra = fieldTable(`
alignment min_align alignment
renegade renegade bool
`);
const BillEntry = fieldTable(`
objectId bo_id objectId
usedUp useup bool
unitPrice price int64
usedQuantity bquan int64
`);
const VaultGuardExtra = fieldTable(`
restoreCursor fcbeg
constructedLength fcend
vaultRoom vroom roomIndex
goal gdx,gdy coord
previousPosition ogx,ogy coord
homeLevel gdlevel levelId
warningCount warncnt
dropGoldDemandCount dropgoldcnt
released gddone bool
witnessFlags witness int64
`);
const BonesExtra = fieldTable(`
role role role
race race race
oldAlignment.type oldalign.type alignment
oldAlignment.record oldalign.record
oldAlignment.abuse oldalign.abuse
experienceLevelAtDeath deathlevel
luck
species mnum roleSpecies
female female bool
demigod demigod bool
crowned crowned bool
`);
// [wire, mextra member, table]
const EXTRAS = [['shopkeeper', 'eshk', ShopkeeperExtra], ['priest', 'epri', PriestExtra], ['minion', 'emin', MinionExtra]];
// The same, kept only under mtmp.mextra.
const MEXTRAS = [['vaultGuard', 'egd', VaultGuardExtra], ['bones', 'ebones', BonesExtra]];

// FIELDS.md 9.8: a vault guard's fake corridor square (struct fakecorridor)
// keeps its terrain and the rm.flags word it had, as a TerrainFlagState.
// This engine keeps that word in the location members that name it for each
// terrain (const.js clear_flags()): doormask only on doors.
const FLAG_WORD = ['wall_info', 'altarmask', 'ladder', 'drawbridgemask', 'looted', 'icedpool', 'emptygrave'];
function exportFakeCorridorCell({ fx, fy, ftyp, flags }) {
    const l = { typ: ftyp, doormask: ftyp === DOOR || ftyp === SDOOR ? flags : 0 };
    for (const k of FLAG_WORD) l[k] = flags;
    return { position: [fx, fy], state: Object.fromEntries(TerrainFlagStateColumns.map(([w, , read]) => [w, read(l)])) };
}
function importFakeCorridorCell({ position: [fx, fy], state }) {
    const l = {};
    for (const [w, , , write] of TerrainFlagStateColumns) write(l, state[w]);
    return { fx, fy, ftyp: l.typ, flags: ['doormask', ...FLAG_WORD].reduce((word, k) => word | l[k], 0) };
}

// dog.c migrate_to_level() parks the destination in mux/muy and the arrival
// code, preferred spot and origin in mtrack[0..2].
const ARRIVALS = words('random location|approximate coordinates|exact coordinates|up stairs|down stairs|up ladder|down ladder|branch stairs|magic portal|with hero');
function exportMigration(m, rec) {
    const [code, near, from] = m.mtrack;
    Object.assign(rec, {
        placement: m.mstate & MON_LIMBO ? 'limbo' : 'migrating', position: m.mx || m.my ? [m.mx, m.my] : null,
        believedHeroPosition: [0, 0], track: [],
        destinationLevel: `level:${ledger_no({ dnum: m.mux, dlevel: m.muy })}`, arrivalMode: ARRIVALS[code.x],
        preferredPosition: [near.x, near.y], originLevel: levelAddress(ledger_no({ dnum: from.x, dlevel: from.y })),
        arrivingFromDeeperLevel: !!(code.y & 1), originWasWizardTower: !!(code.y & 2),
    });
}
function importMigration(m, rec) {
    const dest = ledgerLevel(entityNumber(rec.destinationLevel)), from = ledgerLevel(rec.originLevel.ledger);
    Object.assign(m, { mstate: m.mstate | MON_MIGRATING | (rec.placement === 'limbo' ? MON_LIMBO : 0),
        mx: rec.position?.[0] ?? 0, my: rec.position?.[1] ?? 0, mux: dest.dnum, muy: dest.dlevel,
        mtrack: [{ x: ARRIVALS.indexOf(rec.arrivalMode), y: +rec.arrivingFromDeeperLevel | (rec.originWasWizardTower ? 2 : 0) },
            { x: rec.preferredPosition[0], y: rec.preferredPosition[1] }, { x: from.dnum, y: from.dlevel }, { x: 0, y: 0 }] });
}
function exportMonster(m) {
    const rec = exportFields(m, Monster, {
        // m_detach() (mon.c:2808) marks a dead monster MON_DETACH until dmonsfree(): FIELDS.md placement `deleted`
        species: monsterKey(m.data.pmidx), placement: m.mstate & MON_DETACH ? 'deleted' : 'floor',
        inventory: (m.minvent || []).map(objectId), wielded: m.mw ? ref('objects', objectId(m.mw)) : null,
        extra: { givenName: m.mextra?.mgivenname || null }, gearRecheckPending: !!(m.misc_worn_check & I_SPECIAL),
    });
    // a bones remnant keeps m_id 0 (restore.c reset_oattached_mids); FIELDS.md 3 allows monster:0 there
    rec.id = monsterId(m);
    if (m.mstate & MON_MIGRATING) {
        exportMigration(m, rec);
        // dog.c migrate_to_level() leaves the tail's segment count in wormno
        if (m.wormno) rec.wormState = { kind: 'detached segments', segmentCount: m.wormno };
    }
    // FIELDS.md 6.1: the whole native word, with this engine's terrain-fallout bits and
    // the off-map bit a displaced monster keeps into limbo (mon.c mnearto)
    const ms = m.mstate | m.terrain_fallout;
    if (ms & ~0x1ff || ms & MON_OFFMAP && ms & (MON_MIGRATING | MON_LIMBO)) rec.unmodeledState = { mstate: ms };
    // the detail mextra.mcorpsenm holds for the current appearance (makemon.c set_mimic_sym):
    // a mimicked corpse's species, slime mold's fruit, altar's alignment mask
    const { kind, value } = rec.appearance, mc = MCORPSENM(m);
    if (kind === 'object' && SPECIES_OBJECTS.has(stateKind(m.mappearance)))
        rec.appearance.objectSpecies = mc >= 0 ? monsterKey(mc) : null;
    if (kind === 'object' && value === 'slime mold') rec.appearance.fruit = `fruit:${mc}`;
    if (kind === 'map feature' && value === 'altar')
        rec.appearance.altarAlignment = Object.keys(ALTAR_MASKS).find((k) => ALTAR_MASKS[k] === mc);
    if (m.edog) rec.extra.pet = exportFields(m.edog, PetExtra, { parentMonster: monsterId(m) });
    for (const [wire, member, table] of [...EXTRAS, ...MEXTRAS]) {
        const e = m[member] ?? m.mextra?.[member];
        if (e) rec.extra[wire] = exportFields(e, table, { parentMonster: monsterId(m) });
    }
    const egd = m.mextra?.egd;
    if (egd) rec.extra.vaultGuard.fakeCorridor = egd.fakecorr.slice(0, egd.fcend).map(exportFakeCorridorCell);
    const shk = m.eshk ?? m.mextra?.eshk;
    if (shk) rec.extra.shopkeeper.bill = exportBill(shk);
    return rec;
}
function importMonster(rec) {
    const mnum = monsterByKey(rec.species);
    const m = importFields({ mnum, data: monster_by_pmidx(mnum), mtrack: [], mstate: 0, cham: NON_PM }, Monster, rec);
    if (rec.gearRecheckPending) m.misc_worn_check |= I_SPECIAL;
    if (rec.placement === 'deleted') m.mstate |= MON_DETACH;
    if (rec.destinationLevel) importMigration(m, rec);
    // FIELDS.md 6.1: the native mstate word, after the typed fields; its hack.h terrain-fallout
    // bits (0x30000000) are this engine's terrain_fallout
    const ms = rec.unmodeledState?.mstate;
    if (ms != null) Object.assign(m, { mstate: ms & ~0x30000000, terrain_fallout: ms & 0x30000000 });
    const { objectSpecies, fruit, altarAlignment } = rec.appearance ?? {};
    if (objectSpecies) set_mcorpsenm(m, monsterByKey(objectSpecies));
    if (fruit) set_mcorpsenm(m, entityNumber(fruit));
    if (altarAlignment) set_mcorpsenm(m, ALTAR_MASKS[altarAlignment]);
    if (rec.extra?.givenName) (m.mextra ??= {}).mgivenname = rec.extra.givenName;
    if (rec.extra?.pet) m.edog = importFields({ parentmid: m.m_id, ogoal: { x: 0, y: 0 } }, PetExtra, rec.extra.pet);
    for (const [wire, member, table] of EXTRAS) {
        const r = rec.extra?.[wire];
        if (r) m[member] = (m.mextra ??= {})[member] = importFields({}, table, r);
    }
    for (const [wire, member, table] of MEXTRAS) {
        const r = rec.extra?.[wire];
        if (r) (m.mextra ??= {})[member] = importFields({ parentmid: m.m_id }, table, r);
    }
    if (rec.extra?.vaultGuard) m.mextra.egd.fakecorr = rec.extra.vaultGuard.fakeCorridor.map(importFakeCorridorCell);
    const bill = rec.extra?.shopkeeper?.bill;
    if (bill) Object.assign(m.eshk, { bill: bill.map((b) => importFields({}, BillEntry, b)), billct: bill.length });
    if (m.edog) (m.mextra ??= {}).edog = m.edog;
    m.minvent = (rec.inventory ?? []).map((id) => Object.assign(objectsById.get(id), { where: OBJ_MINVENT, ocarry: m }));
    if (rec.wielded) m.mw = objectOf(rec.wielded);
    return m;
}

// ---------------------------------------------------------------- LEVELS
// FIELDS.md 8-9: a level part holds one level's map, rooms, entities and
// orders.  The engine keeps the current level live (game.level, game.stairs,
// ...) and every other one as a do.js goto_level() store entry with the same
// members, so both are handled as such a bundle.
const SUBROOM_ID_BASE = MAXNROFROOMS + 1, MSROOMS = SUBROOM_ID_BASE * 2, UTSZ = 100;
// FIELDS.md 8.1 LevelDocument `flags`: C's level.flags.
const LevelFlags = fieldTable(`
fountainCount nfountains int
sinkCount nsinks int
temperature temperature int
stasisUntilMove stasis_until int64
hasShop has_shop
hasVault has_vault
hasZoo has_zoo
hasCourt has_court
hasMorgue has_morgue
hasBeehive has_beehive
hasBarracks has_barracks
hasTemple has_temple
hasSwamp has_swamp
noTeleport noteleport
hardFloor hardfloor
noMagicMapping nommap
heroMemory hero_memory
shortSightedMonsters shortsighted
graveyard
sokobanRules sokoban_rules
maze is_maze_lev
cavernous is_cavernous_lev
arboreal
hasTown has_town
wizardBones wizard_bones
corridorMaze corrmaze
randomMonsterGeneration rndmongen
deathDrops deathdrops
noAutoSearch noautosearch
fumaroles
stormy
`, 'bool');
// A rectangle (lowX, highX, lowY, highY) over C's lx, hx, ly, hy members,
// optionally prefixed (the exclusion box's nlx, ...).
const RECT = (wire, n = '') => fieldGroup(wire, '', `lowX ${n}lx\nhighX ${n}hx\nlowY ${n}ly\nhighY ${n}hy`);
// FIELDS.md 8.3 Room: C's struct mkroom (subrooms numbered past MAXNROFROOMS).
const Room = fieldTable(`
${RECT('bounds')}
type rtype roomType
originalType orig_rtype roomType
lit rlit bool
needsFilling needfill bool
needsJoining needjoining bool
firstDoorIndex fdoor
doorCount doorct
irregular irregular bool
roomNumberIndex roomnoidx_c
`);
// FIELDS.md 9.1 Trap: C's struct trap.
const Trap = fieldTable(`
type ttyp trapType
position tx,ty coord
seen tseen bool
triggeredOnce once bool
madeByHero madeby_u bool
`);
// The fields only some trap types have.
const TRAP_DETAILS = {
    'rolling boulder trap': fieldTable('launchPosition launch.x,launch.y coord\nsecondaryLaunchPosition launch2.x,launch2.y coord'),
    'squeaky board': fieldTable('noteIndex tnote'),
    pit: fieldTable('adjacentPitMask conjoined'),
    'spiked pit': fieldTable('adjacentPitMask conjoined'),
    'teleportation trap': fieldTable('destinationPosition teledest.x,teledest.y coord'),
};
// FIELDS.md 9.2 Engraving: C's struct engr.
const Engraving = fieldTable(`
type engr_type engravingType
position engr_x,engr_y coord
completionMove engr_time int64
actualText actualText string
rememberedText rememberedText string
pristineText pristineText string
guardsObjects guardobjects bool
wipeproof nowipeout bool
read eread bool
revealed erevealed bool
`);
// wipe_engr_at() walks C's text pointer past leading blanks (engrave.js
// engr_off): every level writes the visible suffix as actualText and the whole
// buffer as recoverableText (FIELDS.md 9.2: capture does not trim text).
function exportEngraving(e, id) {
    const rec = exportFields(e, Engraving, { id });
    if (e.engr_off) rec.recoverableText = ' '.repeat(e.engr_off) + rec.actualText;
    return rec;
}
const importEngraving = (rec) => importFields({ engr_off: rec.recoverableText ? rec.recoverableText.length - rec.actualText.length : 0 },
    Engraving, rec);
// FIELDS.md 9.3 Stairway: C's stairway chain (game.stairs).
const Stairway = fieldTable(`
position sx,sy coord
destinationLevel tolev levelIdOrNull
up up bool
ladder isladder bool
traversedByHero u_traversed bool
`);
// FIELDS.md 3.5 ExclusionZone.
const ExclusionZone = fieldTable(`
type zonetype exclusionZoneType
${RECT('rectangle')}
`);
// goto_level()'s arrival area (updest, dndest) and the box inside it to avoid.
const ArrivalDestination = fieldTable(`
${RECT('area')}
${RECT('exclusionArea', 'n')}
`);

// FIELDS.md 9.7 Region: a gas cloud (region.js); its remaining ttl travels as
// the move it runs out, the level's last active move plus the ttl.
const Rectangle = fieldTable(RECT(''));
const Region = fieldTable(`
enterMessage enterMsg nullable
leaveMessage leaveMsg nullable
heroInside heroInside bool
blamedOnHero herosFault bool
visible visible bool
damage arg
`);
// A monster of `lev` by its id or a $ref to it.
const monsterIn = (lev, r) => {
    const id = refId(r);
    return lev.monsters.find((m) => monsterId(m) === id);
};
function exportRegion(r, id, moves, onCurrentLevel) {
    return exportFields(r, Region, { id, kind: 'gas cloud', rectangles: r.rects.map((x) => exportFields(x, Rectangle)),
        attachment: r.attach2u ? { kind: 'hero' }
            : r.attach2m ? { kind: 'monster', monster: ref('monsters', monsterId(r.attach2m)) } : { kind: 'none' },
        expirationMove: r.ttl < 0 ? null : String(moves + r.ttl), monstersInside: r.monsters.map(monsterId),
        displaySymbol: r.arg ? 'poison cloud' : 'cloud', extensions: {},
        // #stats capacity: the live roster's on a level left behind (save_regions())
        monsterRosterCapacity: !onCurrentLevel ? r.monsters.length : r.max_monst | 0 });
}
function importRegion(rec, moves, lev) {
    const r = create_region(rec.rectangles.map((x) => importFields({}, Rectangle, x)));
    mark_gas_cloud(r, rec.damage);
    return importFields(Object.assign(r, { herosFault: false, attach2u: rec.attachment.kind === 'hero',
        attach2m: monsterIn(lev, rec.attachment.monster) ?? null,
        ttl: rec.expirationMove == null ? -1 : Number(rec.expirationMove) - moves,
        // region.c saves IDs even for monsters that left. run_regions prunes them on the next turn.
        monsters: (rec.monstersInside ?? []).map((id) => monsterIn(lev, id) ?? { m_id: entityNumber(id) }),
        max_monst: rec.monsterRosterCapacity ?? rec.monstersInside?.length ?? 0 }), Region, rec);
}

// FIELDS.md 9.6 LongWorm: worm.js keeps a worm's segments as a chain from its
// tail (wtails[wormno]) to the helper under its head (wheads[wormno]), and
// the tail squares in the level's wormsegs list.
const wormsOf = (lev) => lev.monsters.filter((m) => lev.wheads?.[m.wormno]).sort((a, b) => a.wormno - b.wormno);
function exportLongWorm(lev, m) {
    const segments = [];
    for (let s = lev.wtails[m.wormno]; s; s = s.nseg) segments.push([s.wx, s.wy]);
    return { id: `worm:${m.wormno}`, monster: ref('monsters', monsterId(m)), segments,
        nextGrowthMove: String(lev.wgrowtime[m.wormno] | 0) };
}
function importLongWorm(lev, rec) {
    const n = entityNumber(rec.id), worm = monsterIn(lev, rec.monster);
    const segs = rec.segments.map(([wx, wy]) => ({ nseg: null, wx, wy }));
    segs.forEach((s, i) => {
        s.nseg = segs[i + 1] ?? null;
        if (s.nseg) lev.wormsegs.push({ worm, x: s.wx, y: s.wy });
    });
    lev.wtails[n] = segs[0];
    lev.wheads[n] = segs.at(-1);
    lev.wgrowtime[n] = Number(rec.nextGrowthMove);
}

// FIELDS.md 9.10 WaterLevelState: the Planes of Water and Air keep their
// bubbles on the level (mkmaze.js lev.bubbles, each with its bm dimension and
// row masks); the box they bounce in and the bubble the hero steers are
// mkmaze.js file statics, the box one square inside wl's.
function exportWaterLevelState(lev, levelId, current) {
    if (!lev.bubbles?.length) return null;
    const { wl, hero } = water_statics, id = (b) => `bubble:${lev.bubbles.indexOf(b) + 1}`;
    return { kind: levelIdOf(game.water_level) === levelId ? 'water bubbles' : 'air clouds',
        bounds: { lowX: wl.xmin + 1, highX: wl.xmax - 1, lowY: wl.ymin + 1, highY: wl.ymax - 1 },
        bubbles: entityMap(lev.bubbles, id, (b) => ({ id: id(b), origin: [b.x, b.y], velocity: { dx: b.dx | 0, dy: b.dy | 0 },
            width: b.bm[0], height: b.bm[1], rows: b.bm.slice(2), extensions: {} })),
        order: lev.bubbles.map(id), heroSteeringBubble: current && lev.bubbles.includes(hero) ? id(hero) : null };
}
function importWaterLevelState(w) {
    const bubbles = w.order.map((id) => w.bubbles[id]).map(({ origin: [x, y], velocity: { dx, dy }, width, height, rows }) =>
        ({ x, y, dx, dy, bm: [width, height, ...rows], cons: [] }));
    const b = w.bounds;
    Object.assign(water_statics.wl, { xmin: b.lowX - 1, xmax: b.highX + 1, ymin: b.lowY - 1, ymax: b.highY + 1 });
    if (w.heroSteeringBubble) water_statics.hero = bubbles[w.order.indexOf(w.heroSteeringBubble)]; // only the current level's
    return bubbles;
}

// The dungeon a ledger number falls in, and the d_level it names.
function ledgerLevel(ledger) {
    const dnum = game.dungeons.findIndex((d) => ledger > d.ledger_start && ledger <= d.ledger_start + d.num_dunlevs);
    return { dnum, dlevel: ledger - game.dungeons[dnum].ledger_start };
}
const levelIdOf = (dlev) => (dlev?.dnum >= 0 && dlev.dlevel > 0 ? `level:${ledger_no(dlev)}` : null);
function levelAddress(ledger) {
    const { dnum, dlevel } = ledgerLevel(ledger), d = game.dungeons[dnum];
    return { levelId: `level:${ledger}`, dungeon: d.dname, depth: d.depth_start + dlevel - 1, ledger };
}
const chain = (head, link = 'next') => { const out = []; for (let s = head; s; s = s[link]) out.push(s); return out; };
const chainItems = (head) => Array.isArray(head) ? head : chain(head);
// Engine floor arrays keep the top object of each pile last.
function exportPiles(objects) {
    const piles = [];
    for (let i = objects.length - 1; i >= 0; i--) {
        const o = objects[i], x = o.ox, y = o.oy;
        const pile = piles[y * COLNO + x] ??= { at: [x, y], objects: [] };
        pile.objects.push(objectId(o));
    }
    return piles.filter(Boolean);
}
const roomOrderIds = (lev) => [...lev.rooms.slice(0, lev.nroom).map((_, i) => i),
    ...(lev.subrooms ?? []).slice(0, lev.nsubroom ?? 0).map((_, i) => SUBROOM_ID_BASE + i)];
// Room ids past MAXNROFROOMS name subrooms.
const roomAt = (lev, n) => (n > MAXNROFROOMS ? lev.subrooms[n - SUBROOM_ID_BASE] : lev.rooms[n]);
const trapId = (t) => `trap:${t.tx}:${t.ty}`;

// The live level's members of game, named as in a goto_level() store entry.
const LIVE_LEVEL = { level: 'level', stairs: 'stairs', utrack: '_utrack', utcnt: '_utcnt', utpnt: '_utpnt',
    updest: 'updest', dndest: 'dndest', lastseentyp: 'lastseentyp', exclusion_zones: 'exclusion_zones',
    regions: 'regions', max_regions: 'max_regions', billobjs: 'billobjs' };
const currentLevelBundle = () => ({ omoves: game.moves,
    ...Object.fromEntries(Object.entries(LIVE_LEVEL).map(([k, member]) => [k, game[member]])) });
// do.js keys stored levels "dnum:dlevel".
const levelStoreKey = (dlev) => `${dlev.dnum}:${dlev.dlevel}`;
const installLevelBundle = (b) => Object.entries(LIVE_LEVEL).forEach(([k, member]) => { game[member] = b[k]; });

function exportLevelDocument(b, ledger) {
    const lev = b.level, levelId = `level:${ledger}`;
    const monsters = [...lev.monsters].reverse();
    const floor = fobj(lev), buried = lev.buriedobjlist ?? [];
    const traps = [...(lev.traps ?? [])].reverse(), engravings = lev.engravings ?? [];
    const stairs = chain(b.stairs), regions = b.regions ?? [], worms = wormsOf(lev), moves = Number(b.omoves ?? game.moves);
    const regionId = (r) => `region:${regions.indexOf(r) + 1}`, wormId = (m) => `worm:${m.wormno}`;
    const rooms = {};
    for (const n of roomOrderIds(lev)) {
        const r = roomAt(lev, n), id = `room:${n}`;
        rooms[id] = exportFields({ roomnoidx_c: r.roomnoidx, ...r }, Room, { id,
            ...(r.needfill === FILL_LVFLAGS && { fillingMode: 'level flags only' }),
            subrooms: (r.sbrooms ?? []).map((sr) => `room:${SUBROOM_ID_BASE + lev.subrooms.indexOf(sr)}`),
            resident: r.resident ? ref('monsters', monsterId(r.resident)) : null });
    }
    const engrId = (e) => `engraving:${e.engr_x}:${e.engr_y}`, stairId = (s) => `stair:${s.sx}:${s.sy}`;
    return {
        format: 'nethack-livesnap-level-1', partId: levelId, schemaVersion: 1, ruleset: RULESET, levelId,
        identity: levelAddress(ledger), lastActiveMove: String(moves),
        regionAllocationCapacity: b.max_regions ?? regions.length, // a level left behind keeps its live count
        flags: exportFields(lev.flags, LevelFlags),
        arrival: { upDestination: exportFields(b.updest, ArrivalDestination), downDestination: exportFields(b.dndest, ArrivalDestination) },
        map: exportMap(lev, b.lastseentyp),
        doors: (lev.doors ?? []).slice(0, lev.doorindex).map((d) => [d.x, d.y]),
        rooms, roomOrder: Object.keys(rooms),
        entities: {
            monsters: entityMap(monsters, monsterId, exportMonster),
            objects: exportObjects((visit) => {
                visitObjects(floor, visit, { kind: 'floor', level: levelId });
                visitObjects(buried, visit, { kind: 'buried', level: levelId });
                for (const m of monsters) visitInventory(m, visit);
            }),
            traps: entityMap(traps, trapId, exportTrap),
            engravings: entityMap(engravings, engrId, (e) => exportEngraving(e, engrId(e))),
            stairs: entityMap(stairs, stairId, (s) => exportFields(s, Stairway, { id: stairId(s) })),
            regions: entityMap(regions, regionId, (r) => exportRegion(r, regionId(r), moves, lev === game.level)),
            worms: entityMap(worms, wormId, (m) => exportLongWorm(lev, m)),
            shopDamage: chain(lev.damagelist).map(exportShopDamage),
            cemetery: graves(lev.bonesinfo),
        },
        ordering: {
            monsters: monsters.map(monsterId), floorObjects: floor.map(objectId),
            buriedObjects: buried.map(objectId), piles: exportPiles(lev.objects), traps: traps.map(trapId), engravings: engravings.map(engrId),
            stairs: stairs.map(stairId), regions: regions.map(regionId), worms: worms.map(wormId),
        },
        heroTrack: { capacity: UTSZ, count: b.utcnt | 0, nextIndex: b.utpnt | 0,
            slots: CODECS.heroTrack.toWire(b.utrack ?? Array.from({ length: UTSZ }, () => ({ x: 0, y: 0 }))) },
        exclusions: (b.exclusion_zones ?? []).map((z) => exportFields(z, ExclusionZone)),
        waterLevel: exportWaterLevelState(lev, levelId, lev === game.level),
        specialState: { kind: 'none', data: {} },
        extensions: exportMapDescriptionsExtension(lev),
    };
}
function exportTrap(t) {
    const rec = exportFields(t, Trap, { id: trapId(t) });
    exportFields(t, TRAP_DETAILS[rec.type] ?? [], rec);
    // FIELDS.md 9.1: upstream's unset teledest (-1,-1) is left out, never written
    if (rec.destinationPosition?.[0] <= 0) delete rec.destinationPosition;
    if (['hole', 'trap door', 'level teleporter', 'magic portal'].includes(rec.type) && t.dst?.dnum >= 0)
        rec.destinationLevel = levelIdOf(t.dst);
    return rec;
}
function importTrap(rec) {
    const t = importFields({ launch: { x: 0, y: 0 }, dst: { dnum: -1, dlevel: -1 } }, Trap, rec);
    importFields(t, TRAP_DETAILS[rec.type] ?? [], rec);
    if (rec.destinationLevel) t.dst = ledgerLevel(entityNumber(rec.destinationLevel));
    return t;
}

function importLevelDocument(part) {
    const lev = new GameMap();
    importFields(lev.flags, LevelFlags, part.flags);
    const lastseentyp = importMap(lev, part.map);
    lev.rooms = [];
    lev.subrooms = [];
    for (const id of part.roomOrder ?? []) {
        const n = entityNumber(id), r = importFields({ nsubrooms: 0, sbrooms: [], roomnoidx: n }, Room, part.rooms[id]);
        if (part.rooms[id].fillingMode === 'level flags only') r.needfill = FILL_LVFLAGS;
        if (n > MAXNROFROOMS) lev.subrooms[n - SUBROOM_ID_BASE] = r;
        else lev.rooms[n] = r;
    }
    lev.nroom = lev.rooms.length;
    lev.nsubroom = lev.subrooms.length;
    lev.rooms.push({ hx: -1 });
    lev.doors = (part.doors ?? []).map(([x, y]) => ({ x, y }));
    lev.doorindex = lev.doors.length;
    if (part.waterLevel) lev.bubbles = importWaterLevelState(part.waterLevel);
    importMapDescriptionsExtension(lev, part.extensions);
    const ent = part.entities ?? {}, ord = part.ordering ?? {}, byId = (id) => objectsById.get(id);
    importObjects(ent.objects);
    // Floor objects: the array keeps C's per-square pile order (top last),
    // fobj order rides on the placement stamps.
    ord.floorObjects?.forEach((id, i, floor) => {
        const o = byId(id);
        o.where = OBJ_FLOOR;
        o.fobj_seq = floor.length - i;
    });
    lev.objects = (ord.piles ?? []).flatMap((pile) => pile.objects.map(byId).reverse())
        .sort((a, b) => a.oy - b.oy || a.ox - b.ox);
    lev.buriedobjlist = (ord.buriedObjects ?? []).map((id) => Object.assign(byId(id), { where: OBJ_BURIED }));
    lev.monsters = (ord.monsters ?? []).map((id) => importMonster(ent.monsters[id])).reverse();
    lev.pending_terrain_effects = lev.monsters.some((m) => m.terrain_fallout); // restore.c getlev()
    for (const id of part.roomOrder ?? []) {
        const rec = part.rooms[id], r = roomAt(lev, entityNumber(id));
        r.sbrooms = (rec.subrooms ?? []).map((sid) => roomAt(lev, entityNumber(sid)));
        r.nsubrooms = r.sbrooms.length;
        if (rec.resident) r.resident = monsterIn(lev, rec.resident);
    }
    if (ord.worms?.length) {
        Object.assign(lev, { wtails: Array(MAX_NUM_WORMS).fill(null), wheads: Array(MAX_NUM_WORMS).fill(null),
            wgrowtime: Array(MAX_NUM_WORMS).fill(0), wormsegs: [] });
        for (const id of ord.worms) importLongWorm(lev, ent.worms[id]);
    }
    lev.traps = (ord.traps ?? []).map((id) => importTrap(ent.traps[id])).reverse();
    lev.engravings = (ord.engravings ?? []).map((id) => importEngraving(ent.engravings[id]));
    lev.damagelist = linked((ent.shopDamage ?? []).map(importShopDamage))[0] ?? null;
    lev.bonesinfo = ungraves(ent.cemetery);
    const t = part.heroTrack, moves = Number(part.lastActiveMove);
    return {
        level: lev, stairs: linked((ord.stairs ?? []).map((id) => importFields({}, Stairway, ent.stairs[id])))[0] ?? null,
        omoves: moves, lastseentyp, billobjs: [],
        regions: (ord.regions ?? []).map((id) => importRegion(ent.regions[id], moves, lev)), regionMoves: moves,
        max_regions: part.regionAllocationCapacity ?? ord.regions?.length ?? 0,
        exclusion_zones: (part.exclusions ?? []).map((z) => importFields({}, ExclusionZone, z)),
        utrack: CODECS.heroTrack.toEngine(t.slots), utcnt: t.count, utpnt: t.nextIndex,
        updest: importDest(part.arrival?.upDestination), dndest: importDest(part.arrival?.downDestination),
    };
}
const importDest = (d) => (!d || (!d.area.highX && !d.area.highY) ? undefined : importFields({}, ArrivalDestination, d));

// ---------------------------------------------------------------- Dungeon
// FIELDS.md 11.1 DungeonState: dungeon.c's dungeons[], branches and special
// level chain, as this engine keeps them on game.
const Dungeon = fieldTable(`
displayName dname string
prototype proto string
bonesKey boneid string
fillLevel fill_lvl string
themedRooms themerms string
entryLevelNumber entry_lev
reachedLevelNumber dunlev_ureached
levelCount num_dunlevs
ledgerStart ledger_start
depthStart depth_start
alignment flags.align alignmentMask
hellish flags.hellish bool
mazeLike flags.maze_like bool
rogueLike flags.rogue_like bool
unconnected flags.unconnected bool
`);
const SpecialLevelAssignment = fieldTable(`
level dlevel levelIdOrNull
key proto string
bonesKey boneid string
variantCount rndlevs
alignment flags.align alignmentMask
flags.town flags.town bool
flags.hellish flags.hellish bool
flags.mazeLike flags.maze_like bool
flags.rogueLike flags.rogue_like bool
`);
const Branch = fieldTable(`
endpointA end1 branchEndpoint
endpointB end2 branchEndpoint
type type branchType
endOrientation end1_up branchEndOrientation
`);
// dungeon.c's named levels (svd.*_level), { 0, 0 } when the game has none.
const ANCHORS = fieldTable(`
airPlane air_level
asmodeus asmodeus_level
astralPlane astral_level
baalzebub baalzebub_level
bigRoom bigroom_level
castle stronghold_level
earthPlane earth_level
fakeWizardPortal portal_level
firePlane fire_level
juiblex juiblex_level
knox knox_level
medusa medusa_level
oracle oracle_level
orcus orcus_level
rogueLevel rogue_level
sanctum sanctum_level
valley valley_level
waterPlane water_level
wizardTower1 wiz1_level
wizardTower2 wiz2_level
wizardTower3 wiz3_level
minesEnd mineend_level
sokobanEnd sokoend_level
questHome qstart_level
questLocate qlocate_level
questGoal nemesis_level
`, 'levelIdOrNull');
const DUNGEON_ROLES = { minesDungeon: 'mines_dnum', questDungeon: 'quest_dnum', sokobanDungeon: 'sokoban_dnum',
    tutorialDungeon: 'tutorial_dnum', towerDungeon: 'tower_dnum' };
// A branch whose entrance dungeon.c has not placed yet names no dungeon.
const branchEndpoint = (dlev) => (dlev.dnum < game.dungeons.length ? { kind: 'level', level: levelIdOf(dlev) } : { kind: 'unplaced' });
const branchEndpointLevel = (e) => (e.kind === 'level' ? ledgerLevel(entityNumber(e.level)) : { dnum: game.dungeons.length, dlevel: 0 });
const branchId = (b) => `branch:${b.id}`;
const branchList = () => chainItems(game.branches);
// Chain records in list order through their `next` members.
const linked = (list) => {
    list.forEach((x, i) => { x.next = list[i + 1] ?? null; });
    return list;
};

// mklev.js keeps the loaded themerms script's shuffled `align` per dungeon.
const THEME_ALIGNS = keyOfValue({ lawful: 'law', neutral: 'neutral', chaotic: 'chaos' });
function exportDungeonState(levelIds) {
    const seen = new Map((game.mapseenchn ?? []).map(ms => [levelIdOf(ms.lev), ms]));
    const ids = new Set([...levelIds, ...seen.keys()]);
    for (const [n, info] of Object.entries(game.level_info ?? {})) if (info?.flags & VISITED) ids.add(`level:${n}`);
    const dname = (dnum) => game.dungeons[dnum].dname;
    const branches = entityMap(branchList(), branchId, (b) => exportFields(b, Branch, { id: branchId(b) }));
    const specialLevels = Object.fromEntries(chainItems(game.sp_levchn).map((sp, i) => [`special:${i + 1}`, exportFields(sp, SpecialLevelAssignment)]));
    return {
        dungeons: Object.fromEntries(game.dungeons.map((d, i) => [d.dname, exportFields(d, Dungeon,
            { themedRoomsAlignmentOrder: game._luathemes_loaded?.[i]?.map?.(THEME_ALIGNS.toWire) ?? null })])),
        branches, branchOrder: Object.keys(branches),
        specialLevels, specialLevelOrder: Object.keys(specialLevels),
        generatedLevels: Object.fromEntries(Array.from(ids, id => {
            const n = entityNumber(id), partExists = levelIds.includes(id), visited = !!(game.level_info?.[n]?.flags & VISITED);
            const annotation = seen.get(id)?.custom || game._level_annotations?.[levelStoreKey(ledgerLevel(n))] || null;
            return [id, { level: id, address: levelAddress(n), visited, partExists, annotation }];
        })),
        mainDungeon: dname(0),
        ...Object.fromEntries(Object.entries(DUNGEON_ROLES).map(([k, v]) => [k, dname(game[v])])),
        levelAnchors: exportFields(game, ANCHORS),
        invocationPosition: game.inv_pos?.x || game.inv_pos?.y ? [game.inv_pos.x, game.inv_pos.y] : null,
        planeBubbleTraversal: water_statics.up ? 'forward' : 'reverse',
    };
}
function importDungeonState(d) {
    game.level_info = [];
    for (const r of Object.values(d.generatedLevels))
        game.level_info[r.address.ledger] = { flags: r.visited ? VISITED : 0 };
    const byName = new Map(Object.values(d.dungeons).map((r) => [r.displayName, r]));
    for (const dg of game.dungeons) importFields(dg, Dungeon, byName.get(dg.dname));
    game._luathemes_loaded = Object.fromEntries(game.dungeons.map((dg, i) =>
        [i, byName.get(dg.dname)?.themedRoomsAlignmentOrder?.map(THEME_ALIGNS.toEngine)]).filter(([, v]) => v));
    const branches = linked((d.branchOrder ?? []).map((id) => importFields({ id: entityNumber(id) }, Branch, d.branches[id])));
    game.branches = Array.isArray(game.branches) ? branches : branches[0] ?? null;
    const specials = linked((d.specialLevelOrder ?? []).map((id) => importFields({ flags: {} }, SpecialLevelAssignment, d.specialLevels[id])));
    game.sp_levchn = Array.isArray(game.sp_levchn) ? specials : specials[0] ?? null;
    importFields(game, ANCHORS, d.levelAnchors ?? {});
    const pos = d.invocationPosition;
    game.inv_pos = pos ? { x: pos[0], y: pos[1] } : null;
    water_statics.up = d.planeBubbleTraversal === 'forward';
    game._full_dungeon = null; // the launch's dungeon model (allmain.js); readers fall back to the members above
}

// ---------------------------------------------------------------- KNOWLEDGE, PROGRESS, OVERLAYS
// FIELDS.md 11.2-11.4: what the hero knows of object types and levels, game
// progress, and the per-game object table (shuffled appearances).
const COLORS = vocab('color');
// objectDirection: "none", the wand/spellbook zap kinds, then the strike kinds.
const DIRECTIONS = vocab('objectDirection'), ZAPS = DIRECTIONS.slice(1, 5), STRIKES = ['none', ...DIRECTIONS.slice(5)];
const TOOL_STRIKES = { 'pick-axe': 4, 'grappling hook': 4, 'unicorn horn': 1 };
const OBJECT_KNOWLEDGE = fieldTable(`
nameKnown oc_name_known bool
encountered oc_encountered bool
`);
const LevelMemory = fieldTable(`
level lev levelIdOrNull
${fieldGroup('features', 'feat', `
fountains nfount
sinks nsink
altars naltar
thrones nthrone
graves ngrave
trees ntree
water
lava
ice
shops nshop
shopType shoptype overviewShopType
altarAlignment msalign overviewAltarAlignment
temples ntemple`)}
${fieldGroup('flags', 'flags', `
notReachable notreachable
forgotten forgot
knownBones knownbones
oracle
sokobanSolved sokosolved
bigRoom bigroom
castle
castleTuneKnown castletune
valley
sanctum msanctum
ludios
rogueLevel roguelevel
questSummons quest_summons
questing
vibratingSquare vibrating_square`, 'bool')}
`);
const ArtifactState = fieldTable(`
exists
found
gift
wish
named
viaDip viadip
levelDefined lvldef
bones
randomlyGenerated rndm
`, 'bool');
const FruitDefinition = fieldTable(`
id fid fruitId
name fname string
`);
const VITALS = fieldTable(`
born
died
genocided mvflags genocidedBit
extinct mvflags extinctBit
seenClose seen_close bool
photographed photographed bool
`);
// The discoveries, egg knowledge and monster vitals in both directions, for
// the live game and for a suspended tutorial's copies (FIELDS.md 11.2, 11.3, 11.6).
const discoveries = (disco) => disco.filter(Boolean).map(objectKey);
const eggsOf = (mv) => Object.fromEntries(Object.entries(mv ?? {})
    .filter(([, v]) => v && v.mvflags & MV_KNOWS_EGG).map(([k]) => [monsterKey(Number(k)), true]));
const vitalityOf = (mv) => Object.fromEntries([...monsterIndexMap().values()].map((i) =>
    [monsterKey(i), exportFields(mv?.[i] ?? {}, VITALS)]));
function discoOf(keys) {
    const bases = getBases(), disco = new Array(objects.length).fill(0), used = {};
    for (const key of keys ?? []) {
        const otyp = objectByKey(key), oc = objects[otyp].oclass;
        disco[bases[oc] + (used[oc] = (used[oc] ?? -1) + 1)] = otyp;
    }
    return disco;
}
function mvitalsOf(vitality, eggs, mv = []) {
    for (const [species, v] of Object.entries(vitality ?? {}))
        if (v.born || v.died || v.genocided || v.extinct || v.seenClose || v.photographed)
            mv[monsterByKey(species)] = { ...importFields({}, VITALS, v), // both flags share mvflags
                mvflags: CODECS.genocidedBit.toEngine(v.genocided) | CODECS.extinctBit.toEngine(v.extinct) };
    for (const [species, known] of Object.entries(eggs ?? {}))
        if (known) (mv[monsterByKey(species)] ??= { born: 0, died: 0, mvflags: 0 }).mvflags |= MV_KNOWS_EGG;
    return mv;
}
const isZappable = (o) => o.oclass === SPBOOK_CLASS || o.oclass === WAND_CLASS;
const isAppearance = (i) => !objects[i].name && i >= GENERIC_OBJECTS;
function directionBehavior(i) {
    const o = objects[i];
    if (isZappable(o)) return ZAPS[o.dir | 0];
    const baseIdx = o.mod_like ?? i;
    const baseName = objects[baseIdx]?.name ?? o.name;
    const strike = baseIdx < GENERIC_OBJECTS ? 0 : o.oclass === WEAPON_CLASS ? WEAPON_ODIR[baseIdx]
        : o.oclass === TOOL_CLASS ? TOOL_STRIKES[baseName]
        : o.oclass === BALL_CLASS || o.oclass === CHAIN_CLASS ? 4 : 0;
    return STRIKES[strike | 0];
}
function exportStaticOverlays() {
    const objectDefinitions = {}, appearanceDefinitions = {};
    objects.forEach((o, i) => {
        if (o.oclass == null) return;
        const generic = i > 0 && i < GENERIC_OBJECTS;
        // objects.h draws the generic rows gray and the strange object black
        const def = { color: COLORS[generic ? 7 : i ? o.oc_color | 0 : 0], material: materialnm[o.material | 0] };
        if (o.oc_tough) def.tough = true;
        const descr = generic ? objectKey(i).replace('generic ', '') : OBJ_DESCR(i);
        if (descr != null) def.unidentifiedDescription = descr;
        if (o.oc_descr_idx != null && o.oc_descr_idx !== i) def.descriptionSource = objectKey(o.oc_descr_idx);
        if (isAppearance(i)) appearanceDefinitions[objectKey(i)] = def;
        else objectDefinitions[objectKey(i)] = { ...def, generationProbability: o.oc_prob | 0,
            directionBehavior: directionBehavior(i) };
    });
    return { fruits: chain(game.ffruit, 'nextf').filter((f) => f.fid).map((f) => exportFields(f, FruitDefinition)),
        objectDefinitions, appearanceDefinitions };
}

function importStaticOverlays(so) {
    for (const [key, def] of [...Object.entries(so.objectDefinitions), ...Object.entries(so.appearanceDefinitions ?? {})]) {
        const i = objectByKey(key), o = objects[i];
        if (i === undefined) continue;
        o.oc_descr_idx = def.descriptionSource ? objectByKey(def.descriptionSource) : i;
        if (i >= GENERIC_OBJECTS) o.oc_color = COLORS.indexOf(def.color);
        o.material = materialnm.indexOf(def.material);
        o.oc_tough = def.tough ? 1 : 0;
        if (def.generationProbability !== undefined) o.oc_prob = def.generationProbability;
        if (isZappable(o)) o.dir = Math.max(0, ZAPS.indexOf(def.directionBehavior));
    }
    game.ffruit = (so.fruits ?? []).reduceRight((nextf, f) => importFields({ nextf }, FruitDefinition, f), null);
}

// shk.c record_price_quote(): min above max until a price is seen
const PRICE_BOUNDS = [['sellPriceMinimumSeen', 'sellPriceMaximumSeen', 'oc_sell_minseen', 'oc_sell_maxseen'],
    ['buyPriceMinimumSeen', 'buyPriceMaximumSeen', 'oc_buy_minseen', 'oc_buy_maxseen']];
const isGenericClass = (i) => i > 0 && i < GENERIC_OBJECTS;
function exportKnowledgeState() {
    const typeKnowledge = {};
    objects.forEach((o, i) => {
        if (isAppearance(i) || o.oclass == null) return;
        // the generic per-class rows have no name to know (objects.h)
        const rec = typeKnowledge[objectKey(i)] = exportFields(o, OBJECT_KNOWLEDGE, o.oc_uname ? { userName: o.oc_uname } : {});
        if (isGenericClass(i)) rec.nameKnown = false;
        for (const [minimumSeen, maximumSeen, min, max] of PRICE_BOUNDS)
            if (o[min] <= o[max]) Object.assign(rec, { [minimumSeen]: String(o[min]), [maximumSeen]: String(o[max]) });
    });
    // The engine's #overview keeps a level's annotation and known branch
    // apart from mapseenchn, in game._level_annotations and game._mapseen.
    const overview = {};
    for (const ms of game.mapseenchn ?? []) {
        const id = levelIdOf(ms.lev), key = levelStoreKey(ms.lev), br = game._mapseen?.[key]?.br;
        // API.md "level.completionState": #overview reads a module level's
        // solved status from its completion state, not the native flag.
        const flags = { ...ms.flags, sokosolved: levelSolved(ms.lev, ms.flags.sokosolved) };
        overview[id] = exportFields({ ...ms, flags }, LevelMemory, { customName: ms.custom || game._level_annotations?.[key] || null,
            knownBranch: br ? branchId(br) : null,
            // FIELDS.md 11.2: the level's cemetery until recalc_mapseen() copies it,
            // which goto_level() does before leaving, so only the current level's
            finalRestingPlaces: graves(ms.final_resting_place ?? (id === levelIdOf(game.u.uz) && game.level.bonesinfo)),
            rooms: (ms.msrooms ?? []).flatMap((r, n) => (r.seen || r.untended
                ? [{ room: `room:${n}`, seen: !!r.seen, untended: !!r.untended }] : [])) });
    }
    return {
        objectDiscoveries: discoveries(disco_view()),
        objectTypeKnowledge: typeKnowledge, levelOverview: overview,
        eggKnowledge: eggsOf(game.mvitals),
    };
}

function importKnowledgeState(k) {
    for (const [key, rec] of Object.entries(k.objectTypeKnowledge)) {
        const i = objectByKey(key), o = objects[i];
        if (!o || isGenericClass(i)) continue;
        importFields(o, OBJECT_KNOWLEDGE, rec);
        o.oc_uname = rec.userName ?? null;
        for (const [minimumSeen, maximumSeen, min, max] of PRICE_BOUNDS)
            Object.assign(o, { [min]: Number(rec[minimumSeen] ?? Infinity), [max]: Number(rec[maximumSeen] ?? 0) });
    }
    disco_commit(discoOf(k.objectDiscoveries));
    // dungeon.c init_mapseen() keeps the chain sorted by dungeon, then level.
    game._level_annotations = {}; game._mapseen = {};
    game.mapseenchn = linked(Object.values(k.levelOverview ?? {}).map((rec) => {
        const ms = importFields({ br: null, feat: {}, flags: {}, custom: null, final_resting_place: null,
            msrooms: Array.from({ length: MSROOMS }, () => ({ seen: 0, untended: 0 })) }, LevelMemory, rec);
        const key = levelStoreKey(ms.lev);
        if (rec.customName) game._level_annotations[key] = rec.customName;
        if (rec.knownBranch) game._mapseen[key] = { msrooms: {}, br: branchList().find((b) => branchId(b) === rec.knownBranch) };
        for (const r of rec.rooms ?? []) Object.assign(ms.msrooms[entityNumber(r.room)], { seen: +r.seen, untended: +r.untended });
        ms.final_resting_place = linked(ungraves(rec.finalRestingPlaces))[0] ?? null;
        return ms;
    }).sort((a, b) => a.lev.dnum - b.lev.dnum || a.lev.dlevel - b.lev.dlevel));
    mvitalsOf(null, k.eggKnowledge, game.mvitals);
}

// end.c's killer: the immediate attribution and, after it, the delayed chain
// (newest first) that Sick/Stoned/Slimed deaths consult.
const ImmediateKiller = fieldTable(`
format format killerFormat
name name string
`);

const DelayedKiller = [...ImmediateKiller, ...fieldTable('property id propertyKey')];

function exportKillers() {
    const k = game.killer, delayed = [];
    for (let d = k?.next; d; d = d.next) delayed.push(exportFields(d, DelayedKiller));
    return { immediateKiller: k?.name ? exportFields(k, ImmediateKiller) : null, delayedKillers: delayed };
}

// FIELDS.md QuestState: quest.c's svq.quest_status, under its C names.
const QuestState = fieldTable(`
firstHomeReached first_start
metLeader met_leader
readinessRejections not_ready int
leaderAngry pissed_off
questAssigned got_quest
leaderKilled killed_leader
firstLocateReached first_locate
goalVisits made_goal int
metNemesis met_nemesis
nemesisKilled killed_nemesis
fightingNemesis in_battle
cheatingDetected cheater
touchedArtifact touched_artifact
receivedThanks got_thanks
leaderDead leader_is_dead
leader leader_m_id monsterId
`, 'bool');

function exportProgressState() {
    const quest = QUEST_ROLE_DATA[roles[game.initrole].filecode] ?? {};
    const gender = CODECS.gender.toWire;
    const info = game.artiinfo ?? [];
    return {
        quest: { ...exportFields(game.quest_status ?? {}, QuestState),
            leaderGender: gender(game.quest_ldrgend ?? quest.ldrgend), nemesisGender: gender(game.quest_nemgend ?? quest.nemgend),
            deityGender: gender(game.quest_status?.godgend ?? +(align_gtitle(game.initrole, game.u.ualignbase[1]).toLowerCase() === 'goddess')) },
        artifacts: Object.fromEntries(artilist.slice(1).filter((a) => a.name).map((a, i) => // exists: artifact.js arti_exists()
            [artifactKey(i + 1), exportFields({ ...info[i + 1], exists: game.artiexist?.has(i + 1) }, ArtifactState)])),
        artifactDiscoveryOrder: (game.artidisco ?? []).filter(Boolean).map(artifactKey),
        monsterVitality: vitalityOf(game.mvitals),
        castleTune: (game.tune ?? []).filter((c) => c && c !== '\0').join(''),
        remainingOracles: exportOracles(),
        ...exportKillers(),
    };
}

function importProgressState(p) {
    const gender = CODECS.gender.toEngine;
    game.quest_ldrgend = gender(p.quest.leaderGender);
    game.quest_nemgend = gender(p.quest.nemesisGender);
    importFields(game.quest_status ??= {}, QuestState, p.quest).godgend = gender(p.quest.deityGender);
    game.artiinfo = artilist.map((a, i) => importFields({}, ArtifactState, p.artifacts?.[artifactKey(i)] ?? {}));
    game.artiexist = new Set(artilist.map((a, i) => (p.artifacts?.[artifactKey(i)]?.exists ? i : 0)).filter(Boolean));
    game.artidisco = (p.artifactDiscoveryOrder ?? []).map(artifactIndex);
    game.mvitals = mvitalsOf(p.monsterVitality);
    game.tune = [...p.castleTune, '\0'];
    importOracles(p.remainingOracles);
    const k = p.immediateKiller;
    game.killer = importFields({ name: '', format: 0, id: 0, next: (p.delayedKillers ?? [])
        .reduceRight((next, d) => importFields({ next }, DelayedKiller, d), null) }, ImmediateKiller, k ?? {});
}

// rumors.c oracle_loc[0 .. oracle_cnt) holds file offsets, loaded by the
// first outoracle(); FIELDS.md names the file's entries "scornful oracle"
// (entry 0) and "oracle 1".."oracle 20".
const oracleKey = (i) => (i ? `oracle ${i}` : 'scornful oracle');

function exportOracles() {
    const offsets = oracle_offsets(), o = game.oracles;
    return o ? o.loc.slice(0, o.cnt).map((at) => oracleKey(offsets.indexOf(at))) : [];
}

function importOracles(keys) {
    const offsets = oracle_offsets();
    game.oracles = keys.length ? { cnt: keys.length, loc: keys.map((k) => offsets[k === oracleKey(0) ? 0 : Number(k.slice(7))]) } : null;
}

// ---------------------------------------------------------------- PRESENTATION
// FIELDS.md section 14 "Presentation and the top line": the message window,
// symbol set and drawn monsters, so an import shows the exporter's screen.
// While hallucinating, a monster shows a random species the display stream
// drew (display.js halluc_mon_glyph()); name the first species drawn alike.
const monsterCell = (g, x, y) => remembered_cell(glyphNumber(g), x, y);
const lookalike = (l, x, y) => Array.from({ length: NUMMONS }, (_, pm) => pm).find((pm) => {
    const c = monsterCell({ kind: 'monster', species: monsterKey(pm), presentation: 'normal' }, x, y);
    return c.ch === l.disp_ch && has_color_or_default(c.color, true) === (l.disp_glyph_color ?? l.disp_color)
        && !c.color === !!l.disp_dark; // CLR_BLACK draws dark
});
const SWALLOW_SYMBOLS = vocab('mapSymbol').filter((s) => s.startsWith('swallow '));
function drawnGlyph(x, y, l) {
    if (l.disp_reflection != null)
        return l.disp_reflection !== l.glyph ? { x, y, glyph: wireGlyph(l.disp_reflection) } : null;
    const u = game.u, hero = x === u.ux && y === u.uy, m = hero ? null : m_at(x, y);
    if (u.uswallow && !hero) {
        // display.c swallowed(): the stomach box around the hero (its squares in
        // tl..br order, the center skipped) over a cleared map
        const box = (y - u.uy + 1) * 3 + x - u.ux + 1;
        if (l.disp_swallow !== undefined) return { x, y, glyph: { kind: 'swallow', species: monsterKey(l.disp_swallow), symbol: SWALLOW_SYMBOLS[box > 4 ? box - 1 : box] } };
        return glyph_parts(l.glyph).kind === 'unexplored' ? null : { x, y, glyph: { kind: 'unexplored' } };
    }
    if (l.disp_warning) return { x, y, glyph: { kind: 'warning', level: +l.disp_ch } };
    if (l.disp_region && !hero) {
        const cloud = { kind: 'terrain', symbol: l.disp_region === 'poison' ? 'poison cloud' : 'cloud' };
        return glyphNumber(cloud) === l.glyph ? null : { x, y, glyph: cloud }; // a cloud square's memory is S_cloud
    }
    if (!hero && !(l.disp_monster && m)) {
        // The hallucinated statue: the random monster drawn over its remembered object.
        if (l.disp_hstatue && l.disp_objglyph !== undefined) {
            const p = glyph_parts(l.disp_objglyph);
            if (p.kind === 'monster') return { x, y, glyph: { kind: 'monster', species: monsterKey(p.pm), gender: GENDER(p.female), presentation: 'normal' } };
        }
        return null;
    }
    const pm = hero ? u.umonnum : Hallucination_u() ? lookalike(l, x, y) ?? m.data.pmidx : m.data.pmidx;
    const female = hero ? !!game.flags.female : !!m.female;
    const presentation = hero ? 'normal' : m.mtame && !Hallucination_u() ? 'pet' : canseemon_shared(m) ? 'normal' : 'detected';
    // extensions/API.md content.monsters: an added type is drawn with its `like` type's glyph
    return { x, y, glyph: { kind: 'monster', species: monsterKey(monster_by_pmidx(pm)?.mod_like ?? pm), gender: GENDER(female), presentation } };
}
// The status line's T: while it lags behind moves (botl.c timebot() skipped
// after a run's last step), else null.
const shownTime = () => (game.flags.time && (game._shownMoves ?? game.moves) !== game.moves ? String(game._shownMoves) : null);
const TTY_STATE = 'org.nethack.tty-session-state';
// cmd.c: a bad prefix follower leaves the movement attempt armed.
// Travel can consume it without clearing forcefight, and damage can
// clear context.run without consuming a rush.
const TTY_INPUT = fieldTable(`
travelMode iflags.getloc_travelmode bool
dismissMore _dismissMore
attempt domove_attempting
rush context.stale_rush bool
`);
function exportPresentation() {
    const tty = exportFields(game, TTY_INPUT);
    for (const k in tty) if (!tty[k]) delete tty[k];
    // switch_symbols() can display the primary set until the hero leaves Rogue.
    if (Is_rogue_level() && game._rogueSet === false) tty.primarySymbols = true;
    const h = game._statusHold, gold = h?.gold;
    if (h?.glib) tty.glib = true;
    if (gold != null && gold !== money_cnt_invent()) tty.statusGold = gold;
    // wintty.c shrink_enc(0) can leave one blank even after the line fits.
    if (game._ttyStatus?.capVal === ' ' && !game._ttyStatus.enc_shrinklvl) tty.capSpace = true;
    const hl = tempHL();
    if (hl?.length) tty.hilites = hl;
    const drawnGlyphs = [], shown = game._pending_message || '';
    forCells(game.level, (l, x, y) => { const d = x && drawnGlyph(x, y, l); if (d) drawnGlyphs.push(d); });
    const messageWindow = { stagedMessages: game._toplines ? [game._toplines] : [] };
    if (shown) {
        messageWindow.currentMessages = [topl_screen_lines(shown).map((r) => r.trimEnd()).join('\n')];
        // TOPLINE_NEED_MORE: a ^P recall (_toplin) or the line pline() left (_toplinSoft)
        messageWindow.requiresAcknowledgement = game._toplin === 1 || game._toplinSoft === shown;
    }
    return exportFields(game, VIEW_OPTIONS, { format: 'nethack-livesnap-presentation-1', partId: 'presentation', schemaVersion: 1,
        ...(Object.keys(tty).length && { extensions: { [TTY_STATE]: tty } }),
        terminal: { columns: 80, rows: 24 }, messageWindow, drawnGlyphs, statusTimeShown: shownTime(),
        displayOptions: exportDisplayLists() });
}
// FIELDS.md section 14 DisplayOptionsPresentation / MapWindowPresentation:
// options the 'O' menu can change after the rc file set them.
const VIEW_OPTIONS = fieldTable(`
${fieldGroup('displayOptions', '', `
primarySymbolSet symset symsetName
rogueSymbolSet roguesymset symsetName
boulderCodePoint symoverride.S_boulder codePoint`)}
${fieldGroup('displayOptions', 'flags', `
useInverse use_inverse defaultOn
customColors customcolors defaultOn
customSymbols customsymbols defaultOn
hitPointBar hitpointbar
menuOverlay menu_overlay defaultOn
useMenuColor menucolors
topScoresWindow toptenwin`, 'bool')}
${fieldGroup('displayOptions', 'iflags', `
useColor use_color defaultOn
statusLines wc2_statuslines statusLines ifUnset=2
statusHighlightTurns hilite_delta int
persistentInventory perm_invent bool
persistentInventoryMode perminv_mode perminvMode
menuHeadingColor menu_headings.color colorName ifUnset=8
menuHeadingAttribute menu_headings.attr attribute ifUnset=7
menuObjectSymbols menuobjsyms menuObjectSymbols ifUnset=4`)}
${fieldGroup('mapWindow', 'flags', `
highlightPets hilite_pet
highlightObjectPiles hilite_pile`, 'bool')}
${fieldGroup('mapWindow', 'iflags', `
useLocationMenus getloc_usemenu bool
coordinateDisplay getpos_coords coordinateDisplay ifUnset="n"
locationFilter getloc_filter locationFilter
skipSimilarTerrain getloc_moveskip bool
petHighlightAttribute wc2_petattr attribute ifUnset=7`)}
`);
// The rest of displayOptions: the cond_xxx choices (botl.c condtests[]) and
// the MENUCOLOR rules, which coloratt.c keeps newest first.
function exportDisplayLists() {
    return { statusConditions: condtests.filter((c) => c.enabled).map((c) => c.useroption),
        menuColorRules: (game.menucolors ?? []).map((m) => ({ pattern: m.origstr,
            colorSpec: CODECS.colorName.toWire(m.color) + (m.attr ? `&${CODECS.attribute.toWire(m.attr)}` : '') })).reverse() };
}
// The rules compiled as the rc file's MENUCOLOR= lines are.
function importDisplayLists(d) {
    const rc = { flags: {}, menucolors: [] };
    for (const { pattern, colorSpec } of d.menuColorRules) parse_config_line(`MENUCOLOR="${pattern}"=${colorSpec}`, rc);
    game.menucolors = rc.menucolors;
    for (const c of condtests) c.enabled = c.choice = d.statusConditions.includes(c.useroption);
    // options.c set_menuobjsyms_flags()
    const objsyms = game.iflags.menuobjsyms;
    Object.assign(game.iflags, { menu_head_objsym: objsyms % 2 > 0, use_menu_glyphs: objsyms > 1 });
}
// After docrt(): squares whose memory docrt() rewrote (what the hero feels
// underfoot, a hallucinated object) get the record's memory back, also on
// screen unless a monster, warning or the hero is drawn there; while
// hallucinating, the monsters the record names replace docrt()'s random ones;
// the message rows show what addtopl() would paint.
function importPresentation(p, glyphs) {
    const drawn = new Set((p?.drawnGlyphs ?? []).map((d) => d.y * COLNO + d.x));
    forCells(game.level, (l, x, y, i) => {
        // docrt may have drawn a cloud, warning or reflection absent from the saved screen.
        const notDrawn = !drawn.has(i);
        const clearMirror = p?.drawnGlyphs != null && l.disp_reflection != null && notDrawn;
        if (!x || (l.glyph === glyphs[i] && !clearMirror && !((l.disp_region || l.disp_warning) && notDrawn))) return;
        l.glyph = glyphs[i];
        const rg = l.remembered_glyph = l.glyph == null ? undefined : remembered_cell(l.glyph, x, y);
        if (rg && notDrawn) draw_remembered_cell(x, y, rg);
        else if (clearMirror) show_glyph_cell(x, y, ' ');
    });
    for (const { x, y, glyph } of p?.drawnGlyphs ?? []) {
        const l = game.level.at(x, y), hero = x === game.u.ux && y === game.u.uy;
        if (l.disp_reflection != null && (glyph.kind === 'monster' || glyph.kind === 'object')) {
            paintReflectionGlyph(x, y, glyphNumber(glyph));
            continue;
        }
        if (glyph.kind === 'swallow') { show_swallow_cell(x, y, SWALLOW_SYMBOLS.indexOf(glyph.symbol), monsterByKey(glyph.species)); continue; }
        if (glyph.kind === 'unexplored') { if (l.disp_ch !== ' ') show_glyph_cell(x, y, ' ', NO_COLOR, false, 0); continue; }
        // A monster entry where the hero or a monster stands: docrt already drew it (its own
        // glyph is the remembered one) unless hallucinating; where none stands it is the
        // hallucinated statue (C's gbuf shows the random monster without a monster on the
        // square, display.c map_object()).
        const stands = glyph.kind === 'monster' && (hero || !!m_at(x, y));
        const halluc = glyph.kind === 'monster' && Hallucination_u() && !hero;
        if (stands && !halluc) continue;
        const statue = halluc && !stands;
        if (glyph.kind === 'terrain' && glyph.symbol.endsWith('cloud')) {
            // a gas cloud's show_glyph() (display.c show_region())
            const poison = glyph.symbol === 'poison cloud', g = gas_cloud_glyph(poison);
            show_glyph_cell(x, y, g.ch, g.color, false, 0);
            l.disp_region = poison ? 'poison' : 'vapor';
            continue;
        }
        const c = halluc ? monsterCell(glyph, x, y) : remembered_cell(glyphNumber(glyph), x, y);
        if (c) show_glyph_cell(x, y, c.ch, c.color, false, 0);
        if (statue) { l.disp_hstatue = true; l.disp_objglyph = glyphNumber(glyph); continue; }
        if (halluc) l.disp_monster = true;
        else l.disp_warning = glyph.kind === 'warning';
    }
}

// ---------------------------------------------------------------- IMPORT ENTRY
// applyLivesnap() and its helpers: default expansion, message history, boot options.

// FIELDS.md 1 "Default elision": a canonical record leaves out each field
// equal to its schema default (x-livesnap-default), and a reader expands
// them.  A value may match any arm of a oneOf/anyOf; the arms whose `const`
// members it contradicts are skipped, and no two arms default a field
// differently.
const schemaArms = (n) => (n?.$ref ? schemaArms(SCHEMA.$defs[n.$ref.slice(8)]) : (n?.oneOf ?? n?.anyOf)?.flatMap(schemaArms) ?? [n]);
function expandDefaults(v, node) {
    if (!v || typeof v !== 'object') return v;
    const all = schemaArms(node).filter(Boolean);
    if (Array.isArray(v)) { const items = all.find((a) => a.items)?.items; return items ? v.map((x) => expandDefaults(x, items)) : v; }
    const fits = all.filter((a) => Object.entries(a.properties ?? {}).every(([k, p]) => !('const' in p) || !(k in v) || p.const === v[k]));
    const arms = fits.length ? fits : all, props = Object.assign({}, ...arms.map((a) => a.properties).reverse());
    const extra = arms.find((a) => typeof a.additionalProperties === 'object')?.additionalProperties;
    const out = {};
    for (const [k, p] of Object.entries(props)) if (!(k in v) && p['x-livesnap-default']) out[k] = structuredClone(p.default);
    for (const [k, x] of Object.entries(v)) out[k] = props[k] ?? extra ? expandDefaults(x, props[k] ?? extra) : x;
    return out;
}
export const withDefaults = (record) => ({ ...record, game: expandDefaults(record.game, SCHEMA.$defs.bundle) });

// ---------------------------------------------------------------- Hero
// FIELDS.md 5.1 Hero (Hero table above) plus equipment, properties, skills,
// spells and the repeat queue (12.1 repeatCommand).
// The worn and wielded objects, C's uwep, uarm, ... (wield.c, do_wear.c).
const HeroEquipment = fieldTable(`
primaryWeapon uwep
secondaryWeapon uswapwep
quiver uquiver
armor uarm
cloak uarmc
helmet uarmh
shield uarms
gloves uarmg
boots uarmf
shirt uarmu
amulet uamul
leftRing uleft
rightRing uright
facewear ublindf
skin uskin
showBashingReminder unweapon bool
`, 'objectRef');
const SKILL_COUNT = 38;
// C goto_level() flags in u.utotype (do.c UTOTYPE_*).
const UTOTYPE = { stairs: UTOTYPE_ATSTAIRS, falling: UTOTYPE_FALLING, portal: UTOTYPE_PORTAL };

// C rhack() queues the command, and each prefix command's following command,
// as extended commands (cmd.c:3751,3772); a command's arguments are the keys
// getdir(), getobj(), yn_function() and getpos() queue (cmd.c:4035,5588,
// invent.c:2052, getpos.c:886). This engine queues every key it read, so name
// the command a key is bound to only where C queued a command.  C queues the
// command's function and names it by the first extcmdlist entry with that
// function (cmd.c:260 ext_func_tab_from_func()), so #name is "call".
const commandName = (ec) => {
    const entry = ec.ef_funct ? ec : extcmdlist.find((c) => c.ef_txt === ec.ef_txt);
    return (entry?.ef_funct && extcmdlist.find((c) => c.ef_funct === entry.ef_funct) || ec).ef_txt;
};
function exportRepeatCommandEntries() {
    let commandNext = true;
    return (game._cmdq_repeat || []).map((e) => {
        const isCommand = commandNext;
        commandNext = false;
        if (e.typ === CMDQ_KEY) {
            const cmd = isCommand && !e.arg ? cmdbind_get(e.key)?.cmd : null;
            commandNext = !!(cmd?.flags & PREFIXCMD);
            return cmd ? { kind: 'command', command: commandName(cmd) } : { kind: 'key', character: String.fromCharCode(e.key) };
        }
        if (e.typ === CMDQ_EXTCMD) {
            const ec = e.ec_entry.flags === undefined ? extcmdlist.find((c) => c.ef_txt === e.ec_entry.ef_txt) ?? e.ec_entry : e.ec_entry;
            commandNext = !!(ec.flags & PREFIXCMD);
            return { kind: 'command', command: commandName(ec) };
        }
        if (e.typ === CMDQ_DIR) return { kind: 'direction', direction: { dx: e.dirx, dy: e.diry, dz: e.dirz } };
        if (e.typ === CMDQ_INT) return { kind: 'integer', value: e.intval };
        return { kind: 'user input' };
    });
}
function importRepeatCommandEntries(list) {
    game._cmdq_repeat = list.map((e) => ({
        key: { typ: CMDQ_KEY, key: e.character?.charCodeAt(0), arg: true },
        command: { typ: CMDQ_EXTCMD, ec_entry: extcmdlist.find((c) => c.ef_txt === e.command) },
        direction: { typ: CMDQ_DIR, dirx: e.direction?.dx, diry: e.direction?.dy, dirz: e.direction?.dz },
        integer: { typ: CMDQ_INT, intval: e.value },
        'user input': { typ: CMDQ_USER_INPUT },
    })[e.kind]);
}

// context.achieveo's prize object types, named only while the prize's id is (FIELDS.md 12.1)
const TRAVEL_RUN = 8;
const PRIZES = [['minesPrizeType', 'mines_prize_otyp'], ['sokobanPrizeType', 'soko_prize_otyp'], ['castlePrizeType', 'castle_prize_otyp']];
function exportCommandContextState(levels) {
    const c = game.context;
    const ctx = exportFields(statics, CONTEXT_STATICS, exportFields(c, CommandContextState, exportFields(game, GAME_CONTEXT), levels));
    ctx.runMode = CODECS.runMode.toWire(svc_context_run());
    ctx.repeatCommand = exportRepeatCommandEntries();
    ctx.polearm = { lastTarget: c.polearm?.hitmon ? monsterRef(c.polearm.hitmon) : null };
    exportAchievementPrizes(c, ctx);
    ctx.lockAttempt = exportLockAttemptContext(game.xlock, levels);
    // align_shift() recomputes a cache from an earlier move, so it is written as the neutral pair (FIELDS.md 12.1)
    if (ctx.monsterAlignmentCacheMove !== String(game.moves)) Object.assign(ctx, { monsterAlignmentCacheMove: '0', monsterAlignmentCacheSpecialLevel: null });
    return ctx;
}
function exportAchievementPrizes(c, ctx) {
    PRIZES.forEach(([w, k]) => { ctx.achievementTracking[w] = c.achieveo?.[k.replace('otyp', 'oid')] ? objectKey(c.achieveo[k]) : null; });
}
// FIELDS.md 12.1 CommandContextState.
function importCommandContextState(ctx) {
    importFields(game.context, CommandContextState, ctx);
    // FIELDS.md 12.1, restore.c:569: relink the species selected by polysense().
    const wt = game.context.warntype;
    wt.species = wt.speciesidx >= 0 ? monster_by_pmidx(wt.speciesidx) : null;
    (game.context.polearm ??= {}).hitmon = monsterIn(game.level, ctx.polearm?.lastTarget) ?? null;
    importAchievementPrizes(ctx);
    importRunMode();
    importFields(game, GAME_CONTEXT, ctx);
    importFields(statics, CONTEXT_STATICS, ctx);
    importRepeatCommandEntries(ctx.repeatCommand ?? []);
    game.xlock = importLockAttemptContext(ctx.lockAttempt);
}

function importAchievementPrizes(ctx) {
    PRIZES.forEach(([w, k]) => { const t = ctx.achievementTracking?.[w]; if (t) game.context.achieveo[k] = objectByKey(t); });
    // FIELDS.md 7.1: a live Mines' End or Sokoban prize keeps sp_lev.c's
    // nomerge (sp_lev.c:2420,2428; api.markPrize) until addinv_core1 clears it.
    for (const k of ['mines_prize_oid', 'soko_prize_oid']) {
        const prize = objectsById.get(`object:${game.context.achieveo[k]}`);
        if (prize) prize.nomerge = 1;
    }
}
// C's one context.run: at a boundary only a finished travel's 8 or a
// g/G prefix's stale 2/3 is left, which this engine keeps apart.
function importRunMode() {
    const run = game.context.run;
    Object.assign(game.context, run === TRAVEL_RUN ? { run: 0, run_leftover8: 1 } : { run: 0, stale_run: run });
}

// FIELDS.md 12.1 lockAttempt: lock.c's gx.xlock (game.xlock, null once
// reset_pick()).  picktyp is the tool's object type when picking, 1 (blade)
// or 0 (blunt) when forcing; the door is the level square itself.
function exportLockAttemptContext(xl, levels) {
    if (!xl?.box && !xl?.door && !xl?.usedtime) return null;
    let door = null;
    if (xl.door) forCells(game.level, (l, x, y) => { if (l === xl.door) door = [x, y]; });
    return { usedTurns: xl.usedtime, successChance: xl.chance, magicKey: !!xl.magic_key, box: objectRef(xl.box, levels), door,
        method: xl.picktyp > 1 ? { kind: 'picking', tool: objectKey(xl.picktyp) }
            : { kind: 'forcing', force: !xl.picktyp ? 'blunt' : 'blade' } };
}
const importLockAttemptContext = (r) => r && { usedtime: r.usedTurns, chance: r.successChance, magic_key: r.magicKey, box: objectOf(r.box),
    door: r.door && game.level.at(...r.door), picktyp: r.method.tool ? objectByKey(r.method.tool) : +(r.method.force === 'blade') };

// A u.uprops[] word: the engine keeps most under u.uprops, a few directly
// on u (the ones only ever assigned there, worn-item bits included), and
// reads both.
const ON_HERO = new Set(['EFumbling', 'EWounded_legs', 'HFumbling', 'HHallucination', 'HWounded_legs']);
// Worn-item extrinsics and blockers (the W_* bits) are kept per property index
// in u.uprops_extrinsic / u.uprops_blocked (setworn()), where taking the item
// off clears them; the named word keeps the other sources (I_SPECIAL,
// FROMOUTSIDE blockers).
const BY_INDEX = { E: 'uprops_extrinsic', B: 'uprops_blocked' }, WORN_BITS = 0xffffff;
// Blue dragon armor's speed is do_wear.js's u.efastArm (C: EFast |= W_ARM).
// OPTIONS=blind stores the intrinsic outside source separately from the blindness timer.
const propWord = (k, i) => (game.u.uprops?.[k] | 0) | (game.u[k] | 0) | (game.u[BY_INDEX[k[0]]]?.[i] | 0)
    | (k === 'EFast' && game.u.efastArm ? W_ARM : 0)
    | (k === 'HBlinded' && game.u.permablind ? FROMOUTSIDE : 0);
function setPropWord(k, i, v) {
    const u = game.u, home = ON_HERO.has(k) ? u : (u.uprops ??= {});
    if (k === 'EFast') { u.efastArm = !!(v & W_ARM); v &= ~W_ARM; }
    const indexed = BY_INDEX[k[0]] && home !== u, named = indexed && k !== 'EHalluc_resistance' ? v & ~WORN_BITS : v;
    if (named || home[k] != null) home[k] = named;
    if (indexed || k === 'EFumbling') (u[BY_INDEX[k[0]]] ??= {})[i] = v & WORN_BITS;
}

// FIELDS.md 5.1 `properties`: each u.uprops[] slot's intrinsic (with its
// timeout and FROMFORM), extrinsic and blocked words.
function exportPropertyStates(u) {
    return Object.fromEntries(PROPERTIES.map(([key, n], i) => [key, {
        intrinsic: String(((propWord(`H${n}`) | propWord(n)) & ~TIMEOUT) | TIMED_PROPS[i].get(u)
            | (u.formprops?.[n == 'Stun' ? 'Stunned' : n] ? FROMFORM : 0)),
        extrinsic: String(propWord(`E${n}`, i + 1)),
        blocked: String(propWord(`B${n}`, i + 1)),
    }]));
}
function importPropertyStates(u, properties) {
    PROPERTIES.forEach(([key, n], i) => {
        const p = properties?.[key];
        const intrinsic = Number(p?.intrinsic ?? 0) & ~FROMFORM;
        // do.js and timeout.js test the source bits on the timer word itself.
        setPropWord(n === 'Levitation' || n === 'Sleepy' ? n : `H${n}`, 0, intrinsic & ~TIMEOUT);
        TIMED_PROPS[i].set(u, intrinsic & TIMEOUT);
        setPropWord(`E${n}`, i + 1, Number(p?.extrinsic ?? 0));
        setPropWord(`B${n}`, i + 1, Number(p?.blocked ?? 0));
    });
    // make_hallucinated_state checks this alias when resistance ends.
    u.uprops.HHallucination = u.uprops.Hallucination;
}

const exportSpellStates = () => (game.spl_book || []).filter((sp) => sp && sp.sp_id > 0)
    .map((sp) => ({ spell: objectKey(sp.sp_id), level: sp.sp_lev, knowledge: sp.sp_know }));
const importSpellStates = (spells) => Array.from({ length: MAXSPELL }, (_, i) => {
    const sp = spells?.[i];
    return sp ? { sp_id: objectByKey(sp.spell), sp_lev: sp.level, sp_know: sp.knowledge } : { sp_id: 0, sp_lev: 0, sp_know: 0 };
});

function exportSkillState(u) {
    const skills = {};
    for (let i = 0; i < SKILL_COUNT; i++)
        skills[P_NAME(i, -1)] = { current: p_skill_of(i), maximum: p_max_skill_of(i), advance: p_advance_of(i) };
    return { skills, advancementHistory: (u.skill_record ?? []).map((i) => P_NAME(i, -1)) };
}
// enhance.js derives each skill from the role's table plus what this game
// changed: starting weapons (u.skill_init_basics), practice (u.skill_training),
// #enhance steps (u.skill_record) and skills opened up (u.skill_unrestricted).
// Recover those from the record.
function importSkillState(rec) {
    const u = game.u, wire = (i) => rec.skills[P_NAME(i, -1)];
    const byName = new Map(Array.from({ length: SKILL_COUNT }, (_, i) => [P_NAME(i, -1), i]));
    const history = (rec.advancementHistory ?? []).map((k) => byName.get(k));
    Object.assign(u, { skill_training: {}, skill_unrestricted: {}, skill_record: [], skill_init_basics: [] });
    for (let i = 1; i < SKILL_COUNT; i++) {
        const start = wire(i).current - history.filter((k) => k === i).length; // before #enhance
        if (start > 0 && p_skill_of(i) === 0) u.skill_unrestricted[i] = true;
        else if (start > p_skill_of(i)) u.skill_init_basics.push(i); // weapon.c skill_init(): carried at start
    }
    for (let i = 1; i < SKILL_COUNT; i++) u.skill_training[i] = wire(i).advance - p_advance_of(i);
    u.skill_record = history;
}

function exportHero(levels) {
    const u = game.u;
    const hero = exportFields(u, Hero, {
        destinationLevel: u.utotype ? levelIdOf(u.utolev) : null,
        travelTarget: game.context.travel ? [u.tx | 0, u.ty | 0] : null, // FIELDS.md 5.1
        inventory: (game.invent || []).map(objectId),
        equipment: exportFields(game, HeroEquipment, {}, levels),
        properties: exportPropertyStates(u),
        spells: exportSpellStates(),
    }, levels);
    // FIELDS.md 5.1 HeroTrapState: a hero out of the trap (wriggled free of a
    // bear trap, out of a web) keeps a stale u.utraptype; the kind is "none"
    if (!u.utrap) hero.trap.kind = 'none';
    hero.riding.steed = u.usteed ? monsterRef(u.usteed) : null;
    hero.swallowing.stuckTo = u.ustuck ? monsterRef(u.ustuck) : null;
    Object.assign(hero.skills, exportSkillState(u));
    return hero;
}
function importHero(rec) {
    const u = game.u;
    importFields(u, Hero, rec);
    u.utolev = CODECS.levelIdOrNull.toEngine(rec.destinationLevel);
    if (rec.travelTarget) [u.tx, u.ty] = rec.travelTarget;
    game.invent = (rec.inventory ?? []).map((id) => objectsById.get(id));
    game.invent.forEach((o, i) => { o.where = OBJ_INVENT; o.nobj = game.invent[i + 1] ?? null; });
    importFields(game, HeroEquipment, rec.equipment ?? {});
    importPropertyStates(u, rec.properties);
    importSkillState(rec.skills);
    u.uleft_handed = !!u.uhandedness;
    update_rank();
    const monster = (r) => (r ? monsterIn(game.level, r) : null);
    u.usteed = monster(rec.riding?.steed);
    if (u.usteed) u.usteed.mridden = true;
    u.ustuck = monster(rec.swallowing?.stuckTo);
    // The current form's own properties (FROMFORM), Upolyd and the status
    // fields follow from the form (and the steed: polyself.c steed_vs_stealth());
    // same speed, so umovement is kept.
    u.data = monster_by_pmidx(u.umonnum);
    set_uasmon();
    game.spl_book = importSpellStates(rec.spells);
}

// ---------------------------------------------------------------- TUTORIAL
// FIELDS.md 11.6: in the tutorial, nhlua.js nhl_gamestate() keeps the hero's
// own state in game.gg.gmst_*: a copy of u, the sequestered inventory (worn
// masks kept as flags), spells, discoveries and monster vitals.  The
// suspended Hero record is that copy read as the live hero would be, with the
// equipment its worn masks name.
const SLOT_BITS = HeroEquipment.flatMap(({ wire, engine }) => {
    const slot = REGISTRY.bitsets.heroEquipmentSlots[wire];
    if (!slot) return [];
    const mask = slot.reduce((bits, key) => bits | Number(REGISTRY.bitsets.objectWornMask.flags.find((f) => f.key === key).value), 0);
    return [[engine, mask]];
});
const cloneData = (v) => (Array.isArray(v) ? Array.from(v, cloneData)
    : v?.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneData(x)])) : v);
function asSuspended(gg, u, fn) {
    const keys = ['u', 'invent', 'spl_book', 'unweapon', ...SLOT_BITS.map(([m]) => m)], live = keys.map((k) => game[k]);
    Object.assign(game, { u, invent: gg.gmst_invent ?? [], spl_book: gg.gmst_spl_book, unweapon: false });
    for (const [m, mask] of SLOT_BITS) {
        game[m] = game.invent.find((o) => (o.owornmask & mask) === mask
            && (m !== 'uarm' || !(o.owornmask & I_SPECIAL))) ?? null;
    }
    try { return fn(); } finally { keys.forEach((k, i) => { game[k] = live[i]; }); }
}
function exportTutorialState(levels) {
    const gg = game.gg ?? {};
    return { hungerWarningCompleted: !!game._tutorial_hunger_event_done,
        suspension: gg.gmst_stored ? asSuspended(gg, gg.gmst_ubak, () => ({ moves: String(gg.gmst_moves), hero: exportHero(levels),
            objectDiscoveries: discoveries(gg.gmst_disco), monsterVitality: vitalityOf(gg.gmst_mvitals), eggKnowledge: eggsOf(gg.gmst_mvitals) })) : null };
}
// Before the live hero's import, which resets what importHero() shares.
function importTutorialState(t) {
    const s = t.suspension, gg = (game.gg ||= {});
    game._tutorial_hunger_event_done = t.hungerWarningCompleted;
    game._tutorial_active = gg.gmst_stored = !!s;
    if (s) asSuspended(gg, cloneData(game.u), () => {
        importHero(s.hero);
        game.invent.forEach((o) => { o.where = OBJ_FREE; });
        Object.assign(gg, { gmst_ubak: game.u, gmst_invent: game.invent, gmst_spl_book: game.spl_book, gmst_moves: Number(s.moves),
            gmst_disco: discoOf(s.objectDiscoveries), gmst_mvitals: mvitalsOf(s.monsterVitality, s.eggKnowledge) });
    });
}

// ---------------------------------------------------------------- SESSION RECORD
// FIELDS.md 0 to 4, record by record: each export half is followed by its
// import half, and exportLivesnap() / applyLivesnap() close the file.
const ref = (kind, id, part = '') => ({ $ref: `${part}#/entities/${kind}/${id}` });

const RULESET = { name: 'NetHack', variant: 'upstream', version: '5.0.0' };

const objectByKey = (key) => (objectIndex ??= new Map(objects.map((_, i) => [objectKey(i), i]))).get(key);

// Registry object keys by otyp ("<class> appearance: <description>" for the
// nameless extra description slots); module types by content id.
const objectKey = (otyp) => OBJECT_KEYS[otyp] ?? modKey(objects[otyp]);

const levelPrefix = () => `level:${ledger_no(game.u.uz)}`;

// A global reference can point to an unfinished meal left on an inactive level.
function objectRef(o, levels) {
    if (!o?.o_id) return null;
    const id = objectId(o);
    const part = o.where !== OBJ_INVENT && levels.find(l => l.entities.objects[id]);
    // saveobjchn detaches the activity target. No ID can relink it on a discarded level.
    if (!part && objIsLocal(o)) return null;
    return ref('objects', id, part?.levelId);
}

const monsterRef = (m) => ref('monsters', monsterId(m), levelPrefix());

const SESSION_FORMAT = 'mazes-phase2-session-3', BUNDLE_FORMAT = 'nethack-livesnap-bundle-1';

const partReference = (partId, kind) => ({ partId, format: `nethack-livesnap-${kind}-1` });

const gameIdOf = (config) => `game:${config.seed}`;

// [levelId, bundle] for the current level first, then the stored ones by
// ledger (FIELDS.md 10.2).  A revisited level keeps its stale stored copy;
// the live one wins.
function levelBundles() {
    const here = levelStoreKey(game.u.uz);
    const stored = Object.entries(game._level_store ?? {}).filter(([k]) => k !== here).map(([k, b]) => {
        const [dnum, dlevel] = k.split(':').map(Number);
        return [`level:${ledger_no({ dnum, dlevel })}`, b];
    }).sort(([a], [b]) => entityNumber(a) - entityNumber(b));
    return [[`level:${ledger_no(game.u.uz)}`, currentLevelBundle()], ...stored];
}

// FIELDS.md 2.1 Manifest: the current level is the first level part.
function exportManifest(config, levelParts, globalExtensions) {
    const moves = String(game.moves);
    return {
        format: 'nethack-livesnap-manifest-1', schemaVersion: 1, profile: 'continuous',
        ruleset: RULESET,
        gameId: gameIdOf(config), generation: moves,
        checkpoint: { kind: 'top-level-command-boundary', moves, inputSequence: moves, turnSequence: moves },
        currentLevel: levelParts[0].levelId,
        global: partReference('global', 'global'),
        presentation: partReference('presentation', 'presentation'),
        levels: levelParts.map((l) => ({ levelId: l.levelId, part: partReference(l.levelId, 'level'), roomOrder: l.roomOrder }))
            .sort((a, b) => (a.levelId < b.levelId ? -1 : 1)),
        requirements: [...new Set([globalExtensions, ...levelParts.map((l) => l.extensions)].flatMap(Object.keys))].sort(),
    };
}

// FIELDS.md 8-9: the current level becomes game.level and its live
// companions (LIVE_LEVEL), the others goto_level() store entries.
function importLevelParts(manifest, parts) {
    const store = {}, bundles = new Map();
    let current = null;
    for (const { levelId } of manifest.levels) {
        const bundle = importLevelDocument(parts[levelId]);
        bundles.set(levelId, bundle);
        continue_fobj_stamps(bundle.level.objects); // later drops still go to the chain's head
        if (levelId === manifest.currentLevel) current = bundle;
        else store[levelStoreKey(ledgerLevel(entityNumber(levelId)))] = bundle;
    }
    game._level_store = store;
    installLevelBundle(current);
    game.fmon = game.level.monsters;
    // the dmonsfree() counter is the number of deleted nodes (FIELDS.md placement)
    game.iflags.purge_monsters = game.fmon.filter((m) => m.mstate & MON_DETACH).length;
    return bundles;
}

// A fresh ISAAC64 seeded from config.seed: FIELDS.md 4.4's `lua`, and the
// display stream before its first draw (disprng.js seeds it lazily).
function seededStream(seed) {
    let v = BigInt.asUintN(64, BigInt(seed));
    const bytes = new Uint8Array(8);
    for (let i = 0; i < 8; i++, v >>= 8n) bytes[i] = Number(v & 0xffn);
    return exportRngStream(isaac64_init(bytes));
}

// FIELDS.md 4.4 RngState, 4.3 TimeState, 4.2 IdentityState.
function exportRngState(config) {
    return { core: exportRngStream(game.coreCtx), display: game._dispCtx ? exportRngStream(game._dispCtx) : seededStream(config.seed),
        lua: seededStream(config.seed) };
}

// FIELDS.md 4.4 RngState, 4.3 TimeState, 4.2 IdentityState, 4.1.1 module state.
function importRngState(rng) {
    game.coreCtx = importRngStream(rng.core);
    game._dispCtx = importRngStream(rng.display);
    game._dispCtxSeed = game.currentSeed;
}

// save.c:323, restore.c:629
function exportTimeState() {
    const moves = String(game.moves);
    return { moves, turnSequence: moves, elapsedSimulationSeconds: '0', realTimeSeconds: '0',
        birthDatetime: new Date(game.ubirthday * 1000).toISOString().replace(/\.\d+/, '') };
}

function importTimeState(time) {
    game.moves = Number(time.moves);
    game.ubirthday = Date.parse(time.birthDatetime) / 1000;
}

function exportIdentityState(config) {
    return exportFields(game, IdentityState, { gameId: gameIdOf(config),
        nextDungeonBranch: String(game.branches.length), nextLightSource: String(game.context_ident),
        nextTimer: String((game._object_timer_id ?? 0) + 1) });
}

// ---------------------------------------------------------------- MODULES
// FIELDS.md 4.1.1: the enabled extension modules with their api.state and
// added types (global), and a level's farlook descriptions.
const MODULES_EXTENSION = 'ai.mazesofmenace.phase2.modules.v1', MAP_DESCRIPTIONS_EXTENSION = 'ai.mazesofmenace.phase2.map-descriptions.v1';

const moduleIdentities = () => game.extensions.modules.map((m) => ({ id: m.id, version: m.version, namespace: m.content?.namespace ?? null }));

function exportModulesExtension() {
    const host = game.extensions;
    if (!host?.modules.length) return {};
    return { [MODULES_EXTENSION]: {
        modules: moduleIdentities(),
        moduleState: structuredClone(game.moduleState),
        objectTypes: host.objects.map((o) => ({ key: modKey(o), like: objectKey(o.mod_like) })),
        monsterTypes: host.monsters.map((m) => ({ key: modKey(m), like: monsterKey(m.mod_like) })),
        artifactTypes: artilist.filter((a) => a?.mod_id).map((a) => ({ key: modKey(a) })),
    } };
}

// FIELDS.md 4.1.1: restore.js loadSavedModules() checks the record's module
// files and state; the loaded modules must be the ones it lists.
export async function loadRecordModules(record) {
    const m = record.game.parts.global.extensions?.[MODULES_EXTENSION];
    await loadSavedModules(record.config.jsModules, m?.moduleState);
    if (canonicalJSON(m?.modules ?? []) !== canonicalJSON(moduleIdentities())) throw new TypeError('Saved module identities differ');
}

function importModuleState(extensions) {
    game.moduleState = structuredClone(extensions?.[MODULES_EXTENSION]?.moduleState ?? {});
}

// Options for the launch an import overwrites: the record's character, so
// the launch asks nothing (README: "Who are you?" without `name`), no
// tutorial offer, and exactly the record's modules enabled (README: modules
// a record does not enable stay installed and disabled).  Only options the rc
// file leaves out are added: naming a compound option twice is an
// options-file error.
export function bootOptions(record) {
    const g = record.game.parts.global, p = g.player, rc = record.config.nethackrc.replace(/^[ \t]*#.*$/gm, '');
    const mods = (g.extensions?.[MODULES_EXTENSION]?.modules ?? []).map((m) => m.id).join('+') || 'none';
    const opts = [['name', p.name], ['role', p.role], ['race', p.race], ['gender', p.initialGender], ['align', p.alignment], ['mods', mods]]
        .filter(([k]) => !new RegExp(`\\b${k}\\s*:`, 'i').test(rc)).map(([k, v]) => `${k}:${v}`);
    if (!/tutorial/i.test(rc)) opts.push('!tutorial');
    return opts.length ? `\nOPTIONS=${opts.join(',')}\n` : '';
}

// FIELDS.md 4.1.1: a description's color is the color-option name the module
// gave, aliases such as "purple" included.
function exportMapDescriptionsExtension(lev) {
    const descriptions = Object.entries(lev.mapDescriptions ?? {}).map(([at, d]) => ({ position: at.split(',').map(Number),
        ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)) }))
        .sort((a, b) => a.position[1] - b.position[1] || a.position[0] - b.position[0]);
    return descriptions.length ? { [MAP_DESCRIPTIONS_EXTENSION]: { descriptions } } : {};
}
function importMapDescriptionsExtension(lev, extensions) {
    const descriptions = extensions?.[MAP_DESCRIPTIONS_EXTENSION]?.descriptions;
    if (descriptions) lev.mapDescriptions = Object.fromEntries(descriptions.map(({ position, ...d }) => [`${position}`, d]));
}

// FIELDS.md 11.5: nhlib.lua tutorial_enter() registers the cmd_before and
// end_turn callbacks; tutorial_leave() removes them and disables both hooks.
function exportScriptState() {
    const active = !!game._tutorial_active;
    return { kind: 'upstream-5.0.0', data: {
        callbacks: { commandBefore: active ? ['tutorial command filter'] : [], levelEnter: [], levelLeave: [],
            endTurn: active ? ['tutorial turn'] : [] },
        tutorialTransitionAvailable: !game._tutorial_gone, questTextLoaded: quest_text_loaded() } };
}
function importScriptState(scriptState) {
    set_quest_text_loaded(scriptState?.data?.questTextLoaded ?? false);
    game._tutorial_gone = scriptState?.data?.tutorialTransitionAvailable === false;
}

function exportPlayerIdentity(config) {
    // FIELDS.md 4.5: pl_character, the masculine role name from character
    // creation (role.c:2000) until change_sex() (polyself.c:324-327)
    // polyself.c parks the human value in savedHumanGender. The live
    // flags.female can change independently, even for the same species.
    return exportFields(game, PlayerIdentity, { gameSeed: String(config.seed), characterCode: game.pl_character ?? game.urole.name.m,
        gender: GENDER(game.flags.female),
        preferredPet: PREFERRED_PETS[game.preferred_pet] ?? null });
}

// FIELDS.md 4.5 PlayerIdentity and 4.6 GameplayFlags.
function importPlayerIdentity(player) {
    importFields(game, PlayerIdentity, player);
    game.flags.female = player.gender === 'female';
    update_rank();
    game.pl_character = player.characterCode;
}

// FIELDS.md 4.6 GameplayFlags and 4.5 PlayerIdentity.
function exportGameplayFlags() {
    return exportFields(game, GameplayFlags, { selectedPantheon: CODECS.role.toWire(game.pantheon ?? game.initrole), ...exportRules() });
}

function importGameplayFlags(flags) {
    importFields(game, GameplayFlags, flags);
    // cmd_binds_signature reads the dispatch layout, not just the option fields.
    const { num_pad, num_pad_mode } = game.iflags;
    game.flags.number_pad = num_pad ? num_pad_mode + 1 : -num_pad_mode;
    game._restOnSpaceBound = game.flags.rest_on_space;
    // cmdbind_add prepends newly bound keys. Replay in reverse list order.
    game.keybind = {};
    for (let i = flags.commandBindings?.length ?? 0; i--;) {
        const { key, command } = flags.commandBindings[i];
        game.keybind[txt2key(key)] = command;
    }
    game.pantheon = CODECS.role.toEngine(flags.selectedPantheon);
}

const message = (text, move) => (move == null ? { text } : { move: String(move), text });

function exportHistoryState() {
    return exportFields(statics, STATICS, exportFields(game, HistoryState, {
        ...exportMessageHistoryRing(),
        gameLog: (game.gamelog ?? []).map((e) => exportFields(e, GameLogEntry)), wishHistory: wish_history_list(),
    }));
}
function exportMessageHistoryRing() {
    const ring = msghist(), order = Array.from({ length: ring.rows }, (_, i) => (i + ring.maxrow) % ring.rows);
    return {
        messages: order.filter((i) => ring.data[i] != null).map((i) => message(ring.data[i], ring.moves?.[i])),
        pendingMessage: game._toplines ? message(game._toplines, game._toplines_move) : null,
        messageRecallOffset: (ring.maxrow - ring.maxcol + ring.rows) % ring.rows, oldestAtNextWrite: ring.data[ring.maxrow] != null,
    };
}

// FIELDS.md 12.2: the ^P ring oldest first, and gt.toplines waiting to join
// it.  The restored message window starts empty (section 14, "Presentation
// and the top line").  When the next message overwrites the oldest entry
// (oldestAtNextWrite), that entry is at the write cursor (maxrow) and the
// others end the ring; maxcol is the ^P cursor, messageRecallOffset entries
// back from the pending line.
function importHistoryState(h) {
    importMessageHistoryRing(h);
    importFields(game, HistoryState, h);
    importFields(statics, STATICS, h);
    game.gamelog = (h.gameLog ?? []).map((e) => importFields({}, GameLogEntry, e));
    set_wish_history(h.wishHistory ?? []);
    game._toplin = 0;
    game._pending_message = '';
}

function importMessageHistoryRing(h) {
    const ring = msghist(), messages = (h.messages ?? []).slice(-ring.rows), n = messages.length;
    const move = (m) => (m?.move == null ? null : Number(m.move));
    ring.data = []; ring.moves = [];
    messages.forEach((m, i) => {
        // the write cursor at 1, not 0: topl.c's combination ^P tests maxcol == maxrow - 1 unwrapped
        const slot = (h.oldestAtNextWrite ? (i && ring.rows - n + i) + 1 : i) % ring.rows;
        [ring.data[slot], ring.moves[slot]] = [m.text, move(m)];
    });
    ring.maxrow = h.oldestAtNextWrite ? 1 : n % ring.rows;
    ring.maxcol = (ring.maxrow - (h.messageRecallOffset ?? 0) + ring.rows) % ring.rows;
    game._toplines = h.pendingMessage?.text ?? '';
    game._toplines_move = move(h.pendingMessage);
}

// FIELDS.md 10.1 billObjects: shk.c's used-up billed objects (gb.billobjs),
// each on the bill of the shopkeeper whose entry names it; the current
// level's first, then each stored level's in ledger order (levelBundles()).
function exportBillObjects(bundles) {
    return bundles.flatMap(([levelId, b]) => (b.billobjs ?? []).map((o) => {
        const shk = b.level.monsters.find((m) => {
            const eshk = m.eshk ?? m.mextra?.eshk;
            return eshk?.bill?.slice(0, eshk.billct).some((bp) => bp.bo_id === o.o_id);
        });
        return [o, { kind: 'shop-bill', shopkeeper: ref('monsters', monsterId(shk), levelId) }];
    }));
}

// A used-up billed object goes back to its shopkeeper's level.
function importBillObjects(ordering, entities, bundles) {
    for (const id of ordering?.billObjects ?? []) {
        const levelId = refPart(entities.objects[id].placement.shopkeeper);
        bundles.get(levelId).billobjs.push(Object.assign(objectsById.get(id), { where: OBJ_ONBILL }));
    }
}

// FIELDS.md 10.1: what the global part owns: carried, sequestered, billed and
// migrating objects, migrating monsters, every timer and the hero's lights.
function exportGlobalEntities(timers, globalLights, bills) {
    const migrating = game.migrating_mons ?? [];
    return {
        objects: exportObjects((visit) => {
            visitObjects(game.invent, visit, { kind: 'hero-inventory' });
            visitObjects(game.gg?.gmst_invent, visit, { kind: 'free' });
            for (const [o, placement] of bills) visitObject(o, visit, placement);
            for (const m of migrating) visitInventory(m, visit);
            for (const o of game.migrating_objs ?? []) visitObject(o, visit, migrationPlacement(o));
        }),
        monsters: entityMap(migrating, monsterId, exportMonster),
        timers: entityMap(timers, (t) => t.id), lightSources: globalLights,
    };
}

// FIELDS.md 10.1-10.3: migrating monsters and objects, the hero with the
// tutorial's suspended copy, timers and light sources.
function importGlobalEntities(record, globalPart, bundles) {
    const { ordering, entities } = globalPart;
    game.migrating_mons = (ordering?.migratingMonsters ?? []).map((id) => importMonster(entities.monsters[id]));
    game.migrating_objs = (ordering?.migratingObjects ?? []).map((id) => objectsById.get(id));
    importBillObjects(ordering, entities, bundles);
    importTutorialState(globalPart.tutorial);
    importHero(globalPart.hero);
    adj_erinys(game.u.ualign.abuse);
    restoreExtensionReflections();
    importTimers(globalPart, bundles);
    importLightSources(record, bundles);
    game._object_timer_id = Number(globalPart.identity.nextTimer) - 1;
}

function importGlobalScalars(globalPart) {
    importRngState(globalPart.rng);
    importTimeState(globalPart.time);
    importFields(game, IdentityState, globalPart.identity);
    importDungeonState(globalPart.dungeon);
    importStaticOverlays(globalPart.staticOverlays);
    importProgressState(globalPart.progress);
    importModuleState(globalPart.extensions);
    importScriptState(globalPart.scriptState);
}

// FIELDS.md 4: the global part.  Timers and lights are collected across all
// levels; exportLightSources() also fills each level part's own lights.
function exportGlobalDocument(config, bundles, levelParts) {
    const levelIds = bundles.map(([id]) => id);
    const timers = exportTimers(bundles), globalLights = {}, bills = exportBillObjects(bundles);
    const lightOrder = exportLightSources(bundles, levelParts, globalLights);
    return {
        ...partReference('global', 'global'), schemaVersion: 1, ruleset: RULESET, extensions: exportModulesExtension(),
        rng: exportRngState(config),
        time: exportTimeState(),
        identity: exportIdentityState(config),
        hero: exportHero(levelParts),
        commandContext: exportCommandContextState(levelParts),
        dungeon: exportDungeonState(levelIds),
        knowledge: exportKnowledgeState(),
        progress: exportProgressState(),
        staticOverlays: exportStaticOverlays(),
        scheduler: { timerQueue: timers.map((t) => t.id) },
        scriptState: exportScriptState(),
        ordering: { lightSources: lightOrder, migratingMonsters: (game.migrating_mons ?? []).map(monsterId),
            migratingObjects: (game.migrating_objs ?? []).map(objectId), billObjects: bills.map(([o]) => objectId(o)) },
        gameplayFlags: exportGameplayFlags(),
        player: exportPlayerIdentity(config),
        history: exportHistoryState(),
        tutorial: exportTutorialState(levelParts),
        entities: exportGlobalEntities(timers, globalLights, bills),
    };
}

// Derivations the engine keeps instead of the record (FIELDS.md
// derivations.json): each level's drawn memory, drawn with its own map,
// stairs and place in the dungeon (its wall colors) in effect.
function renderLevelMemories(bundles) {
    const here = currentLevelBundle(), uz = game.u.uz;
    for (const [id, b] of bundles) { installLevelBundle(b); game.u.uz = ledgerLevel(entityNumber(id)); renderMemory(b.level); }
    installLevelBundle(here); game.u.uz = uz;
}

// Encumbrance, vision, status line and screen (C restore.c dorecover():
// vision from the new map, then docrt()).
async function redrawRestoredScreen(globalPart, presentation) {
    // pickup.c encumber_msg()'s oldcap follows the game's own last check, which saw this same load
    game._curcap = near_capacity();
    init_vision_globals();
    vision_reset();
    game.vision_full_recalc = 1;
    game._pending_message = '';
    game.iflags.terrain_typ = MAX_TYPE; // reclassify on the next bot(), as u_on_newpos() leaves it
    const tty = presentation?.extensions?.[TTY_STATE];
    importFields(game, TTY_INPUT, tty);
    status_restored_init();
    game.botl = game.botlx = true;
    // FIELDS.md 14 statusTimeShown: the status line is drawn (and its time
    // published) as of that turn; moves stays.
    const moves = game.moves;
    game.moves = Number(presentation?.statusTimeShown ?? moves);
    await cls();
    const glyphs = [], seen = game.lastseentyp.map((column) => [...column]);
    forCells(game.level, (l) => glyphs.push(l.glyph));
    await docrt();
    // feel_location() during redraw must not change what the hero had felt.
    game.u.bc_felt = globalPart.hero.punishment.feltMask;
    // docrt() remembers the terrain it sees (display.c remember_topology());
    // the record's lastSeenTerrain stands (FIELDS.md 8.2)
    seen.forEach((column, x) => column.forEach((typ, y) => { game.lastseentyp[x][y] = typ; }));
    // FIELDS.md 14: an import draws no random number; docrt()'s hallucinated
    // images are replaced by the record's below.
    // A supplied drawnGlyphs list already contains the mirror images.
    importPresentation(presentation, glyphs);
    await flush_screen(1, presentation?.drawnGlyphs == null);
    if (tty?.statusGold != null) status_hold('gold', tty.statusGold);
    if (tty?.glib) status_hold('glib', true);
    if (tty?.capSpace) game._ttyStatus.capVal = ' ';
    if (tty?.hilites) tempHL(tty.hilites, moves);
    if (tty?.statusGold != null || tty?.capSpace || tty?.glib || tty?.hilites) bot_snapshot();
    // After the flush, which would re-wrap a pending topline: the rows as written (FIELDS.md 14),
    // without a row's trailing blanks.
    const text = (presentation?.messageWindow?.currentMessages ?? []).join('\n').replace(/ +$/gm, '');
    if (text) {
        text.split('\n').forEach((row, i) => game.nhDisplay.putstr(0, i, row, NO_COLOR));
        // topl.c redotoplin: a mixed look description starts with a graphics byte.
        if (/^[\x80-\xff] {8}/.test(text)) {
            game.nhDisplay.setCell(0, 0, override_cell(text[0], false), NO_COLOR);
        }
        game._pending_message = text;
        game._toplin = presentation.messageWindow.requiresAcknowledgement ? 1 : 0;
    }
    game._dispCtx = importRngStream(globalPart.rng.display);
    game.moves = moves;
}

// FIELDS.md 0: the session record.  Every level part is written first; the
// manifest lists them, the global part and the presentation part.
export function exportLivesnap(config, settings) {
    monsterIndex = objectIndex = null;
    const bundles = levelBundles();
    const levelParts = bundles.map(([id, b]) => exportLevelDocument(b, entityNumber(id)));
    const globalPart = exportGlobalDocument(config, bundles, levelParts);
    return {
        format: SESSION_FORMAT,
        config,
        settings,
        game: {
            format: BUNDLE_FORMAT,
            schemaVersion: 1,
            manifest: exportManifest(config, levelParts, globalPart.extensions),
            parts: {
                global: globalPart,
                ...Object.fromEntries(levelParts.map((l) => [l.levelId, l])),
                presentation: exportPresentation(),
            },
        },
    };
}

// Install a record over the running game at its command boundary.  The game
// was started from the record's own config, which supplies the process-level
// scaffolding (options, symbols, windows); every piece of game content is
// replaced by the record's.  Objects come right after the global scalars:
// hero, monsters and containers link to them by id.
export async function applyLivesnap(record) {
    monsterIndex = objectIndex = null;
    objectsById = new Map();
    const { manifest, parts } = record.game, globalPart = parts.global, p = parts.presentation;
    importGlobalScalars(globalPart);
    importObjects(globalPart.entities?.objects);
    const bundles = importLevelParts(manifest, parts);
    importGlobalEntities(record, globalPart, bundles);
    importPlayerIdentity(globalPart.player);
    importGameplayFlags(globalPart.gameplayFlags);
    importCommandContextState(globalPart.commandContext);
    importHistoryState(globalPart.history ?? {});
    importKnowledgeState(globalPart.knowledge);
    const statusLines = game.iflags.wc2_statuslines ?? 2;
    importFields(game, VIEW_OPTIONS, p ?? {});
    if (p) importDisplayLists(p.displayOptions);
    if (Is_rogue_level() && p?.extensions?.[TTY_STATE]?.primarySymbols) game._rogueSet = false;
    // wintty.c tty_preference_update(): a statuslines change made in game
    // rebuilt the status window and the map clipping
    if (game.iflags.wc2_statuslines !== statusLines) tty_preference_update('statuslines');
    game.flags.color = game.iflags.use_color;
    renderLevelMemories(bundles);
    // Redrawing the saved map must not announce monsters again.
    notice_mon_off();
    await redrawRestoredScreen(globalPart, p);
    notice_mon_on();
    // see_monsters() treats even an unseen holder as recognized during docrt().
    for (const m of game.fmon) m.meverseen = parts[manifest.currentLevel].entities.monsters[monsterId(m)].statuses.everSeen;
}
