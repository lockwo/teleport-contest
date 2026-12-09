// Phase II extension host (phase2/extensions/API.md).
//
// Loading: configureExtensions reads module.json from each config.jsModules
// record before chargen. options.js calls selectExtensions for OPTIONS=mods;
// jsmain.js _extensionSelector can revise the same choices with '?' at the name
// or random-character prompt. loadExtensions imports only enabled entries in
// config order. importTree rewrites relative imports to in-memory ESM data URLs.
//
// Declarations (API.md §2): loadExtensions snapshots content and definition,
// registers branch and native special-level builders, calls synchronous
// install(api) for state and listeners, and collects notices for pager.js.
// registerContent appends objects, monsters and artifacts based on native types.
// dungeon.js init_dungeons replaces Sokoban's layout in place (entry level first
// in definition.levels, at dlevel N). mklev.js dispatches to sp_lev.js load_special,
// which awaits the registered builder and runs native special-level finalization.
//
// Bridge (API.md §§1, 4, 5): extensionAPI wraps engine operations, exposing
// copied entity views and IDs rather than structs. des/selection use sp_lev and
// selvar; map effects use terrain, vision and display helpers (rectangular moves
// use extension-map.js). Entity effects use makemon, mkobj and invent; travel
// uses teleport and do.js; messages, prompts and random draws use native helpers.
//
// Hook call sites (API.md §3): api.on registers while installing. Engine calls
// await extensionEvent on the gameplay stack, copying the payload per listener.
// The extensionEvents table supplies the return value that stops each hook.
//   cmd_before: cmd.js rhack and extcmd-handlers.js doextcmd.
//   hero_step / hero_bump: cmd.js domove_core, refused_step and test_move_boulder.
//   hero_kick / hero_climb: dokick.js dokick and do.js doup (no up stair).
//   door_message: cmd.js open/close/lock/traps, extcmd-handlers.js picklock,
//     dokick.js kicks, dig.js digging, lock.js doorlock, zap.js zap_map and
//     zap_over_floor, monmove.js m_move_door and mb_trapped.
//   pick_lock: cmd.js pick_lock/pick_lock_door, extcmd-handlers.js pick_lock_box.
//   pickup: pickup.js pickup_object. object_used: apply.js doapply, potion.js
//     dodip, artifact.js arti_invoke, read.js doread/seffects, container use and
//     breakage in extcmd-handlers.js and tipping in pickup.js.
//   attack_monster / hero_attack_monster: melee and missiles in uhitm.js,
//     projectile hits in invent.js and monmove.js, magic in zap.js, muse.js,
//     explode.js, read.js and spell.js. extensionAttack orders the two hooks.
//   monster_action / monster_attack_hero: monmove.js dochug and mattacku.
//   monster_lifesave: mon.js lifesaved_monster. monster_killed: uhitm.js killed
//     and mhitm.js monkilled_mm. chat: extcmd-handlers.js dochat.
//   level_leave / level_travel: do.js goto_level before departure / after arrival.
//   end_turn: allmain.js end_turn_callbacks, before monsters answer the command.
//
// Persistence (phase2/state/FIELDS.md §4.1.1, phase2/UNDO.md "Moves"):
// api.state writes JSON to game.moduleState[moduleId]. des.map_description and
// map.setDescription write level.mapDescriptions. Livesnap exports the enabled
// source records in config.jsModules, state in the global modules.v1 extension,
// and descriptions in each level's map-descriptions.v1 extension. Import
// installs the enabled modules and replaces their initialized state with the
// saved state. Undo restores state and descriptions in the game graph without
// reinstalling modules. The runtime reflection table is derived from the
// current level's reflectionState key.
import { game } from './gstate.js';
import { extensionLevel, branchState, sokoName } from './extension-branch.js';
export { extensionLevel };
import { rn2 } from './rng.js';
import { rn2_on_display_rng, NUMMONS } from './disprng.js';
import { MFLAGS1, MFLAGS2, MFLAGS3, MSOUND, mflags1_of, mflags2_of, mflags3_of, msound_of,
    M1_FLY, M1_BREATHLESS, M1_CARNIVORE, M1_HERBIVORE, M1_METALLIVORE, M1_OMNIVORE } from './monflags_data.js';
import * as attackConstants from './monattk_data.js';
import { MATTK } from './monattk_data.js';
import { MON_MR, mon_mr } from './monmr_data.js';
import * as display from './display.js';
import * as C from './const.js';
import * as mkobj from './mkobj.js';
import { objects, NATIVE_OBJECT_COUNT, base_oc_weight, base_oc_cost,
    RING_CLASS, POTION_CLASS, SCROLL_CLASS, WAND_CLASS, SPBOOK_CLASS,
    COIN_CLASS, BALL_CLASS, CHAIN_CLASS, VENOM_CLASS } from './mkobj.js';
import { validateContent, validateDefinition, extensionEvents, rewriteModuleImports, checkExtensionState,
    extensionError, checkClosedRecord, plain, isRecord, canonicalJSON, attacks, damages, resistances, sounds, monsterNumbers,
    boxPrototypes } from './extension-validate.js';
import { undo_rebuild } from './undo.js';
import { NO_COLOR } from './terminal.js';

// Engine modules with startup cycles are loaded only after configuration.
let makemon, artifactModule;
const MANIFEST_FILE = 'module.json';

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const modulePath = p => typeof p === 'string' && /^[A-Za-z0-9._/-]*\.mjs$/.test(p)
    && !p.startsWith('/') && !p.split('/').includes('..');
const cleanModulePath = path => path.split('/').filter(p => p && p !== '.').join('/');
const coordinateValid = (x, y) => Number.isInteger(x) && Number.isInteger(y) && C.isok(x, y);
const invalid = subject => { throw new TypeError(`Invalid ${subject}`); };
function coordinate(x, y) {
    if (!coordinateValid(x, y)) invalid('map coordinate');
}
const here = ({ dnum, dlevel }) => dnum === game.u.uz.dnum && dlevel === game.u.uz.dlevel;
const water = typ => typ === C.POOL || typ === C.MOAT;
const artifactOrigins = ['gift', 'wish', 'named', 'viadip', 'lvldef', 'bones', 'rndm'];
let nativeObjectTypes;
let moduleGeneration = 0;

// Listing and selection (API.md "Module identity and loading", "The mods option").
// Reading manifests never evaluates module JavaScript.
// A module record holds module.json and .mjs files at safe relative paths,
// each canonical path once.
function checkModuleFiles(record, fail) {
    const keys = ['id', 'entry', 'files'];
    checkClosedRecord(record, keys, 'module record', fail, keys);
    if (!isRecord(record.files)) fail('files must be an object');
    const paths = new Set();
    for (const [path, source] of Object.entries(record.files)) {
        if (typeof source !== 'string' || (path !== MANIFEST_FILE && !modulePath(path))) fail(`invalid file ${path}`);
        const canonical = cleanModulePath(path);
        if (paths.has(canonical)) fail(`duplicate file ${path}`);
        paths.add(canonical);
    }
    if (!Object.hasOwn(record.files, MANIFEST_FILE)) fail('missing module.json');
}

