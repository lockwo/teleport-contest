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
//   fields(text) builds a table: one row "wirePath [enginePath [codec[=default]]]"
//   per field.  exportFields(engineObject, TABLE, out) reads each engine path,
//   encodes it and sets the wire path in out; importFields(engineObject, TABLE,
//   record) decodes each wire field present and writes the engine path.  A
//   codec is [encode, decode] in CODECS: numbers as strings ('s'), booleans,
//   enums by name, bitmasks as name lists or flag objects, entity ids, $refs,
//   level ids.  Vocabularies come from the kit's ruleset registry (vocab(),
//   valued()) and schema enums (choices()), so names follow C's numbering.
//
// Export walk (exportLivesnap, "EXPORT ENTRY" section)
//   The current level (live members of game, currentBundle()) and every stored
//   level (game._level_store, keyed "dnum:dlevel") become bundles of the same
//   shape; exportLevel() writes one level part per bundle; exportTimers() and
//   exportLights() collect the cross-level timer queue and light chains; then
//   exportHero(), exportContext(), exportDungeon(), exportKnowledge(),
//   exportProgress(), exportOverlays(), exportHistory(), exportModules() and
//   exportPresentation() fill the global and presentation parts.
//
// Import walk (applyLivesnap, "IMPORT ENTRY" section)
//   withDefaults() first fills in every field a canonical record leaves out
//   because it equals its schema default (FIELDS.md 1, "Default elision").
//   Then RNG streams, identity, dungeon, object overlays, progress and module state;
//   then objects (importObjects: everything else links to them by id); then
//   each level part through importLevel() into a bundle, the current one
//   installed as game.level/game.stairs/..., the rest into game._level_store;
//   then migrating monsters and objects, hero, timers, lights, player, options,
//   command context, repeat queue, history and knowledge.
//
// Where each kind of state is mapped
//   levels: LEVEL_FLAGS, ROOM, TRAP, ENGRAVING, STAIRWAY, REGION, SHOP_DAMAGE tables;
//       exportLevel()/importLevel() (FIELDS.md 8-9)
//   monsters: MONSTER, PET, SHOPKEEPER, PRIEST, MINION tables;
//       exportMonster()/importMonster() (FIELDS.md 6.1)
//   objects: OBJECT and STATE_FIELDS tables; exportObject()/importObject() (7.1)
//   hero: HERO, EQUIPMENT tables, PROPERTIES; exportHero()/importHero() (5.1)
//   RNG: STREAM table; exportStream()/importStream()/seededStream() (4.4)
//   display memory: MAP_COLUMNS and the rememberedGlyph column (exportMap(),
//       importMap(), wireGlyph(), glyphNumber(); FIELDS.md 8.2); the drawn
//       screen in exportPresentation()/importPresentation() (FIELDS.md 14)
//   module state: exportModules() writes game.moduleState (the modules'
//       api.state, extensions/API.md "Persistent State"); applyLivesnap()
//       restores it (FIELDS.md 4.1.1)
//   derivations: applyLivesnap()'s tail rebuilds what the engine derives
//       instead of storing: each level's drawn memory (renderMemory()), the
//       encumbrance cache, vision, the status line and the screen (docrt()).

import { game, svc_context_run } from './gstate.js';
import { objects, obj_timer_list, set_obj_timer_list, continue_fobj_stamps, get_mtraits } from './mkobj.js';
import { artilist } from './artifact.js';
import { near_capacity } from './invent.js';
import { menu_style, pickup_burden } from './pickup.js';
import { update_rank } from './exper.js';
import { set_uasmon } from './polyself.js';
import { OBJ_DESCR, disco_view, disco_commit, getBases } from './o_init.js';
import { QUEST_ROLE_DATA } from './questpgr.js';
import { align_gtitle, roles, races, aligns } from './role.js';
import { WEAPON_ODIR } from './monmove.js';
import { monster_by_pmidx } from './makemon.js';
import { cls, docrt, flush_screen, msghist, remembered_cell, glyph_parts, glyph_from_parts, m_at, Hallucination_u,
    canseemon_shared, topl_screen_lines, GLYPH_INVISIBLE, show_glyph_cell, bg_attr, status_restored_init, has_color_or_default } from './display.js';
import { NO_COLOR } from './terminal.js';
import { def_oc_syms } from './symbols.js';
import { COLNO, ROWNO, STAIRS, VWALL, DBWALL, TREE, SDOOR, DRAWBRIDGE_UP, IRONBARS, DOOR, LADDER, FOUNTAIN, THRONE, SINK,
    GRAVE, ALTAR, ICE, DRAWBRIDGE_DOWN, NON_PM, OBJ_FREE, OBJ_CONTAINED, OBJ_FLOOR, OBJ_BURIED, OBJ_MINVENT,
    OBJ_INVENT, MV_KNOWS_EGG, TIMEOUT, TIMER_OBJECT, MELT_ICE_AWAY, materialnm, CMDQ_KEY, CMDQ_EXTCMD, CMDQ_DIR,
    CMDQ_USER_INPUT, CMDQ_INT, MCORPSENM, set_mcorpsenm, W_ARM, MON_MIGRATING, MON_LIMBO, OBJ_MIGRATING, I_SPECIAL } from './const.js';
// The kit's ruleset registry (phase2/state/nethack-5.0.0.json, FIELDS.md
// "Registry"): the record's vocabularies (terrain, map symbols, traps, room
// types, achievements, properties, object and monster keys, object state
// kinds, ...) come from it, indexed by their C numbering.
import REGISTRY from '../phase2/state/nethack-5.0.0.json' with { type: 'json' };
import SCHEMA from '../phase2/state/livesnap.schema.json' with { type: 'json' };
import { GameMap } from './game.js';
import { ledger_no, maxledgerno } from './dungeon.js';
import { isaac64_init } from './isaac64.js';
import { cmdbind_get, extcmdlist, get_changed_key_binds } from './cmd.js';
import { TIMED_PROPS } from './timeout.js';
import { HERO as YOU, LS_OBJECT, LS_MONSTER } from './light.js';
import { p_skill_of, p_max_skill_of, p_advance_of, P_NAME } from './enhance.js';
import { init_vision_globals, vision_reset } from './vision.js';
import { create_region, mark_gas_cloud } from './region.js';
import { water_statics } from './mkmaze.js';
import { LUA_VER } from './version.js';
import { NUMMONS } from './disprng.js';
import { loadSavedModules } from './restore.js';
import { restoreExtensionReflections } from './extensions.js';
import { canonicalJSON } from './extension-validate.js';
import { wish_history_list, set_wish_history } from './zap.js';
import { statics } from './undo.js';

// ---------------------------------------------------------------- CODECS
// (FIELDS.md 1 "Field descriptor conventions"; registry enums in
// phase2/state/nethack-5.0.0.json)
const entityNumber = (id) => Number(String(id).split(':').pop());
// Vocabularies in neither the registry nor the schema are written "a|b|c", in
// the engine's numbering.
const words = (text) => text.split('|');
// A registry enum's keys, each at its C index (cIndex), else in listed order;
// and an enum whose entries carry C values (cValue) as { key: value }.
const vocab = (name) => REGISTRY.enums[name].reduce((list, e, i) => { list[e.cIndex ?? i] = e.key; return list; }, []);
const valued = (name) => Object.fromEntries(REGISTRY.enums[name].map((e) => [e.key, e.cValue]));
// The schema's enum for property `prop` of $defs[def], listed in C's numbering.
const choices = (def, prop) => SCHEMA.$defs[def].properties[prop].enum;
// trap.c trapname() order, then the remembered trapped door and chest.
const TRAPS = vocab('trap');
const OBJECT_CLASSES = vocab('objectClass');
const CORPSTAT = words('unspecified|female|male|neuter'); // hack.h CORPSTAT_RANDOM, _FEMALE, _MALE, _NEUTER
const AP_KINDS = words('self|map feature|object|monster');
const MENU_STYLES = vocab('menuStyle'), BURDENS = vocab('burden');
// u.uachieved holds achievement indexes (you.h ACH_*), a rank negated when
// the hero was female (insight.c record_achievement()).
const ACHIEVEMENTS = vocab('achievement');
const isRank = (a) => a >= 23 && a <= 30;

// A codec is [engine value -> wire value, wire value -> engine value].
// A number named by its place in a vocabulary (an array or "a|b|c").
const enumOf = (keys) => {
    const list = typeof keys === 'string' ? words(keys) : keys;
    return [(v) => list[v | 0], (k) => list.indexOf(k)];
};
// A value named by the key of `map` that holds it.
const keyed = (map, missing) => [(v) => Object.keys(map).find((k) => map[k] === v) ?? missing, (k) => map[k]];
// A bitmask as the names of its set bits, or as one boolean per named bit.
const bitNames = (bits) => [(v) => Object.keys(bits).filter((k) => v & bits[k]), (ks) => ks.reduce((m, k) => m | bits[k], 0)];
const bitList = (list) => bitNames(Object.fromEntries(list.map((k, i) => [k, 1 << i])));
const bitFlags = (bits) => [(v) => Object.fromEntries(Object.keys(bits).map((k) => [k, !!(v & bits[k])])),
    (r) => Object.keys(bits).reduce((m, k) => m | (r[k] ? bits[k] : 0), 0)];
