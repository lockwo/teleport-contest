// livesnap.js: Livesnap portable saves (phase2/README.md "Livesnap",
// phase2/state/FIELDS.md, schema phase2/state/livesnap.schema.json).  A record
// names game state by meaning; field tables pair each portable (wire) field
// with the engine field holding it, and the same tables drive both directions.
//
// Entry points
//   exportLivesnap(config, settings)  live game -> session record (FIELDS.md 0).
//       phase2.js calls it at a command boundary, from the session's exportLivesnap().
//   applyLivesnap(record)  record -> live game.  phase2.js importLivesnap()
//       launches a fresh game from record.config, plays it to its first
//       command prompt, then calls this to overwrite every piece of content.
//   prepareLivesnap(record)  initialize the selected role and modules before
//       newgame builds role-dependent skills and tables.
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
//   fieldTable(shape, text) builds a table for one shape of the schema: one row
//   "wirePath [enginePath[??valueIfUnset] [codec]]" per field.  An engine path left
//   out is the wire name in snake_case, a codec left out is the one the schema's
//   type gives.  A row with "*" ("conduct.* uconduct.*") heads a group of rows
//   that share its path prefixes and default codec, and a last row "..." stands
//   for the group's other fields.  A table is itself a codec of whole records:
//   TABLE.toWire(engineObject, out) reads each engine path, encodes it and sets
//   the wire path in out; TABLE.toEngine(record, engineObject) decodes each wire
//   field present and writes the engine path.  CODECS holds each table under its
//   shape's name, so a row for a nested record needs no codec.  A codec in CODECS is { toWire, toEngine }:
//   int64 decimal strings, booleans, enums by name, bitmasks as name lists or
//   flag objects, entity ids, $refs, level ids.  Vocabularies come from the
//   kit's ruleset registry (vocab(): terrain, map symbols, objects, monsters,
//   ...) or the schema; the few in neither are written out in
//   C's numbering.
//
// Export walk (exportLivesnap, "SESSION RECORD" section)
//   levelBundles(): the current level (live members of game,
//   LIVE_LEVEL) and every stored level (game._level_store, keyed
//   "dnum:dlevel") as bundles of the same shape; exportLevelDocument() writes one
//   level part per bundle; exportGlobalDocument() collects the cross-level timer
//   queue and light chains (exportTimerBatch(), exportLightSources()) and fills the
//   global part section by section (rng, time, identity, script state and options in place,
//   the rest through exportHero(), exportCommandContextState(), exportDungeonState(), ...);
//   exportPresentation() writes the screen; the manifest in exportLivesnap() lists the parts.
//
// Import walk (applyLivesnap, "IMPORT ENTRY" section)
//   withDefaults() first fills in every field a canonical record leaves out
//   because it equals its schema default (FIELDS.md 1, "Default elision").
//   Then the session scalars (rng, time and identity in place, importDungeonState(),
//   importObjectTypes(), importProgressState(), importKnowledgeState(), module and script state in place);
//   importObjects() (everything else links to them by id); importLevelParts() (each level part through importLevelDocument(),
//   the current one installed as game.level/game.stairs/..., the rest into
//   game._level_store); migrating monsters and objects in place, importTutorialState(),
//   importHero(), importTimers(), importLightSources(); PlayerIdentity in place, importGameplayFlags(),
//   importCommandContextState(), importHistoryState(); then the derivations.
//
// Where each kind of state is mapped
//   levels: LevelPart, Room, TRAP_SHAPES, Engraving, Stairway, Region, shopDamage tables;
//       exportLevelDocument()/importLevelDocument() (FIELDS.md 8-9)
//   monsters: Monster, PetExtra, ShopkeeperExtra, PriestExtra, MinionExtra tables;
//       exportMonster()/importMonster() (FIELDS.md 6.1)
//   objects: OBJECT and OBJECT_SHAPES tables; exportObject()/importObject() (7.1)
//   hero: Hero, HeroEquipment tables, PROPERTIES; exportHero()/importHero() (5.1)
//   RNG: RngStream table; `seeded` in exportGlobalDocument() (4.4)
//   display memory: MapColumns and the rememberedGlyph column (exportMap(),
//       importMap(), wireGlyph(), glyphNumber(); FIELDS.md 8.2); the drawn
//       screen in exportPresentation()/importPresentation() (FIELDS.md 14)
//   module state: exportModulesExtension() writes game.moduleState (the modules'
//       api.state, extensions/API.md "Persistent State"); applyLivesnap()
//       restores it (FIELDS.md 4.1.1)
//   derivations: renderLevelMemories() and redrawRestoredScreen() rebuild what
//       the engine derives instead of storing: each level's drawn memory, the
//       encumbrance cache, vision, the status line and the screen (docrt()).

import { game, svc_context_run } from './gstate.js';
import * as mkobj from './mkobj.js';
import { objects } from './mkobj.js';
import { artilist, restore_artifacts } from './artifact.js';
import * as worn from './worn.js';
import { _clone_data } from './nhlua.js';
import * as shk from './shk.js';
import { menu_style, pickup_burden, ere_compile } from './pickup.js';
import { update_rank } from './exper.js';
import * as hack from './hack.js';
import { set_uasmon } from './polyself.js';
import * as o_init from './o_init.js';
import { QUEST_ROLE_DATA } from './questpgr.js';
import { align_gtitle, roles } from './role.js';
import { WEAPON_ODIR } from './monmove.js';
import { adj_erinys, monster_by_pmidx } from './makemon.js';
import * as display from './display.js';
import { NO_COLOR } from './terminal.js';
import { tempHL, condtests } from './botl.js';
import { def_oc_syms } from './symbols.js';
import * as C from './const.js';
// The kit's ruleset registry (phase2/state/nethack-5.0.0.json, FIELDS.md
// "Registry"): the record's vocabularies (terrain, map symbols, traps, room
// types, achievements, properties, object and monster keys, object state
// kinds, ...) come from it, indexed by their C numbering.
import REGISTRY from '../phase2/state/nethack-5.0.0.json' with { type: 'json' };
import SCHEMA from '../phase2/state/livesnap.schema.json' with { type: 'json' };
import { GameMap, makeLocation } from './game.js';
import { ledger_no, ledger_to_dnum, ledger_to_dlev, new_msrooms } from './dungeon.js';
import { isaac64_init } from './isaac64.js';
import * as cmd from './cmd.js';
import * as options from './options.js';
import { TIMED_PROPS } from './timeout.js';
import { PROPKEY } from './insight.js';
import { HERO as YOU } from './light.js';
import { build_skill_state } from './enhance.js';
import * as vision from './vision.js';
import * as region from './region.js';
import { wl } from './mkmaze.js';
import { worm_state } from './worm.js';
import { LUA_VER } from './version.js';
import { loadSavedModules } from './restore.js';
import { as_chain } from './save.js';
import { restoreExtensionReflections } from './extensions.js';
import { canonicalJSON, inRange } from './extension-validate.js';
import { wish_history_list, set_wish_history } from './zap.js';
import { statics } from './undo.js';
import { MAXSPELL } from './spell.js';
import { oracle_offsets } from './rumors.js';

// ---------------------------------------------------------------- CODECS
// (FIELDS.md 1 "Field descriptor conventions"; registry enums in
// phase2/state/nethack-5.0.0.json)
// 0 for none
const entityNumber = id => Number(id?.split(':').pop() ?? 0);
// The d_level a level id names.
const levelOfId = id => ledgerLevel(entityNumber(id));
// Vocabularies in neither the registry nor the schema are written "a|b|c", in
// the engine's numbering.  The others are read from there, with their words in
// a comment.
const words = text => text.split('|');
// An object with the [key, value] that `entry` gives for each item of a list.
const keyed = (list, entry) => Object.fromEntries(list.map(entry));
// The registry uses separate lists for types and shuffled appearances.
// Each belongs at its native cIndex, not its position in the shorter list.
const vocab = (name, field = 'key') => REGISTRY.enums[name].reduce((list, e, i) => {
    list[e.cIndex ?? i] = e[field];
    return list;
}, []);
// A registry vocabulary as { key: C value, or its number } (alignments, run modes, bit flags, map columns).
const registryValues = name => keyed(REGISTRY.enums[name], e => [e.key, e.cValue ?? e.cIndex]);
const SHAPES = SCHEMA.$defs;
// vi, vi with y-z swap, numeric keypad, numeric keypad with pc compatibility,
// phone keypad, phone keypad with pc compatibility
const DIRECTION_KEY_LAYOUTS = SHAPES.gameplayFlags.properties.directionKeyLayout.enum;
// trap.c trapname() order, then the remembered trapped door and chest.
const TRAPS = vocab('trap');
const OBJECT_CLASSES = vocab('objectClass');
const TERRAIN = vocab('terrain');
const AP_KINDS = words('self|map feature|object|monster');

// u.uachieved holds achievement indexes (you.h ACH_*), a rank negated when
// the hero was female (insight.c record_achievement()).
const isRank = a => a >= C.ACH_RNK1 && a <= C.ACH_RNK8;

// Registry keys are C's names, made unique: class-prefixed magic items and a
// few renamed or split monsters (nethack-5.0.0.json enums.object / .monster).
const MONSTER_KEYS = vocab('monster'), OBJECT_KEYS = Object.assign(vocab('object'), vocab('objectAppearance'));
// FIELDS.md modules.v1 "Added types": a module's type is `mod:<content id>`.
const modKey = t => t?.mod_id && `mod:${t.mod_id}`;
const monsterKey = i => MONSTER_KEYS[i] ?? modKey(monster_by_pmidx(i));
const objectKey = i => OBJECT_KEYS[i] ?? modKey(objects[i]);

// Only native IDs are shared between sessions. The active extension host
// owns the IDs it appends and may give them different indices next game.
const typeIndex = (keys, field) => key => key && (key.startsWith('mod:')
    ? game.extensions.types.get(key.slice(4))?.value[field] : keys.indexOf(key));
const monsterByKey = typeIndex(MONSTER_KEYS, 'pmidx');
const objectByKey = typeIndex(OBJECT_KEYS, 'otyp');
// The d_level a ledger number names.
const ledgerLevel = ledger => ({ dnum: ledger_to_dnum(ledger), dlevel: ledger_to_dlev(ledger) });
const levelIdOf = dlev => (dlev?.dnum >= 0 && dlev.dlevel > 0 ? `level:${ledger_no(dlev)}` : null);

// A codec is { toWire(engine value), toEngine(wire value, engine value so far) }.  A record leaves out a
// field that is undefined.
const identity = v => v;
const codec = (toWire, toEngine = identity) => ({ toWire, toEngine });
// A number, or its bits in `mask`, named by its place in a vocabulary.
const enumOf = (list, mask = -1) => codec(v => list[v & mask], k => list.indexOf(k));
// A value named by the key of `map` that holds it.
const keyOf = (map, value) => Object.keys(map).find(k => map[k] === value);
const keyOfValue = map => codec(v => keyOf(map, v) ?? null, k => map[k] ?? null);
// A bitmask as the names of its set bits. `none` is the engine's empty mask.
const setBitNames = (bits, none = 0) => codec(v => v === none ? [] : Object.keys(bits).filter(k => v & bits[k]),
    ks => ks.reduce((m, k) => m | bits[k], 0) || none);

// One bit of a word that several fields share. An import adds it (or `set`) to the word.
const singleBit = (b, set = b) => codec(v => !!(v & b), (v, word) => word | (v ? set : 0));

// An option kept as one of C's code letters.
const byLetter = (list, codes) => codec(v => list[codes.indexOf(v)], k => codes[list.indexOf(k)]);
const roomMinusOffset = codec(roomno => `room:${roomno - C.ROOMOFFSET}`, id => entityNumber(id) + C.ROOMOFFSET);
// A list, or a chain of C's `next` pointers, whose items each go through `item`.
const listOf = item => codec(v => as_chain(v).map(x => item.toWire(x)), a => a.map(x => item.toEngine(x)));
// The first `count` items of a list; an import counts them.
const countedList = items => codec(([list, count]) => items.toWire(list?.slice(0, count)), list => [items.toEngine(list), list.length]);
const coordinate = ([x, y]) => ({ x, y });
const squareOf = codec(c => [c.x, c.y], coordinate);

