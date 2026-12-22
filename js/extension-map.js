// api.map.permuteRectangles (phase2/extensions/API.md §5). Compute a cell
// translation from the 1-based destination order, reject split structures,
// then animate frozen glyphs before moving the live level records. The commit
// moves terrain, entities and attached coordinates together, including saved
// map descriptions, and refreshes walls, vision and the screen.
import { game } from './gstate.js';
import { COLNO, ROWNO, STONE, IS_DRAWBRIDGE, DB_DIR,
    DB_NORTH, DB_SOUTH, DB_EAST, DB_WEST, isok, u_at, xdir, ydir } from './const.js';
import { show_glyph_cell, show_remembered_glyph_at, glyph_parts, flush_screen,
    bg_attr, remembered_cell, symOverrideChar, nh_delay_output, docrt, display_nhwindow_message } from './display.js';
import { S_stone, S_room, S_darkroom, S_corr, S_litcorr } from './symbols.js';
import { vision_recalc, vision_reset } from './vision.js';

const zero = { x: 0, y: 0 };
const bridgeWall = { [DB_NORTH]:[0,-1], [DB_SOUTH]:[0,1], [DB_EAST]:[1,0], [DB_WEST]:[-1,0] };
const launchPoints = trap => [trap.launch, trap.launch2, trap.teledest];
const openGround = new Set([S_stone, S_room, S_darkroom, S_corr, S_litcorr]);

function displaysOpenGround(loc, heroOnCell) {
    // Memory identifies the native glyph beneath a projected landmark. It
    // does not identify a creature, reflection or transient overlay above it.
    if (heroOnCell || loc.disp_monster || loc.disp_warning || loc.disp_region
        || loc.disp_objotyp || loc.disp_hstatue || loc.disp_trap
        || loc.disp_reflection != null) return false;
    const rg = loc.remembered_glyph;
    if (!rg) return loc.disp_ch === ' ';
    return rg.ch === loc.disp_ch && !!rg.decgfx === !!loc.disp_decgfx
        && openGround.has(glyph_parts(loc.glyph).cmap);
}

function paintCell(x, y, c) {
    show_glyph_cell(x, y, c.ch, c.color, c.dec, c.attr, true, c.dark, c.pile);
}

function* roomsIn(list, count) {
    for (const room of list?.slice(0, count) || []) if (room && room.hx >= 0) {
        yield room;
        yield* roomsIn(room.sbrooms, room.nsubrooms);
    }
}

