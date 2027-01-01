// Phase II dat/Mon-loca.lua: a lit cave with one of two lava or pool
// formations, populated by earth elementals and xorns.

import {
    LAVAPOOL, POOL, STONE,
    BURN, COLNO, DRY, LA_DOWN, LA_UP, ROOM, ROWNO, STAIRS,
} from '../const.js';
import { dunlevs_in_dungeon } from '../dungeon.js';
import { des_engraving_at } from '../engrave.js';
import { game } from '../gstate.js';
import { TIN, bless, mksobj_at, weight } from '../mkobj.js';
import { rn2 } from '../rng.js';
import { l_selection_rect, selection_do_grow } from '../selvar.js';
import {
    bigrm_load_map, bigrm_wallification, flip_level, get_location,
    good_stair_loc, map_cleanup, quest_level_init_solidfill, quest_region_light,
    remove_boundary_syms, set_ok_location_func, shuffle, splev_link_doors_rooms,
    vly_non_diggable,
    lspo_replace_terrain, percent, reset_xystart_size, selection_match, wallify_map,
} from '../sp_lev.js';
import { quest_monster_named_rnd, quest_object_rnd, quest_trap_random } from './quest_common.js';
import { geh_terrain_sel } from './gehennom.js';
import { mkmap_mines } from './pri_loca.js';

// C ref: mklev.c mkstairs(x, y, up, croom=NULL, force=FALSE).  sp_lev.js's own
// lspo_stair()/quest_place_stair() are unusable here: the former routes
// through the unwired EXT.mkstairs bridge (bind_sp_lev_externs() is never
// called anywhere in this port — sp_lev.js:4020-4061), and the latter pushes
// onto a plain ARRAY that every real consumer (stairway_find_dir() and
// friends, all over js/) is blind to, since they all walk the singly-linked
// `.next` chain js/mklev.js's stairway_add() actually builds.  Reproduced
// locally instead (also mirrored, unexported, as js/levels/wiz_common.js's
// wiz_mkstairs() and js/levels/rog_goal.js's rog_goal_mkstairs()).
function mon_loca_mkstairs(x, y, up) {
    const g = game;
    if ((g.u?.uz?.dlevel ?? 1) === (up ? 1 : dunlevs_in_dungeon(g.u?.uz))) return;
    const loc = g.level?.at(x, y);
    if (loc) { loc.typ = STAIRS; loc.ladder = up ? LA_UP : LA_DOWN; }
    g.stairs = { sx: x, sy: y, up: !!up, isladder: false,
                 tolev: { dnum: g.u?.uz?.dnum ?? 0, dlevel: (g.u?.uz?.dlevel ?? 1) + (up ? -1 : 1) },
                 next: g.stairs };
    if (up) { if (g.level) g.level.upstair = { x, y }; }
    else if (g.level) g.level.dnstair = { x, y };
}

function mon_loca_stair_random(up) {
    set_ok_location_func(good_stair_loc);
    const c = { x: -1, y: -1 };
    get_location(c, DRY, null);
    set_ok_location_func(null);
    if (c.x === -1 && c.y === -1) return;
    mon_loca_mkstairs(c.x, c.y, up);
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
    // des.level_init: smoothed, joined, lit, walled. Its walls all turn into floor below, as neighbours of a floor square.
    mkmap_mines(STONE, ROOM, true, true, 1, true);
    if (g.level?.flags) g.level.flags.is_maze_lev = true;

    geh_terrain_sel(selection_do_grow(selection_match('.')), ROOM, 1);
    // selection.rect(0,0,78,20) draws only the perimeter, relative to (1,0).
    geh_terrain_sel(l_selection_rect(null, 1, 0, COLNO - 1, ROWNO - 1), STONE);

    bigrm_load_map(FORMATIONS[rn2(FORMATIONS.length)], true);
    reset_xystart_size(); // des.map's empty contents callback restores the whole-level footprint
    quest_region_light(0, 0, 78, 20, true); // the script lights the level before the map, which is lit anyway
    if (percent(75)) lspo_replace_terrain({ fromtyp: LAVAPOOL, totyp: POOL });
    wallify_map(1, 0, COLNO - 1, ROWNO - 1);
    mon_loca_stair_random(true);
    mon_loca_stair_random(false);
    vly_non_diggable(0, 0, 75, 20);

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
