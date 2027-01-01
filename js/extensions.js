// Phase II extension host (phase2/extensions/API.md).
//
// Loading: configureExtensions reads module.json from each config.jsModules
// record before chargen. options.js calls applyModsOption for OPTIONS=mods;
// jsmain.js _extensionSelector can revise the same choices with '?' at the name
// or random-character prompt. loadExtensions imports only enabled entries in
// config order. importTree rewrites relative imports to in-memory ESM data URLs.
//
// Declarations (API.md §2): loadExtensions registers the content, takes a snapshot
// of the definition, registers branch and native special-level builders, calls synchronous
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
import { extensionLevel, branchState, extension_water_support_at } from './extension-branch.js';
import { rn2 } from './rng.js';
import { rn2_on_display_rng, NUMMONS } from './disprng.js';
import { dist2 } from './hacklib.js';
import { MFLAGS1, MFLAGS2, MFLAGS3, MSOUND,
    M1_FLY, M1_BREATHLESS } from './monflags_data.js';
import { MATTK } from './monattk_data.js';
import { OBJ_ARMCAT } from './objarmor_data.js';
import { WEP_SDAM, WEP_LDAM, WEP_HITBON } from './weapondmg_data.js';
import { FOOD_PROPS } from './eat.js';
import { ARMOR_ROWS } from './worn.js';
import { MON_MR, mon_mr } from './monmr_data.js';
import { newsym, m_at, pline, impossible, vobj_at, You_hear, map_object, stairway_at, map_background,
    Hallucination_u, extensionReflection } from './display.js';
import * as C from './const.js';
import * as mkobj from './mkobj.js';
import { objects, weight, rndmonnum, BOULDER } from './mkobj.js';
import { validateContent, validateDefinition, importTree, checkExtensionState,
    extensionError, typeError, invalid, readModuleManifest, isRecord, boolean, title, matches, isList, inRange, onMap, hasName, canonicalJSON,
    attacks, damages, diets, resistances, sounds, monsterNumbers } from './extension-validate.js';
import { permuteRectangles } from './extension-map.js';
import { undo_rebuild } from './undo.js';
import { NO_COLOR } from './terminal.js';
import { artilist, artifact_name, artifact_exists, artifact_origin, discover_artifact, add_module_artifact,
    reset_module_artifacts } from './artifact.js';
import * as makemon from './makemon.js';
import * as sp from './sp_lev.js';
import * as symbols from './symbols.js';
import * as sel from './selvar.js';
import { cansee, Blind, vision_recalc, recalc_block_point } from './vision.js';
import { find_mid, mobile_light_at } from './light.js';
import { goodpos, teleds, rloc_to, In_W_tower, enexto_gpflags } from './teleport.js';
import * as dungeon from './dungeon.js';
import { o_on, oname, useup, obfree, obj_extract_self, acurr_attr, useupf, freeinv, sobj_at, aobjnam, tty_text_window,
    update_inventory, hold_another_object } from './invent.js';
import { levltyp_to_name, obstructed } from './cmd.js';
import { pooleffects } from './trap.js';
import { fmonOrder, minliquid, mongone } from './mon.js';
import { schedule_goto, place_hero_lregion } from './do.js';
import { canspotmon } from './uhitm.js';
import { nhl_getmap } from './nhlua.js';
import { yn_function } from './extcmd-handlers.js';
import { match_str2clr } from './options.js';
import { delete_contents } from './shk.js';
import { bury_an_obj, liquid_flow } from './dig.js';
import { hurtle, tamedog } from './dothrow.js';
import { vampshifted } from './insight.js';
import { mstrength } from './mondata.js';
import { The } from './objnam.js';
import { map_trap } from './detect.js';

const jsonCopy = value => JSON.parse(JSON.stringify(value));
const mapSquare = (x, y) => onMap(x, y) ? game.level.at(x, y) : invalid('map coordinate');
const here = ({ dnum, dlevel }) => dnum === game.u.uz.dnum && dlevel === game.u.uz.dlevel;
const water = typ => typ === C.POOL || typ === C.MOAT;
let nativeObjectTypes;

export function configureExtensions(records = []) {
    if (!Array.isArray(records)) typeError('jsModules must be an array');
    // Drop the types of an earlier configuration. Without its type nothing asks for
    // a row in the other native tables, and `register` writes each row anew.
    objects.length = mkobj.NATIVE_OBJECT_COUNT;
    makemon.MONS.length = NUMMONS;
    nativeObjectTypes ||= objects.map(o => ({ ...o }));
    const ids = new Set();
    const choices = Array.from(records, record => readModuleManifest(record, ids, new Map()));
    game.moduleState = {};
    // The display uses native symbols even when no optional content is enabled.
    game.extensions = { choices, symbols, matchColor: match_str2clr, objects: [], monsters: [], listeners: new Map(),
        builders: new Map(), types: new Map() };
    selectExtensions();
}

export function applyModsOption(value, complain) {
    if (!value) return selectExtensions();
    const names = new Set(value.toLowerCase().split(/[ +]+/).filter(Boolean));
    if (names.size === 1) names.delete('none');
    selectExtensions(names, complain);
}

// The first choice for each branch wins. The menu puts new selections first.
export function selectExtensions(names, complain) {
    const { choices } = game.extensions;
    names ??= choices.filter(c => c.defaultEnabled).map(c => c.id);
    for (const c of choices) c.enabled = false;
    for (const id of names) {
        const choice = choices.find(c => c.id === id);
        const conflict = choice?.replaces && choices.find(c => c.enabled && c.replaces === choice.replaces);
        if (!choice) complain?.(`mods: no extension named '${id}'`);
        else if (conflict) complain?.(`mods: '${id}' replaces the same branch as '${conflict.id}'`);
        else choice.enabled = true;
    }
}

