// tutorial.js — Generation + entry of the tut-1 special level.
//
// C ref: allmain.c maybe_do_tutorial() -> schedule_goto()/deferred_goto()
//        -> goto_level() -> mklev() -> makemaz("tut-1") -> load_special()
//        which runs dat/tut-1.lua through the des.* (sp_lev.c lspo_*) engine.
//
// The tut-1 level is a FIXED-layout special level (no random terrain): the only
// PRNG it consumes is from getbones(), the nhlib.lua align shuffle, the
// solidfill lit roll, and the per-feature des.object / des.trap / des.monster /
// des.door rolls.  Because the layout is fixed, the entire 165-call PRNG
// sequence at the tutorial-yes step is deterministic; we reproduce it here by
// driving the real mksobj/maketrap object machinery in the exact source order
// of dat/tut-1.lua, so both the PRNG stream AND the resulting placed features
// match the recorded C session.

import { game, register_process_static } from './gstate.js';
import { rn2, rnd } from './rng.js';
import {
    COLNO, ROWNO, STONE, VWALL, HWALL, DBWALL, TREE, SDOOR, POOL, MOAT, WATER,
    LAVAPOOL, LAVAWALL, IRONBARS, DOOR, CORR, ROOM, STAIRS, FOUNTAIN, THRONE, ALTAR, ICE,
    MAX_TYPE, INVALID_TYPE, NO_ROOM, D_NODOOR, D_BROKEN, D_ISOPEN, D_CLOSED, D_LOCKED,
    W_NONDIGGABLE, LA_DOWN, ENGRAVE, BURN, NON_PM, SPACE_POS,
    MAGIC_PORTAL, WEB, TRAPDOOR, SQKY_BOARD, SLP_GAS_TRAP, OBJ_FLOOR, STRAT_WAITFORU } from './const.js';
import { MM_NOCOUNTBIRTH } from './const.js';
import { GameMap } from './game.js';
import { wallification, set_wall_state, mkstairs } from './mklev.js';
import { bound_digging } from './mklev.js';
import { objects, mksobj, mksobj_at, next_ident, blessorcurse, curse, set_corpsenm, BOULDER, KELP_FROND, add_to_container, weight, CORPSE, STATUE, EGG, TIN, FIGURINE } from './mkobj.js';
import { name_to_pmidx, monster_by_pmidx, makemon, set_malign } from './makemon.js';
import { make_engr_at } from './engrave.js';
import { hole_destination, choose_trapnote } from './trap.js';
import { cmd_from_ecname } from './cmd.js';
import { init_mapseen } from './dungeon.js';
import { set_wall_property, splev_find_montype } from './sp_lev.js';

// ── tut-1.lua map (verbatim, dat/tut-1.lua des.map). Lua coord (cx,cy) maps to
//    absolute map cell (xstart + cx, ystart + cy) with the empirically-pinned
//    origin OFF=3 (confirmed against the recorded screens).  The map fragment is
//    75 wide x 18 tall; on an 80x21 level it lands at absolute (3,3)..(77,20). ──
// NB: this MUST match the .lua row-for-row — an earlier transcription dropped
// lua row 10 ("|----+----.----+---.|.--|.|.|# ..."), which shifted every row
// below it up by one and mis-typed the wall junctions in the lower map (e.g.
// (7,12) wallified as a plain HWALL instead of the correct TRCORNER, and the
// four-trap / secret-door corridors were misaligned).
const TUT_MAP = [
    '---------------------------------------------------------------------------',
    '|-.--|.......|......|..S....|.F.......|.............|.......|.............|',
    '|.-..........|......|--|....|.F.....|.|S-------.....|.....................|',
    '||.--|.......|..T......|....|.F.....|.|.......|.....|.......|.............|',
    '||.|.|.......|......|-.|....|.F.....|.|.......|.....|--------.............|',
    '||.|.|.......|......||.|-.-----------.-.......|-S----.....................|',
    '|-+-S---------..---.||........................|...|.......................|',
    '|......|          |.-------------------.......|...|....--S----............|',
    '|......|  ######  |.........|      |..S.......|...|....|.....|............|',
    '|----.-| -+-   #  |.....---.|######+..|.......S...|....|.....|............|',
    '|----+----.----+---.|.--|.|.|#     ------------...|....|.....F............|',
    '|........|.|......|.|...F...|#  ........|.....+...|....|.....|............|',
    '|.P......-S|......|------.---# .........|.....|...|....-------........----|',
    '|..........|......+.|...|.|.S# ..--S-----.....|LLL|..................|..| |',
    '|.W......---......|.|.|.|.|.|# ..|......|.....|LLL|..................|..--|',
    '|....Z.L.S.F......|.|.|.|.---#   |......+.....|...|..................|..|.|',
    '|........|--......|...|.....|####+......|.....|...+..................||...|',
    '---------------------------------------------------------------------------',
];

// Empirically pinned against the recorded step-14/16 screens.  NetHack des
// coords index the map fragment 0-based: des {cx,cy} addresses TUT_MAP[cy][cx].
// The centered fragment lands with map char (rx,ry) at absolute cell
// (rx+OFF, ry+OFF), OFF=3, and the renderer draws absolute (x,y) at terminal
// (x-1, y+1).  So des {cx,cy} -> abs (cx+3, cy+3) -> terminal (cx+2, cy+4).
const OFF = 3;
// Origin of the des.map fragment being built.  tut-1's 75x18 map is centered at
// (3,3) (OFF); tut-2's 14x8 map centers at sp_lev.c's xstart/ystart =
// 2 + (78-2-14)/2 = 33 and 2 + (20-2-8)/2 = 7 (both odd, so not bumped).
let ORG_X = OFF, ORG_Y = OFF;
register_process_static(() => { ORG_X = OFF; ORG_Y = OFF; });