const bit = (b) => [(v) => !!(v & b), (v) => (v ? b : 0)];
const either = (no, yes) => [(v) => (v ? yes : no), (k) => k === yes];
// An entity number as its id ("monster:12"), null for 0.
const entityId = (kind) => [(v) => (v ? `${kind}:${v}` : null), (id) => (id ? entityNumber(id) : 0)];
// An option kept as one of C's code letters.
const letters = (list, codes) => [(v) => list[codes.indexOf(v)], (k) => codes[list.indexOf(k)]];
const CODECS = {
    i: [(v) => v | 0, (v) => v],
    s: [(v) => String(Math.trunc(Number(v ?? 0))), Number],
    u: [(v) => String(v >>> 0), Number], // an unsigned long (mstrategy's STRAT_APPEARMSG is bit 31)
    b: [(v) => !!v, (v) => v],
    nb: [(v) => !v, (v) => !v],
    str: [(v) => (typeof v === 'string' ? v : ''), (v) => v],
    nul: [(v) => v ?? null, (v) => v],
    xy: [(v) => v, (v) => v ?? [0, 0]],
    // misc_worn_check less I_SPECIAL, which asks for a gear recheck (exportMonster(); FIELDS.md 10.4)
    worn: [(v) => String(v & ~I_SPECIAL), Number],
    gains: [(v) => Array.from({ length: 30 }, (_, i) => v?.[i] | 0), (v) => [...v]],
    track: [(t) => (t || []).map((c) => [c.x, c.y]), (t) => t.map(([x, y]) => ({ x, y }))],
    // C keeps MTSZ (4) slots, zero after mon_track_clear(); this engine drops them.
    mtrack: [(t) => Array.from({ length: 4 }, (_, i) => [t?.[i]?.x | 0, t?.[i]?.y | 0]),
        (t) => t.filter(([x]) => x).map(([x, y]) => ({ x, y }))],
    version: [(v) => [24, 16, 8].map((b) => (v >>> b) & 255).join('.'),
        (s) => s.split('.').reduce((n, part, i) => n | (Number(part) << (24 - 8 * i)), 0)],
    luaver: [(v) => !!v, (v) => (v ? LUA_VER : '')],
    monster: entityId('monster'),
    fruit: entityId('fruit'),
    oid: entityId('object'),
    mref: [(v) => (v ? { $ref: `#/entities/monsters/monster:${v}` } : null), (r) => (r ? entityNumber(r.$ref) : 0)],
    species: [(v) => (v >= 0 ? monsterKey(v) : null), (k) => (k == null ? NON_PM : monsterByKey(k))],
    align: keyed(valued('alignment')),
    amask: [(v) => ({ 1: 'chaotic', 2: 'neutral', 4: 'lawful' })[v & 7] ?? 'unaligned',
        (k) => ({ chaotic: 1, neutral: 2, lawful: 4 })[k] ?? 0],
    traits: bitNames(valued('migrationTrait')),
    // 64-bit words (BigInt) as 16 lower-case hex digits
    hex: [(v) => BigInt.asUintN(64, v).toString(16).padStart(16, '0'), (s) => BigInt(`0x${s}`)],
    hexes: [(a) => a.map(CODECS.hex[0]), (a) => a.map(CODECS.hex[1])],
    genod: bit(2),
    extinct: bit(1),
    lootabc: either('object/inventory/both', 'a/b/c'),
    orientation: either('endpoint B upward', 'endpoint A upward'),
    sweep: either('counterclockwise', 'clockwise'),
    // FIELDS.md 6.1: eshk.bill_p holds shk.c's -1000 sentinel; any other value is the bill
    recheck: [(v) => v === -1000, (v) => (v ? -1000 : null)],
    shape: enumOf('none|polymorph|lycanthropy'),
    room: enumOf(vocab('roomType')),
    // mapseen_feat msalign (Amask2msa()) and shoptype; 0 none or mixed, SHOPBASE-1 untended
    msa: enumOf([null, 'chaotic', 'neutral', 'lawful']),
    shopseen: enumOf(vocab('roomType').map((k, i, a) => (!i ? null : a[i + 1] === 'shop base' ? 'untended' : k))),
    trap: enumOf(TRAPS),
    role: enumOf(roles.map((r) => r.name.m.toLowerCase())),
    race: enumOf(races.map((r) => r.noun)),
    alignIndex: enumOf(aligns.map((a) => a.adj)),
    gender: enumOf(vocab('gender')),
    handed: enumOf('right-handed|left-handed'),
    speed: enumOf('normal|slowed|fast'),
    weapon: enumOf(vocab('weaponCheck')),
    utrap: enumOf(choices('heroTrapState', 'kind')),
    lost: enumOf('none|other|dropped|stolen|destroyed'),
    engr: enumOf(choices('engravingContext', 'type')),
    burden: enumOf(BURDENS),
    hunger: enumOf(choices('hungerState', 'category')),
    vanq: enumOf(vocab('vanquishedSort')),
    menuinv: enumOf(choices('gameplayFlags', 'menuInvertBehavior')),
    // iflags.num_pad, num_pad_mode (options.c optfn_number_pad()): two vi layouts, then the keypads
    numpad: [([pad, mode]) => choices('gameplayFlags', 'directionKeyLayout')[pad * 2 + mode],
        (k) => { const i = choices('gameplayFlags', 'directionKeyLayout').indexOf(k); return [i > 1, i - 2 * (i > 1)]; }],
    // flags.menustyle and flags.pickup_burden keep the option's text until the
    // 'O' menu stores a number; pickup.js reads either
    menu: [() => MENU_STYLES[menu_style()], (k) => MENU_STYLES.indexOf(k)],
    pburden: [() => BURDENS[pickup_burden()], (k) => BURDENS.indexOf(k)],
    msgkind: enumOf(choices('historyState', 'lastMessageKind')),
    killer: enumOf(choices('immediateKiller', 'format')),
    branch: enumOf(choices('branchRecord', 'type')),
    exclusion: enumOf(choices('exclusionZone', 'type')), // FIELDS.md 3.5, C's LR_* order
    corpstat: [(v) => CORPSTAT[v & 3], (k) => CORPSTAT.indexOf(k)],
    candy: enumOf(vocab('candyWrapper')), // read.c candy_wrappers[], by obj->spe
    light: enumOf([true, false]), // spe 1 a new candle or lamp, 0 one from a special light
    flag: enumOf([false, true]),
    box: enumOf('ordinary|Schrodinger\'s cat|royal coffers'),
    scare: enumOf('untouched|picked up'),
    mail: enumOf('normal|bones or wish|written'),
    terrain: enumOf(vocab('terrain')),
    classes: [(v) => v.map((c) => OBJECT_CLASSES[c]), (ks) => ks.map((k) => OBJECT_CLASSES.indexOf(k))],
    // flags.pickup_types: the classes' symbols, in the order the option gave them
    symbols: [(s) => [...(s || '')].map((c) => OBJECT_CLASSES[def_oc_syms.findIndex((o) => o.sym === c)]),
        (ks) => ks.map((k) => def_oc_syms[OBJECT_CLASSES.indexOf(k)].sym).join('')],
    runmodes: keyed(valued('commandRunMode'), 'none'),
    disco: letters(vocab('discoverySort'), 'osca'),
    loot: letters(vocab('lootSort'), 'nlf'),
    prevmsg: letters(choices('gameplayFlags', 'previousMessageDisplay'), 'scfr'),
    disclose: letters(choices('disclosurePolicy', 'inventory'), '-+yn#?'),
    achievements: [(v) => (v ?? []).map((a) => ({ achievement: ACHIEVEMENTS[Math.abs(a)],
        gender: isRank(Math.abs(a)) ? (a < 0 ? 'female' : 'male') : null })),
    (list) => list.map(({ achievement, gender }) => {
        const a = ACHIEVEMENTS.indexOf(achievement);
        return isRank(a) && gender === 'female' ? -a : a;
    })],
    gamelog: bitNames(valued('gameLogAttribute')),
    sickness: bitList(vocab('sicknessKind')), // SICK_VOMITABLE, SICK_NONVOMITABLE
    // mon.h mstate bits other than placement
    transit: bitFlags({ bubbleMoving: 0x10, endgameFree: 0x20, endgameMigrating: 0x40, obliterate: 0x80, stillArriving: 0x100 }),
    // C goto_level() flags in u.utotype (do.c UTOTYPE_*)
    utotype: [(v) => ({ mechanism: Object.keys(UTOTYPE).find((k) => v & UTOTYPE[k]) ?? 'ordinary',
        removePortal: !!(v & 8), deferred: !!(v & 16) }),
    (d) => (UTOTYPE[d.mechanism] ?? 0) | (d.removePortal ? 8 : 0) | (d.deferred ? 16 : 0)],
    // m_ap_type with mappearance: what a mimic or hider looks like; the
    // M_AP_F_DKNOWN bit (monst.h) is descriptionKnown
    appearance: [([ap, v]) => ({ kind: AP_KINDS[ap & 7], value: [() => null, (s) => MAP_SYMBOLS[s], objectKey, monsterKey][ap & 7](v), ...(ap & 8 && { descriptionKnown: true }) }),
        ({ kind, value, descriptionKnown }) => {
            const ap = AP_KINDS.indexOf(kind);
            return [ap | (descriptionKnown && 8), [() => 0, (s) => MAP_SYMBOLS.indexOf(s), objectByKey, monsterByKey][ap](value)];
        }],
    worm: [(n) => (n ? { kind: 'level worm', wormId: `worm:${n}` } : { kind: 'none' }),
        (w) => (w.kind === 'level worm' ? entityNumber(w.wormId) : undefined)],
    // a d_level as its level id: `ledger` always, `level` when it names one
    ledger: [(d) => `level:${ledger_no(d)}`, (id) => ledgerLevel(entityNumber(id))],
    level: [(d) => levelIdOf(d), (id) => (id ? ledgerLevel(entityNumber(id)) : { dnum: 0, dlevel: 0 })],
    roomno: [(n) => `room:${n - ROOMOFFSET}`, (id) => entityNumber(id) + ROOMOFFSET],
    rooms: [(v) => (v || []).map((n) => `room:${n - ROOMOFFSET}`), (ids) => ids.map((id) => entityNumber(id) + ROOMOFFSET)],
    endpoint: [(d) => endpoint(d), (e) => unendpoint(e)],
    // ball.c bc_order(): BCPOS_DIFFER, BCPOS_CHAIN (on top), BCPOS_BALL
    bcorder: [(v) => [[], ['ball', 'chain'], ['chain', 'ball']][v | 0], (a) => (a.length ? 1 + (a[0] === 'chain') : 0)],
    // u.bglyph/u.cglyph: the remembered cell under the ball or chain, with its glyph
    ucell: [(c) => wireGlyph(c?.glyph), (g) => { const n = glyphNumber(g); return n == null ? null : { ...remembered_cell(n), glyph: n }; }],
    // files.c choose_passage()'s context.novel.pasg[MAXPASSAGES], the first count unused
    pasg: [(n) => n?.pasg?.slice(0, n.count) ?? [], (a) => ({ pasg: [...a, ...Array(30 - a.length).fill(0)] })],
    oref: [(o) => objectRef(o), (r) => objectOf(r)],
    travel: [(c) => (c?.x > 0 ? [c.x, c.y] : null), (t) => (t ? { x: t[0], y: t[1] } : { x: 0, y: 0 })],
    property: [(id) => PROPERTIES[id - 1][0], (key) => PROPERTIES.findIndex(([k]) => k === key) + 1],
    // a special level (s_level) by the level it describes
    special: [(s) => (s ? levelIdOf(s.dlevel) : null), (id) => (id && specialList().find((s) => levelIdOf(s.dlevel) === id)) || null],
};
// ---------------------------------------------------------------- FIELD TABLES
// A field row is "wirePath [enginePath [codec[=default]]]": the engine path is
// the wire path when left out or "=", the codec the table's when left out.
// Paths are dotted; an engine path "x,y" pairs two members as one [x, y]
// coordinate.
const fields = (text, codec = 'i') => text.trim().split('\n').map((line) => {
    const [wire, engine = '=', spec = codec] = line.trim().split(/\s+/);
    const [name, dflt] = spec.split('=');
    return { wire, engine: engine === '=' ? wire : engine, codec: CODECS[name],
        dflt: dflt === undefined ? undefined : JSON.parse(dflt) };
});
// Rows sharing a wire and an engine path prefix, written without them; a
// row without a codec takes `codec` (else the table's).
const prefixed = (prefix, path) => (prefix ? `${prefix}.${path}` : path);
const group = (wire, engine, rows, codec = '') => rows.trim().split('\n').map((line) => {
    const [w, e = '=', spec = codec] = line.trim().split(/\s+/);
    return `${prefixed(wire, w)} ${(e === '=' ? w : e).split(',').map((p) => prefixed(engine, p)).join(',')} ${spec}`;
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
function exportFields(o, table, out = {}) {
    for (const f of table) setPath(out, f.wire, f.codec[0](readEngine(o, f.engine) ?? f.dflt));
    return out;
}
function importFields(o, table, rec) {
    for (const f of table) {
        const v = getPath(rec, f.wire);
        if (v !== undefined) writeEngine(o, f.engine, f.codec[1](v));
    }
    return o;
}

// ---------------------------------------------------------------- HERO, PLAYER, OPTIONS, CONTEXT TABLES
// (FIELDS.md 4.2 IdentityState, 4.5 PlayerIdentity, 4.6 GameplayFlags,
// 5.1 Hero, 6.1 Monster, 12.1 CommandContextState, 12.2 HistoryState)
const ATTRS = ['strength', 'intelligence', 'wisdom', 'dexterity', 'constitution', 'charisma'];
// FIELDS.md 5.1 Hero: game.u members (C's struct you).
const HERO = fields(`
achievements uachieved achievements
position ux,uy xy
previousPosition ux0,uy0 xy
level uz ledger
previousLevel uz0 ledger
cameFromLevel ucamefrom level
destinationType utotype utotype
sicknessKinds usick_type sickness
health.current uhp
health.maximum uhpmax
health.peakMaximum uhppeak
energy.current uen
energy.maximum uenmax
energy.peakMaximum uenpeak
${group('experience', '', `
currentLevel ulevel
experiencePoints uexp s
highestLevelEver ulevelpeak
highestRecoverableLevel ulevelmax
scoreExperience urexp s
levelHpGains uhpinc gains
levelEnergyGains ueninc gains`)}
hunger.nutrition uhunger
hunger.category uhs hunger
movementPoints umovement
luck.base uluck
luck.carriedBonus moreluck
${group('prayer', '', `
blessingCooldown ublesscnt
godAnger ugangr
artifactGifts ugifts
blessing ublessed
invulnerable uinvulnerable b
demigodTurns udg_cnt`)}
${group('combatBonuses', '', `
armorClass uac
toHit uhitinc
damage udaminc
spellProtection uspellprot
spellProtectionRemaining usptime
spellProtectionInterval uspmtime`)}
${group('alignment', '', `
type ualign.type align
record ualign.record
abuse ualign.abuse
baseCurrent ualignbase.0 align
baseOriginal ualignbase.1 align`)}
direction.dx dx
direction.dy dy
direction.dz dz
moved umoved b
corridorTurnBias last_str_turn
visionRanges.night nv_range i=1
visionRanges.xray xray_range i=-1
visionRanges.unblindTelepathy unblind_telepat_range
trap.kind utraptype utrap
trap.remainingTurns utrap
swallowing.active uswallow b
swallowing.swallowedTurns uswldtim
riding.gallopTurns ugallop
riding.totalRidingTurns urideturns s
punishment.feltMask bc_felt
punishment.ball uball oref
punishment.chain uchain oref
punishment.displayOrder bc_order bcorder
punishment.ballUnderlyingGlyph bglyph ucell
punishment.chainUnderlyingGlyph cglyph ucell
mortality umortality
moneyAtStart umoney0 s
vaultTurns uinvault
sleepStartMove usleep s
lycanthropeSpecies ulycn species
graveAriseSpecies ugrave_arise species
confuseMonsterCharges umconf
creamBlindnessTurns ucreamed
inWater uinwater b
canSenseUnsafeFood uedibility b
lastCleansedMove ucleansed s
buried uburied b
undetected uundetected b
handedness uhandedness handed
${group('polymorph', '', `
baseSpecies umonster species
currentSpecies umonnum species
currentHp mh
maximumHp mhmax
remainingTurns mtimedone
savedHumanGender mfemale gender`)}
${group('conduct', 'uconduct', `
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
${group('roleplay', 'uroleplay', `
blind
nudist
deaf
pauper
rerollEnabled reroll
bonesFilesLoaded numbones i
rerollsUsed numrerolls i`, 'b')}
${group('events', 'uevent', `
minorOracle minor_oracle
majorOracle major_oracle
readTribute read_tribute
questCalled qcalled
questExpelled qexpelled
questCompleted qcompleted
castleTuneKnowledge uheard_tune i
openedCastleDrawbridge uopened_dbridge
invoked
enteredGehennom gehennom_entered
handOfElbereth uhand_of_elbereth i
demigod udemigod
vibratingSquare uvibrated
ascended
amuletWish amulet_wish`, 'b')}
${group('possessions', 'uhave', `
amulet
bell
book
candelabrum menorah
questArtifact questart`, 'b')}
${group('rooms', '', `
currentRooms urooms
previousRooms urooms0
enteredRooms uentered
currentShops ushops
previousShops ushops0
enteredShops ushops_entered
leftShops ushops_left`, 'rooms')}
skills.slots weapon_slots
skills.advances skills_advanced
skills.twoWeaponing twoweap b
${ATTRS.map((a, i) => `polymorph.savedHumanCurrentAttributes.${a} macurr.a.${i}
polymorph.savedHumanMaximumAttributes.${a} mamax.a.${i}`).join('\n')}
${ATTRS.map((a, i) => group(`attributes.${a}`, '', `
current acurr.a.${i}
maximum amax.a.${i}
exercise aexe.a.${i}
bonus abon.a.${i}
temporary atemp.a.${i}
temporaryTimeout atime.a.${i}`)).join('\n')}
`);

// FIELDS.md 6.1 Monster: the struct monst members every monster has.
const MONSTER = fields(`
id m_id monster
position mx,my xy
believedHeroPosition mux,muy xy
goal mgoal.x,mgoal.y xy
track mtrack mtrack
appearance m_ap_type,mappearance appearance
transitState mstate transit
wormState wormno worm
originalShapechangerSpecies cham species
hitPoints mhp
maximumHitPoints mhpmax
level m_lev
alignmentValue malign
movement
speed mspeed speed
intrinsicSpeed permspeed speed
lastMove mlstmv s
specialCooldown mspec_used
eatingTurns meating
tameness mtame
fleeTurns mfleetim
blindTurns mblinded
frozenTurns mfrozen
strategy mstrategy u
trapKnowledge mtrapseen s
intrinsicResistances mintrinsics s
extrinsicResistances mextrinsics s
observedHeroResistances seen_resistance s
wornMask misc_worn_check worn
weaponPreference weapon_check weapon
${group('statuses', '', `
female
invisible minvis
invisibilityBlocked invis_blkd
intrinsicallyInvisible perminvis
cancelled mcan
buried mburied
undetected mundetected
canSee mcansee
revived mrevived
cloned mcloned
vengeful mavenge
fleeing mflee
sleeping msleeping
stunned mstun
canMove mcanmove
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
generatedWithLevel mgenmklev`, 'b')}
`);

// FIELDS.md 6.1 MonsterExtra `pet`: C's edog block (mtmp.edog).
const PET = fields(`
lastDropMove droptime s
lastDropDistance dropdist
apport
lastWhistleMove whistletime s
hungryAtMove hungrytime s
previousGoal ogoal.x,ogoal.y xy
abuse
revivals
maximumHpPenalty mhpmax_penalty
heroTriedToKill killed_by_u b
`);

// FIELDS.md 4.5 PlayerIdentity, from the game's selections.
const PLAYER = fields(`
name plname str
role initrole role
race initrace race
gender flags.female gender
initialGender initgend gender
alignment initalign alignIndex
fruitName svp.pl_fruit str
catName flags.catname str
dogName flags.dogname str
horseName flags.horsename str
`);
// options.c's preferred_pet letter as the species it asks for; the importer
// reads pettype from the rc file again (FIELDS.md 4.5)
const PREFERRED_PETS = { d: 'little dog', c: 'kitten', h: 'pony' };

// FIELDS.md 4.6 GameplayFlags: C's flags and iflags option fields (defaults
// are options.c's, which this engine applies when a field is unset).
const OBJECT_CLASS_ORDER = [12, 5, 2, 3, 7, 9, 10, 8, 4, 11, 6, 13, 14, 15, 16];
const GAMEPLAY = fields(`
${group('', 'flags', `
acoustics = b=true
autoDig autodig
autoQuiver autoquiver
autoOpen autoopen b=true
beginner
mailEnabled mail b=true
bonesEnabled bones b=true
confirmTameAttack confirm b=true
debugMode debug
exploreMode explore
helpEnabled help b=true
tipsEnabled tips b=true
tutorialEnabled tutorial b=true
ignoreInterrupts ignintr
insuranceCheckpoint checkpoint b=true
constantInventoryLetters invlet_constant b=true
mentionDecor mention_decor
mentionWalls mention_walls
timedDelay nap
pickupDropped dropped_nopick nb=true
pickup
pickupStolen pickup_stolen b=true
pickupThrown pickup_thrown b=true
pushOldWeapon pushweapon
quickFarsight quick_farsight
restOnSpace rest_on_space
safePet safe_pet b=true
safeWait safe_wait b=true
armorStatus armorstatus
darkRoom dark_room b=true
goldUsesUnknownClass goldX
implicitUncursed implicit_uncursed b=true
litCorridor lit_corridor
showOwnScores end_own
showExperience showexp
showScore showscore
showVersion showvers
silentBell silent b=true
sortInventory sortpack b=true
sparkleEffects sparkle b=true
standoutMore standout
terrainStatus terrainstatus
showTime time
tombstone = b=true
verboseCombat verbose b=true
weaponStatus weaponstatus
showHeroAsRace showrace
travelCommandEnabled travelcmd b=true
fruitCreated made_fruit
fireAssist fireassist b=true
extendedCommandMenu extmenu
locationCommandMenu herecmd_menu
statusUpdates status_updates b=true
accessibleMessages accessiblemsg
eightBitInput eight_bit_tty
inventorySelectionMenus force_invmenu
popupDialogs popup_dialog
announceMonsterSpots spot_monsters
announceMapChanges mention_map
paranoidConfirmations paranoia_bits s=3104
versionComponents versinfo s=1
autoUnlockActions autounlock s=2
pileLimit pile_limit i=5
scoreListTop end_top i=3
scoreListAround end_around i=2
pickupBurden pickup_burden pburden
vanquishedSort vanq_sortmode vanq
suppressAlertsBefore suppress_alert version
discoverySort discosort disco="o"
lootSort sortloot loot="l"
inventoryClassOrder inv_order classes=${JSON.stringify(OBJECT_CLASS_ORDER)}
pickupClasses pickup_types symbols
menuStyle menustyle menu
lootLetterStyle lootabc lootabc
runDisplayMode runmode str="run"
${['inventory', 'attributes', 'vanquished', 'genocided', 'conduct', 'overview'].map((k, i) =>
        `disclosurePolicy.${k} end_disclose.${i} disclose="n"`).join('\n')}`, 'b')}
${group('', 'iflags', `
commandAssistance cmdassist b=true
autoDescribe autodescribe b=true
combineMetaEscape altmeta
queryMenus query_menu
showDamageMessages showdamage
messageHistoryLimit msg_history i=20
previousMessageDisplay prevmsg_window prevmsg="s"
showPriceQuotes pricequotes
menuInvertBehavior menuinvertmode menuinv=1
directionKeyLayout num_pad,num_pad_mode numpad`, 'b')}
announceMonsterMovement a11y.mon_movement b
`);
// The rc file's BIND=, MSGTYPE= and AUTOPICKUP_EXCEPTION= rules (FIELDS.md
// 4.6); the importer reads them from the rc file again.  C keeps the last two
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
const LOG_ENTRY = fields(`
move turn s
text = nul
attributes flags gamelog
`);
// FIELDS.md 12.2 HistoryState: the message ring, pending line and wish ring
// (zap.js) are handled in exportHistory()/applyHistory(); these are the scalars.
const HISTORY = fields(`
repeatSuppressionMessage _prevmsg str
versionInformationInitialized lua_ver luaver
lastMessageKind last_msg msgkind
lastHidingMonster last_hider monster
warningArtifactVisibleMonsterCount warn_obj_cnt
lastCannibalismCheckMove _ate_brains s
whatDoesIntroShown _dowhatdoes_once b
lastMentionedDecor iflags.prev_decor terrain
simpleOptionsHelpEnabled _simple_options_help b
autoSelectHintWithoutConfirmationCount gi.A_first_hint
autoSelectHintWithConfirmationCount gi.A_second_hint
`);
// The C function statics of HistoryState, kept in their modules' variables
// and reached through the names those modules give undo_vars() (undo.js).
const STATICS = fields(`
returningWeaponMessageCooldownMove do_not_annoy s
elementalSiegeMessageCooldownMove elemental_clog_msgmv s
nextCleaverSweepDirection cleave_clockwise sweep
pendingDelayedShapeChange mvl_change shape
`);
// FIELDS.md 4.2 IdentityState: id counters (C's context.ident, hero_seq;
// decl.c starts hero_seq at 1 << 3, which this engine leaves unset until the
// hero's first timed action).
const IDENTITY = fields(`
nextEntity context_ident s
heroSequence hero_seq s=8
`);

// FIELDS.md 12.1 CommandContextState: C's svc.context.
const CONTEXT = fields(`
nextClairvoyanceMove seer_turn s
nextAttributeCheckMove next_attrib_check s=600
randomizedEscapeIntroducer rndencode
startingPet startingpet_mid monster
startingPetSpecies startingpet_typ species
lifeLists.seenUpClose lifelist.total_seen_upclose s
lifeLists.photographed lifelist.total_photographed s
currentFruit current_fruit fruit
wizardCount no_of_wizards
mysteriousForceCounter mysteryforce
warningLevel warnlevel i=1
lastSnickersneeMove snickersnee_turn s
lastStethoscopeMove stethoscope_seq s
tipsShown tips s
jingle = str
heroMovesThisCycle move b
madeAmulet made_amulet b
runMode run runmodes
${group('digging', 'digging', `
effort = i
level = level
position pos.x,pos.y xy
lastDigMove lastdigtime s
down
chewing chew
warned
quiet quiet`, 'b')}
tin.usedTurns tin.usedtime
tin.requiredTurns tin.reqtime
tin.object tin.tin oref
spellbook.remainingDelay spbook.delay
spellbook.object spbook.book oref
${group('takeoff', 'takeoff', `
remainingMask mask s
currentMask what s
remainingDelay delay
cancelledPuttingOn cancelled_don b
verb disrobing str`)}
${group('meal', 'victual', `
usedTurns usedtime i
requiredTurns reqtime i
nutritionPerTurnCode nmod i
couldChoke canchoke
fullWarningGiven fullwarn
eating
resetAtTurnEnd doreset
object piece oref`, 'b')}
${group('engraving', 'engraving', `
text = str
nextCharacterIndex nextc
position pos.x,pos.y xy
actionCount actionct
type = engr
stylus = oref`)}
splitObjects.parent objsplit.parent_oid oid
splitObjects.child objsplit.child_oid oid
novel.passageIndices novel pasg
novel.object novel.id oid
novel.passageCount novel.count
${group('achievementTracking', 'achieveo', `
minesPrize mines_prize_oid
sokobanPrize soko_prize_oid
castlePrize castle_prize_oid
minetownReached minetn_reached b`, 'oid')}
warningTarget.objectTraits warntype.obj traits
warningTarget.polymorphedTraits warntype.polyd traits
tribute.enabled = b=true
`);

// The rest of CommandContextState: C globals outside svc.context, and the
// svc.context.tribute flags shknam.js and sounds.js keep on game.
const GAME_CONTEXT = fields(`
tribute.bookStocked _tribute_bookstock b
tribute.deathNoticed _tribute_Deathnotice b
inventoryLetterCursor gl.lastinvnr i=51
lastHitPosition bhitpos.x,bhitpos.y xy
lastMonsterCombatNoiseMove noisetime s
lastMonsterCombatNoiseWasFar far_noise b
lastWarningWailMove _wailmsg s
lastShopkeeperFollowMessageMove followmsg s
makeObjectTrapWarningCount mkot_trap_warn_count
lastBoulderPushMessageMove _bldrpushtime s
lastPushedBoulder _bldrpush_oid oid
lastReportedBurden _oldcap burden
monsterAlignmentCacheMove _align_shift_moves s
monsterAlignmentCacheSpecialLevel _align_shift_lev special
rememberedTravelTarget iflags.travelcc travel
unsafeWaitWarningCount _did_nothing_flag
unsafeSearchWarningCount _already_found_flag
`);

// FIELDS.md 5.1 `properties`: [registry key, youprop.h name] of every
// u.uprops[] slot, in prop.h order.  The engine keeps a slot's words as
// u.uprops.H<name> (also bare <name>), E<name> and B<name>; an intrinsic the
// current form grants (FROMFORM) lives in u.formprops instead (Stun as Stunned).
const PROPERTY_KEYS = vocab('property');
const PROPERTIES = ('Fire_resistance,Cold_resistance,Sleep_resistance,Disint_resistance,Shock_resistance,' +
    'Poison_resistance,Acid_resistance,Stone_resistance,Drain_resistance,Sick_resistance,Invulnerable,Antimagic,Stun,' +
    'Confusion,Blinded,Deaf,Sick,Stoned,Strangled,Vomiting,Glib,Slimed,Hallucination,Halluc_resistance,Fumbling,' +
    'Wounded_legs,Sleepy,Hunger,See_invisible,Telepat,Warning,Warn_of_mon,Undead_warning,Searching,Clairvoyant,' +
    'Infravision,Detect_monsters,Blnd_resist,Adornment,Invis,Displaced,Stealth,Aggravate_monster,Conflict,Jumping,' +
    'Teleportation,Teleport_control,Levitation,Flying,Wwalking,Swimming,Magical_breathing,Passes_walls,' +
    'Slow_digestion,Half_spell_damage,Half_physical_damage,Regeneration,Energy_regeneration,Protection,' +
    'Protection_from_shape_changers,Polymorph,Polymorph_control,Unchanging,Fast,Reflecting,Free_action,Fixed_abil,' +
    'Lifesaved').split(',').map((name, i) => [PROPERTY_KEYS[i + 1], name]);
const FROMFORM = 0x10000000;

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
const STREAM = fields(`
accumulator a hex
lastResult b hex
counter c hex
remaining n
memory m hexes
results r hexes
`);
const exportStream = (ctx) => exportFields(ctx, STREAM, { algorithm: 'isaac64', algorithmVersion: 1, wordEncoding: 'u64-lower-hex-16' });
const importStream = (s) => importFields({}, STREAM, s);

// ---------------------------------------------------------------- OBJECTS
// FIELDS.md 7.1 Object: the fields every object has, then the ones its type
// selects (registry `stateKind`).
const OBJECT = fields(`
id o_id oid
quantity quan s
weight owt i
age = s
wornMask owornmask s
nutritionRemaining oeaten i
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
lossReason how_lost lost
inventoryLetter invlet str
condition.primaryDamage oeroded i
condition.secondaryDamage oeroded2 i
condition.damageProof oerodeproof
condition.rechargeCount recharged i
condition.locked olocked
condition.broken obroken
condition.onIce on_ice
`, 'b');
// obj.h:130-136: on these types C's erosion/broken bits are the flags this
// engine names separately.  [condition field, member, engine name, applies]
const BIT_ALIASES = [['primaryDamage', 'oeroded', 'orotten', (o) => o.oclass === 7],
    ['primaryDamage', 'oeroded', 'odiluted', (o) => o.oclass === 8], ['secondaryDamage', 'oeroded2', 'norevive', (o) => o.oclass === 7],
    ['broken', 'obroken', 'degraded_horn', (o) => OBJECT_KEYS[o.otyp] === 'unicorn horn'],
    ['rechargeCount', 'recharged', 'on_ice', (o) => OBJECT_KEYS[o.otyp] === 'corpse']]; // obj.h:103 on_ice
const SPECIES_STATE = fields('species corpsenm species\ngender spe corpstat'), SPECIES_ONLY = fields('species corpsenm species');
const STATE_FIELDS = {
    enchantment: fields('enchantment spe'),
    charges: fields('charges spe'),
    corpse: SPECIES_STATE,
    figurine: SPECIES_STATE,
    statue: SPECIES_STATE,
    'candy wrapper': fields('wrapper spe candy'),
    egg: SPECIES_ONLY,
    tin: SPECIES_ONLY,
    fruit: fields('fruit spe fruit'),
    towel: fields('wetness spe'),
    candelabrum: fields('attachedCandles spe'),
    'magic lamp': fields('djinniPresent spe b'),
    leash: fields('leashedMonster leashmon mref'),
    'potion origin': fields('fromSink fromsink b'),
    'spellbook study': fields('studyCount spestudied'),
    novel: fields('novelIndex novelidx i=-1\nstudyCount spestudied'),
    // the kinds C keeps in obj->spe as one of a few values (mkobj.c mksobj(),
    // mkroom.c's royal coffers, pickup.c, objnam.c, write.c)
    'light origin': fields('transformedFromSpecialLight spe light'),
    'special container': fields('specialContents spe box'),
    'scare monster scroll': fields('pickupState spe scare'),
    'mail scroll': fields('provenance spe mail'),
    venom: fields('createdByHero spe flag'),
    'stack variant': fields('stackVariant spe'),
};
const GENERIC_OBJECTS = 18; // objects[1..17] are the per-class generic entries
const TIN_PREPARATIONS = vocab('tinPreparation');
// The registry's `stateKind` per otyp; a module's added type takes the kind
// of the type it is like.
const STATE_KINDS = REGISTRY.enums.object.reduce((kinds, e) => { kinds[e.cIndex] = e.stateKind; return kinds; }, []);
const stateKind = (otyp) => (objects[otyp].mod_like != null ? stateKind(objects[otyp].mod_like) : STATE_KINDS[otyp] ?? 'none');

// ---------------------------------------------------------------- TIMERS
// FIELDS.md 10.3.  Object timers live on their object (mkobj.js obj.timers),
// melt-ice timers on their level (level.level_timers); C's single queue is
// those records in deadline order, ties by queue place (seq, mkobj.js
// timer_ids()); the id is C's tid.  The queue is batched by owner: the global
// and current-level timers first, then each stored level's in ledger order
// (bundles are listed that way).  Import numbers seq down the queue.
const TIMER_ACTIONS = vocab('timerAction');
function* walkObjects(list) {
    for (const o of list ?? []) { yield o; yield* walkObjects(o.cobj); }
}
function exportTimers(bundles) {
    const out = [];
    let batch = 0;
    const add = (t, target, kind = 'object', action = t.action) => out.push({ id: `timer:${t.tid}`, deadline: String(t.when),
        kind, action: TIMER_ACTIONS[action], target, batch, seq: t.seq });
    const scan = (list, prefix) => {
        for (const o of walkObjects(list))
            for (const t of obj_timer_list(o)) add(t, { $ref: `${prefix}#/entities/objects/${objectId(o)}` });
    };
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
// lights on carried objects or on the hero travel with the hero (global).
// A light is named for what it is attached to.
const lightIsGlobal = (ls) => (ls.type === LS_OBJECT ? (game.invent ?? []).includes(ls.id) : ls.id === YOU);
function exportLights(bundles, levelParts, globalEntities) {
    const order = [];
    bundles.forEach(([levelId, { level }], i) => {
        const part = levelParts[i];
        for (const ls of level.light_base ?? []) {
            const global = lightIsGlobal(ls), prefix = global ? '' : levelId;
            const target = ls.id === YOU ? null : ls.type === LS_OBJECT ? `objects/${objectId(ls.id)}` : `monsters/${monsterId(ls.id)}`;
            const id = `light:${target?.split('/')[1] ?? 'hero'}`;
            // the target shares the light's part, so its ref is part-local
            const rec = { id, radius: ls.range, target: target && { $ref: `#/entities/${target}` } };
            if (ls.id === YOU) rec.heroAttached = true;
            (global ? globalEntities : (part.entities.lightSources ??= {}))[id] = rec;
            if (!global) (part.ordering.lightSources ??= []).push(id);
            order.push({ $ref: `${prefix}#/entities/lightSources/${id}` });
        }
    });
    return order;
}
// The current level's chain is the global order's own batch: global lights and
// the current level's, in order; other levels keep their part's order.
function importLights(record, bundles) {
    const { parts, manifest } = record.game, g = parts.global;
    const make = (r, partId) => {
        const key = r.target?.$ref.split('/').pop();
        const id = !r.target ? YOU : r.target.$ref.includes('/objects/') ? objectsById.get(key)
            : bundles.get(partId).level.monsters.find((m) => monsterId(m) === key);
        return { next: null, x: 0, y: 0, range: r.radius, type: r.target?.$ref.includes('/objects/') ? LS_OBJECT : LS_MONSTER, id, flags: 0 };
    };
    for (const [levelId, b] of bundles) {
        const refs = levelId === manifest.currentLevel
            ? (g.ordering?.lightSources ?? []).map((r) => r.$ref.split('#')).filter(([p]) => !p || p === levelId)
            : (parts[levelId].ordering?.lightSources ?? []).map((id) => [levelId, `/entities/lightSources/${id}`]);
        b.level.light_base = refs.map(([p, path]) => make((p ? parts[p] : g).entities.lightSources[path.split('/').pop()], p || levelId));
    }
}

const objectId = (o) => `object:${o.o_id}`;
const monsterId = (m) => `monster:${m.m_id}`;
// The imported object a $ref names (the record's objects, by id).
let objectsById = new Map();
const objectOf = (r) => (r ? objectsById.get(r.$ref.split('/').pop()) ?? null : null);
// Entity records keyed by their ids.
const entityMap = (list, id, rec) => Object.fromEntries(list.map((x) => [id(x), rec(x)]));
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
            [o.globby ? 'billingWeight' : 'associatedIdentity']: o.globby ? o.oextra?.omid || null : CODECS.monster[0](o.oextra?.omid) },
    });
    rec.condition.hazardActive = !!(o.opoisoned || o.otrapped);
    for (const [wire, , name, on] of BIT_ALIASES) if (on(o) && o[name]) rec.condition[wire] ||= wire === 'broken' || 1;
    if (placement.kind === 'migrating') rec.wornMask = '0'; // owornmask holds the arrival code
    rec.nameSource = !o.oextra?.oname ? 'none' : o.oartifact ? 'artifact' : o.ghostly ? 'bones' : 'player';
    exportFields(o, state, rec);
    // The schema cannot pick an added type's state arm by its `type`, so its
    // defaulted (zero) state fields are left out as the reference writes them.
    if (objects[o.otyp].mod_id) for (const f of state) if (rec[f.wire] === 0) delete rec[f.wire];
    if (kind === 'statue' && o.spe & 4) rec.historic = true;
    // FIELDS.md 7.1 egg arm: spe 1 laid by the hero (sit.c), 2 blessed royal jelly (apply.c:3670)
    if (kind === 'egg') [rec.laidByHero, rec.royalJellyUpgraded] = [o.spe === 1, o.spe === 2];
    if (kind === 'tin') { // eat.c tin_variety(): spe 1 spinach, -1-n preparation n
        rec.tinContents = o.spe === 1 ? 'spinach' : o.corpsenm >= 0 ? 'monster' : 'empty';
        rec.preparation = o.spe < 0 ? TIN_PREPARATIONS[-o.spe - 1] : null;
    }
    return rec;
}
// Every object a part owns, containers before their contents, as
// [object, placement] pairs.
function* ownedObjects(list, placement) {
    for (const o of list || []) {
        yield [o, placement];
        yield* ownedObjects(o.cobj, { kind: 'contained', container: ref('objects', objectId(o)) });
    }
}
const inventoryOf = (m) => [...ownedObjects(m.minvent, { kind: 'monster-inventory', monster: ref('monsters', monsterId(m)) })];
// mkobj.c add_to_migration(): the destination in ox/oy, the arrival code in
// owornmask, the delivery species (M2 flags) in migr_species.
const MIGR_FLAGS = bitFlags({ doNotBreak: 1024, doNotScatter: 2048, toSpecies: 4096, leftovers: 8192 });
function migrationPlacement(o) {
    const code = o.owornmask | 0, species = o.migr_species > 0 ? o.migr_species : 0;
    const address = (dnum, dlevel) => (dlevel > 0 ? levelAddress(ledger_no({ dnum, dlevel })) : null);
    return { kind: 'migrating', destination: address(o.ox, o.oy), // none for species deliveries
        migrationOrigin: address(o.omigr_from_dnum | 0, o.omigr_from_dlevel | 0),
        arrival: ARRIVALS[code & 1023], ...MIGR_FLAGS[0](code), migrationTraits: CODECS.traits[0](species) };
}
function importMigrationPlacement(o, p) {
    const at = (a) => (a ? ledgerLevel(a.ledger) : { dnum: 0, dlevel: 0 }), to = at(p.destination), from = at(p.migrationOrigin);
    Object.assign(o, { where: OBJ_MIGRATING, ox: to.dnum, oy: to.dlevel, omigr_from_dnum: from.dnum, omigr_from_dlevel: from.dlevel,
        owornmask: MIGR_FLAGS[1](p) | ARRIVALS.indexOf(p.arrival), migr_species: CODECS.traits[1](p.migrationTraits ?? []) || NON_PM });
}
function exportObjects(pairs) {
    return Object.fromEntries([...pairs].map(([o, placement]) => [objectId(o), exportObject(o, placement)]));
}