// API.md §1 "Persistent State" and §3 "Event Hooks": during install only
// api.on() and api.state work. Afterwards the gameplay functions work and
// registration is refused, even for a captured reference to api.on.
function installApi(mod, api, fail) {
    let playing = false;
    function guard(object, path = '') {
        for (let [key, value] of Object.entries(object)) {
            const name = path + key;
            if (path === 'des.') value = wrapDesForRuntime(value);
            if (typeof value !== 'function') guard(value, name + '.');
            else if (path !== 'state.') object[key] = (...args) => {
                if ((name === 'on') === playing)
                    fail(`${name}() is ${playing ? 'only ' : 'un'}available during install`);
                return value(...args);
            };
        }
    }
    guard(api);
    const result = mod.install(api);
    if (typeof result?.then === 'function') {
        Promise.resolve(result).catch(() => {}); // the startup error below owns this failure
        fail('install must be synchronous');
    }
    playing = true;
}

// One enabled choice becomes an installed module: import its files, validate
// its declarations, then register its branch, builders and listeners through
// install(api).
async function installModule(host, module) {
    const fail = extensionError(module.id);
    const mod = await importTree(module, fail);
    if (typeof mod.install !== 'function') fail('install must be a function');
    const { content, definition, levels = {} } = mod;
    // Declarations are read when the module is loaded (API.md §2). It may change
    // its exports later: livesnap.js saves the namespace, pager.js shows the notices.
    module.content = content && { ...content };
    if (content !== undefined) registerContent(module, fail);
    if (definition !== undefined) {
        validateDefinition(definition, fail);
        if (host.branch) fail(`branch already replaced by ${host.branch.id}`);
        host.branch = module;
        // A snapshot of the branch declaration (API.md §2 "definition"). An
        // install function may retain the exported object, but cannot change
        // the registered branch later. The builders, which JSON leaves out,
        // stand in host.builders.
        module.definition = jsonCopy(definition);
        for (const level of definition.levels) {
            if (dungeon.nativeSpecialLevel(level.id)) fail(`native level id ${level.id}`);
            host.builders.set(level.id, { module, ...level });
        }
    } else if (module.replaces) fail('branch declaration requires definition');
    module.api = extensionAPI(module);
    game.moduleState[module.id] = { __host_enabled: true };
    // Native special-level builders a module exports as `levels`.
    if (!isRecord(levels)) fail('levels must be an object');
    for (const [id, build] of Object.entries(levels)) {
        if (!/^[A-Za-z0-9_-]{1,31}$/.test(id) || typeof build !== 'function') fail(`invalid builder ${id}`);
        host.builders.set(id, { module, build });
    }
    installApi(mod, module.api, fail);
    // API.md §2 "notices": pager.js adds these to the help menu. Read after install(api).
    const { notices = [] } = mod;
    if (!Array.isArray(notices) || ![...notices].every(notice =>
        title(notice?.title) && matches(notice.text, /^[ -~]{0,79}(\n[ -~]{0,79})*$/)))
        fail('invalid license notices');
    module.notices = jsonCopy(notices);
}

// Install-time declarations (API.md §2): keep builders, listeners and type
// registries on the runtime host, and initialize the separately saved state map.
export async function loadExtensions() {
    reset_module_artifacts();
    const host = game.extensions;
    host.modules = host.choices.filter(c => c.enabled);
    game.extensionModules = host.modules.map(c => c.record);
    sp.bind_sp_lev_externs({ oname, artifact_exists, delete_contents,
        bury_an_obj, vampshifted, rndmonnum,
        // drawing.c: the first class with this symbol, or the number of classes.
        // Class 0 has none, its sym is the number 0.
        def_char_to_monclass: code => [...symbols.def_monsyms.map(m => m.sym.charCodeAt?.()), code].indexOf(code) });
    for (const choice of host.modules) await installModule(host, choice);
}

// Hook result policies (API.md §3): the listener answers that stop dispatch.
// An empty list is notification-only, except for door_message below.
const extensionEvents = {
    cmd_before: [false, 'handled'], hero_step: [false], hero_bump: [], hero_kick: [false], hero_climb: [false],
    door_message: [], attack_monster: [false], hero_attack_monster: [false], pick_lock: [false], pickup: [],
    object_used: [true, 'used_up'],
    monster_lifesave: [true], monster_action: [false], monster_attack_hero: [false],
    monster_killed: [], chat: [true], level_leave: [], level_travel: [], end_turn: [],
};

// Event dispatch (API.md §3): await listeners in registration order and give
// each a fresh copy of the payload, including data from native entity views.
export async function extensionEvent(event, payload) {
    for (const fn of game.extensions?.listeners.get(event) ?? []) {
        const result = await fn(payload && jsonCopy(payload));
        // door_message takes the first nonempty string. A loot or broken
        // object_used never stops the dispatch.
        if (event === 'door_message' ? matches(result, /./s)
            : extensionEvents[event].includes(result) && !['loot', 'broken'].includes(payload?.how)) return result;
    }
}

// The per-module API closes over identity, not persistent values or entity
// pointers. Resolve saved state and IDs against the live game on each call.
// extensionAPI returns the tree of api paths (api.state.get is get() in its
// `state`, api.monster.create is create() in its `monster`), closing over the
// module. The members of api.des are assigned to `des` before it.

// API.md §§1, 5: validate IDs/specs and resolve native objects on demand.
function itemType(spec) {
    if (typeof spec?.id !== 'string') typeError('Object id required');
    const { quantity = 1, spe = 0, buc = 'uncursed' } = spec;
    if (!inRange(quantity, 1, Infinity)) invalid('object quantity');
    if (!Number.isInteger(spe)) invalid('enchantment');
    if (!['blessed', 'uncursed', 'cursed'].includes(buc)) invalid('curse status');
    const otyp = sp.find_objtype(spec.id, -1);
    if (otyp <= 0) typeError(`Unknown object id ${spec.id}`);
    return otyp;
}
function makeItem(spec) {
    const obj = mkobj.mksobj(itemType(spec), false, false);
    const { quantity = 1, spe, buc } = spec;
    obj.quan = quantity;
    obj.spe = spe ?? obj.spe;
    // mksobj without init leaves the object uncursed.
    if (buc === 'blessed') mkobj.bless(obj);
    if (buc === 'cursed') mkobj.curse(obj);
    obj.owt = weight(obj);
    return obj;
}
const accessibleObject = oid => o_on(oid, game.invent) || o_on(oid, game.level.objects);
const anyObject = oid => accessibleObject(oid) || o_on(oid, game.level.buriedobjlist)
    || game.level.monsters.map(mon => o_on(oid, mon.minvent)).find(Boolean);