// C ref: sp_lev.c splev_chr2typ — map char -> terrain type.
function chr2typ(ch) {
    switch (ch) {
    case ' ': return STONE;
    case '|': return VWALL;
    case '-': return HWALL;
    case '.': return ROOM;
    case '#': return CORR;
    case '+': return DOOR;
    case 'S': return SDOOR;
    case '}': return MOAT;
    case 'P': return POOL;
    case 'W': return WATER;
    case 'L': return LAVAPOOL;
    case 'T': return TREE;
    case '{': return FOUNTAIN;
    case '\\': return THRONE;
    case '_': return ALTAR;
    case 'I': return ICE;
    case '"': return IRONBARS;
    case 'Z': return LAVAWALL;   // C ref: nhlua.c char2typ — 'Z' -> LAVAWALL (wall of lava)
    case 'F': return IRONBARS;   // C ref: nhlua.c char2typ — { 'F', IRONBARS } (Fe = iron)
    default: return ROOM;
    }
}

// Convert a des map coordinate (0-based map index) to an absolute level cell.
function A(cx, cy) { return { x: cx + ORG_X, y: cy + ORG_Y }; }

function setTerrain(lvl, map = TUT_MAP) {
    for (let ry = 0; ry < map.length; ry++) {
        const row = map[ry];
        for (let rx = 0; rx < row.length; rx++) {
            const ch = row[rx];
            const typ = chr2typ(ch);
            const x = rx + ORG_X;
            const y = ry + ORG_Y;
            const loc = lvl.at(x, y);
            if (!loc) continue;
            loc.typ = typ;
            loc.roomno = NO_ROOM;
            loc.lit = false;
            // C ref: sp_lev.c sel_set_ter — the map fills left-to-right, so a
            // door / secret door inherits horizontal orientation when the cell
            // to its left is a wall (or an already-horizontal door); HWALL and
            // IRONBARS are horizontal.  This orients the tut-1 secret doors
            // (e.g. the 'S' at des {4,6}) so they render as part of a horizontal
            // wall run ('-') rather than a vertical one ('|').
            if (typ === SDOOR || typ === DOOR) {
                loc.doormask = (typ === SDOOR) ? D_CLOSED : D_NODOOR;
                const left = x > 0 ? lvl.at(x - 1, y) : null;
                if (left && ((left.typ >= VWALL && left.typ <= DBWALL)
                             || left.horizontal))
                    loc.horizontal = true;
            } else if (typ === HWALL || typ === IRONBARS) {
                loc.horizontal = true;
            } else if (typ === VWALL) {
                loc.horizontal = false;
            }
        }
    }
}

// C ref: sp_lev.c light_region() via lspo_region() for a plain rectangular
// ordinary region: Lua coords are map-relative, inclusive.  A LIT region grows
// by one cell on every side (walls), clamped to the level; lava is always lit.
function regionLit(cx1, cy1, cx2, cy2, lit) {
    let lowx = cx1 + ORG_X, lowy = cy1 + ORG_Y;
    let hix = cx2 + ORG_X, hiy = cy2 + ORG_Y;
    if (lit) {
        lowx = Math.max(lowx - 1, 1);
        hix = Math.min(hix + 1, COLNO - 1);
        lowy = Math.max(lowy - 1, 0);
        hiy = Math.min(hiy + 1, ROWNO - 1);
    }
    for (let x = lowx; x <= hix; x++)
        for (let y = lowy; y <= hiy; y++) {
            const loc = game.level.at(x, y);
            if (loc) loc.lit = (loc.typ === LAVAPOOL || loc.typ === LAVAWALL) ? true : !!lit;
        }
}

// des.engraving — place an engraving (no PRNG).  degrade=false => nowipeout.
// C ref: sp_lev.c:3957 lspo_engraving() passes engraving time 0L.
function engrave(cx, cy, type, text) {
    const { x, y } = A(cx, cy);
    const ep = make_engr_at(x, y, text, text, 0, type);
    if (ep) ep.nowipeout = true;
}

// C ref: dat/tut-1.lua tut_key()/tut_key_help().
let tut_ctrl_key = null;
register_process_static(() => { tut_ctrl_key = null; });
function tutKey(command) {
    const key = cmd_from_ecname(command);
    const ctrl = /^\^([A-Z])$/.exec(key);
    if (ctrl) {
        tut_ctrl_key = ctrl[1];
        return `Ctrl-${ctrl[1]}`;
    }
    return key.replace(/^M-([A-Z])$/, 'Alt-$1');
}
function tutKeyHelp(cx, cy) {
    if (tut_ctrl_key != null) {
        engrave(cx, cy, ENGRAVE,
            "Note: Outside the tutorial, Ctrl-key combinations are shown prefixed"
            + " with a caret, like '^" + tut_ctrl_key + "'");
        tut_ctrl_key = null;
    }
}

// des.door — set a door's mask (no PRNG; the "random" state DOES roll rn2(5)).
function setDoor(cx, cy, mask) {
    const { x, y } = A(cx, cy);
    const loc = game.level.at(x, y);
    if (!loc) return;
    if (loc.typ !== DOOR && loc.typ !== SDOOR) loc.typ = DOOR;
    loc.doormask = mask;
}

// C ref: nhlib.lua percent(threshold) — math.random(0,99) < threshold.
function percent(n) { return rn2(100) < n; }