// module.json (API.md "Module identity and loading"): its id and entry must
// match the record's.
function readModuleManifest(record, ids, fail) {
    let m;
    try { m = JSON.parse(record.files[MANIFEST_FILE]); } catch { fail('module.json must be JSON'); }
    const required = ['id', 'version', 'name', 'description', 'defaultEnabled', 'entry'];
    checkClosedRecord(m, [...required, 'replaces', 'adds'], 'module.json', fail, required);
    if (typeof m.id !== 'string' || !/^[a-z][a-z0-9_-]{1,31}$/.test(m.id) || m.id !== record.id || ids.has(m.id)) fail('invalid or duplicate id');
    if (!Number.isSafeInteger(m.version) || m.version < 1) fail('invalid version');
    if (!plain(m.name, 1, 60) || !plain(m.description, 0, 160)) fail('invalid name or description');
    if (typeof m.defaultEnabled !== 'boolean') fail('defaultEnabled must be boolean');
    if (!modulePath(m.entry) || m.entry !== record.entry || !Object.hasOwn(record.files, m.entry)) fail('invalid entry');
    if (Object.hasOwn(m, 'adds') && Object.hasOwn(m, 'replaces')) fail('adds and replaces are mutually exclusive');
    if (Object.hasOwn(m, 'adds')) fail(`unsupported added branch ${m.adds}`);
    if (Object.hasOwn(m, 'replaces') && m.replaces !== 'sokoban') fail(`unsupported replacement branch ${m.replaces}`);
    return m;
}

// Drop the types an earlier configuration added to the native tables.
function resetNativeTables() {
    nativeObjectTypes ||= objects.slice(0, NATIVE_OBJECT_COUNT).map(o => ({ ...o }));
    objects.length = NATIVE_OBJECT_COUNT;
    for (const table of [MFLAGS1, MFLAGS2, MFLAGS3, MSOUND, MATTK, MON_MR, game.mvitals])
        if (table?.length > NUMMONS) table.length = NUMMONS;
}

export function configureExtensions(records = []) {
    if (!Array.isArray(records)) throw new TypeError('jsModules must be an array');
    resetNativeTables();
    const ids = new Set();
    const choices = Array.from(records, record => {
        const fail = extensionError(record?.id);
        checkModuleFiles(record, fail);
        const manifest = readModuleManifest(record, ids, fail);
        ids.add(manifest.id);
        return { ...manifest, record, enabled: false };
    });
    game.moduleState = {};
    game.extensions = { choices, modules: [], objects: [], monsters: [], listeners: new Map(),
        builders: new Map(), types: new Map(), generation: ++moduleGeneration };
    selectExtensions(null);
}

// Each rc option replaces the entire selection. Defaults keep the first module
// for a branch, and an explicit list reports later conflicting ids.
export function selectExtensions(value, complain = () => {}) {
    const choices = game.extensions?.choices || [];
    for (const c of choices) c.enabled = false;
    const defaults = value == null || !value.trim();
    const names = defaults
        ? choices.filter(c => c.defaultEnabled).map(c => c.id)
        : value.toLowerCase().split(/[ +]+/).filter(Boolean);
    if (!defaults && names.length === 1 && names[0] === 'none') return;
    for (const id of new Set(names)) {
        const choice = choices.find(c => c.id === id);
        if (!choice) { complain(`mods: no extension named '${id}'`); continue; }
        const conflict = choice.replaces && choices.find(c => c.enabled && c.replaces === choice.replaces);
        if (conflict) {
            if (!defaults) complain(`mods: '${id}' replaces the same branch as '${conflict.id}'`);
            continue;
        }
        choice.enabled = true;
    }
}