// Take an object out of the hero's inventory, the floor or a container.
function extractObject(obj) {
    const { where, ox, oy } = obj;
    if (where === C.OBJ_INVENT) freeinv(obj);
    else obj_extract_self(obj);
    if (where === C.OBJ_FLOOR) newsym(ox, oy);
}
// The d_level of one of the module's own levels, which init_dungeons() placed
// under their ids, or of any place api.hero() reports.
function destination(mod, id) {
    const place = /^dungeon:(\d+):(\d+)$/.exec(id);
    const dest = mod.definition?.levels.some(level => level.id === id) ? dungeon.find_level(id).dlevel
        : place && { dnum: Number(place[1]), dlevel: Number(place[2]) };
    if (!dest || !inRange(dest.dlevel, 1, dungeon.dunlevs_in_dungeon(dest)))
        typeError(`Unknown extension destination ${id}`);
    return dest;
}
// API.md §5: api.step and api.shove move only these.
const isMobile = mon => mon && !mon.wormno && !mon.mtrapped && mon !== game.u.usteed && mon !== game.u.ustuck;
function redraw(x, y) {
    vision_recalc(0);
    newsym(x, y);
    return true;
}

const ordinaryTerrain = [C.STONE, C.VWALL, C.HWALL, C.ROOM, C.CORR, C.POOL, C.MOAT];
const structures = { __proto__: null, 'vertical wall': [C.VWALL], 'horizontal wall': [C.HWALL],
    'iron bars': [C.IRONBARS], 'secret door': [C.SDOOR], 'closed door': [C.DOOR, C.D_CLOSED],
    'locked door': [C.DOOR, C.D_LOCKED], 'open door': [C.DOOR, C.D_ISOPEN] };
const terrain = { __proto__: null, floor: C.ROOM, pool: C.POOL, moat: C.MOAT };

function setLevltyp(x, y, loc, typ, doormask = 0) {
    sp.set_levltyp_lit(x, y, typ, sp.SET_LIT_NOCHANGE);
    loc.flags = 0;
    loc.doormask = doormask;
    loc.horizontal = typ === C.HWALL;
    if (typ === C.DOOR || typ === C.SDOOR) sp.set_door_orientation(x, y);
    recalc_block_point(x, y);
}

// Module code runs inside level creation (gi.in_mklev) only as a builder.
// For des calls during play, use a temporary coder and absolute coordinates.
// Restore the previous coder, map origin and dimensions even on failure.
const wrapDesForRuntime = fn => async (...args) => {
    if (game.in_mklev || game.extensions.runtimeDes) return fn(...args);
    const state=sp.sp_lev_state(), saved={...state}, gx={...sp.gx}, gy={...sp.gy};
    // A build leaves a container open when it asks for several with contents.
    // container_obj is read only below container_idx.
    Object.assign(state, { coder: { croom: null, n_subroom: 1, tmproomlist: [null], failed_room: [false] },
        container_idx: 0, invent_carrying_monster: null });
    sp.gx.xstart=sp.gy.ystart=0; sp.gx.xsize=80; sp.gy.ysize=21;
    game.extensions.runtimeDes=true;
    try {
        return await fn(...args);
    } finally {
        Object.assign(state,saved); Object.assign(sp.gx,gx); Object.assign(sp.gy,gy);
        game.extensions.runtimeDes=false;
    }
};

