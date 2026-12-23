// api.map.permuteRectangles (API.md §5). No live coordinate changes until
// every linked structure is checked and the last frame has been displayed.
import { game } from './gstate.js';
import * as C from './const.js';
import { show_glyph_cell, draw_remembered_cell, glyph_to_cmap, flush_screen,
    remembered_cell, symOverrideChar, nh_delay_output, docrt, display_nhwindow_message } from './display.js';
import { checkClosedRecord } from './extension-validate.js';
import { S_stone, S_room, S_darkroom, S_corr, S_litcorr } from './symbols.js';
import { vision_recalc, vision_reset } from './vision.js';
import { translate_melt_ice_timers } from './timeout.js';
import { fix_wall_spines, set_wall_state } from './mklev.js';

const zero = { dx: 0, dy: 0 };
const bridgeWall = { [C.DB_NORTH]: [0,-1], [C.DB_SOUTH]: [0,1], [C.DB_EAST]: [1,0], [C.DB_WEST]: [-1,0] };
const launchPoints = trap => [trap.launch, trap.launch2, trap.teledest];
const openGround = new Set([S_stone, S_room, S_darkroom, S_corr, S_litcorr]);
const index = (x, y) => y * C.COLNO + x;
const invalid = reason => { throw new TypeError(reason); };
const rectangleKeys = ['x', 'y', 'width', 'height'];

export async function permuteRectangles(rectangles, order, options = {}) {
    const { slides, delta } = planSlides(rectangles, order);
    const timing = animationTiming(options);
    const rooms = [...roomsIn(game.level.rooms, game.level.nroom)];
    const arrivals = [game.updest, game.dndest].filter(Boolean);
    const reason = splitReason(delta, rooms, arrivals);
    if (reason) return { ok: false, reason };

    await animateSlides(slides, delta, timing);
    vision_recalc(2);
    // All source locations were retained before the first write, even for
    // solid stone which has no animation. Cycles cannot clobber their inputs.
    for (const { cells, dx, dy } of slides)
        for (const { x, y, loc } of cells) game.level.locations[x + dx][y + dy] = loc;
    moveContents(delta, rooms, arrivals);
    fix_wall_spines(1, 0, C.COLNO - 1, C.ROWNO - 1);
    set_wall_state();
    vision_reset();
    await docrt();
    return { ok: true };
}

function planSlides(rectangles, order) {
    if (!Array.isArray(rectangles) || !rectangles.length || !Array.isArray(order)
        || order.length !== rectangles.length || new Set(order).size !== order.length)
        invalid('Invalid rectangle permutation');
    for (const n of order) if (!Number.isInteger(n) || n < 1 || n > order.length)
        invalid('Invalid permutation destination');
    const { width, height } = rectangles[0] || {};
    for (const r of rectangles) {
        checkClosedRecord(r, rectangleKeys, 'rectangle', invalid, rectangleKeys);
        if (!rectangleKeys.every(k => Number.isInteger(r[k])) || r.width !== width || r.height !== height
            || width < 1 || height < 1 || !C.isok(r.x, r.y) || !C.isok(r.x + width - 1, r.y + height - 1))
            invalid('Invalid rectangle dimensions');
    }
    const at = new Array(C.COLNO * C.ROWNO), slides = [];
    for (const [i, r] of rectangles.entries()) {
        const target = rectangles[order[i] - 1];
        const slide = { dx: target.x - r.x, dy: target.y - r.y, cells: [], moving: false, hero: false };
        for (let y = r.y; y < r.y + height; y++) for (let x = r.x; x < r.x + width; x++) {
            const k = index(x, y);
            if (at[k]) invalid('Overlapping rectangles');
            at[k] = slide;
            if (target === r) continue;
            const loc = game.level.at(x, y), hero = C.u_at(x, y);
            slide.moving ||= loc.typ !== C.STONE;
            slide.hero ||= hero;
            slide.cells.push({ x, y, loc, open: !hero && displaysOpenGround(loc),
                ch: loc.disp_ch ?? ' ', color: loc.disp_color, dec: loc.disp_decgfx,
                attr: loc.disp_attr, dark: loc.disp_dark, pile: loc.disp_pile });
        }
        if (target !== r) slides.push(slide);
    }
    const delta = (x, y) => (C.isok(x, y) && at[index(x, y)]) || zero;
    return { slides, delta };
}

