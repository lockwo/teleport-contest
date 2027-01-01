// api.map.permuteRectangles (API.md §5). No live coordinate changes until
// every linked structure is checked and the last frame has been displayed.
import { game } from './gstate.js';
import * as C from './const.js';
import * as display from './display.js';
import { get_wall_for_db } from './dbridge.js';
import { checkRecord, inRange, isList, onMap, invalid, typeError } from './extension-validate.js';
import { S_stone, S_room, S_darkroom, S_corr, S_litcorr } from './symbols.js';
import * as vision from './vision.js';
import * as timeout from './timeout.js';
import * as mklev from './mklev.js';

const launchPoints = trap => [trap.launch, trap.launch2, trap.teledest];
const index = (x, y) => y * C.COLNO + x;

export async function permuteRectangles(rectangles, order, options = {}) {
    const { slides, delta } = planSlides(rectangles, order);
    const timing = animationTiming(options);
    const areas = [...withSubrooms(game.level.rooms.slice(0, game.level.nroom)), game.updest, game.dndest].filter(Boolean);
    const reason = splitReason(delta, areas);
    if (reason) return { ok: false, reason };

    await animateSlides(slides, delta, timing);
    vision.vision_recalc(2);
    // All source locations were retained before the first write, even for
    // solid stone which has no animation. Cycles cannot clobber their inputs.
    for (const { cells, dx, dy } of slides)
        for (const { x, y, loc } of cells) game.level.locations[x + dx][y + dy] = loc;
    moveContents(delta, areas);
    mklev.fix_wall_spines(1, 0, C.COLNO - 1, C.ROWNO - 1);
    mklev.set_wall_state();
    vision.vision_reset();
    await display.docrt();
    return { ok: true };
}

function planSlides(rectangles, order) {
    if (!isList(rectangles, 1, Infinity) || !isList(order, rectangles.length)
        || rectangles.some((r, i) => !order.includes(i + 1)))
        invalid('rectangle permutation');
    const { width, height } = rectangles[0] || {};
    for (const r of rectangles) {
        checkRecord(r, { x: [], y: [], width: [], height: [] }, 'rectangle', typeError);
        if (r.width !== width || r.height !== height || !onMap(r.x, r.y)
            || !inRange(width, 1, C.COLNO - r.x) || !inRange(height, 1, C.ROWNO - r.y))
            invalid('rectangle dimensions');
    }
    const at = [];
    const slides = rectangles.map((r, i) => {
        const target = rectangles[order[i] - 1];
        const slide = { dx: target.x - r.x, dy: target.y - r.y, cells: [] };
        for (let y = r.y; y < r.y + height; y++) for (let x = r.x; x < r.x + width; x++) {
            const k = index(x, y);
            if (at[k]) typeError('Overlapping rectangles');
            at[k] = slide;
            const loc = game.level.at(x, y), hero = C.u_at(x, y);
            slide.moving ||= target !== r && loc.typ !== C.STONE;
            slide.hero ||= hero;
            // shown: the show_glyph_cell() arguments after x, y that draw this
            // square's current image anywhere, keeping its color.
            slide.cells.push({ x, y, loc, open: !hero && displaysOpenGround(loc), shown: [loc.disp_ch ?? ' ',
                loc.disp_color, loc.disp_decgfx, loc.disp_attr, true, loc.disp_dark, loc.disp_glyph] });
        }
        return slide;
    });
    return { slides, delta: (x, y) => (C.isok(x, y) && at[index(x, y)]) || { dx: 0, dy: 0 } };
}

function animationTiming(options) {
    checkRecord(options, { animationWeights: [], animationStep: [] }, 'animation', typeError);
    const { animationStep: step = 1, animationWeights: weights = [step] } = options;
    if (Object.keys(options).length > 1 || !isList(weights, 1, 80)) invalid('animation timing');
    let total = 0;
    for (const n of weights) total += inRange(n, 1, 79) ? n : invalid('animation timing');
    return { step, total, weights: options.animationWeights };
}

// Each room followed by its subrooms.
const withSubrooms = rooms => rooms.flatMap(room => [room, ...withSubrooms(room.sbrooms)]);

// Different rectangles may move by the same amount. Compare translations,
// not rectangle numbers, at all the squares making up a single structure.
function splitReason(delta, areas) {
    const map = game.level;
    function together(x, y, otherX, otherY) {
        const here = delta(x, y), there = delta(otherX, otherY);
        return here.dx === there.dx && here.dy === there.dy;
    }
    function whole(lx, ly, hx, hy) {
        for (let x = lx; x <= hx; x++) for (let y = ly; y <= hy; y++)
            if (!together(lx, ly, x, y)) return false;
        return true;
    }
    // Rooms, then arrival regions, which have a second, excluded rectangle.
    for (const r of areas)
        if (!whole(r.lx, r.ly, r.hx, r.hy) || !whole(r.nlx, r.nly, r.nhx, r.nhy))
            return 'nlx' in r ? 'split_arrival' : 'split_room';
    for (const { x, y, worm } of map.wormsegs || [])
        if (!together(x, y, worm.mx, worm.my)) return 'split_worm';
    for (const trap of map.traps) {
        const { tx, ty, conjoined } = trap;
        for (const p of launchPoints(trap))
            if (p && C.isok(p.x, p.y) && !together(tx, ty, p.x, p.y)) return 'split_trap';
        for (let i = 0; i < 8; i++)
            if ((conjoined & (1 << i)) && !together(tx, ty, tx + C.xdir[i], ty + C.ydir[i])) return 'split_pit';
    }
    for (let x = 1; x < C.COLNO; x++) for (let y = 0; y < C.ROWNO; y++) {
        if (!C.IS_DRAWBRIDGE(map.at(x, y).typ)) continue;
        const wall = get_wall_for_db(x, y);
        if (!together(x, y, wall.x, wall.y)) return 'split_drawbridge';
    }
}