// C ref: nhlib.lua shuffle — Fisher-Yates via math.random(i) = 1 + rn2(i).
function shuffle(list) {
    for (let i = list.length; i >= 2; i--) {
        const j = 1 + rn2(i);
        const a = i - 1, b = j - 1;
        const t = list[a]; list[a] = list[b]; list[b] = t;
    }
    return list;
}

// Object identity: the JS object table uses bare names (e.g. "remove curse",
// "light") which collide across classes, so disambiguate by oclass when given.
function otypByName(name, oclass = null) {
    const o = objects.find((ob) => ob.name === name
                                  && (oclass == null || ob.oclass === oclass));
    return o ? o.otyp : 0;
}

// ── create_trap (sp_lev.c create_trap -> mklev.c mktrap) ──
// All tut-1 traps are placed at fixed coords (tm != NULL) so no location search.
// mktrap rolls the victim check rnd(4) when (in_mklev && !novictim); the kind
// checks that gate mktrap_victim() come AFTER the rnd(4) in C's && chain, so the
// rnd(4) is always consumed for a non-novictim trap even though no tut-1 trap
// type (portal/web/trapdoor) ever actually spawns a victim.
function createTrap(cx, cy, typ, opts = {}) {
    const novictim = !!opts.novictim;
    const { x, y } = A(cx, cy);
    const lvl = game.level;
    if (!lvl.traps) lvl.traps = [];
    const trap = {
        ttyp: typ, tx: x, ty: y, tseen: !!opts.seen, once: false,
        launch: { x: 0, y: 0 }, dst: { dnum: -1, dlevel: -1 },
    };
    // maketrap()'s per-type switch:
    if (typ === SQKY_BOARD) {
        trap.tnote = choose_trapnote(trap);   // rn2(<=12)
    } else if (typ === TRAPDOOR) {
        hole_destination(trap.dst);            // rn2(4) (possibly looped)
    }
    lvl.traps.push(trap);
    // mktrap victim roll (mklev.c:2137): rnd(4) when not novictim.
    if (!novictim) rnd(4);
    const cf = game.u?.ucamefrom;
    if (typ === MAGIC_PORTAL && cf && (cf.dnum || cf.dlevel)) {
        // mklev.c:2108 — assign_level(&t->dst, &u.ucamefrom) only once the hero
        // has a recorded origin (a tutorial entered by level teleport has none,
        // and the portal keeps maketrap()'s dst of -1,-1).  No PRNG.
        trap.dst = { dnum: cf.dnum, dlevel: cf.dlevel };
    }
    return trap;
}

// ── create_object (sp_lev.c create_object -> mksobj_at) ──
// Faithfully drives mksobj(otyp, TRUE, TRUE) then applies the des.object
// overrides (spe, buc, quan, montype) AFTER, matching C's create_object order.
function createObject(cx, cy, name, opts = {}) {
    const otyp = otypByName(name, opts.oclass ?? null);
    const otmp = mksobj(otyp, true, true);    // artif = !named = TRUE
    // C ref: sp_lev.c lspo_object(): for statue/corpse/egg/tin/figurine the
    // table's spe is replaced by lflags (0 here: no historic/male/female/
    // laid_by_you key), overwriting the corpstat gender mksobj rolled.
    if (opts.spe != null) otmp.spe = opts.spe;
    if (otyp === CORPSE || otyp === STATUE || otyp === EGG || otyp === TIN
        || otyp === FIGURINE) otmp.spe = 0;
    switch (opts.buc) {
    case 'blessed': otmp.blessed = true; otmp.cursed = false; break;
    case 'uncursed': otmp.blessed = false; otmp.cursed = false; break;
    case 'cursed': otmp.cursed = true; otmp.blessed = false; break;
    case 'not-cursed': otmp.cursed = false; break;
    default: break;
    }
    // C ref: sp_lev.c create_object(): with no `eroded` key the erosion and
    // erodeproof bits mksobj rolled are cleared.
    otmp.oeroded = otmp.oeroded2 = 0;
    otmp.oerodeproof = 0;
    if (opts.montype != null) {
        const pm = name_to_pmidx(opts.montype);
        if (pm >= 0) set_corpsenm(otmp, pm);
    }
    // C ref: sp_lev.c create_object(): `if (o->quan > 0 && objects[].oc_merge)
    // { otmp->quan = o->quan; otmp->owt = weight(otmp); }`.
    if (opts.quan > 0 && (objects[otyp]?.flags & 32 /*F_MERGE*/)) {
        otmp.quan = opts.quan;
        otmp.owt = weight(otmp);
    }
    // Place the object on the floor (so it renders & joins fobj).
    if (cx != null && cy != null) {
        const { x, y } = A(cx, cy);
        otmp.ox = x; otmp.oy = y; otmp.where = OBJ_FLOOR;
        if (!game.level.objects) game.level.objects = [];
        game.level.objects.push(otmp);
        const loc = game.level.at(x, y);
        if (loc) {
            if (!loc.objects) loc.objects = [];
            loc.objects.push(otmp);
        }
    }
    return otmp;
}

// math.random(lo,hi) = nh.random(lo, hi+1-lo) = lo + rn2(hi+1-lo).
function mrandom(lo, hi) { return lo + rn2(hi + 1 - lo); }