function animationTiming(options) {
    const valid = n => Number.isInteger(n) && n >= 1 && n <= 79;
    checkClosedRecord(options, ['animationWeights', 'animationStep'], 'animation', invalid);
    if (Object.hasOwn(options, 'animationWeights')) {
        const weights = options.animationWeights;
        if (Object.hasOwn(options, 'animationStep') || !Array.isArray(weights)
            || !weights.length || weights.length > 80)
            invalid('Invalid animation timing');
        let total = 0;
        for (const weight of weights) {
            if (!valid(weight)) invalid('Invalid animation timing');
            total += weight;
        }
        return { weights, total };
    }
    const step = Object.hasOwn(options, 'animationStep') ? options.animationStep : 1;
    if (!valid(step)) invalid('Invalid animation timing');
    return { step };
}

function* roomsIn(list, count = list?.length) {
    for (let i = 0; i < count; i++) {
        const room = list[i];
        if (!room || room.hx < 0) continue;
        yield room;
        yield* roomsIn(room.sbrooms, room.nsubrooms);
    }
}

// Different rectangles may move by the same amount. Compare translations,
// not rectangle numbers, at all the squares making up a single structure.
function splitReason(delta, rooms, arrivals) {
    const map = game.level;
    const same = (a, b) => a.dx === b.dx && a.dy === b.dy;
    function whole(lx, ly, hx, hy) {
        const d = delta(lx, ly);
        for (let x = lx; x <= hx; x++) for (let y = ly; y <= hy; y++)
            if (!same(d, delta(x, y))) return false;
        return true;
    }
    for (const r of rooms)
        if (!whole(r.lx, r.ly, r.hx, r.hy)) return 'split_room';
    for (const r of arrivals)
        if (!whole(r.lx, r.ly, r.hx, r.hy) || !whole(r.nlx, r.nly, r.nhx, r.nhy)) return 'split_arrival';
    for (const { x, y, worm } of map.wormsegs || [])
        if (!same(delta(x, y), delta(worm.mx, worm.my))) return 'split_worm';
    for (const trap of map.traps || []) {
        const { tx, ty, conjoined } = trap, d = delta(tx, ty);
        for (const p of launchPoints(trap))
            if (p && C.isok(p.x, p.y) && !same(d, delta(p.x, p.y))) return 'split_trap';
        for (let i = 0; i < 8; i++)
            if ((conjoined & (1 << i)) && !same(d, delta(tx + C.xdir[i], ty + C.ydir[i]))) return 'split_pit';
    }
    for (let x = 1; x < C.COLNO; x++) for (let y = 0; y < C.ROWNO; y++) {
        const loc = map.at(x, y);
        if (!C.IS_DRAWBRIDGE(loc.typ)) continue;
        const [dx, dy] = bridgeWall[loc.drawbridgemask & C.DB_DIR];
        if (!same(delta(x, y), delta(x + dx, y + dy))) return 'split_drawbridge';
    }
}

function displaysOpenGround(loc) {
    // Unexplored and stone can both look blank. Only the latter is ground.
    if (loc.disp_monster || loc.disp_warning || loc.disp_region || loc.disp_objotyp
        || loc.disp_hstatue || loc.disp_trap || loc.disp_reflection != null) return false;
    const rg = loc.remembered_glyph;
    return !!rg && rg.ch === loc.disp_ch && !!rg.decgfx === !!loc.disp_decgfx
        && openGround.has(glyph_to_cmap(loc.glyph));
}

function paintCell(x, y, c) {
    show_glyph_cell(x, y, c.ch, c.color, c.dec, c.attr, true, c.dark, c.pile);
}

function clearFrame(previous, delta, landing) {
    const map = game.level;
    for (const k of previous) {
        const x = k % C.COLNO, y = Math.floor(k / C.COLNO);
        if (delta(x, y).moving) {
            if (landing[k]) paintCell(x, y, landing[k]);
            else show_glyph_cell(x, y, ' ');
        } else {
            // A slide never queries live objects when restoring the backdrop.
            const loc = map.at(x, y);
            const rg = loc.remembered_glyph ?? remembered_cell(loc.glyph, x, y);
            if (rg) draw_remembered_cell(x, y, rg);
            else show_glyph_cell(x, y, symOverrideChar('S_unexplored') || ' ');
        }
    }
    previous.clear();
}