// Codecs by name.  Every registry vocabulary has one, in C's numbering, and the
// names of the schema's own types and shapes (integer, int64, monsterAppearance)
// are the codecs that fieldTable() gives their fields.  Among the vocabularies: role (role.c roles[], by the
// male name: archeologist ... wizard), race (human, elf, dwarf, gnome, orc), gender (male, female, neuter,
// unspecified), alignment (lawful, neutral, chaotic), candyWrapper (read.c candy_wrappers[], by obj->spe) and
// weaponCheck (no weapon wanted, need weapon, need ranged weapon, need melee weapon, need pick-axe, need axe,
// need pick-axe or axe).
const CODECS = {
    ...keyed(Object.keys(REGISTRY.enums), name => [name, enumOf(vocab(name))]),
    overviewShopType: enumOf(vocab('roomType').map((k, i, list) => (!i ? null : list[i + 1] === 'shop base' ? 'untended' : k))),
    alignmentByIndex: enumOf(vocab('alignment').slice(0, 3)), // unaligned is none of them, -1
    monsterSpeed: enumOf(words('normal|slowed|fast')),
    speZeroIsTrue: enumOf([true, false]), // spe 1 a new candle or lamp, 0 one from a special light
    colorName: enumOf(vocab('color').map(k => k.replace('bright', 'light'))), // coloratt.c colornames[]
    attribute: enumOf(words('none|bold|dim|italic|underline|blink||inverse')), // wintype.h ATR_*
    integer: codec(v => v | 0),
    zeroToSeven: codec(v => v & 7),
    wholeNumber: codec(identity), // an integer, or a pair, that may be wider than 32 bits, left out when it is unset
    int64: codec(v => String(Math.trunc(Number(v ?? 0))), Number),
    boolean: codec(Boolean),
    defaultOn: codec(v => Boolean(v ?? true)),
    bit: singleBit(1),
    secondBit: singleBit(2),
    negatedBool: codec(v => !v, v => !v),
    string: codec(v => (typeof v === 'string' ? v : '')),
    nullable: codec(v => v ?? null),
    coord: codec(v => v.map(n => n | 0), v => v ?? [0, 0]),
    // misc_worn_check less I_SPECIAL, which asks for a gear recheck (gearRecheckPending; FIELDS.md 10.4)
    stripGearRecheckBit: codec(v => String(v & ~C.I_SPECIAL), Number),
    levelGains: codec(v => Array.from({ length: C.MAXULEV }, (_, i) => v?.[i] | 0)),
    squares: listOf(squareOf),
    luaVersionSet: codec(v => !!v, v => (v ? LUA_VER : '')),
    // monsterId, fruitId, objectId: an entity number as its id ("monster:12"), null for 0
    ...keyed(words('monster|fruit|object'), kind => [`${kind}Id`,
        codec(v => (v ? `${kind}:${v}` : null), entityNumber)]),
    // context.achieveo's prize object type, named only while the prize's id is (FIELDS.md 12.1)
    // (an empty first place leaves the id to its own row)
    // shk.c record_price_quote(): the lowest price is above the highest until one is seen, as a launch leaves them
    priceSeen: codec(([lowest, highest, price]) => (lowest <= highest ? String(price) : undefined),
        price => (price ? [, , Number(price)] : [])),
    prizeType: codec(([id, otyp]) => (id ? objectKey(otyp) : null), k => (k ? [, objectByKey(k)] : [])),
    monster: codec(v => (v >= 0 ? monsterKey(v) : null), k => monsterByKey(k) ?? C.NON_PM),
    // lawful 1, neutral 0, chaotic -1, unaligned -128, and none 0, run past interest 1, rush straight 2,
    // rush to interest 3, automatic travel 8
    ...keyed(words('alignment|commandRunMode'), name => [name, keyOfValue(registryValues(name))]),
    alignmentMask: codec(v => keyOf(ALTAR_MASKS, v & 7) ?? 'unaligned', k => ALTAR_MASKS[k]),
    // MIGR_* arrival code, in the low bits of a migrating object's owornmask
    migrationArrival: enumOf(vocab('migrationArrival'), 1023),
    object: codec(objectKey, objectByKey),
    // 64-bit words (BigInt) as 16 lower-case hex digits
    u64hex: codec(v => BigInt.asUintN(64, v).toString(16).padStart(16, '0'), s => BigInt(`0x${s}`)),
    // FIELDS.md 6.1: eshk.bill_p holds shk.c's -1000 sentinel; any other value is the bill
    billRecheck: codec(v => v === -1000, v => (v ? -1000 : null)),
    heroAchievement: codec(a => ({ achievement: CODECS.achievement.toWire(Math.abs(a)),
        gender: isRank(Math.abs(a)) ? GENDER(a < 0) : null }),
    ({ achievement, gender }) => {
        const a = CODECS.achievement.toEngine(achievement);
        return isRank(a) && gender === 'female' ? -a : a;
    }),
    // the C goto_level() flags in u.utotype that say how the hero arrives (do.c UTOTYPE_*)
    levelArrival: codec(v => Object.keys(UTOTYPE).find(k => v & UTOTYPE[k]) ?? 'ordinary', k => UTOTYPE[k]),
    // goto_level()'s arrival area (updest, dndest), unset while its right and lower edges are 0
    arrivalDestination: codec(d => ArrivalDestination.toWire(d), d => (d?.area.highX || d?.area.highY ? ArrivalDestination.toEngine(d) : undefined)),
    // a trap's destinations.  FIELDS.md 9.1: upstream's unset teledest (-1,-1) is left out, never written.
    // maketrap() resets dst, and only a hole, trap door, level teleporter or magic portal gets one.
    trapSquare: codec(square => (square[0] > 0 ? square : undefined)),
    trapLevel: codec(dst => levelIdOf(dst) ?? undefined, id => (id ? levelOfId(id) : { dnum: -1, dlevel: -1 })),
    // m_ap_type with mappearance: what a mimic or hider looks like; the
    // M_AP_F_DKNOWN bit (monst.h) is descriptionKnown.  mextra.mcorpsenm (makemon.c set_mimic_sym)
    // is the detail: a mimicked corpse's species, slime mold's fruit, altar's alignment mask
    monsterAppearance: codec(([ap, appearance, detail = C.NON_PM]) => {
        const kind = AP_KINDS[ap & C.M_AP_TYPMASK], value = APPEARANCES[ap & C.M_AP_TYPMASK].toWire(appearance | 0);
        const rec = { kind, value };
        if (ap & C.M_AP_F_DKNOWN) rec.descriptionKnown = true;
        if (kind === 'object' && objectShape(appearance)?.species) rec.objectSpecies = CODECS.monster.toWire(detail);
        if (value === 'slime mold') rec.fruit = `fruit:${detail}`;
        if (value === 'altar') rec.altarAlignment = keyOf(ALTAR_MASKS, detail);
        return rec;
    }, ({ kind, value, descriptionKnown, objectSpecies, fruit, altarAlignment }) => {
        const ap = AP_KINDS.indexOf(kind);
        const detail = ALTAR_MASKS[altarAlignment] ?? (fruit ? entityNumber(fruit) : monsterByKey(objectSpecies));
        return [ap | (descriptionKnown && C.M_AP_F_DKNOWN), APPEARANCES[ap].toEngine(value), ...(detail == null ? [] : [detail])];
    }),
    monsterWormState: codec(n => (n ? { kind: 'level worm', wormId: `worm:${n}` } : { kind: 'none' }),
        w => (w.kind === 'level worm' ? entityNumber(w.wormId) : w.segmentCount)),
    // a d_level as its level id (the schema calls such a field `id`), null when it names none
    id: codec(levelIdOf, id => (id ? levelOfId(id) : { dnum: 0, dlevel: 0 })),
    // a [dnum, dlevel] pair as its LevelAddress, null when dlevel is 0
    levelAddress: codec(([dnum, dlevel]) => (dlevel > 0 ? levelAddress(levelIdOf({ dnum, dlevel })) : null),
        a => (a ? Object.values(ledgerLevel(a.ledger)) : [0, 0])),
    dungeonName: codec(dnum => game.dungeons[dnum].dname, null),
    levelIdPair: codec(([dnum, dlevel]) => levelIdOf({ dnum, dlevel }), id => Object.values(levelOfId(id))),
    roomMinusOffset,
    // bones.c ebones.mnum is Role_switch, the offset in the player-monster
    // block of mons[] starting at the archeologist (ROLE_PM_BASE).
    roleSpecies: codec(v => monsterKey(C.ROLE_PM_BASE + v), k => monsterByKey(k) - C.ROLE_PM_BASE),
    roomIdList: listOf(roomMinusOffset),
    // A branch whose entrance dungeon.c has not placed yet names no dungeon.
    branchEndpoint: codec(dlev => (dlev.dnum < game.dungeons.length ? { kind: 'level', level: levelIdOf(dlev) } : { kind: 'unplaced' }),
        e => (e.kind === 'level' ? levelOfId(e.level) : { dnum: game.dungeons.length, dlevel: 0 })),
    rememberedGlyph: codec(wireGlyph, glyphNumber),
    // a $ref to an object, or to a monster on the hero's level
    entityRef: codec(v => (v?.m_id ? monsterRef(v) : objectRef(v)), r => objectOf(r) ?? monsterIn(game.level, r) ?? null),
    travelTarget: codec(c => (c?.x > 0 ? [c.x, c.y] : null), t => coordinate(t ?? [0, 0])),
    // a special level (s_level) by the level it describes
    specialLevelId: codec(s => levelIdOf(s?.dlevel),
        id => (id && game.sp_levchn.find(s => levelIdOf(s.dlevel) === id)) || null),
    // FIELDS.md 14 display options
    symsetName: codec(v => v || null, k => k ?? ''),
    // the boulder option's symoverride.S_boulder, default '`'
    codePoint: codec(c => c?.charCodeAt(0) ?? 96, n => (n === 96 ? undefined : String.fromCharCode(n))),
};
// Codecs of the fields that a table's row gives no codec, by the field's name in the record.
const FIELD_CODECS = {
    // the key or command that only some types of cmdq entry hold
    character: codec(key => key === undefined ? undefined : String.fromCharCode(key), character => character.charCodeAt(0)),
    command: codec(entry => entry && (entry.ef_funct ? cmd.ecname_from_fn(entry.ef_funct) : entry.ef_txt), name => cmd.commandByName(name)),
    // mapseen_feat msalign (Amask2msa()) and shoptype; 0 none or mixed, SHOPBASE-1 untended
    altarAlignment: enumOf([null, 'chaotic', 'neutral', 'lawful']),
    // an unsigned long (mstrategy's STRAT_APPEARMSG is bit 31)
    strategy: codec(v => String(v >>> 0), Number),
    // C keeps MTSZ (4) slots, zero after mon_track_clear(); this engine drops them.
    track: codec(t => Array.from({ length: C.MTSZ }, (_, i) => [t?.[i]?.x | 0, t?.[i]?.y | 0]),
        t => t.filter(([x]) => x).map(coordinate)),
    // FIELDS.md 4.6: an unset flags.suppress_alert (0) is "", never "0.0.0"
    suppressAlertsBefore: codec(v => (!v ? '' : [24, 16, 8].map(b => (v >>> b) & 255).join('.')),
        s => s.split('.').reduce((n, part, i) => n | (part << (24 - 8 * i)), 0)),
    userName: codec(name => name || undefined), // what the hero calls a type, left out when it has no name
    // o_init.c disco[]: the types of each class in the order they were discovered
    objectDiscoveries: codec(disco => disco.filter(Boolean).map(objectKey), keys => {
        // where the next discovery of each class goes
        const next = [...o_init.getBases()], disco = new Array(objects.length).fill(0);
        for (const key of keys) {
            const otyp = objectByKey(key);
            disco[next[objects[otyp].oclass]++] = otyp;
        }
        return disco;
    }),
    // svm.mvitals[], whose MV_KNOWS_EGG bit is the egg knowledge, imported after the rest
    monsterVitality: codec(mvitals => keyed([...MONSTER_KEYS, ...game.extensions.monsters], (_, i) => [monsterKey(i), VITALS.toWire(mvitals?.[i])]),
        vitality => {
            const mvitals = [];
            for (const species in vitality)
                if (Object.values(vitality[species]).some(Boolean)) mvitals[monsterByKey(species)] = VITALS.toEngine(vitality[species]);
            return mvitals;
        }),
    eggKnowledge: codec(mvitals => {
        const eggs = {};
        for (const i in mvitals)
            if (mvitals[i]?.mvflags & C.MV_KNOWS_EGG) eggs[monsterKey(+i)] = true;
        return eggs;
    }, (eggs, mvitals) => {
        for (const species in eggs)
            if (eggs[species]) (mvitals[monsterByKey(species)] ??= { born: 0, died: 0, mvflags: 0 }).mvflags |= C.MV_KNOWS_EGG;
        return mvitals;
    }),
    // C's u.weapon_skills[], which enhance.js works out and importSkillState() takes apart
    skills: codec(() => {
        const { P_SKILL, P_MAX, P_ADV } = build_skill_state();
        return keyed(SKILLS, (skill, i) => [skill, { current: P_SKILL[i], maximum: P_MAX[i], advance: P_ADV[i] }]);
    }, null),
    // a square of the hero's level (its struct rm) by its place
    door: codec(square => game.level.locations.map((column, x) => [x, column.indexOf(square)]).find(([, y]) => y >= 0) ?? null,
        place => (place ? game.level.at(...place) : null)),
    method: codec(picktyp => (picktyp > 1 ? { kind: 'picking', tool: objectKey(picktyp) }
        : { kind: 'forcing', force: picktyp ? 'blade' : 'blunt' }),
    ({ tool, force }) => (tool ? objectByKey(tool) : +(force === 'blade'))),
    // a leash (always carried, so in the global part) names its monster on the current level; null when it is not there
    leashedMonster: codec(v => monsterRef(v && game.level.monsters.find(m => m.m_id === v)),
        r => entityNumber(r?.$ref)),
    // obj->migr_species: undead, werecreature, human, elf, dwarf, gnome, orc, demon, giant (M2_*),
    // NON_PM for no species delivery
    migrationTraits: setBitNames(registryValues('migrationTrait'), C.NON_PM),
    // read.c do_genocide() sets G_GENOD | G_NOCORPSE together; readobjnam() then refuses the species' corpse
    genocided: singleBit(C.G_GENOD, C.G_GENOD | C.G_NOCORPSE),
    // iflags.num_pad, num_pad_mode (options.c optfn_number_pad()): two vi layouts, then the keypads
    directionKeyLayout: codec(([pad, mode]) => DIRECTION_KEY_LAYOUTS[(pad | 0) * 2 + (mode | 0)],
        k => { const i = DIRECTION_KEY_LAYOUTS.indexOf(k); return [i > 1, i - 2 * (i > 1)]; }),
    // traditional, combination, full, partial; doset.js and options.js read the first
    // letter of the style, not its index.
    menuStyle: codec(() => CODECS.menuStyle.toWire(menu_style())),
    // unencumbered, burdened, stressed, strained, overtaxed, overloaded
    pickupBurden: codec(() => CODECS.burden.toWire(pickup_burden()), CODECS.burden.toEngine),
    gender: enumOf(words('unspecified|female|male|neuter'), C.CORPSTAT_GENDER), // hack.h CORPSTAT_RANDOM, _FEMALE, _MALE, _NEUTER
    // flags.pickup_types: the classes' symbols, in the order the option gave them
    pickupClasses: codec(s => [...(s || '')].map(c => OBJECT_CLASSES[def_oc_syms.findIndex(o => o.sym === c)]),
        ks => ks.map(k => def_oc_syms[OBJECT_CLASSES.indexOf(k)].sym).join('')),
    // the pattern of an rc file rule, and its compiled form
    pattern: codec(([pattern]) => pattern, pattern => {
        const { jsSource, error } = ere_compile(pattern);
        if (error) throw new TypeError(error);
        return [pattern, new RegExp(jsSource)];
    }),
    doors: countedList(CODECS.squares),
    // wipe_engr_at() walks C's text pointer past leading blanks (engrave.js
    // engr_off): every level writes the visible suffix as actualText and the whole
    // buffer as recoverableText (FIELDS.md 9.2: capture does not trim text).
    recoverableText: codec(([blanks, text]) => (blanks ? ' '.repeat(blanks) + text : undefined), null),
    originalTerrain: codec(([, old]) => terrainFlagState(old), state => {
        const old = terrainFlagLocation(state);
        return [old.typ, old];
    }),
    state: codec(([typ, flags]) => {
        const members = {};
        C.clear_flags(members);
        for (const k in members) members[k] = flags;
        if (typ !== C.DOOR && typ !== C.SDOOR) members.doormask = 0;
        return terrainFlagState({ ...members, typ });
    }, state => {
        const { typ, ...members } = terrainFlagLocation(state);
        return [typ, Object.values(members).reduce((word, member) => word | member, 0)];
    }),
    // vault.c egd.vroom: the rooms[] index itself, without ROOMOFFSET (FIELDS.md 8.3)
    vaultRoom: codec(v => `room:${v}`, entityNumber),
    // ball.c bc_order(): BCPOS_DIFFER, BCPOS_CHAIN (on top), BCPOS_BALL
    displayOrder: codec(v => [[], ['ball', 'chain'], ['chain', 'ball']][v | 0], a => (a.length ? 1 + (a[0] === 'chain') : 0)),
    // files.c choose_passage()'s context.novel.pasg[MAXPASSAGES], which is 30, the first count unused
    passageIndices: codec(n => n?.pasg?.slice(0, n.count) ?? [], a => ({ pasg: [...a, ...Array(30 - a.length).fill(0)] })),
    // Early v1 records carried one tagged target instead of the box and door.
    lockAttempt: codec(lock => (lock?.box || lock?.door || lock?.usedtime ? CODECS.lockAttemptContext.toWire(lock) : null),
        lock => lock && CODECS.lockAttemptContext.toEngine(
            { ...lock, box: lock.box ?? lock.target?.object, door: lock.door ?? lock.target?.position }, { box: null, door: null })),
};
// ---------------------------------------------------------------- FIELD TABLES
// fieldTable(shape, text) pairs the fields of one schema shape with the engine's
// members, a row for each: "wirePath [enginePath[??value] [codec]]".
// An engine path left out is the wire name in C's snake_case (hasShop reads
// has_shop), and "=" is the wire name in lower case (autoOpen reads autoopen).
// "??value" is the JSON value exported for a member that is null or undefined.
// Paths are dotted, and "x,y" pairs members that one field holds together.
// A codec left out is the one FIELD_CODECS has for the field, else the one the
// schema's type for the field names: a shape or registry vocabulary by its name,
// a list of words by place, an array of unique words by their bits, any other array by its items.
// A codec "0=none|1=other" names C's values by the record's words (as bits, for a list of unique
// words), and any other value is null. "letters=abc" is C's code letter for each of the schema's words in turn,
// "chain" imports a list as a chain of C's `next` pointers, "counted" is a list with its
// length in the second member, and any other name CODECS lacks is one bit of const.js (G_EXTINCT).
// A row holding "*" heads a group, "wirePath [enginePath [codec]]", that runs
// to the next blank line: each row in it puts its own paths in place of the
// "*"s (so "conduct.* uconduct.*" over "kills killer" is "conduct.kills
// uconduct.killer") and takes the group's codec when it names none.  A group
// (or a table without groups) that ends in a row "..." has every other field
// of that part of the shape too, each as a row with its wire name alone, and
// all its rows are in the schema's order.  A comment lists those fields.
// Paths are compiled once.  A path the shape lacks throws when this module
// loads, and a field with no codec throws at its first export or import.
const schemaArms = n => (n?.$ref ? schemaArms(SHAPES[n.$ref.slice(8)]) : (n?.oneOf ?? n?.anyOf)?.flatMap(schemaArms) ?? [n]);
const schemaField = (shape, path) => path.reduce((node, key) => schemaArms(node).find(arm => arm.properties?.[key]).properties[key],
    SHAPES[shape]);
// The lists taken this way, in C's numbering: hunger category (satiated, not hungry, hungry, weak,
// fainting, fainted, starved), trap.kind (none, bear trap, pit, web, lava, embedded in floor, buried
// ball), engraving context type (none, dust, engraving, burn, mark, blood, headstone), menuInvertBehavior
// (toggle every row, skip protected rows when selecting, never toggle protected rows), lastMessageKind
// (none, one item here, tower of flame, caught in explosion, enveloped in gas, object glows, object name
// only, okay do not die, back on ground, growl, hide under, monster removes item, not a specific
// message), killer format (killed by an, killed by, no prefix), branch type (stairs, no endpoint A, no
// endpoint B, portal), exclusion zone type (C's LR_*: down stair, up stair, portal, branch, teleport, up
// teleport, down teleport, monster generation), menuObjectSymbols (none, headers, entries, headers and
// entries, entries without headers, headers or entries), locationFilter (none, view, area),
// pendingDelayedShapeChange (none, polymorph, lycanthropy), and obj->spe of a special container, a scare
// monster scroll (untouched, picked up) and a mail scroll (normal, bones or wish, written).
// The lists of unique words, each a bit of the registry's: gameLogEntry attributes (wish, achievement,
// unique monster, divine gift, life saving, conduct, artifact, genocide, killed pet, alignment, ascension
// dump, game dump, minor achievement, spoiler, dump only, debug, LL_*) and warningTarget traits (M2_*).
// Those kept by letter: discoverySort (discovery order, loot order, alphabetical within class,
// alphabetical across classes), lootSort (none, loot, full), previousMessageDisplay (single message,
// combination, full history, reversed history), disclosurePolicy (never, always, prompt yes, prompt no,
// always choose order, prompt choose order), coordinateDisplay (none, map, compass, full compass, screen).
function schemaCodec(field, form = '') {
    if (form.startsWith('letters=')) return byLetter(schemaArms(field)[0].enum, form.slice(8));
    if (form.includes('=')) {
        const values = keyed(words(form), pair => {
            const [value, word] = pair.split('=');
            return [word, JSON.parse(value)];
        });
        return field.uniqueItems ? setBitNames(values) : keyOfValue(values);
    }
    if (form === 'counted') return countedList(schemaCodec(field));
    if (form === 'chain') {
        const items = schemaCodec(field);
        return codec(items.toWire, list => linkedHead(items.toEngine(list)));
    }
    if (field.anyOf) return schemaCodec(field.anyOf[0]); // the other arm is null
    if (field.enum) return enumOf(field.enum);
    if (field.uniqueItems) return setBitNames(registryValues(field.items.$ref.replace(/.*_/, '')));
    if (field.items) return listOf(schemaCodec(field.items));
    if (field.const) return codec(() => field.const, null);
    return CODECS[field.$ref?.replace(/.*[/_]/, '') ?? field.type];
}
function fieldTable(shape, text) {
    const table = recordCodec(text.trim().split('\n\n').flatMap(group => {
        let rows = group.split('\n').map(line => line.split(' '));
        const [wireGroup = '*', engineGroup = '*', groupCodec] = rows[0][0].includes('*') ? rows.shift() : [];
        if (rows.at(-1)[0] === '...') {
            const [{ properties }] = schemaArms(schemaField(shape, wireGroup.split('.').slice(0, -1)));
            rows = Object.keys(properties).map(name => rows.find(row => row[0] === name) ?? [name]);
        }
        return rows.map(([name, member = '', ...form]) => {
            const codecName = form.join(' ') || groupCodec;
            const wire = wireGroup.replace('*', name).split('.'), [paths, unset] = member.split('??');
            const members = paths.replace('=', name.toLowerCase()) || name.replace(/[^a-z\d.]/g, '_$&').toLowerCase();
            return { wire, engine: members.split(',').map(path => engineGroup.replace('*', path).split('.')),
                codec: CODECS[codecName] ?? (codecName in C ? singleBit(C[codecName])
                    : !codecName && FIELD_CODECS[name] || schemaCodec(schemaField(shape, wire), codecName)),
                ifUnset: unset && JSON.parse(unset) };
        });
    }));
    CODECS[shape] ??= table;
    return table;
}
function getPath(o, path) {
    for (const key of path) o = o?.[key];
    return o;
}
function setPath(o, path, value) {
    const last = path.length - 1;
    for (let i = 0; i < last; i++) o = (o[path[i]] ??= /^\d+$/.test(path[i + 1]) ? [] : {});
    o[path[last]] = value;
}
// A codec for whole records: toWire() reads each row's engine path from `o` and adds the field to
// `out`, toEngine() writes each field that `rec` has to `o`.
const recordCodec = rows => ({
    rows,
    toWire(o, out = {}) {
        for (const { wire, engine, codec, ifUnset } of rows) {
            const value = engine.length === 1 ? getPath(o, engine[0]) : engine.map(path => getPath(o, path));
            const field = codec.toWire(value ?? ifUnset);
            if (field !== undefined) setPath(out, wire, field);
        }
        return out;
    },
    toEngine(rec, o) {
        o ??= {};
        for (const { wire, engine, codec } of rows) {
            const value = getPath(rec, wire);
            if (value === undefined || !codec.toEngine) continue;
            const decoded = codec.toEngine(value, getPath(o, engine[0]));
            if (engine.length > 1) decoded.forEach((part, i) => setPath(o, engine[i], part));
            else setPath(o, engine[0], decoded);
        }
        return o;
    },
});

// ---------------------------------------------------------------- Hero, PlayerIdentity, OPTIONS, CommandContextState TABLES
// (FIELDS.md 4.2 IdentityState, 4.5 PlayerIdentity, 4.6 GameplayFlags,
// 5.1 Hero, 6.1 Monster, 12.1 CommandContextState, 12.2 HistoryState)
// FIELDS.md 5.1 Hero: game.u members (C's struct you).
// Fields named by rule: conduct food, gnostic, literate, wishes, reserved1 to reserved4 of
// uconduct, roleplay blind, nudist, deaf, pauper of uroleplay, events invoked, ascended,
// minorOracle minor_oracle, majorOracle major_oracle, readTribute read_tribute, amuletWish
// amulet_wish of uevent, possessions amulet, bell, book of uhave.
const Hero = fieldTable('hero', `
achievements uachieved
position ux,uy
previousPosition ux0,uy0
level uz
previousLevel uz0
cameFromLevel ucamefrom

destinationType.* utotype
mechanism
removePortal = UTOTYPE_RMPORTAL
deferred = UTOTYPE_DEFERRED

sicknessKinds usick_type 1=food poisoning|2=illness

health.*
current uhp
maximum uhpmax
peakMaximum uhppeak

energy.*
current uen
maximum uenmax
peakMaximum uenpeak

experience.*
currentLevel ulevel
experiencePoints uexp
highestLevelEver ulevelpeak
highestRecoverableLevel ulevelmax
scoreExperience urexp
levelHpGains uhpinc levelGains
levelEnergyGains ueninc levelGains

hunger.*
nutrition uhunger
category uhs

movementPoints umovement

luck.*
base uluck
carriedBonus moreluck

prayer.*
blessingCooldown ublesscnt
godAnger ugangr
artifactGifts ugifts
blessing ublessed
invulnerable uinvulnerable
demigodTurns udg_cnt

combatBonuses.*
armorClass uac
toHit uhitinc
damage udaminc
spellProtection uspellprot
spellProtectionRemaining usptime
spellProtectionInterval uspmtime

alignment.*
type ualign.type
record ualign.record
abuse ualign.abuse
baseCurrent ualignbase.0
baseOriginal ualignbase.1

direction.*
dx
dy
dz

moved umoved
corridorTurnBias last_str_turn

visionRanges.*
night nv_range??1
xray xray_range??-1
unblindTelepathy unblind_telepat_range

trap.*
kind utraptype
remainingTurns utrap

swallowing.*
active uswallow
swallowedTurns uswldtim
stuckTo ustuck

riding.*
gallopTurns ugallop
totalRidingTurns urideturns
steed usteed

punishment.*
feltMask bc_felt
ball uball
chain uchain
displayOrder bc_order
ballUnderlyingGlyph bglyph
chainUnderlyingGlyph cglyph

mortality umortality
moneyAtStart umoney0
vaultTurns uinvault
sleepStartMove usleep
lycanthropeSpecies ulycn
graveAriseSpecies ugrave_arise
confuseMonsterCharges umconf
creamBlindnessTurns ucreamed
inWater uinwater
canSenseUnsafeFood uedibility
lastCleansedMove ucleansed
buried uburied
undetected uundetected
handedness uhandedness??0 0=right-handed|1=left-handed

polymorph.*
baseSpecies umonster
currentSpecies umonnum
chameleonBaseSpecies mcham
appearance m_ap_type,mappearance
currentHp mh
maximumHp mhmax
remainingTurns mtimedone
savedHumanGender mfemale

conduct.* uconduct.*
animalFood unvegetarian
animalProduct unvegan
weaponHits weaphit
kills killer
objectPolymorphs polypiles
selfPolymorphs polyselfs
artifactWishes wisharti
historicElbereth hf_reserved1
sokobanCheats sokocheat
petsObtained pets
...

roleplay.* uroleplay.*
rerollEnabled reroll
bonesFilesLoaded numbones
rerollsUsed numrerolls
...

events.* uevent.*
questCalled qcalled
questExpelled qexpelled
questCompleted qcompleted
castleTuneKnowledge uheard_tune
openedCastleDrawbridge uopened_dbridge
enteredGehennom gehennom_entered
handOfElbereth uhand_of_elbereth
demigod udemigod
vibratingSquare uvibrated
...

possessions.* uhave.*
candelabrum menorah
questArtifact questart
...

rooms.* * roomIdList
currentRooms urooms
previousRooms urooms0
enteredRooms uentered
currentShops ushops
previousShops ushops0
enteredShops ushops_entered
leftShops ushops_left

skills.*
slots weapon_slots
advances skills_advanced
twoWeaponing twoweap
skills
advancementHistory skill_record,skills_advanced counted

${Object.keys(SHAPES.attributes.properties).map((a, i) => `polymorph.*.${a} *.a.${i}
savedHumanCurrentAttributes macurr
savedHumanMaximumAttributes mamax

attributes.${a}.* *.a.${i}
current acurr
maximum amax
exercise aexe
bonus abon
temporary atemp
temporaryTimeout atime`).join('\n\n')}
`);