// ── create_monster (sp_lev.c create_monster -> makemon) ──
// The des.monster path: find_montype (rn2(2)), induced_align, then a real
// makemon() at the spot.  Every tutorial monster is `waiting = true`
// (sp_lev.c:2160 STRAT_WAITFORU): dochug() leaves it alone, drawing nothing,
// until it can see the hero or is hurt.  `peaceful = 0` (the wolf) overrides
// makemon's peace_minded() result and re-runs set_malign (sp_lev.c:2126-2130).
function createMonster(cx, cy, name, opts = {}) {
    // find_montype(name): the random-gender roll lands in tmpmons.female.
    const { pmidx: pm, female } = splev_find_montype(name);
    const data = monster_by_pmidx(pm);
    // sp_amask_to_amask(AM_SPLEV_RANDOM) -> induced_align(80): the dungeon-align
    // gate rolls rn2(100); only when that result is >= 80 (i.e. the dungeon
    // align is NOT taken) does it fall through to the random rn2(3).
    if (rn2(100) >= 80) rn2(3);
    const { x, y } = A(cx, cy);
    const mtmp = makemon(data, x, y, MM_NOCOUNTBIRTH); // tut-1.lua: countbirth = false (sp_lev.c:3344)
    if (!mtmp) return;
    mtmp.female = female;                  // sp_lev.c:2125 create_monster
    if (opts.peaceful !== undefined) {
        mtmp.mpeaceful = opts.peaceful;
        set_malign(mtmp);
    }
    mtmp.mstrategy = (mtmp.mstrategy | STRAT_WAITFORU) >>> 0;
}