// Resolve only relative imports within the supplied, validated in-memory tree.
// No filesystem or network module lookup is involved. Node and browsers keep
// every imported module for the life of the process, so a file's URL is the
// same in every game and its one instance serves them all. A file with a
// top-level let or var gets a per-game URL so that state starts over with each
// install (API.md "Persistence"), and so does every file importing it.
async function importTree(record) {
    const generation = game.extensions.generation;
    const fail = extensionError(record.id);
    const urls = new Map(), resolving = new Set(), files = new Map();
    for (const [path, source] of Object.entries(record.files)) {
        if (path !== MANIFEST_FILE) files.set(cleanModulePath(path), source);
    }
    function resolve(from, spec) {
        if (typeof spec !== 'string' || !/^\.\.?\//.test(spec)) fail(`external import ${spec}`);
        const parts = from.split('/');
        parts.pop();
        for (const part of spec.split('/')) {
            if (part === '..') {
                if (!parts.length) fail(`import outside module tree: ${spec}`);
                parts.pop();
            } else if (part && part !== '.') parts.push(part);
        }
        return parts.join('/');
    }
    // Each dynamic import uses the same private resolver and native ESM cache
    // as static imports, even when its specifier is computed during play.
    // Every install rebinds the resolver to its own tree.
    const bridge = `data:text/javascript,export let load;export function bind(f){load=f}#${record.id}`;
    let needBridge = false;
    function url(path) {
        if (urls.has(path)) return urls.get(path);
        if (resolving.has(path)) fail(`cyclic static import ${path}`);
        if (!files.has(path)) fail(`missing module file ${path}`);
        resolving.add(path);
        try {
            const original = files.get(path);
            let local = '__nh_import';
            while (original.includes(local)) local += '_';
            let { source, dynamic, variables } = rewriteModuleImports(original,
                spec => url(resolve(path, spec)), local);
            if (dynamic) {
                needBridge = true;
                source += `\nimport {load as ${local}_load} from ${JSON.stringify(bridge)};`
                    + `\nfunction ${local}(spec,options){return ${local}_load(${JSON.stringify(path)},spec,options)}\n`;
            }
            const tag = variables ? `?${generation}` : '';
            const bytes = new TextEncoder().encode(source + `\n//# sourceURL=extension:${record.id}/${path}${tag}\n`);
            let binary = '';
            for (let i = 0; i < bytes.length; i += 8192)
                binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
            const result = 'data:text/javascript;base64,' + btoa(binary);
            urls.set(path, result);
            return result;
        } finally { resolving.delete(path); }
    }
    const entry = url(cleanModulePath(record.entry));
    if (needBridge) (await import(bridge)).bind(async (from, spec, options) =>
        import(url(resolve(from, String(spec))), options));
    return import(entry);
}

// Snapshot the branch declaration (API.md §2 "definition"). An install
// function may retain the exported object, but cannot change the registered
// branch later.
async function registerBranchDefinition(host, installed, fail) {
    const { levels, ...metadata } = installed.definition;
    const def = installed.definition = {
        ...structuredClone(metadata),
        levels: levels.map(({ build, ...fields }) => ({ ...structuredClone(fields), build })),
    };
    if (host.branch) fail(`branch already replaced by ${host.branch.id}`);
    const { nativeSpecialLevel } = await import('./dungeon.js');
    for (const level of def.levels)
        if (nativeSpecialLevel(level.id)) fail(`native level id ${level.id}`);
    host.branch = installed;
    for (const level of def.levels) host.builders.set(level.id, { module: installed, ...level });
}

// Native special-level builders a module exports as `levels`.
function registerLevelBuilders(host, installed, levels, fail) {
    if (levels !== undefined && Object.prototype.toString.call(levels) !== '[object Object]')
        fail('levels must be an object');
    for (const [id, build] of Object.entries(levels || {})) {
        if (!/^[A-Za-z0-9_-]{1,31}$/.test(id) || typeof build !== 'function') fail(`invalid builder ${id}`);
        host.builders.set(id, { module: installed, id, build });
    }
}

// API.md §1 "Persistent State" and §3 "Event Hooks": during install only
// api.on() and api.state work; once install returns (phase.playing) on() is
// refused and the captured gameplay functions work in callbacks.
function installPhaseApi(api, fail) {
    const phase = { playing: false };
    function guarded(object, path = '') {
        return Object.fromEntries(Object.entries(object).map(([key, value]) => {
            const name = path + key;
            if (name === 'state') return [key, value];
            if (typeof value === 'function') return [key, (...args) => {
                if (name === 'on' ? phase.playing : !phase.playing)
                    fail(phase.playing ? 'on() is only available during install' : `${name}() is unavailable during install`);
                return value(...args);
            }];
            return [key, value && typeof value === 'object' ? guarded(value, name + '.') : value];
        }));
    }
    return { api: guarded(api), phase };
}

function runInstall(mod, api, fail) {
    const result = mod.install(api);
    if (result && typeof result.then === 'function') {
        Promise.resolve(result).catch(() => {}); // the startup error below owns this failure
        fail('install must be synchronous');
    }
}

// API.md §2 "notices": pager.js adds these to the help menu.
function readLicenseNotices(notices, fail) {
    if (!Array.isArray(notices)) fail('notices must be an array');
    return Array.from(notices, notice => {
        if (!plain(notice?.title,1,60) || typeof notice.text !== 'string'
            || notice.text.split('\n').some(line => !plain(line,0,79))) fail('invalid license notice');
        return { title:notice.title, text:notice.text };
    });
}

// One enabled module: import its files, validate its declarations, then
// register its branch, builders and listeners through install(api).
async function installModule(host, choice) {
    const mod = await importTree(choice.record);
    const fail = extensionError(choice.id);
    if (typeof mod.install !== 'function') fail('install must be a function');
    const installed = { ...choice };
    if (mod.content !== undefined) {
        try { installed.content = structuredClone(mod.content); }
        catch { fail('content must contain only static data'); }
    }
    validateContent(installed);
    installed.definition = mod.definition;
    validateDefinition(installed);
    installed.api = await extensionAPI(installed);
    host.modules.push(installed);
    game.moduleState[choice.id] = { __host_enabled: true };
    if (mod.definition) await registerBranchDefinition(host, installed, fail);
    registerLevelBuilders(host, installed, mod.levels, fail);
    const { api, phase } = installPhaseApi(installed.api, fail);
    installed.api = api;
    runInstall(mod, api, fail);
    phase.playing = true;
    if (mod.notices !== undefined) installed.notices = readLicenseNotices(mod.notices, fail);
}

// Install-time declarations (API.md §2): keep builders, listeners and type
// registries on the runtime host, and initialize the separately saved state map.
export async function loadExtensions() {
    artifactModule = await import('./artifact.js');
    artifactModule.reset_module_artifacts();
    const host = game.extensions;
    const enabled = host.choices.filter(c => c.enabled);
    game.extensionModules = enabled.map(c => c.record);
    if (enabled.length) {
        host.matchColor = (await import('./options.js')).match_str2clr;
        makemon = await import('./makemon.js');
    }
    for (const choice of enabled) await installModule(host, choice);
    for (const mod of host.modules) await registerContent(mod);
}

// Event dispatch (API.md §3): await listeners in registration order and give
// each a fresh copy of the payload, including data from native entity views.
export async function extensionEvent(event, payload) {
    const stop = typeof event === 'string' && Object.hasOwn(extensionEvents, event) ? extensionEvents[event] : null;
    for (const fn of game.extensions?.listeners.get(event) || []) {
        const result = await fn(clone(payload));
        if (stop?.(result, payload)) return result;
    }
}

// The per-module API closes over identity, not persistent values or entity
// pointers. Resolve saved state and IDs against the live game on each call.
async function extensionAPI(mod) {
    const sp = await import('./sp_lev.js');
    const maze = await import('./mkmaze.js');
    const symbols = await import('./symbols.js');
    const { dist2 } = await import('./hacklib.js');
    const { within_bounded_area } = await import('./rect.js');
    const monClass = ch => {
        const i = symbols.def_monsyms.findIndex(m => m.sym === ch || m.sym === String.fromCharCode(ch));
        return i < 0 ? symbols.def_monsyms.length : i;
    };
    game.extensions.symbols = symbols;
    const sel = await import('./selvar.js');
    const cmd = await import('./cmd.js');
    const vision = await import('./vision.js');
    const teleport = await import('./teleport.js');
    const dungeon = await import('./dungeon.js');
    const invent = await import('./invent.js');
    const youprop = await import('./youprop.js');
    const trapModule = await import('./trap.js');
    const { canspotmon } = await import('./uhitm.js');
    const monModule = await import('./mon.js');
    const doModule = await import('./do.js');
    sp.bind_sp_lev_externs({
        fixup_special: maze.fixup_special, def_char_to_monclass: monClass,
        oname:invent.oname, artifact_exists:artifactModule.artifact_exists,
        delete_contents:(await import('./shk.js')).delete_contents,
        mdrop_special_objs:(await import('./steal.js')).mdrop_special_objs,
        bury_an_obj:(await import('./dig.js')).bury_an_obj,
        vampshifted:(await import('./insight.js')).vampshifted,
        rndmonnum:mkobj.rndmonnum,
    });
    // API.md §§1, 5: validate IDs/specs and resolve native objects on demand.
    const itemType = spec => {
        if (!spec || typeof spec.id !== 'string') throw new TypeError('Object id required');
        const { quantity, spe, buc } = spec;
        if (quantity !== undefined && (!Number.isSafeInteger(quantity) || quantity < 1)) invalid('object quantity');
        if (spe !== undefined && !Number.isInteger(spe)) invalid('enchantment');
        if (buc !== undefined && !['blessed', 'uncursed', 'cursed'].includes(buc)) invalid('curse status');
        const otyp = sp.find_objtype(spec.id, -1);
        if (otyp <= 0) throw new TypeError(`Unknown object id ${spec.id}`);
        return otyp;
    };
    const makeItem = spec => {
        const obj = mkobj.mksobj(itemType(spec), false, false);
        const { quantity, spe, buc } = spec;
        if (quantity !== undefined) obj.quan = quantity;
        if (spe !== undefined) obj.spe = spe;
        if (buc === 'blessed') mkobj.bless(obj);
        else if (buc === 'cursed') mkobj.curse(obj);
        else if (buc === 'uncursed') { mkobj.unbless(obj); mkobj.uncurse(obj); }
        obj.owt = mkobj.weight(obj);
        return obj;
    };
    const findObject = invent.o_on;
    const accessibleObject = oid => findObject(oid, game.invent) || findObject(oid, game.level.objects);
    const anyObject = oid => accessibleObject(oid) || findObject(oid, game.level.buriedobjlist)
        || game.level.monsters.map(m => findObject(oid, m.minvent)).find(Boolean);
    const destination = id => {
        const level = mod.definition?.levels.findIndex(l => l.id === id) ?? -1;
        const match = typeof id === 'string' && /^dungeon:(\d+):(\d+)$/.exec(id);
        const dest = level >= 0 ? {dnum:game.sokoban_dnum,dlevel:mod.definition.levels.length-level}
            : match ? {dnum:Number(match[1]),dlevel:Number(match[2])} : null;
        if (!dest || !game.dungeons[dest.dnum] || dest.dlevel < 1
            || dest.dlevel > game.dungeons[dest.dnum].num_dunlevs) throw new TypeError(`Unknown extension destination ${id}`);
        return dest;
    };
    const { nhl_getmap } = await import('./nhlua.js');
    const { yn_function } = await import('./extcmd-handlers.js');
    const live = mid => game.level.monsters.find(m => m.m_id === mid && m.mhp > 0);
    const owned = mid => {
        const m = live(mid);
        return ownsType(m?.data,mod.id) ? m : null;
    };
    const mobile = mid => {
        const mon = live(mid);
        return mon && !mon.wormno && !mon.mtrapped && mon !== game.u.usteed && mon !== game.u.ustuck ? mon : null;
    };
    const redraw = (x, y) => { vision.vision_recalc(0); display.newsym(x, y); return true; };
    // Map queries and mutations (API.md §5). Runtime coordinates are absolute.
    const ordinaryTerrain = [C.STONE, C.VWALL, C.HWALL, C.ROOM, C.CORR, C.POOL, C.MOAT];
    const map = {
        reveal: async (x1,y1,x2,y2) => {
            coordinate(x1,y1); coordinate(x2,y2);
            if (x1 > x2 || y1 > y2) invalid('reveal rectangle');
            for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++) {
                const loc=game.level.at(x,y);
                if(loc.typ===C.STONE && ((loc.wall_info||0)&(C.W_NONDIGGABLE|C.W_NONPASSWALL))) continue;
                loc.seenv=C.SVALL;
                if(!vision.cansee(x,y)) loc.waslit=true;
                if(loc.typ===C.SDOOR) loc.flags=loc.doormask=loc.wall_info=0;
                display.map_background(x,y,1);
                const boulder=game.level.objects.find(o=>o.ox===x&&o.oy===y&&o.otyp===mkobj.BOULDER);
                if(boulder) display.map_object(boulder,1);
            }
            const { map_trap } = await import('./detect.js');
            for (const trap of game.level.traps || []) if (within_bounded_area(trap.tx, trap.ty, x1, y1, x2, y2)) {
                trap.tseen = 1;
                map_trap(trap, 1);
            }
            for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++)
                if(vision.cansee(x,y) || C.u_at(x,y)) display.newsym(x,y);
        },
        permuteRectangles: async (...args) => (await import('./extension-map.js')).permuteRectangles(...args),
        getmap: (x, y) => {
            coordinate(x, y);
            const view = nhl_getmap(x - sp.gx.xstart, y - sp.gy.ystart);
            view.typ_name = cmd.levltyp_to_name(view.typ);
            const stair = display.stairway_at(x, y);
            if (stair && (view.typ === C.STAIRS || view.typ === C.LADDER)) view.flags.up = !!stair.up;
            return view;
        },
        canSee: async (x, y) => {
            coordinate(x, y);
            if (game.vision_full_recalc) vision.vision_recalc(0);
            return !youprop.Blind_hero() && !!vision.cansee(x, y);
        },
        isLit: (x, y) => {
            coordinate(x, y);
            return !!game.level.at(x, y).lit || !!(game.viz_array?.[y]?.[x] & C.TEMP_LIT);
        },
        setDescription: async (x, y, text, color, glyph) => {
            if (text === null && (color != null || glyph != null)) throw new TypeError('Cleared description has overrides');
            const key = descriptionKey(x, y, text, color, glyph), descriptions = game.level.mapDescriptions ||= {};
            const value = text === null ? undefined : { text, ...(color == null ? {} : { color }),
                ...(glyph == null ? {} : { glyph }) };
            const old = descriptions[key];
            if (old?.text === value?.text && old?.color === value?.color && old?.glyph === value?.glyph) return false;
            if (value) descriptions[key] = value;
            else delete descriptions[key];
            // newsym reuses the rendered memory outside sight. Restyle only
            // remembered terrain, not an object, trap or unexplored square.
            const loc = game.level.at(x, y);
            if (loc.remembered_glyph && (loc.remembered_glyph.darkroom || loc.glyph === display.back_to_glyph(x, y)))
                loc.remembered_glyph = display.remembered_cell(loc.glyph, x, y);
            display.newsym(x, y);
            return true;
        },
        setStructure: async (x, y, kind) => {
            coordinate(x, y);
            const kinds = { 'vertical wall':[C.VWALL, 0], 'horizontal wall':[C.HWALL, 0],
                'iron bars':[C.IRONBARS, 0], 'secret door':[C.SDOOR, 0],
                'closed door':[C.DOOR, C.D_CLOSED], 'locked door':[C.DOOR, C.D_LOCKED], 'open door':[C.DOOR, C.D_ISOPEN] };
            if (!kinds[kind]) invalid('structure');
            const [typ, doormask] = kinds[kind], loc = game.level.at(x, y);
            if (!ordinaryTerrain.includes(loc.typ) && ![C.SDOOR, C.DOOR, C.IRONBARS].includes(loc.typ)) return false;
            const occupied = C.u_at(x, y) || makemon.mm_mon_at(x, y) || display.vobj_at(x, y);
            if ((water(loc.typ) && (occupied || waterSupport(x, y)))
                || (loc.typ === typ && (loc.doormask || loc.wall_info || loc.flags || 0) === doormask)) return false;
            if (kind !== 'open door' && (C.u_at(x, y) || await cmd.obstructed(x,y,true))) return false;
            sp.set_levltyp_lit(x, y, typ, sp.SET_LIT_NOCHANGE);
            loc.doormask = doormask;
            loc.wall_info = loc.flags = 0;
            loc.horizontal = typ === C.HWALL;
            if (typ === C.DOOR || typ === C.SDOOR) sp.set_door_orientation(x, y);
            vision.recalc_block_point(x, y);
            return redraw(x, y);
        },
        setTerrain: async (x, y, kind) => {
            coordinate(x, y);
            const typ = { floor:C.ROOM, pool:C.POOL, moat:C.MOAT }[kind];
            if (typeof typ !== 'number') invalid('terrain');
            const loc = game.level.at(x, y);
            if (typ === loc.typ || !ordinaryTerrain.includes(loc.typ)) return false;
            sp.set_levltyp_lit(x, y, typ, sp.SET_LIT_NOCHANGE);
            loc.flags = loc.doormask = loc.wall_info = loc.horizontal = 0;
            vision.recalc_block_point(x, y); game.vision_full_recalc = 1;
            if (typ !== C.ROOM) await (await import('./dig.js')).liquid_flow(x, y, typ, null);
            else {
                if (C.u_at(x, y)) await trapModule.pooleffects(false);
                const mon = makemon.mm_mon_at(x, y);
                if (mon) await monModule.minliquid(mon);
            }
            return redraw(x, y);
        },
        reflect: async (sx, sy, x, y) => {
            coordinate(sx, sy); coordinate(x, y);
            const source = (game.extensions.reflections ||= {})[`${x},${y}`] ||= [];
            source[0] = sx; source[1] = sy; // retain whether the previous image needs erasing
            return display.extensionReflection(x, y);
        },
        unreflect: async (x, y) => {
            coordinate(x, y);
            delete (game.extensions.reflections ||= {})[`${x},${y}`];
            display.newsym(x, y); return true;
        },
    };
    const { acurr_eff: ACURR } = await import('./attrib.js');
    // Level construction (API.md §4): use the native des bindings. A build
    // shares the sp_lev coder and map origin established by load_special.
    const nativeDes = sp.l_register_des();
    const des = {};
    for (const name of ['door', 'engraving', 'exclusion', 'feature', 'ladder',
        'level_flags', 'level_init', 'levregion', 'non_diggable', 'non_passwall',
        'stair', 'teleport_region', 'terrain', 'trap']) {
        des[name] = nativeDes[name];
    }
    des.map = spec => sp.lspo_map({ ...spec, in_themerooms: false });
    des.region = (region, lit) => {
        if (!lit) return sp.lspo_region(region);
        sel.selection_iterate(lit === 'lit' ? sel.l_selection_grow(region) : region,
            (x, y) => sp.sel_set_lit(x, y, lit === 'lit'));
    };
    des.map_description = spec => {
        if (spec.text === null) throw new TypeError('Missing map description');
        const key = descriptionKey(spec.x + sp.gx.xstart, spec.y + sp.gy.ystart, spec.text, spec.color, spec.glyph);
        const descriptions = game.level.mapDescriptions ||= {};
        if (descriptions[key]) throw new TypeError('Duplicate map description');
        descriptions[key] = { text: spec.text, glyph: spec.glyph, color: spec.color };
    };
    // Both construction operations expose semantic views, including inside
    // the callback for contents or inventory generated by sp_lev.
    for (const [name, field, view] of [['object', 'contents', objectView], ['monster', 'inventory', monsterView]])
        des[name] = async spec => view(await nativeDes[name]({
            ...spec, ...(spec[field] ? { [field]: entity => spec[field](view(entity)) } : {}),
        }));
    // For des calls during play, use a temporary coder and absolute coordinates.
    // Restore the previous coder, map origin and dimensions even on failure.
    for (const [name, fn] of Object.entries(des)) des[name] = async (...args) => {
        if (game.extensions.building || game.extensions.runtimeDes) return await fn(...args);
        const state=sp.sp_lev_state(), saved={...state}, gx={...sp.gx}, gy={...sp.gy};
        state.coder={croom:null,allow_flips:0,premapped:false,solidify:false,n_subroom:1,
            tmproomlist:[null],failed_room:[false]};
        state.container_idx=0; state.container_obj=[]; state.invent_carrying_monster=null;
        sp.gx.xstart=sp.gy.ystart=0; sp.gx.xsize=80; sp.gy.ysize=21;
        game.extensions.runtimeDes=true;
        try {
            return await fn(...args);
        } finally {
            Object.assign(state,saved); Object.assign(sp.gx,gx); Object.assign(sp.gy,gy);
            game.extensions.runtimeDes=false;
        }
    };
    // Runtime effects (API.md §5): UI, monsters, objects, movement and travel.
    return {
        des,
        map,
        yn: question => yn_function(question, 'yn', 'n', false),
        passage: async text => {
            if (typeof text !== 'string' || text.length > 65536 || /[^\x20-\x7e\n]/.test(text)) invalid('passage');
            await invent.tty_text_window(wrapExtensionText(text,76));
        },
        monster: {
            create: async (spec,x,y) => {
                coordinate(x,y);
                if (!spec || typeof spec.id !== 'string'
                    || [spec.tame, spec.peaceful].some(v => v !== undefined && typeof v !== 'boolean')
                    || (spec.inventory !== undefined && !Array.isArray(spec.inventory)))
                    invalid('monster specification');
                const type=game.extensions.monsters.find(m=>m.mod_id===spec.id&&ownsType(m,mod.id));
                if(!type) throw new TypeError('Monster type is not owned by module');
                for(const entry of spec.inventory||[]) itemType(entry);
                if(!teleport.goodpos(x,y,{data:type},C.GP_AVOID_MONPOS)) return null;
                const mon=makemon.makemon(type,x,y,C.NO_MINVENT|C.MM_NOMSG|(spec.peaceful===false?C.MM_ANGRY:0));
                if(!mon) return null;
                if(spec.tame) {
                    if(!await (await import('./dothrow.js')).tamedog(mon,null,false)) { await monModule.mongone(mon); return null; }
                } else if(spec.peaceful) { mon.mpeaceful=1; makemon.set_malign(mon); }
                for(const entry of spec.inventory||[]) makemon.mpickobj(mon,makeItem(entry));
                display.newsym(x,y); return monsterView(mon);
            },
            take: async (mid,oid) => {
                const mon=owned(mid), obj=accessibleObject(oid);
                if(!mon||!obj||obj.owornmask) return false;
                const onFloor = obj.where === C.OBJ_FLOOR, ox = obj.ox, oy = obj.oy;
                if(obj.where===C.OBJ_INVENT) invent.freeinv(obj); else invent.obj_extract_self(obj);
                if(onFloor) display.newsym(ox, oy);
                makemon.mpickobj(mon,obj); return true;
            },
            stow: async (mid,oid,containerOid) => {
                const mon=owned(mid), obj=mon?.minvent?.find(o=>o.o_id===oid),
                    box=mon?.minvent?.find(o=>o.o_id===containerOid);
                if(!obj||!box||obj===box||obj.owornmask||!mkobj.Is_container(box.otyp)
                    ||box.otyp===mkobj.BAG_OF_TRICKS||objects[box.otyp].holds===false) return false;
                invent.obj_extract_self(obj); mkobj.add_to_container(box,obj); box.owt=mkobj.weight(box);
                display.newsym(mon.mx,mon.my); return true;
            },
            transfer: async (mid,id,x,y) => {
                if (!coordinateValid(x, y)) return false;
                const dest=destination(id);
                const migrating=(game.migrating_mons||[]).find(m=>m.m_id===mid&&ownsType(m.data,mod.id));
                if(migrating) {
                    migrating.mux=dest.dnum; migrating.muy=dest.dlevel;
                    migrating.mtrack[0].x=C.MIGR_EXACT_XY;
                    migrating.mtrack[1]={x,y}; return true;
                }
                const mon=owned(mid); if(!mon) return false;
                await (await import('./dog.js')).migrate_to_level(mon,dungeon.ledger_no(dest),C.MIGR_EXACT_XY,{x,y});
                return true;
            },
            current: mid => { const m = owned(mid); return m ? { ...monsterView(m), hp:m.mhp, max_hp:m.mhpmax } : null; },
            inventory: mid => (owned(mid)?.minvent || []).map(objectView),
            name: async (mid, text) => {
                const m = owned(mid); if (!m || !text) return false;
                (await import('./do_name.js')).christen_monst(m, text); display.newsym(m.mx, m.my); return true;
            },
            anger: async mid => {
                const m = owned(mid); if (!m || m.mtame || !m.mpeaceful) return false;
                m.mpeaceful = 0; makemon.set_malign(m); return true;
            },
            flee: async (mid, turns) => {
                if (!Number.isInteger(turns) || turns < 1 || turns > 127) invalid('flee duration');
                const m = owned(mid); if (!m) return false;
                await (await import('./monmove.js')).monflee(m, turns, true, false); return true;
            },
            remove: async (mid, drop) => {
                const m = owned(mid); if (!m) return false;
                if (drop === true) await (await import('./dogmove.js')).relobj(m, 1, false);
                await monModule.mongone(m); return true;
            },
        },
        step: async (mid, x, y) => {
            const m = mobile(mid);
            if (!m) return false;
            let distance = dist2(m.mx,m.my,x,y), target = null;
            for (let dy=-1; dy<=1; dy++) for (let dx=-1; dx<=1; dx++) {
                const nx=m.mx+dx, ny=m.my+dy, d=dist2(nx,ny,x,y);
                if (!C.isok(nx,ny) || d >= distance || !teleport.goodpos(nx,ny,m,0)
                    || (dx && dy && (game.level.at(nx,ny).typ === C.DOOR || game.level.at(m.mx,m.my).typ === C.DOOR))) continue;
                distance=d; target=[nx,ny];
            }
            if (!target) return false;
            const [ox,oy]=[m.mx,m.my]; m.mx=target[0]; m.my=target[1];
            display.newsym(ox,oy); display.newsym(m.mx,m.my); return true;
        },
        shove: async (mid,x,y) => {
            coordinate(x,y); const m = mobile(mid);
            if (!m || (m.mx === x && m.my === y) || C.u_at(x,y) || !teleport.goodpos(x,y,m,0)) return false;
            await teleport.rloc_to(m,x,y); return true;
        },
        moveObject: async (oid,x,y) => {
            coordinate(x,y); const obj=game.level.objects.find(o=>o.o_id===oid);
            if (!obj || obj.otyp===mkobj.BOULDER || obj===game.uball || obj===game.uchain || !C.ACCESSIBLE(game.level.at(x,y).typ)) return false;
            const [ox,oy]=[obj.ox,obj.oy];
            mkobj.obj_extract_self_mkobj(obj); mkobj.place_object(obj,x,y); display.newsym(ox,oy); display.newsym(x,y); return true;
        },
        hurtle: async (...args) => (await import('./dothrow.js')).hurtle(...args,false),
        createObject: async (spec,x,y) => {
            if(x!==undefined||y!==undefined) coordinate(x,y);
            const otyp=itemType(spec);
            const artifact=spec.artifact && game.extensions.artifacts?.get(spec.artifact);
            if(spec.artifact && !artifact) throw new TypeError('Unknown module artifact');
            const record=artifact ? artifactModule.artilist[artifact] : null;
            if(record && record.otyp!==otyp) throw new TypeError('Artifact has a different object type');
            const obj=makeItem(spec);
            if(artifact) {
                const info=game.artiinfo?.[artifact];
                const kept = info?.exists && !artifactOrigins.some(key => info[key]);
                if(artifactModule.arti_exists(artifact)&&!kept) { invent.obfree(obj,null); return null; }
                if(kept) game.artiexist.delete(artifact);
                await invent.oname(obj,record.name,C.ONAME_LEVEL_DEF|C.ONAME_KNOW_ARTI);
                obj.dknown=obj.known=obj.rknown=1; artifactModule.discover_artifact(artifact);
            }
            if(x!==undefined) { mkobj.place_object(obj,x,y); display.newsym(x,y); return objectView(obj); }
            const {The}=await import('./objnam.js');
            const held=await invent.hold_another_object(obj,'Oops!  %s out of your grasp!',The(invent.aobjnam(obj,'slip')),null);
            return held?.where===C.OBJ_INVENT?objectView(held):null;
        },
        consume: async oid => {
            const obj=accessibleObject(oid);
            if(!obj || (obj.owornmask & ~(C.W_WEP|C.W_SWAPWEP|C.W_QUIVER))) return false;
            const artifact=obj.oartifact && artifactModule.artilist[obj.oartifact]?.mod_id ? obj.oartifact : 0;
            const info=artifact && {...game.artiinfo[artifact]};
            if(obj.where===C.OBJ_INVENT) invent.useup(obj);
            else if(obj.where===C.OBJ_FLOOR) await invent.useupf(obj,1);
            else if (obj.quan > 1) { obj.quan--; mkobj.container_weight(obj); }
            else { invent.obj_extract_self(obj); invent.obfree(obj,null); }
            if(artifact) {
                game.artiexist.add(artifact);
                for (const key of artifactOrigins) info[key] = 0;
                game.artiinfo[artifact] = info;
            }
            return true;
        },
        setLock: async (oid,lock,known) => {
            if (!['locked', 'unlocked', 'broken'].includes(lock) || (known != null && typeof known !== 'boolean')) invalid('box lock');
            const obj=anyObject(oid), type=objects[obj?.otyp];
            if(!obj||!ownsType(type,mod.id)||!type.mod_box) return false;
            obj.olocked=Number(lock==='locked'); obj.obroken=Number(lock==='broken');
            if(known!=null) obj.lknown=Number(known);
            if(obj.where===C.OBJ_FLOOR) display.newsym(obj.ox,obj.oy); else invent.update_inventory();
            return true;
        },
        markPrize: oid => {
            const obj=anyObject(oid);
            if(!obj||mod!==game.extensions.branch||game.context.achieveo?.soko_prize_oid
                || game.u.uachieved?.includes(C.ACH_SOKO_PRIZE)) return false;
            const ach=game.context.achieveo ||= {};
            ach.soko_prize_oid=obj.o_id; ach.soko_prize_otyp=obj.otyp; obj.nomerge=1;
            return true;
        },
        sendObject: async (oid,id) => {
            const dest=destination(id), obj=findObject(oid,game.level.objects);
            if(!mod.definition?.levels.some(l=>l.id===id)) throw new TypeError('Object destination must be in module branch');
            if (!obj || here(dest)) return false;
            invent.obj_extract_self(obj); mkobj.add_to_migration(obj);
            obj.ox=dest.dnum; obj.oy=dest.dlevel; obj.owornmask=C.MIGR_RANDOM|C.MIGR_NOBREAK; return true;
        },
        // Queue the transition. do.js deferred_goto applies any custom landing
        // after goto_level, rather than changing levels inside a callback.
        transfer: async (id,message,at) => {
            const dest=destination(id);
            if (typeof message !== 'string' || here(dest)) invalid('hero transfer');
            if(at!==undefined) {
                if (!Array.isArray(at) || at.length !== 2) invalid('transfer landing');
                coordinate(...at);
            }
            if(game.context.extensionTransfer) return false;
            game.context.extensionTransfer={...dest,at:at??null};
            doModule.schedule_goto(dest,0,null,message||null); return true;
        },
        teleport: async (x,y) => {
            if (x === undefined && y === undefined) {
                const region = game.updest || {};
                const { place_lregion } = await import('./mklev.js');
                let target;
                await place_lregion(region.lx || 0,region.ly || 0,region.hx || 0,region.hy || 0,
                    region.nlx ?? -1,region.nly ?? -1,region.nhx ?? -1,region.nhy ?? -1,
                    C.LR_UPTELE,null,(tx,ty) => { target=[tx,ty]; });
                if (!target) { await display.impossible("Couldn't place lregion type 4!"); return false; }
                [x,y]=target;
            }
            coordinate(x,y);
            if (!clearLanding(x,y)) return false;
            await teleport.teleds(x,y,0); return true;
        },
        // API.md §4: selection bounds are relative to the builder's map origin.
        selection: { area: (x1, y1, x2, y2) => {
            const relative = game.extensions.building || game.extensions.runtimeDes;
            const dx = relative ? sp.gx.xstart : 0, dy = relative ? sp.gy.ystart : 0;
            return sel.l_selection_fillrect(null, x1 + dx, y1 + dy, x2 + dx, y2 + dy);
        } },
        // Semantic queries and state (API.md §1).
        hero: oid => {
            const u = game.u, level = extensionLevel();
            const inventory = (game.invent || []).map(o => ({ ...objectView(o), lit: !!o.lamplit }));
            const hero = { x: u.ux, y: u.uy, blind: !!youprop.Blind_hero(), hallucinating: !!display.Hallucination_u(),
                dex: ACURR(C.A_DEX), cha: ACURR(C.A_CHA), female: !!game.flags.female,
                role: game.urole?.name?.m ?? '', inventory, amulet: !!u.uhave?.amulet,
                dungeon: level ? sokoName() : game.dungeons[u.uz.dnum].dname,
                level: level?.id ?? null, place: `dungeon:${u.uz.dnum}:${u.uz.dlevel}`,
                zone: C.In_endgame(u.uz) ? 'endgame' : dungeon.Is_sanctum(u.uz) ? 'sanctum'
                    : teleport.In_W_tower(u.ux,u.uy,u.uz) ? 'wizard_tower'
                    : !level && C.In_sokoban(u.uz) ? 'sokoban' : null };
            if (oid != null) hero.carries = !!findObject(oid, game.invent);
            return hero;
        },
        monsters: () => monModule.fmonOrder().filter(m => m.mhp > 0 && canspotmon(m)).map(monsterView),
        monsterAt: (x, y) => {
            if (!coordinateValid(x, y)) return null;
            const m = display.m_at(x, y);
            return m && m.mhp > 0 ? monsterView(m) : null;
        },
        objects_at: (x, y) => coordinateValid(x, y)
            ? mkobj.fobj(game.level, x, y).reverse().map(objectView) : [],
        state: {
            get: key => {
                const state = game.moduleState[mod.id];
                return Object.hasOwn(state, key) ? clone(state[key]) : undefined;
            },
            set: (key, value) => {
                const saved = clone(value ?? null);
                checkExtensionState(key, saved);
                game.moduleState[mod.id][key] = saved;
            },
        },
        on: (event, callback) => {
            if (typeof event !== 'string' || !Object.hasOwn(extensionEvents, event))
                throw new TypeError(`Unknown extension event ${event}`);
            if (typeof callback !== 'function') throw new TypeError('Extension callback must be a function');
            const listeners = game.extensions.listeners;
            if (!listeners.has(event)) listeners.set(event, []);
            listeners.get(event).push(callback);
        },
        rn2, displayRn2: rn2_on_display_rng, pline: display.pline,
        moves: () => game.moves,
    };
}