// FIELDS.md 6.1 Monster: the struct monst members every monster has.
// Members named by rule: mcan, mburied, mundetected, mcansee, mrevived, mcloned, mavenge, mflee,
// msleeping, mstun, mcanmove, mconf, mpeaceful, mtrapped, mleashed, isshk, isminion, isgd,
// ispriest, iswiz, mtemplit, meverseen, mspotted, mwandexp, mgenmklev.
const Monster = fieldTable('monster', `
id m_id monsterId
speciesLeftovers migflags MIGR_LEFTOVERS
position mx,my
believedHeroPosition mux,muy
goal mgoal.x,mgoal.y
track mtrack
appearance m_ap_type,mappearance,mextra.mcorpsenm

transitState.* mstate
bubbleMoving = MON_BUBBLEMOVE
endgameFree = MON_ENDGAME_FREE
endgameMigrating = MON_ENDGAME_MIGR
obliterate = MON_OBLITERATE
stillArriving = MON_STILL_ARRIVING

wormState wormno
originalShapechangerSpecies cham
hitPoints mhp
maximumHitPoints mhpmax
level m_lev
alignmentValue malign
movement
speed mspeed
intrinsicSpeed permspeed
lastMove mlstmv
specialCooldown mspec_used
eatingTurns meating
tameness mtame
fleeTurns mfleetim
blindTurns mblinded
frozenTurns mfrozen
strategy mstrategy
trapKnowledge mtrapseen
intrinsicResistances mintrinsics
extrinsicResistances mextrinsics
observedHeroResistances seen_resistance
wornMask misc_worn_check stripGearRecheckBit
weaponPreference weapon_check

statuses.*
female
invisible minvis
invisibilityBlocked invis_blkd
intrinsicallyInvisible perminvis

statuses.* m*
cancelled can
buried
undetected
canSee = bit
revived
cloned
vengeful avenge
fleeing flee
sleeping
stunned stun
canMove = bit
confused conf
peaceful
trapped
leashed

statuses.* is*
shopkeeper shk
minion
vaultGuard gd
priest
wizard wiz

statuses.* m*
temporarilyLit templit
everSeen =
currentlySpotted spotted
wandExperienced wandexp
generatedWithLevel genmklev
`);

// FIELDS.md 6.1 MonsterExtra `pet`: C's edog block (mtmp.edog).
fieldTable('petExtra', `
lastDropMove droptime
lastDropDistance dropdist
apport
lastWhistleMove whistletime
hungryAtMove hungrytime
previousGoal ogoal.x,ogoal.y
abuse
revivals
maximumHpPenalty mhpmax_penalty
heroTriedToKill killed_by_u bit
`);

// FIELDS.md 4.5 PlayerIdentity, from the game's selections.
const PlayerIdentity = fieldTable('playerIdentity', `
name plname
role initrole
race initrace
initialGender initgend
alignment initalign alignmentByIndex
fruitName svp.pl_fruit
catName flags.catname
dogName flags.dogname
horseName flags.horsename
`);
// options.c's preferred_pet letter as the species it asks for; the importer
// reads pettype from the rc file again (FIELDS.md 4.5)
const PREFERRED_PETS = { d: 'little dog', c: 'kitten', h: 'pony' };

// C keeps MSGTYPE= and AUTOPICKUP_EXCEPTION= rules from the rc file newest first, the order they
// are tested in.  msgtype is hack.h's MSGTYP_*.
fieldTable('messageRule', `
pattern pattern,regex
action msgtype 0=show|1=suppress repeats|2=hide|3=stop for acknowledgement`);
fieldTable('autopickupException', `
pattern pattern,regex
action grab false=never pick up|true=always pick up`);
// FIELDS.md 4.6 GameplayFlags: C's flags and iflags option fields (defaults
// are options.c's, which this engine applies when a field is unset; the
// inventory class order's is options.c def_inv_order[]).
// The first group are the options that options.c turns on.
// Members named by rule: autoopen, pickup_stolen, pickup_thrown, safe_pet, safe_wait, dark_room,
// implicit_uncursed, fireassist, status_updates, autodig, autoquiver, mention_decor, mention_walls,
// quick_farsight, rest_on_space, armorstatus, lit_corridor, showscore, terrainstatus, weaponstatus,
// menustyle, autodescribe.
const GameplayFlags = fieldTable('gameplayFlags', `
messageRules msgtypes
autopickupExceptions apelist

* flags.* defaultOn
acoustics
autoOpen =
mailEnabled mail
bonesEnabled bones
confirmTameAttack confirm
helpEnabled help
tipsEnabled tips
tutorialEnabled tutorial
insuranceCheckpoint checkpoint
constantInventoryLetters invlet_constant
pickupStolen
pickupThrown
safePet
safeWait
darkRoom
implicitUncursed
silentBell silent
sortInventory sortpack
sparkleEffects sparkle
tombstone
verboseCombat verbose
travelCommandEnabled travelcmd
fireAssist =
statusUpdates

* flags.*
autoDig =
autoQuiver =
beginner
debugMode debug
exploreMode explore
ignoreInterrupts ignintr
mentionDecor
mentionWalls
timedDelay nap
pickupDropped dropped_nopick??true negatedBool
pickup
pushOldWeapon pushweapon
quickFarsight
restOnSpace
armorStatus =
goldUsesUnknownClass goldX
litCorridor
showOwnScores end_own
showExperience showexp
showScore =
showVersion showvers
standoutMore standout
terrainStatus =
showTime time
weaponStatus =
showHeroAsRace showrace
fruitCreated made_fruit
extendedCommandMenu extmenu
locationCommandMenu herecmd_menu
accessibleMessages accessiblemsg
eightBitInput eight_bit_tty
inventorySelectionMenus force_invmenu
popupDialogs popup_dialog
announceMonsterSpots spot_monsters
announceMapChanges mention_map
paranoidConfirmations paranoia_bits??3104
versionComponents versinfo
autoUnlockActions autounlock??2
pileLimit ??5
scoreListTop end_top??3
scoreListAround end_around??2
pickupBurden
vanquishedSort vanq_sortmode
suppressAlertsBefore suppress_alert
discoverySort discosort??"o" letters=osca
lootSort sortloot letters=nlf
inventoryClassOrder inv_order??[12,5,2,3,7,9,10,8,4,11,6,13,14,15,16]
pickupClasses pickup_types
menuStyle =
lootLetterStyle lootabc??false false=object/inventory/both|true=a/b/c
runDisplayMode runmode??"run" string

disclosurePolicy.* flags.end_disclose.* letters=-+yn#?
inventory 0??"n"
attributes 1??"n"
vanquished 2??"n"
genocided 3??"n"
conduct 4??"n"
overview 5??"n"

* iflags.*
commandAssistance cmdassist
autoDescribe =??true
combineMetaEscape altmeta
queryMenus query_menu
showDamageMessages showdamage
messageHistoryLimit msg_history??20
previousMessageDisplay prevmsg_window letters=scfr
showPriceQuotes pricequotes
menuInvertBehavior menuinvertmode??1
directionKeyLayout num_pad,num_pad_mode

announceMonsterMovement a11y.mon_movement
`);
// FIELDS.md 4.6: command bindings can also change during play.  get_changed_key_binds()
// writes its "BIND=<key>:<command>" lines into sbuf before its first await.
function exportCommandOptions() {
    const sbuf = {};
    cmd.get_changed_key_binds(sbuf);
    // all_options_autocomplete() walks extcmdlist[]
    const commandAutocompletions = cmd.extcmdlist.filter(c => c.ef_txt in game.autocomplete)
        .map(({ ef_txt: command }) => ({ command, enabled: game.autocomplete[command] }));
    // The separator precedes the command, not a colon within M-: or toggle(a:b).
    const commandBindings = [...(sbuf.str ?? '').matchAll(/^BIND=(.+?):([^:()\n]+(?:\(.*\))?)$/gm)]
        .map(([, key, command]) => ({ key, command }));
    // update_rest_on_space clears the userbind flag, not the binding.
    const space = game.keybind[' '];
    if (space && space !== 'nothing') commandBindings.push({ key: '<space>', command: space });
    return { commandBindings, ...(commandAutocompletions.length && { commandAutocompletions }) };
}

// FIELDS.md 12.2 GameLogEntry: one livelog event (game.gamelog).
fieldTable('gameLogEntry', `
move turn
text
attributes flags
`);
// FIELDS.md 12.2 HistoryState: the message ring, pending line and wish ring
// (zap.js) are handled in exportHistoryState()/importHistoryState(); these are the rest.
// The second group are C function statics, kept in their modules' variables
// and reached through the names those modules give undo_vars() (undo.js).
const HistoryState = fieldTable('historyState', `
* game.*
gameLog gamelog
repeatSuppressionMessage _prevmsg
versionInformationInitialized lua_ver luaVersionSet
lastMessageKind last_msg
lastHidingMonster last_hider monsterId
warningArtifactVisibleMonsterCount warn_obj_cnt
lastCannibalismCheckMove _ate_brains
whatDoesIntroShown _dowhatdoes_once
lastMentionedDecor iflags.prev_decor
simpleOptionsHelpEnabled _simple_options_help
autoSelectHintWithoutConfirmationCount gi.A_first_hint
autoSelectHintWithConfirmationCount gi.A_second_hint

* statics.*
returningWeaponMessageCooldownMove do_not_annoy
elementalSiegeMessageCooldownMove elemental_clog_msgmv
nextCleaverSweepDirection cleave_clockwise false=counterclockwise|true=clockwise
pendingDelayedShapeChange mvl_change
`);
// FIELDS.md 4.4 RngState: an ISAAC64 context (isaac64.js) as hex words.
// Rows of its three constants: algorithm, algorithmVersion, wordEncoding.
const RngStream = fieldTable('rngStream', `
accumulator a
lastResult b
counter c
remaining n
memory m
results r
...
`);
// FIELDS.md 4.2 IdentityState: id counters (C's context.ident, hero_seq;
// decl.c starts hero_seq at 1 << 3, which this engine leaves unset until the
// hero's first timed action), 4.3 TimeState, 4.4 RngState, 11.5 script state.
const GlobalState = fieldTable('globalDocument', `
rng.core coreCtx
rng.display _dispCtx
time.moves moves
identity.nextEntity context_ident
identity.heroSequence hero_seq??8

scriptState.data.* _*
tutorialTransitionAvailable tutorial_gone negatedBool
questTextLoaded questlua_loaded
`);

// C rhack() queues the command, and each prefix command's following command,
// as extended commands (cmd.c:3751,3772); a command's arguments are the keys
// getdir(), getobj(), yn_function() and getpos() queue (cmd.c:4035,5588,
// invent.c:2052, getpos.c:886). This engine queues every key it read, so name
// the command a key is bound to only where C queued a command.  C queues the
// command's function and names it by the first extcmdlist entry with that
// function (cmd.c:260 ext_func_tab_from_func()), so #name is "call".
fieldTable('repeatCommandEntry', `
kind typ 0=key|1=command|2=direction|3=user input|4=integer
character key
command ec_entry
value intval wholeNumber

direction.* dir* wholeNumber
dx x
dy y
dz z
`);

// FIELDS.md 12.1 CommandContextState: C's svc.context, after the C globals outside it and the
// svc.context.tribute flags that shknam.js and sounds.js keep on game.  The statics are eat.c
// newuhs()'s save_hs while saved_hs is set, and shk.c pick_pick()'s pickmovetime, through the
// names their modules give undo_vars().
// Members named by rule: made_amulet, forcefight, resume_wish, and of digging effort, down, warned, quiet.
const CommandContextState = fieldTable('commandContextState', `
tribute.* game.*
bookStocked _tribute_bookstock
deathNoticed _tribute_Deathnotice

* game.*
inventoryLetterCursor gl.lastinvnr
lastHitPosition bhitpos.x,bhitpos.y
lastMonsterCombatNoiseMove noisetime
lastMonsterCombatNoiseWasFar far_noise
lastWarningWailMove _wailmsg
lastShopkeeperFollowMessageMove followmsg
makeObjectTrapWarningCount mkot_trap_warn_count
lastBoulderPushMessageMove _bldrpushtime
lastPushedBoulder _bldrpush_oid objectId
lastReportedBurden _oldcap
monsterAlignmentCacheMove _align_shift_moves
monsterAlignmentCacheSpecialLevel _align_shift_lev specialLevelId
rememberedTravelTarget iflags.travelcc travelTarget
unsafeWaitWarningCount _did_nothing_flag
unsafeSearchWarningCount _already_found_flag
lastMonsterCorpseDestroyed disintegested
deferredDecorPending iflags.defer_decor

* context.*
nextClairvoyanceMove seer_turn
nextAttributeCheckMove next_attrib_check??600
randomizedEscapeIntroducer rndencode
startingPet startingpet_mid monsterId
startingPetSpecies startingpet_typ
lifeLists.seenUpClose lifelist.total_seen_upclose
lifeLists.photographed lifelist.total_photographed
currentFruit current_fruit fruitId
wizardCount no_of_wizards
mysteriousForceCounter mysteryforce
warningLevel warnlevel??1
lastSnickersneeMove snickersnee_turn
lastStethoscopeMove stethoscope_seq
tipsShown tips
jingle
heroMovesThisCycle move
madeAmulet
travel
firstTravelStep travel1
forceFight =
suppressPickup nopick
monstersMoving mon_moving
movementInProgress mv
objectBypassesPresent bypasses
doorOpenedThisMonsterTurn door_opened
resumeWish
runMode run

digging.* context.digging.*
level
position pos.x,pos.y
lastDigMove lastdigtime
chewing chew
...

tin.* context.tin.*
usedTurns usedtime
requiredTurns reqtime
object tin

spellbook.* context.spbook.*
remainingDelay delay
object book

takeoff.* context.takeoff.*
remainingMask mask
currentMask what
remainingDelay delay
cancelledPuttingOn cancelled_don
verb disrobing

meal.* context.victual.*
usedTurns usedtime
requiredTurns reqtime
nutritionPerTurnCode nmod
couldChoke canchoke
fullWarningGiven fullwarn
eating
resetAtTurnEnd doreset
object piece

engraving.* context.engraving.*
text
nextCharacterIndex nextc
position pos.x,pos.y
actionCount actionct
type
stylus

splitObjects.* context.objsplit.* objectId
parent parent_oid
child child_oid

novel.* context.*
passageIndices novel
object novel.id objectId
passageCount novel.count

achievementTracking.* context.achieveo.* objectId
minesPrize mines_prize_oid
sokobanPrize soko_prize_oid
castlePrize castle_prize_oid
minetownReached minetn_reached boolean
minesPrizeType mines_prize_oid,mines_prize_otyp prizeType
sokobanPrizeType soko_prize_oid,soko_prize_otyp prizeType
castlePrizeType castle_prize_oid,castle_prize_otyp prizeType

warningTarget.* context.warntype.*
objectTraits obj
polymorphedTraits polyd
species speciesidx

tribute.enabled context.tribute.enabled??true
savedMealHungerCategory statics.saved_hs 0=satiated|1=not hungry|2=hungry|3=weak|4=fainting|5=fainted|6=starved
lastShopkeeperPickComplaintMove statics.pickmovetime
repeatCommand game._cmdq_repeat
polearm.lastTarget context.polearm.hitmon
lockAttempt game.xlock
`);

// FIELDS.md 5.1 `properties`: [registry key, youprop.h name] of every
// u.uprops[] slot, in prop.h order (insight.js PROPKEY).  The engine keeps a slot's words as
// u.uprops.H<name> (also bare <name>), E<name> and B<name>; an intrinsic the
// current form grants (FROMFORM) lives in u.formprops instead (Stun as Stunned).
const PROPERTIES = vocab('property').slice(1).map((key, i) => [key, PROPKEY[i + 1].replace(/^H/, '')]);

// Where an object is, in the engine's numbering (obj.h OBJ_FREE 0 to
// OBJ_DELETED 9; no record names OBJ_LUAFREE 8).
const PLACEMENTS = words('free|floor|contained|hero-inventory|monster-inventory|migrating|buried|shop-bill||deleted');
// A mimic's or hider's appearance value by its kind (CODECS.monsterAppearance).
const APPEARANCES = [codec(() => null, () => 0), CODECS.mapSymbol, CODECS.object, CODECS.monster];

// ---------------------------------------------------------------- OBJECTS
// FIELDS.md 7.1 Object: the fields every object has, then the ones its type
// selects (OBJECT_SHAPES).
// Members named by rule: no_charge.
const OBJECT = fieldTable('object', `
id o_id objectId
position ox,oy
quantity quan
weight owt
age
wornMask owornmask
nutritionRemaining oeaten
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
noCharge
lit lamplit
greased
globby
pickedUpPreviously pickup_prev
ghostly
lossReason how_lost??0 0=none|1=other|2=dropped|3=stolen|4=destroyed
inventoryLetter invlet
`);
// The schema writes an object or a trap as one of several shapes.  Each type has its own here: the
// schema of each field by name, and toWire() and toEngine() over the rows of `text` for those fields.
function shapesByType(name, text) {
    const { rows } = fieldTable(name, text);
    return Object.fromEntries(SHAPES[name].oneOf.flatMap(({ properties }) => {
        const shape = { ...properties, ...recordCodec(rows.filter(({ wire }) => wire[0] in properties)) };
        return (properties.type.enum ?? [properties.type.const]).map(type => [type, shape]);
    }));
}
// The rest, which only some types have: most say what C keeps in obj->spe for
// that type (mkobj.c mksobj(), mkroom.c's royal coffers, pickup.c, objnam.c,
// write.c).  An egg's spe is 1 when the hero laid it (sit.c), 2 after blessed
// royal jelly (apply.c:3670).
const OBJECT_SHAPES = shapesByType('object', `
species corpsenm
gender spe
enchantment spe
charges spe
wrapper spe
laidByHero spe bit
royalJellyUpgraded spe secondBit
fruit spe fruitId
wetness spe zeroToSeven
attachedCandles spe zeroToSeven
djinniPresent spe bit
leashedMonster leashmon
fromSink =
novelIndex novelidx??-1
studyCount spestudied
transformedFromSpecialLight spe speZeroIsTrue
specialContents spe
pickupState spe
provenance spe
createdByHero spe bit
stackVariant spe zeroToSeven
`);
// A module's added type takes the shape of the type it is like.
const objectShape = otyp => OBJECT_SHAPES[objectKey(objects[otyp].mod_like ?? otyp)];
const CONDITIONS = vocab('object', 'conditionSemantics');

// ---------------------------------------------------------------- TIMERS
// FIELDS.md 10.3.  Object timers live on their object (mkobj.js obj.timers),
// melt-ice timers on their level (level.level_timers); C's single queue is
// those records in deadline order, ties by queue place (seq, mkobj.js
// start_timer()); the id is C's tid.  The queue is batched by owner: the global
// and current-level timers first, then each stored level's in ledger order
// (bundles are listed that way).  Import numbers seq down the queue.

const exportTimerBatch = batch => batch.sort(({ timer: a }, { timer: b }) => a.when - b.when || b.seq - a.seq)
    .map(({ timer, target }) => ({
        id: `timer:${timer.tid}`, deadline: String(timer.when), target,
        kind: target.level ? 'level' : 'object', action: CODECS.timerAction.toWire(timer.action ?? C.MELT_ICE_AWAY),
    }));
function importTimers(g, bundles) {
    const queue = g.scheduler.timerQueue;
    game._timer_seq = queue.length;
    queue.forEach((id, i) => {
        const r = g.entities.timers[id], t = { when: Number(r.deadline), tid: entityNumber(id), seq: queue.length - i };
        if (r.kind === 'level') {
            const [x, y] = r.target.position;
            (bundles.get(r.target.level).level.level_timers ??= []).push({ ...t, where: (x << 16) | y });
        } else {
            const o = objectOf(r.target);
            // These objects and timer arrays are new and have not been snapshotted.
            o.timed = (o.timers ??= []).push({ ...t, kind: C.TIMER_OBJECT, action: CODECS.timerAction.toEngine(r.action) });
        }
    });
}

// ---------------------------------------------------------------- LIGHT SOURCES
// FIELDS.md 9.4, 10.2.  light.js hangs each level's chain off level.light_base;
// a light whose target leaves with the hero or migrates (timeout.c:2558
// obj_is_local(), mon_is_local()) is global, like the target's record.
// A light is named for what it is attached to.
function exportLightSources(bundles, levelParts, globalEntities) {
    return bundles.flatMap(([levelId, { level }], i) => (level.light_base ?? []).map(ls => {
        const part = levelParts[i], hero = ls.id === YOU, object = ls.type === C.LS_OBJECT;
        const kind = object ? 'objects' : 'monsters';
        const owner = hero ? 'hero' : (object ? objectId : monsterId)(ls.id);
        const local = owner in part.entities[kind], id = `light:${owner}`;
        const rec = { id, radius: ls.range, target: hero ? null : ref(kind, owner), ...(hero && { heroAttached: true }) };
        if (local) {
            (part.entities.lightSources ??= {})[id] = rec;
            (part.ordering.lightSources ??= []).push(id);
        } else globalEntities[id] = rec;
        return ref('lightSources', id, local ? levelId : '');
    }));
}
// FIELDS.md 8.3, 10.2: every local chain is its projection of the global
// order. Carried and migrating lights share the current level's batch.
function importLightSources(parts, bundles) {
    for (const r of parts.global.ordering.lightSources) {
        const part = refPart(r), level = part ? bundles.get(part).level : game.level;
        const { radius, target } = parts[part || 'global'].entities.lightSources[refId(r)];
        const object = objectOf(target);
        const id = target ? object ?? monsterIn(part ? level : { monsters: game.migrating_mons }, target) : YOU;
        (level.light_base ??= []).push({ next: null, x: 0, y: 0, range: radius,
            type: object ? C.LS_OBJECT : C.LS_MONSTER, id, flags: 0 });
    }
}