function extensionAPI(mod) {
    const ownsType = type => mod.declarations?.has(type?.mod_id);
    // A live monster of a type this module owns, else null.
    const ownedMonster = (mid, chains = C.FM_FMON) => {
        const mon = find_mid(mid, chains);
        return ownsType(mon?.data) ? mon : null;
    };
    // An operation on one of them: false without the monster, or where the action refuses, else true.
    const withOwned = action => async (mid, ...args) => {
        const mon = ownedMonster(mid);
        return !!mon && await action(mon, ...args) !== false;
    };

    // Level construction (API.md §4, api.des.*): use the native des bindings. A
    // build shares the sp_lev coder and map origin established by load_special.
    const nativeDes = sp.l_register_des(), des = {};
    for (const name of ['door', 'engraving', 'exclusion', 'feature', 'ladder',
        'level_flags', 'level_init', 'levregion', 'non_diggable', 'non_passwall',
        'stair', 'teleport_region', 'terrain', 'trap'])
        des[name] = nativeDes[name];
    des.map = spec => sp.lspo_map({ ...spec, in_themerooms: false });
    des.region = (region, lit) => {
        if (!lit) return sp.lspo_region(region);
        sel.selection_iterate(lit === 'lit' ? sel.l_selection_grow(region) : region,
            (x, y) => sp.sel_set_lit(x, y, lit === 'lit'));
    };
    des.map_description = ({ x, y, text, color, glyph }) => {
        describeSquare(x + sp.gx.xstart, y + sp.gy.ystart, { text, glyph, color }, true);
    };
    // Both construction operations expose semantic views, including inside
    // the callback for contents or inventory generated by sp_lev.
    for (const [name, view, callback] of [['object', toObjectView, 'contents'], ['monster', toMonsterView, 'inventory']])
        des[name] = async spec => view(await nativeDes[name]({
            ...spec, ...(spec[callback] && { [callback]: entity => spec[callback](view(entity)) }),
        }));

    return {
        des,
        // api.map.*: map queries and mutations (API.md §5).
        map: {
            // Runtime coordinates are absolute.
            async reveal(x1, y1, x2, y2) {
                mapSquare(x1,y1); mapSquare(x2,y2);
                if (x1 > x2 || y1 > y2) invalid('reveal rectangle');
                for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++) {
                    const loc=game.level.at(x,y);
                    if(loc.typ===C.STONE && (loc.wall_info & (C.W_NONDIGGABLE|C.W_NONPASSWALL))) continue;
                    loc.seenv=C.SVALL;
                    if(!cansee(x,y)) loc.waslit=true;
                    if(loc.typ===C.SDOOR) loc.flags=0;
                    map_background(x,y,1);
                    const boulder = sobj_at(BOULDER, x, y);
                    if(boulder) map_object(boulder,1);
                }
                for (const trap of game.level.traps) if (inRange(trap.tx, x1, x2) && inRange(trap.ty, y1, y2)) {
                    trap.tseen = 1;
                    map_trap(trap, 1);
                }
                for(let x=x1;x<=x2;x++) for(let y=y1;y<=y2;y++)
                    if(cansee(x,y) || C.u_at(x,y)) newsym(x,y);
            },
            permuteRectangles,
            getmap(x, y) {
                mapSquare(x, y);
                const view = nhl_getmap(x - sp.gx.xstart, y - sp.gy.ystart);
                view.typ_name = levltyp_to_name(view.typ);
                const stair = stairway_at(x, y);
                if (stair && (view.typ === C.STAIRS || view.typ === C.LADDER)) view.flags.up = !!stair.up;
                return view;
            },
            async canSee(x, y) {
                mapSquare(x, y);
                if (game.vision_full_recalc) vision_recalc(0);
                return !Blind() && cansee(x, y);
            },
            isLit: (x, y) => !!mapSquare(x, y).lit || mobile_light_at(x, y),
            async setDescription(x, y, text, color, glyph) {
                if (text === null && (color ?? glyph) != null) typeError('Cleared description has overrides');
                if (!describeSquare(x, y, { text, color: color ?? undefined, glyph: glyph ?? undefined })) return false;
                newsym(x, y);
                return true;
            },
            async setStructure(x, y, kind) {
                const loc = mapSquare(x, y), [typ, doormask = 0] = structures[kind] ?? invalid('structure');
                if (![...ordinaryTerrain, C.SDOOR, C.DOOR, C.IRONBARS].includes(loc.typ)) return false;
                if (water(loc.typ) && (C.u_at(x, y) || m_at(x, y) || vobj_at(x, y)
                    || extension_water_support_at(x, y))) return false;
                if (loc.typ === typ && (loc.doormask || loc.wall_info || loc.flags || 0) === doormask) return false;
                if (kind !== 'open door' && (C.u_at(x, y) || await obstructed(x, y, true))) return false;
                setLevltyp(x, y, loc, typ, doormask);
                return redraw(x, y);
            },
            async setTerrain(x, y, kind) {
                const loc = mapSquare(x, y), typ = terrain[kind] ?? invalid('terrain');
                if (typ === loc.typ || !ordinaryTerrain.includes(loc.typ)) return false;
                setLevltyp(x, y, loc, typ);
                game.vision_full_recalc = 1;
                if (typ !== C.ROOM) await liquid_flow(x, y, typ, null);
                else {
                    if (C.u_at(x, y)) await pooleffects(false);
                    const mon = m_at(x, y);
                    if (mon) await minliquid(mon);
                }
                return redraw(x, y);
            },
            async reflect(sx, sy, x, y) {
                mapSquare(sx, sy); mapSquare(x, y);
                (game.extensions.reflections ||= {})[`${x},${y}`] = [sx, sy];
                return extensionReflection(x, y);
            },
            async unreflect(x, y) {
                mapSquare(x, y);
                delete game.extensions.reflections?.[`${x},${y}`];
                newsym(x, y); return true;
            },
        },
        // api.monster.*: only monsters of types the module owns.
        monster: {
            async create(spec,x,y) {
                mapSquare(x,y);
                const { id, tame, peaceful, inventory = [] } = spec;
                if (![tame, peaceful].every(boolean) || !Array.isArray(inventory)) invalid('monster specification');
                const type = game.extensions.monsters.find(m => m.mod_id === id);
                if (!ownsType(type)) typeError('Monster type is not owned by module');
                for (const entry of inventory) itemType(entry);
                if(!goodpos(x,y,{data:type},C.GP_AVOID_MONPOS)) return null;
                const mon=makemon.makemon(type,x,y,C.NO_MINVENT|C.MM_NOMSG|(peaceful===false?C.MM_ANGRY:0));
                if(!mon) return null;
                // makemon()'s own end: dochugw() lets a new threat stop an occupation.
                await makemon.makemon_appears_msg(mon,x,y,C.MM_NOMSG);
                if(tame) {
                    if (!await tamedog(mon, null, false)) { await mongone(mon); return null; }
                } else if(peaceful) { mon.mpeaceful=1; makemon.set_malign(mon); }
                for (const entry of inventory) makemon.mpickobj(mon, makeItem(entry));
                newsym(x,y); return toMonsterView(mon);
            },
            take: withOwned((mon, oid) => {
                const obj = accessibleObject(oid);
                if (!obj || obj.owornmask) return false;
                extractObject(obj);
                makemon.mpickobj(mon, obj);
            }),
            stow: withOwned((mon, ...oids) => {
                const [obj, box] = oids.map(oid => mon.minvent?.find(o => o.o_id === oid));
                if (!obj || obj === box || obj.owornmask || !mkobj.is_container_obj(box)
                    || box.otyp === mkobj.BAG_OF_TRICKS || objects[box.otyp].holds === false) return false;
                obj_extract_self(obj);
                mkobj.add_to_container(box, obj);
                box.owt = weight(box);
                newsym(mon.mx, mon.my);
            }),
            async transfer(mid,id,x,y) {
                if (!onMap(x, y)) return false;
                const dest=destination(mod,id);
                const mon = ownedMonster(mid, C.FM_FMON | C.FM_MIGRATE);
                if (!mon) return false;
                if (game.migrating_mons?.includes(mon)) {
                    mon.mux = dest.dnum;
                    mon.muy = dest.dlevel;
                    mon.mtrack[0].x = C.MIGR_EXACT_XY;
                    mon.mtrack[1] = { x, y };
                } else await (await import('./dog.js')).migrate_to_level(mon, dungeon.ledger_no(dest), C.MIGR_EXACT_XY, { x, y });
                return true;
            },
            current: mid => { const m = ownedMonster(mid); return m && { ...toMonsterView(m), hp:m.mhp, max_hp:m.mhpmax }; },
            inventory: mid => (ownedMonster(mid)?.minvent || []).map(toObjectView),
            name: withOwned(async (mon, text) => {
                if (!text) return false;
                (await import('./do_name.js')).christen_monst(mon, text);
                newsym(mon.mx, mon.my);
            }),
            anger: withOwned(mon => {
                if (mon.mtame || !mon.mpeaceful) return false;
                mon.mpeaceful = 0;
                makemon.set_malign(mon);
            }),
            flee: withOwned(async (mon, turns) => {
                if (!inRange(turns, 1, 127)) invalid('flee duration');
                await (await import('./monmove.js')).monflee(mon, turns, true, false);
            }),
            remove: withOwned(async (mon, drop) => {
                if (drop === true) await (await import('./dogmove.js')).relobj(mon, 1, false);
                await mongone(mon);
            }),
        },
        // API.md §4: selection bounds are relative to the builder's map origin.
        selection: {
            area(x1, y1, x2, y2) {
                const [dx, dy] = game.in_mklev ? [sp.gx.xstart, sp.gy.ystart] : [0, 0];
                return sel.l_selection_fillrect(null, x1 + dx, y1 + dy, x2 + dx, y2 + dy);
            },
        },
        // API.md §1 "Persistent State": saved with the game, under the module's id.
        state: {
            get(key) {
                const state = game.moduleState[mod.id];
                return Object.hasOwn(state, key) ? jsonCopy(state[key]) : undefined;
            },
            set(key, value) {
                const saved = jsonCopy(value ?? null);
                checkExtensionState(key, saved);
                game.moduleState[mod.id][key] = saved;
            },
        },
        // Runtime effects (API.md §5): UI, monsters, objects, movement and travel.
        yn: question => yn_function(question, 'yn', 'n'),
        async passage(text) {
            if (!matches(text, /^[ -~\n]{0,65536}$/)) invalid('passage');
            await tty_text_window(wrapExtensionText(text,76));
        },
        // api.step and api.shove move any ordinary monster, not only owned ones.
        async step(mid, x, y) {
            const m = find_mid(mid, C.FM_FMON);
            if (!isMobile(m)) return false;
            const { mx, my } = m;
            let distance = dist2(mx, my, x, y), target;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const nx = mx + dx, ny = my + dy, d = dist2(nx, ny, x, y);
                if (d >= distance || !goodpos(nx, ny, m, 0)
                    || (dx && dy && (game.level.at(nx, ny).typ === C.DOOR || game.level.at(mx, my).typ === C.DOOR))) continue;
                distance = d;
                target = [nx, ny];
            }
            if (!target) return false;
            [m.mx, m.my] = target;
            newsym(mx, my);
            newsym(m.mx, m.my);
            return true;
        },
        async shove(mid,x,y) {
            mapSquare(x,y); const m = find_mid(mid, C.FM_FMON);
            if (!isMobile(m) || (m.mx === x && m.my === y) || !goodpos(x,y,m,0)) return false;
            await rloc_to(m,x,y); return true;
        },
        async moveObject(oid,x,y) {
            const { typ } = mapSquare(x, y), obj = game.level.objects.find(o => o.o_id === oid);
            if (!obj || obj.otyp === BOULDER || obj === game.uball || obj === game.uchain || !C.ACCESSIBLE(typ)) return false;
            const { ox, oy } = obj;
            obj_extract_self(obj); mkobj.place_object(obj,x,y); newsym(ox,oy); newsym(x,y); return true;
        },
        hurtle,
        async createObject(spec,x,y) {
            if(x!==undefined||y!==undefined) mapSquare(x,y);
            const otyp=itemType(spec);
            // Without `artifact` this finds row 0, C's "no artifact".
            const artifact = artilist.findIndex(a => a.mod_id == (spec.artifact || null));
            if (artifact < 0) typeError('Unknown module artifact');
            const record = artilist[artifact];
            if (artifact && record.otyp !== otyp) typeError('Artifact has a different object type');
            const obj=makeItem(spec);
            if(artifact) {
                // Without an origin (gift, wish, lvldef, ...) it is only kept by its module, after api.consume.
                const { exists, found, ...origins } = game.artiinfo?.[artifact] ?? {};
                if (exists && Object.values(origins).some(Boolean)) {
                    obfree(obj, null);
                    return null;
                }
                game.artiexist?.delete(artifact);
                await oname(obj,record.name,C.ONAME_LEVEL_DEF|C.ONAME_KNOW_ARTI);
                obj.dknown=obj.known=obj.rknown=1; discover_artifact(artifact);
            }
            if(x!==undefined) { mkobj.place_object(obj,x,y); newsym(x,y); return toObjectView(obj); }
            const held=await hold_another_object(obj,'Oops!  %s out of your grasp!',The(aobjnam(obj,'slip')),null);
            return held?.where===C.OBJ_INVENT?toObjectView(held):null;
        },
        async consume(oid) {
            const obj=accessibleObject(oid);
            if(!obj || (obj.owornmask & ~C.W_WEAPONS)) return false;
            const artifact = artilist[obj.oartifact]?.mod_id && obj.oartifact;
            const known = artifact && game.artiinfo[artifact].found ? C.ONAME_KNOW_ARTI : 0;
            if(obj.where===C.OBJ_INVENT) useup(obj);
            else if(obj.where===C.OBJ_FLOOR) await useupf(obj,1);
            else if (obj.quan > 1) { obj.quan--; mkobj.container_weight(obj); }
            else { obj_extract_self(obj); obfree(obj,null); }
            // The module keeps an artifact of its own: it exists, without an origin.
            artifact_origin({ oartifact: artifact }, known);
            return true;
        },
        async setLock(oid,lock,known) {
            if (!['locked', 'unlocked', 'broken'].includes(lock) || !boolean(known ?? undefined)) invalid('box lock');
            const obj=anyObject(oid), type=objects[obj?.otyp];
            if (!ownsType(type) || !type.mod_box) return false;
            obj.olocked = lock === 'locked'; obj.obroken = lock === 'broken';
            if(known!=null) obj.lknown=known;
            if(obj.where===C.OBJ_FLOOR) newsym(obj.ox,obj.oy); else update_inventory();
            return true;
        },
        markPrize(oid) {
            const obj=anyObject(oid);
            if(!obj||mod!==game.extensions.branch||game.context.achieveo?.soko_prize_oid
                || game.u.uachieved?.includes(C.ACH_SOKO_PRIZE)) return false;
            Object.assign(game.context.achieveo ||= {}, { soko_prize_oid: obj.o_id, soko_prize_otyp: obj.otyp });
            obj.nomerge = 1;
            return true;
        },
        async sendObject(oid,id) {
            const dest = destination(mod, id), obj = o_on(oid, game.level.objects);
            if (id.startsWith('dungeon:')) typeError('Object destination must be in module branch');
            if (!obj || obj.owornmask || here(dest)) return false;
            extractObject(obj);
            mkobj.add_to_migration(obj);
            obj.ox=dest.dnum; obj.oy=dest.dlevel; obj.owornmask=C.MIGR_RANDOM|C.MIGR_NOBREAK; return true;
        },
        // api.transfer queues the transition. do.js deferred_goto applies any custom
        // landing after goto_level, rather than changing levels inside a callback.
        async transfer(id,message,at) {
            const dest=destination(mod,id);
            if (typeof message !== 'string' || here(dest)) invalid('hero transfer');
            if (at !== undefined) mapSquare(...isList(at, 2) ? at : invalid('transfer landing'));
            if(game.context.extensionTransfer) return false;
            game.context.extensionTransfer={...dest,at};
            schedule_goto(dest,0,null,message); return true;
        },
        async teleport(x,y) {
            if (x === undefined && y === undefined) {
                // Without an arrival region place_hero_lregion takes the whole map and excludes nothing.
                const up = game.updest || {};
                await place_hero_lregion(up.lx, up.ly, up.hx, up.hy, up.nlx, up.nly, up.nhx, up.nhy, C.LR_UPTELE,
                    (...spot) => { [x, y] = spot; }, C.LR_TELE); // API.md: a failure reads "type 4"
                if (x === undefined) return false;
            }
            mapSquare(x,y);
            if (!clearLanding(x,y)) return false;
            await teleds(x,y,0); return true;
        },
        // Semantic queries and state (API.md §1).
        hero(oid) {
            const u = game.u, level = extensionLevel();
            return { x: u.ux, y: u.uy, blind: !!Blind(), hallucinating: !!Hallucination_u(),
                dex: acurr_attr(C.A_DEX), cha: acurr_attr(C.A_CHA), female: !!game.flags.female, role: game.urole.name.m,
                inventory: (game.invent || []).map(o => ({ ...toObjectView(o), lit: !!o.lamplit })), amulet: !!u.uhave?.amulet,
                dungeon: game.dungeons[u.uz.dnum].dname,
                level: level?.id ?? null, place: `dungeon:${u.uz.dnum}:${u.uz.dlevel}`,
                zone: C.In_endgame(u.uz) ? 'endgame' : dungeon.Is_sanctum(u.uz) ? 'sanctum'
                    : In_W_tower(u.ux,u.uy,u.uz) ? 'wizard_tower'
                    : !level && C.In_sokoban(u.uz) ? 'sokoban' : null,
                ...(oid != null && { carries: !!o_on(oid, game.invent) }) };
        },
        monsters: () => fmonOrder().filter(m => m.mhp > 0 && canspotmon(m)).map(toMonsterView),
        monsterAt(x, y) {
            const m = onMap(x, y) && m_at(x, y);
            return m?.mhp > 0 ? toMonsterView(m) : null;
        },
        // Oldest first is the reverse of C's fobj order. Only this square's objects are sorted:
        // a module may ask about every square in a turn.
        objects_at: (x, y) => mkobj.fobj({ objects: game.level.objects.filter(o => o.ox === x && o.oy === y) })
            .reverse().map(toObjectView),
        on(event, callback) {
            if (!hasName(extensionEvents, event)) typeError(`Unknown extension event ${event}`);
            if (typeof callback !== 'function') typeError('Extension callback must be a function');
            const { listeners } = game.extensions;
            listeners.set(event, [...listeners.get(event) ?? [], callback]);
        },
        rn2,
        displayRn2: rn2_on_display_rng,
        pline,
        moves: () => game.moves,
    };
}