// ── the tut-1.lua des.* program, in exact source order ──
function runTutProgram() {
    const lvl = game.level;
    tut_ctrl_key = null; // reset the tut_key_help state for this level build

    // des.level_init({ style="solidfill", fg=" " }); — solidfill already filled
    // by clear (STONE).  The lit roll is consumed in genTutorialLevel() before
    // this runs (splev_initlev), matching the trace position.

    setTerrain(lvl);

    // des.region(selection.area(1,1,73,16), "lit")
    regionLit(1, 1, 73, 16, true);

    // des.non_diggable() — whole level; only walls/trees/bars take the bit.
    set_wall_property(1, 0, COLNO - 1, ROWNO - 1, W_NONDIGGABLE);

    // des.teleport_region({ region={9,3,9,3} }) — dir defaults to "both"
    // (LR_TELE), which fixup_special() copies into BOTH svu.updest and
    // svd.dndest; goto_level()/u_on_rndspot() later place the hero there.
    {
        const p = A(9, 3);
        const rgn = { lx: p.x, ly: p.y, hx: p.x, hy: p.y, nlx: -1, nly: -1, nhx: -1, nhy: -1 };
        game.updest = { ...rgn };
        game.dndest = { ...rgn };
    }

    // C ref: tut-1.lua:65-67 — nh.parse_config turns on some newbie-friendly
    // OPTIONS for the tutorial (no PRNG).  mention_walls: bumping a wall/stone
    // announces "It's a wall."/"It's solid stone." (hack.c test_move).
    // lit_corridor: corridors render as S_litcorr (display.js).  mention_decor
    // announces decor terrain you step onto.  These are global game flags.
    if (game.flags) {
        game.flags.mention_walls = true;
        game.flags.mention_decor = true;
        game.flags.lit_corridor = true;
    }

    // Engravings (lines 80-93) — no PRNG.
    const moveKeys = ['movewest', 'movesouth', 'movenorth', 'moveeast']
        .map(tutKey).join(' ');
    const diagonalKeys = ['movesouthwest', 'movenortheast', 'movesoutheast',
        'movenorthwest'].map(tutKey).join(' ');
    engrave(9, 3, ENGRAVE, `Move around with ${moveKeys}`);
    engrave(5, 2, ENGRAVE, `Move diagonally with ${diagonalKeys}`);
    if (game.urole?.name?.m === 'Knight') {
        engrave(12, 1, ENGRAVE, `Knights can jump with '${tutKey('jump')}'`);
    }
    engrave(2, 4, ENGRAVE, 'Some actions may require multiple tries before succeeding');
    engrave(2, 5, ENGRAVE, 'Open the door by moving into it');
    setDoor(2, 6, D_CLOSED);
    engrave(2, 7, ENGRAVE, `Close the door with '${tutKey('close')}'`);

    engrave(4, 5, ENGRAVE, 'You can leave the tutorial via the magic portal.');
    createTrap(4, 4, MAGIC_PORTAL, { seen: true });   // mktrap rnd(4)

    // tut_key("kick") returns "Ctrl-D" and sets tut_ctrl_key for tutKeyHelp.
    engrave(5, 9, ENGRAVE, `This door is locked. Kick it with '${tutKey('kick')}'`);
    setDoor(5, 10, D_LOCKED);
    tutKeyHelp(6, 8); // tut-1.lua:107 — engraves the ^D note at des {6,8}

    engrave(5, 12, ENGRAVE, `Look around the map with '${tutKey('glance')}', press ESC when you're done`);
    engrave(10, 13, ENGRAVE, `Use '${tutKey('search')}' to search for secret doors`);
    engrave(10, 15, ENGRAVE, 'Wrong secret');

    engrave(10, 10, ENGRAVE, 'Behind this door is a dark corridor');
    setDoor(10, 9, percent(50) ? D_LOCKED : D_CLOSED);   // percent rn2(100)
    // des.region(selection.match("#"), "unlit") + match(" ") — no PRNG.
    // C ref: nhlsel.c l_selection_match() selects every cell of the level whose
    // terrain is CORR / STONE and lspo_region() (argc == 2, "unlit") runs
    // sel_set_lit(.., 0) on each, so the corridors stay dark (seen only when
    // adjacent) even though the whole map was lit above.
    for (let y = 0; y < ROWNO; y++)
        for (let x = 1; x < COLNO; x++) {
            const loc = lvl.at(x, y);
            if (loc && (loc.typ === CORR || loc.typ === STONE)) loc.lit = false;
        }
    setDoor(15, 10, percent(50) ? D_LOCKED : D_CLOSED);  // percent rn2(100)

    engrave(15, 11, ENGRAVE, 'There are four traps next to you! Search for them.');
    const locs = [[14, 11], [14, 12], [15, 12], [16, 12], [16, 11]];
    shuffle(locs);                                       // rn2(5),rn2(4),rn2(3),rn2(2)
    for (let i = 0; i < 4; i++) {
        const board = !percent(50);                      // percent rn2(100)
        const [tx, ty] = locs[i];
        createTrap(tx, ty, board ? SQKY_BOARD : SLP_GAS_TRAP, { novictim: true });
    }

    engrave(15, 15, ENGRAVE, `Some traps can be disabled with '${tutKey('untrap')}'`);
    createTrap(15, 16, WEB, { /* spider_on_web=false, victim default true */ }); // rnd(4)

    setDoor(18, 13, D_CLOSED);
    engrave(19, 13, ENGRAVE, `Pick up items with '${tutKey('pickup')}'`);
    // tut-1.lua:145 — `(u.role == "Monk") and "leather gloves" or "leather armor"`
    createObject(19, 14, game.urole?.name?.m === 'Monk' ? 'leather gloves' : 'leather armor',
                 { spe: 0, buc: 'cursed' });

    engrave(19, 15, ENGRAVE, `Wear armor with '${tutKey('wear')}'`);
    createObject(21, 15, 'dagger', { spe: 0, buc: 'not-cursed' });
    engrave(21, 14, ENGRAVE, `Wield weapons with '${tutKey('wield')}'`);

    engrave(22, 13, ENGRAVE, 'Hit monsters by walking into them.');
    createMonster(23, 15, 'lichen');

    engrave(24, 16, ENGRAVE, 'Now you know the very basics. You can leave the tutorial via the magic portal.');
    engrave(26, 16, ENGRAVE, 'Step into this portal to leave the tutorial');
    createTrap(27, 16, MAGIC_PORTAL, { seen: true });   // rnd(4)

    engrave(25, 13, ENGRAVE, 'Push boulders by moving into them');
    createObject(25, 12, 'boulder', {});                // next_ident only

    engrave(27, 9, ENGRAVE, `Take off armor with '${tutKey('takeoff')}'`);

    createObject(23, 11, 'remove curse', { oclass: 9, buc: 'blessed' }); // SCROLL_CLASS
    engrave(22, 11, ENGRAVE, 'Some items have shuffled descriptions, different each game');
    engrave(23, 11, ENGRAVE, `Pick up this scroll, read it with '${tutKey('read')}', and try to remove the armor again`);

    engrave(19, 10, ENGRAVE, 'Another magic portal, a way to leave this tutorial');
    createTrap(19, 11, MAGIC_PORTAL, { seen: true });   // rnd(4)

    // rock falls (lines 190-195): rocks with random quantity, then a boulder.
    createObject(14, 5, 'rock', { quan: mrandom(50, 99) });  // rn2(50); rock mksobj
    createObject(15, 5, 'rock', { quan: mrandom(10, 30) });  // rn2(21)
    createObject(14, 4, 'rock', { quan: mrandom(10, 30) });  // rn2(21)
    createObject(15, 6, 'rock', { quan: mrandom(30, 60) });  // rn2(31)
    createObject(14, 6, 'rock', { quan: mrandom(30, 60) });  // rn2(31)
    createObject(14, 6, 'boulder', {});                       // next_ident only

    setDoor(20, 3, percent(50) ? D_ISOPEN : D_CLOSED);  // percent rn2(100)

    engrave(21, 3, ENGRAVE, 'Avoid being burdened, it slows you down');
    engrave(22, 3, ENGRAVE, `Drop items with '${tutKey('drop')}'`);
    engrave(22, 4, ENGRAVE, 'You can drop partial stacks by prefixing the item slot letter with a number');

    createMonster(26, 2, 'yellow mold');
    engrave(25, 5, ENGRAVE, `Throw items with '${tutKey('throw')}'`);
    createTrap(21, 1, MAGIC_PORTAL, { seen: true });    // rnd(4)

    createMonster(29, 2, 'wolf', { peaceful: 0 });
    engrave(37, 4, ENGRAVE, 'Missiles, such as rocks, work better when fired from appropriate launcher');

    createObject(37, 3, 'sling', { buc: 'not-cursed', spe: 9 });
    engrave(37, 3, ENGRAVE, 'Wield the sling');
    engrave(36, 1, ENGRAVE, `Use '${tutKey('fire')}' to fire missiles with the wielded launcher`);
    engrave(35, 4, ENGRAVE, `Firing launches items from your quiver; Use '${tutKey('quiver')}' to put items in it`);
    engrave(33, 4, ENGRAVE, `You can wait a turn with '${tutKey('wait')}'`);

    setDoor(38, 6, D_CLOSED);
    engrave(39, 6, ENGRAVE, `You loot containers with '${tutKey('loot')}'`);

    // large box with a scroll inside (and random contents from mkbox_cnts).
    createBoxWithScroll(41, 6);

    engrave(42, 6, ENGRAVE, `Containers can also be emptied with '${tutKey('tip')}'`);
    engrave(45, 6, ENGRAVE, `Magic wands are used with '${tutKey('zap')}'`);

    setDoor(35, 9, D_NODOOR);
    engrave(34, 9, ENGRAVE, `You can run by prefixing a movement key with '${tutKey('run')}'`);

    setDoor(33, 16, D_NODOOR);
    engrave(35, 15, ENGRAVE, `Travel across the level with '${tutKey('travel')}'`);

    createTrap(27, 14, MAGIC_PORTAL, { seen: true });   // rnd(4)

    engrave(48, 1, BURN, `Use '${tutKey('eat')}' to eat edible things`);
    createObject(50, 3, 'apple', { buc: 'not-cursed' });
    createObject(50, 3, 'candy bar', { buc: 'not-cursed' });
    createObject(50, 3, 'corpse', { montype: 'lichen', buc: 'not-cursed' });

    setDoor(46, 11, D_CLOSED);
    engrave(43, 11, BURN, `Use '${tutKey('twoweapon')}' to use two weapons at once`);
    createObject(43, 13, 'knife', { buc: 'uncursed' });
    createObject(43, 14, 'dagger', { buc: 'blessed' });
    engrave(43, 16, BURN, `Swap weapons quickly with '${tutKey('swap')}'`);
    setDoor(40, 15, rndDoorState());                     // "random" -> rnddoor rn2(5)

    createObject(48, 7, 'levitation', { oclass: 4, buc: 'not-cursed' }); // RING_CLASS
    engrave(48, 10, BURN, `Put on accessories with '${tutKey('puton')}'`);
    engrave(48, 16, BURN, `Remove accessories with '${tutKey('remove')}'`);
    setDoor(50, 16, D_CLOSED);

    engrave(58, 9, BURN, `Use '${tutKey('down')}' to go down the stairs`);
    makeStair(58, 10);

    // tut-1.lua:294 — "one more ctrl-key help, if needed".  No Ctrl-bound
    // command was referenced since the ^D note above cleared tut_ctrl_key, so
    // this is a no-op (nothing engraved at des {64,4}), matching C.
    tutKeyHelp(64, 4);

    engrave(65, 3, BURN, 'UNDER CONSTRUCTION');
    createTrap(66, 2, MAGIC_PORTAL, { seen: true });    // rnd(4)

    engrave(69, 12, BURN, "Can't get through?  You're carrying too much.");
    engrave(70, 13, BURN, `Drop multiple items with '${tutKey('droptype')}'`);
    createObject(71, 16, 'boulder', {});                 // next_ident
    createObject(72, 16, 'boulder', {});                 // next_ident
    createObject(73, 16, 'boulder', {});                 // next_ident
    createTrap(73, 15, TRAPDOOR, {});                    // hole_destination rn2(4) + rnd(4)

    engrave(60, 2, ENGRAVE, 'Spellcasting');
    // tut-1.lua:316 — `if (u.uenmax < 5)` only a hero too weak to cast gets the note.
    if ((game.u?.uenmax | 0) < 5)
        engrave(59, 2, ENGRAVE, "Unfortunately you don't have enough energy to cast spells.");
    engrave(57, 2, ENGRAVE, `Pick up the spellbook with '${tutKey('pickup')}'`);
    createObject(57, 2, 'light', { oclass: 10, buc: 'blessed' });  // SPBOOK_CLASS; blessorcurse rn2(17)
    engrave(55, 2, ENGRAVE, `Read the spellbook with '${tutKey('read')}'`);
    engrave(53, 2, ENGRAVE, `Use '${tutKey('cast')}' to cast a spell`);
    regionLit(53, 1, 59, 3, false);                      // unlit

    engrave(72, 2, ENGRAVE, `You "quaff" potions with '${tutKey('quaff')}'`);
    createObject(72, 2, 'object detection', { oclass: 8, buc: 'blessed' }); // POTION_CLASS; blessorcurse rn2(4)
}