// Content registration (API.md §2): clone allowed native prototypes into
// engine tables. Matching shared declarations reuse a type and add its owner.
const typeName = spec => spec.name ?? spec.id.split(':')[1].replaceAll('_', ' ');
const CLASS_NAME_PREFIXES = { [RING_CLASS]:'ring', [POTION_CLASS]:'potion', [SCROLL_CLASS]:'scroll',
    [SPBOOK_CLASS]:'spellbook', [WAND_CLASS]:'wand' };
const F_CONTAINER = 8, F_UNIQUE = 64, NODIR = 1;
const nativeObjectName = o => (!CLASS_NAME_PREFIXES[o.oclass] || o.name === 'novel'
    ? o.name : `${CLASS_NAME_PREFIXES[o.oclass]} of ${o.name}`);
function registerObjectTypes(mod, objectSpecs, fail) {
    const host = game.extensions;
    for (const spec of objectSpecs) {
        const name = typeName(spec);
        if (sharedType(spec,mod.id,'object')) continue;
        const prototype = nativeObjectTypes.find(o => o.name && nativeObjectName(o) === spec.like);
        if (!prototype) fail(`invalid object prototype ${spec.like}`);
        if (objects.some(o => o.name?.toLowerCase() === name.toLowerCase())) fail(`duplicate object name ${name}`);
        if ([COIN_CLASS, BALL_CLASS, CHAIN_CLASS, VENOM_CLASS].includes(prototype.oclass)
            || (prototype.oclass === SPBOOK_CLASS && prototype.name !== 'novel'))
            fail('forbidden object prototype');
        const otyp = objects.length;
        const object = { ...prototype, otyp, mod_id: spec.id, mod_owner: mod.id, mod_like: prototype.otyp,
            name, sym: spec.id, // its own identity, also for native enum-symbol lookups
            oc_prob: 0, oc_unique: 0, oc_name_known: 1, oc_encountered: 1,
            oc_uname: null, oc_descr_idx: otyp, oc_name_idx: otyp,
            oc_weight: spec.weight ?? base_oc_weight({ otyp: prototype.otyp }),
            oc_cost: spec.cost ?? base_oc_cost(prototype.otyp), fixed: spec.fixed,
            invokable: !!spec.invokable, holds: spec.holds !== false,
            mod_box: boxPrototypes.includes(spec.like),
        };
        if (spec.material !== undefined) {
            object.material = C.materialnm.indexOf(spec.material);
            if (object.material < 0) fail('invalid material');
        }
        if (!object.mod_box) object.flags &= ~F_CONTAINER;
        object.flags &= ~F_UNIQUE;
        if (prototype.oclass === WAND_CLASS) object.dir = NODIR;
        objects.push(object);
        host.objects.push(object);
        rememberType(spec,mod.id,'object',object);
    }
}

