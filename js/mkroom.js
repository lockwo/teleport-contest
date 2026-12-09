// mkroom.js - Room helper functions.
// C ref: mkroom.c - somex, somey, somexy, somexyspace, inside_room.

import { game } from './gstate.js';
import { rn1, rnd } from './rng.js';
import {
    ROOM, CORR, ICE, SDOOR, ROOMOFFSET,
    IS_DOOR, IS_FURNITURE, IS_POOL, IS_WALL,
    isok, LAVAPOOL, LAVAWALL, POOL, MOAT, WATER,
    is_pool, is_lava, ANY_TYPE, ANY_SHOP, SHOPBASE, OROOM, MAXNROFROOMS
} from './const.js';

// C ref: trap.c:6502 t_at — return the trap at (x,y), or null.
export function t_at(x, y) {
    for (const trap of game.level?.traps ?? [])
        if (trap.tx === x && trap.ty === y) return trap;
    return null;
}



export function nexttodoor(sx, sy) {
    for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
            if (!isok(sx + dx, sy + dy)) continue;
            const loc = game.level?.at(sx + dx, sy + dy);
            if (loc && (IS_DOOR(loc.typ) || loc.typ === SDOOR))
                return true;
        }
    }
    return false;
}

export function has_dnstairs(sroom) {
    for (let st = game.stairs; st; st = st.next)
        if (!st.up && inside_room(sroom, st.sx, st.sy)) return true;
    return false;
}

export function has_upstairs(sroom) {
    for (let st = game.stairs; st; st = st.next)
        if (st.up && inside_room(sroom, st.sx, st.sy)) return true;
    return false;
}

export function somex(croom) {
    return rn1(croom.hx - croom.lx + 1, croom.lx);
}

export function somey(croom) {
    return rn1(croom.hy - croom.ly + 1, croom.ly);
}

export function inside_room(croom, x, y) {
    if (!croom) return false;
    if (croom.irregular) {
        // C: `(croom - svr.rooms) + ROOMOFFSET`; a subroom lives at
        // svr.rooms[MAXNROFROOMS+1+n], so indexOf() over level.rooms is -1 for it.
        const roomno = (croom.roomnoidx ?? (game.level?.rooms?.indexOf(croom) ?? -1)) + ROOMOFFSET;
        const loc = game.level?.at(x, y);
        return !!(loc && !loc.edge && loc.roomno === roomno);
    }

    return x >= croom.lx - 1 && x <= croom.hx + 1
        && y >= croom.ly - 1 && y <= croom.hy + 1;
}

// C ref: hack.c in_town(x, y) — in Mine Town (level.flags.has_town, set by
// fixup_special()): a room WITH subrooms is the town; with no subroomed rooms
// at all the whole level counts.
export function in_town(x, y) {
    const lvl = game.level;
    if (!lvl?.flags?.has_town) return false;
    let has_subrooms = false;
    for (let i = 0; i < (lvl?.nroom ?? 0); i++) {
        const sroom = lvl.rooms[i];
        if (!sroom || (sroom.hx ?? 0) <= 0) break;
        if ((sroom.nsubrooms ?? 0) > 0) {
            has_subrooms = true;
            if (inside_room(sroom, x, y)) return true;
        }
    }
    return !has_subrooms;
}

export function somexy(croom, c) {
    let try_cnt = 0;
    let i;

    if (croom.irregular) {
        // C: `i = (int) ((croom - svr.rooms) + ROOMOFFSET)` — a SUBROOM lives in
        // svr.rooms[MAXNROFROOMS+1..], so indexOf() over level.rooms answers -1
        // for it and every irregular-subroom placement compared the wrong roomno.
        i = (croom.roomnoidx ?? -1) + ROOMOFFSET;
        while (try_cnt++ < 100) {
            c.x = somex(croom);
            c.y = somey(croom);
            const loc = game.level?.at(c.x, c.y);
            if (loc && !loc.edge && loc.roomno === i)
                return true;
        }
        for (c.x = croom.lx; c.x <= croom.hx; c.x++)
            for (c.y = croom.ly; c.y <= croom.hy; c.y++) {
                const loc = game.level?.at(c.x, c.y);
                if (loc && !loc.edge && loc.roomno === i)
                    return true;
            }
        return false;
    }

    if (!(croom.nsubrooms ?? 0)) {
        c.x = somex(croom);
        c.y = somey(croom);
        return true;
    }

    while (try_cnt++ < 100) {
        c.x = somex(croom);
        c.y = somey(croom);
        const loc = game.level?.at(c.x, c.y);
        if (loc && IS_WALL(loc.typ)) continue;

        let in_subroom = false;
        for (i = 0; i < croom.nsubrooms; i++) {
            if (inside_room(croom.sbrooms?.[i], c.x, c.y)) {
                in_subroom = true;
                break;
            }
        }
        if (in_subroom) continue;
        /* C: `break`, then `if (try_cnt >= 100) return FALSE` — a hit on the
           100th attempt (try_cnt already 100) still counts as failure. */
        return try_cnt < 100;
    }
    return false;
}