const objectId = o => `object:${o.o_id}`;
const monsterId = m => `monster:${m.m_id}`;
// The imported object a $ref names (the record's objects, by id).
let objectsById;
const refId = r => r?.$ref?.split('/').pop() ?? r;
const refPart = r => r.$ref.split('#')[0];
const objectOf = id => objectsById.get(refId(id)) ?? null;
// Entity IDs have a kind prefix, so Object.keys retains native list order.
// flatMap() skips the holes between rooms and subrooms.
const entityMap = (list, encode = identity) => keyed(list.flatMap(encode), record => [record.id, record]);
const artifactKey = i => (i ? modKey(artilist[i]) ?? artilist[i].name : null);
const artifactIndex = key => artilist.findIndex((_, i) => artifactKey(i) === key);
// The fields only some types have, `shape` naming those of this object's type.
function exportObjectState(o, shape) {
    const rec = shape.toWire(o);
    if (shape.historic && o.spe & C.CORPSTAT_HISTORIC) rec.historic = true;
    if (shape.tinContents) { // eat.c tin_variety(): spe 1 spinach, -1-n preparation n of a monster's meat
        const monster = o.corpsenm >= 0;
        rec.tinContents = o.spe === 1 ? 'spinach' : monster ? 'monster' : 'empty';
        rec.preparation = CODECS.tinPreparation.toWire(monster ? -1 - o.spe : -1) ?? null;
    }
    return rec;
}
function importObjectState(o, shape, rec) {
    shape.toEngine(rec, o);
    if (rec.historic) o.spe |= C.CORPSTAT_HISTORIC; // hack.h CORPSTAT_HISTORIC
    if (rec.laidByHero) o.spe = 1; // a record may name both egg flags
    if (rec.tinContents) o.spe = rec.tinContents === 'spinach' ? 1 : -1 - CODECS.tinPreparation.toEngine(rec.preparation); // 0 for none
    return o;
}
function exportObject(o, placement, timersAttached) {
    const { otyp } = o, like = objects[otyp].mod_like, shape = objectShape(otyp);
    const { broken, hazard } = CONDITIONS[like ?? otyp];
    const rec = OBJECT.toWire(o, {
        type: objectKey(otyp), placement, artifact: artifactKey(o.oartifact),
        propertiesMask: '0', timersAttached, contents: (o.cobj || []).map(objectId),
        extra: { givenName: C.ONAME(o) || null, // mkobj.c save_mtraits(): a corpse's or statue's monster
            attachedMonster: C.OMONST(o) ? exportMonster(mkobj.get_mtraits(o, true)) : null,
            ...(o.globby ? { billingWeight: mkobj.OMID(o) || null } : { associatedIdentity: CODECS.monsterId.toWire(mkobj.OMID(o)) }) },
    });
    if (!placement.level) rec.position = null; // only floor and buried placements name a level
    // FIELDS.md 7.1: preserve even bits which have no meaning for this type.
    const unmodeled = (field, value) => { if (value) (rec.unmodeledState ??= {})[field] = value; };
    function bit(field, value, applies) {
        if (!applies) unmodeled(field, value && 1);
        return applies && !!value;
    }
    rec.condition = {
        primaryDamage: mkobj.oeroded(o), secondaryDamage: mkobj.oeroded2(o), damageProof: !!o.oerodeproof,
        rechargeCount: o.recharged || 0, onIce: shape.type.const === 'corpse' && !!o.recharged,
        locked: bit('olocked', o.olocked, broken === 'broken lock'),
        broken: bit('obroken', mkobj.obroken(o), broken !== 'none'),
        hazardActive: bit('otrapped', o.opoisoned || o.otrapped, hazard !== 'none'),
    };
    unmodeled('bypass', o.bypass && 1);
    unmodeled('usecount', o.wishedfor || o.usecount);
    if (placement.kind === 'migrating') rec.wornMask = '0'; // owornmask holds the arrival code
    rec.nameSource = !rec.extra.givenName ? 'none' : o.oartifact ? 'artifact' : o.ghostly ? 'bones' : 'player';
    const spe = o.spe ?? 0;
    let state = exportObjectState(o, shape);
    // A spe that this type's fields would not give back on import is kept raw.
    if (!shape.wrapper && importObjectState({ spe: 0 }, shape, state).spe !== spe) {
        unmodeled('spe', spe);
        state = exportObjectState({ ...o, spe: 0 }, shape);
    }
    Object.assign(rec, state);
    if (shape.wrapper && !rec.wrapper) {
        rec.wrapper = CODECS.candyWrapper.toWire(1); // the first wrapper, index 0 unused
        (rec.unmodeledState ??= {}).spe = spe;
    }
    // FIELDS.md 7.1: a saddle keeps the monster that last wore it (steed.c:161 leashmon)
    if (rec.type === 'saddle' && o.leashmon && placement.kind !== 'migrating') {
        if (placement.monster && entityNumber(placement.monster.$ref) !== o.leashmon)
            unmodeled('corpsenm', o.leashmon);
        else rec.extensions = { [SADDLE_HISTORY]: { formerCarrier: `monster:${o.leashmon}` } };
    }
    if (shape.fromSink && Number(o.fromsink) !== 1) {
        rec.fromSink = false;
        unmodeled('corpsenm', o.fromsink);
    }
    // FIELDS.md 4.1.1 "Added types": `like` selects an added type's record shape
    // and defaults, which a reader cannot find from the added `type`, so the
    // fields of that shape at their defaults are left out, as the reference
    // writes them. All defaults of these type-specific fields are elidable.
    // A field without a default cannot match: toWire omits undefined values.
    if (like != null) for (const k in state)
        if (rec[k] === shape[k].default) delete rec[k];
    return rec;
}
// Rebuild objects from their records; the caller links them into their
// owners' lists.
function importObject(rec) {
    const otyp = objectByKey(rec.type), { oclass } = objects[otyp];
    const o = OBJECT.toEngine(rec, { otyp, oclass, corpsenm: oclass === mkobj.GEM_CLASS ? 0 : C.NON_PM, spe: 0, // mkobj.c:977, loadstone count
        where: PLACEMENTS.indexOf(rec.placement.kind), ocarry: null, ocontainer: null });
    if (mkobj.Is_pudding(o)) o.corpsenm = monsterByKey('gray ooze') + otyp - mkobj.GLOB_OF_GRAY_OOZE; // mkobj.c:967
    importObjectState(o, objectShape(otyp), rec);
    if (rec.placement.kind === 'migrating') ObjectMigration.toEngine(rec.placement, o);
    if (rec.artifact) o.oartifact = artifactIndex(rec.artifact);
    const c = rec.condition, raw = rec.unmodeledState;
    // the members mkobj.js oeroded() and oeroded2() read for this class
    const food = oclass === mkobj.FOOD_CLASS;
    o[food ? 'orotten' : oclass === mkobj.POTION_CLASS ? 'odiluted' : 'oeroded'] = c.primaryDamage;
    o[food ? 'norevive' : 'oeroded2'] = c.secondaryDamage;
    o.oerodeproof = c.damageProof;
    o.recharged = c.rechargeCount;
    o.olocked = raw.olocked || c.locked;
    if (rec.type === 'unicorn horn') o.degraded_horn = Number(c.broken);
    else o.obroken = raw.obroken || c.broken;
    if (c.hazardActive) o[oclass === mkobj.WEAPON_CLASS ? 'opoisoned' : 'otrapped'] = true;
    if (raw.otrapped) o.otrapped = 1;
    if (raw.spe != null) o.spe = raw.spe;
    if (raw.bypass) o.bypass = raw.bypass;
    if (raw.usecount) o[rec.type === 'corpse' ? 'wishedfor' : 'usecount'] = raw.usecount;
    if (raw.corpsenm != null) o[rec.type === 'saddle' ? 'leashmon' : 'fromsink'] = raw.corpsenm;
    const { givenName, attachedMonster, associatedIdentity, billingWeight } = rec.extra;
    if (Object.values(rec.extra).some(Boolean)) o.oextra = { oname: givenName || null, omailcmd: null,
        omonst: attachedMonster && Object.assign(importMonster(attachedMonster), { data: null }),
        omid: billingWeight || CODECS.monsterId.toEngine(associatedIdentity) };
    const saddleHistory = rec.extensions[SADDLE_HISTORY];
    if (saddleHistory) o.leashmon = entityNumber(saddleHistory.formerCarrier);
    return o;
}
const SADDLE_HISTORY = 'org.nethack.saddle-carrier-history';
// mkobj.c add_to_migration(): the destination in ox/oy, the arrival code in
// owornmask, the delivery species (M2 flags) in migr_species.
// The destination is none for species deliveries.
const ObjectMigration = fieldTable('objectPlacement', `
arrival owornmask
doNotBreak owornmask MIGR_NOBREAK
doNotScatter owornmask MIGR_NOSCATTER
toSpecies owornmask MIGR_TO_SPECIES
leftovers owornmask MIGR_LEFTOVERS
migrationTraits migr_species
destination ox,oy
migrationOrigin omigr_from_dnum,omigr_from_dlevel`);
// Each part owns both its objects and its monsters. `owned` lists the objects no monster
// carries as [objects, placement]. Visit a container before
// its contents; put every attached timer in the queue of this same owner.
function exportEntities(monsters, timers, part, owned) {
    const objects = {};
    function addList([list, placement]) {
        for (const o of list ?? []) {
            const id = objectId(o), attached = mkobj.obj_timer_list(o);
            objects[id] = exportObject(o, placement, attached.length);
            for (const timer of attached) timers.push({ timer, target: ref('objects', id, part) });
            addList([o.cobj, { kind: 'contained', container: ref('objects', id) }]);
        }
    }
    owned.forEach(addList);
    for (const m of monsters) addList([m.minvent, { kind: 'monster-inventory', monster: monsterRef(m, '') }]);
    return { objects, monsters: entityMap(monsters, exportMonster) };
}
const linkObjects = (ids, owner) => ids.map(id => Object.assign(objectOf(id), owner));

// Link records' objects into their owners: contents into containers here,
// the rest by the caller.
function importObjects(entities) {
    const records = Object.values(entities);
    for (const rec of records) objectsById.set(rec.id, importObject(rec));
    for (const rec of records) {
        const o = objectOf(rec.id);
        o.cobj = linkObjects(rec.contents, { ocontainer: o });
    }
}

// ---------------------------------------------------------------- MAP AND DISPLAY MEMORY
// FIELDS.md 8.2: one array per column, row-major over 80x21 squares; a column
// that holds only its default is left out.  Each column reads and writes one
// struct rm member of the engine's location (game.js makeLocation()).
const onTerrain = (...types) => l => types.includes(l.typ);
const orientedFeature = onTerrain(C.SDOOR, C.DOOR, C.IRONBARS, C.DRAWBRIDGE_UP, C.DRAWBRIDGE_DOWN);
const DOOR_STATES = { doorway: C.D_NODOOR, broken: C.D_BROKEN, open: C.D_ISOPEN, closed: C.D_CLOSED, locked: C.D_LOCKED };
// Boolean columns grouped by the member and terrain that give their bits
// meaning. C's five rm.flags bits are one word
// that each terrain names in part (FIELDS.md 9.8); the wall bits name dig and
// pass-wall resistance only on stone, walls, trees and bars, and other
// terrain that does not spend them on its own state keeps them as residue.
// Stairs and ladders keep none: making one assigns `ladder`, the whole word
// (mklev.c mkstairs()).  Ice made into other terrain keeps its icedpool bits.
const WALL_INFO_BITS = C.W_NONDIGGABLE | C.W_NONPASSWALL;
const noWallResidue = onTerrain(C.DRAWBRIDGE_UP, C.IRONBARS, C.DOOR, C.ALTAR, C.ICE, C.DRAWBRIDGE_DOWN, C.STAIRS, C.LADDER);
const BIT_COLUMNS = [
    ['wall_info', l => l.typ <= C.TREE || l.typ === C.IRONBARS, { wallNonDiggable: C.W_NONDIGGABLE, wallNonPassable: C.W_NONPASSWALL }],
    ['doormask', null, { doorTrapped: C.D_TRAPPED }],
    ['blessedftn', C.FOUNTAIN, { fountainBlessed: 1 }],
    ['looted', C.FOUNTAIN, { fountainLooted: C.F_LOOTED, fountainWarned: C.F_WARNED }],
    ['looted', C.SINK, { sinkLootedPudding: C.S_LPUDDING, sinkLootedDishwasher: C.S_LDWASHER, sinkLootedRing: C.S_LRING }],
    ['looted', C.TREE, { treeLooted: C.TREE_LOOTED, treeSwarmReleased: C.TREE_SWARM }],
    ['looted', C.THRONE, { throneLooted: C.T_LOOTED }],
    ['emptygrave', C.GRAVE, { graveEmpty: 1 }],
    ['disturbed', C.GRAVE, { graveDisturbed: 1 }],
    ['altarmask', C.ALTAR, { altarShrine: C.AM_SHRINE, altarSanctum: C.AM_SANCTUM }],
    ['lit', null, { 'lit': 1 }], ['waslit', null, { wasLit: 1 }], ['edge', null, { roomEdge: 1 }],
];
const ALTAR_MASKS = { unaligned: C.AM_NONE, chaotic: C.AM_CHAOTIC, neutral: C.AM_NEUTRAL, lawful: C.AM_LAWFUL };

// A column naming the bits `mask` of `member` by `values`, where `on(loc)`;
// `values` defaults to the C values of the registry enum the column is named for.
const maskColumn = (wire, member, mask, on, values = registryValues(wire)) => [wire,
    l => ((!on || on(l)) && keyOf(values, l[member] & mask)) || null,
    (l, v) => { l[member] = (l[member] & ~mask) | values[v]; }];
// [wire, read(loc), write(loc, value)] for the other columns.  A column's
// default is what an untouched square reads.  An import skips null, false and 0:
// a fresh square has them already.
const MapColumns = [
    ['terrain', l => TERRAIN[l.typ], (l, v) => { l.typ = TERRAIN.indexOf(v); }],
    ['seenDirections', l => l.seenv | 0, (l, v) => { l.seenv = v; }],
    // Residue: a staircase's direction (C keeps it in the ladder bits, which
    // no stairs field names) and wall bits the terrain leaves unnamed.
    ['terrainTransitionResidue', l => (l.typ === C.STAIRS ? l.ladder & 7 : 0)
        | (l.typ <= C.SDOOR || noWallResidue(l) ? 0 : (l.wall_info | l.icedpool) & WALL_INFO_BITS),
        (l, v) => { if (v & 7) l.ladder = v & 7; l.wall_info |= v & WALL_INFO_BITS; }],
    ['room', l => (l.roomno >= C.ROOMOFFSET ? roomMinusOffset.toWire(l.roomno) : null),
        (l, v) => { l.roomno = roomMinusOffset.toEngine(v); }],
    maskColumn('roomMembershipSearch', 'roomno', -1),
    ['orientation', l => (l.horizontal ? 'horizontal' : C.IS_WALL(l.typ) || orientedFeature(l) ? 'vertical' : null),
        (l, v) => { l.horizontal = v === 'horizontal'; }],
    ['wallMode', l => (C.IS_WALL(l.typ) || l.typ === C.SDOOR ? l.wall_info & C.WM_MASK : null),
        (l, v) => { l.wall_info = (l.wall_info & ~C.WM_MASK) | v; }],
    // a secret door has a state only when it is locked
    maskColumn('doorState', 'doormask', ~C.D_TRAPPED, l => l.typ === C.DOOR || l.typ === C.SDOOR && l.doormask & C.D_LOCKED, DOOR_STATES),
    ['ladderDirection', l => (l.typ === C.LADDER ? (l.ladder & C.LA_DOWN ? 'down' : 'up') : null),
        (l, v) => { l.ladder = v === 'down' ? C.LA_DOWN : C.LA_UP; }],
    maskColumn('iceOrigin', 'icedpool', -1, onTerrain(C.ICE)),
    maskColumn('altarAlignment', 'altarmask', C.AM_MASK, onTerrain(C.ALTAR), ALTAR_MASKS),
    maskColumn('drawbridgeDirection', 'drawbridgemask', C.DB_DIR, l => C.IS_DRAWBRIDGE(l.typ)),
    maskColumn('drawbridgeSubstrate', 'drawbridgemask', C.DB_UNDER, l => C.IS_DRAWBRIDGE(l.typ)),
    // rm.h:224 `#define arboreal_sdoor candig`: C keeps the two facts in one bit,
    // which the engine names arboreal_sdoor on a secret door and candig elsewhere.
    ...words('digDownAllowed|arborealSecretDoor').map(wire => [wire, l => !!(l.candig || l.arboreal_sdoor),
        (l, v) => { l[l.typ === C.SDOOR ? 'arboreal_sdoor' : 'candig'] = 1; }]),
    ...BIT_COLUMNS.flatMap(([member, typ, bits]) => Object.entries(bits).map(([wire, bit]) => [wire,
        l => (!typ || (typ.call ? typ(l) : l.typ === typ)) && !!(l[member] & bit),
        (l, v) => { l[member] = typeof l[member] === 'boolean' || (l[member] | 0) | bit; }])),
];
// FIELDS.md 9.8 ShopDamage: shk.js add_damage() keeps a copy of the square
// as it was (`old`); its TerrainFlagState is that copy's terrain and flag columns.
const TerrainFlagStateColumns = MapColumns.filter(([w]) => w in SHAPES.terrainFlagState.properties);
const terrainFlagState = l => keyed(TerrainFlagStateColumns, ([w, read]) => [w, read(l)]);
function terrainFlagLocation(state) {
    const location = {};
    for (const [w, , write] of TerrainFlagStateColumns) if (state[w]) write(location, state[w]);
    return location;
}
fieldTable('shopDamage', `
originalTerrain typ,old
createdMove when
repairCost cost
position place.x,place.y`);
// FIELDS.md 9.8: a bones level's bonesinfo (bones.c savebones()), and the
// #overview copy dungeon.c recalc_mapseen() makes of it; an array or a list.
const Cemetery = listOf(fieldTable('cemeteryEntry', `
who
deathReason how
deathDatetime when
position frpx,frpy
known bonesknown`));

// Squares in cell order: y outer, x inner (FIELDS.md `row-major-yx`).
function forCells(lev, fn) {
    for (let y = 0; y < C.ROWNO; y++) for (let x = 0; x < C.COLNO; x++) fn(lev.locations[x][y], x, y, y * C.COLNO + x);
}
function exportMap(lev, lastseentyp) {
    const columns = {}, memory = {};
    function addColumn(out, wire, unset, read) {
        const col = [];
        forCells(lev, (l, x, y) => col.push(read(l, x, y)));
        if (col.some(v => (v?.kind ?? v) !== unset)) out[wire] = col;
    }
    for (const [wire, read] of MapColumns) addColumn(columns, wire, read(makeLocation()), read);
    // display.c map_object(): while hallucinating a statue is drawn as a random monster
    // (disp_glyph, a drawnGlyphs entry) but remembered as a random object (glyph).
    addColumn(memory, 'rememberedGlyph', 'unexplored', l => wireGlyph(l.glyph));
    addColumn(memory, 'lastSeenTerrain', 'stone', (l, x, y) => TERRAIN[lastseentyp?.[x]?.[y] | 0]);
    return { width: C.COLNO, height: C.ROWNO, cellOrder: 'row-major-yx', columns, memory };
}
function readMapMemory(l, x, y, i, map, lastseentyp) {
    const g = map.memory.rememberedGlyph?.[i];
    l.glyph = g ? glyphNumber(g) : undefined;
    lastseentyp[x][y] = TERRAIN.indexOf(map.memory.lastSeenTerrain?.[i] ?? 'stone');
}
// Fills a fresh level's squares; returns its lastseentyp array.  The drawn
// memory is rendered later, once the level is installed (renderLevelMemories).
function importMap(lev, map) {
    const lastseentyp = Array.from({ length: C.COLNO }, () => []);
    forCells(lev, (l, x, y, i) => {
        for (const [wire, , write] of MapColumns) if (map.columns[wire]?.[i]) write(l, map.columns[wire][i]);
        readMapMemory(l, x, y, i, map, lastseentyp);
    });
    return lastseentyp;
}
function renderMemoryCell(l, x, y) {
    l.remembered_glyph = display.remembered_cell(l.glyph, x, y);
    l.invisMon = l.glyph === display.GLYPH_INVISIBLE;
}