const DIET_FLAGS = { none:0, carnivore:M1_CARNIVORE, herbivore:M1_HERBIVORE, omnivore:M1_OMNIVORE, metal:M1_METALLIVORE };
function monsterFlags1(prototype, spec) {
    let f1 = mflags1_of(prototype);
    for (const [field, bit] of [['flying', M1_FLY], ['breathless', M1_BREATHLESS]])
        if (spec[field] !== undefined) f1 = spec[field] ? f1 | bit : f1 & ~bit;
    if (spec.diet !== undefined) {
        f1 &= ~(M1_CARNIVORE | M1_HERBIVORE | M1_METALLIVORE);
        f1 |= DIET_FLAGS[spec.diet];
    }
    return f1;
}
async function registerMonsterTypes(mod, monsterSpecs, fail) {
    const { mstrength } = await import('./mondata.js');
    const host = game.extensions;
    for (const spec of monsterSpecs) {
        const name = typeName(spec);
        if (sharedType(spec,mod.id,'monster')) continue;
        const prototype = makemon.monster_by_pmidx(makemon.name_to_pmidx(spec.like));
        if (!prototype || prototype.mod_id || (prototype.geno & C.G_UNIQ)
            || (prototype.name !== spec.like && makemon.pmname_of_pmidx(prototype.pmidx, 0) !== spec.like))
            fail(`invalid monster prototype ${spec.like}`);
        if (makemon.hasNativeMonsterName(name) || makemon.name_to_pmidx(name) >= 0) fail(`duplicate monster name ${name}`);
        const pmidx = NUMMONS + host.monsters.length;
        const monster = { ...prototype, pmidx, mr:mon_mr(prototype),
            mod_id: spec.id, mod_owner: mod.id, mod_like: prototype.pmidx,
            name,
            geno: (prototype.geno & ~C.G_GENO) | C.G_NOGEN, killer: spec.killer };
        for (const [field, [native]] of Object.entries(monsterNumbers))
            if (spec[field] !== undefined) monster[native] = spec[field];
        if (spec.no_corpse !== undefined) monster.geno = spec.no_corpse ? monster.geno | C.G_NOCORPSE : monster.geno & ~C.G_NOCORPSE;
        if (spec.color !== undefined) monster.mcolor = extensionColor(spec.color);
        if (spec.resistances)
            monster.mresists = spec.resistances.reduce((bits, r) => bits | (1 << resistances.indexOf(r)), 0);
        const f1 = monsterFlags1(prototype, spec);
        MFLAGS1[pmidx] = f1;
        monster.carnivore = !!(f1 & M1_CARNIVORE);
        monster.herbivore = !!(f1 & M1_HERBIVORE);
        MFLAGS2[pmidx] = mflags2_of(prototype);
        MFLAGS3[pmidx] = mflags3_of(prototype);
        MSOUND[pmidx] = spec.sound === undefined ? msound_of(prototype) : sounds.indexOf(spec.sound);
        MATTK[pmidx] = spec.attacks ? spec.attacks.map(a => [
            attackConstants['AT_' + attacks[a.type]], attackConstants['AD_' + damages[a.damage ?? 'physical']], a.dice, a.sides,
        ]) : clone(MATTK[prototype.pmidx]);
        monster.difficulty = mstrength(monster);
        MON_MR[pmidx] = monster.mr;
        (game.mvitals ??= [])[pmidx] ??= { born: 0, died: 0, mvflags: monster.geno & C.G_NOCORPSE };
        host.monsters.push(monster);
        rememberType(spec,mod.id,'monster',monster);
    }
}

