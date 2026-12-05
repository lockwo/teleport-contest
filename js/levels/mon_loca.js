// Phase II dat/Mon-loca.lua: a lit cave with one of two lava or pool
// formations, populated by earth elementals and xorns.

import {
    BURN, COLNO, DRY, LA_DOWN, LA_UP, ROOM, ROWNO, STAIRS,
} from '../const.js';
import { LAVAPOOL, POOL, STONE } from '../const.js';
import { des_engraving_at } from '../engrave.js';
import { game } from '../gstate.js';
import { mkmap } from '../mkmap.js';
import { mkstairs } from '../mklev.js';
import { TIN, bless, mksobj_at, weight } from '../mkobj.js';
import { rn2 } from '../rng.js';
import { selection_do_grow, selection_iterate } from '../selvar.js';
import {
    bigrm_load_map, bigrm_wallification, flip_level, get_location,
    good_stair_loc, map_cleanup, quest_level_init_solidfill, quest_region_light,
    remove_boundary_syms, set_ok_location_func, shuffle, splev_link_doors_rooms,
    vly_non_diggable,
} from '../sp_lev.js';
import { lspo_replace_terrain, percent, reset_xystart_size, selection_match, sel_set_ter, splev_stairway_site, SET_LIT_NOCHANGE, wallify_map } from '../sp_lev.js';
import { quest_monster_named_rnd, quest_object_rnd, quest_trap_random } from './quest_common.js';

function mon_loca_stair_random(up) {
    set_ok_location_func(good_stair_loc);
    const c = { x: -1, y: -1 };
    get_location(c, DRY, null);
    set_ok_location_func(null);
    if (c.x === -1 && c.y === -1) return;
    splev_stairway_site(c.x, c.y);
    mkstairs(c.x, c.y, up, null);
}

const FORMATIONS = [`
......................xxxx
..L............L...L....xx
..LLLLLLLLL.....L..L.....x
.L.L.L.L.L....LLLLLLLLL..x
...L.L.L.L........L...L...
.LLLLLLLLLLL.....LLLLLLL..
...L.L.L.L.......L.....L..
...L.L.L.L......LLLLLLLLL.
..LLLLLLLLL....L........L.
..............L.L.L.L.L.L.
..L.L..L..L.....L.L.L...L.
.L...L..L..L...L..L....LL.
..........................`, `
..........................
.LLLLL.L...........LLLLL..
...L...LLLLL.......L......
...L...L..L....LLLLLLLLLL.
..L..L.L..L....L...L....L.
.LLLL.L.L.L....L.LLLLLL...
...L....L.L....L...L...L..
...L.....L.....L...LLLL...
.LLLLL...L.....L.L.L.L.L..
...L....L.L....L.LLL.LLL..
...LLL..L.L...L....L.L....
.LLL...L...L..L.LLLLLLLLL.
..........................`];

export async function makemaz_mon_loca() {
    const g = game;
    // load_special -> load nhlib.lua top-level shuffle(align): rn2(3), rn2(2).
    shuffle(['law', 'neutral', 'chaos']);
    reset_xystart_size();
    await mkmap({ bg: STONE, fg: ROOM, smoothed: true, joined: true, lit: 1, walled: true });
    g.level.flags.is_maze_lev = true;

    const floor = selection_do_grow(selection_match('.'));
    selection_iterate(floor, (x, y) => sel_set_ter(x, y, { ter: ROOM, tlit: 1 }));
    // selection.rect(0,0,78,20) draws only the perimeter, relative to (1,0).
    const stone = { ter: STONE, tlit: SET_LIT_NOCHANGE };
    for (let x = 1; x < COLNO; x++) {
        sel_set_ter(x, 0, stone);
        sel_set_ter(x, ROWNO - 1, stone);
    }
    for (let y = 1; y < ROWNO - 1; y++) {
        sel_set_ter(1, y, stone);
        sel_set_ter(COLNO - 1, y, stone);
    }
    quest_region_light(0, 0, 78, 20, true);
    vly_non_diggable(0, 0, 75, 20);

    bigrm_load_map(FORMATIONS[rn2(FORMATIONS.length)].trimStart(), true);
    reset_xystart_size(); // des.map's empty contents callback restores the whole-level footprint
    if (percent(75)) lspo_replace_terrain({ fromtyp: LAVAPOOL, totyp: POOL });
    wallify_map(1, 0, COLNO - 1, ROWNO - 1);
    mon_loca_stair_random(true);
    mon_loca_stair_random(false);

    g._quest_gen = true;
    g._full_mon_gen = true;
    try {
        // des.object() x15 — mkobj_at(RANDOM_CLASS) at a random DRY spot.
        for (let i = 0; i < 15; i++) quest_object_rnd();

        // local tinplace = selection.negate():filter_mapchar('.')
        // local tinloc = tinplace:rndcoord(0)
        // selection.negate() with no receiver is a brand-new ALL-SET
        // selection (the whole level); filter_mapchar('.') keeps only ROOM
        // squares; rndcoord(0) (removeit=false) scans x-outer/y-inner and
        // draws ONE rn2(count) — no retry loop, since this is a single pick.
        const dots = [];
        for (let x = 0; x < COLNO; x++)
            for (let y = 0; y < ROWNO; y++)
                if (game.level?.at(x, y)?.typ === ROOM) dots.push({ x, y });
        if (dots.length) {
            const tinloc = dots[rn2(dots.length)];
            // des.object({ id="tin", coord=tinloc, quantity=2, buc="blessed",
            //              montype="spinach" }) — "spinach" isn't a real
            // species, so create_object() leaves corpsenm at NON_PM and sets
            // spe=1 directly (that IS a spinach tin); mksobj_at's own `artif`
            // flag is inert for FOOD_CLASS, so the plain call is faithful.
            const tin = mksobj_at(TIN, tinloc.x, tinloc.y, true, true);
            if (tin) { tin.spe = 1; tin.quan = 2; tin.owt = weight(tin); bless(tin); } // sp_lev.c:2298-2300
            // des.engraving({ coord=tinloc, type="burn", text="Elbereth" }) —
            // explicit coord: no RNG.
            des_engraving_at(tinloc.x, tinloc.y, 'Elbereth', 'Elbereth', BURN);
        }

        // des.trap() x6 — random type at a random DRY spot.
        for (let i = 0; i < 6; i++) await quest_trap_random();
        // des.monster("earth elemental") x14 / "xorn" x9 — random locations,
        // no `peaceful` field (makemon's own answer stands).
        for (let i = 0; i < 14; i++) quest_monster_named_rnd('earth elemental', null);
        for (let i = 0; i < 9; i++) quest_monster_named_rnd('xorn', null);
    } finally {
        g._quest_gen = false;
        g._full_mon_gen = false;
    }

    // load_special() finalization. "noflip" skips both axis rolls.
    splev_link_doors_rooms();
    remove_boundary_syms();
    map_cleanup();
    bigrm_wallification(1, 0, COLNO - 1, ROWNO - 1);
}