// FIELDS.md 8.2 RememberedGlyph: cmap indices follow the registry.
const MAP_SYMBOLS = vocab('mapSymbol'), S_ARROW_TRAP = MAP_SYMBOLS.indexOf('arrow trap');
const WALL_SETS = words('main|Mines|Gehennom|Fort Ludios|Sokoban');
const ALTAR_GLYPHS = [...Object.keys(ALTAR_MASKS), null];
const GENDER = female => (female ? 'female' : 'male');
function wireGlyph(glyph) {
    const p = display.glyph_parts(glyph);
    switch (p.kind) {
    // extensions/API.md content.monsters: an added type is drawn with its `like` type's glyph
    case 'monster': return { kind: 'monster', species: monsterKey(monster_by_pmidx(p.pm)?.mod_like ?? p.pm),
        gender: GENDER(p.female), presentation: p.presentation };
    case 'object': case 'corpse': case 'statue': {
        const kind = isAppearance(p.otyp) ? 'appearance' : 'object';
        const detail = p.pm != null ? { kind: p.kind, species: monsterKey(p.pm) }
            : isGenericClass(p.otyp) ? { kind: 'object class', objectClass: OBJECT_CLASSES[p.otyp] }
              : { kind, [kind]: objectKey(p.otyp) };
        if (p.kind === 'statue') detail.gender = GENDER(p.female);
        return { kind: 'object', detail, ...(p.pile && { pileTop: true }) };
    }
    case 'cmap': {
        const trap = p.cmap >= S_ARROW_TRAP && TRAPS[p.cmap - S_ARROW_TRAP + 1];
        if (trap) return { kind: 'trap', trap };
        if (p.pm != null) return { kind: 'swallow', species: monsterKey(p.pm), symbol: MAP_SYMBOLS[p.cmap] };
        const g = { kind: 'terrain', symbol: MAP_SYMBOLS[p.cmap] };
        if (p.wallSet != null) g.wallSet = WALL_SETS[p.wallSet];
        if (ALTAR_GLYPHS[p.altar]) g.altarAlignment = ALTAR_GLYPHS[p.altar];
        return g;
    }
    default: return p;
    }
}
// A monster, corpse or statue names its species, the rest of an object its type.
function glyphNumber(g) {
    const d = g.detail ?? g;
    let parts = g; // unexplored, nothing, warning, invisible monster
    if (d.species) parts = { ...d, pm: monsterByKey(d.species), female: d.gender === 'female', pile: g.pileTop, cmap: MAP_SYMBOLS.indexOf(g.symbol) };
    else if (g.trap || g.symbol) parts = { kind: 'cmap',
        cmap: g.trap ? S_ARROW_TRAP + TRAPS.indexOf(g.trap) - 1 : MAP_SYMBOLS.indexOf(g.symbol),
        wallSet: g.wallSet ? WALL_SETS.indexOf(g.wallSet) : null,
        altar: g.symbol === 'altar' ? ALTAR_GLYPHS.indexOf(g.altarAlignment) : null }; // null: Sanctum
    else if (g.detail) parts = { kind: 'object', pile: g.pileTop,
        otyp: d.kind === 'object class' ? OBJECT_CLASSES.indexOf(d.objectClass) : objectByKey(d.object ?? d.appearance) };
    return display.glyph_from_parts(parts);
}

// ---------------------------------------------------------------- MONSTERS
// FIELDS.md 6.1 MonsterExtra: C's mextra blocks, which this engine keeps both
// as direct monster fields and under mtmp.mextra.
fieldTable('billEntry', `
objectId bo_id objectId
usedUp useup
unitPrice price
usedQuantity bquan
`);
// Members named by rule: shoproom, shoplevel, shoptype, dismiss_kops.
fieldTable('shopkeeperExtra', `
shopRoom = roomMinusOffset
shopLevel =
robbed
credit
debit
loan
shopType =
following
surcharge
dismissKops
homePosition shk.x,shk.y
doorPosition shd.x,shd.y
visitCount visitct
breakSequence break_seq
sequenceWasPeaceful seq_peaceful
occupancyRecheckPending bill_p billRecheck
customerName customer
shopkeeperName shknam
bill bill,billct counted
`);
// Members named by rule: cheapskate_count.
fieldTable('priestExtra', `
shrineRoom shroom roomMinusOffset
shrineLevel shrlevel
shrineAlignment shralign
shrinePosition shrpos.x,shrpos.y
lastIntoneMove intone_time
lastEnterMove enter_time
lastHostileMove hostile_time
lastPeacefulMove peaceful_time
cheapskateCount
`);
fieldTable('minionExtra', `
alignment min_align
renegade
`);
// FIELDS.md 9.8: a vault guard's fake corridor square (struct fakecorridor)
// keeps its terrain and the rm.flags word it had, as a TerrainFlagState.
// This engine keeps that word in the location members that name it for each
// terrain (const.js clear_flags()): doormask only on doors.
const FakeCorridor = listOf(fieldTable('fakeCorridorCell', `
position fx,fy
state ftyp,flags
`));
// Export only the constructed cells. On import keep constructedLength
// authoritative even when the array has spare entries.
FIELD_CODECS.fakeCorridor = codec(countedList(FakeCorridor).toWire, cells => [FakeCorridor.toEngine(cells)]);
fieldTable('vaultGuardExtra', `
restoreCursor fcbeg
constructedLength fcend
vaultRoom vroom
goal gdx,gdy
previousPosition ogx,ogy
homeLevel gdlevel
warningCount warncnt
dropGoldDemandCount dropgoldcnt
released gddone
witnessFlags witness
fakeCorridor fakecorr,fcend
`);
// oldAlignment is type, record and abuse, as oldalign has them.
fieldTable('bonesExtra', `
role
race

oldAlignment.* oldalign.*
...

experienceLevelAtDeath deathlevel
luck
species mnum roleSpecies
female
demigod
crowned
`);
// [wire, mextra member, also a direct monster member, knows its parent's m_id]; its table is CODECS.<wire>Extra
const EXTRAS = [['pet', 'edog', true, true], ['shopkeeper', 'eshk', true], ['priest', 'epri', true], ['minion', 'emin', true],
    ['vaultGuard', 'egd', false, true], ['bones', 'ebones', false, true]];

// A migrating monster: dog.c migrate_to_level() parks the destination in
// mux/muy and the arrival code, preferred spot and origin in mtrack[0..2].
const MonsterMigration = fieldTable('monster', `
destinationLevel mux,muy levelIdPair
arrivalMode mtrack.0.x
preferredPosition mtrack.1.x,mtrack.1.y wholeNumber
originLevel mtrack.2.x,mtrack.2.y
arrivingFromDeeperLevel mtrack.0.y bit
originWasWizardTower mtrack.0.y secondBit`);
function exportMonster(m) {
    const rec = Monster.toWire(m, {
        // m_detach() (mon.c:2808) marks a dead monster MON_DETACH until dmonsfree(): FIELDS.md placement `deleted`
        species: monsterKey(m.data.pmidx), placement: m.mstate & C.MON_DETACH ? 'deleted' : 'floor',
        inventory: (m.minvent || []).map(objectId), wielded: m.mw ? ref('objects', objectId(m.mw)) : null,
        extra: { givenName: C.MGIVENNAME(m) || null }, gearRecheckPending: !!(m.misc_worn_check & C.I_SPECIAL),
    });
    // a bones remnant keeps m_id 0 (restore.c reset_oattached_mids); FIELDS.md 3 allows monster:0 there
    rec.id = monsterId(m);
    if (m.mstate & C.MON_MIGRATING) {
        Object.assign(rec, {
            placement: m.mstate & C.MON_LIMBO ? 'limbo' : 'migrating', position: m.mx || m.my ? rec.position : null,
            believedHeroPosition: [0, 0], track: [],
        });
        // the origin is u.uz when the monster left (dog.c migrate_to_level()), never level 0
        MonsterMigration.toWire(m, rec);
        // dog.c migrate_to_level() leaves the tail's segment count in wormno
        if (m.wormno) rec.wormState = { kind: 'detached segments', segmentCount: m.wormno };
    }
    // FIELDS.md 6.1: the whole native word, with this engine's terrain-fallout bits and
    // the off-map bit a displaced monster keeps into limbo (mon.c mnearto)
    const ms = m.mstate | m.terrain_fallout;
    if (ms & ~0x1ff || ms & C.MON_OFFMAP && ms & (C.MON_MIGRATING | C.MON_LIMBO)) rec.unmodeledState = { mstate: ms };
    for (const [wire, member] of EXTRAS) {
        // dog.c free_edog() untames by clearing m.edog alone
        const e = wire === 'pet' ? m.edog : m[member] ?? m.mextra?.[member];
        if (e) rec.extra[wire] = CODECS[`${wire}Extra`].toWire(e, { parentMonster: rec.id });
    }
    return rec;
}
function importMonster(rec) {
    const mnum = monsterByKey(rec.species);
    const m = Monster.toEngine(rec, { mnum, data: monster_by_pmidx(mnum) });
    if (rec.gearRecheckPending) m.misc_worn_check |= C.I_SPECIAL;
    if (rec.placement === 'deleted') m.mstate |= C.MON_DETACH;
    if (rec.destinationLevel) {
        m.mstate |= C.MON_MIGRATING | (rec.placement === 'limbo' ? C.MON_LIMBO : 0);
        m.mtrack = Array.from({ length: C.MTSZ }, () => ({ x: 0, y: 0 }));
        MonsterMigration.toEngine(rec, m);
    }
    const ms = rec.unmodeledState.mstate;
    if (ms != null) {
        m.mstate = ms & ~C.TERRAIN_FALLOUT_MASK;
        m.terrain_fallout = ms & C.TERRAIN_FALLOUT_MASK;
    }
    const { extra } = rec;
    if (extra.givenName) (m.mextra ??= {}).mgivenname = extra.givenName;
    for (const [wire, member, direct, parent] of EXTRAS) {
        if (!extra[wire]) continue;
        const e = (m.mextra ??= {})[member] = CODECS[`${wire}Extra`].toEngine(extra[wire], parent ? { parentmid: m.m_id } : {});
        if (direct) m[member] = e;
    }
    m.minvent = linkObjects(rec.inventory, { ocarry: m });
    m.mw = objectOf(rec.wielded);
    return m;
}

// ---------------------------------------------------------------- LEVELS
// FIELDS.md 8-9: a level part holds one level's map, rooms, entities and
// orders.  The engine keeps the current level live (game.level, game.stairs,
// ...) and every other one as a do.js goto_level() store entry with the same
// members, so both are handled as such a bundle.
const SUBROOM_ID_BASE = C.MAXNROFROOMS + 1;
// A rectangle (lowX, highX, lowY, highY) over C's lx, hx, ly, hy members,
// under a group header that may prefix them (the exclusion box's nlx, ...).
const RECT = header => `${header}
lowX lx
highX hx
lowY ly
highY hy`;
// FIELDS.md 8.3 Room: C's struct mkroom (subrooms numbered past MAXNROFROOMS).
// Members named by rule: lx, hx, ly, hy.
const Room = fieldTable('room', `
${RECT('bounds.*')}

type rtype
originalType orig_rtype
lit rlit
needsFilling needfill
needsJoining needjoining
firstDoorIndex fdoor
doorCount doorct
irregular
roomNumberIndex roomnoidx_c
`);
// FIELDS.md 9.1 Trap: C's struct trap.
const TRAP_SHAPES = shapesByType('trapRecord', `
type ttyp trap
position tx,ty
seen tseen
triggeredOnce once
madeByHero madeby_u
launchPosition launch.x,launch.y
secondaryLaunchPosition launch2.x,launch2.y
noteIndex tnote
adjacentPitMask conjoined
destinationPosition teledest.x,teledest.y trapSquare
destinationLevel dst trapLevel
`);
// The last five are for some trap types only: a rolling boulder trap (two), a
// squeaky board, a pit or spiked pit, a teleportation trap.
// FIELDS.md 9.2 Engraving: C's struct engr.
const Engraving = fieldTable('engraving', `
type engr_type 1=dust|2=engraving|3=burn|4=mark|5=blood|6=headstone
position engr_x,engr_y
completionMove engr_time
actualText actualText
rememberedText rememberedText
pristineText pristineText
guardsObjects guardobjects
wipeproof nowipeout
read eread
revealed erevealed
recoverableText engr_off,actualText
`);
// FIELDS.md 9.3 Stairway: C's stairway chain (game.stairs).
const Stairway = fieldTable('stairway', `
position sx,sy
destinationLevel tolev
up
ladder isladder
traversedByHero u_traversed
`);
// FIELDS.md 3.5 ExclusionZone.
// Members named by rule: lx, hx, ly, hy.
fieldTable('exclusionZone', `
type zonetype

${RECT('rectangle.*')}`);
// goto_level()'s arrival area (updest, dndest) and the box inside it to avoid.
// Members named by rule: lx, hx, ly, hy, nlx, nhx, nly, nhy.
const ArrivalDestination = fieldTable('arrivalDestination', `
${RECT('area.*')}

${RECT('exclusionArea.* n*')}`);
// FIELDS.md 8 LevelDocument: what a level's bundle holds in the engine's shape; the rest is in
// exportLevelDocument() and importLevelDocument().  The flags are C's level.flags.
// Flags named by rule: temperature, hasShop has_shop, hasVault has_vault, hasZoo has_zoo,
// hasCourt has_court, hasMorgue has_morgue, hasBeehive has_beehive, hasBarracks has_barracks,
// hasTemple has_temple, hasSwamp has_swamp, heroMemory hero_memory, graveyard,
// sokobanRules sokoban_rules, arboreal, hasTown has_town, wizardBones wizard_bones, fumaroles,
// stormy, and in lower case noteleport, hardfloor, deathdrops, noautosearch.
const LevelPart = fieldTable('levelDocument', `
lastActiveMove omoves
regionAllocationCapacity max_regions

flags.* level.flags.*
fountainCount nfountains
sinkCount nsinks
stasisUntilMove stasis_until
noTeleport =
hardFloor =
noMagicMapping nommap
shortSightedMonsters shortsighted
maze is_maze_lev
cavernous is_cavernous_lev
corridorMaze corrmaze
randomMonsterGeneration rndmongen
deathDrops =
noAutoSearch =
...

arrival.upDestination updest
arrival.downDestination dndest
doors level.doors,level.doorindex
entities.shopDamage level.damagelist chain
entities.cemetery level.bonesinfo
heroTrack.count utcnt
heroTrack.nextIndex utpnt
heroTrack.slots utrack squares
exclusions exclusion_zones
`);

// FIELDS.md 9.7: expirationMove is absolute. A traditional save copies an
// inactive floor with the original level timestamp but ages its clouds and
// stamps them at the copy move (region.c save_regions, rest_regions).
const Rectangles = listOf(fieldTable('rectangle', RECT('*')));
const Region = fieldTable('region', `
enterMessage enterMsg nullable
leaveMessage leaveMsg nullable
heroInside heroInside
blamedOnHero herosFault
visible
damage arg
`);
// A monster of `lev` by its id or a $ref to it.
const monsterIn = (lev, r) => lev.monsters.find(m => monsterId(m) === refId(r));
// The encoder of a level's i-th region, with expiration relative to `moves`.
const exportRegion = (moves, onCurrentLevel) => (r, i) => Region.toWire(r, { id: `region:${i + 1}`, kind: 'gas cloud',
    rectangles: Rectangles.toWire(r.rects),
    attachment: r.attach2u ? { kind: 'hero' }
        : r.attach2m ? { kind: 'monster', monster: monsterRef(r.attach2m, '') } : { kind: 'none' },
    expirationMove: r.ttl < 0 ? null : String(moves + r.ttl), monstersInside: r.monsters.map(monsterId),
    displaySymbol: r.arg ? 'poison cloud' : 'cloud', extensions: {},
    // #stats capacity: the live roster's on a level left behind (save_regions())
    monsterRosterCapacity: onCurrentLevel ? r.max_monst | 0 : r.monsters.length });
// The decoder of a region record of `lev`, last active at `moves`.
const importRegion = (moves, lev) => rec => {
    const r = region.create_region(Rectangles.toEngine(rec.rectangles));
    region.mark_gas_cloud(r, rec.damage);
    r.attach2u = rec.attachment.kind === 'hero';
    r.attach2m = monsterIn(lev, rec.attachment.monster) ?? null;
    if (rec.expirationMove != null) r.ttl = Number(rec.expirationMove) - moves;
    // region.c saves IDs even for monsters that left. run_regions prunes them on the next turn.
    r.monsters = rec.monstersInside.map(id => monsterIn(lev, id) ?? { m_id: entityNumber(id) });
    r.max_monst = rec.monsterRosterCapacity ?? r.monsters.length;
    return Region.toEngine(rec, r);
};

// FIELDS.md 9.6 LongWorm: worm.js keeps a worm's segments as a chain from its
// tail (wtails[wormno]) to the helper under its head (wheads[wormno]), and
// the tail squares in the level's wormsegs list.
function importLongWorm(lev, rec) {
    const n = entityNumber(rec.id), worm = monsterIn(lev, rec.monster);
    const segs = linked(rec.segments.map(([wx, wy]) => ({ wx, wy })), 'nseg');
    // the last segment is under the head and takes no square
    (lev.wormsegs ??= []).push(...segs.slice(0, -1).map(({ wx: x, wy: y }) => ({ worm, x, y })));
    lev.wtails[n] = segs[0];
    lev.wheads[n] = segs.at(-1);
    lev.wgrowtime[n] = Number(rec.nextGrowthMove);
}

// FIELDS.md 9.10 WaterLevelState: the Planes of Water and Air keep their
// bubbles on the level (mkmaze.js lev.bubbles, each with its bm dimension and
// row masks); the box they bounce in and the bubble the hero steers are
// mkmaze.js file statics, the box one square inside wl's.
const Bubble = fieldTable('bubble', 'origin x,y\nvelocity.dx dx\nvelocity.dy dy\nwidth bm.0\nheight bm.1');
function exportWaterLevelState(lev, levelId, current) {
    if (!lev.bubbles?.length) return null;
    const bubbles = entityMap(lev.bubbles, (b, i) => Bubble.toWire(b, { id: `bubble:${i + 1}`, rows: b.bm.slice(2), extensions: {} }));
    const order = Object.keys(bubbles);
    return { kind: levelIdOf(game.water_level) === levelId ? 'water bubbles' : 'air clouds',
        bounds: { lowX: wl.xmin + 1, highX: wl.xmax - 1, lowY: wl.ymin + 1, highY: wl.ymax - 1 },
        bubbles, order, heroSteeringBubble: current ? order[lev.bubbles.indexOf(statics.hero_bubble)] ?? null : null };
}
function importWaterLevelState(w) {
    const bubbles = w.order.map(id => Bubble.toEngine(w.bubbles[id], { bm: [0, 0, ...w.bubbles[id].rows], cons: [] }));
    const b = w.bounds;
    Object.assign(wl, { xmin: b.lowX - 1, xmax: b.highX + 1, ymin: b.lowY - 1, ymax: b.highY + 1 });
    if (w.heroSteeringBubble) statics.hero_bubble = bubbles[w.order.indexOf(w.heroSteeringBubble)]; // only the current level's
    return bubbles;
}

function levelAddress(levelId) {
    const ledger = entityNumber(levelId), { dnum, dlevel } = ledgerLevel(ledger), d = game.dungeons[dnum];
    return { levelId, dungeon: d.dname, depth: d.depth_start + dlevel - 1, ledger };
}

// Engine floor arrays keep the top object of each pile last.
function exportPiles(objects) {
    const piles = [];
    for (const o of objects.toReversed())
        (piles[o.oy * C.COLNO + o.ox] ??= { at: [o.ox, o.oy], objects: [] }).objects.push(objectId(o));
    return piles.filter(Boolean);
}

// The live level's members of game, named as in a goto_level() store entry.
const LIVE_LEVEL = words('_utrack|_utcnt|_utpnt|level|stairs|updest|dndest|lastseentyp|exclusion_zones|regions|max_regions|billobjs')
    .map(member => [member.replace(/^_/, ''), member]);
// do.js keys stored levels "dnum:dlevel".
const levelStoreKey = dlev => `${dlev.dnum}:${dlev.dlevel}`;
function installLevelBundle(bundle) {
    for (const [k, member] of LIVE_LEVEL) game[member] = bundle[k];
}