function registerArtifactTypes(mod, artifactSpecs, fail) {
    const host = game.extensions;
    for (const spec of artifactSpecs) {
        const object = host.objects.find(o => o.mod_id === spec.object && ownsType(o, mod.id));
        if (!object) fail('artifact must use an owned object type');
        const shared = sharedType(spec,mod.id,'artifact');
        if (!shared && artifactModule.artifact_name(spec.name)) fail('duplicate artifact name');
        const index = shared?.index ?? artifactModule.add_module_artifact({ ...spec, cost: spec.cost ?? object.oc_cost }, object.otyp);
        if (!shared) rememberType(spec, mod.id, 'artifact', { index });
        (host.artifacts ||= new Map()).set(spec.id, index);
    }
}

async function registerContent(mod) {
    if (mod.content === undefined) return;
    const fail = extensionError(mod.id);
    const { objects: objectSpecs, monsters: monsterSpecs, artifacts = [] } = mod.content;
    registerObjectTypes(mod, objectSpecs, fail);
    await registerMonsterTypes(mod, monsterSpecs, fail);
    registerArtifactTypes(mod, artifacts, fail);
}

function extensionColor(name) {
    const color = typeof name === 'string' && /^[a-z][a-z _-]*$/i.test(name)
        ? game.extensions.matchColor(name, true) : C.CLR_MAX;
    if (color >= C.CLR_MAX || color === NO_COLOR) throw new TypeError(`Invalid extension color ${name}`);
    return color;
}