// Validate arguments and build the source cell -> translation lookup.
export async function permuteRectangles(rectangles, order, options = {}) {
    if (!Array.isArray(rectangles) || !rectangles.length || !Array.isArray(order)
        || order.length !== rectangles.length || new Set(order).size !== order.length
        || Array.from(order).some(n => !Number.isInteger(n) || n < 1 || n > order.length))
        throw new TypeError('Invalid rectangle permutation');
    const { width, height } = rectangles[0] || {};
    for (const r of rectangles) {
        if (!r || Object.keys(r).sort().join() !== 'height,width,x,y'
            || !Object.values(r).every(Number.isInteger) || r.width !== width || r.height !== height
            || width < 1 || height < 1 || !isok(r.x, r.y) || !isok(r.x + width - 1, r.y + height - 1))
            throw new TypeError('Invalid permutation rectangle');
    }
    const index = Array.from({length:COLNO},()=>new Int16Array(ROWNO).fill(-1));
    rectangles.forEach(({ x, y }, i) => {
        for (let sx = x; sx < x + width; sx++) for (let sy = y; sy < y + height; sy++) {
            if (index[sx][sy] !== -1) throw new TypeError('Overlapping permutation rectangles');
            index[sx][sy] = i;
        }
    });
    if (!options || typeof options !== 'object' || Array.isArray(options)
        || Object.keys(options).some(k => k !== 'animationWeights' && k !== 'animationStep'))
        throw new TypeError('Invalid animation options');
    const steps = options.animationWeights;
    const weighted = Object.hasOwn(options,'animationWeights');
    const step = Object.hasOwn(options,'animationStep') ? options.animationStep : 1;
    const validStep = n => Number.isInteger(n) && n >= 1 && n <= 79;
    if (weighted ? Object.hasOwn(options,'animationStep') || !Array.isArray(steps)
        || !steps.length || steps.length > 80 || !Array.from(steps).every(validStep) : !validStep(step))
        throw new TypeError('Invalid animation timing');
    const deltas = rectangles.map(({ x, y }, i) => {
        const target = rectangles[order[i] - 1];
        return { x: target.x - x, y: target.y - y };
    });
    const at=(x,y)=>index[x]?.[y]??-1;
    const delta = (x, y) => deltas[at(x, y)] ?? zero;
    const same=(a,b)=>a.x===b.x&&a.y===b.y;
    const point=(p,kx='x',ky='y')=> {
        if(!p || !Number.isInteger(p[kx]) || !Number.isInteger(p[ky])) return;
        const d=delta(p[kx],p[ky]); p[kx]+=d.x; p[ky]+=d.y;
    };
    const wholeRegion = (lx, ly, hx, hy) => {
        const d = delta(lx, ly);
        for (let x = lx; x <= hx; x++) for (let y = ly; y <= hy; y++)
            if (!same(d, delta(x, y))) return false;
        return true;
    };
    // Reject shapes whose linked cells would receive different translations.
    const map = game.level;
    const rooms = [...roomsIn(map.rooms, map.nroom)];
    const arrivals = [game.updest, game.dndest].filter(Boolean);
    for (const { lx, ly, hx, hy } of rooms)
        if (!wholeRegion(lx, ly, hx, hy)) return { ok:false, reason:'split_room' };
    for (const { lx, ly, hx, hy, nlx, nly, nhx, nhy } of arrivals)
        if (!wholeRegion(lx, ly, hx, hy) || !wholeRegion(nlx, nly, nhx, nhy))
            return { ok:false, reason:'split_arrival' };
    for(const mon of map.monsters||[]) if(mon.wormno) {
        const d=delta(mon.mx,mon.my);
        if((map.wormsegs||[]).some(s=>s.worm===mon&&!same(d,delta(s.x,s.y)))) return {ok:false,reason:'split_worm'};
    }
    for(const trap of map.traps||[]) {
        const d=delta(trap.tx,trap.ty);
        if (launchPoints(trap).some(p => p?.x && !same(d, delta(p.x, p.y)))) return {ok:false,reason:'split_trap'};
        if(trap.conjoined) {
            for(let bit=0;bit<8;bit++) if((trap.conjoined&(1<<bit))
                && !same(d,delta(trap.tx+xdir[bit],trap.ty+ydir[bit]))) return {ok:false,reason:'split_pit'};
        }
    }
    for (let x = 1; x < COLNO; x++) for (let y = 0; y < ROWNO; y++) {
        const loc = map.at(x,y);
        if (!IS_DRAWBRIDGE(loc.typ)) continue;
        const [dx, dy] = bridgeWall[loc.drawbridgemask & DB_DIR];
        if(!same(delta(x,y),delta(x+dx,y+dy))) return {ok:false,reason:'split_drawbridge'};
    }
    // Freeze source cells and glyphs. Paint background before foreground and
    // the hero's image last within each foreground pass. Delay captures a frame
    // without committing any of the new live positions.
    const images=rectangles.map((r,i)=> {
        const cells=[];
        let terrain=false, hero=false;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const loc=map.at(r.x+x,r.y+y);
            terrain ||= loc.typ!==STONE;
            const isHero = u_at(r.x + x, r.y + y);
            hero ||= isHero;
            cells.push({x,y,loc,ch:loc.disp_ch??' ',color:loc.disp_color,dec:loc.disp_decgfx,attr:loc.disp_attr,dark:loc.disp_dark,
                pile:loc.disp_pile,open:displaysOpenGround(loc,isHero)});
        }
        const d = deltas[i];
        return { r, cells, hero, moving: terrain && !!(d.x || d.y), d };
    });
    const moving = images.filter(im => im.moving);
    if(moving.length) {
        await display_nhwindow_message();
        const landing = [], previous = new Set(), background = [], foreground = [];
        let distance = 0;
        for (const im of moving) {
            const { r, d, cells } = im;
            landing[at(r.x + d.x, r.y + d.y)] = cells;
            (cells.every(c => c.open) ? background : foreground).push(im);
            distance = Math.max(distance, Math.abs(d.x), Math.abs(d.y));
            // The unshifted images are the previous positions for frame one.
            for (const c of cells) previous.add((r.y + c.y) * COLNO + r.x + c.x);
        }
        const total = steps?.reduce((a, b) => a + b, 0);
        const frames = steps?.length ?? Math.ceil(distance / step);
        let progress=0;
        const paint=(im,ox,oy,pass)=> {
            for(const c of im.cells) if(pass===undefined||c.open===pass) {
                const x=ox+c.x,y=oy+c.y;
                if (isok(x,y)) { paintCell(x,y,c); previous.add(y * COLNO + x); }
            }
        };
        foreground.sort((a, b) => Number(a.hero) - Number(b.hero));
        for(let frame=0;frame<frames;frame++) {
            progress+=steps?.[frame]??step;
            for(const key of previous) {
                const x = key % COLNO, y = Math.floor(key / COLNO), i = at(x, y);
                if (!images[i]?.moving) {
                    if (map.flags?.hero_memory) show_remembered_glyph_at(x,y);
                    else {
                        // Without hero memory the regular flash restorer queries
                        // live objects. A slide restores only the stored glyph.
                        const loc = map.at(x,y);
                        const rg = loc.remembered_glyph ?? remembered_cell(loc.glyph,x,y);
                        show_glyph_cell(x,y,rg?.ch ?? (symOverrideChar('S_unexplored') || ' '),
                            rg?.color,rg?.decgfx,bg_attr(rg),false,rg?.darkroom,rg?.pile);
                    }
                } else {
                    const r = rectangles[i];
                    const c = landing[i]?.[(y - r.y) * width + x - r.x];
                    if (c?.open) paintCell(x,y,c);
                    else show_glyph_cell(x,y,' ');
                }
            }
            previous.clear();
            for (const im of background) {
                paint(im,im.r.x,im.r.y); paint(im,im.r.x+im.d.x,im.r.y+im.d.y);
            }
            const offset = d => Math.sign(d) * (steps
                ? Math.floor((Math.abs(d) * progress * 2 + total) / (2 * total))
                : Math.min(Math.abs(d), progress));
            for (const pass of [true, false]) for (const im of foreground) {
                const { r, d } = im;
                paint(im, r.x + offset(d.x), r.y + offset(d.y), pass);
            }
            await flush_screen(1); await nh_delay_output();
        }
    }
    // Commit from the frozen images so a cycle cannot overwrite its own source.
    // Translate each coordinate-bearing record, then rebuild the derived view.
    vision_recalc(2);
    for (const { r, d, cells } of images) for (const { x, y, loc } of cells)
        map.locations[r.x + d.x + x][r.y + d.y + y] = loc;
    if (map.mapDescriptions) map.mapDescriptions = Object.fromEntries(Object.entries(map.mapDescriptions).map(([key, value]) => {
        const [x, y] = key.split(',').map(Number), p = { x, y };
        point(p);
        return [`${p.x},${p.y}`, value];
    }));
    for (const chain of [map.objects, map.buriedobjlist])
        for (const obj of chain || []) point(obj, 'ox', 'oy');
    for (const mon of map.monsters || []) {
        point(mon, 'mx', 'my');
        for (const p of [mon.mgoal, mon.epri?.shrpos, mon.eshk?.shk, mon.eshk?.shd]) point(p);
    }
    for(const segment of map.wormsegs||[]) point(segment);
    for (const tail of map.wtails || [])
        for (let segment = tail; segment; segment = segment.nseg) point(segment,'wx','wy');
    for(const trap of map.traps||[]) {
        point(trap, 'tx', 'ty');
        for (const p of launchPoints(trap)) point(p);
    }
    for(const engraving of map.engravings||[]) point(engraving,'engr_x','engr_y');
    for(let stair=game.stairs;stair;stair=stair.next) point(stair,'sx','sy');
    point(map.upstair);
    point(map.dnstair);
    for (const door of map.doors || []) point(door);
    for (const r of rooms.concat(arrivals)) {
        point(r, 'lx', 'ly'); point(r, 'hx', 'hy');
        if (r.nlx !== undefined) { point(r, 'nlx', 'nly'); point(r, 'nhx', 'nhy'); }
    }
    // An exclusion zone may split across translations. Emit horizontal runs
    // in the reference's LevelDocument.exclusions order (phase2/state/FIELDS.md).
    game.exclusion_zones=(game.exclusion_zones||[]).flatMap(zone=>{
        const cells=new Set(), result=[];
        for (let x = zone.lx; x <= zone.hx; x++) for (let y = zone.ly; y <= zone.hy; y++) {
            const d = delta(x, y);
            cells.add((y + d.y) * COLNO + x + d.x);
        }
        for(let y=0;y<ROWNO;y++) for(let x=1;x<COLNO;x++) if(cells.has(y*COLNO+x)) {
            const lx=x;
            while(x+1<COLNO&&cells.has(y*COLNO+x+1)) x++;
            result.push({...zone,lx,hx:x,ly:y,hy:y});
        }
        return result;
    });
    const { translate_melt_ice_timers } = await import('./timeout.js');
    translate_melt_ice_timers(point);
    for(const timer of map.level_timers||[]) {
        const p={x:timer.where>>16,y:timer.where&0xffff}; point(p); timer.where=(p.x<<16)|p.y;
    }
    point(game.u,'ux','uy'); game.u.ux0=game.u.ux; game.u.uy0=game.u.uy;
    const {fix_wall_spines,set_wall_state}=await import('./mklev.js');
    fix_wall_spines(1,0,COLNO-1,ROWNO-1); set_wall_state(); vision_reset();
    await docrt();
    return {ok:true};
}
