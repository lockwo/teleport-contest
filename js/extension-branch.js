// Sokoban branch projections (phase2/extensions/API.md §2 "definition").
// extensionLevel resolves a native Sokoban level to its registered builder
// declaration. branchState reads game.moduleState for completion and other
// level-keyed rules. Display names leave the native dungeon identity intact.
// Stash helpers resolve saved object IDs even on parked levels and keep stashes
// reachable when the endgame discards those levels.

import { game } from './gstate.js';
import { Is_container, add_to_migration } from './mkobj.js';
import { MIGR_RANDOM } from './const.js';
import { within_bounded_area } from './rect.js';
import { undo_levels_changed } from './undo.js';

// The installed module whose definition replaces Sokoban, if any.
const branch = () => game.extensions?.branch;

// These queries only read the installed declaration and saved module state.
// Rendering a saved floor's overview must never enter a builder or callback.
// API.md "Replacing Sokoban during dungeon setup": levels[0] is the entry, at
// dlevel N; the last declaration is the top floor at dlevel 1.
export function extensionLevel(lev = game.u?.uz) {
    return lev?.dnum === game.sokoban_dnum ? branch()?.definition.levels.at(-lev.dlevel) : null;
}

export const branchWaterName = (x, y) =>
    extensionLevel()?.waterNames?.find(({ area }) => !area || within_bounded_area(x, y, ...area))?.name;

export const branchState = key => key && game.moduleState?.[branch()?.id]?.[key];

// API.md: floatState is the owning module's dry support coordinate on this level.
export function extension_water_support_at(x, y) {
    return JSON.stringify(branchState(extensionLevel()?.floatState)) === JSON.stringify([x, y]);
}

export function levelSolved(lev, native) {
    const level = extensionLevel(lev);
    return level ? branchState(level.completionState) === true : native;
}

export const dungeon_display_name = dungeon => dungeon?.dname === 'Sokoban' ? sokoName() : dungeon?.dname;

export const sokoName = () => branch()?.definition.displayName ?? 'Sokoban';

// API.md §2 "definition": stashState names the state key holding a box's oid.
// A stash belongs to its declared floor, even while that floor is inactive.
// After entering the endgame only its migrating object remains.
function* stashRecords() {
    const levels = branch()?.definition.levels ?? [];
    const dnum = game.sokoban_dnum;
    for (const [i, level] of levels.entries()) {
        const oid = branchState(level.stashState), dlevel = levels.length - i;
        const map = extensionLevel() === level ? game.level : game._level_store?.[`${dnum}:${dlevel}`]?.level;
        for (const chain of [map?.objects, map?.buriedobjlist, game.migrating_objs]) {
            const box = chain?.find(o => o.o_id === oid && Is_container(o.otyp)
                && (chain !== game.migrating_objs || (o.ox === dnum && o.oy === dlevel)));
            if (box) yield { box, chain, dnum, dlevel };
        }
    }
}

export const stashBoxes = () => Array.from(stashRecords(), ({ box }) => box);

export function* contentsTree(items) {
    for (const object of items) {
        yield object;
        if (object.cobj) yield* contentsTree(object.cobj);
    }
}

// Preserve the container and contents on the migration chain at endgame entry.
// Stop their timers before removing the box from its level chain.
export async function retainStashes() {
    const { obj_stop_timers } = await import('./timeout.js');
    undo_levels_changed();   // the boxes leave their stored levels
    for (const { box, chain, dnum, dlevel } of stashRecords()) {
        if (chain === game.migrating_objs) continue;
        for (const obj of contentsTree([box])) await obj_stop_timers(obj);
        chain.splice(chain.indexOf(box), 1);
        add_to_migration(box);
        box.owornmask = MIGR_RANDOM;
        box.ox = box.omigr_from_dnum = dnum;
        box.oy = box.omigr_from_dlevel = dlevel;
    }
}