// Entity views (API.md §1): these records hold semantic names and stable IDs.
function monsterView(mon) {
    if (!mon) return null;
    const { data } = mon;
    const name = data.mod_id ? data.name : makemon?.pmname_of_pmidx(data.pmidx, 0) ?? data.name;
    return { mid: mon.m_id, name, type: data.mod_id ?? name,
        called: mon.mextra?.mgivenname ?? mon.mgivenname ?? null, x: mon.mx, y: mon.my,
        peaceful: !!mon.mpeaceful, tame: !!mon.mtame };
}

export function objectView(obj) {
    if (!obj) return null;
    const type = objects[obj.otyp];
    return { oid: obj.o_id, id: type.name, type: type.mod_id ?? type.name,
        quantity: obj.quan, class: game.extensions.symbols.def_oc_syms[type.oclass].sym,
        material: C.materialnm[type.material] ?? 'mysterious',
        called: obj.oextra?.oname ?? null, eroded: obj.oeroded || 0,
        artifact: artifactModule?.artilist[obj.oartifact]?.mod_id ?? null, locked: !!obj.olocked, broken: !!obj.obroken };
}

// Branch state projections (API.md §2 "definition"): floats and reflections
// read the current level's declared keys from its module's saved state.
export function waterSupport(x, y) {
    const field = extensionLevel()?.floatState;
    const pair = field && branchState(field);
    return Array.isArray(pair) && pair.length === 2 && pair[0] === x && pair[1] === y;
}