async function animateSlides(slides, delta, { weights, total, step }) {
    const previous = new Set(), landing = [], background = [], foreground = [];
    let distance = 0;
    for (const image of slides) {
        if (!image.moving) continue;
        const { cells, dx, dy } = image;
        distance = Math.max(distance, Math.abs(dx), Math.abs(dy));
        for (const c of cells) {
            previous.add(index(c.x, c.y));
            if (c.open) landing[index(c.x + dx, c.y + dy)] = c;
        }
        (cells.every(c => c.open) ? background : foreground).push(image);
    }
    if (!distance) return;
    await display_nhwindow_message();
    foreground.sort((a, b) => a.hero - b.hero);
    function paint(image, dx, dy, pass) {
        for (const c of image.cells) if (pass === undefined || c.open === pass) {
            const x = c.x + dx, y = c.y + dy;
            paintCell(x, y, c);
            previous.add(index(x, y));
        }
    }
    const frames = weights?.length ?? Math.ceil(distance / step);
    let progress = 0;
    const offset = d => Math.sign(d) * (weights ? Math.round(Math.abs(d) * progress / total)
        : Math.min(Math.abs(d), progress));
    for (let frame = 0; frame < frames; frame++) {
        progress += weights?.[frame] ?? step;
        clearFrame(previous, delta, landing);
        for (const image of background) {
            paint(image, 0, 0);
            paint(image, image.dx, image.dy);
        }
        for (const pass of [true, false]) for (const image of foreground)
            paint(image, offset(image.dx), offset(image.dy), pass);
        // Reflections are in the frozen image. Don't repaint the old targets.
        await flush_screen(1, false);
        await nh_delay_output();
    }
}

function moveContents(delta, rooms, arrivals) {
    const map = game.level;
    function point(p, kx = 'x', ky = 'y') {
        if (!p || !C.isok(p[kx], p[ky])) return;
        const { dx, dy } = delta(p[kx], p[ky]);
        p[kx] += dx;
        p[ky] += dy;
    }
    if (map.mapDescriptions) {
        const moved = {};
        for (const key in map.mapDescriptions) {
            const [x, y] = key.split(',').map(Number), { dx, dy } = delta(x, y);
            moved[`${x + dx},${y + dy}`] = map.mapDescriptions[key];
        }
        map.mapDescriptions = moved;
    }
    for (const chain of [map.objects, map.buriedobjlist])
        for (const obj of chain || []) point(obj, 'ox', 'oy');
    for (const mon of map.monsters || []) {
        point(mon, 'mx', 'my');
        for (const p of [mon.mgoal, mon.epri?.shrpos, mon.eshk?.shk, mon.eshk?.shd]) point(p);
    }
    for (const segment of map.wormsegs || []) point(segment);
    for (const tail of map.wtails || [])
        for (let s = tail; s; s = s.nseg) point(s, 'wx', 'wy');
    for (const trap of map.traps || []) {
        point(trap, 'tx', 'ty');
        for (const p of launchPoints(trap)) point(p);
    }
    for (const e of map.engravings || []) point(e, 'engr_x', 'engr_y');
    for (let s = game.stairs; s; s = s.next) point(s, 'sx', 'sy');
    point(map.upstair);
    point(map.dnstair);
    for (const door of map.doors || []) point(door);
    for (const r of rooms.concat(arrivals)) {
        point(r, 'lx', 'ly'); point(r, 'hx', 'hy');
        point(r, 'nlx', 'nly'); point(r, 'nhx', 'nhy');
    }
    game.exclusion_zones = (game.exclusion_zones || []).flatMap(zone => moveExclusion(zone, delta));
    translate_melt_ice_timers(where => {
        const x = where >>> 16, y = where & 0xffff, { dx, dy } = delta(x, y);
        return ((x + dx) << 16) | (y + dy);
    });
    point(game.u, 'ux', 'uy');
    game.u.ux0 = game.u.ux;
    game.u.uy0 = game.u.uy;
}

// A zone may split. Preserve zone order and emit its horizontal runs in
// reading order, even when successive slides divide it into smaller pieces.
function moveExclusion(zone, delta) {
    const cells = [], runs = [];
    for (let y = zone.ly; y <= zone.hy; y++) for (let x = Math.max(1, zone.lx); x <= zone.hx; x++) {
        const { dx, dy } = delta(x, y);
        cells.push(index(x + dx, y + dy));
    }
    let run;
    for (const k of cells.sort((a, b) => a - b)) {
        const x = k % C.COLNO, y = Math.floor(k / C.COLNO);
        if (run && run.ly === y && run.hx + 1 === x) run.hx = x;
        else runs.push(run = { ...zone, lx: x, hx: x, ly: y, hy: y });
    }
    return runs;
}
