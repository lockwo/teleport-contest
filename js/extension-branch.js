// Sokoban branch projections (phase2/extensions/API.md §2 "definition").
// extensionLevel resolves a native Sokoban level to its registered builder
// declaration. branchState reads game.moduleState for completion and other
// level-keyed rules. Display names leave the native dungeon identity intact.
// Stash helpers resolve saved object IDs even on parked levels and keep stashes
// reachable when the endgame discards those levels.

import { game } from './gstate.js';
import { Is_container } from './mkobj.js';
import { undo_levels_changed } from './undo.js';

// These queries only read the installed declaration and saved module state.
// Rendering a saved floor's overview must never enter a builder or callback.
// API.md "Replacing Sokoban during dungeon setup": entry first, dlevel N;
// last declaration is the top floor at dlevel 1.
export const sokobanIndexAndDlevel = (levels, n) => levels.length - n;
export function extensionLevel(lev = game.u?.uz) {
    const branch = game.extensions?.branch;
    return branch && lev?.dnum === game.sokoban_dnum
        ? branch.definition.levels[sokobanIndexAndDlevel(branch.definition.levels, lev.dlevel)] : null;
}

export function branchWaterName(x, y) {
    const names = extensionLevel()?.waterNames;
    if (names) for (const { name, area } of names) {
        if (!area || (x >= area[0] && x <= area[2] && y >= area[1] && y <= area[3]))
            return name;
    }
    return null;
}

export function branchState(key) {
    return game.moduleState?.[game.extensions?.branch?.id]?.[key];
}

// API.md: floatState is the owning module's dry support coordinate on this level.
export function extension_water_support_at(x, y) {
    const field = extensionLevel()?.floatState;
    const pair = field && branchState(field);
    return Array.isArray(pair) && pair.length === 2 && pair[0] === x && pair[1] === y;
}

export function levelSolved(lev, native) {
    const level = extensionLevel(lev);
    return level ? branchState(level.completionState) === true : native;
}

export function dungeon_display_name(dungeon) {
    return dungeon?.dname === 'Sokoban' ? sokoName() : dungeon?.dname;
}

export function sokoName() {
    return game.extensions?.branch?.definition.displayName ?? 'Sokoban';
}

// API.md §2 "definition": stashState names the state key holding a box's oid.
// A stash belongs to its declared floor, even while that floor is inactive.
// After entering the endgame only its migrating object remains.
function* stashRecords() {
    const levels = game.extensions?.branch?.definition.levels ?? [];
    const dnum = game.sokoban_dnum;
    for (const [i, level] of levels.entries()) {
        const oid = level.stashState && branchState(level.stashState);
        if (!Number.isSafeInteger(oid) || oid < 1) continue;
        const dlevel = sokobanIndexAndDlevel(levels, i);
        const map = game.u.uz.dnum === dnum && game.u.uz.dlevel === dlevel
            ? game.level : game._level_store?.[`${dnum}:${dlevel}`]?.level;
        for (const chain of [map?.objects, map?.buriedobjlist, game.migrating_objs]) {
            const box = chain?.find(o => o.o_id === oid && Is_container(o.otyp)
                && (chain !== game.migrating_objs || (o.ox === dnum && o.oy === dlevel)));
            if (box) { yield { box, chain, dnum, dlevel }; break; }
        }
    }
}

export function stashBoxes() {
    return Array.from(stashRecords(), ({ box }) => box);
}

export function* contentsTree(items) {
    for (const object of items) {
        yield object;
        if (object.cobj) yield* contentsTree(object.cobj);
    }
}

// Preserve the container and contents on the migration chain at endgame entry.
// Stop their timers before removing the box from its level chain.
export async function retainStashes() {
    const { add_to_migration } = await import('./mkobj.js');
    const { obj_stop_timers } = await import('./timeout.js');
    const { MIGR_RANDOM } = await import('./const.js');
    undo_levels_changed();   // the boxes leave their stored levels
    for (const { box, chain, dnum, dlevel } of stashRecords()) {
        if (chain === game.migrating_objs) continue;
        for (const obj of contentsTree([box])) { await obj_stop_timers(obj); obj.timed = 0; }
        if (game.xlock?.box === box) game.xlock.box = null;
        chain.splice(chain.indexOf(box), 1);
        box.no_charge = 0;
        add_to_migration(box);
        box.owornmask = MIGR_RANDOM;
        box.ox = box.omigr_from_dnum = dnum;
        box.oy = box.omigr_from_dlevel = dlevel;
    }
}