function clearLanding(x, y) {
    const typ = game.level.at(x, y).typ;
    return (C.ACCESSIBLE(typ) || (water(typ) && waterSupport(x, y))) && !display.m_at(x, y);
}

// Engine hook adapters (API.md §3): convert native arguments into payloads
// and interpret the dispatch result where it changes the native operation.
function stepPayload(x, y) {
    return { from: {x:game.u.ux, y:game.u.uy}, to: {x,y}, level:extensionLevel()?.id ?? null };
}

export async function extensionStep(x, y) {
    const payload = stepPayload(x, y);
    const result = await extensionEvent('hero_step', payload);
    if (result === false) {
        game.context.move = 0;
        (await import('./hack.js')).nomul(0);
        return false;
    }
    return C.u_at(payload.from.x, payload.from.y);
}

export async function extensionMonsterEvent(event, mon, extra = {}) {
    if (!game.extensions?.listeners.has(event)) return;
    return extensionEvent(event, { ...monsterView(mon), ...extra });
}

export async function extensionObjectEvent(obj, how) {
    if (!game.extensions?.listeners.has('object_used')) return;
    const result = await extensionEvent('object_used', { ...objectView(obj), how });
    if (result === 'used_up' && !(how === 'read' && obj.oclass === SCROLL_CLASS))
        (await import('./invent.js')).useup(obj);
    return result === true || result === 'used_up';
}

export async function extensionAttack(mon, kind, hero = true) {
    if (mon.data.mod_id && await extensionMonsterEvent('attack_monster', mon, {kind}) === false) return false;
    return !hero || await extensionMonsterEvent('hero_attack_monster', mon, {kind}) !== false;
}

// Reflection coordinates are a derived display overlay. Level arrival, local
// save restore and undo rebuild it from the saved tuples.
export function restoreExtensionReflections() {
    if (!game.extensions) return;
    game.extensions.reflections = {};
    const field = extensionLevel()?.reflectionState;
    const tuples = field && branchState(field);
    for (const tuple of Array.isArray(tuples) ? tuples : []) {
        if (!Array.isArray(tuple) || tuple.length !== 4 || !tuple.every(Number.isInteger)) continue;
        const [sx, sy, x, y] = tuple;
        if (C.isok(sx,sy) && C.isok(x,y)) game.extensions.reflections[`${x},${y}`] = [sx,sy];
    }
}
undo_rebuild(restoreExtensionReflections);

export async function extensionTransferLanding() {
    const pending = game.context.extensionTransfer;
    delete game.context.extensionTransfer;
    if (!pending?.at || !here(pending)) return;
    let [x,y] = pending.at;
    if (!clearLanding(x,y)) {
        const cc = (await import('./teleport.js')).enexto_gpflags(x,y,null,0);
        if (!cc) { await display.impossible('extension hero transfer could not use its requested landing'); return; }
        x=cc.x; y=cc.y;
    }
    const ox=game.u.ux, oy=game.u.uy;
    await (await import('./dungeon.js')).u_on_newpos(x,y);
    display.newsym(ox,oy);
    (await import('./vision.js')).vision_recalc(0);
    display.newsym(x,y);
}

export async function extensionPickLock(tool, box, x, y) {
    if (!game.extensions?.listeners.has('pick_lock')) return true;
    return await extensionEvent('pick_lock', {
        tool:objectView(tool), target:box?'box':'door', x,y,
        ...(box?{object:objectView(box)}:{}),
    }) !== false;
}

export function extensionMagicKind(obj) {
    const name = objects[obj.otyp]?.name;
    const kind = {
        'force bolt':'striking', 'slow monster':'slow', 'speed monster':'speed',
        'turn undead':'turn-undead', 'undead turning':'turn-undead',
        'teleport away':'teleportation', 'make invisible':'invisibility',
        'wizard lock':'locking', knock:'opening', 'extra healing':'healing',
        'cure sickness':'healing', 'stone to flesh':'stone-to-flesh', 'drain life':'drain-life',
    }[name] || name;
    return `magic:${kind}`;
}

// Map descriptions share validation between builder and runtime API paths.
// Display and pager read overrides from game.level.mapDescriptions, keyed
// "x,y" (the key this returns).
function descriptionKey(x, y, text, color, glyph) {
    coordinate(x, y);
    if (text !== null && (typeof text !== 'string' || !text.length || text.length > 160 || /[\0\r\n]/.test(text)))
        invalid('map description');
    if (color != null) extensionColor(color);
    const symbols = game.extensions.symbols, symbol = symbols[glyph];
    if (glyph != null && (typeof glyph !== 'string' || !/^[!-~]$/.test(glyph)
        && !(glyph.startsWith('S_') && Number.isInteger(symbol) && symbol >= 0 && symbol < symbols.MAXPCHARS)))
        invalid('map description glyph');
    return `${x},${y}`;
}

export async function extensionDoorMessage(x, y, action, command, message) {
    if (!game.extensions?.listeners.has('door_message')) return message;
    return await extensionEvent('door_message', {x,y,action,command,message,
        level:extensionLevel()?.id ?? null}) || message;
}

export async function extensionBump(x, y) {
    if (!game.extensions?.listeners.has('hero_bump')) return;
    await extensionEvent('hero_bump', stepPayload(x, y));
}

export async function extensionDoorHear(x, y, action, command, line) {
    await display.You_hear(line,
        message => extensionDoorMessage(x,y,action,command,message));
}

export function wrapExtensionText(text, width) {
    const lines = [];
    for (let line of text.replace(/\n$/,'').split('\n')) {
        while (line.length > width) {
            const space = line.lastIndexOf(' ',width);
            const end = space >= 0 ? space : width;
            lines.push(line.slice(0,end));
            line = line.slice(end + (line[end] === ' ' ? 1 : 0));
        }
        lines.push(line);
    }
    return lines;
}

// API.md "Several modules for one branch": sharing requires matching kind
// and declaration content (canonicalJSON ignores key order).
function ownsType(type, owner) {
    return !!type && (type.mod_owner === owner || !!type.mod_owners?.includes(owner));
}

function sharedType(spec, owner, kind) {
    const previous = game.extensions.types.get(spec.id);
    if (!previous) return null;
    if (previous.kind !== kind || previous.text !== canonicalJSON(spec))
        throw new TypeError(`Extension ${owner}: conflicting declaration ${spec.id}`);
    if (!previous.value.mod_owners.includes(owner)) previous.value.mod_owners.push(owner);
    return previous.value;
}

function rememberType(spec, owner, kind, value) {
    value.mod_owners = [owner];
    game.extensions.types.set(spec.id,{kind,text:canonicalJSON(spec),value});
}