// des.door state="random" -> rnddoor() (sp_lev.c:1152) rolls rn2(5) over the
// door-state weight table; returns a concrete mask.
function rndDoorState() {
    const states = [D_NODOOR, D_BROKEN, D_ISOPEN, D_CLOSED, D_LOCKED]; // sp_lev.c:1150 state[]
    return states[rn2(5)];
}

// des.stair — sp_lev.c lspo_stair() -> mkstairs(): sets the terrain AND
// registers the stairway node (stairway_add) so dodown()/dfeature_at() see it.
function makeStair(cx, cy) {
    const { x, y } = A(cx, cy);
    mkstairs(x, y, 0, null);
}

// C ref: sp_lev.c get_location() — the contents callback's object has no
// coordinate, so it samples the 75x18 map fragment until it lands on a dry,
// boulder-free cell.  Its final location is transient because the object is
// then moved into the box, but every rejected candidate still consumes a pair.
function randomTutorialDryLocation() {
    let x, y, cpt = 0;
    do {
        x = OFF + rn2(TUT_MAP[0].length);
        y = OFF + rn2(TUT_MAP.length);
        const loc = game.level.at(x, y);
        const boulder = game.level.objects?.some(
            (obj) => obj.otyp === BOULDER && obj.ox === x && obj.oy === y);
        if (SPACE_POS(loc?.typ) && !boulder) return { x, y };
    } while (++cpt < 100);
    for (let xx = 0; xx < TUT_MAP[0].length; xx++)
        for (let yy = 0; yy < TUT_MAP.length; yy++) {
            x = OFF + xx;
            y = OFF + yy;
            const loc = game.level.at(x, y);
            const boulder = game.level.objects?.some(
                (obj) => obj.otyp === BOULDER && obj.ox === x && obj.oy === y);
            if (SPACE_POS(loc?.typ) && !boulder) return { x, y };
        }
    return { x, y };
}