// Rebuild objects from their records; the caller links them into their
// owners' lists.
function importObject(rec) {
    const otyp = objectByKey(rec.type);
    const o = importFields({ otyp, oclass: objects[otyp].oclass, corpsenm: NON_PM, spe: 0,
        ox: 0, oy: 0, where: OBJ_FREE, ocarry: null, ocontainer: null }, OBJECT, rec);
    importFields(o, STATE_FIELDS[stateKind(otyp)] ?? [], rec);
    if (rec.historic) o.spe |= 4; // hack.h CORPSTAT_HISTORIC
    if (rec.laidByHero || rec.royalJellyUpgraded) o.spe = rec.laidByHero ? 1 : 2;
    if (rec.tinContents) o.spe = rec.tinContents === 'spinach' ? 1 : rec.preparation ? -1 - TIN_PREPARATIONS.indexOf(rec.preparation) : 0;
    if (rec.position) [o.ox, o.oy] = rec.position;
    if (rec.placement.kind === 'migrating') importMigrationPlacement(o, rec.placement);
    if (rec.artifact) o.oartifact = artifactIndex(rec.artifact);
    if (rec.condition?.hazardActive) o[o.oclass === 2 ? 'opoisoned' : 'otrapped'] = true;
    for (const [, member, name, on] of BIT_ALIASES) if (on(o)) { o[name] = o[member] ? 1 : 0; o[member] = 0; }
    const { givenName, attachedMonster, associatedIdentity, billingWeight } = rec.extra ?? {};
    if (givenName || attachedMonster || associatedIdentity || billingWeight) o.oextra = { oname: givenName || null, omailcmd: null,
        omonst: attachedMonster ? Object.assign(importMonster(attachedMonster), { data: null }) : null,
        omid: billingWeight || CODECS.monster[1](associatedIdentity) };
    return o;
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
const DOOR_STATES = { doorway: 0, broken: 1, open: 2, closed: 4, locked: 8 };
const doorState = (l) => Object.keys(DOOR_STATES).find((k) => DOOR_STATES[k] === (l.doormask & 15)) ?? null;
// [wire, member, bit, terrain]: a boolean column kept as one bit of a member
// that means it only on that terrain.  C's five rm.flags bits are one word
// that each terrain names in part (FIELDS.md 9.8); the wall bits name dig and
// pass-wall resistance only on stone, walls, trees and bars, and other
// terrain that does not spend them on its own state keeps them as residue.
// Stairs and ladders keep none: making one assigns `ladder`, the whole word
// (mklev.c mkstairs()).  Ice made into other terrain keeps its icedpool bits.
const wallBits = (l) => l.typ <= TREE || l.typ === IRONBARS;
const wallResidue = (l) => (l.typ <= SDOOR || [DRAWBRIDGE_UP, IRONBARS, DOOR, ALTAR, ICE, DRAWBRIDGE_DOWN, STAIRS, LADDER].includes(l.typ) ? 0 : (l.wall_info | l.icedpool) & 24);
const BIT_COLUMNS = [
    ['wallNonDiggable', 'wall_info', 8, wallBits], ['wallNonPassable', 'wall_info', 16, wallBits],
    ['doorTrapped', 'doormask', 16],
    ['fountainBlessed', 'blessedftn', 1, FOUNTAIN], ['fountainLooted', 'looted', 1, FOUNTAIN],
    ['fountainWarned', 'looted', 2, FOUNTAIN], ['sinkLootedPudding', 'looted', 1, SINK],
    ['sinkLootedDishwasher', 'looted', 2, SINK], ['sinkLootedRing', 'looted', 4, SINK],
    ['treeLooted', 'looted', 1, TREE], ['treeSwarmReleased', 'looted', 2, TREE],
    ['throneLooted', 'looted', 1, THRONE], ['graveEmpty', 'emptygrave', 1, GRAVE],
    ['graveDisturbed', 'disturbed', 1, GRAVE], ['altarShrine', 'altarmask', 8, ALTAR],
    ['altarSanctum', 'altarmask', 16, ALTAR], ['digDownAllowed', 'candig', 1],
    ['arborealSecretDoor', 'arboreal_sdoor', 1], ['lit', 'lit', 1], ['wasLit', 'waslit', 1], ['roomEdge', 'edge', 1],
];
const ALTAR_MASKS = { unaligned: 0, chaotic: 1, neutral: 2, lawful: 4 };
const onTerrain = (...types) => (l) => types.includes(l.typ);
const isDrawbridge = onTerrain(DRAWBRIDGE_UP, DRAWBRIDGE_DOWN);
// A column naming the bits `mask` of `member` by `values`, where `on(loc)`.
const maskColumn = (wire, member, mask, values, on = () => true) => [wire, null,
    (l) => (on(l) ? Object.keys(values).find((k) => values[k] === (l[member] & mask)) ?? null : null),
    (l, v) => { if (v) l[member] = (l[member] & ~mask) | values[v]; }];
// [wire, default, read(loc), write(loc, value)] for the other columns.
const MAP_COLUMNS = [
    ['terrain', 'stone', (l) => TERRAIN[l.typ], (l, v) => { l.typ = TERRAIN.indexOf(v); }],
    ['seenDirections', 0, (l) => l.seenv | 0, (l, v) => { l.seenv = v; }],
    // Residue: a staircase's direction (C keeps it in the ladder bits, which
    // no stairs field names) and wall bits the terrain leaves unnamed.
    ['terrainTransitionResidue', 0, (l) => (l.typ === STAIRS ? l.ladder & 7 : 0) | wallResidue(l),
        (l, v) => { if (v & 7) l.ladder = v & 7; if (v & 24) l.wall_info |= v & 24; }],
    ['room', null, (l) => (l.roomno >= ROOMOFFSET ? `room:${l.roomno - ROOMOFFSET}` : null),
        (l, v) => { if (v) l.roomno = entityNumber(v) + ROOMOFFSET; }],
    maskColumn('roomMembershipSearch', 'roomno', -1, valued('roomMembershipSearch')),
    ['orientation', null, (l) => (l.horizontal ? 'horizontal' : hasOrientation(l) ? 'vertical' : null),
        (l, v) => { l.horizontal = v === 'horizontal'; }],
    ['wallMode', null, (l) => (isWall(l) || l.typ === SDOOR ? l.wall_info & 7 : null),
        (l, v) => { if (v != null) l.wall_info = (l.wall_info & ~7) | v; }],
    ['doorState', null, (l) => (l.typ === DOOR ? doorState(l) : l.typ === SDOOR && l.doormask & 8 ? 'locked' : null),
        (l, v) => { if (v) l.doormask = (l.doormask & 16) | DOOR_STATES[v]; }],
    ['ladderDirection', null, (l) => (l.typ === LADDER ? (l.ladder & 2 ? 'down' : 'up') : null),
        (l, v) => { if (v) l.ladder = v === 'down' ? 2 : 1; }],
    maskColumn('iceOrigin', 'icedpool', -1, valued('iceOrigin'), onTerrain(ICE)),
    maskColumn('altarAlignment', 'altarmask', 7, ALTAR_MASKS, onTerrain(ALTAR)),
    maskColumn('drawbridgeDirection', 'drawbridgemask', 3, { north: 0, south: 1, east: 2, west: 3 }, isDrawbridge),
    maskColumn('drawbridgeSubstrate', 'drawbridgemask', 28, valued('drawbridgeSubstrate'), isDrawbridge),
    ...BIT_COLUMNS.map(([wire, member, bit, typ]) => [wire, false,
        (l) => (typ === undefined || (typ.call ? typ(l) : l.typ === typ)) && !!(l[member] & bit),
        (l, v) => { if (v) l[member] = typeof l[member] === 'boolean' || (l[member] | 0) | bit; }]),
];
// FIELDS.md 9.8 ShopDamage: shk.js add_damage() keeps a copy of the square
// as it was (`old`); its TerrainFlagState is that copy's terrain and flag columns.
const TERRAIN_FLAGS = MAP_COLUMNS.filter(([w]) => w in SCHEMA.$defs.terrainFlagState.properties);
const SHOP_DAMAGE = fields(`
createdMove when s
repairCost cost s
position place.x,place.y xy`);
const exportDamage = (d) => exportFields(d, SHOP_DAMAGE,
    { originalTerrain: Object.fromEntries(TERRAIN_FLAGS.map(([w, , read]) => [w, read(d.old)])) });
function importDamage(rec) {
    const old = {};
    for (const [w, , , write] of TERRAIN_FLAGS) write(old, rec.originalTerrain[w]);
    return importFields({ typ: old.typ, old }, SHOP_DAMAGE, rec);
}

// Squares in cell order: y outer, x inner (FIELDS.md `row-major-yx`).
function forCells(lev, fn) {
    for (let y = 0; y < ROWNO; y++) for (let x = 0; x < COLNO; x++) fn(lev.locations[x][y], x, y, y * COLNO + x);
}
function exportMap(lev, lastseentyp) {
    const columns = {}, memory = {};
    for (const [wire, dflt, read] of MAP_COLUMNS) {
        const col = [];
        forCells(lev, (l) => col.push(read(l)));
        if (col.some((v) => v !== dflt)) columns[wire] = col;
    }
    const glyphs = [], seen = [];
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
        for (const [wire, , , write] of MAP_COLUMNS) {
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
const SHOPKEEPER = fields(`
shopRoom shoproom roomno
shopLevel shoplevel level
robbed = s
credit = s
debit = s
loan = s
shopType shoptype room
following = b
surcharge = b
dismissKops dismiss_kops b
homePosition shk.x,shk.y xy
doorPosition shd.x,shd.y xy
visitCount visitct
breakSequence break_seq
sequenceWasPeaceful seq_peaceful b
occupancyRecheckPending bill_p recheck
customerName customer str
shopkeeperName shknam str
`);
const PRIEST = fields(`
shrineRoom shroom roomno
shrineLevel shrlevel level
shrineAlignment shralign align
shrinePosition shrpos.x,shrpos.y xy
lastIntoneMove intone_time s
lastEnterMove enter_time s
lastHostileMove hostile_time s
lastPeacefulMove peaceful_time s
cheapskateCount cheapskate_count
`);
const MINION = fields(`
alignment min_align align
renegade = b
`);
const BILL = fields(`
objectId bo_id oid
usedUp useup b
unitPrice price s
usedQuantity bquan s
`);
// [wire, mextra member, table]
const EXTRAS = [['shopkeeper', 'eshk', SHOPKEEPER], ['priest', 'epri', PRIEST], ['minion', 'emin', MINION]];

// dog.c migrate_to_level() parks the destination in mux/muy and the arrival
// code, preferred spot and origin in mtrack[0..2].
const ARRIVALS = vocab('migrationArrival');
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
    const rec = exportFields(m, MONSTER, {
        species: monsterKey(m.data.pmidx), placement: 'floor',
        inventory: (m.minvent || []).map(objectId), wielded: m.mw ? ref('objects', objectId(m.mw)) : null,
        extra: { givenName: m.mextra?.mgivenname || null }, gearRecheckPending: !!(m.misc_worn_check & I_SPECIAL),
    });
    if (m.mstate & MON_MIGRATING) exportMigration(m, rec);
    // the species of a mimicked corpse, statue, ... (mextra.mcorpsenm)
    if ((m.m_ap_type & 7) === 2 && SPECIES_OBJECTS.has(stateKind(m.mappearance)))
        rec.appearance.objectSpecies = MCORPSENM(m) >= 0 ? monsterKey(MCORPSENM(m)) : null;
    if (m.edog) rec.extra.pet = exportFields(m.edog, PET, { parentMonster: monsterId(m) });
    for (const [wire, member, table] of EXTRAS) {
        const e = m[member] ?? m.mextra?.[member];
        if (e) rec.extra[wire] = exportFields(e, table, { parentMonster: monsterId(m) });
    }
    const shk = m.eshk ?? m.mextra?.eshk;
    if (shk) rec.extra.shopkeeper.bill = (shk.bill ?? []).slice(0, shk.billct).map((bp) => exportFields(bp, BILL));
    return rec;
}
function importMonster(rec) {
    const mnum = monsterByKey(rec.species);
    const m = importFields({ mnum, data: monster_by_pmidx(mnum), mtrack: [], mstate: 0, cham: NON_PM }, MONSTER, rec);
    if (rec.gearRecheckPending) m.misc_worn_check |= I_SPECIAL;
    if (rec.destinationLevel) importMigration(m, rec);
    if (rec.appearance?.objectSpecies) set_mcorpsenm(m, monsterByKey(rec.appearance.objectSpecies));
    if (rec.extra?.givenName) (m.mextra ??= {}).mgivenname = rec.extra.givenName;
    if (rec.extra?.pet) m.edog = importFields({ parentmid: m.m_id, ogoal: { x: 0, y: 0 } }, PET, rec.extra.pet);
    for (const [wire, member, table] of EXTRAS) {
        const r = rec.extra?.[wire];
        if (r) m[member] = (m.mextra ??= {})[member] = importFields({}, table, r);
    }
    const bill = rec.extra?.shopkeeper?.bill;
    if (bill) Object.assign(m.eshk, { bill: bill.map((b) => importFields({}, BILL, b)), billct: bill.length });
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
const MAXNROFROOMS = 40, MSROOMS = (MAXNROFROOMS + 1) * 2;
// FIELDS.md 8.1 LevelDocument `flags`: C's level.flags.
const LEVEL_FLAGS = fields(`
fountainCount nfountains i
sinkCount nsinks i
temperature = i
stasisUntilMove stasis_until s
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
`, 'b');
// A rectangle (lowX, highX, lowY, highY) over C's lx, hx, ly, hy members,
// optionally prefixed (the exclusion box's nlx, ...).
const RECT = (wire, n = '') => group(wire, '', `lowX ${n}lx\nhighX ${n}hx\nlowY ${n}ly\nhighY ${n}hy`);
// FIELDS.md 8.3 Room: C's struct mkroom (subrooms numbered past MAXNROFROOMS).
const ROOM = fields(`
${RECT('bounds')}
type rtype room
originalType orig_rtype room
lit rlit b
needsFilling needfill b
needsJoining needjoining b
firstDoorIndex fdoor
doorCount doorct
irregular = b
roomNumberIndex roomnoidx_c
`);
// FIELDS.md 9.1 Trap: C's struct trap.
const TRAP = fields(`
type ttyp trap
position tx,ty xy
seen tseen b
triggeredOnce once b
madeByHero madeby_u b
`);
// The fields only some trap types have.
const TRAP_DETAILS = {
    'rolling boulder trap': fields('launchPosition launch.x,launch.y xy\nsecondaryLaunchPosition launch2.x,launch2.y xy'),
    'squeaky board': fields('noteIndex tnote'),
    pit: fields('adjacentPitMask conjoined'),
    'spiked pit': fields('adjacentPitMask conjoined'),
    'teleportation trap': fields('destinationPosition teledest.x,teledest.y xy'),
};
// FIELDS.md 9.2 Engraving: C's struct engr.
const ENGRAVING = fields(`
type engr_type engr
position engr_x,engr_y xy
completionMove engr_time s
actualText = str
rememberedText = str
pristineText = str
guardsObjects guardobjects b
wipeproof nowipeout b
read eread b
revealed erevealed b
`);
// wipe_engr_at() walks C's text pointer past leading blanks (engrave.js
// engr_off): the current level writes the whole buffer as recoverableText, a
// level left behind its saved buffer as the text itself (FIELDS.md 9.2).
function exportEngraving(e, id, current) {
    const rec = exportFields(e, ENGRAVING, { id });
    if (e.engr_off) rec[current ? 'recoverableText' : 'actualText'] = ' '.repeat(e.engr_off) + rec.actualText;
    return rec;
}
const importEngraving = (rec) => importFields({ engr_off: rec.recoverableText ? rec.recoverableText.length - rec.actualText.length : 0 },
    ENGRAVING, rec);
// FIELDS.md 9.3 Stairway: C's stairway chain (game.stairs).
const STAIRWAY = fields(`
position sx,sy xy
destinationLevel tolev level
up = b
ladder isladder b
traversedByHero u_traversed b
`);
// FIELDS.md 3.5 ExclusionZone.
const EXCLUSION = fields(`
type zonetype exclusion
${RECT('rectangle')}
`);
// goto_level()'s arrival area (updest, dndest) and the box inside it to avoid.
const DESTINATION = fields(`
${RECT('area')}
${RECT('exclusionArea', 'n')}
`);

// FIELDS.md 9.7 Region: a gas cloud (region.js); its remaining ttl travels as
// the move it runs out, the level's last active move plus the ttl.
const RECTANGLE = fields(RECT(''));
const REGION = fields(`
enterMessage enterMsg nul
leaveMessage leaveMsg nul
heroInside = b
blamedOnHero herosFault b
visible = b
damage arg
`);
// A monster of `lev` by its id or a $ref to it.
const monsterIn = (lev, r) => lev.monsters.find((m) => monsterId(m) === (r?.$ref ?? r)?.split('/').pop());
function exportRegion(r, id, moves, current) {
    return exportFields(r, REGION, { id, kind: 'gas cloud', rectangles: r.rects.map((x) => exportFields(x, RECTANGLE)),
        attachment: r.attach2u ? { kind: 'hero' }
            : r.attach2m ? { kind: 'monster', monster: ref('monsters', monsterId(r.attach2m)) } : { kind: 'none' },
        expirationMove: r.ttl < 0 ? null : String(moves + r.ttl), monstersInside: r.monsters.map(monsterId),
        displaySymbol: r.arg ? 'poison cloud' : 'cloud', extensions: {},
        // #stats capacity: the live roster's on a level left behind (save_regions())
        monsterRosterCapacity: current ? r.max_monst | 0 : r.monsters.length });
}
function importRegion(rec, moves, lev) {
    const r = create_region(rec.rectangles.map((x) => importFields({}, RECTANGLE, x)));
    mark_gas_cloud(r, rec.damage);
    return importFields(Object.assign(r, { herosFault: false, attach2u: rec.attachment.kind === 'hero',
        attach2m: monsterIn(lev, rec.attachment.monster) ?? null,
        ttl: rec.expirationMove == null ? -1 : Number(rec.expirationMove) - moves,
        monsters: (rec.monstersInside ?? []).map((id) => monsterIn(lev, id)),
        max_monst: rec.monsterRosterCapacity ?? rec.monstersInside?.length ?? 0 }), REGION, rec);
}

// FIELDS.md 9.6 LongWorm: worm.js keeps a worm's segments as a chain from its
// tail (wtails[wormno]) to the helper under its head (wheads[wormno]), and
// the tail squares in the level's wormsegs list.
const MAX_NUM_WORMS = 32;
const wormsOf = (lev) => lev.monsters.filter((m) => lev.wheads?.[m.wormno]).sort((a, b) => a.wormno - b.wormno);
function exportWorm(lev, m) {
    const segments = [];
    for (let s = lev.wtails[m.wormno]; s; s = s.nseg) segments.push([s.wx, s.wy]);
    return { id: `worm:${m.wormno}`, monster: ref('monsters', monsterId(m)), segments,
        nextGrowthMove: String(lev.wgrowtime[m.wormno] | 0) };
}
function importWorm(lev, rec) {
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
function exportWater(lev, levelId, current) {
    if (!lev.bubbles?.length) return null;
    const { wl, hero } = water_statics, id = (b) => `bubble:${lev.bubbles.indexOf(b) + 1}`;
    return { kind: levelIdOf(game.water_level) === levelId ? 'water bubbles' : 'air clouds',
        bounds: { lowX: wl.xmin + 1, highX: wl.xmax - 1, lowY: wl.ymin + 1, highY: wl.ymax - 1 },
        bubbles: entityMap(lev.bubbles, id, (b) => ({ id: id(b), origin: [b.x, b.y], velocity: { dx: b.dx | 0, dy: b.dy | 0 },
            width: b.bm[0], height: b.bm[1], rows: b.bm.slice(2), extensions: {} })),
        order: lev.bubbles.map(id), heroSteeringBubble: current && lev.bubbles.includes(hero) ? id(hero) : null };
}
function importWater(w) {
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
const chain = (head) => { const out = []; for (let s = head; s; s = s.next) out.push(s); return out; };
// C fobj order: newest placement first (mkobj.js fobj() for the live level).
const fobjOrder = (lev) => lev.objects.map((o, i) => [o.fobj_seq ?? i - lev.objects.length, o])
    .sort((a, b) => b[0] - a[0]).map(([, o]) => o);
const roomIds = (lev) => [...lev.rooms.slice(0, lev.nroom).map((_, i) => i),
    ...(lev.subrooms ?? []).slice(0, lev.nsubroom ?? 0).map((_, i) => MAXNROFROOMS + 1 + i)];
// Room ids past MAXNROFROOMS name subrooms.
const roomAt = (lev, n) => (n > MAXNROFROOMS ? lev.subrooms[n - MAXNROFROOMS - 1] : lev.rooms[n]);
const trapId = (t) => `trap:${t.tx}:${t.ty}`;

// The live level's members of game, named as in a goto_level() store entry.
const LIVE_LEVEL = { level: 'level', stairs: 'stairs', utrack: '_utrack', utcnt: '_utcnt', utpnt: '_utpnt',
    updest: 'updest', dndest: 'dndest', lastseentyp: 'lastseentyp', exclusion_zones: 'exclusion_zones',
    regions: 'regions', max_regions: 'max_regions', billobjs: 'billobjs' };
const currentBundle = () => ({ omoves: game.moves,
    ...Object.fromEntries(Object.entries(LIVE_LEVEL).map(([k, member]) => [k, game[member]])) });
const install = (b) => Object.entries(LIVE_LEVEL).forEach(([k, member]) => { game[member] = b[k]; });

function exportLevel(b, ledger) {
    const lev = b.level, levelId = `level:${ledger}`;
    const monsters = [...lev.monsters].reverse();
    const floor = fobjOrder(lev), buried = lev.buriedobjlist ?? [];
    const traps = [...(lev.traps ?? [])].reverse(), engravings = lev.engravings ?? [];
    const stairs = chain(b.stairs), regions = b.regions ?? [], worms = wormsOf(lev), moves = Number(b.omoves ?? game.moves);
    const regionId = (r) => `region:${regions.indexOf(r) + 1}`, wormId = (m) => `worm:${m.wormno}`;
    const piles = [];
    forCells(lev, (l, x, y) => {
        const here = lev.objects.filter((o) => o.ox === x && o.oy === y).reverse();
        if (here.length) piles.push({ at: [x, y], objects: here.map(objectId) });
    });
    const rooms = roomIds(lev).map((n) => {
        const r = roomAt(lev, n);
        return exportFields({ roomnoidx_c: r.roomnoidx, ...r }, ROOM, { id: `room:${n}`,
            subrooms: (r.sbrooms ?? []).map((sr) => `room:${MAXNROFROOMS + 1 + lev.subrooms.indexOf(sr)}`),
            resident: r.resident ? ref('monsters', monsterId(r.resident)) : null });
    });
    const engrId = (e) => `engraving:${e.engr_x}:${e.engr_y}`, stairId = (s) => `stair:${s.sx}:${s.sy}`;
    return {
        format: 'nethack-livesnap-level-1', partId: levelId, schemaVersion: 1, ruleset: RULESET, levelId,
        identity: levelAddress(ledger), lastActiveMove: String(moves),
        regionAllocationCapacity: b.max_regions ?? regions.length, // a level left behind keeps its live count
        flags: exportFields(lev.flags, LEVEL_FLAGS),
        arrival: { upDestination: exportFields(b.updest, DESTINATION), downDestination: exportFields(b.dndest, DESTINATION) },
        map: exportMap(lev, b.lastseentyp),
        doors: (lev.doors ?? []).slice(0, lev.doorindex).map((d) => [d.x, d.y]),
        rooms: Object.fromEntries(rooms.map((r) => [r.id, r])), roomOrder: rooms.map((r) => r.id),
        entities: {
            monsters: entityMap(monsters, monsterId, exportMonster),
            objects: exportObjects([...ownedObjects(floor, { kind: 'floor', level: levelId }),
                ...ownedObjects(buried, { kind: 'buried', level: levelId }), ...monsters.flatMap(inventoryOf)]),
            traps: entityMap(traps, trapId, exportTrap),
            engravings: entityMap(engravings, engrId, (e) => exportEngraving(e, engrId(e), lev === game.level)),
            stairs: entityMap(stairs, stairId, (s) => exportFields(s, STAIRWAY, { id: stairId(s) })),
            regions: entityMap(regions, regionId, (r) => exportRegion(r, regionId(r), moves, lev === game.level)),
            worms: entityMap(worms, wormId, (m) => exportWorm(lev, m)),
            shopDamage: chain(lev.damagelist).map(exportDamage),
        },
        ordering: {
            monsters: monsters.map(monsterId), floorObjects: floor.map(objectId),
            buriedObjects: buried.map(objectId), piles, traps: traps.map(trapId), engravings: engravings.map(engrId),
            stairs: stairs.map(stairId), regions: regions.map(regionId), worms: worms.map(wormId),
        },
        heroTrack: { capacity: 100, count: b.utcnt | 0, nextIndex: b.utpnt | 0,
            slots: CODECS.track[0](b.utrack ?? Array.from({ length: 100 }, () => ({ x: 0, y: 0 }))) },
        exclusions: (b.exclusion_zones ?? []).map((z) => exportFields(z, EXCLUSION)),
        waterLevel: exportWater(lev, levelId, lev === game.level),
        specialState: { kind: 'none', data: {} },
        extensions: exportDescriptions(lev),
    };
}
function exportTrap(t) {
    const rec = exportFields(t, TRAP, { id: trapId(t) });
    exportFields(t, TRAP_DETAILS[rec.type] ?? [], rec);
    // FIELDS.md 9.1: upstream's unset teledest (-1,-1) is left out, never written
    if (rec.destinationPosition?.[0] <= 0) delete rec.destinationPosition;
    if (['hole', 'trap door', 'level teleporter', 'magic portal'].includes(rec.type) && t.dst?.dnum >= 0)
        rec.destinationLevel = levelIdOf(t.dst);
    return rec;
}

function importLevel(part) {
    const lev = new GameMap();
    importFields(lev.flags, LEVEL_FLAGS, part.flags);
    const lastseentyp = importMap(lev, part.map);
    lev.rooms = [];
    lev.subrooms = [];
    for (const id of part.roomOrder ?? []) {
        const n = entityNumber(id), r = importFields({ nsubrooms: 0, sbrooms: [], roomnoidx: n }, ROOM, part.rooms[id]);
        if (n > MAXNROFROOMS) lev.subrooms[n - MAXNROFROOMS - 1] = r;
        else lev.rooms[n] = r;
    }
    lev.nroom = lev.rooms.length;
    lev.nsubroom = lev.subrooms.length;
    lev.rooms.push({ hx: -1 });
    lev.doors = (part.doors ?? []).map(([x, y]) => ({ x, y }));
    lev.doorindex = lev.doors.length;
    if (part.waterLevel) lev.bubbles = importWater(part.waterLevel);
    const descriptions = part.extensions?.[DESCRIPTIONS_V1]?.descriptions;
    if (descriptions) lev.mapDescriptions = Object.fromEntries(descriptions.map(({ position, ...d }) => [`${position}`, d]));
    const ent = part.entities ?? {}, ord = part.ordering ?? {}, byId = (id) => objectsById.get(id);
    importObjects(ent.objects);
    // Floor objects: the array keeps C's per-square pile order (top last),
    // fobj order rides on the placement stamps.
    const floor = (ord.floorObjects ?? []).map(byId);
    floor.forEach((o, i) => { o.where = OBJ_FLOOR; o.fobj_seq = floor.length - i; });
    lev.objects = [];
    for (const pile of ord.piles ?? []) lev.objects.push(...pile.objects.map(byId).reverse());
    lev.objects.sort((a, b) => a.oy - b.oy || a.ox - b.ox);
    lev.buriedobjlist = (ord.buriedObjects ?? []).map((id) => Object.assign(byId(id), { where: OBJ_BURIED }));
    lev.monsters = (ord.monsters ?? []).map((id) => importMonster(ent.monsters[id])).reverse();
    for (const id of part.roomOrder ?? []) {
        const rec = part.rooms[id], r = roomAt(lev, entityNumber(id));
        r.sbrooms = (rec.subrooms ?? []).map((sid) => roomAt(lev, entityNumber(sid)));
        r.nsubrooms = r.sbrooms.length;
        if (rec.resident) r.resident = monsterIn(lev, rec.resident);
    }
    if (ord.worms?.length) {
        Object.assign(lev, { wtails: Array(MAX_NUM_WORMS).fill(null), wheads: Array(MAX_NUM_WORMS).fill(null),
            wgrowtime: Array(MAX_NUM_WORMS).fill(0), wormsegs: [] });
        for (const id of ord.worms) importWorm(lev, ent.worms[id]);
    }
    lev.traps = (ord.traps ?? []).map((id) => importTrap(ent.traps[id])).reverse();
    lev.engravings = (ord.engravings ?? []).map((id) => importEngraving(ent.engravings[id]));
    lev.damagelist = linked((ent.shopDamage ?? []).map(importDamage))[0] ?? null;
    const t = part.heroTrack, moves = Number(part.lastActiveMove);
    return {
        level: lev, stairs: linked((ord.stairs ?? []).map((id) => importFields({}, STAIRWAY, ent.stairs[id])))[0] ?? null,
        omoves: moves, lastseentyp, billobjs: [],
        regions: (ord.regions ?? []).map((id) => importRegion(ent.regions[id], moves, lev)), regionMoves: moves,
        max_regions: part.regionAllocationCapacity ?? ord.regions?.length ?? 0,
        exclusion_zones: (part.exclusions ?? []).map((z) => importFields({}, EXCLUSION, z)),
        utrack: CODECS.track[1](t.slots), utcnt: t.count, utpnt: t.nextIndex,
        updest: importDest(part.arrival?.upDestination), dndest: importDest(part.arrival?.downDestination),
    };
}
const importDest = (d) => (!d || (!d.area.highX && !d.area.highY) ? undefined : importFields({}, DESTINATION, d));
function importTrap(rec) {
    const t = importFields({ launch: { x: 0, y: 0 }, dst: { dnum: -1, dlevel: -1 } }, TRAP, rec);
    importFields(t, TRAP_DETAILS[rec.type] ?? [], rec);
    if (rec.destinationLevel) t.dst = ledgerLevel(entityNumber(rec.destinationLevel));
    return t;
}

// ---------------------------------------------------------------- DUNGEON
// FIELDS.md 11.1 DungeonState: dungeon.c's dungeons[], branches and special
// level chain, as this engine keeps them on game.
const DUNGEON = fields(`
displayName dname str
prototype proto str
bonesKey boneid str
fillLevel fill_lvl str
themedRooms themerms str
entryLevelNumber entry_lev
reachedLevelNumber dunlev_ureached
levelCount num_dunlevs
ledgerStart ledger_start
depthStart depth_start
alignment flags.align amask
hellish flags.hellish b
mazeLike flags.maze_like b
rogueLike flags.rogue_like b
unconnected flags.unconnected b
`);
const SPECIAL_LEVEL = fields(`
level dlevel level
key proto str
bonesKey boneid str
variantCount rndlevs
alignment flags.align amask
flags.town = b
flags.hellish = b
flags.mazeLike flags.maze_like b
flags.rogueLike flags.rogue_like b
`);
const BRANCH = fields(`
endpointA end1 endpoint
endpointB end2 endpoint
type = branch
endOrientation end1_up orientation
`);
// dungeon.c's named levels (svd.*_level), { 0, 0 } when the game has none.
const ANCHORS = fields(`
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
`, 'level');
const DUNGEON_ROLES = { minesDungeon: 'mines_dnum', questDungeon: 'quest_dnum', sokobanDungeon: 'sokoban_dnum',
    tutorialDungeon: 'tutorial_dnum', towerDungeon: 'tower_dnum' };
// A branch whose entrance dungeon.c has not placed yet names no dungeon.
const endpoint = (dlev) => (dlev.dnum < game.dungeons.length ? { kind: 'level', level: levelIdOf(dlev) } : { kind: 'unplaced' });
const unendpoint = (e) => (e.kind === 'level' ? ledgerLevel(entityNumber(e.level)) : { dnum: game.dungeons.length, dlevel: 0 });
const branchList = () => (Array.isArray(game.branches) ? game.branches : chain(game.branches));
const specialList = () => (Array.isArray(game.sp_levchn) ? game.sp_levchn : chain(game.sp_levchn));
// Chain records in list order through their `next` members.
const linked = (list) => {
    list.forEach((x, i) => { x.next = list[i + 1] ?? null; });
    return list;
};

// mklev.js keeps the loaded themerms script's shuffled `align` per dungeon.
const THEME_ALIGNS = keyed({ lawful: 'law', neutral: 'neutral', chaotic: 'chaos' });
function exportDungeon(levelIds) {
    const dname = (dnum) => game.dungeons[dnum].dname;
    const spList = specialList();
    return {
        dungeons: Object.fromEntries(game.dungeons.map((d, i) => [d.dname, exportFields(d, DUNGEON,
            { themedRoomsAlignmentOrder: game._luathemes_loaded?.[i]?.map?.(THEME_ALIGNS[0]) ?? null })])),
        branches: Object.fromEntries(branchList().map((b) => [`branch:${b.id}`, exportFields(b, BRANCH, { id: `branch:${b.id}` })])),
        branchOrder: branchList().map((b) => `branch:${b.id}`),
        specialLevels: Object.fromEntries(spList.map((sp, i) => [`special:${i + 1}`, exportFields(sp, SPECIAL_LEVEL)])),
        specialLevelOrder: spList.map((_, i) => `special:${i + 1}`),
        generatedLevels: Object.fromEntries(levelIds.map((id) => {
            const { dnum, dlevel } = ledgerLevel(entityNumber(id)); // #annotate text, as the engine keeps it
            return [id, { level: id, address: levelAddress(entityNumber(id)), visited: true, partExists: true,
                annotation: game._level_annotations?.[`${dnum}:${dlevel}`] || null }];
        })),
        mainDungeon: dname(0),
        ...Object.fromEntries(Object.entries(DUNGEON_ROLES).map(([k, v]) => [k, dname(game[v])])),
        levelAnchors: exportFields(game, ANCHORS),
        planeBubbleTraversal: water_statics.up ? 'forward' : 'reverse',
    };
}
function importDungeon(d) {
    const byName = new Map(Object.values(d.dungeons).map((r) => [r.displayName, r]));
    for (const dg of game.dungeons) importFields(dg, DUNGEON, byName.get(dg.dname));
    game._luathemes_loaded = Object.fromEntries(game.dungeons.map((dg, i) =>
        [i, byName.get(dg.dname)?.themedRoomsAlignmentOrder?.map(THEME_ALIGNS[1])]).filter(([, v]) => v));
    const branches = linked((d.branchOrder ?? []).map((id) => importFields({ id: entityNumber(id) }, BRANCH, d.branches[id])));
    game.branches = Array.isArray(game.branches) ? branches : branches[0] ?? null;
    const specials = linked((d.specialLevelOrder ?? []).map((id) => importFields({ flags: {} }, SPECIAL_LEVEL, d.specialLevels[id])));
    game.sp_levchn = Array.isArray(game.sp_levchn) ? specials : specials[0] ?? null;
    importFields(game, ANCHORS, d.levelAnchors ?? {});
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
const OBJECT_KNOWLEDGE = fields(`
nameKnown oc_name_known b
encountered oc_encountered b
`);
const MAPSEEN = fields(`
level lev level
${group('features', 'feat', `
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
shopType shoptype shopseen
altarAlignment msalign msa
temples ntemple`)}
${group('flags', 'flags', `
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
vibratingSquare vibrating_square`, 'b')}
`);
const ARTIFACT = fields(`
exists
found
gift
wish
named
viaDip viadip
levelDefined lvldef
bones
randomlyGenerated rndm
`, 'b');
const FRUIT = fields(`
id fid fruit
name fname str
`);
const VITALS = fields(`
born
died
genocided mvflags genod
extinct mvflags extinct
seenClose seen_close b
photographed = b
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
                mvflags: CODECS.genod[1](v.genocided) | CODECS.extinct[1](v.extinct) };
    for (const [species, known] of Object.entries(eggs ?? {}))
        if (known) (mv[monsterByKey(species)] ??= { born: 0, died: 0, mvflags: 0 }).mvflags |= MV_KNOWS_EGG;
    return mv;
}
const isAppearance = (i) => !objects[i].name && i >= GENERIC_OBJECTS;
function directionBehavior(i) {
    const o = objects[i];
    if (o.oclass === 10 || o.oclass === 11) return ZAPS[o.dir | 0];
    const strike = i < GENERIC_OBJECTS ? 0 : o.oclass === 2 ? WEAPON_ODIR[i] : o.oclass === 6 ? TOOL_STRIKES[o.name]
        : o.oclass === 15 || o.oclass === 16 ? 4 : 0;
    return STRIKES[strike | 0];
}
// C ref: o_init.c setgemprobs(): the gem odds of the newest level made, here
// the deepest one retained.
function gemProbabilities(ledger) {
    const first = objects.findIndex((o, i) => i >= GENERIC_OBJECTS && o.oclass === 13);
    const last = objects.findIndex((o) => o.name === 'jade'), lev = Math.min(ledger, maxledgerno());
    const zeroed = first + Math.max(0, 9 - Math.trunc(lev / 3));
    const probs = new Map();
    for (let j = first; j <= last; j++)
        probs.set(j, j < zeroed ? 0 : Math.trunc((171 + j - zeroed) / (last + 1 - zeroed)));
    return probs;
}
function exportOverlays(ledger) {
    const objectDefinitions = {}, appearanceDefinitions = {}, gems = gemProbabilities(ledger);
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
        else objectDefinitions[objectKey(i)] = { ...def, generationProbability: gems.get(i) ?? o.oc_prob | 0,
            directionBehavior: directionBehavior(i) };
    });
    return { fruits: chain(game.ffruit).filter((f) => f.fid).map((f) => exportFields(f, FRUIT)),
        objectDefinitions, appearanceDefinitions };
}
function exportKnowledge(levelIds) {
    const typeKnowledge = {};
    objects.forEach((o, i) => {
        if (isAppearance(i) || o.oclass == null) return;
        // the generic per-class rows have no name to know (objects.h)
        const known = i === 0 || i >= GENERIC_OBJECTS ? o : { ...o, oc_name_known: 0 };
        const rec = typeKnowledge[objectKey(i)] = exportFields(known, OBJECT_KNOWLEDGE, o.oc_uname ? { userName: o.oc_uname } : {});
        // shk.c record_price_quote(): min above max until a price is seen
        for (const k of ['sell', 'buy']) if (o[`oc_${k}_minseen`] <= o[`oc_${k}_maxseen`])
            Object.assign(rec, { [`${k}PriceMinimumSeen`]: String(o[`oc_${k}_minseen`]), [`${k}PriceMaximumSeen`]: String(o[`oc_${k}_maxseen`]) });
    });
    // The engine's #overview keeps a level's annotation and known branch
    // apart from mapseenchn, in game._level_annotations and game._mapseen.
    const overview = {};
    for (const ms of game.mapseenchn ?? []) {
        const id = levelIdOf(ms.lev), key = `${ms.lev.dnum}:${ms.lev.dlevel}`, br = game._mapseen?.[key]?.br;
        if (!levelIds.includes(id)) continue;
        overview[id] = exportFields(ms, MAPSEEN, { customName: ms.custom || game._level_annotations?.[key] || null,
            knownBranch: br ? `branch:${br.id}` : null,
            rooms: (ms.msrooms ?? []).flatMap((r, n) => (r.seen || r.untended
                ? [{ room: `room:${n}`, seen: !!r.seen, untended: !!r.untended }] : [])) });
    }
    return {
        objectDiscoveries: discoveries(disco_view()),
        objectTypeKnowledge: typeKnowledge, levelOverview: overview,
        eggKnowledge: eggsOf(game.mvitals),
    };
}
// end.c's killer: the immediate attribution and, after it, the delayed chain
// (newest first) that Sick/Stoned/Slimed deaths consult.
const KILLER = fields(`
format = killer
name = str
`);
const DELAYED_KILLER = [...KILLER, ...fields('property id property')];
function exportKillers() {
    const k = game.killer, delayed = [];
    for (let d = k?.next; d; d = d.next) delayed.push(exportFields(d, DELAYED_KILLER));
    return { immediateKiller: k?.name ? exportFields(k, KILLER) : null, delayedKillers: delayed };
}
// FIELDS.md QuestState: quest.c's svq.quest_status, under its C names.
const QUEST = fields(`
firstHomeReached first_start
metLeader met_leader
readinessRejections not_ready i
leaderAngry pissed_off
questAssigned got_quest
leaderKilled killed_leader
firstLocateReached first_locate
goalVisits made_goal i
metNemesis met_nemesis
nemesisKilled killed_nemesis
fightingNemesis in_battle
cheatingDetected cheater
touchedArtifact touched_artifact
receivedThanks got_thanks
leaderDead leader_is_dead
leader leader_m_id monster
`, 'b');
function exportProgress() {
    const quest = QUEST_ROLE_DATA[roles[game.initrole].filecode] ?? {};
    const [gender] = CODECS.gender;
    const info = game.artiinfo ?? [];
    return {
        quest: { ...exportFields(game.quest_status ?? {}, QUEST),
            leaderGender: gender(game.quest_ldrgend ?? quest.ldrgend), nemesisGender: gender(game.quest_nemgend ?? quest.nemgend),
            deityGender: gender(game.quest_status?.godgend ?? +(align_gtitle(game.initrole, game.u.ualignbase[1]).toLowerCase() === 'goddess')) },
        artifacts: Object.fromEntries(artilist.slice(1).filter((a) => a.name).map((a, i) => // exists: artifact.js arti_exists()
            [artifactKey(i + 1), exportFields({ ...info[i + 1], exists: game.artiexist?.has(i + 1) }, ARTIFACT)])),
        artifactDiscoveryOrder: (game.artidisco ?? []).filter(Boolean).map(artifactKey),
        monsterVitality: vitalityOf(game.mvitals),
        castleTune: (game.tune ?? []).filter((c) => c && c !== '\0').join(''),
        ...exportKillers(),
    };
}

function importOverlays(so) {
    for (const [key, def] of [...Object.entries(so.objectDefinitions), ...Object.entries(so.appearanceDefinitions ?? {})]) {
        const i = objectByKey(key), o = objects[i];
        if (i === undefined) continue;
        o.oc_descr_idx = def.descriptionSource ? objectByKey(def.descriptionSource) : i;
        if (i >= GENERIC_OBJECTS) o.oc_color = COLORS.indexOf(def.color);
        o.material = materialnm.indexOf(def.material);
        o.oc_tough = def.tough ? 1 : 0;
        if (def.generationProbability !== undefined) o.oc_prob = def.generationProbability;
        if (o.oclass === 10 || o.oclass === 11) o.dir = Math.max(0, ZAPS.indexOf(def.directionBehavior));
    }
    game.ffruit = (so.fruits ?? []).reduceRight((nextf, f) => importFields({ nextf }, FRUIT, f), null);
}
function importKnowledge(k) {
    for (const [key, rec] of Object.entries(k.objectTypeKnowledge)) {
        const i = objectByKey(key), o = objects[i];
        if (!o || i < GENERIC_OBJECTS && i > 0) continue;
        importFields(o, OBJECT_KNOWLEDGE, rec);
        o.oc_uname = rec.userName ?? null;
        for (const k of ['sell', 'buy'])
            Object.assign(o, { [`oc_${k}_minseen`]: Number(rec[`${k}PriceMinimumSeen`] ?? Infinity), [`oc_${k}_maxseen`]: Number(rec[`${k}PriceMaximumSeen`] ?? 0) });
    }
    disco_commit(discoOf(k.objectDiscoveries));
    // dungeon.c init_mapseen() keeps the chain sorted by dungeon, then level.
    game._level_annotations = {}; game._mapseen = {};
    game.mapseenchn = linked(Object.values(k.levelOverview ?? {}).map((rec) => {
        const ms = importFields({ br: null, feat: {}, flags: {}, custom: null, final_resting_place: null,
            msrooms: Array.from({ length: MSROOMS }, () => ({ seen: 0, untended: 0 })) }, MAPSEEN, rec);
        const key = `${ms.lev.dnum}:${ms.lev.dlevel}`;
        if (rec.customName) game._level_annotations[key] = rec.customName;
        if (rec.knownBranch) game._mapseen[key] = { msrooms: {}, br: branchList().find((b) => `branch:${b.id}` === rec.knownBranch) };
        for (const r of rec.rooms ?? []) Object.assign(ms.msrooms[entityNumber(r.room)], { seen: +r.seen, untended: +r.untended });
        return ms;
    }).sort((a, b) => a.lev.dnum - b.lev.dnum || a.lev.dlevel - b.lev.dlevel));
    mvitalsOf(null, k.eggKnowledge, game.mvitals);
}
function importProgress(p) {
    const [, gender] = CODECS.gender;
    game.quest_ldrgend = gender(p.quest.leaderGender);
    game.quest_nemgend = gender(p.quest.nemesisGender);
    importFields(game.quest_status ??= {}, QUEST, p.quest).godgend = gender(p.quest.deityGender);
    game.artiinfo = artilist.map((a, i) => importFields({}, ARTIFACT, p.artifacts?.[artifactKey(i)] ?? {}));
    game.artiexist = new Set(artilist.map((a, i) => (p.artifacts?.[artifactKey(i)]?.exists ? i : 0)).filter(Boolean));
    game.artidisco = (p.artifactDiscoveryOrder ?? []).map(artifactIndex);
    game.mvitals = mvitalsOf(p.monsterVitality);
    game.tune = [...p.castleTune, '\0'];
    const k = p.immediateKiller;
    game.killer = importFields({ name: '', format: 0, id: 0, next: (p.delayedKillers ?? [])
        .reduceRight((next, d) => importFields({ next }, DELAYED_KILLER, d), null) }, KILLER, k ?? {});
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
function drawnGlyph(x, y, l) {
    const u = game.u, hero = x === u.ux && y === u.uy, m = hero ? null : m_at(x, y);
    if (l.disp_warning) return { x, y, glyph: { kind: 'warning', level: +l.disp_ch } };
    if (l.disp_region && !hero) return { x, y, glyph: { kind: 'terrain', symbol: l.disp_region === 'poison' ? 'poison cloud' : 'cloud' } };
    if (!hero && !(l.disp_monster && m)) return null;
    const pm = hero ? u.umonnum : Hallucination_u() ? lookalike(l, x, y) ?? m.data.pmidx : m.data.pmidx;
    const female = hero ? !!game.flags.female : !!m.female;
    const presentation = hero ? 'normal' : m.mtame && !Hallucination_u() ? 'pet' : canseemon_shared(m) ? 'normal' : 'detected';
    return { x, y, glyph: { kind: 'monster', species: monsterKey(pm), gender: GENDER(female), presentation } };
}
// The status line's T: while it lags behind moves (botl.c timebot() skipped
// after a run's last step), else null.
const shownTime = () => (game.flags.time && (game._shownMoves ?? game.moves) !== game.moves ? String(game._shownMoves) : null);
function exportPresentation() {
    const drawnGlyphs = [], shown = game._pending_message || '';
    forCells(game.level, (l, x, y) => { const d = x && drawnGlyph(x, y, l); if (d) drawnGlyphs.push(d); });
    const messageWindow = { stagedMessages: game._toplines ? [game._toplines] : [] };
    if (shown) {
        messageWindow.currentMessages = [topl_screen_lines(shown).map((r) => r.trimEnd()).join('\n')];
        messageWindow.requiresAcknowledgement = game._toplin === 1;
    }
    return exportFields(game, VIEW_OPTIONS, { format: 'nethack-livesnap-presentation-1', partId: 'presentation', schemaVersion: 1,
        terminal: { columns: 80, rows: 24 }, messageWindow, drawnGlyphs, statusTimeShown: shownTime(),
        displayOptions: game.symset ? { primarySymbolSet: game.symset } : {} });
}
// FIELDS.md section 14 DisplayOptionsPresentation / MapWindowPresentation:
// options the 'O' menu can change after the rc file set them.
const VIEW_OPTIONS = fields(`
displayOptions.useInverse flags.use_inverse b=true
displayOptions.hitPointBar flags.hitpointbar b
displayOptions.persistentInventory iflags.perm_invent b
displayOptions.useMenuColor flags.menucolors b
displayOptions.topScoresWindow flags.toptenwin b
mapWindow.highlightPets flags.hilite_pet b
mapWindow.highlightObjectPiles flags.hilite_pile b
`);
// After docrt(): squares whose memory docrt() rewrote (what the hero feels
// underfoot, a hallucinated object) get the record's memory back, also on
// screen unless a monster, warning or the hero is drawn there; while
// hallucinating, the monsters the record names replace docrt()'s random ones;
// the message rows show what addtopl() would paint.
function importPresentation(p, glyphs) {
    const drawn = new Set((p?.drawnGlyphs ?? []).map((d) => d.y * COLNO + d.x));
    forCells(game.level, (l, x, y, i) => {
        // also a cloud or warning docrt() drew that the exporter's screen did not show
        if (!x || (l.glyph === glyphs[i] && !((l.disp_region || l.disp_warning) && !drawn.has(i)))) return;
        l.glyph = glyphs[i];
        const rg = l.remembered_glyph = l.glyph == null ? undefined : remembered_cell(l.glyph, x, y);
        if (rg && !drawn.has(i)) show_glyph_cell(x, y, rg.ch, rg.color, rg.decgfx, bg_attr(rg), false, !!rg.darkroom);
    });
    for (const { x, y, glyph } of p?.drawnGlyphs ?? []) {
        const halluc = glyph.kind === 'monster' && Hallucination_u() && !(x === game.u.ux && y === game.u.uy);
        const c = halluc ? monsterCell(glyph, x, y) : glyph.kind === 'warning' && remembered_cell(glyphNumber(glyph));
        if (c) show_glyph_cell(x, y, c.ch, c.color, false, 0), game.level.at(x, y)[halluc ? 'disp_monster' : 'disp_warning'] = true;
    }
    const text = (p?.messageWindow?.currentMessages ?? []).join('\n');
    if (!text) return;
    text.split('\n').forEach((row, i) => game.nhDisplay.putstr(0, i, row, NO_COLOR));
    game._pending_message = text;
    game._toplin = p.messageWindow.requiresAcknowledgement ? 1 : 0;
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

// FIELDS.md 12.2: the ^P ring oldest first, and gt.toplines waiting to join
// it.  The restored message window starts empty (section 14, "Presentation
// and the top line").  When the next message overwrites the oldest entry
// (oldestAtNextWrite), that entry is at the write cursor (maxrow) and the
// others end the ring; maxcol is the ^P cursor, messageRecallOffset entries
// back from the pending line.
function applyHistory(h) {
    const ring = msghist(), messages = (h.messages ?? []).slice(-ring.rows), n = messages.length;
    const move = (m) => (m?.move == null ? null : Number(m.move));
    ring.data = []; ring.moves = [];
    messages.forEach((m, i) => {
        const slot = h.oldestAtNextWrite && i ? ring.rows - n + i : i;
        [ring.data[slot], ring.moves[slot]] = [m.text, move(m)];
    });
    ring.maxrow = h.oldestAtNextWrite ? 0 : n % ring.rows;
    ring.maxcol = (ring.maxrow - (h.messageRecallOffset ?? 0) + ring.rows) % ring.rows;
    game._toplines = h.pendingMessage?.text ?? '';
    game._toplines_move = move(h.pendingMessage);
    importFields(game, HISTORY, h);
    importFields(statics, STATICS, h);
    game.gamelog = (h.gameLog ?? []).map((e) => importFields({}, LOG_ENTRY, e));
    set_wish_history(h.wishHistory ?? []);
    game._toplin = 0;
    game._pending_message = '';
}

// Options for the launch an import overwrites: the record's character, so
// the launch asks nothing (README: "Who are you?" without `name`), no
// tutorial offer, and exactly the record's modules enabled (README: modules
// a record does not enable stay installed and disabled).  Only options the rc
// file leaves out are added: naming a compound option twice is an
// options-file error.
export function bootOptions(record) {
    const g = record.game.parts.global, p = g.player, rc = record.config.nethackrc;
    const mods = (g.extensions?.[MODULES_V1]?.modules ?? []).map((m) => m.id).join('+') || 'none';
    const opts = [['name', p.name], ['role', p.role], ['race', p.race], ['gender', p.initialGender], ['align', p.alignment], ['mods', mods]]
        .filter(([k]) => !new RegExp(`\\b${k}\\s*:`, 'i').test(rc)).map(([k, v]) => `${k}:${v}`);
    if (!/tutorial/i.test(rc)) opts.push('!tutorial');
    return opts.length ? `\nOPTIONS=${opts.join(',')}\n` : '';
}

// FIELDS.md 4.1.1: restore.js loadSavedModules() checks the record's module
// files and state; the loaded modules must be the ones it lists.
export async function loadRecordModules(record) {
    const m = record.game.parts.global.extensions?.[MODULES_V1];
    await loadSavedModules(record.config.jsModules, m?.moduleState);
    if (canonicalJSON(m?.modules ?? []) !== canonicalJSON(moduleIdentities())) throw new TypeError('Saved module identities differ');
}

// Install a record over the running game at its command boundary.  The game
// was started from the record's own config, which supplies the process-level
// scaffolding (options, symbols, windows); every piece of game content is
// replaced by the record's.
export async function applyLivesnap(record) {
    monsterIndex = objectIndex = null;
    objectsById = new Map();
    const { manifest, parts } = record.game;
    const g = parts.global;
    // 1. Global scalars: RNG streams (FIELDS.md 4.4), time, identity (4.2),
    //    dungeon (11.1), object overlays (11.4), progress (11.3), module state.
    game.coreCtx = importStream(g.rng.core);
    game._dispCtx = importStream(g.rng.display);
    game._dispCtxSeed = game.currentSeed;
    game.moves = Number(g.time.moves);
    importFields(game, IDENTITY, g.identity);
    importDungeon(g.dungeon);
    importOverlays(g.staticOverlays);
    importProgress(g.progress);
    game.moduleState = structuredClone(g.extensions?.[MODULES_V1]?.moduleState ?? {});
    // Objects first: hero, monsters and containers link to them by id.
    importObjects(g.entities?.objects);
    // 2. Levels (FIELDS.md 8-9): the current level becomes game.level and its
    //    live companions (LIVE_LEVEL), the others goto_level() store entries.
    const store = {}, bundles = new Map();
    let current = null;
    for (const { levelId } of manifest.levels) {
        const bundle = importLevel(parts[levelId]);
        bundles.set(levelId, bundle);
        continue_fobj_stamps(bundle.level.objects); // later drops still go to the chain's head
        if (levelId === manifest.currentLevel) current = bundle;
        else {
            const { dnum, dlevel } = ledgerLevel(entityNumber(levelId));
            store[`${dnum}:${dlevel}`] = bundle;
        }
    }
    game._level_store = store;
    install(current);
    game.fmon = game.level.monsters;
    // 3. Global entities (FIELDS.md 10.1-10.3), hero (5.1), player and
    //    options (4.5, 4.6), command context (12.1), history (12.2),
    //    knowledge (11.2).
    game.migrating_mons = (g.ordering?.migratingMonsters ?? []).map((id) => importMonster(g.entities.monsters[id]));
    game.migrating_objs = (g.ordering?.migratingObjects ?? []).map((id) => objectsById.get(id));
    importTutorial(g.tutorial);
    importHero(g.hero);
    restoreExtensionReflections();
    importTimers(g, bundles);
    importLights(record, bundles);
    game._object_timer_id = Number(g.identity.nextTimer) - 1;
    importFields(game, PLAYER, g.player);
    importFields(game, GAMEPLAY, g.gameplayFlags);
    game.pantheon = CODECS.role[1](g.gameplayFlags.selectedPantheon);
    importFields(game.context, CONTEXT, g.commandContext);
    PRIZES.forEach(([w, k]) => { const t = g.commandContext.achievementTracking?.[w]; if (t) game.context.achieveo[k] = objectByKey(t); });
    // C's one context.run: at a boundary only a finished travel's 8 or a
    // g/G prefix's stale 2/3 is left, which this engine keeps apart.
    const run = game.context.run;
    Object.assign(game.context, run === 8 ? { run: 0, run_leftover8: 1 } : { run: 0, stale_run: run });
    importFields(game, GAME_CONTEXT, g.commandContext);
    importRepeat(g.commandContext.repeatCommand ?? []);
    game.xlock = importLock(g.commandContext.lockAttempt);
    applyHistory(g.history ?? {});
    importKnowledge(g.knowledge);
    // 4. Derivations the engine keeps instead of the record: drawn memory,
    //    encumbrance, vision, status line and screen.
    // Draw remembered squares with each level's own map, stairs and place in
    // the dungeon (its wall colors) in effect.
    const here = currentBundle(), uz = game.u.uz;
    for (const [id, b] of bundles) { install(b); game.u.uz = ledgerLevel(entityNumber(id)); renderMemory(b.level); }
    install(here); game.u.uz = uz;
    // Derived from the restored inventory (pickup.c encumber_msg()'s oldcap
    // follows the game's own last check, which saw this same load).
    game._curcap = near_capacity();
    // C ref: restore.c dorecover(): vision from the new map, then docrt().
    init_vision_globals();
    vision_reset();
    game.vision_full_recalc = 1;
    game._pending_message = '';
    game.iflags.terrain_typ = 37; // MAX_TYPE: reclassify on the next bot(), as u_on_newpos() leaves it
    importFields(game, VIEW_OPTIONS, parts.presentation ?? {});
    status_restored_init();
    game.botl = game.botlx = true;
    // FIELDS.md 14 statusTimeShown: the status line is drawn (and its time
    // published) as of that turn; moves stays.
    const moves = game.moves;
    game.moves = Number(parts.presentation?.statusTimeShown ?? moves);
    await cls();
    const glyphs = [];
    forCells(game.level, (l) => glyphs.push(l.glyph));
    await docrt();
    // FIELDS.md 14: an import draws no random number; docrt()'s hallucinated
    // images are replaced by the record's below.
    game._dispCtx = importStream(g.rng.display);
    importPresentation(parts.presentation, glyphs);
    await flush_screen(1);
    game.moves = moves;
}

// ---------------------------------------------------------------- HERO
// FIELDS.md 5.1 Hero (HERO table above) plus equipment, properties, skills,
// spells and the repeat queue (12.1 repeatCommand).
// The worn and wielded objects, C's uwep, uarm, ... (wield.c, do_wear.c).
const EQUIPMENT = fields(`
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
showBashingReminder unweapon b
`, 'oref');
const ROOMOFFSET = 3;
const SKILL_COUNT = 38;
const MAXSPELL = 52;
// C goto_level() flags in u.utotype (do.c UTOTYPE_*).
const UTOTYPE = { stairs: 1, falling: 2, portal: 4 };

// C rhack() queues the repeat command as its extended command; this engine
// queues the key it read, so name the command the key is bound to.
function exportRepeat() {
    return (game._cmdq_repeat || []).map((e) => {
        if (e.typ === CMDQ_KEY) {
            const cmd = cmdbind_get(e.key)?.cmd;
            return cmd ? { kind: 'command', command: cmd.ef_txt } : { kind: 'key', character: String.fromCharCode(e.key) };
        }
        if (e.typ === CMDQ_EXTCMD) return { kind: 'command', command: e.ec_entry.ef_txt };
        if (e.typ === CMDQ_DIR) return { kind: 'direction', direction: { dx: e.dirx, dy: e.diry, dz: e.dirz } };
        if (e.typ === CMDQ_INT) return { kind: 'integer', value: e.intval };
        return { kind: 'user input' };
    });
}
function importRepeat(list) {
    game._cmdq_repeat = list.map((e) => ({
        key: { typ: CMDQ_KEY, key: e.character?.charCodeAt(0) },
        command: { typ: CMDQ_EXTCMD, ec_entry: extcmdlist.find((c) => c.ef_txt === e.command) },
        direction: { typ: CMDQ_DIR, dirx: e.direction?.dx, diry: e.direction?.dy, dirz: e.direction?.dz },
        integer: { typ: CMDQ_INT, intval: e.value },
        'user input': { typ: CMDQ_USER_INPUT },
    })[e.kind]);
}

// context.achieveo's prize object types, named only while the prize's id is (FIELDS.md 12.1)
const PRIZES = [['minesPrizeType', 'mines_prize_otyp'], ['sokobanPrizeType', 'soko_prize_otyp'], ['castlePrizeType', 'castle_prize_otyp']];
function exportContext() {
    const c = game.context;
    const ctx = exportFields(c, CONTEXT, exportFields(game, GAME_CONTEXT));
    ctx.runMode = CODECS.runmodes[0](svc_context_run());
    ctx.repeatCommand = exportRepeat();
    ctx.warningTarget.species = c.warntype?.speciesidx >= 0 ? monsterKey(c.warntype.speciesidx) : null;
    ctx.polearm = { lastTarget: c.polearm?.hitmon ? monsterRef(c.polearm.hitmon) : null };
    PRIZES.forEach(([w, k]) => { ctx.achievementTracking[w] = c.achieveo?.[k.replace('otyp', 'oid')] ? objectKey(c.achieveo[k]) : null; });
    ctx.lockAttempt = exportLock(game.xlock);
    return ctx;
}
// FIELDS.md 12.1 lockAttempt: lock.c's gx.xlock (game.xlock, null once
// reset_pick()).  picktyp is the tool's object type when picking, 1 (blade)
// or 0 (blunt) when forcing; the door is the level square itself.
function exportLock(xl) {
    if (!xl?.box && !xl?.door && !xl?.usedtime) return null;
    let door = null;
    if (xl.door) forCells(game.level, (l, x, y) => { if (l === xl.door) door = [x, y]; });
    return { usedTurns: xl.usedtime, successChance: xl.chance, magicKey: !!xl.magic_key, box: objectRef(xl.box), door,
        method: xl.picktyp > 1 ? { kind: 'picking', tool: objectKey(xl.picktyp) } : { kind: 'forcing', force: xl.picktyp ? 'blade' : 'blunt' } };
}
const importLock = (r) => r && { usedtime: r.usedTurns, chance: r.successChance, magic_key: r.magicKey, box: objectOf(r.box),
    door: r.door && game.level.at(...r.door), picktyp: r.method.tool ? objectByKey(r.method.tool) : +(r.method.force === 'blade') };

// A u.uprops[] word: the engine keeps most under u.uprops, a few directly
// on u (the ones only ever assigned there, worn-item bits included), and
// reads both.
const ON_HERO = new Set(['EFumbling', 'EWounded_legs', 'HFumbling', 'HHallucination', 'HWounded_legs']);
// Other worn-item extrinsics and blockers are kept per property index in
// u.uprops_extrinsic / u.uprops_blocked (setworn()).
const BY_INDEX = { E: 'uprops_extrinsic', B: 'uprops_blocked' };
// Blue dragon armor's speed is do_wear.js's u.efastArm (C: EFast |= W_ARM).
const propWord = (k, i) => (game.u.uprops?.[k] | 0) | (game.u[k] | 0) | (game.u[BY_INDEX[k[0]]]?.[i] | 0)
    | (k === 'EFast' && game.u.efastArm ? W_ARM : 0);
function setPropWord(k, i, v) {
    const u = game.u, home = ON_HERO.has(k) ? u : (u.uprops ??= {});
    if (v || home[k] != null) home[k] = v;
    if (BY_INDEX[k[0]] && home !== u) (u[BY_INDEX[k[0]]] ??= {})[i] = v;
    if (k === 'EFast') u.efastArm = !!(v & W_ARM);
}

function exportHero() {
    const u = game.u;
    const hero = exportFields(u, HERO, {
        inventory: (game.invent || []).map(objectId),
        equipment: exportFields(game, EQUIPMENT),
        properties: Object.fromEntries(PROPERTIES.map(([key, n], i) => [key, {
            intrinsic: String(((propWord(`H${n}`) | propWord(n)) & ~TIMEOUT) | TIMED_PROPS[i].get(u)
                | (u.formprops?.[n == 'Stun' ? 'Stunned' : n] ? FROMFORM : 0)),
            extrinsic: String(propWord(`E${n}`, i + 1)),
            blocked: String(propWord(`B${n}`, i + 1)),
        }])),
        spells: (game.spl_book || []).filter((sp) => sp && sp.sp_id > 0)
            .map((sp) => ({ spell: objectKey(sp.sp_id), level: sp.sp_lev, knowledge: sp.sp_know })),
    });
    hero.polymorph.appearance = { kind: 'self', value: null };
    // FIELDS.md 5.1 HeroTrapState: a hero out of the trap (wriggled free of a
    // bear trap, out of a web) keeps a stale u.utraptype; the kind is "none"
    if (!u.utrap) hero.trap.kind = 'none';
    hero.riding.steed = u.usteed ? monsterRef(u.usteed) : null;
    hero.swallowing.stuckTo = u.ustuck ? monsterRef(u.ustuck) : null;
    hero.skills.skills = {};
    for (let i = 0; i < SKILL_COUNT; i++)
        hero.skills.skills[P_NAME(i, -1)] = { current: p_skill_of(i), maximum: p_max_skill_of(i), advance: p_advance_of(i) };
    hero.skills.advancementHistory = (u.skill_record ?? []).map((i) => P_NAME(i, -1));
    return hero;
}


// enhance.js derives each skill from the role's table plus what this game
// changed: starting weapons (u.skill_init_basics), practice (u.skill_training),
// #enhance steps (u.skill_record) and skills opened up (u.skill_unrestricted).
// Recover those from the record.
function importSkills(rec) {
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

function importHero(rec) {
    const u = game.u;
    importFields(u, HERO, rec);
    game.invent = (rec.inventory ?? []).map((id) => objectsById.get(id));
    game.invent.forEach((o, i) => { o.where = OBJ_INVENT; o.nobj = game.invent[i + 1] ?? null; });
    importFields(game, EQUIPMENT, rec.equipment ?? {});
    PROPERTIES.forEach(([key, n], i) => {
        const p = rec.properties?.[key];
        const intrinsic = Number(p?.intrinsic ?? 0) & ~FROMFORM;
        // the timeout lives where timeout.js counts it down; the source bits
        // in the H<name> word
        setPropWord(`H${n}`, 0, intrinsic & ~TIMEOUT);
        TIMED_PROPS[i].set(u, intrinsic & TIMEOUT);
        setPropWord(`E${n}`, i + 1, Number(p?.extrinsic ?? 0));
        setPropWord(`B${n}`, i + 1, Number(p?.blocked ?? 0));
    });
    importSkills(rec.skills);
    u.uleft_handed = !!u.uhandedness;
    update_rank();
    // The current form's own properties (FROMFORM), Upolyd and the status
    // fields follow from the form; same speed, so umovement is kept.
    u.data = monster_by_pmidx(u.umonnum);
    set_uasmon();
    const monster = (r) => (r ? monsterIn(game.level, r) : null);
    u.usteed = monster(rec.riding?.steed);
    if (u.usteed) u.usteed.mridden = true;
    u.ustuck = monster(rec.swallowing?.stuckTo);
    game.spl_book = Array.from({ length: MAXSPELL }, (_, i) => {
        const sp = rec.spells?.[i];
        return sp ? { sp_id: objectByKey(sp.spell), sp_lev: sp.level, sp_know: sp.knowledge } : { sp_id: 0, sp_lev: 0, sp_know: 0 };
    });
}

// ---------------------------------------------------------------- TUTORIAL
// FIELDS.md 11.6: in the tutorial, nhlua.js nhl_gamestate() keeps the hero's
// own state in game.gg.gmst_*: a copy of u, the sequestered inventory (worn
// masks kept as flags), spells, discoveries and monster vitals.  The
// suspended Hero record is that copy read as the live hero would be, with the
// equipment its worn masks name.
const SLOT_BITS = EQUIPMENT.flatMap(({ wire, engine }) => {
    const slot = REGISTRY.bitsets.heroEquipmentSlots[wire];
    return slot ? [[engine, Number(REGISTRY.bitsets.objectWornMask.flags.find((f) => f.key === slot[0]).value)]] : [];
});
const cloneData = (v) => (Array.isArray(v) ? Array.from(v, cloneData)
    : v?.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneData(x)])) : v);
function asSuspended(gg, u, fn) {
    const keys = ['u', 'invent', 'spl_book', 'unweapon', ...SLOT_BITS.map(([m]) => m)], live = keys.map((k) => game[k]);
    Object.assign(game, { u, invent: gg.gmst_invent ?? [], spl_book: gg.gmst_spl_book, unweapon: false });
    for (const [m, bit] of SLOT_BITS) game[m] = game.invent.find((o) => o.owornmask & bit) ?? null;
    try { return fn(); } finally { keys.forEach((k, i) => { game[k] = live[i]; }); }
}
function exportTutorial() {
    const gg = game.gg ?? {};
    return { hungerWarningCompleted: !!game._tutorial_hunger_event_done,
        suspension: gg.gmst_stored ? asSuspended(gg, gg.gmst_ubak, () => ({ moves: String(gg.gmst_moves), hero: exportHero(),
            objectDiscoveries: discoveries(gg.gmst_disco), monsterVitality: vitalityOf(gg.gmst_mvitals), eggKnowledge: eggsOf(gg.gmst_mvitals) })) : null };
}
// Before the live hero's import, which resets what importHero() shares.
function importTutorial(t) {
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

// ---------------------------------------------------------------- MODULES
// FIELDS.md 4.1.1: the enabled extension modules with their api.state and
// added types (global), and a level's farlook descriptions.
const MODULES_V1 = 'ai.mazesofmenace.phase2.modules.v1', DESCRIPTIONS_V1 = 'ai.mazesofmenace.phase2.map-descriptions.v1';
const moduleIdentities = () => game.extensions.modules.map((m) => ({ id: m.id, version: m.version, namespace: m.content?.namespace ?? null }));
function exportModules() {
    const host = game.extensions;
    if (!host?.modules.length) return {};
    return { [MODULES_V1]: {
        modules: moduleIdentities(),
        moduleState: structuredClone(game.moduleState),
        objectTypes: host.objects.map((o) => ({ key: modKey(o), like: objectKey(o.mod_like) })),
        monsterTypes: host.monsters.map((m) => ({ key: modKey(m), like: monsterKey(m.mod_like) })),
        artifactTypes: artilist.filter((a) => a?.mod_id).map((a) => ({ key: modKey(a) })),
    } };
}
function exportDescriptions(lev) {
    const descriptions = Object.entries(lev.mapDescriptions ?? {}).map(([at, d]) => ({ position: at.split(',').map(Number),
        ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)) }))
        .sort((a, b) => a.position[1] - b.position[1] || a.position[0] - b.position[0]);
    return descriptions.length ? { [DESCRIPTIONS_V1]: { descriptions } } : {};
}

// ---------------------------------------------------------------- EXPORT ENTRY
// exportLivesnap() and the shared id and $ref helpers.
const ref = (kind, id) => ({ $ref: `#/entities/${kind}/${id}` });
const RULESET = { name: 'NetHack', variant: 'upstream', version: '5.0.0' };
const objectByKey = (key) => (objectIndex ??= new Map(objects.map((_, i) => [objectKey(i), i]))).get(key);
// Registry object keys by otyp ("<class> appearance: <description>" for the
// nameless extra description slots); module types by content id.
const objectKey = (otyp) => OBJECT_KEYS[otyp] ?? modKey(objects[otyp]);

// A $ref from the global part: carried objects live there, the rest in the
// current level's part.
const levelPrefix = () => `level:${ledger_no(game.u.uz)}`;
const objectRef = (o) => (o?.o_id ? { $ref: `${(game.invent || []).includes(o) ? '' : levelPrefix()}#/entities/objects/${objectId(o)}` } : null);
const monsterRef = (m) => ({ $ref: `${levelPrefix()}#/entities/monsters/${monsterId(m)}` });



// A fresh ISAAC64 seeded from config.seed: FIELDS.md 4.4's `lua`, and the
// display stream before its first draw (disprng.js seeds it lazily).
function seededStream(seed) {
    let v = BigInt.asUintN(64, BigInt(seed));
    const bytes = new Uint8Array(8);
    for (let i = 0; i < 8; i++, v >>= 8n) bytes[i] = Number(v & 0xffn);
    return exportStream(isaac64_init(bytes));
}

const message = (text, move) => (move == null ? { text } : { move: String(move), text });
function exportHistory() {
    const ring = msghist(), order = Array.from({ length: ring.rows }, (_, i) => (i + ring.maxrow) % ring.rows);
    return exportFields(statics, STATICS, exportFields(game, HISTORY, {
        messages: order.filter((i) => ring.data[i] != null).map((i) => message(ring.data[i], ring.moves?.[i])),
        pendingMessage: game._toplines ? message(game._toplines, game._toplines_move) : null,
        messageRecallOffset: (ring.maxrow - ring.maxcol + ring.rows) % ring.rows, oldestAtNextWrite: ring.data[ring.maxrow] != null,
        gameLog: (game.gamelog ?? []).map((e) => exportFields(e, LOG_ENTRY)), wishHistory: wish_history_list(),
    }));
}

export function exportLivesnap(config, settings) {
    monsterIndex = objectIndex = null;
    const ledger = ledger_no(game.u.uz), levelId = `level:${ledger}`;
    const part = (partId, kind) => ({ partId, format: `nethack-livesnap-${kind}-1` });
    const moves = String(game.moves);
    // do.js keys stored levels "dnum:dlevel"
    // (a revisited level keeps its stale stored copy; the live one wins).
    // The current level first, then the others by ledger (FIELDS.md 10.2).
    const here = `${game.u.uz.dnum}:${game.u.uz.dlevel}`;
    const bundles = [[levelId, currentBundle()], ...Object.entries(game._level_store ?? {}).filter(([k]) => k !== here).map(([k, b]) => {
        const [dnum, dlevel] = k.split(':').map(Number);
        return [`level:${ledger_no({ dnum, dlevel })}`, b];
    }).sort(([a], [b]) => entityNumber(a) - entityNumber(b))];
    const levelParts = bundles.map(([id, b]) => exportLevel(b, entityNumber(id))), levelIds = bundles.map(([id]) => id);
    const timers = exportTimers(bundles), globalLights = {}, migrating = game.migrating_mons ?? [];
    const lightOrder = exportLights(bundles, levelParts, globalLights);
    const at = config.datetime, globalExtensions = exportModules();
    return {
        format: 'mazes-phase2-session-3',
        config,
        settings,
        game: {
            format: 'nethack-livesnap-bundle-1',
            schemaVersion: 1,
            manifest: {
                format: 'nethack-livesnap-manifest-1', schemaVersion: 1, profile: 'continuous',
                ruleset: RULESET,
                gameId: `game:${config.seed}`, generation: moves,
                checkpoint: { kind: 'top-level-command-boundary', moves, inputSequence: moves, turnSequence: moves },
                currentLevel: levelId,
                global: part('global', 'global'),
                presentation: part('presentation', 'presentation'),
                levels: levelParts.map((l) => ({ levelId: l.levelId, part: part(l.levelId, 'level'), roomOrder: l.roomOrder }))
                    .sort((a, b) => (a.levelId < b.levelId ? -1 : 1)),
                requirements: [...new Set([globalExtensions, ...levelParts.map((l) => l.extensions)].flatMap(Object.keys))].sort(),
            },
            parts: {
                global: {
                    ...part('global', 'global'), schemaVersion: 1, ruleset: RULESET, extensions: globalExtensions,
                    rng: { core: exportStream(game.coreCtx), display: game._dispCtx ? exportStream(game._dispCtx) : seededStream(config.seed), lua: seededStream(config.seed) },
                    time: {
                        moves, turnSequence: moves, elapsedSimulationSeconds: '0', realTimeSeconds: '0',
                        // FIELDS.md 4.3: config.datetime is local time; tzOffset minutes reach UTC
                        birthDatetime: new Date(Date.parse(at.replace(/^(....)(..)(..)(..)(..)(..).*/, '$1-$2-$3T$4:$5:$6Z'))
                            + config.tzOffset * 60000).toISOString().replace(/\.\d+/, ''),
                    },
                    identity: exportFields(game, IDENTITY, { gameId: `game:${config.seed}`,
                        nextDungeonBranch: String(game.branches.length), nextLightSource: String(game.context_ident),
                        nextTimer: String((game._object_timer_id ?? 0) + 1) }),
                    hero: exportHero(),
                    commandContext: exportContext(),
                    dungeon: exportDungeon(levelIds),
                    knowledge: exportKnowledge(levelIds),
                    progress: exportProgress(),
                    staticOverlays: exportOverlays(Math.max(...levelIds.map(entityNumber))),
                    scheduler: { timerQueue: timers.map((t) => t.id) },
                    scriptState: { kind: 'upstream-5.0.0', data: { callbacks: {}, questTextLoaded: true } },
                    ordering: { lightSources: lightOrder, migratingMonsters: migrating.map(monsterId),
                        migratingObjects: (game.migrating_objs ?? []).map(objectId) },
                    gameplayFlags: exportFields(game, GAMEPLAY, { selectedPantheon: CODECS.role[0](game.pantheon ?? game.initrole), ...exportRules() }),
                    player: exportFields(game, PLAYER, {
                        // pl_character follows the human form's sex (polyself.c:324)
                        gameSeed: String(config.seed), characterCode: game.urole.name[(game.u.Upolyd ? game.u.mfemale : game.flags.female)
                            && game.urole.name.f ? 'f' : 'm'], preferredPet: PREFERRED_PETS[game.preferred_pet] ?? null,
                    }),
                    history: exportHistory(), tutorial: exportTutorial(),
                    entities: { objects: exportObjects([...ownedObjects(game.invent, { kind: 'hero-inventory' }),
                        ...ownedObjects(game.gg?.gmst_invent, { kind: 'free' }),
                        ...migrating.flatMap(inventoryOf),
                        ...(game.migrating_objs ?? []).flatMap((o) => [...ownedObjects([o], migrationPlacement(o))])]),
                        monsters: entityMap(migrating, monsterId, exportMonster),
                        timers: entityMap(timers, (t) => t.id, (t) => t), lightSources: globalLights },
                },
                ...Object.fromEntries(levelParts.map((l) => [l.levelId, l])),
                presentation: exportPresentation(),
            },
        },
    };
}