function displaysOpenGround(loc) {
    // Unexplored and stone can both look blank. Only the latter is ground.
    return [S_stone, S_room, S_darkroom, S_corr, S_litcorr].includes(display.glyph_to_cmap(loc.disp_glyph));
}

async function animateSlides(slides, delta, { weights, total, step }) {
    const covered = new Set(), landing = [], background = [], foreground = [];
    let distance = 0;
    for (const image of slides) {
        if (!image.moving) continue;
        const { cells, dx, dy } = image;
        distance = Math.max(distance, Math.abs(dx), Math.abs(dy));
        for (const c of cells) {
            covered.add(index(c.x, c.y));
            if (c.open) landing[index(c.x + dx, c.y + dy)] = c.shown;
        }
        (cells.every(c => c.open) ? background : foreground).push(image);
    }
    if (!distance) return;
    await display.display_nhwindow_message();
    foreground.sort((a, b) => a.hero - b.hero);
    function paint(image, dx, dy, pass) {
        for (const c of image.cells) if (c.open === pass) {
            const x = c.x + dx, y = c.y + dy;
            display.show_glyph_cell(x, y, ...c.shown);
            covered.add(index(x, y));
        }
    }
    let progress = 0;
    const offset = d => Math.sign(d) * (weights ? Math.round(Math.abs(d) * progress / total)
        : Math.min(Math.abs(d), progress));
    for (const advance of weights ?? new Array(Math.ceil(distance / step)).fill(step)) {
        progress += advance;
        // Clear every square an image stood on: inside the footprints show the open
        // ground that will land there, outside them the remembered map.
        for (const k of covered) {
            const x = k % C.COLNO, y = Math.floor(k / C.COLNO);
            // API.md section 5 "blank stone" is show_glyph(S_stone), not an unexplored square.
            if (delta(x, y).moving) display.show_glyph_cell(x, y, ...landing[k] ?? [display.symOverrideChar('S_stone') || ' ']);
            else {
                // A slide never queries live objects when restoring the backdrop.
                const loc = game.level.at(x, y);
                const rg = display.remembered_cell(loc.glyph, x, y);
                if (rg) display.draw_remembered_cell(x, y, rg);
                else display.show_glyph_cell(x, y, null);
            }
        }
        for (const image of background) {
            paint(image, 0, 0, true);
            paint(image, image.dx, image.dy, true);
        }
        for (const pass of [true, false]) for (const image of foreground)
            paint(image, offset(image.dx), offset(image.dy), pass);
        // Reflections are in the frozen image. Don't repaint the old targets.
        await display.flush_screen(1, false);
        await display.nh_delay_output();
    }
}

function moveContents(delta, areas) {
    const map = game.level;
    function moved(x, y) {
        const { dx, dy } = delta(x, y);
        return [x + dx, y + dy];
    }
    // Move each point of the list. Absent points and coordinates stay so.
    function points(list, kx = 'x', ky = 'y') {
        for (const p of list ?? [])
            if (p?.[kx] != null) [p[kx], p[ky]] = moved(p[kx], p[ky]);
    }
    map.mapDescriptions &&= Object.fromEntries(Object.entries(map.mapDescriptions).map(([key, description]) =>
        [`${moved(...key.split(',').map(Number))}`, description]));
    points(map.objects, 'ox', 'oy');
    points(map.buriedobjlist, 'ox', 'oy');
    points(map.monsters, 'mx', 'my');
    for (const tail of map.wtails || [])
        for (let s = tail; s; s = s.nseg) points([s], 'wx', 'wy');
    points(map.traps, 'tx', 'ty');
    points(map.engravings, 'engr_x', 'engr_y');
    for (let s = game.stairs; s; s = s.next) points([s], 'sx', 'sy');
    points([map.upstair, map.dnstair, ...map.doors, ...map.wormsegs ?? [], ...map.traps.flatMap(launchPoints),
        ...map.monsters.flatMap(mon => [mon.mgoal, mon.epri?.shrpos, mon.eshk?.shk, mon.eshk?.shd])]);
    // The corners (lx, ly) and (hx, hy), and those of an arrival's excluded rectangle.
    for (const corner of ['l', 'h', 'nl', 'nh']) points(areas, corner + 'x', corner + 'y');
    game.exclusion_zones = (game.exclusion_zones || []).flatMap(zone => moveExclusion(zone, moved));
    timeout.translate_melt_ice_timers(where => {
        const [x, y] = moved(where >>> 16, where & 0xffff);
        return (x << 16) | y;
    });
    points([game.u], 'ux', 'uy');
    game.u.ux0 = game.u.ux;
    game.u.uy0 = game.u.uy;
}

// A zone may split. Preserve zone order and emit its horizontal runs in
// reading order, even when successive slides divide it into smaller pieces.
function moveExclusion(zone, moved) {
    const cells = [], runs = [];
    for (let y = zone.ly; y <= zone.hy; y++) for (let x = Math.max(1, zone.lx); x <= zone.hx; x++)
        cells.push(index(...moved(x, y)));
    let run;
    for (const k of cells.sort((a, b) => a - b)) {
        const x = k % C.COLNO, y = Math.floor(k / C.COLNO);
        if (run?.ly === y && run.hx + 1 === x) run.hx = x;
        else runs.push(run = { ...zone, lx: x, hx: x, ly: y, hy: y });
    }
    return runs;
}