function exportLevelDocument(b, levelId, timers) {
    const lev = b.level, current = lev === game.level;
    const floor = mkobj.fobj(lev), buried = lev.buriedobjlist ?? [];
    // every bundle has omoves: levelBundles(), do.js goto_level(), importLevelDocument()
    const regions = b.regions ?? [];
    const roomList = lev.rooms.slice(0, lev.nroom);
    // The numbers between the last room and the first subroom name none, and entityMap() skips them.
    lev.subrooms?.slice(0, lev.nsubroom).forEach((r, i) => { roomList[SUBROOM_ID_BASE + i] = r; });
    const rooms = entityMap(roomList, (r, i) => Room.toWire({ roomnoidx_c: r.roomnoidx, ...r }, { id: `room:${i}`,
        ...(r.needfill === C.FILL_LVFLAGS && { fillingMode: 'level flags only' }),
        subrooms: r.sbrooms.map(sr => `room:${roomList.indexOf(sr)}`),
        resident: monsterRef(r.resident, '') }));
    for (const timer of lev.level_timers ?? [])
        timers.push({ timer, target: { level: levelId, position: [timer.where >>> 16, timer.where & 0xffff] } });
    const entities = {
        ...exportEntities(lev.monsters.toReversed(), timers, levelId,
            [[floor, { kind: 'floor', level: levelId }], [buried, { kind: 'buried', level: levelId }]]),
        traps: entityMap(lev.traps.toReversed(), t => TRAP_SHAPES[TRAPS[t.ttyp]].toWire(t, { id: `trap:${t.tx}:${t.ty}` })),
        engravings: entityMap(lev.engravings ?? [], e => Engraving.toWire(e, { id: `engraving:${e.engr_x}:${e.engr_y}` })),
        stairs: entityMap(as_chain(b.stairs), s => Stairway.toWire(s, { id: `stair:${s.sx}:${s.sy}` })),
        regions: entityMap(regions, exportRegion(b.regionMoves ?? b.omoves, current)),
        worms: entityMap(lev.monsters.filter(m => lev.wheads?.[m.wormno]).sort((a, b) => a.wormno - b.wormno), m => ({ id: `worm:${m.wormno}`, monster: monsterRef(m, ''),
            segments: as_chain(lev.wtails[m.wormno], 'nseg').map(s => [s.wx, s.wy]), nextGrowthMove: String(lev.wgrowtime[m.wormno] | 0) })),
    };
    // LevelPart's rows fill the empty members.
    return LevelPart.toWire({ ...b, max_regions: current ? b.max_regions : regions.length }, {
        ...partReference(levelId, 'level'), schemaVersion: 1, ruleset: RULESET, levelId,
        identity: levelAddress(levelId), lastActiveMove: '', regionAllocationCapacity: 0, flags: {}, arrival: {},
        map: exportMap(lev, b.lastseentyp), doors: [],
        rooms, roomOrder: Object.keys(rooms), entities,
        ordering: { floorObjects: floor.map(objectId), buriedObjects: buried.map(objectId), piles: exportPiles(lev.objects),
            ...keyed(words('monsters|traps|engravings|stairs|regions|worms'), k => [k, Object.keys(entities[k])]) },
        // track.c UTSZ, whose ring initrack() fills before the first turn
        heroTrack: { capacity: 100 }, exclusions: [],
        waterLevel: exportWaterLevelState(lev, levelId, current),
        specialState: { kind: 'none', data: {} },
        extensions: exportMapDescriptionsExtension(lev),
    });
}
function importLevelDocument(part) {
    const lev = new GameMap();
    const lastseentyp = importMap(lev, part.map);
    if (part.waterLevel) lev.bubbles = importWaterLevelState(part.waterLevel);
    const descriptions = part.extensions[MAP_DESCRIPTIONS_EXTENSION]?.descriptions;
    if (descriptions) lev.mapDescriptions = keyed(descriptions, ({ position, ...d }) => [`${position}`, d]);
    const ent = part.entities, ord = part.ordering;
    const readOrder = (kind, decode) => ord[kind].map(id => decode(ent[kind][id]));
    importObjects(ent.objects);
    // Floor objects: the array keeps C's per-square pile order (top last),
    // fobj order rides on the placement stamps.
    ord.floorObjects.forEach((id, i, floor) => { objectOf(id).fobj_seq = floor.length - i; });
    // FIELDS.md 8.4 already orders the piles by y, then x.
    lev.objects = ord.piles.flatMap(pile => pile.objects.map(objectOf).reverse());
    lev.buriedobjlist = ord.buriedObjects.map(objectOf);
    lev.monsters = readOrder('monsters', importMonster).reverse();
    lev.pending_terrain_effects = lev.monsters.reduce((bits, m) => bits | m.terrain_fallout, 0);
    lev.subrooms = [];
    const rooms = new Map(part.roomOrder.map(id => [id, Room.toEngine(part.rooms[id], { roomnoidx: entityNumber(id) })]));
    for (const [id, r] of rooms) {
        const rec = part.rooms[id];
        if (rec.fillingMode === 'level flags only') r.needfill = C.FILL_LVFLAGS;
        // Room ids past MAXNROFROOMS name subrooms.  roomOrder is the order of each list (FIELDS.md 8).
        (r.roomnoidx > C.MAXNROFROOMS ? lev.subrooms : lev.rooms).push(r);
        r.sbrooms = rec.subrooms.map(sid => rooms.get(sid));
        r.nsubrooms = r.sbrooms.length;
        if (rec.resident) r.resident = monsterIn(lev, rec.resident);
    }
    lev.nroom = lev.rooms.length;
    lev.nsubroom = lev.subrooms.length;
    lev.rooms.push({ hx: -1 });
    readOrder('worms', rec => importLongWorm(worm_state(lev), rec));
    lev.traps = readOrder('traps', rec => TRAP_SHAPES[rec.type].toEngine(rec, { launch: { x: 0, y: 0 } })).reverse();
    lev.engravings = readOrder('engravings', rec => Engraving.toEngine(rec,
        { engr_off: rec.recoverableText ? rec.recoverableText.length - rec.actualText.length : 0 }));
    const bundle = LevelPart.toEngine(part, {
        level: lev, stairs: linkedHead(readOrder('stairs', Stairway.toEngine)), lastseentyp, billobjs: [],
    });
    bundle.regionMoves = bundle.omoves;
    bundle.regions = readOrder('regions', importRegion(bundle.omoves, lev));
    bundle.max_regions ??= ord.regions.length;
    return bundle;
}

// ---------------------------------------------------------------- Dungeon
// FIELDS.md 11.1 DungeonState: dungeon.c's dungeons[], branches and special
// level chain, as this engine keeps them on game.
// Members named by rule: ledger_start, depth_start, maze_like, rogue_like.
const Dungeon = fieldTable('dungeonRecord', `
displayName dname
prototype proto
bonesKey boneid
fillLevel fill_lvl
themedRooms themerms
entryLevelNumber entry_lev
reachedLevelNumber dunlev_ureached
levelCount num_dunlevs
ledgerStart
depthStart

* flags.*
alignment align alignmentMask
hellish
mazeLike
rogueLike
unconnected
`);
// Members named by rule: maze_like, rogue_like.
const SpecialLevelAssignment = fieldTable('specialLevelAssignment', `
level dlevel
key proto
bonesKey boneid
variantCount rndlevs
alignment flags.align alignmentMask

flags.* flags.*
town
hellish
mazeLike
rogueLike
`);
const Branch = fieldTable('branchRecord', `
endpointA end1
endpointB end2
type
endOrientation end1_up false=endpoint B upward|true=endpoint A upward
`);
// dungeon.c's named levels (svd.*_level), { 0, 0 } when the game has none.
// asmodeus, baalzebub, juiblex, knox, medusa, oracle, orcus, sanctum and valley have no row of
// their own.  Members: air_level, asmodeus_level, astral_level, baalzebub_level, bigroom_level,
// stronghold_level, earth_level, portal_level, fire_level, juiblex_level, knox_level, medusa_level,
// oracle_level, orcus_level, rogue_level, sanctum_level, valley_level, water_level, wiz1_level,
// wiz2_level, wiz3_level, mineend_level, sokoend_level, qstart_level, qlocate_level, nemesis_level.
// minesDungeon, questDungeon, sokobanDungeon, tutorialDungeon, towerDungeon name the dungeons
// game.mines_dnum, quest_dnum, sokoban_dnum, tutorial_dnum, tower_dnum. An import leaves these alone.
const DUNGEON_PLACES = fieldTable('dungeonState', `
*Dungeon *_dnum dungeonName
mines
quest
sokoban
tutorial
tower

levelAnchors.* *_level
airPlane air
astralPlane astral
bigRoom =
castle stronghold
earthPlane earth
fakeWizardPortal portal
firePlane fire
rogueLevel rogue
waterPlane water
wizardTower1 wiz1
wizardTower2 wiz2
wizardTower3 wiz3
minesEnd mineend
sokobanEnd sokoend
questHome qstart
questLocate qlocate
questGoal nemesis
...

invocationPosition inv_pos travelTarget
`);

const branchId = b => `branch:${b.id}`;
// Chain records in list order through their `link` members.
const linked = (list, link = 'next') => {
    list.forEach((x, i) => { x[link] = list[i + 1] ?? null; });
    return list;
};
const linkedHead = (list, link) => linked(list, link)[0] ?? null;


// mklev.js keeps the loaded themerms script's shuffled `align` per dungeon.
const THEME_ALIGNS = keyOfValue({ lawful: 'law', neutral: 'neutral', chaotic: 'chaos' });
function exportDungeonState(levelIds, levelOverview) {
    const visited = Object.keys(game.level_info ?? {}).filter(n => game.level_info[n]?.flags & C.VISITED).map(n => `level:${n}`);
    const ids = new Set([...levelIds, ...Object.keys(levelOverview), ...visited]);
    const branches = entityMap(game.branches, b => Branch.toWire(b, { id: branchId(b) }));
    const specialLevels = keyed(game.sp_levchn, (sp, i) => [`special:${i + 1}`, SpecialLevelAssignment.toWire(sp)]);
    return {
        dungeons: keyed(game.dungeons, (d, i) => [d.dname, Dungeon.toWire(d,
            { themedRoomsAlignmentOrder: game._luathemes_loaded?.[i]?.map?.(THEME_ALIGNS.toWire) ?? null })]),
        branches, branchOrder: Object.keys(branches),
        specialLevels, specialLevelOrder: Object.keys(specialLevels),
        generatedLevels: keyed([...ids], id => [id, { level: id, address: levelAddress(id), visited: visited.includes(id),
            partExists: levelIds.includes(id), annotation: levelOverview[id]?.customName ?? null }]),
        mainDungeon: game.dungeons[0].dname,

        ...DUNGEON_PLACES.toWire(game), // mklev.c place_invocation(): inv_pos.x is at least 7 once set
        planeBubbleTraversal: statics.mb_up ? 'forward' : 'reverse',
    };
}
function importDungeonState(d) {
    game.level_info = [];
    for (const r of Object.values(d.generatedLevels))
        game.level_info[r.address.ledger] = { flags: r.visited ? C.VISITED : 0 };
    // FIELDS.md 11.1: a dungeon's map key is its ruleset key, the engine's dname.
    game._luathemes_loaded = {};
    game.dungeons.forEach((dg, i) => {
        const rec = d.dungeons[dg.dname];
        Dungeon.toEngine(rec, dg);
        if (rec.themedRoomsAlignmentOrder) game._luathemes_loaded[i] = rec.themedRoomsAlignmentOrder.map(THEME_ALIGNS.toEngine);
    });
    // The launch's init_dungeons() left both as arrays.
    game.branches = linked(d.branchOrder.map(id => Branch.toEngine(d.branches[id], { id: entityNumber(id) })));
    // flags comes from the required alignment (flags.align); withDefaults() fills the other flags.
    game.sp_levchn = linked(d.specialLevelOrder.map(id => SpecialLevelAssignment.toEngine(d.specialLevels[id])));
    DUNGEON_PLACES.toEngine(d, game);
    if (!d.invocationPosition) game.inv_pos = null;
    statics.mb_up = d.planeBubbleTraversal === 'forward';
    game._full_dungeon = null; // the launch's dungeon model (allmain.js); readers fall back to the members above
}

// ---------------------------------------------------------------- KNOWLEDGE, PROGRESS, OVERLAYS
// FIELDS.md 11.2-11.4: what the hero knows of object types and levels, game
// progress, and the per-game object table (shuffled appearances).

// objectDirection: "none", the wand/spellbook zap kinds, then the strike kinds.
const DIRECTIONS = vocab('objectDirection'), ZAPS = DIRECTIONS.slice(1, 5), STRIKES = ['none', ...DIRECTIONS.slice(5)];
const OBJECT_KNOWLEDGE = fieldTable('objectTypeKnowledge', `
userName oc_uname
nameKnown oc_name_known
encountered oc_encountered

sellPrice*Seen oc_sell_*seen priceSeen
Minimum min,max,min
Maximum min,max,max

buyPrice*Seen oc_buy_*seen priceSeen
Minimum min,max,min
Maximum min,max,max
`);
// Members named by rule: shoptype, notreachable, knownbones, bigroom, roguelevel, and of flags
// without a row oracle, castle, valley, ludios, questing, questSummons quest_summons,
// vibratingSquare vibrating_square.
const LevelMemory = fieldTable('levelMemory', `
level lev

features.* feat.*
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
shopType = overviewShopType
altarAlignment msalign
temples ntemple

flags.* flags.*
notReachable =
forgotten forgot
knownBones =
sokobanSolved sokosolved
bigRoom =
castleTuneKnown castletune
sanctum msanctum
rogueLevel =
...
`);
// Fields named by rule: exists, found, gift, wish, named, bones, and viadip in lower case.
const ArtifactState = fieldTable('artifactState', `
viaDip =
levelDefined lvldef
randomlyGenerated rndm
...
`);
const Fruits = listOf(fieldTable('fruitDefinition', 'id fid fruitId\nname fname'));
// Fields named by rule: born, died, seenClose seen_close, photographed.
const VITALS = fieldTable('monsterVitality', `
genocided mvflags
extinct mvflags G_EXTINCT
...
`);
const isZappable = o => [mkobj.SPBOOK_CLASS, mkobj.WAND_CLASS].includes(o.oclass);
const isAppearance = i => !objects[i].name && i >= mkobj.MAXOCLASSES;
// WEAPON_ODIR lists the weapons and the tools that strike; an iron ball or chain whacks.
function directionBehavior(o) {
    if (isZappable(o)) return ZAPS[o.dir | 0];
    const i = o.mod_like ?? o.otyp;
    return STRIKES[i >= mkobj.MAXOCLASSES && [mkobj.BALL_CLASS, mkobj.CHAIN_CLASS].includes(o.oclass) ? 4 : WEAPON_ODIR[i] | 0];
}
// FIELDS.md 11.2, 11.4: spare appearances have no knowledge or generation
// probability. Ordinary and module types share a key in both tables.
function exportObjectTypes() {
    const objectDefinitions = {}, appearanceDefinitions = {}, objectTypeKnowledge = {};
    objects.forEach((o, i) => {
        const key = objectKey(i), generic = isGenericClass(i);
        // objects.h draws the generic rows gray and the strange object black
        const def = { color: CODECS.color.toWire(generic ? 7 : o.oc_color), material: C.materialnm[o.material | 0] };
        if (o.oc_tough) def.tough = true;
        const descr = generic ? key.replace('generic ', '') : o_init.OBJ_DESCR(i);
        if (descr != null) def.unidentifiedDescription = descr;
        if (o.oc_descr_idx !== i) def.descriptionSource = objectKey(o.oc_descr_idx);
        if (isAppearance(i)) {
            appearanceDefinitions[key] = def;
            return;
        }
        objectDefinitions[key] = def;
        def.generationProbability = o.oc_prob | 0;
        def.directionBehavior = directionBehavior(o);
        const rec = objectTypeKnowledge[key] = OBJECT_KNOWLEDGE.toWire(o);
        if (generic) rec.nameKnown = false;
    });
    const fruits = Fruits.toWire(as_chain(game.ffruit, 'nextf'));
    return { objectTypeKnowledge, staticOverlays: { fruits, objectDefinitions, appearanceDefinitions } };
}

function importObjectTypes(so, objectTypeKnowledge) {
    for (const [key, def] of Object.entries({ ...so.objectDefinitions, ...so.appearanceDefinitions })) {
        const i = objectByKey(key), o = objects[i];
        o.oc_descr_idx = def.descriptionSource ? objectByKey(def.descriptionSource) : i;
        if (i >= mkobj.MAXOCLASSES) o.oc_color = CODECS.color.toEngine(def.color);
        o.material = C.materialnm.indexOf(def.material);
        o.oc_tough = +def.tough;
        if (def.generationProbability !== undefined) o.oc_prob = def.generationProbability;
        if (isZappable(o) && def.directionBehavior !== 'none') // some records name no direction, keep the native one
            o.dir = Math.max(0, ZAPS.indexOf(def.directionBehavior));
        const rec = objectTypeKnowledge[key];
        if (rec && !isGenericClass(i)) OBJECT_KNOWLEDGE.toEngine(rec, o);
    }
    game.ffruit = linkedHead(Fruits.toEngine(so.fruits), 'nextf');
}

const isGenericClass = i => i > 0 && i < mkobj.MAXOCLASSES; // the generic entries of objects[]
function exportKnowledgeState(objectTypeKnowledge) {
    // The engine's #overview keeps a level's annotation and known branch
    // apart from mapseenchn, in game._level_annotations and game._mapseen.
    const levelOverview = keyed(game.mapseenchn, ms => {
        const id = levelIdOf(ms.lev), key = levelStoreKey(ms.lev), br = game._mapseen?.[key]?.br;
        return [id, LevelMemory.toWire(ms, { customName: game._level_annotations?.[key] || null,
            knownBranch: br ? branchId(br) : null,
            // FIELDS.md 11.2: the level's cemetery until recalc_mapseen() copies it,
            // which goto_level() does before leaving, so only the current level's
            finalRestingPlaces: Cemetery.toWire(ms.final_resting_place ?? (id === levelIdOf(game.u.uz) && game.level.bonesinfo)),
            rooms: ms.msrooms.flatMap((r, n) => (r.seen || r.untended
                ? [{ room: `room:${n}`, seen: !!r.seen, untended: !!r.untended }] : [])) })];
    });
    return {
        objectDiscoveries: FIELD_CODECS.objectDiscoveries.toWire(o_init.disco_view()),
        objectTypeKnowledge, levelOverview,
        eggKnowledge: FIELD_CODECS.eggKnowledge.toWire(game.mvitals),
    };
}

function importKnowledgeState(k) {
    o_init.disco_commit(FIELD_CODECS.objectDiscoveries.toEngine(k.objectDiscoveries));
    FIELD_CODECS.eggKnowledge.toEngine(k.eggKnowledge, game.mvitals);
    // dungeon.c init_mapseen() keeps the chain sorted by dungeon, then level.
    game._level_annotations = {}; game._mapseen = {};
    game.mapseenchn = linked(Object.values(k.levelOverview).sort((a, b) => entityNumber(a.level) - entityNumber(b.level)).map(rec => {
        // toEngine() makes feat and flags: the schema requires features (and each count) and flags,
        // and withDefaults() fills every flag
        // msrooms[] has as many slots as C's rooms[] (dungeon.h), subrooms included
        const ms = LevelMemory.toEngine(rec, { br: null, custom: null, msrooms: new_msrooms() });
        const key = levelStoreKey(ms.lev);
        if (rec.customName) game._level_annotations[key] = rec.customName;
        if (rec.knownBranch) game._mapseen[key] = { msrooms: {}, br: game.branches.find(b => branchId(b) === rec.knownBranch) };
        for (const r of rec.rooms) Object.assign(ms.msrooms[entityNumber(r.room)], { seen: +r.seen, untended: +r.untended });
        ms.final_resting_place = linkedHead(Cemetery.toEngine(rec.finalRestingPlaces));
        return ms;
    }));
}

// end.c's killer: the immediate attribution and, after it, the delayed chain
// (newest first) that Sick/Stoned/Slimed deaths consult.
const ImmediateKiller = fieldTable('immediateKiller', 'format\nname');
fieldTable('delayedKiller', 'format\nname\nproperty id');

// FIELDS.md QuestState: quest.c's svq.quest_status, under its C names, and the rest of ProgressState.
// Members named by rule: met_leader, met_nemesis, touched_artifact, offered_artifact.
const ProgressState = fieldTable('progressState', `
quest.* quest_status.*
firstHomeReached first_start
metLeader
readinessRejections not_ready
leaderAngry pissed_off
questAssigned got_quest
leaderKilled killed_leader
firstLocateReached first_locate
metIntermediary met_intermed
finalQuestAssigned got_final
goalVisits made_goal
metNemesis
nemesisKilled killed_nemesis
fightingNemesis in_battle
cheatingDetected cheater
touchedArtifact
offeredArtifact
receivedThanks got_thanks
leaderDead leader_is_dead
leader leader_m_id monsterId

quest.* *
leaderGender quest_ldrgend
nemesisGender quest_nemgend
deityGender quest_status.godgend

delayedKillers killer.next chain
monsterVitality mvitals
`);

function exportProgressState() {
    const { ldrgend, nemgend } = QUEST_ROLE_DATA[roles[game.initrole].filecode];
    const godgend = +(align_gtitle(game.initrole, game.u.ualignbase[1]) === 'goddess');
    return ProgressState.toWire({ quest_ldrgend: ldrgend, quest_nemgend: nemgend, ...game, quest_status: { godgend, ...game.quest_status } }, {
        quest: {},
        artifacts: keyed(artilist.slice(1, -1), (_, i) => [artifactKey(i + 1), ArtifactState.toWire(game.artiinfo?.[i + 1])]),
        artifactDiscoveryOrder: (game.artidisco ?? []).filter(Boolean).map(artifactKey),
        monsterVitality: {},
        castleTune: game.tune.join('').replace('\0', ''),
        remainingOracles: game.oracles?.loc.slice(0, game.oracles.cnt).map(Oracle.toWire) ?? [],
        immediateKiller: game.killer?.name ? ImmediateKiller.toWire(game.killer) : null,
    });
}