// Content registration (API.md §2): copy allowed native prototypes into
// engine tables. Matching shared declarations reuse a type and add its owner.
const F_CONTAINER = 8, F_UNIQUE = 64, NODIR = 1;
// "potion of water", "spellbook of sleep", and the plain "novel" and "large box".
const nativeObjectName = ({ oclass, name }, kind = symbols.def_oc_syms[oclass].explain) =>
    name !== 'novel' && /^(ring|potion|scroll|spellbook|wand)$/.test(kind) ? `${kind} of ${name}` : name;
// The prototype's flags with `bit` as the declaration sets it, if it does.
const withBit = (flags, bit, set) => set === undefined ? flags : set ? flags | bit : flags & ~bit;
// How each kind of declaration becomes a type: the row its spec makes of the native prototype.
const register = {
    object(spec, fail, name) {
        const prototype = nativeObjectTypes.find(o => o.name && nativeObjectName(o) === spec.like);
        if (!prototype) fail(`invalid object prototype ${spec.like}`);
        if (objects.some(o => o.name?.toLowerCase() === name.toLowerCase())) fail(`duplicate object name ${name}`);
        // No coins, iron ball, chain, venom, or spellbook but the novel.
        if (/^(gold piece|generic coin|.*iron (ball|chain)$|.* venom$|spellbook of )/.test(spec.like)) fail('forbidden object prototype');
        const otyp = objects.length;
        const object = { ...prototype, otyp, mod_id: spec.id, mod_like: prototype.otyp,
            name, sym: spec.id, // its own identity, also for native enum-symbol lookups
            oc_prob: 0, oc_unique: 0, oc_name_known: 1, oc_encountered: 1,
            oc_descr_idx: otyp,
            oc_weight: spec.weight ?? mkobj.base_oc_weight(prototype),
            oc_cost: spec.cost ?? mkobj.base_oc_cost(prototype.otyp), fixed: spec.fixed,
            invokable: spec.invokable, holds: spec.holds,
            mod_box: mkobj.Is_box(prototype),
        };
        if (spec.material !== undefined) object.material = C.materialnm.indexOf(spec.material);
        if (object.material < 0) fail('invalid material');
        object.flags &= ~(F_UNIQUE | (object.mod_box ? 0 : F_CONTAINER));
        if (prototype.oclass === mkobj.WAND_CLASS) object.dir = NODIR;
        // The new type starts with its prototype's row in the other native tables, or with none.
        for (const table of [OBJ_ARMCAT, WEP_SDAM, WEP_LDAM, WEP_HITBON, FOOD_PROPS])
            table[otyp] = table[prototype.otyp];
        for (const rows of ARMOR_ROWS) rows.set(otyp, rows.get(prototype.otyp));
        objects.push(object);
        game.extensions.objects.push(object);
        return object;
    },
    monster(spec, fail, name) {
        const prototype = makemon.monster_by_pmidx(makemon.name_to_pmidx(spec.like));
        if (!prototype || prototype.mod_id || (prototype.geno & C.G_UNIQ)
            || makemon.name_gender_hint(spec.like) === C.FEMALE)
            fail(`invalid monster prototype ${spec.like}`);
        if (makemon.nativeMonsterName(name) || makemon.name_to_pmidx(name) >= 0) fail(`duplicate monster name ${name}`);
        const pmidx = makemon.MONS.length;
        const monster = { ...prototype, pmidx, mr: mon_mr(prototype),
            mod_id: spec.id, mod_like: prototype.pmidx, name,
            geno: withBit((prototype.geno & ~C.G_GENO) | C.G_NOGEN, C.G_NOCORPSE, spec.no_corpse), killer: spec.killer };
        for (const [field, [native]] of Object.entries(monsterNumbers))
            monster[native] = spec[field] ?? monster[native];
        if (spec.color !== undefined) monster.mcolor = extensionColor(spec.color);
        if (spec.resistances)
            monster.mresists = spec.resistances.reduce((bits, r) => bits | (1 << resistances.indexOf(r)), 0);
        // The new type starts with its prototype's row in the other native tables.
        for (const table of [MFLAGS2, MFLAGS3, MSOUND, MATTK])
            table[pmidx] = table[prototype.pmidx];
        MON_MR[pmidx] = monster.mr;
        let f1 = withBit(withBit(MFLAGS1[prototype.pmidx], M1_FLY, spec.flying), M1_BREATHLESS, spec.breathless);
        if (spec.diet !== undefined) f1 = (f1 & ~(diets.omnivore | diets.metal)) | diets[spec.diet];
        MFLAGS1[pmidx] = f1;
        monster.carnivore = !!(f1 & diets.carnivore);
        if (spec.sound !== undefined) MSOUND[pmidx] = sounds.indexOf(spec.sound);
        if (spec.attacks) MATTK[pmidx] = spec.attacks.map(({ type, damage = 'physical', dice, sides }) =>
            [attacks[type], damages[damage], dice, sides]);
        monster.difficulty = mstrength(monster);
        (game.mvitals ??= [])[pmidx] ??= { born: 0, died: 0, mvflags: monster.geno & C.G_NOCORPSE };
        makemon.MONS.push(monster);
        game.extensions.monsters.push(monster);
        return monster;
    },
    artifact(spec, fail) {
        if (artifact_name(spec.name)) fail('duplicate artifact name');
        // validateContent requires an object declared by the same module.
        const object = game.extensions.types.get(spec.object).value;
        add_module_artifact({ ...spec, cost: spec.cost ?? object.oc_cost }, object.otyp);
        return {};
    },
};