// The large box (line 232): broken=true, trapped=false, with a scroll inside via
// the contents function.  mksobj(LARGE_BOX) generates random contents through
// mkbox_cnts (rn2(6) count + rnd(100)/rnd(1000)/next_ident/blessorcurse per
// item), THEN the explicit scroll is placed using get_location().
function createBoxWithScroll(cx, cy) {
    // mksobj(LARGE_BOX) -> next_ident, olocked rn2(5), otrapped rn2(10),
    // [tknown rn2(100) only if trapped], mkbox_cnts(...).
    const box = mksobj(otypByName('large box'), true, true);
    box.obroken = 1; box.olocked = 0; box.otrapped = 0;
    box.oeroded = box.oeroded2 = 0; box.oerodeproof = 0;
    box.cobj = [];           // SP_OBJ_CONTAINER: delete_contents(otmp)
    const { x, y } = A(cx, cy);
    box.ox = x; box.oy = y; box.where = OBJ_FLOOR;
    if (!game.level.objects) game.level.objects = [];
    game.level.objects.push(box);
    const loc = game.level.at(x, y);
    if (loc) { if (!loc.objects) loc.objects = []; loc.objects.push(box); }

    // The explicit contents scroll calls get_location_coord() without a coord,
    // then mksobj(WAN_SECRET_DOOR_DETECTION).  The object becomes contained, but
    // get_location() must still reject non-DRY candidates before that happens.
    randomTutorialDryLocation();
    // WAND_CLASS; spe rn2(5) + blessorcurse rn2(17), then des.object's spe=30
    // and the create_object() erosion reset, then add_to_container().
    const wand = mksobj(otypByName('secret door detection', 11), true, true);
    wand.spe = 30;
    wand.oeroded = wand.oeroded2 = 0;
    wand.oerodeproof = 0;
    add_to_container(box, wand);
    box.owt = weight(box);
}

// C ref: getbones() — rn2(3) unless discover/bones-off.  Mirrors mklev.js.
function getbones() {
    const flags = game.flags || {};
    const discover = flags.explore || flags.playmode === 'explore';
    if (discover) return false;
    if (flags.bones === false) return false;
    if (rn2(3) && !flags.debug) return false;
    return false;
}

// C ref: nhlib align shuffle — { "law","neutral","chaos" } shuffled each time
// the lua library prelude is (re)loaded for a special level (rn2(3),rn2(2)).
function nhlibAlignShuffle() {
    const align = [0, 1, 2];
    for (let i = align.length; i >= 2; i--) {
        const j = 1 + rn2(i);
        const a = i - 1, b = j - 1;
        const t = align[a]; align[a] = align[b]; align[b] = t;
    }
}

// Shared tut-1 body: the des.* program plus level finalization.  game.level
// must already be the fresh GameMap `lvl` and game.in_mklev set.
// viaGoto: the level is entered by goto_level() (first entry), so its
// mineralize() kelp scan and u_on_rndspot()'s place_lregion draws happen inside
// this call; a #wizmakemap replacement draws them from
// makelevel_fill_and_mineralize() and makemap_prepost() instead.
// C ref: sp_lev.c lvlfill_solid(STONE, lit) on a level that is all STONE already.
function tutSolidfillLit(lvl, lit) {
    for (let x = 2; x <= 78; x++)
        for (let y = 0; y <= 20; y++) {
            const loc = lvl.at(x, y);
            if (loc) loc.lit = !!lit;
        }
}

function buildTutorialLevel(lvl, viaGoto) {
    ORG_X = ORG_Y = OFF;
    // splev_initlev solidfill: linit->lit = rn2(2) (BOOL_RANDOM), then
    // lvlfill_solid() lights (or not) every square x 2..78, y 0..20.
    tutSolidfillLit(lvl, rn2(2));

    runTutProgram();

    if (viaGoto) {
        // C ref: mklev.c level_finalize_topology() -> bound_digging(), then the
        // mineralize() kelp scan.
        bound_digging();
        // The map has one 'W' water cell (Lua {2,13}); C scans the two
        // POOL/WATER pools.
        for (let x = 2; x < COLNO - 2; x++)
            for (let y = 1; y < ROWNO - 1; y++) {
                const typ = lvl.at(x, y)?.typ;
                if (((typ === POOL || typ === WATER) && !rn2(10))
                    || (typ === MOAT && !rn2(30)))
                    mksobj_at(KELP_FROND, x, y, true, false);
            }
        rn2(1); rn2(1);     // place_lregion teleport_region (mkmaze.c:396,397)
    }

    // C ref: lspo_finalize_level -> wallification(1,0,COLNO-1,ROWNO-1) then
    // level_finalize_topology -> set_wall_state().  No PRNG; converts the flat
    // HWALL/VWALL cells into proper corner/T-junction wall types so they render
    // as DEC box-drawing pieces (l/q/k/m/j/x) like C.
    wallification(1, 0, COLNO - 1, ROWNO - 1);
    set_wall_state();
}

// ── dat/tut-2.lua, the second (and last) tutorial level: a lit 12x6 room with
//    the up stairs, a "go up" engraving and a magic portal. ──
const TUT2_MAP = [
    '--------------',
    '|............|',
    '|............|',
    '|............|',
    '|............|',
    '|............|',
    '|............|',
    '--------------',
];