// C ref: mklev.c:1806 occupied
//   return (t_at(x,y) || IS_FURNITURE(levl[x][y].typ) || is_lava(x,y)
//           || is_pool(x,y) || invocation_pos(x,y));
// invocation_pos is always false outside the invocation level (never at
// game start) and is not modeled here.
export function occupied(x, y) {
    const loc = game.level?.at(x, y);
    if (!loc) return false;
    return !!(t_at(x, y) || IS_FURNITURE(loc.typ) || is_lava(x, y) || is_pool(x, y));
}

export function somexyspace(croom, c) {
    let trycnt = 0;
    let okay;
    do {
        okay = somexy(croom, c) && isok(c.x, c.y) && !occupied(c.x, c.y);
        if (okay) {
            const loc = game.level?.at(c.x, c.y);
            okay = loc && (loc.typ === ROOM || loc.typ === CORR || loc.typ === ICE);
        }
    } while (trycnt++ < 100 && !okay);
    return okay;
}

// C ref: mkroom.c search_special(type) — first room (then subroom) whose rtype
// matches; ANY_TYPE means any non-ordinary room, ANY_SHOP any shop.
export function search_special(type) {
    for (const list of [game.level?.rooms, game.level?.subrooms])
        for (const croom of (list || [])) {
            if (!croom || (croom.hx ?? -1) < 0) break;
            if ((type === ANY_TYPE && croom.rtype !== OROOM)
                || (type === ANY_SHOP && croom.rtype >= SHOPBASE)
                || croom.rtype === type) return croom;
        }
    return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// The rest of mkroom.c: mkundead() plus the room save/restore walkers.
// ADDITIVE ONLY — nothing above this line calls any of it.
//
// This file is imported by js/mklev.js, js/sp_lev.js, js/makemon.js,
// js/hack.js, js/dig.js, js/fountain.js, js/vault.js and js/mhitu.js, so it
// must not grow a static import of any of those (or of anything that reaches
// them): an sp_lev -> mklev style edge flips ESM evaluation order and the whole
// program fails to load.  rn2/rnd come from the rng.js leaf; every other callee
// arrives through a trailing `deps` argument.
// ═══════════════════════════════════════════════════════════════════════════

// C ref: mkroom.c:455 mkundead(mm, revive_corpses, mm_flags) — "make a swarm of
// undead around mm".  Used by the drawbridge/graveyard scripts, the Book of the
// Dead, and scroll/spell-of-summon paths (js/spell.js:1354 and js/apply.js:1691
// both note it as unported).
//
// RNG order, which is the whole point of a faithful port here:
//   rnd(5)                                   the swarm size
//   then, per member:  morguemon()           rn2(100) + rn2(level_difficulty())
//                                            (+ mkclass()/ndemon() draws)
//                      enexto()              the placement walk
//                      revive() / makemon()  only if enexto() succeeded
// C's `&&` chain is what makes revive()/makemon() conditional, and morguemon()
// is called BEFORE enexto() every iteration even when placement then fails.
//
// deps: level_difficulty, morguemon, enexto, sobj_at, revive, makemon.
// morguemon() has a faithful port at js/sp_lev.js:1410 but it is module-private
// there; the fix is to export that one, not to write a second.
export async function mkundead(mm, revive_corpses, mm_flags, deps = {}) {
    const level_difficulty = deps.level_difficulty || (() => 0);
    let cnt = Math.trunc((level_difficulty() + 1) / 10) + rnd(5);

    // C: `while (cnt--)` — post-decrement, so the body runs `cnt` times.
    while (cnt-- > 0) {
        const mdat = deps.morguemon?.();
        let cc = null;
        if (mdat) cc = deps.enexto?.(mm.x, mm.y, mdat);
        if (mdat && cc) {
            let otmp;
            if (!revive_corpses
                || !(otmp = deps.sobj_at?.(deps.CORPSE ?? 265, cc.x, cc.y))
                || !(await deps.revive?.(otmp, false)))
                await deps.makemon?.(mdat, cc.x, cc.y, mm_flags);
        }
    }
    // C: svl.level.flags.graveyard = TRUE — "reduced chance for undead corpse"
    if (game.level) {
        game.level.flags = game.level.flags || {};
        game.level.flags.graveyard = true;
    }
}

// ── room marshalling (C ref: mkroom.c:843-905) ────────────────────────────
//
// C hands the whole `struct mkroom` to Sfo_mkroom()/Sfi_mkroom() and lets the
// sfstruct layer do the field work; the only real content here is the recursive
// subroom walk, the shared gn.nsubroom cursor, the resident pointer being
// dropped, and the two `hx = -1` end-of-array flags.
//
// This port's save format is its own (js/storage.js is frozen; js/save.js:1062
// currently writes `rooms: { unported: 'save_rooms' }`), so the NHFILE argument
// is an object supplying that one primitive pair:
//     nhfp.mkroom(r, "room-mkroom")   /* Sfo_mkroom / Sfi_mkroom */
//     nhfp.int(ref, "room-nroom")     /* Sfo_int    / Sfi_int; ref.value */
// Sfi_mkroom fills `r` in place, which is why rest_room() takes the destination
// room rather than returning one.

// C ref: mkroom.c:843 save_room(nhfp, r) — "a recursive function that saves a
// room and its subrooms (if any)".
export function save_room(nhfp, r) {
    /*
     * Well, I really should write only useful information instead of writing
     * the whole structure.  That is I should not write the gs.subrooms
     * pointers, but who cares ?
     */
    nhfp.mkroom(r, 'room-mkroom');
    for (let i = 0; i < (r.nsubrooms | 0); i++) {
        save_room(nhfp, r.sbrooms[i]);
    }
}

// C ref: mkroom.c:862 save_rooms(nhfp) — "save all the rooms on disk!"
export function save_rooms(nhfp) {
    const rooms = game.level?.rooms || [];
    const nroom = { value: rooms.length };

    /* First, write the number of rooms */
    nhfp.int(nroom, 'room-nroom');
    for (let i = 0; i < nroom.value; i++)
        save_room(nhfp, rooms[i]);
}

// C ref: mkroom.c:874 rest_room(nhfp, r).  `subrooms` is C's gs.subrooms[]
// array and `cursor` its gn.nsubroom count (a single shared counter across the
// whole recursion).
export async function rest_room(nhfp, r, subrooms, cursor) {
    nhfp.mkroom(r, 'room-mkroom');

    for (let i = 0; i < (r.nsubrooms | 0); i++) {
        const tmproom = {};
        let sidx;

        /* Put each subroom back into the slot it was created in.
           levl[][].roomno refers to a subroom by its slot, but
           save_room() writes subrooms in parent-room order, and after
           sort_rooms() that need not be the order they were made in;
           restoring them into consecutive slots would leave the map
           pointing at the wrong subrooms. */
        await rest_room(nhfp, tmproom, subrooms, cursor);
        sidx = tmproom.roomnoidx - (MAXNROFROOMS + 1);
        if (sidx < 0 || sidx >= MAXNROFROOMS) {
            await (await import('./display.js')).impossible(`rest_room: bad subroom index ${sidx}`);
            sidx = cursor.value;
        }
        subrooms[sidx] = tmproom;
        subrooms[sidx].resident = null;
        r.sbrooms[i] = subrooms[sidx];
        cursor.value++;
    }
}

// C ref: mkroom.c:892 rest_rooms(nhfp) — "that's for restoring rooms.  Read the
// rooms structure from the disk."  The two trailing `hx = -1` writes are the
// sentinels every svr.rooms[]/gs.subrooms[] scan in the game stops on; dropping
// them makes those scans run off the end of the live rooms.
export async function rest_rooms(nhfp, subrooms = []) {
    const nroom = { value: 0 };

    nhfp.int(nroom, 'room-nroom');

    const rooms = game.level?.rooms || [];
    const cursor = { value: 0 };            /* gn.nsubroom = 0 */
    for (let i = 0; i < nroom.value; i++) {
        rooms[i] = rooms[i] || {};
        await rest_room(nhfp, rooms[i], subrooms, cursor);
        rooms[i].resident = null;
    }
    rooms[nroom.value] = rooms[nroom.value] || {};
    rooms[nroom.value].hx = -1;             /* restore ending flags */
    subrooms[cursor.value] = subrooms[cursor.value] || {};
    subrooms[cursor.value].hx = -1;
    return { nroom: nroom.value, nsubroom: cursor.value };
}

// C ref: restore.c getlev():1133-1141 — doorindex is not saved, so every level
// load (a revisit through goto_level() or a restored game's current level)
// recomputes it from the LAST room alone:
//     gd.doorindex = svr.rooms[svn.nroom - 1].fdoor + svr.rooms[svn.nroom - 1].doorct
// (0 with no rooms).  That equals the generation-time count only when the
// last room holds the final doors[] entries; otherwise doors[doorindex..] fall
// outside the detect.c trap_detect()/display_trap_map() door loops until the
// level is regenerated.
export function restore_doorindex(level) {
    if (level.nroom) {
        const lastr = level.rooms[level.nroom - 1];
        level.doorindex = (lastr?.fdoor | 0) + (lastr?.doorct | 0);
    } else {
        level.doorindex = 0;
    }
}

// C ref: getlev() -> restdamage() rebuilds the shop damage list by prepending
// records written head-first by savelev(). Apply this on each actual level-file
// read, including savefile copying/unpacking and bones. The trap, stairway and
// engraving chains keep their saved order: rest_stairs(), getlev()'s trap loop
// and rest_engravings() reverse once after reading (restore.c:1021, 1217,
// engrave.c:1641).
export function restore_level_chains(level) {
    let damage = null;
    for (let node = level?.damagelist, next; node; node = next) {
        next = node.next;
        node.next = damage;
        damage = node;
    }
    if (level) level.damagelist = damage;
}