// Several modules may own one type if their declarations match.
function registerContent(module, fail) {
    const { types } = game.extensions;
    module.declarations = validateContent(module.content, fail);
    for (const [key, { kind, spec, typeName }] of module.declarations) {
        const text = kind + canonicalJSON(spec), type = types.get(key);
        if (!type) types.set(key, { text, value: register[kind](spec, fail, typeName) });
        else if (type.text !== text) fail(`conflicting declaration ${key}`);
    }
}

function extensionColor(name) {
    const color = matches(name, /^[a-z][a-z _-]*$/i)
        ? match_str2clr(name, true) : C.CLR_MAX;
    if (color >= C.CLR_MAX || color === NO_COLOR) invalid(`extension color ${name}`);
    return color;
}

// Entity views (API.md §1): these records hold semantic names and stable IDs.
function toMonsterView(mon) {
    if (!mon) return null;
    const name = makemon.pmname_of_pmidx(mon.data.pmidx, C.MALE);
    return { mid: mon.m_id, name, type: mon.data.mod_id ?? name,
        called: mon.mextra?.mgivenname ?? null, x: mon.mx, y: mon.my,
        peaceful: !!mon.mpeaceful, tame: !!mon.mtame };
}

export function toObjectView(obj) {
    if (!obj) return null;
    const type = objects[obj.otyp];
    return { oid: obj.o_id, id: type.name, type: type.mod_id ?? type.name,
        quantity: obj.quan, class: symbols.def_oc_syms[type.oclass].sym,
        material: C.materialnm[type.material],
        called: obj.oextra?.oname ?? null, eroded: mkobj.oeroded(obj),
        artifact: artilist[obj.oartifact]?.mod_id ?? null,
        locked: !!obj.olocked, broken: mkobj.obroken(obj) };
}