// C ref: mklev.c makelevel() -> makemaz("tut-2") -> sp_lev.c load_special() for
// the level a goto_level() is arriving on.  mklev() has already drawn
// getbones(); the nhlib.lua align shuffle comes from loading the Lua library
// for the level script.  Hero placement (u_on_rndspot's place_lregion draws:
// tut-2 has no teleport_region) happens later in goto_level().
export function makemaz_tutorial2() {
    const lvl = game.level;
    nhlibAlignShuffle();
    setTutorialLevelFlags(lvl);
    // des.level_init({ style = "solidfill", fg = " " }): linit->lit = rn2(2).
    tutSolidfillLit(lvl, rn2(2));

    ORG_X = 33; ORG_Y = 7;
    // des.map([[...]]) — default halign/valign "center".
    setTerrain(lvl, TUT2_MAP);

    // des.region(selection.area(01,01, 73, 16), "lit"): the area, relative to
    // the map origin, runs off the map, so every cell from the (grown) region's
    // top-left corner to the level's edge is lit.
    for (let y = ORG_Y; y < ROWNO; y++)
        for (let x = ORG_X; x < COLNO; x++) {
            const loc = lvl.at(x, y);
            if (loc) loc.lit = true;
        }

    // des.stair({ dir = "up", coord = { 2,2 } })
    {
        const { x, y } = A(2, 2);
        mkstairs(x, y, 1, null);
    }

    // des.engraving({ coord = { 1,1 }, type = "burn", text = "Use '<' ..." })
    engrave(1, 1, BURN, `Use '${cmd_from_ecname('up')}' to go up the stairs`);

    // des.trap({ type = "magic portal", coord = { 11,5 }, seen = true })
    createTrap(11, 5, MAGIC_PORTAL, { seen: true });    // mktrap rnd(4)

    // des.non_diggable()
    set_wall_property(1, 0, COLNO - 1, ROWNO - 1, W_NONDIGGABLE);

    wallification(1, 0, COLNO - 1, ROWNO - 1);
    set_wall_state();
}

// C ref: dat/tut-1.lua:30 des.level_flags("mazelevel", "noflip",
// "nomongen", "nodeathdrops", "noautosearch") -> sp_lev.c lspo_level_flags().
// "nomongen" is the load-bearing one: makemon.c:1167 makes
// makemon(NULL,...) a no-op on this level, so allmain.c
// maybe_generate_rnd_mon()'s !rn2(70) spawns NOTHING inside the tutorial.
// Without it every 1-in-70 turn built a whole random monster here (~20 RNG
// draws) that C never built.  "noflip" is a level-loader flag, not a level
// flag, and the tutorial generator does not flip.
function setTutorialLevelFlags(lvl) {
    lvl.flags.is_maze_lev = true;
    lvl.flags.rndmongen = false;
    lvl.flags.deathdrops = false;
    lvl.flags.noautosearch = true;
    lvl.flags.hero_memory = true;
    lvl.flags.noteleport = false;
}

// ── Build the tut-1 level into a fresh GameMap, consuming the full PRNG
//    sequence C generates at the tutorial-yes step. Returns the new level. ──
export function genTutorialLevel() {
    // C ref: mklev.c:1582 mklev() — init_mapseen(&u.uz) for the new level, which
    // also wipes the shared svl.lastseentyp[][] (the caller must already have
    // kept the departing level's array, see do_tutorial_goto()).
    init_mapseen(game.u.uz);
    // getbones() inside mklev() (rn2(3)).
    getbones();
    // nhlib.lua align shuffle (rn2(3),rn2(2)) on lua prelude load.
    nhlibAlignShuffle();

    // Build the tutorial level into a fresh GameMap WITHOUT disturbing the
    // currently-displayed level (game.level): the des.* helpers operate on
    // game.level, so we temporarily point it at the new map during generation
    // and restore the previous level afterwards.  The caller swaps it in for
    // real at the --More-- acknowledgement.
    const prevLevel = game.level;
    const prevFmon = game.fmon;
    const prevInMklev = game.in_mklev;
    // C: clear_level_structures() -> stairway_free_all(): the new level's stair
    // list starts empty and must not inherit the level being left.
    const prevStairs = game.stairs;
    // C: goto_level() saves the departing level's svu.updest/svd.dndest before mklev() sets the tutorial's
    const prevDests = [game.updest, game.dndest];
    game.stairs = null;
    const lvl = new GameMap();
    setTutorialLevelFlags(lvl);
    game.level = lvl;
    game.fmon = null;
    // C: gi.in_mklev is TRUE throughout makemaz/load_special — this gates
    // mkobj_erosions (may_generate_eroded) and the mktrap victim roll.
    game.in_mklev = true;

    buildTutorialLevel(lvl, true);

    // Restore the previously-displayed level; stash the tutorial level for the
    // deferred enter.
    game.level = prevLevel;
    game.fmon = prevFmon;
    game.in_mklev = prevInMklev;
    game._tutorial_stairs = game.stairs;
    game.stairs = prevStairs;
    game._tutorial_level = lvl;
    game._tutorial_dests = [game.updest, game.dndest];
    [game.updest, game.dndest] = prevDests;
    return lvl;
}

// C ref: mklev.c makelevel() -> makemaz("tut-1") -> sp_lev.c load_special().
// The in-place builder for a level REPLACING the current one (wizard-mode
// #wizmakemap while in the tutorial): mklev() has already drawn getbones(), and
// makelevel() has cleared game.level into a fresh GameMap with in_mklev set.
// The kelp scan and hero placement draws that genTutorialLevel() makes inline
// come later here, from mineralize() and makemap_prepost()'s u_on_rndspot().
export function makemaz_tutorial() {
    nhlibAlignShuffle();
    setTutorialLevelFlags(game.level);
    buildTutorialLevel(game.level, false);
}