function importProgressState(p) {
    game.killer = ImmediateKiller.toEngine(p.immediateKiller, { name: '', format: 0, id: 0 });
    ProgressState.toEngine(p, game);
    restore_artifacts({
        artiexist: artilist.map((_, i) => ArtifactState.toEngine(p.artifacts[artifactKey(i)])),
        artidisco: p.artifactDiscoveryOrder.map(artifactIndex),
    });
    game.tune = [...p.castleTune, '\0'];
    const loc = p.remainingOracles.map(Oracle.toEngine);
    game.oracles = loc.length ? { cnt: loc.length, loc } : null;
}

// rumors.c oracle_loc[0 .. oracle_cnt) holds file offsets, loaded by the
// first outoracle(); FIELDS.md names the file's entries "scornful oracle"
// (entry 0) and "oracle 1".."oracle 20".
const Oracle = keyOfValue(keyed(oracle_offsets(), (offset, i) => [i ? `oracle ${i}` : 'scornful oracle', offset]));

// ---------------------------------------------------------------- PRESENTATION
// FIELDS.md section 14 "Presentation and the top line": the message window,
// symbol set and drawn monsters, so an import shows the exporter's screen.
// What square (x, y) shows where that differs from its remembered glyph, else null.
function drawnGlyph(x, y, l) {
    let number = l.disp_glyph;
    if (number == null && !l.disp_unexplored)
        number = C.u_at(x, y) ? display.hero_or_steed_glyph() : l.glyph;
    return number === l.glyph ? null : wireGlyph(number);
}
const TTY_STATE = 'org.nethack.tty-session-state';
// cmd.c: a bad prefix follower leaves the movement attempt armed.
// Travel can consume it without clearing forcefight, and damage can
// clear context.run without consuming a rush.
const TTY_INPUT = fieldTable(null, `
travelMode iflags.getloc_travelmode boolean
dismissMore _dismissMore integer
attempt domove_attempting integer
`);
function exportPresentation() {
    const ring = display.msghist(), { gold, glib } = game._statusHold ?? {}, hl = tempHL();
    // Only the set entries are written.
    const tty = TTY_INPUT.toWire(game, {
        // switch_symbols() can display the primary set until the hero leaves Rogue.
        primarySymbols: C.Is_rogue_level() && game._rogueSet === false,
        // Combination ^P opens the full history a key earlier just at the wrap
        // (topl.c compares maxcol with maxrow - 1 without wrapping). Once full,
        // the chronological list no longer tells us when that happens next.
        recallWrapIn: ring.data.length === ring.rows && ring.maxrow !== 1 && ring.rows - ring.maxrow,
        glib,
        // wintty.c shrink_enc(0) can leave one blank even after the line fits.
        capSpace: game._ttyStatus?.capVal === ' ' && !game._ttyStatus.enc_shrinklvl,
        hilites: hl?.length && hl });
    for (const k in tty) if (!tty[k]) delete tty[k];
    if (gold != null && gold !== shk.money_cnt_invent()) tty.statusGold = gold;
    const drawnGlyphs = [], shown = game._pending_message;
    forCells(game.level, (l, x, y) => { const glyph = x && drawnGlyph(x, y, l); if (glyph) drawnGlyphs.push({ x, y, glyph }); });

    return VIEW_OPTIONS.toWire(game, { ...partReference('presentation'), schemaVersion: 1,
        ...(Object.keys(tty).length && { extensions: { [TTY_STATE]: tty } }),
        terminal: { columns: 80, rows: 24 },
        messageWindow: { stagedMessages: game._toplines ? [game._toplines] : [], ...(shown && {
            // putmixed() can draw a glyph here, but ^P replays the same raw byte
            // without the graphics shift. Only the history keeps those bytes.
            currentMessages: [display.topl_screen_lines()
                .map((_, y) => game.nhDisplay.grid[y].map(cell => cell.ch).join('').trimEnd()).join('\n')],
            // TOPLINE_NEED_MORE: a ^P recall (_toplin) or the line pline() left (_toplinSoft)
            requiresAcknowledgement: game._toplin === 1 || game._toplinSoft === shown }) },
        drawnGlyphs,
        // The status line's T: while it lags behind moves (botl.c timebot() skipped
        // after a run's last step), else null.
        statusTimeShown: game.flags.time && game._currMoves !== game.moves ? String(game._currMoves) : null,
        // The lists of displayOptions, the rest are VIEW_OPTIONS rows: the cond_xxx choices (botl.c condtests[])
        // and the MENUCOLOR rules, which coloratt.c keeps newest first.
        displayOptions: { statusConditions: condtests.filter(c => c.enabled).map(c => c.useroption),
            menuColorRules: (game.menucolors ?? []).map(m => ({ pattern: m.origstr,
                colorSpec: CODECS.colorName.toWire(m.color) + (m.attr ? `&${CODECS.attribute.toWire(m.attr)}` : '') })).reverse() } });
}
// FIELDS.md section 14 DisplayOptionsPresentation / MapWindowPresentation:
// options the 'O' menu can change after the rc file set them.
// Members named by rule: customcolors, customsymbols, hitpointbar.
const VIEW_OPTIONS = fieldTable('presentationDocument', `
displayOptions.* * symsetName
primarySymbolSet symset
rogueSymbolSet roguesymset
boulderCodePoint symoverride.S_boulder codePoint

displayOptions.* flags.*
useInverse ??true
customColors =??true
customSymbols =??true
hitPointBar =
menuOverlay ??true
useMenuColor menucolors
topScoresWindow toptenwin

displayOptions.* iflags.*
useColor
statusLines wc2_statuslines??2 2=two|3=three
statusHighlightTurns hilite_delta
persistentInventory perm_invent
persistentInventoryMode perminv_mode??0 0=none|1=all except gold|2=full including gold|5=all except gold with unused letters|6=full including gold with unused letters|8=items in use
menuHeadingColor menu_headings.color??8 colorName
menuHeadingAttribute menu_headings.attr??7 attribute
menuObjectSymbols menuobjsyms??4

mapWindow.* flags.*
highlightPets hilite_pet
highlightObjectPiles hilite_pile

mapWindow.* iflags.*
useLocationMenus getloc_usemenu
coordinateDisplay getpos_coords??"n" letters=nmcfs
locationFilter getloc_filter
skipSimilarTerrain getloc_moveskip
petHighlightAttribute wc2_petattr attribute
`);
// Draws a drawnGlyphs entry over what docrt() drew on its square.
function showDrawnGlyph(l, x, y, glyph) {
    const { kind, symbol } = glyph, hero = C.u_at(x, y);
    // A monster entry where the hero or a monster stands: docrt already drew it (its own
    // glyph is the remembered one) unless hallucinating; where none stands it is the
    // hallucinated statue (C's gbuf shows the random monster without a monster on the
    // square, display.c map_object()).
    const monster = kind === 'monster', stands = monster && (hero || display.m_at(x, y)), halluc = monster && display.Hallucination_u() && !hero;
    if ((monster || kind === 'object') && display.reflectionSource(x, y)) display.paintReflectionGlyph(x, y, glyphNumber(glyph));
    else if (kind === 'unexplored') {
        if (l.disp_ch !== ' ') display.show_glyph_cell(x, y, ' ');
    } else if (halluc || !stands) {
        const { disp_attr } = l;
        // a beam or an explosion has no remembered image, docrt()'s square stays
        display.draw_glyph(x, y, glyphNumber(glyph));
        if (halluc) l.disp_attr = disp_attr;
        if (symbol?.endsWith('cloud')) l.disp_region = symbol === 'poison cloud' ? 'poison' : 'vapor';
        if (!halluc) l.disp_warning = kind === 'warning';
        else if (stands) l.disp_monster = true;
        else l.disp_hstatue = true;
    }
}
// A light can move without an immediate vision update. Reconstructing
// vision after a load must not give the hero new map knowledge.
function importPresentation(drawnGlyphs, map) {
    const drawn = drawnGlyphs && new Map(drawnGlyphs.map(d => [d.y * C.COLNO + d.x, d.glyph]));
    const { lastseentyp, level } = game;
    forCells(level, (l, x, y, i) => {
        const before = l.glyph, terrain = lastseentyp[x][y];
        l.seenv = map.columns.seenDirections?.[i] ?? 0;
        l.waslit = map.columns.wasLit?.[i] | 0;
        readMapMemory(l, x, y, i, map, lastseentyp);
        if (before !== l.glyph) {
            renderMemoryCell(l, x, y);
            // A redraw can spot a shop repair the hero hasn't seen yet.
            // Leave it for newsym when the next sight calculation reaches it.
            if (lastseentyp[x][y] !== terrain)
                game.viz_array[y][x] &= ~(C.IN_SIGHT | C.COULD_SEE);
        }
        if (!x || !drawn) return;
        const glyph = drawn.get(i);
        if (glyph) return showDrawnGlyph(l, x, y, glyph);
        // A level without hero memory keeps what docrt() drew: earlier records did not list its terrain.
        if (before === l.glyph && (!level.flags.hero_memory || !drawnGlyph(x, y, l))) return;
        if (l.remembered_glyph) {
            display.draw_remembered_cell(x, y, l.remembered_glyph);
            l.disp_trap = map.memory.rememberedGlyph[i].kind === 'trap';
        } else display.show_glyph_cell(x, y, null);
    });
}

// ---------------------------------------------------------------- IMPORT ENTRY
// applyLivesnap() and its helpers: default expansion, message history, boot options.

// FIELDS.md 1 "Default elision": a canonical record leaves out each field
// equal to its schema default (x-livesnap-default), and a reader expands
// them.  A value may match any arm of a oneOf/anyOf; the arms whose `const`
// members it contradicts are skipped, and no two arms default a field
// differently.
function expandDefaults(v, node = {}) {
    if (!v || typeof v !== 'object') return v;
    const all = schemaArms(node);
    if (Array.isArray(v)) return v.map(x => expandDefaults(x, all.find(a => a.items)?.items));
    const arms = all.filter(a => !Object.entries(a.properties ?? {}).some(([k, p]) => 'const' in p && k in v && p.const !== v[k]));
    const props = Object.assign({}, ...arms.map(a => a.properties).reverse());
    const extra = arms.find(a => typeof a.additionalProperties === 'object')?.additionalProperties;
    const out = {};
    for (const [k, p] of Object.entries(props)) if (!(k in v) && p['x-livesnap-default']) out[k] = structuredClone(p.default);
    // A value with no schema node comes back as an equal copy.
    for (const [k, x] of Object.entries(v)) out[k] = expandDefaults(x, props[k] ?? extra);
    return out;
}
export const withDefaults = record => ({ ...record, game: expandDefaults(record.game, SHAPES.bundle) });

// ---------------------------------------------------------------- Hero
// FIELDS.md 5.1 Hero (Hero table above) plus equipment, properties, skills,
// spells and the repeat queue (12.1 repeatCommand).
// The worn and wielded objects, C's uwep, uarm, ... (wield.c, do_wear.c).
const HeroEquipment = fieldTable('heroEquipment', `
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
showBashingReminder unweapon
`);
const SKILLS = vocab('skill');
// C goto_level() flags in u.utotype (do.c UTOTYPE_*).
const UTOTYPE = { stairs: C.UTOTYPE_ATSTAIRS, falling: C.UTOTYPE_FALLING, portal: C.UTOTYPE_PORTAL };

function exportCommandContextState() {
    // align_shift() recomputes a cache from an earlier move, so it is written as the neutral pair (FIELDS.md 12.1)
    const current = game._align_shift_moves === game.moves ? game : { ...game, _align_shift_moves: 0, _align_shift_lev: null };
    return CommandContextState.toWire({ game: current, statics, context: { ...game.context, run: svc_context_run() } });
}
// FIELDS.md 12.1 CommandContextState.
function importCommandContextState(ctx) {
    const c = game.context;
    CommandContextState.toEngine(ctx, { game, statics, context: c });
    // FIELDS.md 12.1, restore.c:569: relink the species selected by polysense().
    c.warntype.species = monster_by_pmidx(c.warntype.speciesidx);
    // FIELDS.md 7.1: a live Mines' End or Sokoban prize keeps sp_lev.c's
    // nomerge (sp_lev.c:2420,2428; api.markPrize) until addinv_core1 clears it.
    for (const k of ['mines_prize_oid', 'soko_prize_oid']) {
        const prize = objectOf(`object:${c.achieveo[k]}`);
        if (prize) prize.nomerge = 1;
    }
    // The engine keeps a finished travel's run == 8 apart from an active run.
    if (c.run === 8) {
        c.run_leftover8 = 1;
        c.run = 0;
    }
}

// FIELDS.md 12.1 lockAttempt: lock.c's gx.xlock (game.xlock, null once
// reset_pick()).  picktyp is the tool's object type when picking, 1 (blade)
// or 0 (blunt) when forcing; the door is the level square itself.
fieldTable('lockAttemptContext', `
usedTurns usedtime
successChance chance wholeNumber
magicKey magic_key
box
door
method picktyp
`);

// A u.uprops[] word: the engine keeps most under u.uprops, a few directly
// on u (the ones only ever assigned there, worn-item bits included), and
// reads both.
const ON_HERO = words('EFumbling|EWounded_legs|HFumbling|HHallucination|HWounded_legs');
// Worn-item extrinsics and blockers (the W_* bits) are kept per property index
// in u.uprops_extrinsic / u.uprops_blocked (setworn()), where taking the item
// off clears them; the named word keeps the other sources (I_SPECIAL,
// FROMOUTSIDE blockers).
const BY_INDEX = { E: 'uprops_extrinsic', B: 'uprops_blocked' }, WORN_BITS = 0xffffff;
// Blue dragon armor's speed is do_wear.js's u.efastArm (C: EFast |= W_ARM).
// OPTIONS=blind stores the intrinsic outside source separately from the blindness timer.
const propWord = (k, i) => game.u.uprops?.[k] | game.u[k] | game.u[BY_INDEX[k[0]]]?.[i]
    | (k === 'EFast' && game.u.efastArm ? C.W_ARM : 0)
    | (k === 'HBlinded' && game.u.permablind ? C.FROMOUTSIDE : 0);
function setPropWord(k, i, v) {
    const u = game.u, home = ON_HERO.includes(k) ? u : (u.uprops ??= {});
    if (k === 'EFast') { u.efastArm = !!(v & C.W_ARM); v &= ~C.W_ARM; }
    const indexed = BY_INDEX[k[0]] && home !== u, named = indexed && k !== 'EHalluc_resistance' ? v & ~WORN_BITS : v;
    if (named || home[k] != null) home[k] = named;
    if (indexed || k === 'EFumbling') (u[BY_INDEX[k[0]]] ??= {})[i] = v & WORN_BITS;
}

// enhance.js derives each skill from the role's table plus what this game
// changed: starting weapons (u.skill_init_basics), practice (u.skill_training),
// #enhance steps (u.skill_record) and skills opened up (u.skill_unrestricted).
// Recover those from the record.
function importSkillState(skills) {
    const u = game.u;
    Object.assign(u, { skill_training: {}, skill_unrestricted: {}, skill_init_basics: [] });
    const { P_SKILL } = build_skill_state();
    for (let i = 1; i < SKILLS.length; i++) { // 0 is "no skill", whose entry is ignored
        if (skills[SKILLS[i]].current <= P_SKILL[i]) continue;
        if (P_SKILL[i]) u.skill_init_basics.push(i);
        else u.skill_unrestricted[i] = C.P_BASIC;
    }
    // Starting at Basic contributes practice, so count only the excess.
    const { P_ADV } = build_skill_state();
    for (let i = 1; i < SKILLS.length; i++) {
        const gain = skills[SKILLS[i]].advance - P_ADV[i];
        if (gain) u.skill_training[i] = gain;
    }
}

const Spell = fieldTable('spellState', 'spell sp_id\nlevel sp_lev wholeNumber\nknowledge sp_know wholeNumber');
function exportHero() {
    const u = game.u;
    const hero = Hero.toWire(u, {
        destinationLevel: u.utotype ? levelIdOf(u.utolev) : null,
        travelTarget: game.context.travel ? [u.tx | 0, u.ty | 0] : null, // FIELDS.md 5.1
        inventory: game.invent.map(objectId),
        equipment: HeroEquipment.toWire(game),
        // Each u.uprops[] slot's intrinsic (with its timeout and FROMFORM), extrinsic and blocked words.
        properties: keyed(PROPERTIES, ([key, n], i) => [key, {
            intrinsic: String(((propWord(`H${n}`) | propWord(n)) & ~C.TIMEOUT) | TIMED_PROPS[i].get(u)
                | (u.formprops?.[n == 'Stun' ? 'Stunned' : n] ? C.FROMFORM : 0)),
            extrinsic: String(propWord(`E${n}`, i + 1)),
            blocked: String(propWord(`B${n}`, i + 1)),
        }]),
        spells: listOf(Spell).toWire(game.spl_book?.filter(sp => sp?.sp_id > 0)),
    });
    // FIELDS.md 5.1 HeroTrapState: a hero out of the trap (wriggled free of a
    // bear trap, out of a web) keeps a stale u.utraptype; the kind is "none"
    if (!u.utrap) hero.trap.kind = 'none';
    return hero;
}
function importHero(rec) {
    const u = game.u;
    Hero.toEngine(rec, u);
    u.utolev = CODECS.id.toEngine(rec.destinationLevel);
    if (rec.travelTarget) [u.tx, u.ty] = rec.travelTarget;
    game.invent = linked(rec.inventory.map(objectOf), 'nobj');
    HeroEquipment.toEngine(rec.equipment, game);
    PROPERTIES.forEach(([key, n], i) => {
        const p = rec.properties[key], intrinsic = p.intrinsic & ~C.FROMFORM;
        // do.js and timeout.js test the source bits on the timer word itself.
        setPropWord(n === 'Levitation' || n === 'Sleepy' ? n : `H${n}`, 0, intrinsic & ~C.TIMEOUT);
        TIMED_PROPS[i].set(u, intrinsic & C.TIMEOUT);
        setPropWord(`E${n}`, i + 1, Number(p.extrinsic));
        setPropWord(`B${n}`, i + 1, Number(p.blocked));
    });
    // make_hallucinated_state checks this alias when resistance ends.
    u.uprops.HHallucination = u.uprops.Hallucination;
    importSkillState(rec.skills.skills);
    u.uleft_handed = !!u.uhandedness;
    if (u.usteed) u.usteed.mridden = true;
    // The current form's own properties (FROMFORM), Upolyd and the status
    // fields follow from the form (and the steed: polyself.c steed_vs_stealth());
    // same speed, so umovement is kept.
    u.data = monster_by_pmidx(u.umonnum);
    set_uasmon();
    game.spl_book = Array.from({ length: MAXSPELL }, (_, i) =>
        Spell.toEngine(rec.spells[i], { sp_id: 0, sp_lev: 0, sp_know: 0 }));
}

// ---------------------------------------------------------------- TUTORIAL
// FIELDS.md 11.6: in the tutorial, nhlua.js nhl_gamestate() keeps the hero's
// own state in game.gg.gmst_*: a copy of u, the sequestered inventory (worn
// masks kept as flags), spells, discoveries and monster vitals.  The
// suspended Hero record is that copy read as the live hero would be, with the
// equipment its worn masks name.

const TutorialSuspension = fieldTable('tutorialSuspension', `
moves gmst_moves
objectDiscoveries gmst_disco
monsterVitality gmst_mvitals
eggKnowledge gmst_mvitals
`);
function asSuspended(gg, u, fn) {
    // By name, so that a member the live game lacks (spl_book in the tutorial) does not keep the suspended one.
    const live = keyed(words('u|invent|spl_book|unweapon|uskin'), k => [k, game[k]]);
    Object.assign(game, { u, invent: gg.gmst_invent ?? [], spl_book: gg.gmst_spl_book, unweapon: false });
    game.uskin = game.invent.find(o => worn.is_embedded_skin(o.owornmask)) ?? null;
    for (const { key, w_mask } of worn.worn_table.filter(slot => slot.on === 'game')) {
        live[key] = game[key];
        game[key] = game.invent.find(o => o !== game.uskin && (o.owornmask & w_mask)) ?? null;
    }
    try { return fn(); } finally { Object.assign(game, live); }
}
function exportTutorialState() {
    const gg = game.gg ?? {};
    return { hungerWarningCompleted: !!game._tutorial_hunger_event_done,
        suspension: gg.gmst_stored ? asSuspended(gg, gg.gmst_ubak, () => TutorialSuspension.toWire(gg, { moves: '', hero: exportHero() })) : null };
}
// Before the live hero's import, which resets what importHero() shares.
function importTutorialState(t) {
    const s = t.suspension, gg = (game.gg ||= {});
    game._tutorial_hunger_event_done = t.hungerWarningCompleted;
    game._tutorial_active = gg.gmst_stored = !!s;
    if (s) asSuspended(gg, _clone_data(game.u), () => {
        importHero(s.hero);
        Object.assign(gg, { gmst_ubak: game.u, gmst_invent: game.invent, gmst_spl_book: game.spl_book });
        TutorialSuspension.toEngine(s, gg);
    });
}