function clearLanding(x, y) {
    const typ = game.level.at(x, y).typ;
    return (C.ACCESSIBLE(typ) || (water(typ) && extension_water_support_at(x, y))) && !m_at(x, y);
}

// Engine hook adapters (API.md §3): convert native arguments into payloads
// and interpret the dispatch result where it changes the native operation.
export function stepPayload(x, y) {
    return { from: {x:game.u.ux, y:game.u.uy}, to: {x,y}, level:extensionLevel()?.id ?? null };
}

export async function extensionStep(x, y) {
    const { ux, uy } = game.u;
    if (await extensionEvent('hero_step', stepPayload(x, y)) === false) {
        game.context.move = 0;
        (await import('./hack.js')).nomul(0);
        return false;
    }
    return C.u_at(ux, uy);
}

export const extensionMonsterEvent = (event, mon, extra) => extensionEvent(event, { ...toMonsterView(mon), ...extra });

export async function extensionObjectEvent(obj, how) {
    const result = await extensionEvent('object_used', { ...toObjectView(obj), how });
    if (result === 'used_up' && !(how === 'read' && obj.oclass === mkobj.SCROLL_CLASS))
        useup(obj);
    return !!result; // only true and 'used_up' stop the dispatch
}

export async function extensionAttack(mon, kind, hero = true) {
    if (mon.data.mod_id && await extensionMonsterEvent('attack_monster', mon, {kind}) === false) return false;
    return !hero || await extensionMonsterEvent('hero_attack_monster', mon, {kind}) !== false;
}

// Reflection coordinates are a derived display overlay. Level arrival, local
// save restore and undo rebuild it from the saved tuples.
export function restoreExtensionReflections() {
    game.extensions.reflections = {};
    for (const tuple of [].concat(branchState(extensionLevel()?.reflectionState) ?? [])) {
        const [sx, sy, x, y] = isList(tuple, 4) ? tuple : [];
        if (onMap(sx, sy) && onMap(x, y)) game.extensions.reflections[`${x},${y}`] = [sx,sy];
    }
}
undo_rebuild(restoreExtensionReflections);

export async function extensionTransferLanding() {
    const pending = game.context.extensionTransfer;
    delete game.context.extensionTransfer;
    if (!pending?.at || !here(pending)) return;
    const [x, y] = pending.at, { ux, uy } = game.u;
    const spot = clearLanding(x, y) ? { x, y } : enexto_gpflags(x, y, null, 0);
    if (!spot) return impossible('extension hero transfer could not use its requested landing');
    await dungeon.u_on_newpos(spot.x, spot.y);
    newsym(ux, uy);
    redraw(spot.x, spot.y);
}

export async function extensionPickLock(tool, box, x, y) {
    return await extensionEvent('pick_lock', {
        tool:toObjectView(tool), target:box?'box':'door', x,y,
        ...(box && { object: toObjectView(box) }),
    }) !== false;
}

export function extensionMagicKind(obj) {
    const name = objects[obj.otyp].name;
    // The other names stand as they are: 'turn-undead', 'stone-to-flesh', 'drain-life', 'polymorph', ...
    // So does a module's own: "spark monster" is 'spark-monster'.
    const kind = {
        'force bolt':'striking', 'slow monster':'slow', 'speed monster':'speed', 'undead turning':'turn-undead',
        'teleport away':'teleportation', 'make invisible':'invisibility',
        'wizard lock':'locking', knock:'opening', 'extra healing':'healing', 'cure sickness':'healing',
    }[name] || name.replaceAll(' ', '-');
    return `magic:${kind}`;
}

// Builder and runtime API paths store, replace or (text null) clear a square's
// description here. Display and pager read them from game.level.mapDescriptions,
// keyed "x,y". Returns whether anything changed. `once` refuses a second one,
// and a missing text.
// A save writes a description's members in the order each path gives them.
function describeSquare(x, y, description, once) {
    const { text, color, glyph } = description;
    mapSquare(x, y);
    if ((once || text !== null) && !matches(text, /^[^\0\r\n]{1,160}$/)) invalid('map description');
    if (color != null) extensionColor(color);
    if (glyph != null && !matches(glyph, /^[!-~]$/)
        && !(matches(glyph, /^S_/) && inRange(symbols[glyph], 0, symbols.MAXPCHARS - 1)))
        invalid('map description glyph');
    const key = `${x},${y}`, descriptions = game.level.mapDescriptions ||= {};
    if (once && descriptions[key]) typeError('Duplicate map description');
    if (canonicalJSON(descriptions[key]) === canonicalJSON(text === null ? undefined : description)) return false;
    if (text === null) delete descriptions[key];
    else descriptions[key] = description;
    return true;
}

export async function extensionDoorMessage(x, y, action, command, message) {
    return await extensionEvent('door_message', {x,y,action,command,message,
        level:extensionLevel()?.id ?? null}) || message;
}

// One command's door messages at one square, shown with pline:
// doorLine(action, message).
export const extensionDoorLine = (x, y, command) => async (action, message) =>
    pline(await extensionDoorMessage(x, y, action, command, message));

export const extensionDoorHear = (x, y, action, command, line) =>
    You_hear(line, message => extensionDoorMessage(x, y, action, command, message));

export function wrapExtensionText(text, width) {
    // Break a line that is longer than `width` at its last space in reach, or else at `width`.
    const breaks = new RegExp(`(?=.{${width + 1}})(?:(.{0,${width}}) |(.{${width}}))`, 'g');
    return text.replace(/\n$/, '').replace(breaks, '$1$2\n').split('\n');
}