// ---------------------------------------------------------------- SESSION RECORD
// FIELDS.md 0 to 4, record by record: each export half is followed by its
// import half, and exportLivesnap() / applyLivesnap() close the file.
const ref = (kind, id, part = '') => ({ $ref: `${part}#/entities/${kind}/${id}` });

const RULESET = { name: 'NetHack', variant: 'upstream', version: '5.0.0' };

// The parts of the record being exported that hold objects: the global one, which has no levelId, then the levels.
let objectParts;
// A meal or book on a stored level stays addressable. Once its level is
// discarded no entity owns it and saveobjchn's old activity cannot resume.
function objectRef(o) {
    const id = o && objectId(o), part = objectParts.find(({ entities }) => id in entities.objects);
    return part ? ref('objects', id, part.levelId) : null;
}

// null for no monster
const monsterRef = (m, part = levelIdOf(game.u.uz)) => (m ? ref('monsters', monsterId(m), part) : null);

const partReference = (partId, kind = partId) => ({ partId, format: `nethack-livesnap-${kind}-1` });


// [levelId, bundle] for the current level first, then the stored ones by
// ledger (FIELDS.md 10.2).  A revisited level keeps its stale stored copy;
// the live one wins.
function levelBundles() {
    const here = levelIdOf(game.u.uz);
    const current = { omoves: game.moves, ...keyed(LIVE_LEVEL, ([k, member]) => [k, game[member]]) };
    return [[here, current], ...Object.entries(game._level_store ?? {})
        .map(([key, bundle]) => [CODECS.levelIdPair.toWire(key.split(':').map(Number)), bundle])
        .filter(([id]) => id !== here).sort(([a], [b]) => entityNumber(a) - entityNumber(b))];
}

// FIELDS.md 8-9: the current level becomes game.level and its live
// companions (LIVE_LEVEL), the others goto_level() store entries.
function importLevelParts({ levels, currentLevel }, parts) {
    const bundles = new Map();
    game._level_store = {};
    for (const { levelId } of levels) {
        const bundle = importLevelDocument(parts[levelId]);
        bundles.set(levelId, bundle);
        mkobj.continue_fobj_stamps(bundle.level.objects); // later drops still go to the chain's head
        if (levelId !== currentLevel) game._level_store[levelStoreKey(levelOfId(levelId))] = bundle;
    }
    installLevelBundle(bundles.get(currentLevel));
    game.fmon = game.level.monsters;
    // the dmonsfree() counter is the number of deleted nodes (FIELDS.md placement)
    game.iflags.purge_monsters = game.fmon.filter(m => m.mstate & C.MON_DETACH).length;
    return bundles;
}


// ---------------------------------------------------------------- MODULES
// FIELDS.md 4.1.1: the enabled extension modules with their api.state and
// added types (global), and a level's farlook descriptions.
const MODULES_EXTENSION = 'ai.mazesofmenace.phase2.modules.v1', MAP_DESCRIPTIONS_EXTENSION = 'ai.mazesofmenace.phase2.map-descriptions.v1';

const moduleIdentities = () => game.extensions.modules.map(m => ({ id: m.id, version: m.version, namespace: m.content?.namespace ?? null }));

function exportModulesExtension() {
    const host = game.extensions;
    if (!host.modules.length) return {};
    return { [MODULES_EXTENSION]: {
        modules: moduleIdentities(),
        moduleState: structuredClone(game.moduleState),
        objectTypes: host.objects.map(o => ({ key: modKey(o), like: objectKey(o.mod_like) })),
        monsterTypes: host.monsters.map(m => ({ key: modKey(m), like: monsterKey(m.mod_like) })),
        artifactTypes: artilist.filter(a => a?.mod_id).map(a => ({ key: modKey(a) })),
    } };
}

// FIELDS.md 4.5: a name suffix or a menu can override the rc file's role.
// Use the actual selections when initializing the role, not a second rc line.
export async function prepareLivesnap(record) {
    const { player, extensions } = record.game.parts.global;
    PlayerIdentity.toEngine(player, game);
    game.u.uroleplay.reroll = false;
    game.tutorial_set_in_config = true;
    game.flags.tutorial = false;
    const m = extensions[MODULES_EXTENSION];
    await loadSavedModules(record.config.jsModules, m?.moduleState);
    if (canonicalJSON(m?.modules ?? []) !== canonicalJSON(moduleIdentities())) throw new TypeError('Saved module identities differ');
}

// FIELDS.md 4.1.1: a description's color is the color-option name the module
// gave, aliases such as "purple" included.
function exportMapDescriptionsExtension(lev) {
    const descriptions = Object.entries(lev.mapDescriptions ?? {}).map(([at, d]) => ({ position: at.split(',').map(Number),
        ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)) }))
        .sort((a, b) => a.position[1] - b.position[1] || a.position[0] - b.position[0]);
    return descriptions.length ? { [MAP_DESCRIPTIONS_EXTENSION]: { descriptions } } : {};
}


// FIELDS.md 4.6 GameplayFlags.
// Wire keys use key2txt spelling, including meta-space's trailing space.
const bindingKeys = Array.from({ length: 256 }, (_, code) => display.key2txt(code));
function importGameplayFlags(flags) {
    game.msgtype_type = options.msgtype_type;
    game.autocomplete = keyed(flags.commandAutocompletions, c => [c.command, c.enabled]);
    GameplayFlags.toEngine(flags, game);
    // cmd_binds_signature reads the dispatch layout, not just the option fields.
    const { num_pad, num_pad_mode } = game.iflags;
    game.flags.number_pad = num_pad ? num_pad_mode + 1 : -num_pad_mode;
    game._restOnSpaceBound = game.flags.rest_on_space;
    // cmdbind_add prepends newly bound keys. Replay in reverse list order.
    game.keybind = {};
    for (const { key, command } of flags.commandBindings.toReversed()) {
        const code = bindingKeys.indexOf(key), ch = String.fromCharCode(code);
        if (code <= 0 || Object.hasOwn(game.keybind, ch)) throw new TypeError(`Invalid or duplicate key ${key}`);
        game.keybind[ch] = command;
    }
    game.pantheon = CODECS.role.toEngine(flags.selectedPantheon);
}

const message = (text, move) => (move == null ? { text } : { move: String(move), text });

function exportHistoryState() {
    const ring = display.msghist(), messages = [];
    for (let i = 0; i < ring.rows; i++) {
        const slot = (ring.maxrow + i) % ring.rows;
        if (ring.data[slot] != null) messages.push(message(ring.data[slot], ring.moves?.[slot]));
    }
    return HistoryState.toWire({ game, statics }, {
        messages,
        pendingMessage: game._toplines ? message(game._toplines, game._toplines_move) : null,
        messageRecallOffset: (ring.maxrow - ring.maxcol + ring.rows) % ring.rows, oldestAtNextWrite: ring.data[ring.maxrow] != null,
        gameLog: [], wishHistory: wish_history_list(), // HistoryState fills gameLog
    });
}

// FIELDS.md 12.2: the ^P ring oldest first, and gt.toplines waiting to join
// it.  The restored message window starts empty (section 14, "Presentation
// and the top line").  When the next message overwrites the oldest entry
// (oldestAtNextWrite), that entry is at the write cursor (maxrow) and the
// others end the ring; maxcol is the ^P cursor, messageRecallOffset entries
// back from the pending line.
function importHistoryState(h, recallWrapIn) {
    // The saved messageHistoryLimit, not the launching rc, sizes the window.
    game._msghist = null;
    const ring = display.msghist(), { rows } = ring, n = h.messages.length;
    const move = m => (m?.move ? Number(m.move) : null);
    if (n > rows || h.messageRecallOffset > n)
        throw new TypeError('Invalid message history length or recall offset');
    ring.moves = [];
    // Without a tty hint, preserve ordinary two-line combination recall.
    if (n === rows) ring.maxrow = inRange(recallWrapIn, 1, n) ? n - recallWrapIn : 1;
    // Insurance copies the pending line to the next slot without advancing.
    else ring.maxrow = h.oldestAtNextWrite ? n - 1 : n;
    h.messages.forEach((m, i) => {
        const slot = (ring.maxrow + i) % n; // the oldest at the cursor, or at 0 when nothing is there yet
        ring.data[slot] = m.text;
        ring.moves[slot] = move(m);
    });
    ring.maxcol = (ring.maxrow - h.messageRecallOffset + rows) % rows;
    game._toplines = h.pendingMessage?.text ?? '';
    game._toplines_move = move(h.pendingMessage);
    HistoryState.toEngine(h, { game, statics });
    set_wish_history(h.wishHistory);
    game._toplin = 0;
}


// FIELDS.md 4: the global part.  Timers and lights are collected across all
// levels; exportLightSources() also fills each level part's own lights.
function exportGlobalDocument(config, bundles, levelParts, batches) {
    // FIELDS.md 10.1 billObjects: shk.c's used-up billed objects (gb.billobjs),
    // each on the bill of the shopkeeper whose entry names it; the current
    // level's first, then each stored level's in ledger order (levelBundles()).
    const bills = bundles.flatMap(([levelId, b]) => (b.billobjs ?? []).map(o =>
        [[o], { kind: 'shop-bill', shopkeeper: monsterRef(b.level.monsters.find(m => shk.onbill(o, m)), levelId) }]));
    // FIELDS.md 10.1: migrating monsters and carried, sequestered, billed and migrating objects.
    const migratingObjects = game.migrating_objs ?? [];
    const entities = exportEntities(game.migrating_mons ?? [], batches[0], '', [
        [game.invent, { kind: 'hero-inventory' }], [game.gg?.gmst_invent, { kind: 'free' }], ...bills,
        ...migratingObjects.map(o => [[o], ObjectMigration.toWire(o, { kind: 'migrating' })])]);
    const timers = batches.flatMap(exportTimerBatch);
    // A bones level's timers keep the dead game's tids (timeout.c restore_timers()),
    // which this game may also have issued. The later of two takes an unused id.
    entities.timers = {};
    let last = Math.max(game._object_timer_id ?? 0, ...timers.map(t => entityNumber(t.id)));
    for (const t of timers) {
        if (t.id in entities.timers) t.id = `timer:${++last}`;
        entities.timers[t.id] = t;
    }
    entities.lightSources = {};
    const lightOrder = exportLightSources(bundles, levelParts, entities.lightSources);
    objectParts = [{ entities }, ...levelParts];
    const { objectTypeKnowledge, staticOverlays } = exportObjectTypes();
    const knowledge = exportKnowledgeState(objectTypeKnowledge);
    const moves = String(game.moves), tutorial = game._tutorial_active;
    // A fresh ISAAC64 seeded from config.seed: FIELDS.md 4.4's `lua`, and the
    // display stream before its first draw (disprng.js seeds it lazily).
    // isaac64_init() takes the seed's eight bytes, lowest first, as JavaScript hosts store a word.
    const seeded = isaac64_init(new Uint8Array(new BigUint64Array([BigInt(config.seed)]).buffer));
    return GlobalState.toWire({ _dispCtx: seeded, ...game }, {
        ...partReference('global'), schemaVersion: 1, ruleset: RULESET, extensions: exportModulesExtension(),
        // FIELDS.md 4.4 RngState
        rng: { core: null, display: null, lua: RngStream.toWire(seeded) },
        // FIELDS.md 4.3 TimeState (save.c:323, restore.c:629)
        time: { moves, turnSequence: moves, elapsedSimulationSeconds: '0', realTimeSeconds: '0',
            birthDatetime: new Date(game.ubirthday * 1000).toISOString().replace(/\.\d+/, '') },
        identity: { gameId: `game:${config.seed}`,
            nextDungeonBranch: String(game.branches.length), nextLightSource: String(game.context_ident),
            nextTimer: String((game._object_timer_id ?? 0) + 1) },
        hero: exportHero(),
        commandContext: exportCommandContextState(),
        dungeon: exportDungeonState(bundles.map(([id]) => id), knowledge.levelOverview),
        knowledge,
        progress: exportProgressState(),
        staticOverlays,
        scheduler: { timerQueue: timers.map(t => t.id) },
        // FIELDS.md 11.5: nhlib.lua tutorial_enter() registers the cmd_before and
        // end_turn callbacks; tutorial_leave() removes them and disables both hooks.
        scriptState: { kind: 'upstream-5.0.0', data: {
            callbacks: { commandBefore: tutorial ? ['tutorial command filter'] : [], levelEnter: [], levelLeave: [],
                endTurn: tutorial ? ['tutorial turn'] : [] } } },
        ordering: { lightSources: lightOrder, migratingMonsters: Object.keys(entities.monsters),
            migratingObjects: migratingObjects.map(objectId), billObjects: bills.map(([[o]]) => objectId(o)) },
        gameplayFlags: GameplayFlags.toWire(game, { selectedPantheon: CODECS.role.toWire(game.pantheon ?? game.initrole), ...exportCommandOptions() }),
        // FIELDS.md 4.5 PlayerIdentity: pl_character, the masculine role name from character
        // creation (role.c:2000) until change_sex() (polyself.c:324-327)
        // polyself.c parks the human value in savedHumanGender. The live
        // flags.female can change independently, even for the same species.
        player: PlayerIdentity.toWire(game, { gameSeed: String(config.seed), characterCode: game.pl_character ?? game.urole.name.m,
            gender: GENDER(game.flags.female),
            preferredPet: PREFERRED_PETS[game.preferred_pet] ?? null }),
        history: exportHistoryState(),
        tutorial: exportTutorialState(),
        entities,
    });
}

// Derivations the engine keeps instead of the record (FIELDS.md
// derivations.json): each level's drawn memory, drawn with its own map,
// stairs and place in the dungeon (its wall colors) in effect.  The current one, last, stays installed.
function renderLevelMemories(bundles, here) {
    for (const [id, b] of [...bundles, [here, bundles.get(here)]]) {
        installLevelBundle(b);
        game.u.uz = levelOfId(id);
        forCells(b.level, renderMemoryCell);
    }
}

// Encumbrance, vision, status line and screen (C restore.c dorecover():
// vision from the new map, then docrt()).
async function redrawRestoredScreen({ hero, rng }, { drawnGlyphs, statusTimeShown, messageWindow }, map, tty) {
    vision.init_vision_globals();
    vision.vision_reset();
    game._pending_message = '';
    game.iflags.terrain_typ = C.MAX_TYPE; // reclassify on the next bot(), as u_on_newpos() leaves it
    TTY_INPUT.toEngine(tty, game);
    display.status_restored_init();
    // FIELDS.md 14 statusTimeShown: the status line is drawn (and its time
    // published) as of that turn; moves stays.
    const moves = game.moves;
    game.moves = Number(statusTimeShown ?? moves);
    await display.cls();
    await display.docrt();
    // The underwater and swallowed views bypass docrt's vision pass.
    if (game.vision_full_recalc) vision.vision_recalc(0);
    // feel_location() during redraw must not change what the hero had felt.
    game.u.bc_felt = hero.punishment.feltMask;
    // FIELDS.md 14: an import draws no random number; docrt()'s hallucinated
    // images are replaced by the record's below.
    // A supplied drawnGlyphs list already contains the mirror images.
    importPresentation(drawnGlyphs, map);
    await display.flush_screen(1, drawnGlyphs == null);
    if (tty.statusGold != null) display.status_hold('gold', tty.statusGold);
    if (tty.glib) display.status_hold('glib', true);
    if (tty.capSpace) game._ttyStatus.capVal = ' ';
    if (tty.hilites) tempHL(tty.hilites, moves);
    display.bot_snapshot();
    // After the flush, which would re-wrap a pending topline: the rows as written (FIELDS.md 14),
    // without a row's trailing blanks.
    const text = messageWindow?.currentMessages.join('\n').replace(/ +$/gm, '');
    if (text) {
        // putstr() leaves out the characters above ASCII that a name can hold.
        text.split('\n').forEach((row, y) => [...row].forEach((ch, x) => game.nhDisplay.setCell(x, y, ch, NO_COLOR)));
        game._pending_message = text;
        game._toplin = Number(messageWindow.requiresAcknowledgement);
    }
    game._dispCtx = RngStream.toEngine(rng.display);
    game.moves = moves;
}

// FIELDS.md 0: the session record.  Every level part is written first; the
// manifest lists them, the global part and the presentation part.
export function exportLivesnap(config, settings) {
    const bundles = levelBundles();
    const batches = bundles.map(() => []);
    const levelParts = bundles.map(([id, b], i) => exportLevelDocument(b, id, batches[i]));
    const globalPart = exportGlobalDocument(config, bundles, levelParts, batches), { moves } = globalPart.time;
    return {
        format: 'mazes-phase2-session-3',
        config,
        settings,
        game: {
            format: 'nethack-livesnap-bundle-1',
            schemaVersion: 1,
            // FIELDS.md 2.1 Manifest: the current level is the first level part.
            manifest: {
                format: 'nethack-livesnap-manifest-1', schemaVersion: 1, profile: 'continuous',
                ruleset: RULESET,
                gameId: `game:${config.seed}`, generation: moves,
                checkpoint: { kind: 'top-level-command-boundary', moves, inputSequence: moves, turnSequence: moves },
                currentLevel: levelParts[0].levelId,
                global: partReference('global'),
                presentation: partReference('presentation'),
                levels: levelParts.map(({ levelId, roomOrder }) => ({ levelId, part: partReference(levelId, 'level'), roomOrder }))
                    .sort((a, b) => (a.levelId < b.levelId ? -1 : 1)),
                requirements: [...new Set([globalPart, ...levelParts].flatMap(part => Object.keys(part.extensions)))].sort(),
            },
            parts: {
                global: globalPart,
                ...keyed(levelParts, l => [l.levelId, l]),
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
    objectsById = new Map();
    const { manifest, parts } = record.game, { global: globalPart, presentation } = parts;
    const tty = presentation?.extensions[TTY_STATE] ?? {}, { knowledge, progress, ordering, entities, player } = globalPart;
    const here = parts[manifest.currentLevel];
    // FIELDS.md 4.4 RngState, 4.3 TimeState, 4.2 IdentityState.
    game._dispCtxSeed = game.currentSeed;
    game.ubirthday = Date.parse(globalPart.time.birthDatetime) / 1000;
    GlobalState.toEngine(globalPart, game);
    importDungeonState(globalPart.dungeon);
    importObjectTypes(globalPart.staticOverlays, knowledge.objectTypeKnowledge);
    importProgressState(progress);
    importKnowledgeState(knowledge);
    // FIELDS.md 4.1.1: the modules' api.state (withDefaults() has copied the whole record already).
    game.moduleState = globalPart.extensions[MODULES_EXTENSION]?.moduleState ?? {};

    importObjects(entities.objects);
    const bundles = importLevelParts(manifest, parts);
    // FIELDS.md 10.1-10.3: migrating monsters and objects, the hero with the
    // tutorial's suspended copy, timers and light sources.
    game.migrating_mons = ordering.migratingMonsters.map(id => importMonster(entities.monsters[id]));
    game.migrating_objs = ordering.migratingObjects.map(objectOf);
    // A used-up billed object goes back to its shopkeeper's level.
    for (const id of ordering.billObjects)
        bundles.get(refPart(entities.objects[id].placement.shopkeeper)).billobjs.push(objectOf(id));
    importTutorialState(globalPart.tutorial);
    importHero(globalPart.hero);
    adj_erinys(game.u.ualign.abuse);
    restoreExtensionReflections();
    importTimers(globalPart, bundles);
    importLightSources(parts, bundles);
    game._object_timer_id = Number(globalPart.identity.nextTimer) - 1;
    // FIELDS.md 4.5 PlayerIdentity.
    PlayerIdentity.toEngine(player, game);
    game.flags.female = player.gender === 'female';
    update_rank();
    game.pl_character = player.characterCode;
    importGameplayFlags(globalPart.gameplayFlags);
    importCommandContextState(globalPart.commandContext);
    importHistoryState(globalPart.history, tty.recallWrapIn);
    const statusLines = game.iflags.wc2_statuslines ?? 2;
    if (presentation) {
        const { menuColorRules, statusConditions } = presentation.displayOptions;
        game.menucolors = [];
        // compiled as the rc file's MENUCOLOR= lines are, which also turns the menucolors option on
        for (const { pattern, colorSpec } of menuColorRules) options.parse_config_line(`MENUCOLOR="${pattern}"=${colorSpec}`, game);
        VIEW_OPTIONS.toEngine(presentation, game);
        for (const c of condtests) c.enabled = c.choice = statusConditions.includes(c.useroption);
        options.set_menuobjsyms_flags(game.iflags.menuobjsyms, game);
    }
    if (tty.primarySymbols) game._rogueSet = false;
    // wintty.c tty_preference_update(): a statuslines change made in game
    // rebuilt the status window and the map clipping
    if (game.iflags.wc2_statuslines !== statusLines) display.tty_preference_update('statuslines');
    game.flags.color = game.iflags.use_color;
    renderLevelMemories(bundles, here.levelId);
    // Redrawing the saved map must not announce monsters again.
    hack.notice_mon_off();
    await redrawRestoredScreen(globalPart, presentation ?? {}, here.map, tty);
    hack.notice_mon_on();
    // see_monsters() treats even an unseen holder as recognized during docrt().
    for (const m of game.fmon) m.meverseen = here.entities.monsters[monsterId(m)].statuses.everSeen;
}
